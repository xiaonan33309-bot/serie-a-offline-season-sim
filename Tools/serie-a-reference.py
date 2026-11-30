"""Rebuild the Serie A calibration reference from five complete league seasons (stdlib only)."""
import argparse
from collections import Counter
import csv
import hashlib
import io
import json
from pathlib import Path
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
OUTPUT = ROOT / "docs" / "serie-a-calibration-reference.json"
OPENFOOTBALL = "e6744429ee395bc86f247348c6184bb08d4eb361"
NAMES = {
    "AC Milan": "Milan", "AC Monza": "Monza", "AC Pisa 1909": "Pisa",
    "ACF Fiorentina": "Fiorentina", "AS Roma": "Roma", "Atalanta BC": "Atalanta",
    "Bologna FC 1909": "Bologna", "Cagliari Calcio": "Cagliari", "Como 1907": "Como",
    "Empoli FC": "Empoli", "FC Internazionale Milano": "Inter", "Frosinone Calcio": "Frosinone",
    "Genoa CFC": "Genoa", "Hellas Verona FC": "Verona", "Juventus FC": "Juventus",
    "Parma Calcio 1913": "Parma", "SS Lazio": "Lazio", "SSC Napoli": "Napoli",
    "Spezia Calcio": "Spezia", "Torino FC": "Torino", "UC Sampdoria": "Sampdoria",
    "US Cremonese": "Cremonese", "US Lecce": "Lecce", "US Salernitana 1919": "Salernitana",
    "US Sassuolo Calcio": "Sassuolo", "Udinese Calcio": "Udinese", "Venezia FC": "Venezia",
}
NUMERIC_FIELDS = ("FTHG", "FTAG", "HTHG", "HTAG", "HS", "AS", "HST", "AST")


def download(url, name, refresh):
    path = CACHE / name
    if refresh or not path.exists():
        request = urllib.request.Request(url, headers={"User-Agent": "Touchline-League-Calibration/1"})
        with urllib.request.urlopen(request, timeout=40) as response:
            data = response.read()
        CACHE.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return path.read_bytes()


def outcome(home, away):
    return "H" if home > away else "A" if away > home else "D"


def read_rows(data):
    rows = []
    for row in csv.DictReader(io.StringIO(data.decode("utf-8-sig"))):
        if not any(row.values()):
            continue
        if row["Div"] != "I1":
            raise ValueError("Unexpected competition")
        for field in NUMERIC_FIELDS:
            row[field] = int(row[field])
            if row[field] < 0:
                raise ValueError(f"Negative {field}")
        if (row["FTR"] != outcome(row["FTHG"], row["FTAG"])
                or row["HTR"] != outcome(row["HTHG"], row["HTAG"])
                or row["HTHG"] > row["FTHG"] or row["HTAG"] > row["FTAG"]
                or row["HST"] > row["HS"] or row["AST"] > row["AS"]):
            raise ValueError(f"Inconsistent score or shots: {row['HomeTeam']} / {row['AwayTeam']}")
        rows.append(row)
    teams = {row["HomeTeam"] for row in rows}
    pairs = {(row["HomeTeam"], row["AwayTeam"]) for row in rows}
    if len(teams) != 20 or len(rows) != 380 or pairs != {(h, a) for h in teams for a in teams if h != a}:
        raise ValueError("Expected a complete 20-team double round robin")
    return rows


def check_other_source(rows, data):
    primary = {(r["HomeTeam"], r["AwayTeam"]): (r["FTHG"], r["FTAG"]) for r in rows}
    seen = set()
    missing = []
    for fixture in json.loads(data)["matches"]:
        match = NAMES[fixture["team1"]], NAMES[fixture["team2"]]
        if match not in primary or match in seen:
            raise ValueError(f"Unmatched or duplicate OpenFootball fixture {match}")
        seen.add(match)
        score = fixture.get("score")
        ft = score if isinstance(score, list) else (score or {}).get("ft")
        if ft is None:
            missing.append(fixture["round"])
        elif tuple(ft) != primary[match]:
            raise ValueError(f"Sources disagree for {match}: {ft} vs {primary[match]}")
    if seen != set(primary):
        raise ValueError("OpenFootball fixture list incomplete")
    return {"matchingFinalScores": len(seen) - len(missing),
            "missingFinalScoresByRound": dict(sorted(Counter(missing).items()))}


def summary(rows):
    def total(key):
        return sum(row[key] for row in rows)

    def record(records):
        counts = Counter(r["FTR"] for r in records)
        return dict(homeWins=counts["H"], draws=counts["D"], awayWins=counts["A"])

    draws = Counter(min(3, r["FTHG"]) for r in rows if r["FTR"] == "D")
    results_by_halftime = {state: record([r for r in rows if r["HTR"] == state])
                           for state in ("H", "D", "A")}
    return {
        "matches": len(rows), **record(rows), "homeGoals": total("FTHG"), "awayGoals": total("FTAG"),
        "drawScoreCounts": {name: draws[i] for i, name in enumerate(("0-0", "1-1", "2-2", "3+-3+"))},
        "firstHalf": {"homeGoals": total("HTHG"), "awayGoals": total("HTAG")},
        "fullTimeByHalfTimeResult": results_by_halftime,
        "shots": {"home": total("HS"), "away": total("AS")},
        "shotsOnTarget": {"home": total("HST"), "away": total("AST")},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true", help="Fetch the original files again")
    args = parser.parse_args()
    samples = {"calibration": [], "holdout": []}
    seasons = []
    for year in range(2021, 2026):
        slug = f"{year}-{str(year + 1)[2:]}"
        primary_url = f"https://football-data.co.uk/mmz4281/{str(year)[2:]}{str(year + 1)[2:]}/I1.csv"
        secondary_url = f"https://raw.githubusercontent.com/openfootball/football.json/{OPENFOOTBALL}/{slug}/it.1.json"
        primary = download(primary_url, f"calibration-i1-{year}.csv", args.refresh)
        secondary = download(secondary_url, f"calibration-openfootball-{year}.json", args.refresh)
        rows = read_rows(primary)
        split = "calibration" if year < 2025 else "holdout"
        samples[split].extend(rows)
        seasons.append({
            "season": slug.replace("-", "/"), "split": split, **summary(rows),
            "csv": primary_url, "csvSha256": hashlib.sha256(primary).hexdigest(),
            "crossCheck": {"source": secondary_url, **check_other_source(rows, secondary)},
        })
    doc = {
        "competition": "Italian Serie A, regular season",
        "scope": "Designated home and away sides, full time after stoppage time. Home status does not certify the stadium. Excludes play-offs. Goals include own goals.",
        "splitNote": "2021/22–2024/25 supply the league-level calibration targets. 2025/26 is a comparison season for these changes; the pre-existing shipped team-strength prior includes its scores and subsequent 2026/27 matches.",
        "primaryIndex": "https://football-data.co.uk/italym.php",
        "totals": {key: summary(rows) for key, rows in samples.items()}, "seasons": seasons,
    }
    OUTPUT.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{sum(len(s) for s in samples.values())} primary records validated; "
          f"{sum(s['crossCheck']['matchingFinalScores'] for s in seasons)} secondary scores agreed")
    for split, data in doc["totals"].items():
        print(split, data["matches"], data["homeWins"], data["draws"], data["awayWins"],
              data["homeGoals"], data["awayGoals"])


if __name__ == "__main__":
    main()
