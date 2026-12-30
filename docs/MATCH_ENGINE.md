# How the match engine works

The simulator plays one possession at a time. A pass changes who has the ball and where the next decision happens. A shot samples its outcome at that location. Goals update the score immediately in the simulation state, and the display reveals the event as the ball arrives. The clock, tactics and reports all read the same match state.

| Responsibility | Implementation |
| --- | --- |
| Verify a real fixture, refresh player inputs, select lineups, start and settle matches | [LeagueStore.swift](../Touchline/LeagueStore.swift) |
| Normalize availability, positions, season totals, recent appearances and verified results | [feeds.js](../Touchline/Resources/feeds.js) |
| Choose runs, passes and shots, handle restarts and return player statistics | [engine.js](../Touchline/Resources/engine.js) |
| Restore sessions, apply timed commands, compute display deltas and forecast the final whistle | [device.js](../Touchline/Resources/device.js) |
| Persist checkpoints, terminal results and real or simulated player reports | [Storage.swift](../Touchline/Storage.swift) |

## What enters a match

The live-season path permits one reservation per fixture and has no time window: a fixture can be started before its real kickoff, after the real match or without a kickoff time, online or offline. `windowReason` returns `used` once the fixture has a draft, a result or an abandonment, and `open` otherwise. Matches start with the data already on the device, which the app keeps current on its own schedule. The app validates both squads before reserving the fixture. Open mode uses registered players and leaves unconfirmed injuries and suspensions unknown. The optional Sportmonks path can add provider-backed availability and player statistics. The match then runs locally in JavaScriptCore. Tests can construct a fixture directly with invented data.

New match snapshots expose their input provenance. `dataChannel` identifies the user's choice. `dataMode` is `open` when both squads use public inputs, `licensed` when both have usable provider records, or `mixed` when only one does. Eligible local provider records can be reused. `usedCachedData` indicates that the selected operation used saved inputs without a successful update. `verifiedAt` is the start-window check time. `rosterAsOf` records the public squad publication date when available. `availabilityAsOf` records the original observation time of the provider absence check, taking the earlier time when both teams have coverage. Legacy snapshots can omit these fields. Resumption preserves the starting inputs and random state.

`Engine.make` builds the two lineups, assigns shirt numbers, initializes fresh match statistics and freezes the inputs used for new decisions. Each side needs eleven distinct eligible starters, including a goalkeeper. The automatic lineup considers registered positions and evidence of positional fit. A saved manager selection takes precedence when valid. Keep a missing provider statistic distinct from an observed zero.

| Input | How it changes play |
| --- | --- |
| Player skill | Passing uses `(completed + 48) / (attempts + 60)` and finishing uses `(goals + 2) / (shots + 20)` when the denominators are usable. Bounds limit extreme values. Each skill mixes season and recent estimates with a recent weight of `0.38 × recentMinutes / (recentMinutes + 120)`. |
| Playing habits | At least 450 season minutes qualify a player for a comparison with positional action rates. Departures from those rates influence shot volume, receiving passes, take-ons, long balls, crosses, chance creation and interceptions. Key-pass and interception comparisons require a sufficiently broad reference from the same source. Nationality and language are display fields. |
| Fitness | Observed minutes from the previous 14 days contribute `minutes / 90 × 2^(−hoursSinceKickoff / 36)` per appearance. Starting load scales by 0.24 for outfield players and 0.09 for goalkeepers and is capped at 0.28. Committed movement then accumulates sustained effort and short bursts. An age term modifies high-intensity effort. This produces a game estimate of readiness. |
| Club strength and form | Historical team ratings provide attack and goals-conceded parameters. The recent-form adapter uses up to ten subsequently verified league results outside the original training set. It compares goals with expectations for the actual opponents and venues, using a 56-day half-life and 12 goals of smoothing on both sides of each ratio. Positive defensive adjustment means the team conceded more than expected. Each log adjustment is capped at ±0.10. The attacker's attack and opponent's defence combine once into a shot-frequency multiplier capped in log space at ±0.18. |

## Team strength and pre-match forecasts

[ratings.js](../Touchline/Resources/ratings.js) keeps a log attack rating `a` and a log defence rating `d` for every club (positive defence concedes more). Before a match it predicts `λhome = exp(μ + H + s·(a_home + d_away))` and `λaway = exp(μ + s·(a_away + d_home))`. After the match every rating moves by `k × (goals − λ)`, the gradient of the Poisson log-likelihood, so a surprising result moves the ratings more than an expected one. This is a goal-based Elo for attack and defence separately, in the line of Maher (1982), Dixon and Coles (1997), Koopman and Lit (2015) and the pi-ratings of Constantinou and Fenton (2013). Clubs learn faster in their first matches of a season; promoted clubs carry their Serie B ratings across a fitted league gap; a club with no history starts from a fitted newcomer prior. `s < 1` tempers lopsided matchups. Score probabilities use the Dixon–Coles low-score correction `ρ`.

The parameters are fitted by [fit-ratings.mjs](../Tools/fit-ratings.mjs) on a walk-forward pass over 5,708 Serie A and Serie B results from 2017/18 to 2025/26 ([build-ratings-history.mjs](../Tools/build-ratings-history.mjs), openfootball, CC0). The objective combines the ranked probability score (RPS) of 1X2 forecasts with the Poisson deviance of each side's goals, tuned on 2019/20–2023/24. On the untouched 2024/25 and 2025/26 seasons the RPS is 0.187 and 0.202 against 0.227 and 0.233 for base rates, and the 1X2 log loss on 2025/26 is 0.997 against 1.007 for the previous static Dixon–Coles ratings on the same held-out season. Predicted and actual goals per match agree within 0.05. Recent research finds that well-tuned rating systems of this kind match far more complex machine-learning models for 1X2 forecasting, and that shot-based (xG) inputs help mostly after the match; no free, redistributable xG feed covers Serie A, so goals drive the ratings.

