import SwiftUI

// Coaching for new managers: a short first-run guide, a "?" button with
// step-by-step help on each main screen, and one-time tips that can be dismissed.
// Native tests and store screenshots render screens directly, so none of it
// appears while XCTest is running.

enum Guide {
    static let onboardingKey = "guide.onboarding.v1"
    static let isTesting = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil

}

struct GuideStep: Identifiable {
    let icon: String
    let title: String
    let text: String
    var id: String { title }
}

/// The screens that carry a "?" help button.
enum GuideTopic: String, Identifiable {
    case matchday, lineup, match, matchChanges, instructions, fixtures, tables, squad, player
    var id: String { rawValue }
}

@MainActor extension GuideTopic {
    func title(_ l: LeagueStore) -> String {
        switch self {
        case .matchday: l.tr("比赛日怎么用", "Using Matchday", "マッチデーの使い方")
        case .lineup: l.tr("首发与战术怎么设", "Setting the XI and tactics", "先発と戦術の設定")
        case .match: l.tr("比赛中能做什么", "During the match", "試合中にできること")
        case .matchChanges: l.tr("换人与换位怎么操作", "Making changes", "交代・配置変更の操作")
        case .instructions: l.tr("战术选项说明", "Team instructions", "チーム戦術の説明")
        case .fixtures: l.tr("赛程页怎么用", "Using Fixtures", "日程の使い方")
        case .tables: l.tr("联赛页怎么用", "Using League", "リーグの使い方")
        case .squad: l.tr("我的球队怎么用", "Using My Club", "クラブの使い方")
        case .player: l.tr("球员页怎么看", "Reading a player page", "選手ページの見方")
        }
    }

