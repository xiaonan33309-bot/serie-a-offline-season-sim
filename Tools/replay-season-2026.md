# Serie A 2026/27, rounds 1-15 replayed (148 played fixtures)

`node Tools/replay-season.mjs --seeds=24` plays every fixture already played for real with the real
starting elevens and substitutes (Tools/season-replay-2026.json), the walk-forward forecast (each
fixture sees only earlier results) and real league minutes before kickoff. `--auto` lets the engine
pick both elevens instead.

| | real | forecast | sim, real XI (before) | sim, real XI (shape offsets) | sim, auto XI |
|---|---|---|---|---|---|
| RPS (lower is better) | | .1920 | .1951 | **.1916** | .1991 |
| log loss | | .9275 | 1.0285 | .9533 | .9853 |
| goals per match | 3.07 | 2.80 | 2.36 | 2.70 | 2.76 |
| home / draw / away | .48 / .20 / .32 | .41 / .26 / .33 | .38 / .29 / .33 | .39 / .29 / .32 | .41 / .27 / .33 |
| club points vs real, r / mean miss | | .84 / 4.04 | .87 / 3.77 | .85 / 3.68 | .83 / 3.92 |

## Cause of the goal shortfall with real elevens: the board

Real elevens are played on the board their roles give (3-5-2, 5-3-2, 4-2-4, 5-2-3, ...). Against a
4-3-3 on the same fixtures and seeds (Tools/fit-shape-offsets.mjs, 760 matches per board), most boards
scored far from their forecast: 4-2-3-1 x0.74, 4-2-4 x0.53, 4-3-1-2 x0.44, 5-2-3 x0.41, while three-at-
the-back boards scored x1.3-1.5. Real sides do not (Serie A 2017/18 replayed: every common shape
within 7% of the forecast). A deep midfield pair under a far line (4-2-3-1, 4-2-4, 5-2-3) could not
reach the final third: final-third passes per match 55 and 42 against 116 for 4-3-3.

Fix: model.shapeModel.goals, each board's log effect on its own and its opponent's goals against
4-3-3, divided back out of the plan (engine, before strengthPlan). After three refinements 18 of 21
boards are within 6% of 4-3-3 for goals scored and conceded; 5-2-3 (x0.80), 5-2-1-2 (x0.82) and
4-3-1-2 (x0.91) stay short at the offset cap. Computer-run clubs play 4-3-3, so their matches do
not change; the user's own board and the replays do.

Serie A 2017/18 replay (Tools/replay-card.mjs, 10 seeds): RPS .2005 -> .1961, club goals r .923 -> .901,
club points r .954 -> .940.

## Still open (not fixed here)

- This season is high scoring and home heavy: 3.07 goals, 48% home wins, 20% draws against 2.43 goals
  and 39% home wins in 2025/26. The forecast follows only part of it (2.80 goals, 26% draws), and the
  simulation adds draws on top (29%). 148 matches is about two standard errors; refitting the forecast
  on them would overfit, so the walk-forward rating update rate is left for a later season-level check.
- Clubs the forecast misses most: Lazio (39 real vs 28.5 simulated points), Milan (34 vs 26), Udinese
  (9 vs 19.5), Napoli (20 vs 27).
- Roster gaps: starters missing from our rosters (Akanji 12 starts, Masini 12, Hutchinson 4, ...).
- The bundled season.json stops at round 13 (rounds 14-15 come from the in-app sync).
- A board changed during a match is not compensated (the plan is frozen at kickoff).