The app replays the bundled history plus this season's finished fixtures. A fixture's forecast uses only results from earlier days, so a past fixture shows what the model would have said before it was played. New results from the automatic update change all later forecasts.

When a match starts, `strength: {goals, probs, asOf}` freezes a `strengthPlan` into the checkpoint. It replaces the static team model, the venue share and the recent-form multiplier: side `i` shoots `shotScale × (λi/1.35)^shotResponse` times as often and converts chances `finishScale × (λi/1.35)^finishResponse` times as well, before player skill, location, goalkeeper, score and manpower apply. Stronger sides therefore create more and better chances, as in shot and xG data. [calibrate-strength.mjs](../Tools/calibrate-strength.mjs) sets these four constants by playing the bundled season with the bundled squads: simulated goals regress on forecast goals with slope 0.96, the mean differs by 0.04 goals, and simulated home/draw/away rates of 42.2/26.4/31.4% compare with forecasts of 41.4/25.4/33.3%. These figures are for decision version 3; the learned process below was recalibrated the same way. On independent seeds the engine produced 2.86 goals, 26.3 shots and 8.6 attempts on target per match. Checkpoints without a strength plan keep the earlier team model and their original random sequence.

## Season odds

My Club's season target page shows how likely each club is to win the title, finish in the top four or top six, or go down. [season-odds.js](../Touchline/Resources/season-odds.js) plays the remaining fixtures out 4,000 times from the forecasts' expected goals, with simulated scores counted as played, on a background thread. It never touches a match, a forecast or a saved result.

- **Ranking** follows the league's rules for 2026/27 ([FIGC decree 244](https://files.figc.it/version/c:ZmUzYzk0MzUtMzU0Zi00:YTk3YzZiZGEtYmExYi00/244%20-%20Deroga%20art.%2051%20NOIF%20-%20Determinazione%20classifica%20Campionato%20Serie%20A%20ss%202026%20-%202027.pdf)): points, then points and goal difference in the matches between the level clubs, goal difference, goals scored and lots. Two clubs level at the top play one match and two clubs level at places 17 and 18 play two legs, both without extra time.
- **Rating error.** Playing every match from the ratings as they stand treats them as exact, and the same small error then counts in every remaining match. Each run therefore draws one lasting error for every club's attack and defence, normal with standard deviation 0.11 in log goals (`spread`).
- **Next match.** The runs are also split by the result of the club's next match, which gives the chance of meeting the target after a win, a draw or a defeat. A result seen in fewer than 50 runs shows no figure.

[check-season-odds.mjs](../Tools/check-season-odds.mjs) stops the eight seasons from 2018/19 to 2025/26 at eight points each and compares the odds with the real final tables. The log loss of champion, top four and relegation together is 0.441 against 0.449 without the rating error and 1.122 for equal chances. Choosing the spread without the season it is judged on picks 0.11 every time; the gain is 0.0079 with a standard error of 0.0040, better in the last five seasons and slightly worse in the first three (`--runs=2000`). The 10–90% points range holds the real total 83% of the time (79% without the error), and 76% against 73% before the first match. Eight seasons are few, especially for the title, and the rating parameters were themselves tuned on 2019/20–2023/24. openfootball lacks ten matches of 2024/25, so that season is judged on the table of the other 370.

## Players, lineups and team instructions

**Player abilities from public data.** Without a licensed provider, [feeds.js](../Touchline/Resources/feeds.js) `publicPlayerStats` reads the Wikipedia pages the app already downloads for match reports. The Italian club season articles' `{{Statistiche dei giocatori}}` table gives Serie A appearances, goals (conceded, as a negative number, for keepers) and cards; the English articles' "Appearances and goals" table gives starts and substitute appearances; the published assist leaders add assists. Rows are matched to the registered squads by club and name. Minutes are estimated as `84 × starts + 22 × substitute appearances`, or `72 × appearances` without an English table. Goal involvement per 90 becomes a per-position z-score, shrunk by `minutes / (minutes + 600)`. `publicEstimate` in the engine turns these into the inputs the engine already uses: appearances and cards as observed counts; rating `6.7 + 0.35 × involvement z`; finishing `0.1 × (goals + 4) / (positional goals per 90 × minutes / 90 + 4)` within [0.08, 0.13], shrunk hard because goals also reflect chance volume. Where a source provides shots and expected goals the same function uses them instead. Every estimate equals the engine default for a league-average player, so team totals stay on the calibrated forecast; with synthetic statistics for every squad, the bundled season moved by 0.03 goals per match. Licensed statistics take precedence. Passing, tackling and saves have no free, reusable source and keep their defaults.

**Lineup strength.** When both elevens have public statistics, `lineupEffect` compares each chosen eleven with the side's strongest available eleven. Attack is the sum of outfield players' goal contributions per 90 (goals + assists, or npxG + xA where available), shrunk to a positional prior over 600 minutes; the side's expected goals scale by `√(chosen / strongest)` within [0.85, 1.05]. Defence follows how regularly the keeper, defenders and half of the midfield play; the opponent's expected goals scale by `((strongest + 0.5) / (chosen + 0.5))^0.25` within [0.97, 1.10]. A full-strength eleven leaves the forecast unchanged. These factors are gameplay assumptions bounded to stay small next to the rating model.

