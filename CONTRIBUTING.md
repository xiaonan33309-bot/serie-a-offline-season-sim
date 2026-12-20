# Contributing

Serie A: Offline Season Sim is an iPhone-only, client-side simulation of the current Serie A schedule. The current season snapshot is 2026/27. The user controls the lineup before the match, then substitutions and formation changes during play. A contribution that adds a new control, a new competition or a server changes that scope. Describe the proposed behaviour and why the existing matchday needs it before implementing it.

## Choose the right module

| Change | Start here | Check |
| --- | --- | --- |
| Fixture refresh, provider coverage or lineup verification | [Sources.swift](Touchline/Sources.swift), [feeds.js](Touchline/Resources/feeds.js), [LeagueStore.swift](Touchline/LeagueStore.swift) | A stale response, a correction, an unavailable player and a response arriving at kickoff |
| Player behaviour, rules, formations or probability | [engine.js](Touchline/Resources/engine.js), [match-engine guide](docs/MATCH_ENGINE.md) | Identical seeds and squads, current and legacy checkpoints, event totals and a whole-season distribution |
| Live frames, background catch-up or the match clock | [device.js](Touchline/Resources/device.js), [Runtime.swift](Touchline/Runtime.swift), [PitchScene.swift](Touchline/PitchScene.swift) | A substitution at a stoppage, half-time, suspension and restoration near full time |
| Results, standings or player history | [Storage.swift](Touchline/Storage.swift), [LeagueViews.swift](Touchline/LeagueViews.swift) | Duplicate writes, existing saved data, incomplete real reports and the real/simulated origin |
| Names, settings, commentary or controls | [Models.swift](Touchline/Models.swift), [MatchRoom.swift](Touchline/MatchRoom.swift) | English, Simplified Chinese, Traditional Chinese, Japanese, a catalog language (French, German, Spanish, Italian, Portuguese, Korean), the system-language fallback and a small iPhone screen |

## Data and time contracts

- Opening the app online, or regaining a connection, refreshes openfootball fixtures and scores and the Wikipedia calendar and leaders automatically (at most every ten minutes), then rebuilds the ratings. Squads, names, player statistics and the downloadable model files refresh with the first open of each day. There is no source to choose: **Update now** and pull to refresh run the same full update, and kickoff or resuming a match uses the data already on the device. A token removal must not download football data. Entering a running match uses its current state. After changing results history or the engine, rerun `node Tools/fit-ratings.mjs --write` and `node Tools/calibrate-strength.mjs --seeds=0,1,2,3 --write`.
- Keep each individual channel scoped to its advertised records. Openfootball supplies fixtures and scores. Wikipedia supplies published kickoff times and dated lists of scoring and assist leaders. Run `node Tools/update-public-leaders.mjs` to refresh those bundled tables and finished results against the current season articles. Then run `node Tools/update-public-reports.mjs` to refresh goal timelines and published bookings against those finished results. Match the competition and score before accepting a club matchbox. Store its edition and keep missing coverage explicit. OpenFootballBase supplies registered squads and Wikidata supplies names and biographies. Only the optional Sportmonks channel sends the user's provider credential. Public simulations require no provider account or per-match payment. Test selection and skipping for an ordinary player with no token.
- Saved data can support kickoff whenever the squads can field valid elevens. Any fixture can be simulated at any time, once. Keep match-window verification time, the date of the roster edition and the user's last completed update distinct in code and UI.
- A selected source and the resulting match inputs answer different questions. A Wikidata refresh can update names while the lineup uses a previous roster edition. Matching professional observations can cover both squads or only one. Preserve their original observation time, and keep the opposing squad's absences unknown when coverage is partial.
- Keep in-match injury events and substitutions scoped to the simulated record. A withdrawal creates a potentially replaceable position, while a dismissal permanently reduces the side. Check goalkeeper replacement, exhausted changes, an unavailable bench, a second caution, duplicate event delivery, Reduce Motion and restoring a pre-incident checkpoint. In the simulated post-match report, index each substitution under both participants.
- Keep the stable fixture, club and player IDs when merging rows. Display names vary by language and source. Distinguish league fixtures from other competitions, and a player changing clubs from two different players.
- Interpret local published Italian kickoff times in `Europe/Rome`, including daylight saving, then store seconds since the Unix epoch. Format the result in the user's time zone. Preserve the time when a fact was actually verified. Exclude the target outcome, data received after the observation cutoff and fixtures already included in a fitted form baseline from new pre-match evidence.
- Preserve unknown statistics and public-mode absences as missing. A registered player is not thereby confirmed fit. An unavailable shots count cannot establish either zero shots or a finishing rate. The engine uses documented priors when a denominator is missing. On refresh, an incomplete individual report can add measured fields to an older report.
- Keep original public source and attribution details when updating the bundled assets. A Sportmonks user must have coverage and permission for their own use. Keep provider responses, private datasets, authenticated URLs and debug captures containing them outside the repository. Use invented players and matches for regression cases involving restricted data. [Data and dependency notices](Touchline/Resources/Notices.txt)

