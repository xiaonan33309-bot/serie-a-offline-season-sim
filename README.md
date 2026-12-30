# Serie A: Offline Season Sim

A single-player iPhone football manager for Italy's 2026/27 Serie A season. Choose a club, name its starting eleven and watch a numbered 2D pitch with live commentary. During a match you can change formation, set team instructions (mentality, pressing, tempo and width) and make substitutions. Player movement, decisions, the referee's clock and every simulated result are computed on the device.

## Matchday

- Follow the real schedule for all 20 clubs, 38 rounds and 380 fixtures. The bundled snapshot includes 623 player records. The schedule displays kickoff in the device's time zone.
- Simulate any fixture at any time: before the real kickoff, after the real match or while offline. Each fixture has exactly one local attempt, so starting asks first. Fixtures of your club put you in charge; any other fixture can be watched with both sides managed by the computer. Choose **Show the result now** to play a fixture to full time in a second or two, or simulate every other open fixture of a matchday at once from Fixtures. A match you leave can keep running in the background, with your assistant making the substitutions, or be paused and resumed whenever you return. Settings → **Restart season save** deletes every simulation so each fixture can be simulated again.
- Every fixture shows a pre-match forecast: home win, draw and away win probabilities, expected goals for both sides and the likeliest scores. The forecast comes from dynamic attack and defence ratings that are rebuilt after every new result, and the match engine is calibrated so that simulated scores follow the same expected goals. Season → Power ranks all 20 clubs by these ratings. Your club's season target page plays the rest of the season out 4,000 times and shows every club's chances of the title, the top four and relegation, and what your next match is worth.
- Select a formation, starters and substitutes from eligible players. The pitch shows their shirt numbers and kit colours. The app and commentary are available in English, Simplified Chinese, Traditional Chinese, Japanese, French, German, Spanish, Italian, Portuguese and Korean. Language follows the system by default (other system languages fall back to English) and can be changed in Settings.
- Matchday shows the next kickoff with its forecast, a formation rehearsal using your selected starting XI, and the club's last five real results. Tap a result to see its score and open the report. Each of the six supported formations has a short pre-match drill. The pitch and the player caption follow the same passing sequence using the selected XI. Rehearsals run locally, pause off-screen or with Reduce Motion, and never start a fixture or write a match result. The match card also compares recent scoring, goals conceded and league points. Matchday also lists the next fixtures. My Club holds the starting XI, squad and availability. Season covers fixtures and standings for all 20 clubs. Simulate lists every fixture by round with its forecast and simulation state, the simulations in progress, and replays of completed simulations and real match events.
- Switch between Tables, Power and Predictions using the tabs at the top of League. Predictions compares the score locked a minute before each real kickoff with the real result.
- Choose the match speed, from 1× real time to 16×, before or during a match; 4× plays a full match in about 25 minutes.
- Matches play out the way real ones do. How often a player passes, dribbles or shoots, where a pass goes, whether it arrives and how quickly play moves come from models trained on about 1,900 real matches of public Wyscout event data. On held-out Serie A matches the engine reproduces passes, completion, crosses, long balls, dribbles, shots and headers per team, and scores still follow the pre-match forecast.
- Compare official results and standings with your own simulated season. Its league table uses each completed simulation in place of the real score for that fixture and fills the other finished fixtures with their real scores. Both sets of match and player records stay on the device. Simulated reports include shots, headed attempts, shots from crosses and expected goals (xG) for each player.
- Follow bookings, dismissals, treatment and injury withdrawals in the live commentary. An injured player may play on, or leave a place you can fill under the substitution rules. Expand a player in the simulated post-match report to review incidents with the match minute, shirt number and name. Every fixture starts from the real squad status: players on the published injury and suspension list are left out, and real bookings decide suspensions (a dismissal bans the player for the next league match; the 5th, 10th, 14th, 17th and every caution from the 19th bring a one-match ban). Injuries, cards and minutes from your simulated fixtures do not carry over to the next one. The lineup screen lists who is missing and why. Real data are never changed.

### Match data