**Team instructions.** Each side has mentality, pressing, tempo and width, each −1, 0 or 1, with constants in `model.instructionEffects`. All zero replays the calibrated engine exactly. Mentality scales a side's shot rate by `exp(0.12m)` and the opponent's by `exp(0.12m)`, lowers its own chance quality slightly and raises the opponent's (`exp(−0.03m)`, `exp(0.06m)`). Pressing makes the opponent's passes fail more often (−0.025 success), adds fouls (+25%) and fatigue (+40% sustained load), and gives better and slightly more chances to an opponent that beats the press. Tempo shortens decisions by 15% per step, adds shots and fatigue and costs a little passing accuracy. Width favours crosses and wide receivers. [calibrate-instructions.mjs](../Tools/calibrate-instructions.mjs) plays every fixture with one instruction set against a balanced opponent: on two seeds an attacking favourite gained 0.05 points per match while an attacking underdog lost 0.07; a defensive underdog gained 0.09; a high press helped favourites (+0.07) and cost underdogs (−0.04) and six fitness points; no setting wins everywhere. When a person manages one side, the other manager sits deep as a clear underdog, presses as a clear favourite, chases a deficit from the 70th minute and protects a lead from the 80th. Watch-mode matches stay balanced so league-wide results keep their calibration.

## Following one attack