## Local storage and secrets

The iPhone database lives at `Application Support/touchline.sqlite` inside the app sandbox. SQLite uses write-ahead logging. The `cache` table stores season and app state, `match_drafts` stores in-progress checkpoints, `simulations` stores completed runs, and `abandoned_matches` tracks attempts that ended with too few players. `player_reports` uses the composite key `(origin, fixture, club, player)`. The origins `real` and `sim` keep both histories queryable after a real result arrives. Keep final score, player reports and draft removal in the existing transaction. A repeated finish or a failed write must not award points twice.

Personal data-provider tokens belong in the iOS Keychain. Apple signing keys, certificates, provisioning profiles and App Store Connect credentials belong in the release operator's credential store. Development downloads and research caches belong under a locally ignored directory such as `.cache/`. Before publishing a change, inspect the staged files and binary additions. Never attach an app sandbox, credentials, signed build or a raw provider response to a public issue, pull request or workflow log.

## Localization

The app supports English, Simplified Chinese, Traditional Chinese and Japanese and follows the system language by default. Supply Simplified Chinese, English and Japanese strings to the existing language helpers. The Traditional Chinese interface uses system script conversion. French, German, Spanish, Italian, Portuguese and Korean come from `Tools/ui-translations.tsv`, keyed by the English text (interpolations become `{0}`, `{1}` …): after adding or changing an English string, add its row there and run `node Tools/ui-strings.mjs --write`; `Tests/ui-translations.test.mjs` fails until every string has all six translations. Player and club names stay in their English form in those languages. Player names can also carry a regional Traditional Chinese reading. Resolve names by player ID at display time, including for saved matches. Keep shirt numbers paired with the actual actor and distinguish an unknown number from zero. Test a longer Japanese name, both Chinese scripts, a missing translation and an event reopened from an older match.

## Tests and changes to the model

Use Node.js 24. From the repository root, run `npm ci` and `npm test`. Run a focused suite first while working, for example:

```sh
node --test Tests/match-context.test.mjs
node --test Tests/storage.test.mjs
```

The match-engine guide contains a standalone deterministic replay with invented lineups. To exercise SwiftUI, JavaScriptCore and the native database together, open the shared Touchline scheme and run **Product → Test** on an iPhone simulator. The [native tests](NativeTests/) and [iOS workflow](.github/workflows/ios.yml) provide the project-specific entry points. Publishing credentials are unnecessary for these checks.

For a probability change, write down which decision the parameter affects and which other decisions it can influence. For example, an increased crossing rate can change both headed-shot frequency and conversion. Use the same roster snapshot and seeds for the old and new algorithms; reserve another seed group for validation. Report attempts, types of chances, conversion, goals, venue advantage, win/draw/loss shares and relevant scorelines. Identify which values come from observed football data and which are simulation choices. Supply the cutoff, sample size, engine version, model identifier and seeds so that another maintainer can reproduce the comparison.

Use a saved checkpoint for compatibility checks. Inserts of new random draws, even for cosmetic events, can change every subsequent possession. Freeze new inputs on match creation, gate changed behaviour by the version stored in the checkpoint and keep legacy read paths. Treat background projections as disposable copies. Only advances on the actual match can commit effects to its archive.

## Submitting a change

Use English for implementation notes, test descriptions and maintenance documentation. Describe the player-visible change, the modules affected and the checks actually performed. Include the oldest supported checkpoint or schema affected by a compatibility change. For upstream library code, datasets or artwork, identify its source, license and required attribution in the review. The [project license](LICENSE) and [resource notices](Touchline/Resources/Notices.txt) apply to their respective material.
