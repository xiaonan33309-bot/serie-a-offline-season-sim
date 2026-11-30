# Serie A: Offline Season Sim

A single-player iPhone football manager for Italy's 2026/27 Serie A season. Choose a club, name its starting eleven and watch a numbered 2D pitch with live commentary. During a match you can change formation and make substitutions. Player movement, decisions, the referee's clock and every simulated result are computed on the device.

## Matchday

- Follow the real schedule for all 20 clubs, 38 rounds and 380 fixtures. The bundled snapshot includes 613 player records. The schedule displays kickoff in the device's time zone.
- Start a simulation during the 24 hours before real kickoff. Each fixture has one local attempt. Starting just before kickoff still gives you two full 45-minute halves, added time and a 15-minute interval.
- Select a formation, starters and substitutes from eligible players. The pitch shows their shirt numbers and kit colours. The commentary identifies the players in English, Simplified Chinese or Japanese. Language follows the system by default and can be changed in Settings.
- Compare official results and standings with your own simulated season. Both sets of match and player records stay on the device. Simulated reports include shots, headed attempts, shots from crosses and expected goals (xG) for each player.

### Playing offline and refreshing real fixtures

You can open the app, browse the bundled or cached season, prepare a lineup and read saved reports offline. The app refreshes available data directly from its sources when opened. Starting a simulation of a real fixture requires a connection and a personal Sportmonks token with coverage for the competition, lineups, injuries and match statistics. Enter the token in Settings. The app stores it in the iOS Keychain. Running the engine example and automated tests requires no football-data account.

When iOS suspends the app in the background, the engine can catch up from the saved state on a system wake or on return. A detected network loss or explicit match interruption freezes the checkpoint. Re-enter before real kickoff to resume with the original score, lineup and random state. An interrupted match that expires yields no simulated result. Only full time commits simulated points and player reports.

## Run the iPhone app

1. On a Mac with Xcode 26 or later, open [Touchline.xcodeproj](Touchline.xcodeproj).
2. Choose the **Touchline** scheme and an iPhone simulator running iOS 17 or later. Press **Run**. For a physical device, select your own development team in Signing & Capabilities.
3. Choose your club. Start with the schedule or standings. Open Settings to change the language or connect your own football-data account.

`Touchline` is the internal Xcode project and scheme name. SwiftUI handles the screens, SpriteKit renders the pitch, JavaScriptCore runs the match logic and SQLite stores the season and both report histories. There is no application backend to deploy.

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