1. **Position the teams.** The 105 × 68 metre pitch uses an attacking coordinate system with the goal at `(105, 34)`. The teams switch ends at half-time. Formation slots follow the ball within bounds. The ball-side fullback can overlap, midfielders can offer support and the defending shape narrows. Players move toward these targets with finite speed. SpriteKit interpolates the committed motion for display.
2. **Choose an action.** Ordinary decisions follow the observed time between on-ball actions (decision version 4; three to seven seconds in earlier checkpoints), shortened at a half boundary. The engine considers a shot, a restart, a foul, a carry or a pass as the situation permits. The score and remaining time affect urgency. Playing short-handed changes available teammates, passing lanes and shot frequency. A numerical advantage disappears when both sides have the same number of players.
3. **Pick a receiver.** For each teammate, the engine scores forward progress, change in expected threat (xT), pass length, interception risk, support and the players' habits. It samples from exponentially weighted choices. The xT surface uses 12 × 8 cells. The arrival model estimates whether defenders can reach the midpoint or end of a pass using reaction time, velocity and ball flight. A failed pass is intercepted at the first reachable quarter-flight sample when available. Offside is judged from the receiver's position at release and penalized when involved, with a direct goal-kick exception. [Expected threat model](https://socceraction.readthedocs.io/en/latest/documentation/valuing_actions/xT.html) · [Friends of Tracking pitch-control examples](https://github.com/Friends-of-Tracking-Data-FoTD/LaurieOnTracking)
4. **Decide whether to shoot.** Distance upfield, team matchup, venue, score, the shooter's habits, recent form, manpower and the previous delivery determine the attempt rate. The venue plan allocates chances between the two sides using complementary factors `1 + tanh(edge / 2)` and `1 − tanh(edge / 2)`. A completed ball from a teammate is attributed to the shot only when the shooter received it, it was the immediately preceding event in the same half, and at most eight seconds elapsed. Cross, long-pass and ordinary-pass receptions have separate box and outside-box rates. A controlled dribble leads to a foot shot.
5. **Resolve the attempt.** The location model uses logistic regression on an intercept, distance to goal divided by 15, angle subtended by the 7.32 m goal and a header indicator. The engine adjusts this base rate for finishing, opponent strength, goalkeeper ability and a clear look at goal. Its last open-play adjustment scales the odds: `pFinal = p × scale / (1 + p × (scale − 1))`. A fresh random draw determines the goal. Penalties use a separate base of 89 goals in 126 tagged Italian penalties, adjusted for taker and keeper. The final pre-outcome probability goes into the shooter's simulated xG. Own goals do not add an attempt or xG to a shooter.

## Match time, commands and persistence

All timestamps at the JavaScript boundary are seconds. `elapsed` includes the 900-second half-time break. `play` counts time in playing halves, including their stoppages, and `inHalf` resets at the interval. Each half has 2,700 regulation seconds. The referee accumulates actual simulated restart delays. At regulation time the board shows the number of completed minutes lost. The final whistle uses accumulated seconds, including new delays during added time, and allows an awarded penalty to finish.

The manager may change formation or submit substitutions. A formation remaps the outfield slots. A substitution batch executes at the next stoppage, or immediately during half-time. A team has five changes and three regular substitution windows. A half-time batch consumes players but no regular window. A dismissal removes an on-field player. The engine handles a replacement goalkeeper and abandons a match if a side falls below seven players.

### Cards, injuries and leaving the pitch

Each ordinary caution has its own recorded minute. A second caution can produce a dismissal at the same stoppage. The presentation combines that pair into one second-yellow dismissal graphic. A straight red removes the player immediately and leaves a position that the team cannot fill. The game uses the seven-player minimum for its abandonment decision and accounts for treatment and substitutions in the referee's clock. [IFAB Law 3](https://www.theifab.com/laws/latest/the-players/) · [IFAB Law 7](https://www.theifab.com/laws/latest/the-duration-of-the-match/)

New live matches use a separately seeded incident stream. For each batch of at least 60 eligible simulated seconds, the engine accumulates exposure at a base design rate of 0.034 incidents per active player-hour. Individual weights increase with simulated fatigue and use a 0.70 multiplier for the active goalkeeper. Once exposure crosses a sampled exponential threshold, it selects an on-field player by weight and draws the outcome. Withdrawal has probability 0.32 on a first incident and 0.55 after that player has already played on with an injury. Remaining on the pitch incurs a 3% movement reduction. Treatment adds a sampled 18–45 seconds to the restart delay, or 60–104 seconds for withdrawal. Existing checkpoints without the incident stream keep their original replay.

These coefficients are gameplay assumptions. For scale, the 18-season UEFA Elite Club Injury Study reported 23.8 time-loss injuries per 1,000 player-hours of match exposure. The study defines cases by absence from subsequent participation. This engine also counts brief treatment followed by continued play, so that figure does not estimate its withdrawal probability. Simulated injuries stay inside the match and its simulated player report. They do not update the real-world availability feed. [Ekstrand and colleagues, UEFA Elite Club Injury Study](https://pmc.ncbi.nlm.nih.gov/articles/PMC8458074/)

A withdrawal immediately removes the numbered marker. The manager can select the vacant slot on the substitution screen when a legal replacement is available. The AI chooses for its own team. Goalkeeper vacancies and a possible drop below seven trigger an immediate legal replacement when possible. The original substitution limit and window rules still apply. The archived player report shows the event minute, shirt numbers and names for cards, treatment, withdrawals and completed substitutions. Opening a restored match shows the current incident without replaying earlier animations. Reduce Motion displays the final still.

Background execution follows elapsed time. iOS can suspend the process. A forecast on a copy estimates the finish time so the app can request an OS wake; an actual wake or return to the foreground advances the saved match. An explicit interruption freezes play, including pending commands and the RNG state. A pre-kickoff resume shifts the simulated start by the pause duration; an expired interruption yields no simulated result. Full time commits the score and player reports together. An abandoned match consumes its attempt and contributes no simulated standings or player statistics. Reports are keyed by source, fixture, club and player.

### Consequences across the simulated season

`Engine.seasonConsequences` walks the club's league fixtures before the one being prepared, in kickoff order, whatever order they were simulated in. A simulated fixture uses its own player report; a finished fixture that was not simulated uses the published real bookings. Dismissals give a one-match ban; cautions give a one-match ban at the 5th, 10th, 14th, 17th and every one from the 19th (cautions in a match that ended in a dismissal do not count). Every later league fixture serves a ban. A player forced off injured is out for 1-3 days (19%), 4-7 (23%), 8-28 (42%) or 29-143 (16%), the 2018/19 severity mix of the UEFA Elite Club Injury Study, drawn from a hash of fixture and player so the result is repeatable; a knock played through keeps the player out half the time, for 1-7 days. Minutes from simulated fixtures enter `fitnessProfile` as `simulatedAppearances`. Absent players carry `seasonAbsence` and cannot be selected. Real data are left unchanged.

## Replay and backwards compatibility

The live app picks a nonzero 32-bit seed. The engine advances a xorshift32 state for every random choice. To reproduce an incident, keep the exact engine build, model, verified input snapshot, seed and manager commands with their match times. To reproduce a resumed incident, retain the full JSON checkpoint. A seed by itself cannot recover a different lineup, prior RNG consumption or a timed substitution.

The serialized envelope is `version: 1`. Current games record `rulesVersion: 2` and `decisionVersion: 3`. Fitness, traits and match context have their own version gates. The snapshot contains its xG, xT and team coefficients, venue and shot settings where applicable, prepared player inputs, RNG state, cards, pending changes, motion, clocks and event history. Keep earlier branches when changing simulation behaviour. A checkpoint missing a newer feature must keep its old random draw order and event sequence. Check both the final event log and every player's report.

### Recorded pitch movements

New matches started on the device record the player and ball movements drawn by the live pitch. Reading a completed replay uses its archived track and event log. Playback works after a model update and does not advance the engine or change a result. A save started before movement recording still has its original commentary.

Open **Match replay** from the fixture or its simulated match report. The viewer can pause, scrub, change speed or jump between highlights. It counts an own goal for the opposing side and retains the order of incidents with the same timestamp. The playback clock compresses the halftime interval to two seconds and preserves stoppage time. Reading or seeking in a replay only changes the viewer's position.

Real match reports offer an event replay when a published goal or card has a recorded minute. These reports carry minute-level times and no positional tracking. The viewer shows a running score when the recorded goals account for the final score. With incomplete scoring coverage, it shows the official score at full-time.

The optional `replayPitch` object in the checkpoint contains `version: 1`, an ordered list of player IDs and an array of frames. A frame covers a continuous interval of elapsed match time in seconds, including the halftime break. The first ten integers give the start and end seconds, ball travel and release delay in tenths of a second, the source and receiver roster indices (−1 for an absent player), and the ball's start and end x/y coordinates in decimeters. Each remaining group of five gives one visible player's roster index and start and end x/y coordinates. For goalkeepers the roster index is encoded as `-(index + 1)`, including an outfield player who takes over in goal. Pitch paths use the same interpolation as live play. Halftime substitutions split the stationary frame at the time the change is made.

Each normal checkpoint includes the segments completed so far. Background catch-up records the same segments as foreground advancement. Deadline forecasts discard the track from their private engine copy. Only completed matches expose the track to the player. Three full matches in local regression checks produced approximately 0.5 MB of pitch JSON each.

### A credential-free replay check

Run this from the repository root using Node in ES module mode. The entire lineup and clock are synthetic. The example uses the checkout's model, so it tests replay equality without pinning a particular score to future releases.

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './Touchline/Resources/engine.js';

const model = JSON.parse(readFileSync('Touchline/Resources/model.json', 'utf8'));
const engine = globalThis.Engine;
engine.configure(model);

const clubs = ['A', 'B'].map(id => ({
  id, official: id, homeKit: '173B67', awayKit: 'F0EEE8'
}));
const roles = ['GK', 'DF', 'DF', 'DF', 'DF', 'MF', 'MF', 'MF', 'FW', 'FW', 'FW'];
const players = clubs.map(({ id: club }) => roles.map((role, index) => ({
  id: club + (index + 1), en: club + ' Player ' + (index + 1), club, role,
  number: index + 1, availability: 'available', statsCovered: true, stats: {}
})));
const kickoff = 1_800_000_000;
const game = engine.make({
  f: {id: 'demo', status: 'scheduled', kickoff}, clubs, players,
  now: kickoff - 600, seed: 12345, verified: true
});
engine.advance(game, game.start + 900);
const resumed = JSON.parse(JSON.stringify(game));
const finish = game.start + 10_800;
engine.advance(game, finish);
engine.advance(resumed, finish);
assert.equal(game.phase, 'final');
assert.deepEqual(game.events, resumed.events);
assert.deepEqual(engine.report(game), engine.report(resumed));
console.log('Replay matched', game.score);
```

## The learned match process

New matches use decision version 4: the choices in an attack follow models trained on real match events rather than hand-set rules. [train-match-model.py](../Tools/train-match-model.py) fits them on the public Wyscout event data for Serie A 2017/18 (Pappalardo et al. 2019, CC BY 4.0). The app only simulates Serie A, so since December 2026 only Serie A matches are used: gameweeks 1–30 train the models and gameweeks 31–38 (80 matches) are held out for validation. Against the earlier fit on seven competitions the held-out scores are unchanged (action log loss 0.2876 against 0.2877, destination 3.6853 against 3.6864 per cell, completion AUC 0.7711 in both). The models are stored in `model.json` under `processModel` and frozen into each new match, so a later refit never changes a match in progress.

| Model | What it learns | Held-out check |
| --- | --- | --- |
| Action choice | Multinomial logistic regression for pass, carry/take-on or shot from the zone (nine depth bands, central, half-space and the box), how the player got the ball (pass, long ball, cross, own carry or loose ball), score and minute | Log loss 0.2877 against 0.3775 for constant rates; predicted shot share 2.31% against 2.34% |
| Pass destination | Conditional logit over the 12 × 8 grid: forward and backward distance (each varying with the passer's depth), sideways distance, length, threat gained, the box, crosses and centrality. The engine scores each teammate's receiving point with it, then adds interception risk, support, habits and instructions | Per-cell log loss 3.6864 against 4.5643 for a uniform choice |
| Pass success | Logistic regression on the same pass features, the passer's depth and whether the ball was won loose. The passer's skill and the defenders in the lane adjust it | AUC 0.7711; predicted completion 84.1% against 84.3% |
| Tempo | The observed distribution of seconds between on-ball actions | — |
| Headers | Share of shots that are headers by zone and delivery: crosses and loose balls in the box (aerial duels from set pieces) are headed about 39% of the time, a dribble almost never | — |
| xG | Refitting the shot model on all seven competitions gave a held-out log loss of 0.2596 against 0.2592 for the existing Italian fit, so the existing coefficients stay | — |

A few engine-side scales (`processModel.engine`) translate the learned rates to the engine's own positions and timing: seconds added to each action, a shot and a carry scale, a length and a cross preference, the offside penalty and a completion shift. [calibrate-process.mjs](../Tools/calibrate-process.mjs) sets them so that the bundled season matches the held-out real averages, and [compare-process.mjs](../Tools/compare-process.mjs) prints the comparison. Per team per match, over 760 simulated matches:

| | Previous engine | Learned engine | Real Serie A (held out) |
| --- | --- | --- | --- |
| Passes | 374.74 | 429.99 | 432.94 |
| Pass completion | 80.0% | 83.6% | 83.5% |
| Crosses | 22.9 | 16.41 | 15.78 |
| Long passes (≥ 30 m) | 84.61 | 70.05 | 72.01 |
| Carries and take-ons | 115.18 | 36.36 | 36.41 |
| Shots | 13.06 | 11.7 | 11.26 |
| Headed shots | 0.48 | 1.93 | 1.73 |
| Offsides | 2.07 | 1.93 | 1.99 |
| Fouls | 13 | 14.31 | 13.04 |

Results still come from the dynamic ratings. After the process change the strength plan was recalibrated (`shotResponse` 1.6, `finishResponse` 0.9, `finishScale` 0.95): on 1,520 matches simulated goals follow forecast goals with slope 0.946 (2.873 against 2.858 per match), home/draw/away rates are 40.5/24.8/34.7% against forecasts of 41.4/25.4/33.3%, and the ranked probability score against the forecasts is 0.1943 (0.1952 before). Pressing and tempo effects were retuned so that no instruction set wins points for free. Checkpoints saved with decision version 3 replay with the earlier rules.

**Shooting when the chance is there.** The learned shot share is used as it is inside the penalty area (`boxShotScale` 1): a player in the central box shoots on about 71% of touches, against 73% in the real data. Only shots from outside the box are scaled to the engine's geometry (`shotScale`), and passes into the box that are not crosses carry a small penalty (`boxBias`), so the total number of shots stays at the real level instead of players passing around in front of goal.

## Self-play training

The learned pieces each come from published work: choices cloned from real Serie A events (Pappalardo et al. 2019), pass risk from a pitch-control arrival model (Spearman 2018), threat from Expected Threat (Singh 2018), and, new in decision version 4 with `valueWeight`, a possession value with VAEP labels (Decroos et al. 2019: does the side on the ball score, or concede, within the next ten actions). [train-value-model.py](../Tools/train-value-model.py) fits it with gradient boosting on the ball's location and stores a 24 × 16 grid (`processModel.value`). The engine values each pass the way EPV models do (Fernández et al. 2019): what the destination is worth if the pass arrives, minus what the opponent gains there if it is cut out, minus the current value. `valueSkill` lets better passers choose better options; at the bundled squads' default passing it has no effect.

What remains are engine-side parameters: tempo, shot, carry and cross preferences, pass risk, foul, card and on-target rates, shooting by position, and how strongly the pre-match forecast drives chances (`strengthResponse.shotResponse`, `finishResponse`). Self-play (originally `Tools/self-train.mjs`, now [card-train.mjs](../Tools/card-train.mjs)) tunes all of them together: it plays the bundled season with many candidate settings and moves them with CMA-ES (Hansen 2016), 60 generations of 15 candidates on 285 matches each, the same fixtures and seeds for every candidate in a generation. The loss compares the simulation with real Serie A ([build-selfplay-targets.py](../Tools/build-selfplay-targets.py)): shots, shots on target, fouls, cards and scorelines of 3,420 matches from 2017/18 to 2025/26 (Football-Data.co.uk via datahub.io, public domain), and passing, crossing, carries, headers, offsides, penalties, shot location and who shoots by position from the 380 Wyscout matches. It also requires goals to keep following the pre-match forecasts. The result is kept only if it beats the current parameters on 760 matches with seeds never used in training. After training `finishScale` (1.0) and `shotResponse` (2.5) were set with [calibrate-strength.mjs](../Tools/calibrate-strength.mjs).

Per team per match, 760 held-out matches:

| | Before self-play | After | Real Serie A |
| --- | --- | --- | --- |
| Shots | 11.92 | 11.55 | 11.92 |
| On target | 34.4% | 36.8% | 38.6% (Wyscout 34.9%) |
| Shots from inside the box | 60.9% | 58.3% | 56.9% |
| Penalties won | 0.008 | 0.125 | 0.17 |
| Passes | 432.5 | 459.8 | 443.8 |
| Pass completion | 83.8% | 84.0% | 83.3% |
| Crosses | 16.3 | 19.0 | 16.9 |
| Long passes | 67.6 | 81.7 | 75.0 |
| Carries and take-ons | 36.2 | 36.6 | 37.2 |
| Fouls | 14.3 | 14.4 | 12.9 |
| Yellow cards | 2.11 | 2.56 | 2.18 |
| Draws | 23.8% | 24.7% | 26.0% |

Results still follow the forecasts: on 760 matches goals are 2.899 per match against 2.858 expected (slope 0.956), goal difference slope 0.96, home/draw/away 43.7/22.4/33.9% against 41.4/25.4/33.3%, and the ranked probability score against the forecasts is 0.1903 (0.1943 before). The remaining gap: defenders take 2% of shots against 14% in reality, because corners and set pieces are not simulated.

### Updating without an App Store release

The trained parameters are data, not code. [publish-policy.mjs](../Tools/publish-policy.mjs) writes them to `Models/policy-<version>.json` with a SHA-256 in `Models/manifest.json`. On every open the app reads the manifest from this repository's main branch; when it lists a newer version, the app downloads it, checks the hash, and `Engine.withPolicy` accepts it only if every value is a known parameter inside a safe range. The policy is stored and used for new matches; matches already started keep the parameters frozen into their state. Offline, or if anything fails, the bundled or last good policy stays in use. The [Model and player ratings update](../.github/workflows/model-update.yml) workflow can retrain and publish on request.

## Player ratings

Every registered player has a Touchline rating: an overall score out of 100 and detailed attributes (finishing, heading, dribbling, passing, vision, crossing, tackling, positioning, aerial, pace, stamina, discipline, experience; keepers: reflexes, handling, distribution, positioning, aerial, discipline, experience). [player-ratings.mjs](../Tools/player-ratings.mjs) builds them from free public sources gathered by [build-player-ratings.mjs](../Tools/build-player-ratings.mjs): Italian Wikipedia club season statistics for this season and the two before it, Wikidata (age, height, positions, career and national-team appearances) and the app's club ratings. Attributes those sources measure (finishing from goals, vision from assists, discipline from cards, experience, stamina, aerial and heading from height, reflexes from goals conceded against the club's defence) are fitted; the others are estimates from the detailed position and the player's overall level, and the app marks them with ≈. The overall is league-relative with mean 70. The engine maps the attributes to its skills, centred so a typical player plays exactly as before. The workflow rebuilds the ratings every week and publishes them through the same manifest.

Detailed positions and more measured attributes come from public football websites, read by [web-evidence.mjs](../Tools/web-evidence.mjs) through [web-sources.mjs](../Tools/web-sources.mjs), which obeys each site's robots.txt, waits several seconds between requests to a site, uses an honest user agent and stops at the first refusal or bot challenge, so sites that refuse automated readers (for example FBref, Sofascore, Transfermarkt, ESPN) are skipped. FotMob player pages and Yahoo Sports' Serie A statistics are read. No published figure is stored: for each concept (shots, chances created, tackles, aerial duels, saves, ...) the per-90 rates of every source that has it are averaged and stored only as a z-score within the player's line in `Tools/web-evidence.json`; season counts that several sources publish (minutes, goals, assists, cards) are averaged with the Wikipedia figures. The rating algorithm uses these z-scores to fit the matching attributes, uses the detailed position to choose the position archetype, and lifts or lowers the level with market value and average match rating. Position archetypes are stretched (`positionSpread`), so a centre-back's tackling and aerial ability and a winger's dribbling and pace stand clearly apart.

### Post-match ratings

`Engine.matchRatings(rows)` rates each row of a saved player report out of 10, or returns `null` for an unused player or one with under 15 minutes and no goal, assist, own goal or red card. It adds the weighted actions that matter in the player's line, subtracts what a usual match of that line brings over the same minutes (`ratingUsual`, fitted on one simulated season) and centres the result on 6.6. Ratings are computed when a report is read, so nothing in the match state changes and older saves have them too. The weights are design choices; the spread (standard deviation about 0.7) was set against real Serie A match marks.

`Tools/build-match-ratings.mjs` publishes the same scale for real matches: the average newspaper mark of each player, rescaled. It runs twice a day in `availability.yml`, reads only unrated rounds and the latest two, and leaves the file unchanged when the page no longer parses.

### Character and mood

Each player also has a character, six traits on a 1–100 scale with league mean 65: aggression, composure, flair, shooting appetite (ambition), leadership and determination. They are estimates from the position, cards and fouls, age, caps and career, scoring against creating, dribbling and playing time. With `model.personality` (frozen in each new match as `personalityVersion` 1) they change decisions: shooting appetite raises the shot rate, more so when behind late; flair raises dribbling and lowers the weight a player puts on a pass's interception risk; a side ahead late plays safer passes, less so with composed players; composure helps finishing in a tight game late and from the penalty spot; aggressive players foul and are booked more, more still when frustrated (behind late or in a bad mood), centred so an average league fouls as before. Mood starts from the side's recent form and moves with events (goals scored and conceded, saves, misses, tackles, cards); composed players swing less, a leader on the pitch softens team-mates' setbacks, and mood drifts back towards its starting value. Good mood helps finishing and shot and dribble willingness a little. Matches saved before `personalityVersion` replay unchanged.

### Set pieces

With a trained policy at level 2 (`engine.cornerWin` present) a parried save, a shot that is blocked or deflected wide, and a clearance in the defenders' own box can give a corner. The best crosser takes it; centre-backs and strikers attack it, weighted by aerial ability, and the defending side's best aerial players or keeper contest it. A free kick within range can be struck directly, and a wide or deep free kick can be crossed into the box. Corner and free-kick rates are trained by self-play against the Serie A targets (about 4.9 corners per team per match; defenders take about 14% of shots).

## Pass and shot types

`model.playTypes` (Tools/fit-play-types.mjs on Wyscout's public Serie A 2017/18
events) names every pass and shot with the same geometry the engine uses
(`Engine.passTypeOf`, `Engine.shotTypeOf`):

- Passes: short, long, switch of play, long ball from the back on the counter
  (won in the own half within 10 s), through ball (into the space behind the
  line), low/driven cross, early cross from the 45-degree channel, high cross
  from the byline, and cut-back. The script measures each type's share, how
  often it arrives and how often it leads to a shot within 10 seconds.
- Shots: long-range, placed and power (in the box, chosen by the shooter's
  power against technique and the distance), volley (a foot shot after a high
  ball), header, rebound (within 6 s of the side's previous shot), one-on-one
  (after a through ball or a counter carry, central, no defender within 3 m),
  free kick and penalty. Each open-play type's conversion is compared with the
  location xG; the ratio (shrunk with 4 expected goals of prior) corrects the
  finishing odds: one-on-ones 1.52, rebounds 1.15, volleys 0.84.
- Tactics (`instructions.route`, `instructions.delivery`, -1/0/1, both 0 by
  default): route -1 favours short combinations and through balls, +1 long
  balls on the counter; delivery -1 favours low crosses and cut-backs, +1 early
  and byline high crosses. A high cross makes a header 1.43 times as likely as
  the average cross, a ground ball 0.4 times. A trailing AI side goes direct
  with high crosses from the 80th minute.
- Player skills: the passer's attribute for the type (crossing, vision,
  longPassing, passing) raises the chance to choose it and its completion; the
  shooter's attribute (longShots, heading, technique, power, finishing,
  freeKicks, penalties) changes the odds, and longShots the appetite to shoot
  from distance. All effects are centred on a 65 attribute and neutral tactics.

Defending and goalkeeping skills act the same way, each against the league norm
of the player's position (`playTypes.norms`): interceptions shorten a defender's
reaction to a pass lane, recovery adds speed, tackling, sliding and strength
against the carrier's dribbling and strength decide a carry duel, sliding adds
fouls and tackling removes them, a close marker lowers the chance to shoot and a
close blocker the shot's odds; the keeper's diving lowers every shot's odds,
one-on-one skill those of one-on-ones, sweeping the completion of through balls
and command of the area that of high crosses. Each squad has a captain (ratings `captain`: a known club captain while in the
squad, otherwise the regular with the most leadership, experience and standing,
marked `captainEstimated`). On the pitch the captain's leadership counts 0.6 sd
higher and his composure 0.2 sd, so setbacks shake team-mates less. Club heritage (model.clubHeritage)
is half the long-run rating level and half honours (Serie A, European and cup
titles through 2024/25).

Events carry `passType` and `shotType`; players count throughBalls,
counterBalls, switches, lowCrosses, earlyCrosses, bylineCrosses and cutbacks.

### Shooting in the box, rebounds and long shots

The learned action model sees where the ball is but not who has it, how much space
there is or where teammates stand. Inside the box the shot odds are multiplied by
`exp(lean)` (`model.playTypes.tactics`):

- `boxForward` 0.45 for forwards;
- `boxQuality` 1.0 × log(own xG / 0.12), clamped to [-2.5, 1.2]: a central chance is
  taken, a shot from the byline at a tight angle is not;
- `boxFree` 0.6 when no defender is within 3 m;
- minus `boxSquare` 1.6 when a free teammate in the box has a chance at least 1.6
  times better (the striker in the middle when the ball is out by the byline).

A central forward in the box now shoots about eight times in ten, from the byline
about one in seven. Outside the box `outsideShot` 1.45 restores the real share of
long shots. A save that is not held or turned behind is parried loose in the box
(`parry` 0.8), and a shot blocked by a close defender drops near the shooter
(`blockSpill` 0.5): the nearer player wins it, and an attacker's first touch is a
rebound shot. A cut-back runs along the grass, so it cannot be headed
(`cutbackHeader` 0). Shots per team are 12.5 (Serie A 11.3 in 2017/18, about 12.4
recently); `strengthResponse` was refitted (finishScale 0.75, finishResponse 0.82)
so goals still follow the forecast (2.86 against 2.86).

### Winning the ball, late runs and set-piece rates

- A misplaced pass is won in one of three ways (`intercept` events carry `move`):
  cut out in the passing lane (an interception); taken off the receiver as the
  ball arrives, when the defender gets there in the last quarter of the flight and
  the receiver was within `receiverDuel` 6 m (a tackle); or picked up after nobody
  reached it in time (a recovery, stat `recoveries`). Per team: about 14 tackles
  (with tackles in carries) and 15 interceptions; before, all of them counted as
  interceptions (62) and tackles were 3.6.
- With the ball in the final third, advanced midfielders break into the box
  (`lateRuns` 0.5). Corners target defenders less (`cornerDF` 2) and midfielders
  shoot less from distance (`shotMF` 0.55, `outsideShot` 1.15). Goal shares by
  position after retraining: forwards 57%, midfielders 29%, defenders 14%
  (Wyscout Serie A: 54%, 33%, 13%).
- Penalties start from 77% (`penaltyBase`, recent Serie A) instead of 2017/18's
  71%; straight reds `straightRed` 0.1% of fouls; box fouls `foulBoxRate` 0.022.
- Self-play (the former Tools/self-train.mjs, since replaced by
  Tools/card-train.mjs) now also targets red cards and weighs the
  position shares of shots, goals, passes and ball wins more. Run 8 (policy 3,
  policy level 3): held-out loss 1.47 to 0.68. The trainer again pushed carries up
  (56 against 36 real), so carryScale was set by hand to 1.2 and strengthResponse
  refitted (shotScale 1.0, finishScale 0.83, finishResponse 0.5): per team 436
  passes, 82.8% completed, 16 crosses, 72 long passes, 11.5 shots, 36 carries; 2.85
  goals per match against 2.86 forecast, 1X2 .426/.243/.330 against .414/.254/.333.

## Match speed

A match can run at 1×, 2×, 4×, 8× or 16× the real clock; 4× is the default and plays 90 minutes in about 25. The speed changes only how fast the match clock moves, never the football. [device.js](../Touchline/Resources/device.js) keeps `pace = {speed, wall, sim}` in the checkpoint and maps the device clock onto match seconds; a change of speed re-anchors the mapping at the current moment, so the clock never jumps. A paused match resumes at the same match second and speed. The forecast full-time used for background wakes and `endedAt`, which settlement compares with the device clock, are in real time. Matches without `pace` run at 1×.

## Fitting and evaluating changes

Fitted parameters and game-design choices answer different questions. `fit_models.py` learns the xG coefficients and xT transition surface from Italian 2017/18 events, fitting the first 300 matches in chronological order and holding out the final 80. Historical league scorelines feed a time-weighted Dixon–Coles attack, defence, home and low-score model. The action engine uses the team ratings as inputs to possessions and shots. Its final scores emerge from those events. Reaction time, the size of the manpower adjustment and the fatigue caps are game-design choices that require separate simulation checks. [Original Italian event data](https://figshare.com/collections/Soccer_match_event_dataset/4415000) · [Dixon and Coles](https://doi.org/10.1111/1467-9876.00065) · [Historical scoreline source](https://github.com/openfootball/football.json)

Evaluate a candidate against the previous build on identical inputs and seed sets. Reserve other seeds for replication. Count shots, on-target attempts, conversion excluding own goals, home goal difference, wins/draws/losses and specific scorelines such as 0–0 and 2–2. Compare the change in each seed set across builds. Use chronological holdouts for claims about actual fixtures and match the training cutoff to the information available at prediction time. A hypothetical season using one fixed roster measures the distribution produced by those inputs.

An earlier benchmark of this engine ran ten paired seasons, 3,800 matches per build, on a fixed 2026/27 roster snapshot. The newer engine produced 2.592 goals and 24.84 shots per match, versus 2.676 and 24.89 in the earlier build. The real four-season reference averaged 2.650 goals and 25.22 shots. Simulated 0–0 and 2–2 rates were 7.03% and 5.68%, versus 6.58% and 6.38% in the reference. These figures depend on the calibrated model and recorded lineup cohort. A checkout with demonstration data will produce different distributions. [Italian historical results and statistics](https://www.football-data.co.uk/italym.php)