    func steps(_ l: LeagueStore) -> [GuideStep] {
        switch self {
        case .matchday: return [
            GuideStep(icon: "sportscourt", title: l.tr("这是你的主页", "Your home screen", "ホーム画面"),
                      text: l.tr("顶部大卡片是你的下一场比赛：开球时间、胜平负预测和你目前的首发。", "The big card at the top is your next match: kickoff, the win/draw/loss forecast and your current XI.", "上の大きなカードが次の試合です。キックオフ、勝敗予想、現在の先発を表示します。")),
            GuideStep(icon: "rectangle.3.group", title: l.tr("赛前准备", "Before kickoff", "試合前の準備"),
                      text: l.tr("点「首发与战术」选阵型、首发、替补和比赛打法。改动会自动保存，开球后按这里执行。", "Tap Starting XI & tactics to pick the formation, starters, bench and match plan. Changes save automatically and apply from kickoff.", "「先発と戦術」でフォーメーション、先発、ベンチ、戦い方を選びます。変更は自動保存され、キックオフから反映されます。")),
            GuideStep(icon: "play.fill", title: l.tr("开始比赛", "Kick off", "試合開始"),
                      text: l.tr("点「开始模拟」立即开球，不用等真实开球时间。每场比赛只能模拟一次。", "Tap Start simulation to kick off now; no need to wait for the real kickoff. Each fixture can be simulated once.", "「シミュレーション開始」ですぐに始まります。実際のキックオフを待つ必要はありません。各試合は1回だけです。")),
            GuideStep(icon: "square.grid.2x2", title: l.tr("球队概况", "Club overview", "クラブ概要"),
                      text: l.tr("下方卡片是积分排名、赛季目标、执教战绩和近期状态，点进去看详情。对手对比在比赛详情里。", "The cards below show your league position, season target, record and form. Tap one for details. The head-to-head is on the fixture page.", "下のカードは順位、シーズン目標、成績、調子です。タップすると詳細を表示します。対戦比較は試合詳細にあります。")),
        ]
        case .lineup: return [
            GuideStep(icon: "square.grid.3x3", title: l.tr("选阵型", "Pick a formation", "フォーメーションを選ぶ"),
                      text: l.tr("点球场图上方的「阵型」按钮，从 21 种阵型里选，首发会按位置自动重新排列。", "Tap the Formation button above the pitch and choose from 21 formations. Your starters are re-seated by position automatically.", "ピッチ上の「フォーメーション」ボタンで21種類から選びます。先発はポジションに合わせて自動で並び替わります。")),
            GuideStep(icon: "hand.draw", title: l.tr("拖动摆位", "Drag to position", "ドラッグで配置"),
                      text: l.tr("像 FM 一样，把球员拖到球场任意位置，位置名称（如后腰、前腰、翼卫）随站位变化，模拟按你摆的位置踢；拖到另一名球员身上则两人互换。「复位站位」回到标准阵型。", "As in FM, drag a player anywhere on the pitch. The position name (DM, AM, wing-back…) follows where he stands and the match is played from your board. Drop him on another player to swap them. Reset positions returns to the plain formation.", "FMのように選手をピッチ上の好きな位置へドラッグできます。ポジション名は立ち位置に合わせて変わり、試合はその配置で行われます。別の選手に重ねると入れ替え。「配置をリセット」で標準に戻ります。")),
            GuideStep(icon: "person.crop.circle.badge.checkmark", title: l.tr("换首发", "Change a starter", "先発を変える"),
                      text: l.tr("在「首发」里点任意一个位置，从列表里选人。每名球员下面写着位置和预计开球时的体能（0–100）。", "Under Starting XI, tap any position and choose a player. Each player shows his position and estimated fitness at kickoff (0–100).", "「先発」でポジションをタップして選手を選びます。各選手にポジションとキックオフ時の推定体力（0–100）を表示します。")),
            GuideStep(icon: "person.3.sequence", title: l.tr("替补席", "Bench", "ベンチ"),
                      text: l.tr("默认自动选择替补。关掉「自动选择替补」后可以自己勾选，最多 15 人。", "The bench is picked automatically. Turn off Automatic bench to choose up to 15 yourself.", "ベンチは自動で選ばれます。「控えを自動選択」をオフにすると最大15人を自分で選べます。")),
            GuideStep(icon: "slider.horizontal.3", title: l.tr("比赛打法", "Match plan", "戦い方"),
                      text: l.tr("在「战术」里设置心态、逼抢、节奏、宽度、进攻路线和传中方式，每个选项下面写明利弊。比赛中仍可修改。", "Under Tactics, set mentality, pressing, tempo, width, attacking route and crossing. Each option explains its trade-off. You can still change them during the match.", "「戦術」でメンタリティ、プレス、テンポ、幅、攻撃ルート、クロスを設定します。各選択肢に長所と短所を表示します。試合中も変更できます。")),
        ]
        case .match: return [
            GuideStep(icon: "forward", title: l.tr("看比赛、调速度", "Watch and set the speed", "観戦と速度"),
                      text: l.tr("球场动画和文字解说同步进行。用「速度」在 1×–16× 之间切换。", "The pitch and the commentary run together. Use Speed to switch between 1× and 16×.", "ピッチと実況が同時に進みます。「速度」で1×〜16×を切り替えます。")),
            GuideStep(icon: "arrow.left.arrow.right", title: l.tr("换人与换位", "Substitutions and positions", "交代と配置変更"),
                      text: l.tr("点「换人与换位」打开阵容图：先点一名场上球员，再点另一名场上球员互换位置，或点一名替补把他换上，最后点「确认」。", "Tap Subs & positions to open the board. Tap a player, then another player to swap positions, or a substitute to bring him on. Then tap Confirm.", "「交代・配置」でボードを開き、選手をタップしてから別の選手で位置交換、控え選手で交代します。最後に「確定」。")),
            GuideStep(icon: "slider.horizontal.3", title: l.tr("改战术", "Change tactics", "戦術を変える"),
                      text: l.tr("点「战术」修改打法，点「确认」后立即生效。", "Tap Tactics to change the approach. It applies as soon as you tap Confirm.", "「戦術」で戦い方を変え、「確定」ですぐに反映されます。")),
            GuideStep(icon: "list.bullet.rectangle", title: l.tr("终场之后", "After full time", "試合終了後"),
                      text: l.tr("终场后可以看赛后统计和比赛回放，积分榜和球员数据会自动更新。", "At full time, open the match report or the replay. Tables and player stats update automatically.", "試合後は試合記録とリプレイを見られます。順位表と選手データは自動で更新されます。")),
            GuideStep(icon: "xmark.circle", title: l.tr("离开比赛", "Leaving", "退出"),
                      text: l.tr("左上角「离开」：可以让比赛在后台继续（助理换人），也可以暂停。不想看完就点「直接出结果」。", "Leave (top left) either keeps the match running in the background, with your assistant making the substitutions, or pauses it. Show the result now finishes it at once.", "左上の「退出」で、試合をバックグラウンドで続ける（交代はアシスタント）か一時停止できます。「すぐに結果を見る」で一気に終了します。")),
        ]
        case .matchChanges: return [
            GuideStep(icon: "hand.draw", title: l.tr("拖动调整站位", "Drag to reposition", "ドラッグで配置変更"),
                      text: l.tr("把球员拖到球场任意位置即可改变站位，拖到另一名球员身上两人互换。点「确认」后生效。", "Drag a player anywhere on the pitch to change his position, or onto another player to swap them. It applies when you confirm.", "選手をピッチ上の好きな位置へドラッグ、別の選手に重ねると入れ替え。「確定」で反映されます。")),
            GuideStep(icon: "hand.tap", title: l.tr("第一步：点一名场上球员", "1. Tap a player on the pitch", "1. ピッチ上の選手をタップ"),
                      text: l.tr("被选中的球员会高亮，下方显示他的位置和体能。", "The player is highlighted and his details appear below.", "選んだ選手が強調され、下に詳細が表示されます。")),
            GuideStep(icon: "arrow.left.arrow.right", title: l.tr("第二步：点另一名球员或替补", "2. Tap another player or a substitute", "2. 別の選手か控えをタップ"),
                      text: l.tr("点场上另一名球员：两人互换位置。点替补席里的球员：用他换下第一个人。", "Another player on the pitch: the two swap positions. A substitute: he replaces the first player.", "ピッチ上の別の選手なら位置を入れ替え、控え選手なら交代します。")),
            GuideStep(icon: "exclamationmark.triangle", title: l.tr("看非本位提示", "Watch for out-of-position", "本職外の表示"),
                      text: l.tr("球员下方出现橙色「非本位 −x%」时，表示他在这个位置能力会下降。", "An orange \"Out of position −x%\" under a player means he loses ability in that slot.", "オレンジの「本職外 −x%」は、その位置で能力が下がることを示します。")),
            GuideStep(icon: "checkmark.circle", title: l.tr("第三步：确认", "3. Confirm", "3. 確定"),
                      text: l.tr("点右上角「确认」提交。换位立即生效，换人在下一次死球执行（中场休息时立即生效）。不点确认不会改变比赛。", "Tap Confirm (top right). Position changes apply at once; substitutions at the next stoppage (at once at half-time). Nothing changes until you confirm.", "右上の「確定」で送信します。配置変更は即時、交代は次のプレー停止時（ハーフタイムは即時）。確定するまで試合は変わりません。")),
        ]
        case .instructions: return [
            GuideStep(icon: "slider.horizontal.3", title: l.tr("三档选择", "Three settings each", "各3段階"),
                      text: l.tr("每一项都有三档，中间是「均衡」。选项下方写明这样做的好处和代价。", "Each instruction has three settings, with Balanced in the middle. The text below says what you gain and what you give up.", "各項目は3段階で、中央が「標準」です。下に長所と短所を表示します。")),
            GuideStep(icon: "person.2", title: l.tr("参考对手", "Read the opponent", "相手を見る"),
                      text: l.tr("底部显示对手当前的打法，可以针对性调整。", "The bottom of the list shows the opponent's current approach.", "下に相手の現在の戦い方を表示します。")),
            GuideStep(icon: "checkmark.circle", title: l.tr("确认后生效", "Confirm to apply", "確定で反映"),
                      text: l.tr("改完点右上角「确认」，不确认直接关闭则不改变。", "Tap Confirm to apply. Closing without confirming changes nothing.", "「確定」で反映します。確定せずに閉じると変更されません。")),
        ]
        case .fixtures: return [
            GuideStep(icon: "calendar", title: l.tr("选轮次", "Pick a matchday", "節を選ぶ"),
                      text: l.tr("用左右箭头切换轮次，点中间的轮次可以直接跳转。打开「只看我的球队」只显示你的比赛。", "Use the arrows to change matchday, or tap the matchday to jump. Turn on My club only to see just your games.", "矢印で節を切り替え、節名をタップすると直接移動できます。「担当クラブのみ」で自分の試合だけを表示します。")),
            GuideStep(icon: "play.circle.fill", title: l.tr("任何一场都能踢", "Play any fixture", "どの試合もプレー可能"),
                      text: l.tr("绿色 ▶ 表示可以模拟。点比赛进入详情，再点「开始模拟」。你执教的比赛可以换人和调战术，其他比赛是观战。", "A green ▶ means it can be simulated. Open the fixture and tap Start simulation. You manage your own club's games; others are watch mode.", "緑の▶はシミュレーション可能です。試合を開いて「シミュレーション開始」。担当クラブの試合は采配でき、他は観戦です。")),
            GuideStep(icon: "forward.end.alt.fill", title: l.tr("直接出结果", "Results at once", "すぐに結果"),
                      text: l.tr("开始时可以选「直接出结果」，几秒就有比分和赛报。轮次上方的按钮能一次模拟本轮其他场次。", "When you start, choose Show the result now for the score and report in seconds. The button above a matchday simulates its other fixtures in one go.", "開始時に「すぐに結果を見る」を選ぶと数秒でスコアと記録が出ます。節の上のボタンで他の試合をまとめてシミュレーションできます。")),
            GuideStep(icon: "pause.circle", title: l.tr("进行中与回放", "In progress and replays", "進行中とリプレイ"),
                      text: l.tr("没踢完的比赛在「进行中」继续；踢完的比赛在「回放」重看。", "Unfinished matches are under In progress; finished ones under Replays.", "途中の試合は「進行中」、終わった試合は「リプレイ」にあります。")),
        ]
        case .tables: return [
            GuideStep(icon: "line.3.horizontal.decrease.circle", title: l.tr("切换榜单", "Switch tables", "表を切り替える"),
                      text: l.tr("点左上角的筛选按钮，在真实/模拟结果，以及积分榜、射手榜、助攻榜等之间切换。", "Tap the filter at the top left to switch between real and simulated results, and between standings, scorers, assists and more.", "左上のフィルターで実際/シミュレーション、順位表・得点・アシストなどを切り替えます。")),
            GuideStep(icon: "chevron.down", title: l.tr("展开球队", "Expand a club", "クラブを展開"),
                      text: l.tr("点积分榜里的任意球队，展开胜平负、进失球和近五场。", "Tap any club in the standings for W/D/L, goals and the last five.", "順位表のクラブをタップすると勝敗、得失点、直近5試合を表示します。")),
            GuideStep(icon: "chart.bar", title: l.tr("实力榜和预测", "Power and predictions", "戦力と予想"),
                      text: l.tr("顶部切换到「实力榜」看各队当前实力，或「预测」看赛前锁定的比分预测和真实结果的对比。", "Switch to Power for current strength, or Predictions for the scores locked before kickoff against the real results.", "上部で「戦力」で現在の戦力、「予想」でキックオフ前に確定した予想と実際の結果を見られます。")),
        ]
        case .squad: return [
            GuideStep(icon: "rectangle.3.group", title: l.tr("首发与战术", "Starting XI & tactics", "先発と戦術"),
                      text: l.tr("顶部绿色条进入首发与战术，阵型显示在右侧。", "The green bar at the top opens your XI and tactics.", "上の緑のバーから先発と戦術を開きます。")),
            GuideStep(icon: "person.text.rectangle", title: l.tr("查看球员", "Open a player", "選手を見る"),
                      text: l.tr("点任意球员看评分、数据和逐场记录。上方的搜索框可以按名字找人。", "Tap a player for ratings, stats and match history. Search by name at the top.", "選手をタップすると評価、データ、出場記録を表示します。上の検索で名前から探せます。")),
            GuideStep(icon: "arrow.up.arrow.down", title: l.tr("排序和阵容深度", "Sort and depth", "並べ替えと選手層"),
                      text: l.tr("「名单排序」可以按号码、评分或姓名排列；「阵容深度」看每个位置的主力和替补。", "Sort squad orders players by number, rating or name; Squad depth shows the pecking order in each position.", "「並べ替え」で背番号・評価・名前順に並べ、「選手層」で各ポジションの序列を見ます。")),
            GuideStep(icon: "ellipsis.circle", title: l.tr("其他球队", "Other clubs", "他のクラブ"),
                      text: l.tr("右上角「…」可以更换执教球队，或查看其他球队的名单。", "The … button (top right) changes your club or browses other squads.", "右上の「…」で担当クラブの変更や他クラブの名簿を見られます。")),
        ]
        case .player: return [
            GuideStep(icon: "rectangle.split.3x1", title: l.tr("分页查看", "Use the tabs", "タブで切り替え"),
                      text: l.tr("顶部切换「概览 / 数据 / 能力 / 记录」，不用一直往下翻。", "Switch between Overview, Stats, Ratings and Matches at the top instead of scrolling.", "上部で「概要 / データ / 能力 / 記録」を切り替えます。")),
            GuideStep(icon: "star", title: l.tr("评分怎么看", "Reading ratings", "評価の見方"),
                      text: l.tr("总评满分 100，和同位置球员比较。带 ≈ 的数值是估算，没有 ≈ 的来自比赛数据。", "Overall is out of 100, compared within the position. Values marked ≈ are estimates; the others come from match data.", "総合は100点満点で同ポジション内の比較です。≈ は推定値、それ以外は試合データに基づきます。")),
            GuideStep(icon: "chart.bar.doc.horizontal", title: l.tr("真实与模拟", "Real and simulated", "実際とシミュレーション"),
                      text: l.tr("「真实」是本赛季公开数据；「模拟」只统计你这个存档里踢过的比赛。", "Real is this season's public data. Simulated counts only matches played in your save.", "「実際」は今季の公開データ、「シミュレーション」はこのセーブの試合だけを集計します。")),
            GuideStep(icon: "arrow.left.arrow.right", title: l.tr("球员对比", "Compare", "比較"),
                      text: l.tr("右上角「对比」把他和另一名球员的各项能力并排比较。", "Compare (top right) puts him side by side with another player.", "右上の「比較」で他の選手と並べて比べます。")),
        ]
        }
    }
}

