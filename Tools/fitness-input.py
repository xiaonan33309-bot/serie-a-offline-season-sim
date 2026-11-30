"""Freeze Serie A round-nine player observations before the first round-ten kickoff."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import runpy


ROOT = Path(__file__).resolve().parents[1]
SOURCE = runpy.run_path(str(ROOT / "Tools/player-reference.py"))


def main():
    season = json.loads((ROOT / "Touchline/Resources/season.json").read_bytes())
    fixtures = {(f["round"], f["home"], f["away"]): f for f in season["fixtures"]}
    cutoff = min(f["kickoff"] for f in season["fixtures"] if f["round"] == 10)
    matches = [m for m in SOURCE["source"]("matches") if int(m["giornata"]) <= 9]
    historical = {}
    for m in matches:
        key = (int(m["giornata"]), SOURCE["CLUB"][m["home"]], SOURCE["CLUB"][m["away"]])
        f = fixtures[key]
        score = [int(m["home_score"]), int(m["away_score"])]
        assert f["score"] == score and f["status"] == "final" and f["kickoff"] < cutoff
        # All selected Serie A kickoffs took place before midnight UTC.
        actual_day = datetime.fromtimestamp(f["kickoff"], timezone.utc).strftime("%d/%m/%Y")
        assert actual_day == m["match_date"], (f["id"], actual_day, m["match_date"])
        historical[m["match_id"]] = f
    assert len(historical) == 90
    rows = [r for r in SOURCE["source"]("players") if r["match_id"] in historical]
    records, skipped = SOURCE["observations"](season["players"], rows)
    players = SOURCE["snapshot"](matches, records, 9)
    for player, _, match, stats in records:
        f = historical[match]
        if f["kickoff"] >= cutoff - 14 * 86400:
            players[player].setdefault("recentAppearances", []).append(
                {"fixtureID": f["id"], "kickoff": f["kickoff"], "minutes": stats["minutes"]}
            )
    for p in players.values():
        if "recentAppearances" in p:
            p["recentAppearances"].sort(key=lambda a: a["kickoff"], reverse=True)

    provenance = {
        "scope": "Both legs of the 2026/27 round robin played hypothetically at the first round-ten kickoff, with fixed teams and observed club league appearances from the preceding 14 days. Cup, continental and national-team workload are unknown. Missing player rows stay unknown. All registered players are treated as available in this study.",
        "observedThroughRound": 9, "matches": len(matches), "rows": len(rows),
        "matchedAppearances": len(records), "unmatched": skipped, "matchedPlayers": len(players),
        "playersWithDatedRows": sum("recentAppearances" in p for p in players.values()),
        "playerSource": SOURCE["BASE"] + "data/processed/players.csv",
        "scheduleSource": SOURCE["BASE"] + "data/processed/matches.csv",
        "sourceHashes": SOURCE["FILES"],
    }
    dest = ROOT / ".cache/fitness-input.json"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps({"kickoff": cutoff, "players": players, "provenance": provenance},
                               sort_keys=True, separators=(",", ":")), encoding="utf-8")
    print(f"{len(players)} matched players at {cutoff}; sha256 {hashlib.sha256(dest.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
