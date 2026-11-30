"""Rebuild regulation-time Serie A shot rates by on-pitch strength."""
from collections import Counter, defaultdict
import json
from pathlib import Path
import runpy


ROOT = Path(__file__).resolve().parents[1]
SOURCE = runpy.run_path(str(ROOT / "Tools" / "scoreline-reference.py"))


def context_event(event):
    if "eventName" not in event:
        return event
    tags = {tag["id"] for tag in event["tags"]}
    red = bool(tags & {1701, 1703})
    shot = event["subEventName"] in {"Shot", "Free kick shot"}
    goal = 0
    if event["eventName"] != "Save attempt":
        goal = 1 if 101 in tags else (-1 if 102 in tags else 0)
    if event["matchPeriod"] not in ("1H", "2H") or not (red or shot or goal):
        return None
    return (event["matchId"], int(event["matchPeriod"] == "2H"), event["eventSec"],
            event["id"], event["teamId"], event["playerId"], red, shot, goal)


def team_minutes_on_pitch(formation):
    spans = {p["playerId"]: [0, 90] for p in formation["lineup"]}
    for index, sub in enumerate(formation["substitutions"] or []):
        spans[sub["playerOut"]][1] = sub["minute"]
        spans[sub["playerIn"] or -index-1] = [sub["minute"], 90]
    return spans


def collect_match(match, events, counts, audit):
    teams = sorted(match["teamsData"].values(), key=lambda team: team["side"] != "home")
    sides = {team["teamId"]: i for i, team in enumerate(teams)}
    spans = {team["teamId"]: team_minutes_on_pitch(team["formation"]) for team in teams}
    dismissed = set()
    men, scores = [11, 11], [0, 0]

    def add_exposure(seconds):
        for i in (0, 1):
            state = counts[men[i], men[1-i]]
            state["seconds"] += seconds
            if scores[0] == scores[1]:
                state["levelSeconds"] += seconds

    for half in (0, 1):
        previous = 0
        for _, sec, _, tid, pid, red, shot, goal in sorted(e for e in events if e[0] == half):
            clock = min(2700, sec)
            add_exposure(clock - previous)
            previous = clock
            i = sides[tid]
            state = counts[men[i], men[1-i]]
            if sec < 2700 and shot:
                state["shots"] += 1
                if scores[0] == scores[1]:
                    state["levelShots"] += 1
            if goal:
                scores[i if goal == 1 else 1-i] += 1
            if red and (tid, pid) not in dismissed:
                at = 45 * half + clock / 60
                span = spans[tid].get(pid)
                if span and span[0]-1 <= at <= span[1]+1:
                    dismissed.add((tid, pid))
                    men[i] -= 1
                    audit["onPitchDismissals"] += 1
                else:
                    audit["offPitchCardsExcluded"] += 1
        add_exposure(2700 - previous)
    if scores != [team["score"] for team in teams]:
        raise ValueError(f"Scoring events do not match the full-time score for {match['wyId']}")


def summarize(state):
    minutes, level = state["seconds"]/60, state["levelSeconds"]/60
    return {
        "teamMinutes": round(minutes, 6), "shots": state["shots"],
        "shotsPer90": round(90 * state["shots"]/minutes, 6),
        "levelTeamsMinutes": round(level, 6), "levelShots": state["levelShots"],
        "levelShotsPer90": round(90 * state["levelShots"]/level, 6),
    }


def main():
    by_match = defaultdict(list)
    for event in SOURCE["read_archive"]("events", context_event):
        if event:
            by_match[event[0]].append(event[1:])
    counts, audit = defaultdict(Counter), Counter()
    matches = SOURCE["read_archive"]("matches")
    for match in matches:
        collect_match(match, by_match[match["wyId"]], counts, audit)
    total = sum(state["seconds"] for state in counts.values())
    if abs(total / 60 - 180 * len(matches)) > 0.00001:
        raise ValueError("Unexpected total regulation team minutes")
    strengths = {"equal": (11, 11), "oneMore": (11, 10), "oneFewer": (10, 11)}
    report = {
        "competition": "Serie A", "season": "2017/18", "matches": len(matches),
        "source": "https://doi.org/10.6084/m9.figshare.c.4415000",
        "archives": {k: {"fileId": v[0], "md5": v[1]} for k, v in SOURCE["ARCHIVES"].items()},
        "audit": dict(audit),
        "scope": "First 45 minutes of each half; shot and direct free-kick shot, excluding penalties. Level counts use the pre-shot score. Dismissal and scoring events in added time carry into the next half.",
        "strengths": strengths, "states": {name: summarize(counts[nums]) for name, nums in strengths.items()},
    }
    path = ROOT / "docs" / "manpower-reference.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False)+"\n", encoding="utf-8")
    print(path)


if __name__ == "__main__":
    main()
