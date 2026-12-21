# Privacy policy

**Serie A: Offline Season Sim** is a single-player iPhone game. The developer operates no game account server, advertising network or analytics service for this app. Sharing simulations for model training is optional and off unless you agree.

[简体中文](#简体中文) · [日本語](#日本語)

## Your game on this iPhone

Your selected club, settings, lineups, saved matches, real and simulated statistics, and local player profile are stored on the device. No email address, phone number or password is required to create a local profile. The profile identifier is specific to this app and is not sent to the developer or football-data providers. The app does not use the advertising identifier, request tracking permission or follow you across other apps or websites.

## Football-data requests

The app keeps its football data current by itself; there is no source to choose. When the app opens online, and when you choose **Update now** or pull to refresh, your iPhone contacts public football-data sources directly: OpenFootballBase on GitHub Pages, openfootball and this project's match-model and player-data files on GitHub, the Italian, Hungarian and English editions of Wikipedia, and Wikidata. Requests identify the competition, fixtures, clubs, public player records or model files being requested. If a match needs to start or resume and the device has no trusted clock reference, it may check the server time using a lightweight request to GitHub, with Wikipedia as a fallback. That request does not identify a fixture or player. The service receives network information such as your IP address. Each service applies its own privacy policy. [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) · [Wikimedia Privacy Policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy)

GitHub Pages logs network IP addresses for security. These requests do not include your local game profile. [GitHub Pages data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection)

Connecting a personal Sportmonks token is no longer offered. If you connected one in an earlier version, it stays in the iOS Keychain and updates send it directly to Sportmonks to verify access and obtain the requested football data. Sportmonks can associate API activity with your provider account and says it retains request logs for approximately two months, including request periods and endpoints. The game developer cannot read your token. To remove it from this iPhone, choose **Disconnect** in Settings. Public-data simulations are available without a token. [Sportmonks API data retention](https://docs.sportmonks.com/v3/core-api/my-sportmonks/get-my-usage)

## Shared simulations (optional)

After your first finished simulation the app asks once whether to share your simulations; you can change the answer at any time in **Settings → Share simulation data**. If you agree, each finished simulation is sent as an anonymous match record to this project's relay on Cloudflare Workers, which stores it on the public `sim-data` branch of the [project repository](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/tree/sim-data) to improve the match model. A record holds the fixture, the app and model versions, the match seed, both lineups and tactics, your substitutions and tactical changes, key events, the score and the player statistics of that match. It contains no device or profile identifier, name, email or location, and the relay does not store your IP address. Because the repository is public, anyone can read the records. If you decline, nothing is sent and records waiting on the device are deleted. [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/)

## Retention, support and requests

The local database stays on the device until iOS removes the app and its data. Keychain items are managed separately by iOS and may survive reinstallation on the same device. You can revoke an API token with its issuer. The developer has no server-side copy of your local profile or saves to retrieve or erase.

For support or a privacy question, use the [project support page](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/issues). Issues are public. Please describe the problem without including tokens, credentials, local identifiers or other personal information.

## 简体中文

本游戏免登录。俱乐部、阵容、比赛存档、统计和本机用户编号保存在 iPhone 上，本机编号不会发送给开发者或足球数据商。游戏无广告、无第三方行为分析，也不进行跨 App 追踪。

App 会自动保持数据更新，无需选择来源。联网打开 App、点「立即更新」或下拉刷新时，iPhone 直接连接公开足球数据来源：GitHub Pages 上的 OpenFootballBase、GitHub 上的 openfootball 和本项目的比赛模型及球员数据文件、意大利语、匈牙利语和英语版维基百科，以及 Wikidata。有比赛需要开赛或续赛时，如果缺少可信的时间基准，设备可能通过轻量请求向 GitHub 核对 UTC 时间，必要时改向维基百科核时。这项请求不含比赛或球员标识。接收方会收到连接所需的 IP 地址。GitHub Pages 为安全目的保留访问 IP。[GitHub Pages 说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection)

App 已不再提供连接 Sportmonks 个人令牌。如果你在旧版本中连接过，令牌仍保存在钥匙串中，更新时会直接发给 Sportmonks 核验权限。Sportmonks 可将访问端点、请求时段等使用记录与你的账号关联，并说明请求日志约保留两个月。你可以在设置中选择「断开连接」移除令牌，或向数据商撤销令牌。公开数据模式无需令牌即可模拟。[Sportmonks 日志说明](https://docs.sportmonks.com/v3/core-api/my-sportmonks/get-my-usage)

**分享模拟数据（可选）**：第一场模拟结束后，App 会询问一次是否分享，之后可在「设置 → 分享模拟数据」随时更改。同意后，每场结束的模拟会作为匿名比赛记录发送到本项目在 Cloudflare Workers 上的中转服务，并保存在[项目仓库](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/tree/sim-data)公开的 `sim-data` 分支，用于改进比赛模型。记录包含场次、App 和模型版本、比赛种子、双方阵容和战术、你的换人和战术调整、关键事件、比分和球员数据；不含设备或用户编号、姓名、邮箱或位置，中转服务也不保存 IP 地址。仓库是公开的，任何人都能看到这些记录。拒绝后不会发送任何数据，设备上待发送的记录也会删除。

从设备删除 App 和数据会移除本地数据库。钥匙串由 iOS 单独管理，同一设备重新安装时可能保留其中的信息。开发者没有服务器端存档可以恢复或删除。你可以通过[项目支持页](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/issues)反馈问题。反馈内容公开，请勿附上令牌、本机编号或私人信息。

## 日本語

このゲームにはログインがありません。クラブ、選手起用、試合記録、成績、端末内のプロフィール番号は iPhone に保存されます。プロフィール番号を開発者やデータ提供元へ送信することはありません。広告、行動分析、他のアプリをまたぐトラッキングはありません。

アプリはデータを自動で最新に保ち、取得先を選ぶ必要はありません。オンラインでアプリを開いたとき、「今すぐ更新」または引っ張って更新したときに、iPhone は公開サッカーデータに直接接続します：GitHub Pages の OpenFootballBase、GitHub の openfootball と本プロジェクトの試合モデル・選手データ、イタリア語・ハンガリー語・英語版 Wikipedia、Wikidata。開始・再開する試合があり、信頼できる時刻の基準がない場合は、GitHub への軽量なリクエストで UTC 時刻を確認し、必要に応じて Wikipedia を使用します。この通信に試合や選手の識別情報は含まれません。接続先には IP アドレスが伝わります。GitHub Pages はセキュリティ目的でアクセス元の IP を記録します。[GitHub Pages の説明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection)

Sportmonks の個人トークンの接続は現在提供していません。以前のバージョンで接続した場合、トークンはキーチェーンに残り、更新時に認証のため同社へ直接送信されます。同社は API や時間帯などの利用状況をアカウントに関連付け、ログを約2か月間保持すると説明しています。設定の「接続を解除」で端末からトークンを削除できます。公開データでのシミュレーションにトークンは不要です。[Sportmonks のログ](https://docs.sportmonks.com/v3/core-api/my-sportmonks/get-my-usage)

**シミュレーションデータの共有（任意）**：最初のシミュレーション終了後に一度だけ共有するか確認し、「設定 → シミュレーションデータを共有」でいつでも変更できます。同意すると、終了した試合ごとに匿名の試合記録を本プロジェクトの Cloudflare Workers 上の中継サービスへ送り、[プロジェクトのリポジトリ](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/tree/sim-data)の公開 `sim-data` ブランチに保存して試合モデルの改善に使います。記録には試合、アプリとモデルのバージョン、試合シード、両チームの先発と戦術、あなたの交代と戦術変更、主な出来事、スコア、選手成績が含まれます。端末やプロフィールの番号、氏名、メール、位置情報は含まれず、中継サービスは IP アドレスを保存しません。リポジトリは公開されているため、誰でも記録を閲覧できます。拒否した場合は何も送信されず、端末で送信待ちの記録も削除されます。

アプリとそのデータを端末から削除すると、端末内のデータベースも削除されます。キーチェーンは iOS が別に管理しており、同じ端末への再インストール後も記録が残る場合があります。開発者はサーバー上に復元・削除用のコピーを保有していません。お問い合わせは[サポートページ](https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/issues)をご利用ください。投稿は公開されるため、トークン、プロフィール番号、個人情報は記載しないでください。
