"""Build a local, fixed-round real-player overlay and verify it with the game engine."""
import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime
import hashlib
import io
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys
import unicodedata
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
SHA = "285b08bbf28fdac7d55ef3851eec9d9b8a9f19e1"
BASE = f"https://raw.githubusercontent.com/matteovezzoli/serie-a-observatory/{SHA}/"
FILES = {"players": "9b60f7ef02fe2829f585e18f17295ccdf1eaf590e27eb5b480e75fc67d77e243",
         "matches": "2973be0ae5afb80bd7023a50905d62ff60c00cb45f6caa72b468bebf353fec3f"}
CLUB = dict(zip("ATALANTA BOLOGNA CAGLIARI COMO FIORENTINA FROSINONE GENOA INTER JUVENTUS LAZIO LECCE MILAN MONZA NAPOLI PARMA ROMA SASSUOLO TORINO UDINESE VENEZIA".split(),
                "ATA BOL CAG COM FIO FRO GEN INT JUV LAZ LEC MIL MON NAP PAR ROM SAS TOR UDI VEN".split()))


def source(name):
    path = ROOT / ".cache" / f"observatory-{name}.csv"
    if not path.exists():
        with urllib.request.urlopen(BASE + f"data/processed/{name}.csv", timeout=30) as response:
            data = response.read()
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(data)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != FILES[name]:
        raise ValueError(f"Unrecognized {name} source content")
    return list(csv.DictReader(io.StringIO(data.decode("utf-8-sig"))))


def words(name):
    ascii_name = "".join(c for c in unicodedata.normalize("NFKD", name.upper())
                         if not unicodedata.combining(c))
    return re.findall(r"[^\W_]+", ascii_name)


def matches_name(official, aliases):
    printed = words(official)
    for alias in aliases:
        candidate = words(alias)
        if printed == candidate[-len(printed):]:
            return True
        if len(printed) > 1 and len(printed[0]) == 1:
            surname = printed[1:]
            if candidate[-len(surname):] == surname and any(
                    part.startswith(printed[0]) for part in candidate[:-len(surname)]):
                return True
    return False


def observations(roster, rows):
    pool = defaultdict(list)
    for p in roster:
        pool[p["club"]].append(p)
    records, skipped, known = [], Counter(), set()
    for row in rows:
        if not row["MIN"]:
            skipped["missingMinutes"] += 1
            continue
        candidates = [p for p in pool[CLUB[row["team"]]] if matches_name(row["player"],
                      [s for s in (p["en"], p.get("original")) if s])]
        if len(candidates) != 1 or candidates[0]["number"] != int(row["jersey"]):
            skipped["ambiguous" if len(candidates) > 1 else "unmatchedNameOrNumber"] += 1
            continue
        player = candidates[0]
        if (row["role"] == "GK") != (player["role"] == "GK"):
            skipped["roleConflict"] += 1
            continue
        key = (player["id"], row["match_id"])
        if key in known:
            raise ValueError(f"Duplicate attributed appearance {key}")
        known.add(key)
        # Column blanks for supported counts mean zero in the report's sparse player table.
        # Pass attempts, tackles, fouls committed, ratings and availability are absent.
        fields = {"MIN": "minutes", "G": "goals", "AS": "assists", "T": "shots", "TP": "onTarget"}
        if row["role"] == "GK":
            fields.update({"PA": "saves", "GS": "conceded"})
        else:
            fields["P"] = "completed"
        stats = {name: int(float(row[col] or 0)) for col, name in fields.items()}
        records.append((player["id"], player["club"], row["match_id"], stats))
    return records, skipped


def snapshot(matches, records, round_limit):
    played = [m for m in matches if int(m["giornata"]) <= round_limit]
    ids = {m["match_id"] for m in played}
    history = defaultdict(list)
    for m in sorted(played, key=lambda m: datetime.strptime(m["match_date"], "%d/%m/%Y"), reverse=True):
        for club in (m["home"], m["away"]):
            history[CLUB[club]].append(m["match_id"])
    weights = {club: {m: .84 ** i for i, m in enumerate(fixtures[:5])}
               for club, fixtures in history.items()}
    result = {}
    for player, club, match, stats in records:
        if match not in ids:
            continue
        entry = result.setdefault(player, {"stats": Counter(), "recent": Counter()})
        entry["stats"].update(stats)
        if match in weights[club]:
            for field, val in stats.items():
                entry["recent"][field] += weights[club][match] * val
            entry["recent"]["workloadMinutes"] += stats["minutes"]
    return result


