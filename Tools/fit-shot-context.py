"""Fit direct-reception shooting and heading frequencies on the 2017/18 Italian event stream."""
from collections import Counter, defaultdict
from itertools import groupby
from math import dist
from pathlib import Path
import json
import runpy

ROOT = Path(__file__).resolve().parents[1]
archive = runpy.run_path(str(ROOT / "Tools/scoreline-reference.py"))["read_archive"]


def event(row):
    if "eventName" not in row:
        return row
    if row["matchPeriod"] not in ("1H", "2H"):
        return None
    tags = {tag["id"] for tag in row["tags"]}
    pos = row["positions"]
    # Keep the original sequence when timestamps tie. A missing location breaks a link.
    return (row["matchId"], row["matchPeriod"], row["eventSec"], row["teamId"], row["playerId"],
            row["eventName"], row["subEventName"], 1801 in tags, 403 in tags,
            [(p["x"] * 1.05, p["y"] * .68) for p in pos])


def zone(point):
    return "box" if point[0] >= 88.5 and abs(point[1] - 34) <= 20.16 else "outside"


def completed_delivery(e):
    return e and e[4] and e[5] == "Pass" and e[7] and len(e[9]) >= 2


def consecutive(a, b):
    return a and b and a[3] == b[3] and 0 <= b[2] - a[2] <= 8


def delivery_kind(e):
    if e[6] == "Cross":
        return "cross"
    return "long" if dist(e[9][0], e[9][-1]) >= 30 else "pass"


def main():
    matches = sorted(archive("matches"), key=lambda m: m["dateutc"])
    assert len({m["wyId"] for m in matches}) == len(matches) == 380
    held = {m["wyId"] for m in matches[300:]}
    groups = [defaultdict(Counter), defaultdict(Counter)]
    evaluation = []
    events = sorted((e for e in archive("events", event) if e), key=lambda e: e[:3])
    for (match, half), rows in groupby(events, key=lambda e: e[:2]):
        rows = list(rows)
        counts = groups[match in held]
        for i, row in enumerate(rows):
            if completed_delivery(row):
                after = rows[i+1] if i+1 < len(rows) else None
                next_shot = bool(consecutive(row, after) and after[4] and row[4] != after[4] and after[5] == "Shot")
                kind = delivery_kind(row)
                c = counts[(zone(row[9][-1]), kind)]
                c["receptions"] += 1
                c["immediateShots"] += next_shot
            if row[5] != "Shot" or not row[9] or not row[4]:
                continue
            previous = rows[i-1] if i else None
            kind = "loose"
            if consecutive(previous, row):
                if previous[5] == "Free Kick":
                    continue  # Corner and free-kick deliveries are not open-play passes.
                if completed_delivery(previous) and previous[4] != row[4]:
                    kind = delivery_kind(previous)
                elif previous[4] == row[4] and previous[6] in ("Acceleration", "Ground attacking duel"):
                    kind = "carry"
            z = zone(row[9][0])
            c = counts[(z, kind)]
            c["shots"] += 1
            c["headers"] += row[8]
            if match in held:
                evaluation.append((z, kind, row[8], abs(row[9][0][1] - 34) > 12))

    train, test = groups
    params = {}
    for z in ("box", "outside"):
        deliveries = ("cross", "long", "pass")
        headers = sum(train[z,k]["headers"] for k in deliveries)
        shots = sum(train[z,k]["shots"] for k in deliveries)
        prior = headers / shots
        receptions = [train[z,k] for k in deliveries]
        immediate = sum(r["immediateShots"] for r in receptions) / sum(r["receptions"] for r in receptions)
        header_probability, attempt_multiplier = {}, {}
        for kind in deliveries:
            c = train[z,kind]
            header_probability[kind] = round((c["headers"]+20*prior)/(c["shots"]+20), 6)
            rate = (c["immediateShots"]+60*immediate)/(c["receptions"]+60)
            # The simulator already accounts for location and passing risk. Import only
            # a bounded share of the within-zone association, never the raw shot rate.
            attempt_multiplier[kind] = round(max(.85, min(1.40, (rate/immediate)**.35)), 6)
        params[z] = {"header": header_probability, "reception": attempt_multiplier}

    # Only direct deliveries have matching, observable contexts in both systems.
    # Actual loose balls include aerial contests; the game currently resolves turnovers into control.
    evaluation = [e for e in evaluation if e[1] in ("cross", "long", "pass")]
    n = len(evaluation)
    brier = sum((params[z]["header"][k]-h)**2 for z,k,h,_ in evaluation)/n
    old_brier = sum((.28*wide-h)**2 for _,_,h,wide in evaluation)/n
    assert n and brier < old_brier
    result = {
        "source":"https://figshare.com/collections/Soccer_match_event_dataset/4415000",
        "league":"Italian Serie A 2017/18", "trainingMatches":300, "testMatches":80,
        "receptionWindowSeconds":8, "parameters":params,
        "heldOutHeaders":{"sample":"Open-play shots immediately after a completed teammate delivery",
                          "shots":n,"headers":sum(h for _,_,h,_ in evaluation),
                          "brier":round(brier,6),"previousRuleBrier":round(old_brier,6)},
        "counts":{name:{z:{k:dict(dataset[z,k]) for k in ("cross","long","pass","loose","carry")}
                        for z in ("box","outside")} for name,dataset in zip(("train","test"),groups)}
    }
    dest = ROOT/"docs/shot-context-reference.json"
    dest.write_text(json.dumps(result, indent=2, ensure_ascii=False)+"\n",encoding="utf-8")
    print(result["heldOutHeaders"], params)


if __name__ == "__main__":
    main()
