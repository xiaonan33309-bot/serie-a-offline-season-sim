"""Rebuild Serie A shot and score-state diagnostics from pinned public source files."""
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import runpy
import zipfile


ROOT = Path(__file__).resolve().parents[1]
REFERENCE = runpy.run_path(str(ROOT / "Tools" / "serie-a-reference.py"))
ARCHIVES = {
    "events": ("14464685", "7c20e8647e7eda58d7838a0c7b1ec6ab"),
    "matches": ("14464622", "51d80beb17480919f69a53a0152c2d71"),
}


def ratio(numerator, denominator):
    return round(numerator / denominator, 6) if denominator else None


def load_seasons():
    reference = json.loads((ROOT / "docs/serie-a-calibration-reference.json").read_text(encoding="utf-8"))
    samples = defaultdict(list)
    for season in reference["seasons"]:
        year = season["season"].split("/")[0]
        data = REFERENCE["download"](season["csv"], f"calibration-i1-{year}.csv", False)
        if hashlib.sha256(data).hexdigest() != season["csvSha256"]:
            raise ValueError(f"Source SHA-256 changed for {year}")
        samples[season["split"]].extend(REFERENCE["read_rows"](data))
    return samples


def summarize_group(rows, sample_size):
    n = len(rows)
    counts = {}
    for side, prefix in (("home", "H"), ("away", "A")):
        counts[side] = {
            "shots": sum(r[prefix + "S"] for r in rows),
            "onTarget": sum(r[prefix + "ST"] for r in rows),
            "goals": sum(r["FT" + prefix + "G"] for r in rows),
            "firstHalfGoals": sum(r["HT" + prefix + "G"] for r in rows),
        }
        counts[side]["secondHalfGoals"] = counts[side]["goals"] - counts[side]["firstHalfGoals"]
    totals = {key: sum(c[key] for c in counts.values()) for key in counts["home"]}
    ft = Counter((r["FTHG"], r["FTAG"]) for r in rows)
    result = Counter(r["FTR"] for r in rows)
    outcomes = {s: result[s] for s in ("H", "D", "A")}
    outcomes.update({f"{i}-{i}": ft[i, i] for i in (0, 1, 2)})
    return {
        "matches": n, "shareOfAllMatches": ratio(n, sample_size),
        "sideTotals": counts,
        "perMatchBothTeams": {k: ratio(v, n) for k, v in totals.items()},
        "onTargetPerShot": ratio(totals["onTarget"], totals["shots"]),
        "scoreboardGoalsPerShot": ratio(totals["goals"], totals["shots"]),
        "scoreboardGoalsPerOnTarget": ratio(totals["goals"], totals["onTarget"]),
        "fullTimeCounts": outcomes,
        "fullTimeRatesWithinGroup": {k: ratio(v, n) for k, v in outcomes.items()},
    }


def fixture_diagnostics(rows):
    groups = defaultdict(list)
    for row in rows:
        full = row["FTHG"], row["FTAG"]
        half = row["HTHG"], row["HTAG"]
        groups["all"].append(row)
        groups[{(0, 0): "FT0-0", (2, 2): "FT2-2"}.get(full, "FTother")].append(row)
        groups[{(0, 0): "HT0-0", (1, 1): "HT1-1"}.get(half, "HTother")].append(row)
    return {k: summarize_group(groups[k], len(rows)) for k in sorted(groups)}


def select_event(obj):
    # Keep only shots and scoring events from the large archive during decoding.
    if "eventName" not in obj:
        return obj
    if obj["eventName"] == "Save attempt":
        return None
    tags = {t["id"] for t in obj["tags"]}
    goal = 1 if 101 in tags else (-1 if 102 in tags else 0)
    shot = obj["subEventName"] in {"Shot", "Free kick shot", "Penalty"}
    if not (goal or shot):
        return None
    start = obj["positions"][0]
    danger = shot and start["x"] >= 84.29 and 36.29 <= start["y"] <= 63.71
    return (obj["matchId"], obj["matchPeriod"], obj["eventSec"], obj["teamId"],
            shot, 1801 in tags and shot, danger, goal)


def read_archive(name, hook=None):
    fid, digest = ARCHIVES[name]
    folder = ROOT / ".cache" / "training"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{name}.zip"
    if not path.is_file():
        REFERENCE["download"](f"https://ndownloader.figshare.com/files/{fid}", f"training/{name}.zip", False)
    with path.open("rb") as src:
        md5 = hashlib.md5()
        for block in iter(lambda: src.read(1024 * 1024), b""):
            md5.update(block)
        if md5.hexdigest() != digest:
            raise ValueError(f"Wyscout archive digest changed for {name}")
    with zipfile.ZipFile(path) as archive, archive.open(f"{name}_Italy.json") as data:
        return json.load(data, object_hook=hook)


def state_key(score):
    if score[0] == score[1] and score[0] <= 2:
        return f"{score[0]}-{score[1]}"
    return "oneGoalMargin" if abs(score[0] - score[1]) == 1 else "other"


