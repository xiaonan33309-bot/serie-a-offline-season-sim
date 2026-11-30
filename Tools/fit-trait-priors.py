"""Build regulation-time, role-specific rates from the public 2017/18 Serie A event log."""
import hashlib
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
import runpy
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
ARCHIVES = runpy.run_path(str(ROOT / "Tools/scoreline-reference.py"))
FEATURES = (
    "shotVolume", "passInvolvement", "dribbleFrequency", "longDistribution",
    "crossing", "chanceCreation", "interceptionFrequency",
)
ROLES = ("GK", "DF", "MF", "FW")


def player_roles():
    path = ROOT / ".cache/training/wyscout-players.json"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen("https://ndownloader.figshare.com/files/15073721", timeout=60) as response:
            path.write_bytes(response.read())
    raw = path.read_bytes()
    if hashlib.md5(raw).hexdigest() != "f28ddf6326281efeda6488b2169f5609":
        raise ValueError("Unrecognized player catalogue")
    return {p["wyId"]: {"MD": "MF"}.get(p["role"]["code2"], p["role"]["code2"])
            for p in json.loads(raw)}


def event_features(e):
    if "eventName" not in e:
        return e
    period = e["matchPeriod"]
    if period not in ("1H", "2H"):
        return None
    tags = {v["id"] for v in e["tags"]}
    minute = e["eventSec"] / 60
    start = 0 if period == "1H" else 45
    dismissal = bool(tags & {1701, 1703})
    if not 0 <= minute < 45 and not dismissal:
        return None
    kinds = []
    name, sub = e["eventName"], e.get("subEventName")
    if 0 <= minute < 45:
        if name == "Shot" or sub in ("Free kick shot", "Penalty"):
            kinds.append("shotVolume")
        if name == "Pass":
            if 1801 in tags:
                kinds.append("passInvolvement")
            # The archive uses normalized coordinates. Count a long ground ball,
            # high pass or launch once. Crosses have their own event subtype.
            points = e.get("positions", [])
            if len(points) == 2:
                a, b = points
                distance = math.hypot((a["x"] - b["x"]) * 1.05, (a["y"] - b["y"]) * .68)
                if (sub == "Launch" or (sub == "High pass" and distance > 25)
                        or (sub == "Simple pass" and distance > 45)):
                    kinds.append("longDistribution")
        if sub == "Cross":
            kinds.append("crossing")
        if sub == "Ground attacking duel" and tags & {503, 504}:
            kinds.append("dribbleFrequency")
        if 302 in tags:
            kinds.append("chanceCreation")
        if 301 in tags:
            kinds.append("assists")
        if tags & {301, 302}:
            kinds.append("keyOrAssist")
        if 1401 in tags:
            kinds.append("interceptionFrequency")
    if not kinds and not dismissal:
        return None
    return (e["id"], e["matchId"], e["teamId"], e["playerId"],
            start + min(45, max(0, minute)), dismissal, kinds)


def exposure(match, reds, audit):
    ranges = {}
    for team in match["teamsData"].values():
        tid, formation = team["teamId"], team["formation"]
        assert len(formation["lineup"]) == 11
        players = {p["playerId"]: [0, 90] for p in formation["lineup"]}
        for number, sub in enumerate(sorted(formation["substitutions"] or [], key=lambda s: s["minute"]), 1):
            enter, leave = sub["playerIn"], sub["playerOut"]
            if not enter:
                audit["unidentifiedIncomingSubstitutes"] += 1
                enter = -number
            at = max(0, min(90, sub["minute"]))
            assert leave in players and enter not in players
            players[leave][1] = at
            players[enter] = [at, 90]
        for row in formation["lineup"] + formation["bench"]:
            pid = row["playerId"]
            if pid not in players:
                continue
            minute = int(row["redCards"] or 0)
            stamp = reds.get((match["wyId"], tid, pid))
            if stamp is None and minute:
                stamp = min(90, minute)
                audit["dismissalMinuteFromRoster"] += 1
            elif stamp is not None:
                audit["dismissalTimeFromEvent"] += 1
            if stamp is not None:
                players[pid][1] = min(players[pid][1], max(players[pid][0], stamp))
        assert all(0 <= begin <= end <= 90 for begin, end in players.values())
        assert sum(end - begin for begin, end in players.values()) <= 990.000001
        ranges.update({(tid, pid): span for pid, span in players.items()})
    return ranges