The app keeps its data current by itself; there is no source to choose. The first time you open the app online each day it syncs fixtures, scores, kickoff times, scoring leaders, squads, player profiles and player season statistics; opening it again that day does not repeat the sync. Pull to refresh updates scores and fixtures at any time. Matches start straight away with the data on the device. Settings shows the last update and offers **Update now**. You can browse the season, prepare a lineup and read saved reports offline.

Player season statistics come from the club season articles on Wikipedia, which the app already reads for match reports: Serie A appearances, goals, goals conceded and cards from the Italian articles, starts and substitute appearances from the English ones where they exist, and the published assist leaders. Minutes are estimated from starts and appearances. The engine uses these counts as they are and estimates what they do not measure, each estimate centred on the engine's defaults: finishing from goals against the positional norm and an overall rating from goal involvement. Player pages label these as estimates. Passing, tackling and saving have no free, reusable source and keep league-average values. Sites that publish richer data either forbid reuse (FBref, FotMob, Sofascore, ESPN, Yahoo) or block automated access (Understat).

Openfootball and the Italian Wikipedia season article provide fixtures and scores. The Wikipedia channel also updates kickoff times and published scoring leaders from the Italian season article and assist leaders from its Hungarian counterpart. Real match reports include goal times from Italian club season articles and bookings where English club season articles record them. Each report links to the source revisions for the events it displays. You can read the bundled event records offline. Minutes played, shot totals and pass totals require separate coverage. OpenFootballBase supplies registered squads and shirt numbers, and Wikidata supplies names and biographical records. You can simulate any fixture with public data. Real injuries and suspensions come from a published list that the app downloads when it is updated. The game charges no fee per simulation.

Every player gets a post-match rating out of 10, where 6.6 is an ordinary match, and each report names the player of the match. Simulated matches are rated from the player's own simulated statistics. Ratings of real matches are converted from the average of Italian press marks, published in `Models/match-ratings.json` and downloaded on open.

After every update the app rebuilds the ratings and forecasts. Offline it keeps the saved season and the bundled ratings history, so nothing is blocked.

When iOS suspends the app in the background, the engine catches up from the saved state on a system wake or on return. Leaving the match room or force-quitting pauses the checkpoint with its score, lineup and random state. Only full time commits simulated points and player reports.

## Run the iPhone app

1. On a Mac with Xcode 26 or later, open [Touchline.xcodeproj](Touchline.xcodeproj).
2. Choose the **Touchline** scheme and an iPhone simulator running iOS 17 or later. Press **Run**. For a physical device, select your own development team in Signing & Capabilities.
3. Choose your club. Open Settings to change your language or update data now.

`Touchline` is the internal Xcode project and scheme name. SwiftUI handles the screens, SpriteKit renders the pitch, JavaScriptCore runs the match logic and SQLite stores the season and both report histories. There is no application backend to deploy; the optional sharing of finished simulations uses a small relay (`Tools/sim-relay`, see the [privacy policy](PRIVACY.md)).

## Develop and test

From the repository root, use Node.js 24 to install the locked dependencies and run the tests.

```sh
npm ci
npm test
```

To see how a complete match works without Xcode or live data, run the [synthetic replay example](docs/MATCH_ENGINE.md#a-credential-free-replay-check). It creates two invented lineups, plays to 15 minutes, restores a checkpoint and checks both event histories and player reports through full time. To run native tests on a Mac, select the Touchline scheme in Xcode and use **Product → Test**. The [iOS workflow](.github/workflows/ios.yml) defines the automated build checks.

The [match-engine guide](docs/MATCH_ENGINE.md) explains how passes, runs, shot probabilities, recent form, fatigue and added time are computed. The [contributor guide](CONTRIBUTING.md) covers the data contracts, local storage, localization and how to compare an algorithm change with the previous model.

## License and data

See the [project license](LICENSE) for original project code. Third-party software, season data and model inputs have separate notices, including author credits and applicable data licenses. Keep personal football-data tokens in the iOS Keychain and Apple signing credentials in your release environment. [Data and dependency notices](Touchline/Resources/Notices.txt)
