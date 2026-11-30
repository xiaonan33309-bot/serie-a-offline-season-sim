"""Compare one-goal game states in two real Serie A event samples (no simulation input)."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
import csv
import hashlib
import io
from pathlib import Path
import runpy
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = runpy.run_path(str(ROOT / "Tools/player-reference.py"))
WY = runpy.run_path(str(ROOT / "Tools/scoreline-reference.py"))
CACHE = ROOT / ".cache/chase-2026"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/"
SPLITS = (("0-30", 0, 1800), ("30-60", 1800, 3600), ("60-90", 3600, 5400))
CLUBS = {"AC Milan": "MILAN", "Internazionale": "INTER", "AS Roma": "ROMA",
         "Hellas Verona": "VERONA", "AC Monza": "MONZA"}


def cached_fetch(name, url, select):
    path = CACHE / f"{name}.json"
    if path.is_file():
        return json.loads(path.read_bytes())
    with urllib.request.urlopen(url, timeout=40) as response:
        result = select(json.load(response))
    path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return result


def club(name):
    return CLUBS.get(name, name.upper())


def scoreboard(date):
    def extract(doc):
        fixtures = []
        for e in doc["events"]:
            pair = sorted(e["competitions"][0]["competitors"], key=lambda t: t["homeAway"] != "home")
            fixtures.append([e["id"], *(club(t["team"]["displayName"]) for t in pair)])
        return fixtures
    return cached_fetch("schedule-" + date, ESPN + "scoreboard?dates=" + date, extract)


def select_summary(doc):
    pair = sorted(doc["header"]["competitions"][0]["competitors"], key=lambda t: t["homeAway"] != "home")
    team_names = [t["team"]["displayName"] for t in pair]
    teams = {t["team"]["displayName"]: {s["name"]: int(s["displayValue"])
             for s in t["statistics"] if s["name"] in ("totalShots", "shotsOnTarget")}
             for t in doc["boxscore"]["teams"]}
    timeline = []
    for item in doc.get("commentary", []):
        p = item.get("play", {})
        typ = p.get("type", {}).get("type", "")
        if not any(part in typ for part in ("shot", "goal", "penalty")):
            continue
        name = p.get("team", {}).get("displayName")
        timeline.append([p["id"], p["period"]["number"], p["clock"]["value"],
                         team_names.index(name) if name in team_names else None, typ, p.get("scoringPlay", False)])
    return {"teams": [club(n) for n in team_names], "ft": [int(t["score"]) for t in pair],
            "shots": [teams[n]["totalShots"] for n in team_names],
            "onTarget": [teams[n]["shotsOnTarget"] for n in team_names], "timeline": timeline}


def current_sample():
    from datetime import datetime
    fixtures = PUBLIC["source"]("matches")
    dates = sorted({datetime.strptime(f["match_date"], "%d/%m/%Y").strftime("%Y%m%d") for f in fixtures})
    CACHE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        by_pair = {(h, a): eid for day in pool.map(scoreboard, dates) for eid, h, a in day}
        keys = [(f["home"], f["away"]) for f in fixtures]
        found = [by_pair[k] for k in keys if k in by_pair]
        def obtain(eid):
            return cached_fetch("game-" + eid, ESPN + "summary?event=" + eid, select_summary)
        docs = dict(zip(found, pool.map(obtain, found)))
    return fixtures, by_pair, docs


def tally_match(groups, periods, ht, ft):
    score = [0, 0]
    local = defaultdict(Counter)
    for half, events in enumerate(periods):
        offset = half * 2700
        last = offset
        for sec, side, shot, shot_goal, credited in sorted(
                [*events, (float("inf"), None, False, False, None)], key=lambda a: a[0]):
            end = offset + min(sec, 2700)
            if abs(score[0] - score[1]) == 1:
                key = ("1-0", "2-1", "3-2+")[min(min(score), 2)]
                for band, lo, hi in SPLITS:
                    row = local[key, band]
                    row["seconds"] += max(0, min(end, hi) - max(last, lo))
                    if sec < 2700 and lo <= end < hi:
                        lead = 0 if score[0] > score[1] else 1
                        who = "leading" if side == lead else "trailing"
                        row[who + "Shots"] += shot
                        row[who + "ShotGoals"] += shot_goal
                        if credited is not None:
                            row[("leading" if credited == lead else "trailing") + "AllGoals"] += 1
            last = end
            if credited is not None:
                score[credited] += 1
        if half == 0 and ht is not None and score != ht:
            raise ValueError("Half-time totals disagree")
    if score != ft:
        raise ValueError("Full-time totals disagree")
    for key, counts in local.items():
        groups[key].update(counts)


def wyscout():
    by_half = defaultdict(list)
    for e in WY["read_archive"]("events", WY["select_event"]):
        if e:
            by_half[e[:2]].append(e[2:])
    groups = defaultdict(Counter)
    matches = WY["read_archive"]("matches")
    for m in matches:
        teams = sorted(m["teamsData"].values(), key=lambda t: t["side"] != "home")
        sides = {t["teamId"]: i for i, t in enumerate(teams)}
        periods = []
        for h in ("1H", "2H"):
            events = []
            for sec, team, shot, _, _, goal in by_half.pop((m["wyId"], h), []):
                side = sides[team]
                credit = (side if goal == 1 else 1 - side) if goal else None
                events.append((sec, side, shot, bool(shot and goal == 1), credit))
            periods.append(events)
        tally_match(groups, periods, [t["scoreHT"] for t in teams], [t["score"] for t in teams])
    if by_half or len(matches) != 380:
        raise ValueError("Incomplete Wyscout season")
    return groups


def contemporary():
    fixtures, by_pair, docs = current_sample()
    score_url = "https://www.football-data.co.uk/mmz4281/2627/I1.csv"
    data = WY["REFERENCE"]["download"](score_url, "chase-2026/football-data.csv", False)
    scores = {(r["HomeTeam"].upper(), r["AwayTeam"].upper()): r
              for r in csv.DictReader(io.StringIO(data.decode("utf-8-sig"))) if r["FTHG"]}
    counts = Counter()
    excluded = []
    groups = defaultdict(Counter)
    league_agreement = defaultdict(Counter)
    source_ids = {}
    for f in fixtures:
        pair = f["home"], f["away"]
        eid = by_pair.get(pair)
        if eid is None or pair not in scores:
            raise ValueError(f"Cross-source fixture identity missing for {pair}")
        game = docs[eid]
        football = scores[pair]
        ht = [int(football[k]) for k in ("HTHG", "HTAG")]
        final = [int(football[k]) for k in ("FTHG", "FTAG")]
        if list(pair) != game["teams"] or final != game["ft"] or final != [int(f["home_score"]), int(f["away_score"])]:
            raise ValueError(f"Cross-source final score mismatch for {pair}")
        counts["independentFinalScoresMatched"] += 1
        same_shots = all(f[k] for k in ("Tiri_home", "Tiri_away")) and game["shots"] == [
            float(f["Tiri_home"]), float(f["Tiri_away"])]
        if same_shots:
            counts["bothTeamShotTotalsAlsoAgreeWithLeagueReport"] += 1
        shot_counts = [0, 0]
        periods = [[], []]
        seen = set()
        for pid, period, clock, side, typ, _ in game["timeline"]:
            if pid in seen or period not in (1, 2) or side not in (0, 1):
                raise ValueError(f"Invalid event {pid} in {eid}")
            seen.add(pid)
            shot_goal = typ in {"goal", "goal---free-kick", "goal---header", "goal---volley", "penalty---scored"}
            own = typ == "own-goal"
            if not (own or shot_goal or typ in {"shot-on-target", "shot-off-target", "shot-blocked",
                       "shot-hit-woodwork", "penalty---missed", "penalty---saved"}):
                raise ValueError(f"Unrecognized ESPN event {typ} in {eid}")
            shot_counts[side] += not own
            sec = clock - 2700 * (period - 1)
            if sec < 0:
                raise ValueError(f"Invalid period clock in {eid}")
            periods[period - 1].append((sec, side, not own, shot_goal, side if own or shot_goal else None))
        source_ids[f["match_id"]] = eid
        if shot_counts != game["shots"]:
            excluded.append({"id": eid, "fixture": list(pair), "timelineShots": shot_counts,
                             "boxscoreShots": game["shots"]})
            continue
        tally_match(groups, periods, ht, final)
        counts["retainedHalfAndFullScoresAndBothTeamShotsReconciled"] += 1
        if same_shots:
            tally_match(league_agreement, periods, ht, final)
            counts["retainedAlsoMatchingBothLeagueShotTotals"] += 1
    return groups, {"selection": "All 120 official fixtures from rounds 1-12, 2026/27. Each team, half-time and final score are verified against Football-Data. Final scores also match the league reports. Shot reconstruction must match both teams' ESPN boxscore; discrepant fixtures are excluded as whole matches. Shot totals vary between providers.",
        "scoreCrossCheck": score_url, "fixtureSource": PUBLIC["BASE"] + "data/processed/matches.csv",
        "espnSummaryPattern": ESPN + "summary?event={eventID}",
        "exampleLeagueReport": "https://images.legaseriea.it/image/private/fl_attachment/prd/zpzoafpvojl3fj4zkd9e.pdf",
        "checks": dict(counts), "excluded": excluded, "espnEventIDsByFixture": source_ids,
        "alsoMatchingLeagueShotTotalsSensitivity": tables(league_agreement),
        "retrievedSummariesSha256": hashlib.sha256(json.dumps(docs, sort_keys=True,
                 separators=(",", ":")).encode()).hexdigest()}


def display(counts):
    seconds = counts["seconds"]
    rate = WY["ratio"]
    result = {"minutesAtScore": round(seconds / 60, 3)}
    for side in ("leading", "trailing"):
        shots, goals = counts[side + "Shots"], counts[side + "ShotGoals"]
        result[side] = {"shots": shots, "shotGoals": goals, "allGoals": counts[side + "AllGoals"],
                        "shotsPer90": rate(5400 * shots, seconds), "conversion": rate(goals, shots)}
    return result


def tables(groups):
    report = {}
    for state in ("1-0", "2-1", "3-2+", "anyOneGoalMargin"):
        bands = {b: sum((c for (s, bb), c in groups.items() if b == bb and
                         (s == state or state == "anyOneGoalMargin")), Counter()) for b, _, _ in SPLITS}
        report[state] = {"all90": display(sum(bands.values(), Counter())),
                         "byRegulationMinute": {b: display(c) for b, c in bands.items()}}
    return report


def main():
    modern, checks = contemporary()
    doc = {"method": "Use score immediately before each attempt; allocate each interval to the score and time band in force then. Minutes 0-30, 30-60 and 60-90 are left-closed, right-open. Exclude stoppage time from rates but carry all goals forward; a 45+ goal changes the second-half starting score. Both sides receive equivalent exposure. Shot conversion excludes own goals. Score 3-2+ pools all one-goal margins where the leader has at least three goals. These are descriptive game-state comparisons; minutes, squad strength, dismissals and other confounders differ. Inspect the denominators before interpreting small cells.",
           "interpretation": [
               "两个样本的一球落后方都在第60至90分钟创造更多射门。2017/18该时段落后方与领先方分别658、543射，本季前12轮可核对的118场分别268、197射。",
               "1–0时，落后方每90分钟的射门优势较小。2017/18为11.51比10.99，覆盖9444分钟。本季为13.98比12.96，覆盖2736分钟。2–1时该差距更大，两个样本分别为12.94比10.10与15.03比11.15，落后方的射门转化率均较低。",
               "3–2及更高的一球差时，落后方在两个样本中都较少射门。2017/18仅373分钟，37比48射；本季仅171分钟，15比22射。样本稀少，无法估计可靠的独立系数。"
           ],
           "2017-18": {"matches": 380, "source": "https://figshare.com/articles/dataset/Events/7770599",
                       "fixtures": "https://figshare.com/articles/dataset/Matches/7770422",
                       "tables": tables(wyscout())},
           "2026-27Rounds1-12": {**checks, "tables": tables(modern)}}
    out = ROOT / "docs/chase-state-reference.json"
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
