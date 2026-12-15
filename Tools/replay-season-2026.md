# Serie A 2026/27, rounds 1-15 replayed (148 played fixtures)

`node Tools/replay-season.mjs --seeds=24` plays every fixture already played for real with the real
starting elevens and substitutes (Tools/season-replay-2026.json), the walk-forward forecast (each
fixture sees only earlier results) and real league minutes before kickoff. `--auto` lets the engine
pick both elevens instead.

| | real | forecast | sim, real XI (before) | v1: offsets vs 4-3-3 | v2: offsets over random pairs, boards from rating groups | v3: + 5-2-x depth, wider cap | sim, auto XI |
|---|---|---|---|---|---|---|---|
| RPS (lower is better) | | .1920 | .1951 | .1916 | .1845 | **.1823** | .1991 |
| log loss | | .9275 | 1.0285 | .9533 | .9331 | .9522 | .9853 |
| goals per match | 3.07 | 2.80 | 2.36 | 2.70 | 2.90 | 2.87 | 2.76 |
| home / draw / away | .48 / .20 / .32 | .41 / .26 / .33 | .38 / .29 / .33 | .39 / .29 / .32 | .41 / .26 / .33 | .42 / .25 / .33 | .41 / .27 / .33 |
| club points vs real, r / mean miss | | .84 / 4.04 | .87 / 3.77 | .85 / 3.68 | .86 / 3.63 | .86 / 3.45 | .83 / 3.92 |

v2 board reading: two or four centre-backs (rating group CB) make a back four, three a back three whose
wide defenders (FB/W) play as wing-backs; one striker with two wide or attacking forwards is 4-3-3 or
3-4-2-1, one striker behind two defensive midfielders 4-2-3-1. This season: 3-5-2 98 sides, 3-4-2-1 70,
4-3-3 60, 4-4-2 35, 4-2-3-1 16 (role counts alone gave 28 sides of 5-2-3).

## Cause of the goal shortfall with real elevens: the board

Real elevens are played on the board their roles give (3-5-2, 5-3-2, 4-2-4, 5-2-3, ...). Against a
4-3-3 on the same fixtures and seeds (Tools/fit-shape-offsets.mjs, 760 matches per board), most boards
scored far from their forecast: 4-2-3-1 x0.74, 4-2-4 x0.53, 4-3-1-2 x0.44, 5-2-3 x0.41, while three-at-
the-back boards scored x1.3-1.5. Real sides do not (Serie A 2017/18 replayed: every common shape
within 7% of the forecast). A deep midfield pair under a far line (4-2-3-1, 4-2-4, 5-2-3) could not
reach the final third: final-third passes per match 55 and 42 against 116 for 4-3-3.

Fix: model.shapeModel.goals, each board's log effect on its own and its opponent's goals, divided
back out of the plan (engine, before strengthPlan). v1 measured them against a 4-3-3 only; games with
no 4-3-3 side then stayed off (4-4-2 v 4-4-2 x0.90, 5-2-3 v 5-3-2 x0.89, draws 32-35% against a
forecast 25%). v2 fits them over random pairs of boards (half against 4-3-3) with one more offset,
shapeModel.pair, for games where neither side plays 4-3-3. v3: 5-2-3 and 5-2-1-2 stayed at x0.79-0.87
however large the offset (the side never reached the final third), so their midfield pair now stands
at .54/.52 of the pitch instead of .46/.44 (both boards are outside the six that set position homes, so
nothing else moves): without offsets they score x0.92-0.95. The offset cap is 2.3. After refinement all
21 boards are within 5.5% for goals scored and conceded (12,000 matches per pass, se about .045). A
board changed during play now moves the plan by the change in offsets (s.shapeOffsets, frozen at
kickoff). Computer-run clubs play 4-3-3, so their matches do
not change; the user's own board and the replays do.

Serie A 2017/18 replay (Tools/replay-card.mjs, 10 seeds; boards there come from role counts): RPS .2005
(before) / .1961 (v1) / .2014 (v2) / .1996 (v3), club points r .954 / .940 / .955 / .953, goals per side 1.46 / 1.46 / 1.52 / 1.50
against a real 1.34 (the replay goal level is a trained knob; run 11 / the next refit should absorb it).

## Still open (not fixed here)

- This season is high scoring and home heavy: 3.07 goals, 48% home wins, 20% draws against 2.43 goals
  and 39% home wins in 2025/26. The forecast follows only part of it (2.80 goals, 26% draws). The
  forecast is well calibrated on draws, home wins and goals in every season 2018-2025, and letting the
  league goal level move within the season (kMu .01-.05) improves 1X2 log loss by .0003 but worsens
  the goal loss by .001-.009 over 2018-2025, so it stays off.
- Even 4-3-3 v 4-3-3 draws about 3 points more than the forecast (card row drawVsForecast, training).
- Clubs the forecast misses most: Lazio (39 real vs 28.5 simulated points), Milan (34 vs 26), Udinese
  (9 vs 19.5), Napoli (20 vs 27).
- Roster gaps: starters missing from our rosters (Akanji 12 starts, Masini 12, Hutchinson 4, ...).
- The bundled season.json stops at round 13 (rounds 14-15 come from the in-app sync).

## Win/loss calibration (forecast layer)

Scoreline analysis (148 matches, 40 seeds): the sim's exact-score log loss (3.20) beats
sampling the forecast itself 40 times (3.35), and its margin distribution matches
2018-25 Serie A; this season simply has more big wins. The remaining gap is in the
forecast: favourites priced 40-70% won 4-7 points more often than forecast in 2018-25.
`ratingModel.params.sharpen` (.2) and `drawGap` (-.1) recalibrate the 1X2 probabilities
in `Ratings.outcome` and reweight the score matrix by result region, goals unchanged.
Leave-one-season-out 2018-25: log loss .97538 -> .97323, RPS .19406 -> .19329 (6 of 8
seasons better). This season's forecast RPS .1920 -> .1904. The sim does not change
(it is driven by expected goals).

## Run 14 diagnosis (2026-12-15): why card training no longer moves the results

- Objective: 1X2 log loss of this season's played fixtures replayed with the real elevens, from each side's mean
  simulated goals shrunk towards its plan (k = 3 pseudo-runs; `CARD_SEASON`, rows `seasonLL*`). Main model: rounds
  1-10 .863-.884 by seed at 8 runs, rounds 11-15 .96-1.00; plan alone .879 / .968; forecast goals alone .921 overall.
- Screening (one knob at a time, +-.2 of its range, 4 runs per match): 21 of 85 knobs leave the result exactly
  unchanged (all `ie_*`, cross/foul habits, receiver duel); the others move it by less than the simulation noise
  (+-.02-.04), so CMA-ES cannot see result gains through them.
- Result layer (plan = forecast x eleven strength x missing regulars) is deterministic and evaluates in about a
  second. On this season lineupModel k .17 -> .5 (availability x .5) gains .011 (se .009), but on the 2017/18
  replays of the five leagues (1,825 matches) the same change loses .000-.016 per league: k .17 / availability x 1
  stays. Result accuracy is at the limit of the inputs; gains need better data, not more training.