def historical_discipline():
    # The two archived strikers have a published primary player-ID mapping.
    cache = ROOT / ".cache/training/wyscout-players.json"
    if not cache.exists():
        with urllib.request.urlopen("https://ndownloader.figshare.com/files/15073721", timeout=30) as src:
            data = src.read()
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(data)
    if hashlib.md5(cache.read_bytes()).hexdigest() != "f28ddf6326281efeda6488b2169f5609":
        raise ValueError("Historical player source changed")
    selected = {206314, 21234}
    info = {p["wyId"]: p for p in json.loads(cache.read_bytes()) if p["wyId"] in selected}
    read_archive = runpy.run_path(str(ROOT / "Tools/scoreline-reference.py"))["read_archive"]
    eligible = set()
    for m in read_archive("matches"):
        for t in m["teamsData"].values():
            formation = t["formation"]
            replaced = {s["playerOut"] for s in (formation["substitutions"] or [])
                        if isinstance(s, dict)}
            for starter in formation["lineup"]:
                pid = starter["playerId"]
                if pid in selected and pid not in replaced and starter["redCards"] in ("0", "null", 0, None):
                    eligible.add((m["wyId"], pid))
    def fouls(obj):
        if "eventName" not in obj:
            return obj
        if (obj["eventName"] == "Foul" and obj["eventSec"] < 2700
                and (obj["matchId"], obj["playerId"]) in eligible):
            return obj["playerId"]
        return None
    counts = Counter(pid for pid in read_archive("events", fouls) if pid is not None)
    return [{"id": str(pid), "en": info[pid]["shortName"], "role": "FW",
             "sourceRole": info[pid]["role"]["name"], "fullStarts": sum(p == pid for _, p in eligible),
             "stats": {"minutes": 90 * sum(p == pid for _, p in eligible), "fouls": counts[pid]}}
            for pid in sorted(selected)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--overlay-only", action="store_true",
                        help="Only produce the local player overlay for season stress tests")
    args = parser.parse_args()
    season = json.loads((ROOT / "Touchline/Resources/season.json").read_bytes())
    matches, rows = source("matches"), source("players")
    records, skipped = observations(season["players"], rows)
    before = snapshot(matches, records, 11)
    after = snapshot(matches, records, 12)
    cache = ROOT / ".cache/scoreline-player-overlay.json"
    cache.write_text(json.dumps(after, separators=(",", ":"), sort_keys=True), encoding="utf-8")
    if args.overlay_only:
        print(f"{len(after)} players in {cache}")
        return 0
    coverage = Counter(c for _, c in {(p, c) for p, c, _, _ in records})
    report = {
        "source": BASE + "data/processed/players.csv", "datesSource": BASE + "data/processed/matches.csv",
        "fieldDefinitions": BASE + "src/glossary.py", "sourceSha256": FILES,
        "credit": "Lega Serie A Match Reports. Statistical extraction by Matteo Vezzoli, Serie A Observatory.",
        "season": "2026/27 rounds 1-12. Fixed-roster scenario for research, not historical predictions for earlier matches.",
        "method": "Club + unique name match (full, surname suffix or first initial + surname), shirt number and keeper role must agree. Ambiguous players and appearances without minutes excluded. Source counts include stoppage time. Latest five team fixtures by date: workload is actual minutes, skill uses 0.84^i weights. Season stats use observed appearances only. Source lacks attempts at passing, fouls committed, tackles, player ratings and availability. Fouls suffered are not fouls committed; recoveries are not tackles. These unavailable fields are omitted.",
        "matchCount": len(matches), "sourceAppearances": len(rows), "matchedAppearances": len(records),
        "excludedAppearances": dict(skipped), "rosterPlayers": len(season["players"]),
        "overlayPlayers": len(after), "matchedPlayersByClub": dict(sorted(coverage.items())),
        "overlaySha256": hashlib.sha256(cache.read_bytes()).hexdigest(),
    }
    payload = {"before": before, "after": after, "provenance": report, "historical": historical_discipline()}
    completed = subprocess.run(["node", str(ROOT / "Tools/check-player-profiles.mjs")],
                               input=json.dumps(payload), text=True, check=True)
    print(f"{len(after)} / {len(season['players'])} players, {len(records)} / {len(rows)} appearances")
    return completed.returncode


if __name__ == "__main__":
    sys.exit(main())
