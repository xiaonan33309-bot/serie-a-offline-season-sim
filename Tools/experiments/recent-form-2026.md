# Recent form and xG/xA-calibrated ratings: result test (2026-12-15)

Question: do player recent form (recent minutes, recent match marks) or ratings calibrated
with xG/xA improve 1X2 forecasts of real results? Gate: a clear gain on this season's real
results, out of sample, with no future information. **Result: none passes; nothing shipped.**

Scores are paired differences against main (negative = better), mean ± standard error.

## Five 2017/18 Wyscout leagues, walk-forward (1,678 matches, leave-one-league-out)
`recent-form-prep.py` -> `recent-form-features.py` -> `recent-form-eval.py` (WY_DIR = training-data branch).
Every feature uses only matches before kickoff. Baseline log loss .9690, RPS .1952.

| feature | d log loss | note |
|---|---|---|
| missing regulars, season minutes | -.0006 ± .0008 | own -.013, opp +.018 |
| missing regulars, minutes decayed .8 / round | -.0009 ± .0010 | |
| missing regulars weighted by xG+xA share | -.0001 ± .0008 | |
| eleven's prior xG+xA/90 vs regulars | -.0010 ± .0008 | own coef +.23 (se .08) |
| eleven's prior goals+assists/90 vs regulars | -.0012 ± .0011 | |
| last-3 xG+xA form of the eleven | -.0007 ± .0009 | |
| players without recent minutes ("rust") | -.0003 ± .0006 | |

Note: the shipped availabilityModel (-.067/+.088) was fitted with whole-season minutes (future
information); walk-forward the effect is about a fifth of that.

## This season, plan layer (148 matches, `Tools/plan-season.mjs`)
Main: RPS .1879, log loss .9142 (forecast alone .1904 / .9228).

| change | d RPS | d log loss |
|---|---|---|
| regulars from minutes decayed .7 / round | -.0016 ± .0024 | -.0038 ± .0084 |
| FotMob xG/xA z added to ratings (x1-4) | -.0001 ± .0006 | -.0003 ± .0018 |
| FotMob match rating added to ratings (x4) | -.0030 ± .0007 | -.0098 ± .0024 (season averages include the predicted match: leakage) |
| Fantacalcio marks before kickoff added to ratings (`marks-in-ratings.mjs`) | -.0005 ± .0005 best | -.0015 ± .0016 best |
| eleven's mark level / last-3 / trend vs opponent (`marks-side-form.mjs`, leave-one-round-out) | +.0004 to +.0020 | +.0013 to +.0065 |
| walk-forward availability coefficients | -.0010 ± .0036 | -.0032 ± .0112 |

The FotMob match-rating "gain" disappears once marks are taken only from earlier rounds,
so it was leakage. Per-round Fantacalcio marks are now kept in Tools/web-evidence.json
(`marks: [[round, mark], ...]`) for later tests.

## Missing regulars refitted walk-forward (2026-12-16, policy 16)

`python3 Tools/fit-availability.py WY_DIR` now builds the regulars from minutes before kickoff
(what the app has). Five leagues, leave-one-league-out, 1,678 matches:

| availability | log loss | RPS |
|---|---|---|
| none | .9690 | .1952 |
| policy 15 (-.067 / +.088, centre 1.925, fitted on whole-season minutes) | .9743 | .1970 |
| walk-forward refit (-.013 / +.018, centre 2.25) | .9684 | .1951 |

Refit vs policy 15: log loss -.0058 ± .0030, RPS -.0019 ± .0012. Policy 15's coefficients on
pre-match minutes were worse than no factor at all.

This season (148 matches): plan layer RPS .1879 -> .1869 (-.0010 ± .0036), log loss .9142 -> .9110.
Full simulation, real elevens, 48 runs per match: RPS .1827 -> .1868 (+.0042 ± .0059), log loss
.9122 -> .9337 (+.0215 ± .0296): within the noise, and policy 15 was selected with this season's
replay as its guard, so this season favours it.