/// A "?" toolbar button that opens the help for one screen.
struct HelpButton: View {
    @EnvironmentObject private var l: LeagueStore
    let topic: GuideTopic
    /// Told when the help opens and closes, so a live match can hold its clock meanwhile.
    var onShow: ((Bool) -> Void)? = nil
    @State private var showing = false
    var body: some View {
        Button { showing = true } label: {
            Label(l.tr("操作说明", "How it works", "操作説明"), systemImage: "questionmark.circle")
        }
        .accessibilityIdentifier("help." + topic.rawValue)
        .onChange(of: showing) { _, open in onShow?(open) }
        .sheet(isPresented: $showing) {
            NavigationStack { GuideSheet(topic: topic) }
                .environmentObject(l)
                .presentationDetents([.medium, .large])
        }
    }
}

struct GuideSheet: View {
    @EnvironmentObject private var l: LeagueStore
    @Environment(\.dismiss) private var dismiss
    let topic: GuideTopic
    var body: some View {
        List {
            ForEach(Array(topic.steps(l).enumerated()), id: \.offset) { _, step in
                GuideStepRow(step: step)
            }
        }
        .listStyle(.plain)
        .navigationTitle(topic.title(l))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(l.tr("知道了", "Got it", "OK")) { dismiss() }
            }
        }
    }
}