def main():
    roles = player_roles()
    matches = ARCHIVES["read_archive"]("matches")
    assert len(matches) == len({m["wyId"] for m in matches}) == 380
    by_match, reds, source_counts = defaultdict(list), {}, Counter()
    seen = set()
    for e in ARCHIVES["read_archive"]("events", event_features):
        if e is None:
            continue
        eid, mid, tid, pid, stamp, dismissal, kinds = e
        if eid in seen:
            raise ValueError(f"Duplicate source event {eid}")
        seen.add(eid)
        if dismissal:
            key = (mid, tid, pid)
            reds[key] = min(stamp, reds.get(key, 90))
        if kinds:
            by_match[mid].append((tid, pid, stamp, kinds))
            source_counts.update(kinds)
    audit, minutes = Counter(), Counter()
    counts = defaultdict(Counter)
    participants = defaultdict(set)
    for m in matches:
        spans = exposure(m, reds, audit)
        for (_, pid), (begin, end) in spans.items():
            if end == begin:
                continue
            role = roles.get(pid)
            if role is None:
                audit["unclassifiedPlayerMinutes"] += end - begin
                continue
            assert role in ROLES
            minutes[role] += end - begin
            participants[role].add(pid)
        for team, pid, stamp, kinds in by_match.pop(m["wyId"]):
            span = spans.get((team, pid))
            if span is None:
                audit["eventsWithoutAppearance"] += 1
            elif not span[0] <= stamp < span[1]:
                audit["eventsOutsideRecordedInterval"] += 1
            elif pid not in roles:
                audit["eventsWithoutRole"] += 1
            else:
                counts[roles[pid]].update(kinds)
    assert not by_match and all(minutes[r] > 0 for r in ROLES)
    for kind in FEATURES:
        assert sum(counts[r][kind] for r in ROLES) <= source_counts[kind]
    # Independently computed regulation shots in the existing score-state dataset.
    match_reference = json.loads((ROOT / "docs/scoreline-reference.json").read_bytes())
    assert source_counts["shotVolume"] == match_reference["preShotState"]["all"]["shots"]
    rates = {r: {k: round(counts[r][k] * 90 / minutes[r], 5) for k in FEATURES} for r in ROLES}
    result = {
        "season": "Serie A 2017/18", "matches": len(matches), "roleBaselines": rates,
        "per90Auxiliary": {r: {k: round(counts[r][k] * 90 / minutes[r], 5)
                              for k in ("assists", "keyOrAssist")} for r in ROLES},
        "counts": {r: {k: counts[r][k] for k in (*FEATURES, "assists", "keyOrAssist")} for r in ROLES},
        "regulationEventsBeforeAppearanceFilter": dict(sorted(source_counts.items())),
        "minutes": {r: round(minutes[r], 3) for r in ROLES},
        "uniquePlayers": {r: len(participants[r]) for r in ROLES}, "audit": dict(sorted(audit.items())),
        "source": "https://figshare.com/collections/Soccer_match_event_dataset/4415000",
        "license": "CC BY 4.0, Pappalardo et al. (2019), Wyscout",
        "sourceMD5": {**{k: v[1] for k, v in ARCHIVES["ARCHIVES"].items()},
                      "players": "f28ddf6326281efeda6488b2169f5609"},
        "definitions": {
            "exposure": "Two 45-minute halves, excluding both stoppage periods. Starters, substitute-in/out minutes and dismissal timestamps determine appearance intervals. Out-of-interval actions and unknown roles are excluded; substitution minutes have no second resolution.",
            "role": "Player catalogue broad role, not a tracked tactical position in each match. Rates are minute-weighted by pooled playing time.",
            "shotVolume": "Shot events plus free-kick shots and penalties.",
            "passInvolvement": "Pass events with accurate tag 1801. Includes hand passes and crosses; the event log codes restarts separately.",
            "dribbleFrequency": "Ground attacking duel with take-on left/right tag 503/504. Shielding and space-only moves are excluded.",
            "longDistribution": "Among Pass events with both locations, launches, high passes >25m or simple passes >45m on a 105x68m pitch. Restarts and crosses are separate. Geometric approximation of long balls; Sportmonks publishes no common yardage cutoff.",
            "crossing": "Open-play Cross subevent. Set-piece deliveries are separate in this event log.",
            "chanceCreation": "Legacy Wyscout key-pass tag 302 (clear chance that teammate did not score). Broader Sportmonks key-passes include final passes before non-goal shots regardless of chance quality.",
            "interceptionFrequency": "Distinct events tagged 1401. Wyscout's interception definition includes blocked shots and can be attached to a pass made directly on intercepting.",
            "assists": "Event tagged 301. keyOrAssist is the union of tags 301 and 302.",
        },
    }
    out = ROOT / "docs/player-trait-priors.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(rates), result["audit"])


if __name__ == "__main__":
    main()