def state_diagnostics():
    by_half = defaultdict(list)
    for event in read_archive("events", select_event):
        if event:
            by_half[event[:2]].append(event[2:])
    matches = read_archive("matches")
    if len(matches) != 380 or len({m["wyId"] for m in matches}) != 380:
        raise ValueError("Expected the complete event-data season")
    stats = defaultdict(Counter)
    goals = Counter()
    two_one = {side: Counter() for side in ("leading", "trailing")}
    two_one_seconds = 0
    for match in matches:
        teams = sorted(match["teamsData"].values(), key=lambda t: t["side"] != "home")
        team_side = {t["teamId"]: i for i, t in enumerate(teams)}
        score = [0, 0]
        for period, field in (("1H", "scoreHT"), ("2H", "score")):
            last_time = 0
            for sec, team, shot, on_target, danger, goal in sorted(
                    by_half.pop((match["wyId"], period), []), key=lambda e: e[0]):
                c = stats[state_key(score)]
                clock = min(sec, 2700)
                c["seconds"] += clock - last_time
                if min(score) == 1 and max(score) == 2:
                    two_one_seconds += clock - last_time
                    if sec < 2700:
                        lead_side = score.index(2)
                        credited_side = team_side[team] if goal != -1 else 1 - team_side[team]
                        row = two_one["leading" if credited_side == lead_side else "trailing"]
                        row["shots"] += shot
                        row["shotGoals"] += bool(goal == 1 and shot)
                        row["allGoals"] += bool(goal)
                last_time = clock
                if sec < 2700:
                    c["shots"] += shot
                    c["onTarget"] += on_target
                    c["dangerZoneShots"] += danger
                    c["shotGoals"] += bool(goal == 1 and shot)
                    c["allGoals"] += bool(goal)
                if goal:
                    goals["includingStoppage"] += 1
                    goals["ownIncludingStoppage"] += goal == -1
                    if sec < 2700:
                        goals["regulationOnly"] += 1
                        goals["ownRegulationOnly"] += goal == -1
                    side = team_side[team]
                    score[side if goal == 1 else 1 - side] += 1
            stats[state_key(score)]["seconds"] += 2700 - last_time
            if min(score) == 1 and max(score) == 2:
                two_one_seconds += 2700 - last_time
            if score != [t[field] for t in teams]:
                raise ValueError(f"Published score disagrees in match {match['wyId']} at {period}")
    total = sum(stats.values(), Counter())
    if by_half or abs(total["seconds"] - 90 * 60 * len(matches)) > 0.01:
        raise ValueError("Unassigned event halves or incomplete exposure")
    stats["all"] = total
    output = {}
    for key, c in sorted(stats.items()):
        output[key] = {
            "minutes": round(c["seconds"] / 60, 3),
            **{f: c[f] for f in ("shots", "onTarget", "dangerZoneShots", "shotGoals", "allGoals")},
            "shotsPer90": ratio(c["shots"] * 5400, c["seconds"]),
            "onTargetPerShot": ratio(c["onTarget"], c["shots"]),
            "dangerZoneShare": ratio(c["dangerZoneShots"], c["shots"]),
            "shotGoalsPerShot": ratio(c["shotGoals"], c["shots"]),
            "shotGoalsPerOnTarget": ratio(c["shotGoals"], c["onTarget"]),
        }
    chase = {"minutesAt2-1EitherVenue": round(two_one_seconds / 60, 3)}
    for side, counts in two_one.items():
        chase[side] = {**counts, "shotsPer90": ratio(5400 * counts["shots"], two_one_seconds),
                       "shotGoalsPerShot": ratio(counts["shotGoals"], counts["shots"])}
    return output, dict(goals), chase


def main():
    states, goals, chase = state_diagnostics()
    data = {
        "fixtureDefinitions": "Full-match shots in every group. Rates use summed counts; full-time goals include own goals. Group membership at full time selects on the outcome. Half-time groups have no first-/second-half shot breakdown. These five CSVs have no xG.",
        "fixtureFields": "https://www.football-data.co.uk/notes.txt",
        "fixtureSourcesAndChecksums": "serie-a-calibration-reference.json",
        "fixtureStats": {s: fixture_diagnostics(rows) for s, rows in load_seasons().items()},
        "eventSeason": "Serie A 2017/18, 380 matches. Every team's score reconciled at half and full time.",
        "eventDefinitions": "Two fixed 45-minute halves. Time and shot events in stoppage time are excluded from rates; all stoppage-time goals update the score carried into the next half. Each shot is assigned to the score immediately before it. Both sides combined. Shot, direct free-kick shot and penalty count as attempts. On-target uses the accurate shot tag 1801. Shot goals exclude own goals and direct goals tagged as corners; all goals include both. Danger zone follows Wyscout's published central shooting zone (x >= 84.29, y 36.29 to 63.71), a shot-location proxy, not xG. Observational rates are unadjusted for time, teams and opponent strength.",
        "eventSources": {
            "study": "https://www.nature.com/articles/s41597-019-0247-7",
            "events": "https://figshare.com/articles/dataset/Events/7770599",
            "matches": "https://figshare.com/articles/dataset/Matches/7770422",
            "tags": "https://support.wyscout.com/matches-wyid-events",
            "shotsAndDangerZone": "https://dataglossary.wyscout.com/shot/",
        },
        "preShotState": states, "eventGoalReconciliation": goals,
        "twoOneGameState": chase,
    }
    path = ROOT / "docs" / "scoreline-reference.json"
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(path)


if __name__ == "__main__":
    main()