struct GuideStepRow: View {
    let step: GuideStep
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: step.icon)
                .font(.body.weight(.semibold)).foregroundStyle(Ink.green)
                .frame(width: 32, height: 32)
                .background(Ink.green.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(step.title).font(.subheadline.weight(.bold)).foregroundStyle(Ink.black)
                Text(step.text).font(.subheadline).foregroundStyle(Ink.quiet)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// One-time hints shown in place, each dismissed for good with "Got it".
enum GuideTip: String, CaseIterable {
    case matchdayStart, lineupTap, fixturesAny, tablesExpand, matchControls, playerTabs
    var storageKey: String { "guide.tip." + rawValue }
}

struct TipCard: View {
    @EnvironmentObject private var l: LeagueStore
    @AppStorage private var dismissed: Bool
    let text: String
    var dark = false

    init(_ tip: GuideTip, text: String, dark: Bool = false) {
        _dismissed = AppStorage(wrappedValue: false, tip.storageKey)
        self.text = text
        self.dark = dark
    }

    var body: some View {
        if !dismissed && !Guide.isTesting {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "lightbulb.fill").foregroundStyle(dark ? Ink.leaf : Color(hex: "C99A1E"))
                    .accessibilityHidden(true)
                Text(text).font(.footnote).foregroundStyle(dark ? .white : Ink.black)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Button(l.tr("知道了", "Got it", "OK")) { withAnimation { dismissed = true } }
                    .font(.footnote.weight(.bold)).foregroundStyle(dark ? Ink.leaf : Ink.green)
                    .buttonStyle(.borderless)
            }
            .padding(10)
            .background(dark ? Color.white.opacity(0.1) : Color(hex: "FFF6D8"), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .contain)
        }
    }
}

/// First-run guide: the four things a new manager needs, one page each.
struct ManagerOnboarding: View {
    @EnvironmentObject private var l: LeagueStore
    let finish: () -> Void
    @State private var page = 0

    private var pages: [GuideStep] {
        let club = l.club(l.clubID)?.name(l.language) ?? ""
        return [
            GuideStep(icon: "person.crop.circle.badge.checkmark", title: l.tr("欢迎执教\(club)", "Welcome to \(club)", "\(club)へようこそ"),
                      text: l.tr("这里用真实的意甲赛程和球员，让你离线执教整个赛季。每一场比赛都可以随时模拟一次，不用等真实开球。", "Manage a whole Serie A season offline, with the real fixtures and squads. Every fixture can be simulated once, at any time, without waiting for the real kickoff.", "実際のセリエAの日程と選手で、シーズンをオフラインで指揮できます。どの試合も、実際のキックオフを待たずにいつでも1回シミュレーションできます。")),
            GuideStep(icon: "rectangle.3.group", title: l.tr("赛前：首发与战术", "Before the match: XI and tactics", "試合前：先発と戦術"),
                      text: l.tr("在「比赛日」点「首发与战术」，选阵型、首发、替补和打法。每个战术选项都写明了利弊，改动自动保存。", "On Matchday, tap Starting XI & tactics to choose the formation, starters, bench and match plan. Every tactic explains its trade-off, and changes save automatically.", "マッチデーの「先発と戦術」でフォーメーション、先発、ベンチ、戦い方を選びます。各戦術に長所と短所が表示され、変更は自動保存されます。")),
            GuideStep(icon: "play.circle.fill", title: l.tr("比赛中：随时调整", "During the match: make changes", "試合中：いつでも采配"),
                      text: l.tr("点「开始模拟」开球。比赛中可以调速度，用「换人与换位」点两下完成换人或换位置，用「战术」改打法。", "Tap Start simulation to kick off. During play, change the speed, use Subs & positions (two taps per change) and Tactics.", "「シミュレーション開始」で試合開始。試合中は速度変更、「交代・配置」（2回のタップで変更）、「戦術」を使えます。")),
            GuideStep(icon: "chart.bar.xaxis", title: l.tr("赛后：看结果", "After the match: see the results", "試合後：結果を見る"),
                      text: l.tr("赛后统计、回放、积分榜和球员数据都会更新。各页面右上角的 ? 随时能再看操作说明。", "The report, replay, tables and player stats all update. The ? button at the top of each screen explains it again at any time.", "試合記録、リプレイ、順位表、選手データが更新されます。各画面右上の ? でいつでも操作説明を見られます。")),
        ]
    }

    var body: some View {
        let items = pages
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button(l.tr("跳过", "Skip", "スキップ")) { finish() }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Ink.leaf)
                    .frame(minHeight: 44).padding(.horizontal, 18)
                    .accessibilityIdentifier("onboarding.skip")
            }
            TabView(selection: $page) {
                ForEach(items.indices, id: \.self) { index in
                    VStack(spacing: 22) {
                        Spacer(minLength: 0)
                        Image(systemName: items[index].icon)
                            .font(.system(size: 54, weight: .semibold)).foregroundStyle(Ink.leaf)
                            .frame(width: 104, height: 104)
                            .background(.white.opacity(0.08), in: Circle())
                            .accessibilityHidden(true)
                        Text(items[index].title).font(.title2.weight(.heavy)).multilineTextAlignment(.center)
                        Text(items[index].text).font(.body).foregroundStyle(.white.opacity(0.82))
                            .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(.white).padding(.horizontal, 30).tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            Button {
                if page < items.count - 1 { withAnimation { page += 1 } } else { finish() }
            } label: {
                Text(page < items.count - 1 ? l.tr("下一步", "Next", "次へ") : l.tr("开始执教", "Start managing", "指揮を始める"))
                    .font(.headline).foregroundStyle(Ink.forest)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(Ink.leaf, in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 24).padding(.bottom, 20).padding(.top, 8)
            .accessibilityIdentifier("onboarding.next")
        }
        .background(Ink.forest.ignoresSafeArea())
    }
}
