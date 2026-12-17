import SwiftUI
import UIKit

@main
struct TouchlineApp: App {
    @StateObject private var league=LeagueStore()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            RootView().environmentObject(league).environmentObject(league.display)
                .environment(\.locale,league.language.locale)
                .tint(Ink.green)
                .onReceive(NotificationCenter.default.publisher(for:NSLocale.currentLocaleDidChangeNotification)) { _ in
                    league.refreshSystemLanguage()
                }
                .onReceive(NotificationCenter.default.publisher(for:UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                    league.refreshLocalIdentity()
                }
                .onChange(of:phase,initial:true) { _,value in
                    if value == .active {league.becameActive()}
                    if value == .background {league.enteredBackground()}
                }
        }
        .backgroundTask(.appRefresh(LeagueStore.refreshID)){await league.settleInBackground()}
    }
}
enum Ink {
    static let green=Color(hex:"147454"),forest=Color(hex:"10392F"),leaf=Color(hex:"CEF17C"),paper=Color(hex:"F6F5EF"),line=Color(hex:"D5DAD1"),quiet=Color(hex:"52635A"),black=Color(hex:"182E23")
}
enum LeagueTab: Hashable { case matchday, club, season, replays }

struct RootView: View {
    @EnvironmentObject var l:LeagueStore
    @State private var tab:LeagueTab
    private let initialSeasonSection:SeasonSection
    @Environment(\.scenePhase) var phase
    @State private var selectedGame: String?
    @State private var launchUpdateAnswered=false
    /// The lineup screen opened from a notice: the fixture it is for ("" for the next one).
    @State private var fixingLineup:String?
    @State private var showingSettings=false
    @AppStorage(Guide.onboardingKey) private var onboarded=false

    init(initialTab:LeagueTab = .matchday, initialSeasonSection:SeasonSection = .tables) {
        _tab=State(initialValue:initialTab)
        self.initialSeasonSection=initialSeasonSection
    }

    var body: some View {
        Group {
            if l.book == nil {
                VStack(spacing:18){Text("Serie A: Offline Season Sim").font(.title.weight(.black));if l.notice.isEmpty{ProgressView()}else{Text(l.tr("本机存档未能读取","Local storage unavailable","保存データを読み込めません"));Button(l.tr("重试","Retry","再試行")){l.boot()}}}
            } else if l.clubID.isEmpty {NavigationStack{ClubPicker()}}
            else {
                TabView(selection:$tab) {
                    NavigationStack{
                        Matchday(launchUpdateAnswered:$launchUpdateAnswered,isTabSelected:tab == .matchday,openFixtures:{tab = .replays})
                            .toolbar {
                                ToolbarItem(placement:.topBarTrailing){HelpButton(topic:.matchday)}
                                ToolbarItem(placement:.topBarTrailing){settingsLink}
                            }
                    }.tabItem{Label(l.tr("比赛日","Matchday","マッチデー"),systemImage:"sportscourt")}.tag(LeagueTab.matchday)
                    NavigationStack{SimulationCenter()}.tabItem{Label(l.tr("赛程","Fixtures","日程"),systemImage:"calendar")}.tag(LeagueTab.replays)
                    NavigationStack{SeasonView(initialSection:initialSeasonSection)}.tabItem{Label(l.tr("联赛","League","リーグ"),systemImage:"list.number")}.tag(LeagueTab.season)
                    NavigationStack{MyClubView()}.tabItem{Label(l.tr("我的球队","My Club","クラブ"),systemImage:"person.3")}.tag(LeagueTab.club)
                }
            }
        }
        .inAppLinks()
        .fullScreenCover(isPresented:Binding(get:{showOnboarding},set:{if !$0 {onboarded=true}})) {
            ManagerOnboarding{onboarded=true}.noticeAlert().environmentObject(l)
        }
        .overlay {
            if l.book != nil,!l.clubID.isEmpty,let progress=l.openSync {
                OpenSyncCover(progress:progress).transition(.opacity)
            }
        }
        .animation(.easeOut(duration:0.2),value:l.openSync == nil)
        .preferredColorScheme(.light)
        .onChange(of:l.syncing){_,updating in if updating { launchUpdateAnswered=true }}
        .onChange(of:l.live?.fixture){_,id in
            selectedGame=id
            if id != nil { launchUpdateAnswered=true }
        }
        .sheet(isPresented:Binding(get:{selectedGame != nil},set:{if !$0{selectedGame=nil;l.leaveGame()}})){
            NavigationStack{MatchRoom()}.inAppLinks().environmentObject(l)
        }
        // A notice is shown by the screen on top: an alert on this view could not appear
        // over the match or onboarding, so those present their own.
        .noticeAlert(active:selectedGame == nil && !showOnboarding,actions:[.fixLineup,.fixtures,.settings,.retry]){action in
            switch action {
            case .fixLineup:fixingLineup=l.noticeFixture ?? ""
            case .fixtures:tab = .replays
            case .settings:showingSettings=true
            case .retry:Task{await l.retryNotice()}
            case .none:break
            }
        }
        .sheet(isPresented:Binding(get:{fixingLineup != nil},set:{if !$0 {fixingLineup=nil}})){
            if let team=l.club(l.clubID) {
                NavigationStack{
                    LineupView(club:team,fixtureID:fixingLineup.flatMap{$0.isEmpty ? nil:$0} ?? l.nextFixture?.id)
                        .toolbar{ToolbarItem(placement:.topBarLeading){Button(l.tr("完成","Done","完了")){fixingLineup=nil}}}
                }.inAppLinks().environmentObject(l)
            }
        }
        .sheet(isPresented:$showingSettings){
            NavigationStack{
                SettingsView().toolbar{ToolbarItem(placement:.topBarLeading){Button(l.tr("完成","Done","完了")){showingSettings=false}}}
            }.inAppLinks().environmentObject(l)
        }
        .task(id:phase) {
            guard phase == .active else{return}
            // A visible match in play is advanced at least five times a second, and also
            // the moment its current movement ends, so the pitch gets the next movement
            // without players stopping in between (at 4x-16x a movement lasts well under
            // a second). Otherwise once a second, and matches in the background every
            // 15 seconds.
            var last=Date.distantPast
            var lastElapsed = -1.0
            while !Task.isCancelled {
                if l.live != nil || Date().timeIntervalSince(last)>=15 {l.catchUp();last=Date()}
                var wait=l.live?.phase=="playing" ? 0.2:1.0
                if let game=l.live,game.phase=="playing",game.elapsed != lastElapsed {
                    // Match seconds left in the movement, in real seconds at this speed,
                    // plus a little so the engine has reached the next movement.
                    let left=(game.motion.end-game.elapsed)/max(1,game.speed ?? 1)
                    if left>0 {wait=min(wait,max(0.03,left+0.01))}
                }
                lastElapsed=l.live?.elapsed ?? -1
                do{try await Task.sleep(for:.seconds(wait))}catch{break}
            }
        }
    }
    private var showOnboarding:Bool {
        !onboarded && !Guide.isTesting && l.book != nil && !l.clubID.isEmpty && l.live == nil
    }
    private var settingsLink:some View {
        NavigationLink { SettingsView() } label:{
            Label(l.tr("设置","Settings","設定"),systemImage:"gearshape")
        }
    }
}
/// What a notice asks the user to do next. Every notice says the next step and, where
/// there is one, its button goes straight to the place to do it (user rule 2026-12-17:
/// no dead-end popups).
enum NoticeAction: Equatable {
    case fixLineup, retry, fixtures, settings, none

    static func of(_ key:String,retryable:Bool)->NoticeAction {
        if key.hasPrefix("lineup-players") {return .fixLineup}
        switch key {
        case "lineup","coverage":return .fixLineup
        case "closed","unconfirmed","used","early":return .fixtures
        case "access":return .settings
        case "abandoned","windows","subs","subChoice","interrupted":return .none
        default:return retryable ? .retry : .none
        }
    }
}
/// The matchday notice, shown only by the screen that is on top: a card under the top bar,
/// not a popup, with the message and a button for the next step.
struct NoticeAlert:ViewModifier {
    @EnvironmentObject private var l:LeagueStore
    let active:Bool
    /// The next steps this screen can take; others show the message alone.
    var actions:[NoticeAction]=[]
    var handle:((NoticeAction)->Void)?
    func body(content:Content)->some View {
        content.safeAreaInset(edge:.top,spacing:0) {
            if active && !l.notice.isEmpty {
                let action=NoticeAction.of(l.notice,retryable:l.noticeFixture != nil)
                let handled=handle != nil && actions.contains(action)
                HStack(alignment:.top,spacing:10) {
                    Image(systemName:"exclamationmark.circle.fill").foregroundStyle(Color(hex:"B5472F")).padding(.top,2)
                    VStack(alignment:.leading,spacing:8) {
                        Text(l.message(l.notice)).font(.subheadline).foregroundStyle(Ink.black)
                            .fixedSize(horizontal:false,vertical:true)
                        if handled {
                            Button(title(action)){
                                let chosen=action
                                handle?(chosen)
                                if chosen != .retry {l.notice=""}
                            }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                            .accessibilityIdentifier("notice.action")
                        }
                    }
                    Spacer(minLength:0)
                    Button{l.notice=""}label:{Image(systemName:"xmark").font(.footnote.bold()).foregroundStyle(Ink.quiet).frame(width:32,height:32)}
                        .accessibilityLabel(l.tr("关闭","Close","閉じる")).accessibilityIdentifier("notice.close")
                }
                .padding(12)
                .background(Color(hex:"FBE9E3"),in:RoundedRectangle(cornerRadius:12))
                .overlay(RoundedRectangle(cornerRadius:12).stroke(Color(hex:"B5472F").opacity(0.35)))
                .padding(.horizontal,12).padding(.vertical,6)
                .transition(.move(edge:.top).combined(with:.opacity))
                .accessibilityElement(children:.contain).accessibilityIdentifier("notice.banner")
            }
        }
        .animation(.easeOut(duration:0.2),value:l.notice)
    }
    private func title(_ action:NoticeAction)->String {
        switch action {
        case .fixLineup:return l.tr("去调整首发","Fix the lineup","先発を調整")
        case .retry:return l.tr("重试","Try again","再試行")
        case .fixtures:return l.tr("查看赛程","Open fixtures","日程を見る")
        case .settings:return l.tr("去设置","Open settings","設定を開く")
        case .none:return ""
        }
    }
}
extension View {
    func noticeAlert(active:Bool=true,actions:[NoticeAction]=[],handle:((NoticeAction)->Void)?=nil)->some View { modifier(NoticeAlert(active:active,actions:actions,handle:handle)) }
}
/// Shown while the app syncs on open: what is being updated, how far it is, and a
/// way to skip it and use the saved data.
struct OpenSyncCover:View {
    @EnvironmentObject private var l:LeagueStore
    let progress:OpenSyncProgress
    private var step:String {
        switch progress.step {
        case "model": return l.tr("检查比赛模型和球员评分","Checking match model and player ratings","試合モデルと選手評価を確認中")
        case "scores": return l.tr("同步赛程和比分","Syncing fixtures and scores","日程とスコアを同期中")
        case "fixtures": return l.tr("整理赛程","Updating the schedule","日程を更新中")
        case "players": return l.tr("同步球员数据和比赛报告","Syncing player stats and match reports","選手データと試合レポートを同期中")
        case "squads": return l.tr("同步球队阵容","Syncing squads","スカッドを同期中")
        case "names": return l.tr("更新球员资料","Updating player details","選手情報を更新中")
        case "leaders": return l.tr("同步开球时间和射手榜","Syncing kickoff times and leaders","キックオフ時刻とランキングを同期中")
        case "provider": return l.tr("同步授权数据","Syncing licensed data","ライセンスデータを同期中")
        case "ratings": return l.tr("重算实力评分和赛前预测","Rebuilding ratings and forecasts","レーティングと予想を再計算中")
        default: return l.tr("同步完成","Sync complete","同期完了")
        }
    }
    var body:some View {
        ZStack {
            Color.black.opacity(0.28).ignoresSafeArea()
            VStack(alignment:.leading,spacing:14) {
                HStack(spacing:10) {
                    Image(systemName:progress.step=="done" ? "checkmark.circle.fill":"arrow.triangle.2.circlepath")
                        .font(.title3).foregroundStyle(Ink.green)
                    Text(l.tr("正在同步数据","Syncing data","データを同期中")).font(.headline).foregroundStyle(Ink.black)
                }
                ProgressView(value:progress.fraction).tint(Ink.green)
                    .animation(.easeInOut(duration:0.3),value:progress.fraction)
                HStack {
                    Text(step).font(.subheadline).foregroundStyle(Ink.quiet).lineLimit(2)
                    Spacer(minLength:8)
                    Text(progress.fraction.formatted(.percent.precision(.fractionLength(0)))).font(.subheadline.monospacedDigit()).foregroundStyle(Ink.quiet)
                }
                Button(role:.cancel){l.cancelOpenSync()} label:{
                    Text(l.tr("取消，使用本机数据","Cancel and use saved data","キャンセルして保存データを使う")).frame(maxWidth:.infinity)
                }
                .buttonStyle(.bordered).controlSize(.large)
                .disabled(progress.step=="done")
            }
            .padding(20)
            .background(RoundedRectangle(cornerRadius:18).fill(Ink.paper))
            .padding(.horizontal,28)
            .accessibilityElement(children:.contain)
        }
    }
}
extension LeagueStore {
    func message(_ key:String)->String{
        if key.hasPrefix("lineup-players") {return lineupPlayersMessage(key)}
        switch key {
        case "abandoned":return tr("一方场上不足七人，裁判已中止比赛。本场模拟作废，双方不计积分。","One side has fewer than seven players. The referee has abandoned the match. No simulated result or points are recorded.","一方の出場選手が7人未満となり、主審が試合を打ち切りました。この試合は無効で、勝点も付きません。")
        case "connection":return tr("无法连接赛程来源，请联网后重试。","The fixture source could not be reached. Reconnect and try again.","日程の提供元に接続できませんでした。通信環境を確認して再試行してください。")
        case "access":return tr("Sportmonks 授权不可用，仍可使用公开赛程和名单。","Sportmonks access is unavailable. Public fixtures and squads are still supported.","Sportmonksを利用できません。公開日程と選手名簿は引き続き利用できます。")
        case "early":return tr("现在就可以开始模拟","You can start this simulation now","今すぐシミュレーションを開始できます")
        case "offline":return tr("请稍后再试。","Try again in a moment.","しばらくしてから再試行してください。")
        case "interrupted":return tr("比赛已暂停，可以随时从比赛日继续。","The match is paused. Resume it from Matchday at any time.","試合は一時停止中です。マッチデーからいつでも再開できます。")
        case "clock":return tr("正在核验比赛时间，请稍后再试。","Verifying the match clock. Try again shortly.","時刻を確認しています。少し待ってから再試行してください。")
        case "closed":return tr("这场比赛暂时无法模拟","This fixture cannot be simulated right now","この試合は現在シミュレーションできません")
        case "used":return tr("这场比赛已经模拟过，每场只能模拟一次。","This fixture has already been simulated. Each fixture can be simulated once.","この試合はシミュレーション済みです。各試合は1回だけです。")
        case "unconfirmed":return tr("开球时间待定","Kickoff to be confirmed","キックオフ時刻未定")
        case "lineup":return tr("你的首发里有球员已无法出场（伤停或已离队）。请在「比赛日」点「首发与战术」换上可出场的球员，再点「开始模拟」。","A player in your XI can no longer play (injured, suspended or left the club). On Matchday, tap Starting XI & tactics, replace them, then tap Start simulation.","先発に出場できない選手がいます（負傷・出場停止・退団）。マッチデーの「先発と戦術」で入れ替えてから「シミュレーション開始」を押してください。")
        case "roster":return tr("未能核验本赛季两队的登记名单，请稍后重试。","The registered squads for this season could not be verified. Try again shortly.","今季の両クラブの登録名簿を確認できませんでした。しばらくしてから再試行してください。")
        case "coverage":return tr("当前名单不足以组成有效首发，请检查球衣号码与门将人选。","The current squad cannot field a valid XI. Check shirt numbers and goalkeeper availability.","現在の名簿では先発を組めません。背番号と起用可能なゴールキーパーを確認してください。")
        case "windows","subs","subChoice":return tr("请检查换人名额、窗口和上场球员。","Check the remaining substitutions, windows and players.","交代人数・回数と選手を確認してください。")
        case "rate":return tr("数据源暂时限流，已保留上次更新。","The provider is rate-limiting requests. Your last update is saved.","データ提供元がアクセスを制限中です。前回のデータを表示します。")
        case "database-write","database-open","database-read","database-query","database-bind":return tr("无法读写本机数据库。","Local database access failed.","端末のデータベースにアクセスできません。")
        default:return tr("暂时无法完成操作，请稍后重试。","This action could not be completed. Try again shortly.","処理を完了できません。しばらくしてから再試行してください。")
        }
    }
    /// Why a saved player cannot play, in a few words.
    func issueReason(_ reason:LineupIssue.Reason)->String {
        switch reason {
        case .injured:return tr("伤缺","injured","負傷離脱")
        case .suspended:return tr("停赛","suspended","出場停止")
        case .left:return tr("已不在球队名单","no longer in the squad","登録外")
        case .unregistered:return tr("未登记号码","no registered number","背番号未登録")
        case .number:return tr("球衣号码和另一名首发重复","shirt number clashes with another starter","他の先発と背番号が重複")
        }
    }
    /// "#9 Name (injured)" for one player in a saved lineup.
    func issueLine(_ issue:LineupIssue)->String {
        let name=issue.player.map{"#\($0.number ?? 0) \($0.name(language))"} ?? issue.id
        return name+tr("（","(","（")+issueReason(issue.reason)+tr("）",")","）")
    }
    private func lineupPlayersMessage(_ key:String)->String {
        let players=Dictionary((book?.players ?? []).map{($0.id,$0)},uniquingKeysWith:{a,_ in a})
        let issues=key.split(separator:"\n").dropFirst().compactMap{line -> LineupIssue? in
            let part=line.split(separator:"\t",omittingEmptySubsequences:false).map(String.init)
            guard part.count==3,let reason=LineupIssue.Reason(rawValue:part[1]) else{return nil}
            return LineupIssue(id:part[2],player:players[part[2]],reason:reason,starter:part[0]=="1")
        }
        let starters=issues.filter(\.starter).map(issueLine),bench=issues.filter{!$0.starter}.map(issueLine)
        var lines:[String]=[]
        if !starters.isEmpty {lines.append(tr("首发不能参赛：","Can't start: ","出場できない先発：")+starters.joined(separator:tr("、",", ","、")))}
        if !bench.isEmpty {lines.append(tr("替补不能参赛：","Can't be on the bench: ","ベンチ入りできない選手：")+bench.joined(separator:tr("、",", ","、")))}
        lines.append(tr("请在「比赛日」点「首发与战术」换人，再点「开始模拟」。","On Matchday, tap Starting XI & tactics to replace them, then tap Start simulation.","マッチデーの「先発と戦術」で入れ替えてから「シミュレーション開始」を押してください。"))
        return lines.joined(separator:"\n")
    }
    func health(_ p:String)->String {
        switch p {case "available":return tr("可出场","Available","出場可");case "out":return tr("伤缺","Unavailable","離脱");case "suspended":return tr("停赛","Suspended","出場停止");case "doubtful":return tr("出场成疑","Doubtful","出場微妙");default:return tr("待核验","Unverified","未確認")}
    }
    func sourceLabel()->String{
        switch sourceState{case "verified":return tr("Sportmonks 数据已同步","Sportmonks data synced","Sportmonksのデータを同期済み");case "public":return tr("公开来源已同步","Public data synced","公開データを同期済み");case "partial":return tr("部分资料待更新","Some data pending","一部データは更新待ち");case "access","rate":return message(sourceState);case "offline":return tr("正在使用本机缓存","Using local cache","端末のキャッシュを表示");default:return tr("内置赛季资料","Bundled season data","収録済みシーズンデータ")}
    }
}
func rosterSnapshotDate(_ value:String)->Date? {
    (try? Date.ISO8601FormatStyle().parse(value))
        ?? (try? Date.ISO8601FormatStyle(includingFractionalSeconds:true).parse(value))
}
struct DataUpdateLabel:View {
    @EnvironmentObject var l:LeagueStore
    var body:some View {
        if let date=l.lastSync {
            LabeledContent(l.tr("最近同步","Last sync","最終同期")) {
                Text(date,format:.dateTime.year().month().day().hour().minute())
            }
        }
        if let raw=l.book?.rosterDate,let date=rosterSnapshotDate(raw) {
            LabeledContent(l.tr("名单版本日期","Roster snapshot","名簿の更新日時")) {
                Text(date,format:.dateTime.year().month().day().hour().minute())
            }
        }
        // Versions of the downloadable model data in use, and any download refused on the last check.
        LabeledContent(l.tr("比赛模型","Match model","試合モデル"),value:String(l.policyVersionInUse))
        if let version=l.playerRatings?.version {
            LabeledContent(l.tr("球员评分","Player ratings","選手評価"),value:String(version))
        }
        if let version=l.availability?.version {
            LabeledContent(l.tr("伤停名单","Injuries & suspensions","負傷・出場停止"),value:String(version))
        }
        if let issue=l.modelUpdateIssue {
            LabeledContent(l.tr("未能更新","Not updated","更新できませんでした"),value:issue)
                .foregroundStyle(.secondary)
        }
    }
}
enum FootballDataAction {
    case refresh, start(String), resume(String)

    func title(_ language:Language)->String {
        switch self {
        case .refresh:return language.text("更新数据","Update data","データの更新")
        case .start:return language.text("选择开赛数据","Choose data for kickoff","開始時のデータを選ぶ")
        case .resume:return language.text("选择续赛数据","Choose data to resume","再開時のデータを選ぶ")
        }
    }
    @MainActor func apply(_ channel:DataUpdateChannel,to league:LeagueStore) async {
        switch self {
        case .refresh: await league.refresh(channel:channel)
        case .start(let id): await league.start(id,channel:channel)
        case .resume(let id): await league.openGame(id,channel:channel)
        }
    }
}
extension DataUpdateChannel {
    func title(_ language:Language)->String {
        switch self {
        case .cached:return language.text("使用现有资料","Use existing data","保存済みデータを使う")
        case .openData:return language.text("全部公开来源","All public sources","すべての公開データ")
        case .openfootball:return "openfootball"
        case .calendar:return language.text("维基百科","Wikipedia","Wikipedia")
        case .roster:return "OpenFootballBase"
        case .wikidata:return "Wikidata"
        case .sportmonks:return "Sportmonks"
        }
    }
    func detail(_ language:Language)->String {
        switch self {
        case .cached:return language.text("使用本机赛程和名单，资料可能已过时。","Use the fixtures and squads on this iPhone. They may be out of date.","このiPhoneの日程と名簿を使います。最新の情報と異なる場合があります。")
        case .openData:return language.text("更新赛程、比分、公开赛报、名单及球员档案。","Refresh fixtures, scores, public match reports, squads and player profiles.","日程、スコア、公開試合記録、名簿、選手情報を更新します。")
        case .openfootball:return language.text("意甲赛程和比分","Serie A fixtures and scores","セリエAの日程とスコア")
        case .calendar:return language.text("赛程、射手榜、助攻榜及有公开记录的进球和红黄牌","Fixtures, scoring and assist leaders, and documented goals and bookings","日程、得点・アシストランキング、公開記録のある得点・警告・退場")
        case .roster:return language.text("本赛季各队登记名单及球衣号码","Registered squads and shirt numbers for this season","今季のクラブ登録名簿と背番号")
        case .wikidata:return language.text("多语言姓名、出生日期、国籍及位置资料","Names, birth dates, nationalities and positions","多言語の選手名、生年月日、国籍、ポジション")
        case .sportmonks:return language.text("根据个人权限补充伤停、赛季统计和比赛明细","Injuries, suspensions, player statistics and fixture details covered by your account","契約範囲内のけが・出場停止、選手成績、試合詳細")
        }
    }
}

struct DataChoiceButton<Label:View>:View {
    let action:FootballDataAction
    let label:()->Label
    init(action:FootballDataAction,@ViewBuilder label:@escaping ()->Label) {
        self.action=action
        self.label=label
    }
    @EnvironmentObject private var league:LeagueStore
    /// Data updates follow the app's own sync policy, so the button acts at once:
    /// matches use the data refreshed when the app opened.
    var body:some View {
        Button{
            Task{
                switch action {
                case .refresh: await league.refreshOnOpen(force:true)
                case .start(let id): await league.start(id,channel:.cached)
                case .resume(let id): await league.openGame(id,channel:.cached)
                }
            }
        }label:{label()}
    }
}
struct ClubPicker:View{
    @EnvironmentObject var l:LeagueStore
    @Environment(\.dismiss) var dismiss
    @State var filter=""
    var body:some View{
        List{
            if l.clubID.isEmpty && filter.isEmpty {
                Text(l.tr("选一支你要执教的意甲球队。比赛日、首发和战术都围绕这支球队，之后可以在「我的球队」右上角的 … 里更换。","Pick the Serie A club you will manage. Matchday, the XI and tactics all follow this club; you can change it later from … in My Club.","指揮するセリエAのクラブを選んでください。マッチデー、先発、戦術はこのクラブが中心です。あとで「クラブ」右上の … から変更できます。"))
                    .font(.footnote).foregroundStyle(Ink.quiet).listRowSeparator(.hidden)
            }
            ForEach((l.book?.clubs ?? []).filter{$0.matchesName(filter)||$0.id.localizedCaseInsensitiveContains(filter)}){c in
                Button{l.choose(c.id);dismiss()}label:{HStack(spacing:14){Crest(club:c,size:38);Text(c.name(l.language)).foregroundStyle(Ink.black);Spacer();if l.clubID==c.id{Image(systemName:"checkmark")}}}.padding(.vertical,2)
            }
        }.listStyle(.plain).searchable(text:$filter,placement:.navigationBarDrawer(displayMode:.automatic),prompt:l.tr("搜索球队","Search clubs","クラブを検索"))
        .navigationTitle(l.clubID.isEmpty ? l.tr("选择执教球队","Choose your club","指揮するクラブを選択") : l.tr("执教球队","Your club","担当クラブ")).navigationBarTitleDisplayMode(.inline)
    }
}
struct Matchday:View {
    @EnvironmentObject var l:LeagueStore
    @Environment(\.scenePhase) private var phase
    @State private var matchTime:Double?
    @Binding var launchUpdateAnswered:Bool

    private struct ScheduleWatch:Equatable {
        let club:String
        let boundaries:[Double]
        let lastSync:Date?
        let active:Bool
    }
    private let isTabSelected:Bool
    private let openFixtures:()->Void
    init(launchUpdateAnswered:Binding<Bool> = .constant(true), isTabSelected:Bool = true, openFixtures:@escaping ()->Void = {}){
        _launchUpdateAnswered=launchUpdateAnswered
        self.isTabSelected=isTabSelected
        self.openFixtures=openFixtures
    }
    var body:some View{
        ScrollView {
            if let team=l.club(l.clubID) {
                let fixtures=(l.book?.fixtures ?? []).filter{$0.home==team.id || $0.away==team.id}
                let boundaries=fixtureBoundaries(fixtures)
                let watch=ScheduleWatch(club:team.id,boundaries:boundaries,lastSync:l.lastSync,active:phase == .active)
                let upcoming=l.upcomingFixtures(for:team.id,at:matchTime ?? l.now)
                let active=l.returnableMatches.compactMap{l.fixture($0.id)}.filter{$0.home==team.id || $0.away==team.id}
                // The next fixture still to play leads: one already simulated stays in the
                // upcoming list instead of hiding the next start behind its result.
                let featured=active.first ?? upcoming.first{f in !l.saved.contains{$0.id==f.id}} ?? upcoming.first
                let pinned=Set(active.map(\.id)).union([featured?.id].compactMap{$0})
                let following=Array(upcoming.lazy.filter{!pinned.contains($0.id)}.prefix(3))
                let hasResults=fixtures.contains{$0.status=="final" && $0.score?.count==2}
                VStack(alignment:.leading,spacing:12) {
                    if let featured {
                        featuredCard(featured,team:team)
                        ForEach(active.dropFirst()){ f in
                            NavigationLink{FixtureView(id:f.id)}label:{
                                Label((l.club(f.home)?.name(l.language) ?? f.home)+" – "+(l.club(f.away)?.name(l.language) ?? f.away),systemImage:"play.circle")
                            }
                        }
                    } else {
                        MatchdayLineupBoard(club:team, fixture:nil, editable:true)
                            .background(Ink.forest, in: RoundedRectangle(cornerRadius:16))
                    }
                    ClubHubTiles(club:team)
                    if hasResults { MatchdayClubForm(club:team) } else { squadPreview(team) }
                    if !following.isEmpty { upcomingList(following,team:team) }
                    simulateAnyMatch
                }.padding(.horizontal,14).padding(.vertical,6)
                .task(id:watch) {
                    guard watch.active else { return }
                    // Only the match's eligibility and kickoff need a scheduled refresh.
                    // Keep the pitch and the countdown on their own display schedules.
                    matchTime=l.now
                    for boundary in watch.boundaries {
                        let remaining=boundary-l.now
                        guard remaining>0 else { continue }
                        do { try await Task.sleep(for:.seconds(remaining)) } catch { return }
                        matchTime=l.now
                    }
                }
            }
        }.background(Ink.paper)
        .refreshable { await l.pullToRefresh() }
        .navigationTitle(l.club(l.clubID)?.name(l.language) ?? l.tr("比赛日","Matchday","マッチデー")).navigationBarTitleDisplayMode(.inline)
    }

    /// A real button to the full fixture list, instead of text that points at another tab.
    private var simulateAnyMatch:some View {
        Button(action:openFixtures) {
            HStack(spacing:12) {
                Image(systemName:"calendar").font(.title3.weight(.semibold)).foregroundStyle(Ink.green)
                    .frame(width:36,height:36).background(Ink.green.opacity(0.12),in:RoundedRectangle(cornerRadius:9))
                VStack(alignment:.leading,spacing:2) {
                    Text(l.tr("踢其他场次","Play another fixture","他の試合をプレー")).font(.headline)
                    Text(l.tr("全部 38 轮任选，每场可模拟一次","Any of the 38 matchdays, once per fixture","全38節から選択、各試合1回"))
                        .font(.caption).foregroundStyle(Ink.quiet)
                }
                Spacer(minLength:4)
                Image(systemName:"chevron.forward").font(.caption.bold()).foregroundStyle(Ink.quiet)
            }.foregroundStyle(Ink.black).contentShape(Rectangle())
        }.buttonStyle(.plain).card()
            .accessibilityIdentifier("matchday.allFixtures")
    }
    private func upcomingList(_ fixtures:[Fixture],team:Club)->some View {
        VStack(alignment:.leading,spacing:4) {
            SectionTitle(title:l.tr("本队后续赛程","Upcoming fixtures","今後の日程"),detail:l.tr("主胜 · 平 · 客胜","Home · Draw · Away","ホーム · 引分 · アウェイ"))
            VStack(spacing:0) {
                ForEach(fixtures) { f in
                    if f.id != fixtures.first?.id { Divider() }
                    let isHome=f.home==team.id
                    let opponent=isHome ? f.away : f.home
                    NavigationLink { FixtureView(id:f.id) } label: {
                        HStack(spacing:10) {
                            if let club=l.club(opponent){Crest(club:club,size:30)}
                            VStack(alignment:.leading,spacing:2) {
                                let venue=isHome ? l.tr("主场","Home","ホーム") : l.tr("客场","Away","アウェイ")
                                Text(venue+" · "+(l.club(opponent)?.name(l.language) ?? opponent)).font(.subheadline.bold())
                                Text(f.kickoff.map(l.language.kickoffLabel) ?? l.tr("开球时间待定","Kickoff TBC","開始時刻未定")).font(.caption).foregroundStyle(Ink.quiet)
                            }
                            Spacer(minLength:4)
                            ForecastChip(fixture:f)
                            Image(systemName:"chevron.forward").font(.caption2).foregroundStyle(Ink.quiet)
                        }.frame(minHeight:44).padding(.vertical,3).padding(.horizontal,10).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }.background(.white,in:RoundedRectangle(cornerRadius:12))
        }.foregroundStyle(Ink.black)
    }

    @ViewBuilder private func squadPreview(_ team:Club)->some View {
        let squad=(l.book?.players ?? []).filter{$0.club==team.id}.sorted{($0.number ?? 100,$0.id)<($1.number ?? 100,$1.id)}
        if !squad.isEmpty {
            VStack(alignment:.leading,spacing:4) {
                HStack {
                    Text(l.tr("本队名单","Squad","所属選手")).font(.headline)
                    Spacer()
                    NavigationLink { RosterView(club:team) } label: {
                        Text(l.tr("全部 \(squad.count) 人","All \(squad.count)","全\(squad.count)人")).font(.subheadline).frame(minHeight:44)
                    }
                }
                ForEach(squad.prefix(4)) { p in
                    NavigationLink { PlayerView(p:p) } label: {
                        HStack(spacing:10){
                            SquadNumber(number:p.number,keeper:p.role=="GK")
                            Text(p.name(l.language)).font(.subheadline.bold())
                            Spacer()
                            Text(positionName(p.role,l:l)).font(.caption).foregroundStyle(Ink.quiet)
                            RatingChip(rating:p.ratings,role:p.role)
                        }.foregroundStyle(Ink.black).frame(minHeight:44).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }
        }
    }

    private func featuredCard(_ f:Fixture,team:Club)->some View {
        let action=fixtureAction(f,in:l)
        let round=l.tr("第 \(f.round) 轮","Matchday \(f.round)","第\(f.round)節")
        var displayed=f
        if action == .replay,let saved=l.saved.first(where:{$0.id==f.id}) {displayed.score=saved.score}
        if action == .enter || action == .resume {
            displayed.score = l.live?.fixture == f.id ? l.live?.score : nil
        }
        let context:String
        switch action{
        case .replay: context=l.tr("模拟终场","Simulation FT","シミュレーション終了")
        case .enter: context=l.tr("模拟进行中","Simulation in progress","シミュレーション進行中")
        case .resume: context=l.tr("模拟已暂停","Simulation paused","シミュレーション中断中")
        default: context=l.tr("下一场","Next match","次の試合")
        }
        return VStack(spacing:0) {
            VStack(spacing:5) {
                NavigationLink { FixtureView(id:f.id) } label: {
                    HStack {
                        Text(context+" · "+round).font(.caption.weight(.heavy))
                        Spacer()
                        Text(l.tr("详情","Details","詳細")).font(.caption.weight(.semibold))
                        Image(systemName:"chevron.forward").font(.caption2.bold())
                    }.frame(minHeight:44).contentShape(Rectangle())
                }.buttonStyle(.plain).foregroundStyle(Ink.leaf)
                FixtureMatchup(f:displayed,featured:true)
                if let kickoff=f.kickoff {
                    let date=Date(timeIntervalSince1970:kickoff)
                    let time=date.formatted(.dateTime.month().day().hour().minute().locale(l.language.locale))
                    ViewThatFits(in:.horizontal) {
                        HStack {
                            Label(time,systemImage:"calendar")
                            Spacer(minLength:8)
                            if action == .start || action == .lineup { MatchdayCountdown(kickoff:kickoff) }
                        }
                        VStack(alignment:.leading,spacing:3) {
                            Label(time,systemImage:"calendar")
                            if action == .start || action == .lineup { MatchdayCountdown(kickoff:kickoff) }
                        }.frame(maxWidth:.infinity,alignment:.leading)
                    }.padding(.vertical,6)
                } else {
                    Label(l.tr("开球时间待定","Kickoff TBC","開始時刻未定"),systemImage:"calendar")
                        .frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,6)
                }
            }.font(.footnote.weight(.medium)).foregroundStyle(.white)
                .padding(.horizontal,14).padding(.bottom,2)
            // Starting (or getting back into) the simulation is the card's main
            // action, so it sits right under the fixture instead of below the forecast.
            if action == .start || action == .resume || action == .enter {
                VStack(spacing:6) {
                    FixtureActionButton(f:f,action:action).buttonStyle(MatchdayActionStyle())
                        .accessibilityIdentifier("matchday.start")
                    if action == .start {
                        let issues=l.lineupIssues(team.id,before:f.id)
                        if !issues.isEmpty {
                            // Players in the saved lineup who can't play: named, with why, so the
                            // manager knows what to change before starting.
                            NavigationLink { LineupView(club:team,fixtureID:f.id) } label: {
                                VStack(alignment:.leading,spacing:4) {
                                    Label(l.tr("首发需要调整","Your lineup needs changes","先発の調整が必要です"),systemImage:"exclamationmark.triangle.fill")
                                        .font(.subheadline.weight(.bold))
                                    ForEach(issues) { issue in
                                        Text((issue.starter ? "":l.tr("替补 ","Bench: ","ベンチ "))+l.issueLine(issue)).font(.footnote)
                                    }
                                    Text(l.tr("点这里换人","Tap to replace them","タップして入れ替え")).font(.caption.weight(.semibold)).foregroundStyle(Ink.leaf)
                                }
                                .foregroundStyle(.white).frame(maxWidth:.infinity,alignment:.leading)
                                .padding(12).background(Color(hex:"B5472F").opacity(0.55),in:RoundedRectangle(cornerRadius:10))
                                .contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityIdentifier("matchday.lineupIssues")
                        }
                        // The pre-match screen is the second step of every matchday, so it
                        // gets a visible button rather than only the tappable pitch below.
                        NavigationLink { LineupView(club:team,fixtureID:f.id) } label: {
                            HStack(spacing:8) {
                                Image(systemName:"rectangle.3.group")
                                Text(l.tr("首发与战术","Starting XI & tactics","先発と戦術"))
                                Spacer(minLength:4)
                                Text(l.draft(team.id).shape).monospacedDigit().foregroundStyle(Ink.leaf)
                                Image(systemName:"chevron.forward").font(.caption.bold())
                            }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                            .padding(.horizontal,14).frame(maxWidth:.infinity,minHeight:44)
                            .background(.white.opacity(0.1),in:RoundedRectangle(cornerRadius:10))
                            .contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityIdentifier("matchday.lineup")
                        Text(l.tr("随时可以开始，每场比赛只能模拟一次。","Start any time. Each fixture can be simulated once.","いつでも開始できます。各試合のシミュレーションは1回だけです。"))
                            .font(.caption).foregroundStyle(.white.opacity(0.72))
                        TipCard(.matchdayStart,text:l.tr("第一次来？先点「首发与战术」排好阵容，再点「开始模拟」。右上角 ? 有完整说明。","New here? Set up your Starting XI & tactics first, then tap Start simulation. The ? at the top explains everything.","初めての方は「先発と戦術」で準備してから「シミュレーション開始」を。右上の ? で詳しく説明しています。"),dark:true)
                    }
                }.padding(.horizontal,12).padding(.bottom,12).padding(.top,4)
            }
            if action == .lineup || action == .start {
                ForecastPanel(fixture:f,dark:true).padding(.horizontal,14).padding(.bottom,10)
                Rectangle().fill(.white.opacity(0.14)).frame(height:1)
                MatchdayMatchFacts(fixture:f,isVisible:isTabSelected).padding(.horizontal,14)
                Rectangle().fill(.white.opacity(0.14)).frame(height:1)
                MatchdayLineupBoard(club:team,fixture:f.id,editable:action == .start)
            }
            if action != .start && action != .resume && action != .enter {
                VStack(alignment:.leading,spacing:6) {
                    if case .unavailable(let message)=action {
                        Text(l.message(message)).font(.footnote)
                        // The next step: another fixture from the list.
                        Button(action:openFixtures){Label(l.tr("去赛程选别的比赛","Pick another fixture","日程から別の試合を選ぶ"),systemImage:"calendar")}
                            .buttonStyle(MatchdayActionStyle())
                    } else {
                        FixtureActionButton(f:f,action:action).buttonStyle(MatchdayActionStyle())
                    }
                }.padding(.horizontal,10).padding(.bottom,10).padding(.top,3)
                    .frame(maxWidth:.infinity,alignment:.leading).foregroundStyle(.white)
            }
        }
        .background(LinearGradient(colors:[Color(hex:"173D34"),Color(hex:"102F28")],
                                   startPoint:.topLeading,endPoint:.bottomTrailing))
        .clipShape(RoundedRectangle(cornerRadius:16))
    }
}

private struct MatchdayActionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline.weight(.bold)).foregroundStyle(Ink.forest)
            .padding(.horizontal,14).padding(.vertical,6).frame(maxWidth:.infinity,minHeight:48)
            .background(Ink.leaf,in:RoundedRectangle(cornerRadius:10))
            .opacity(configuration.isPressed ? 0.8:1)
    }
}

private struct MatchdayCountdown: View {
    @EnvironmentObject private var league: LeagueStore
    let kickoff: Double

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { _ in
            let minutes = Int(ceil(max(0, kickoff - league.now) / 60))
            if minutes > 0 {
                let value: String = {
                    let hours = minutes / 60
                    if hours >= 24 {
                        return league.tr("\(hours/24)天\(hours%24)时", "\(hours/24)d \(hours%24)h", "\(hours/24)日\(hours%24)時間")
                    }
                    if hours > 0 {
                        return league.tr("\(hours)时\(minutes%60)分", "\(hours)h \(minutes%60)m", "\(hours)時間\(minutes%60)分")
                    }
                    return league.tr("\(minutes)分钟", "\(minutes)m", "\(minutes)分")
                }()
                Text(league.tr("距开球 "+value, "Kickoff in "+value, "開始まで "+value))
                    .font(.footnote.weight(.semibold).monospacedDigit()).foregroundStyle(Ink.leaf)
            }
        }
    }
}

private struct MatchdayLineupBoard: View {
    @EnvironmentObject private var league: LeagueStore
    let club: Club
    let fixture: String?
    let editable: Bool
    @State private var shape = ""
    @State private var numbers: [Int?] = []
    @State private var names: [String?] = []

    private struct LineupKey: Equatable {
        let club: String
        let language: Language
        let rosterHash: String?
        let lastSync: Date?
        let draftRevision: Int
    }

    var body: some View {
        MatchdayRehearsalStage(shape:shape, numbers:numbers, names:names, kit:club.homeKit, editable:editable)
            .overlay {
                if editable {
                    NavigationLink { LineupView(club:club,fixtureID:fixture) } label: {
                        Color.clear.contentShape(Rectangle())
                    }.buttonStyle(.plain)
                        .accessibilityLabel(league.tr("首发与战术", "Starting XI & tactics", "先発と戦術"))
                }
            }
            .task(id: LineupKey(club:club.id, language:league.language.resolved, rosterHash:league.book?.rosterHash,
                                lastSync:league.lastSync, draftRevision:league.draftRevision)) {
                let draft = league.draft(club.id)
                let ids = league.lineup(club.id,draft)
                let squad = (league.book?.players ?? []).filter { $0.club == club.id }
                let byID = Dictionary(squad.map { ($0.id,$0) }, uniquingKeysWith: { first, _ in first })
                let starters = ids.map { $0.flatMap { byID[$0] } }
                shape = draft.shape
                numbers = starters.map { $0?.number }
                names = starters.map { $0?.name(league.language) }
            }
    }
}

private func fixtureBoundaries(_ fixtures:[Fixture])->[Double] {
    let kickoffs=fixtures.filter{$0.status != "final"}.compactMap(\.kickoff)
    return Set(kickoffs.flatMap{[$0-86400,$0]}).sorted()
}

private enum FixtureAction:Equatable {
    case start, resume, enter, lineup, replay, realReport, unavailable(String)
}

@MainActor private func fixtureAction(_ f:Fixture,in l:LeagueStore)->FixtureAction {
    if l.saved.contains(where:{$0.id==f.id}) {return .replay}
    if let match=l.returnableMatches.first(where:{$0.id==f.id}) {return match.pausedAt==nil ? .enter:.resume}
    // Any fixture, before or after the real match, can be simulated once.
    let gate=l.gate(f)
    if gate=="open" {return .start}
    if f.status=="final" {return .realReport}
    return .unavailable(gate)
}

/// Starting uses up the fixture's one attempt, so it asks first, and offers the result
/// straight away as well as the live match.
private struct StartSimulationButton:View {
    @EnvironmentObject private var l:LeagueStore
    let f:Fixture
    @State private var asking=false
    var body:some View {
        let managed=f.home==l.clubID || f.away==l.clubID
        let issues=managed ? l.lineupIssues(l.clubID,before:f.id):[]
        if !issues.isEmpty,let team=l.club(l.clubID) {
            // A saved XI with players who can't play: the next step is fixing it, so the
            // button goes straight to the lineup screen with them marked.
            NavigationLink{LineupView(club:team,fixtureID:f.id)}label:{
                Label(l.tr("先调整首发（\(issues.count) 人不能参赛）","Fix your lineup first (\(issues.count) can't play)","先に先発を調整（\(issues.count)人出場不可）"),systemImage:"exclamationmark.triangle.fill")
            }.accessibilityIdentifier("start.fixLineup")
        } else {
        Button{asking=true}label:{Label(l.tr("开始模拟","Start simulation","シミュレーション開始"),systemImage:"play.fill")}
            .disabled(l.opening)
            .confirmationDialog(l.tr("开始这场模拟？","Start this simulation?","このシミュレーションを開始しますか？"),isPresented:$asking,titleVisibility:.visible){
                Button(managed ? l.tr("执教并观看","Manage it live","指揮して観戦") : l.tr("观看比赛","Watch it live","ライブで観戦")){
                    Task{await l.start(f.id)}
                }
                Button(l.tr("直接出结果","Show the result now","すぐに結果を見る")){
                    Task{await l.start(f.id,quick:true)}
                }
                Button(l.tr("取消","Cancel","キャンセル"),role:.cancel){}
            }message:{
                Text(managed
                     ? l.tr("每场比赛只能模拟一次，开始后不能重来。直接出结果会用你保存的首发和战术，由助理负责换人。","Each fixture can be simulated once and cannot be replayed. Show the result now uses your saved XI and tactics, with your assistant making the substitutions.","各試合は1回だけで、やり直せません。すぐに結果を見る場合は保存した先発と戦術を使い、交代はアシスタントが行います。")
                     : l.tr("每场比赛只能模拟一次，开始后不能重来。","Each fixture can be simulated once and cannot be replayed.","各試合は1回だけで、やり直せません。"))
            }
        }
    }
}
/// The simulated result of a finished fixture, with its replay and report as two equal rows.
private struct SimulatedResultCard:View {
    @EnvironmentObject private var l:LeagueStore
    let fixture:Fixture
    let score:[Int]
    let managed:Bool
    var body:some View {
        VStack(alignment:.leading,spacing:12){
            SectionTitle(title:l.tr("模拟结果","Simulated result","シミュレーション結果"),detail:managed ? l.tr("你执教","You managed","あなたが指揮") : l.tr("观战","Watched","観戦"),systemImage:"checkmark.circle")
            HStack(spacing:10){
                Text(l.club(fixture.home)?.name(l.language) ?? fixture.home).font(.subheadline.weight(.semibold)).lineLimit(2).frame(maxWidth:.infinity,alignment:.trailing)
                Text("\(score[0]) – \(score[1])").font(.title2.weight(.heavy).monospacedDigit()).foregroundStyle(Ink.black)
                Text(l.club(fixture.away)?.name(l.language) ?? fixture.away).font(.subheadline.weight(.semibold)).lineLimit(2).frame(maxWidth:.infinity,alignment:.leading)
            }.foregroundStyle(Ink.black)
            VStack(spacing:0){
                NavigationLink{SavedMatchReplay(id:fixture.id)}label:{
                    row(l.tr("比赛回放","Match replay","試合リプレイ"),l.tr("在球场上重看整场比赛","Watch the whole match again on the pitch","ピッチで試合全体を見直す"),"play.rectangle.fill")
                }.accessibilityIdentifier("fixture.replay")
                Divider().padding(.leading,52)
                NavigationLink{ReportView(sim:true,id:fixture.id)}label:{
                    row(l.tr("赛后统计","Match report","試合記録"),l.tr("进球、数据和球员表现","Goals, stats and player ratings","得点・データ・選手評価"),"chart.bar.doc.horizontal.fill")
                }.accessibilityIdentifier("fixture.report")
            }
            .background(Ink.paper,in:RoundedRectangle(cornerRadius:12))
        }.card()
    }
    private func row(_ title:String,_ detail:String,_ icon:String)->some View {
        HStack(spacing:12){
            Image(systemName:icon).font(.body).foregroundStyle(.white)
                .frame(width:32,height:32).background(Ink.green,in:RoundedRectangle(cornerRadius:8))
            VStack(alignment:.leading,spacing:2){
                Text(title).font(.body.weight(.semibold)).foregroundStyle(Ink.black)
                Text(detail).font(.caption).foregroundStyle(Ink.quiet)
            }
            Spacer(minLength:4)
            Image(systemName:"chevron.forward").font(.footnote.bold()).foregroundStyle(Ink.quiet)
        }
        .padding(.horizontal,10).frame(minHeight:56).contentShape(Rectangle())
    }
}
private struct FixtureActionButton:View {
    @EnvironmentObject private var l:LeagueStore
    let f:Fixture
    let action:FixtureAction
    @ViewBuilder var body:some View {
        switch action {
        case .start:
            StartSimulationButton(f:f)
        case .resume:
            DataChoiceButton(action:.resume(f.id)){Label(l.tr("从中断处续赛","Resume match","中断から再開"),systemImage:"play.fill")}.disabled(l.opening)
        case .enter:
            Button{Task{await l.openGame(f.id)}}label:{Label(l.tr("返回比赛","Return to match","試合に戻る"),systemImage:"play.fill")}.disabled(l.opening)
        case .lineup:
            if let team=l.club(l.clubID) {
                NavigationLink{LineupView(club:team,fixtureID:f.id)}label:{
                    Label(l.tr("首发与战术","Starting XI & tactics","先発と戦術"),systemImage:"rectangle.3.group")
                }
            }
        case .replay: ReplayLink(id:f.id)
        case .realReport:
            NavigationLink{ReportView(sim:false,id:f.id)}label:{Label(l.tr("真实赛报","Real match report","実際の試合記録"),systemImage:"list.bullet.rectangle")}
        case .unavailable(let message): Text(l.message(message)).font(.footnote).foregroundStyle(.secondary)
        }
    }
}
struct FixtureRow:View{
    @EnvironmentObject var l:LeagueStore
    let f:Fixture
    var body:some View{
        VStack(alignment: .leading, spacing: 6) {
            FixtureMatchup(f: f)
            if f.score?.count != 2 {
                Text(f.kickoff.map(l.language.kickoffLabel) ?? l.tr("时间待定","TBC","時刻未定"))
                    .font(.caption).foregroundStyle(Ink.quiet)
            }
        }.padding(.vertical,5)
    }
}

private struct FixtureMatchup: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.dynamicTypeSize) private var typeSize
    let f: Fixture
    var featured = false

    private var home: String { league.club(f.home)?.name(league.language) ?? f.home }
    private var away: String { league.club(f.away)?.name(league.language) ?? f.away }
    private var homeLabel: String { league.tr("主队","Home","ホーム") }
    private var awayLabel: String { league.tr("客队","Away","アウェイ") }
    private var score: [Int]? { f.score.flatMap { $0.count == 2 ? $0 : nil } }
    private var nameFont: Font { featured ? .system(.title3, design: .rounded, weight: .heavy) : .subheadline.bold() }
    private var secondaryColor: Color { featured ? Ink.leaf : Ink.quiet }

    var body: some View {
        Group {
            if typeSize >= .xxxLarge {
                stacked
            } else if featured {
                HStack(alignment:.center,spacing:6){
                    heroTeam(f.home,name:home,role:homeLabel,homeSide:true)
                    Text(verbatim:score.map{"\($0[0]) – \($0[1])"} ?? "VS")
                        .font(.system(score==nil ? .headline:.title2,design:.rounded,weight:.black).monospacedDigit())
                        .foregroundStyle(.white).fixedSize().frame(minHeight:50)
                    heroTeam(f.away,name:away,role:awayLabel,homeSide:false)
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: 10) {
                        team(home, role: homeLabel, alignment: .leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(verbatim: score.map { "\($0[0]) – \($0[1])" } ?? "VS")
                            .font(score == nil ? .caption.bold() : .headline.bold().monospacedDigit())
                            .foregroundStyle(score == nil ? Ink.quiet : Ink.forest).fixedSize()
                            .padding(.horizontal,7).padding(.vertical,3)
                            .background(score == nil ? Color.clear:Ink.paper,in:RoundedRectangle(cornerRadius:5))
                        team(away, role: awayLabel, alignment: .trailing)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    stacked
                }
            }
        }
        .foregroundStyle(featured ? Color.white : Ink.black)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(homeLabel) \(home) \(score.map { String($0[0]) } ?? ""), \(awayLabel) \(away) \(score.map { String($0[1]) } ?? "")"))
    }

    private func heroTeam(_ id:String,name:String,role:String,homeSide:Bool)->some View {
        HStack(spacing:6) {
            if homeSide,let club=league.club(id) { Crest(club:club,size:32) }
            team(name,role:role,alignment:homeSide ? .leading : .trailing)
            if !homeSide,let club=league.club(id) { Crest(club:club,size:32) }
        }.frame(maxWidth:.infinity,alignment:homeSide ? .leading : .trailing)
    }

    private func team(_ name: String, role: String, alignment: HorizontalAlignment, alwaysShowRole: Bool = false) -> some View {
        VStack(alignment: alignment, spacing: 3) {
            if featured || alwaysShowRole {
                Text(verbatim: role).font(.caption).foregroundStyle(secondaryColor)
            }
            Text(verbatim: name).font(nameFont)
                .multilineTextAlignment(alignment == .leading ? .leading : .trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: 8) {
            stackedSide(home, role: homeLabel, goals: score?.first)
            stackedSide(away, role: awayLabel, goals: score?.last)
        }
    }

    private func stackedSide(_ name: String, role: String, goals: Int?) -> some View {
        HStack {
            if featured,let club=league.club(role==homeLabel ? f.home:f.away){Crest(club:club,size:38)}
            team(name, role: role, alignment: .leading, alwaysShowRole: true)
            Spacer(minLength: 6)
            if let goals {
                Text(verbatim: String(goals)).font(.headline.monospacedDigit())
            }
        }
    }
}

// Original club monograms share a silhouette and use the squad's stored kit colours.
struct Crest: View {
    let club:Club
    let size:CGFloat
    var body:some View {
        ZStack {
            Shield().fill(Color(hex:club.homeKit))
            Color.clear.overlay(alignment:.trailing){
                Rectangle().fill(Color(hex:club.awayKit)).frame(width:size*0.23)
            }.clipShape(Shield())
            Shield().stroke(.white.opacity(0.78),lineWidth:1.3)
            Text(verbatim:club.id)
                .font(.system(size:size*0.24,weight:.black,design:.rounded)).foregroundStyle(.white)
                .padding(.horizontal,3).padding(.vertical,1)
                .background(Color.black.opacity(0.8),in:RoundedRectangle(cornerRadius:3))
        }.frame(width:size,height:size).accessibilityHidden(true)
    }
    private struct Shield:Shape {
        func path(in rect:CGRect)->Path{
            let w=rect.width,h=rect.height
            var p=Path()
            p.move(to:CGPoint(x:w*0.08,y:h*0.08))
            p.addLine(to:CGPoint(x:w*0.92,y:h*0.08))
            p.addLine(to:CGPoint(x:w*0.88,y:h*0.58))
            p.addQuadCurve(to:CGPoint(x:w*0.50,y:h*0.95),control:CGPoint(x:w*0.83,y:h*0.79))
            p.addQuadCurve(to:CGPoint(x:w*0.12,y:h*0.58),control:CGPoint(x:w*0.17,y:h*0.79))
            p.closeSubpath()
            return p
        }
    }
}
enum SeasonSection:Int {case tables, power, predictions}

private struct SeasonView:View {
    @EnvironmentObject private var l:LeagueStore
    @State private var section:SeasonSection

    init(initialSection:SeasonSection) {
        _section=State(initialValue:initialSection)
    }

    @ViewBuilder private var sectionContent:some View {
        switch section {
        case .tables: TablesView()
        case .power: PowerRankingView()
        case .predictions: PredictionsView()
        }
    }
    var body:some View{
        VStack(spacing:0) {
            HStack(spacing:0) {
                sectionTab(.tables, title:l.tr("榜单","Tables","順位表"))
                sectionTab(.power, title:l.tr("实力榜","Power","戦力"))
                sectionTab(.predictions, title:l.tr("预测","Predictions","予想"))
                HelpButton(topic:.tables).labelStyle(.iconOnly).font(.title3)
                    .frame(minWidth:44,minHeight:44)
            }
            .padding(.horizontal,8)
            .background(Ink.paper)
            Divider()
            sectionContent.frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.top)
        }
        .navigationTitle(l.tr("联赛","League","リーグ"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden,for:.navigationBar)
        .sensoryFeedback(.selection,trigger:section)
    }

    private func sectionTab(_ destination:SeasonSection,title:String)->some View {
        let selected=section==destination
        return Button { section=destination } label: {
            Text(title)
                .font(.body.weight(selected ? .bold : .regular))
                .foregroundStyle(selected ? Ink.green : Ink.quiet)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal:false,vertical:true)
                .padding(.vertical,5)
                .frame(maxWidth:.infinity,minHeight:44)
                .overlay(alignment:.bottom) {
                    if selected { Capsule().fill(Ink.green).frame(width:30,height:3) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
struct FixtureView:View{
    @EnvironmentObject var l:LeagueStore
    let id:String
    var body:some View{
        ScrollView {
            if let f=l.fixture(id){
                let managed=f.home==l.clubID || f.away==l.clubID
                let action=fixtureAction(f,in:l)
                VStack(alignment:.leading,spacing:12){
                    VStack(alignment:.leading,spacing:10){
                        HStack{
                            Text(l.tr("第 \(f.round) 轮","Matchday \(f.round)","第\(f.round)節")).font(.caption.weight(.heavy)).foregroundStyle(Ink.leaf)
                            Spacer()
                            if f.status=="final"{Text(l.tr("真实比赛已结束","Real match played","実際の試合は終了")).font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.75))}
                        }
                        FixtureMatchup(f:f,featured:true)
                        Group{
                            if let time=f.kickoff{Label(Date(timeIntervalSince1970:time).formatted(.dateTime.year().month().day().hour().minute().locale(l.language.locale)),systemImage:"calendar")}
                            else{Label(l.tr("轮次参考日","Round reference date","節の基準日")+"  "+f.day,systemImage:"calendar")}
                        }.font(.footnote).foregroundStyle(.white.opacity(0.85))
                    }.card(dark:true)
                    if l.forecast(f.id) != nil {
                        ForecastPanel(fixture:f).card()
                    }
                    FixturePreviewCard(fixture:f)
                    if let result=l.saved.first(where:{$0.id==id}),result.score.count==2 {
                        // A finished simulation: the result, then its two views side by side as
                        // equal rows (TestFlight feedback: one huge button and a bare text link).
                        SimulatedResultCard(fixture:f,score:result.score,managed:managed)
                    } else {
                    VStack(alignment:.leading,spacing:10){
                        SectionTitle(title:l.tr("模拟比赛","Simulation","シミュレーション"),detail:managed ? l.tr("你执教","You manage","あなたが指揮") : l.tr("观战","Watch","観戦"),systemImage:"play.circle")
                        FixtureActionButton(f:f,action:action).buttonStyle(.borderedProminent).tint(Ink.green)
                            .controlSize(.large).frame(maxWidth:.infinity)
                        if action == .start && managed {FixtureActionButton(f:f,action:.lineup)}
                        if action == .enter || action == .resume {
                            Button{l.finishNowReporting(f.id)}label:{
                                Label(l.tr("直接出结果","Show the result now","すぐに結果を見る"),systemImage:"forward.end.fill")
                            }.buttonStyle(.bordered).controlSize(.large).frame(maxWidth:.infinity).disabled(l.opening)
                        }
                        if action == .start {
                            Text(managed ? l.tr("你执教本队，可以换人和调整阵型。每场比赛只能模拟一次。","You manage this side, with substitutions and formation changes. Each fixture can be simulated once.","あなたが指揮し、交代やフォーメーション変更ができます。各試合のシミュレーションは1回だけです。")
                                 : l.tr("观战模式：双方由电脑执教。每场比赛只能模拟一次。","Watch mode: the computer manages both sides. Each fixture can be simulated once.","観戦モード：両チームをコンピューターが指揮します。各試合のシミュレーションは1回だけです。"))
                                .font(.footnote).foregroundStyle(Ink.quiet)
                        }
                    }.card()
                    }
                    if f.status=="final" {
                        VStack(alignment:.leading,spacing:8){
                            SectionTitle(title:l.tr("真实比赛","Real fixture","実際の試合"),systemImage:"list.bullet.rectangle")
                            FixtureActionButton(f:f,action:.realReport)
                        }.card()
                    }
                    if f.status=="scheduled",managed,!l.saved.contains(where:{$0.id==id}),!l.matches.contains(where:{$0.id==id}) {
                        DisclosureGroup(l.tr("赛前资料","Pre-match data","試合前データ")) {
                            VStack(alignment:.leading,spacing:6){
                                Text(l.tr("比赛用本机最新同步的数据开始：真实伤停名单和真实红黄牌停赛会自动排除对应球员。","The match starts from the latest data synced to this iPhone. Players on the real injury and suspension list, or banned by real bookings, are left out automatically.","端末に最後に同期したデータで開始します。実際の負傷・出場停止リストと実際の警告による出場停止の選手は自動で外れます。"))
                                DataUpdateLabel()
                            }.font(.footnote).foregroundStyle(Ink.quiet)
                        }.card()
                    }
                }.padding(.horizontal,14).padding(.vertical,8)
            }
        }.background(Ink.paper)
        .navigationTitle(l.tr("比赛详情","Fixture","試合詳細")).navigationBarTitleDisplayMode(.inline)
    }
}
struct MyClubView:View {
    @EnvironmentObject private var league:LeagueStore
    @State private var search=""
    private enum ClubDestination:Hashable { case change, browse }
    @State private var destination:ClubDestination?

    @AppStorage("rosterSort") private var sort=RosterSort.number
    var body:some View {
        List {
            if let club=league.club(league.clubID) {
                if search.isEmpty {
                    Section {
                        clubCard(club)
                            .listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
                            .listRowBackground(Ink.forest)
                        NavigationLink { SquadDepthView(club:club) } label: {
                            Label(league.tr("阵容深度","Squad depth","選手層"),systemImage:"square.stack.3d.up")
                        }.accessibilityIdentifier("club.depth")
                        Picker(league.tr("名单排序","Sort squad","並べ替え"),selection:$sort){
                            ForEach(RosterSort.allCases){Text($0.title(league)).tag($0)}
                        }
                    }
                }
                ClubRosterRows(club:club,search:search,sort:sort)
            }
        }
        .listStyle(.plain).navigationBarTitleDisplayMode(.inline)
        .navigationTitle(league.club(league.clubID)?.name(league.language) ?? league.tr("我的球队","My Club","クラブ"))
        .searchable(text:$search,placement:.navigationBarDrawer(displayMode:.automatic),prompt:league.tr("搜索本队球员","Find a squad player","所属選手を検索"))
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) { HelpButton(topic:.squad) }
            ToolbarItem(placement:.topBarTrailing) {
                Menu {
                    Button(league.tr("更换执教球队","Change managed club","担当クラブを変更")) { destination = .change }
                    Button(league.tr("浏览其他球队的球员","Browse other clubs’ squads","他クラブの選手を見る")) { destination = .browse }
                } label: { Label(league.tr("球队选项","Club options","クラブのオプション"),systemImage:"ellipsis.circle") }
            }
        }
        .navigationDestination(item:$destination){ item in
            switch item { case .change: ClubPicker(); case .browse: LeagueSquadsView() }
        }
        .onChange(of:league.clubID){_,_ in search=""}
    }

    private func clubCard(_ club:Club)->some View {
        let squad=(league.book?.players ?? []).filter{$0.club==club.id}
        let shape=league.draft(club.id).shape
        return NavigationLink { LineupView(club:club,fixtureID:lineupFixtureID(for:club)) } label: {
            HStack(spacing:10) {
                Crest(club:club,size:40)
                VStack(alignment:.leading,spacing:2) {
                    Text(league.tr("首发与战术","Starting XI & tactics","先発と戦術")).font(.headline)
                    Text(league.tr("登记球员 \(squad.count) 人","\(squad.count) registered players","登録選手 \(squad.count) 人")).font(.caption)
                }
                Spacer(minLength:4)
                Text(shape).font(.headline.monospacedDigit()).foregroundStyle(Ink.leaf)
                Image(systemName:"chevron.forward").font(.caption.bold()).accessibilityHidden(true)
            }.padding(.horizontal,16).padding(.vertical,7).frame(minHeight:52)
                .foregroundStyle(.white).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    private func lineupFixtureID(for club:Club)->String? {
        let now=league.now
        let today=String(Date(timeIntervalSince1970:now).ISO8601Format().prefix(10))
        let upcoming=(league.book?.fixtures ?? []).filter { f in
            (f.home==club.id || f.away==club.id) && (f.kickoff.map{$0>now} ?? (f.day>=today))
                && (f.status=="scheduled" || f.status=="unconfirmed")
        }.sorted {
            ($0.day,$0.kickoff ?? .greatestFiniteMagnitude,$0.id) < ($1.day,$1.kickoff ?? .greatestFiniteMagnitude,$1.id)
        }
        return upcoming.first { f in
            let action=fixtureAction(f,in:league)
            return action == .lineup || action == .start
        }?.id
    }
}

private struct LeagueSquadsView:View {
    @EnvironmentObject private var league:LeagueStore
    @State private var search=""
    var body:some View {
        let clubs=(league.book?.clubs ?? []).filter { club in
            club.id != league.clubID && (club.matchesName(search) || club.id.localizedCaseInsensitiveContains(search))
        }.sorted { $0.name(league.language) < $1.name(league.language) }
        List(clubs) { club in
            NavigationLink { RosterView(club:club) } label: {
                HStack(spacing:12) {
                    Crest(club:club,size:32)
                    Text(club.name(league.language))
                }
            }
        }
        .navigationTitle(league.tr("其他球队","Other clubs","他のクラブ"))
        .navigationBarTitleDisplayMode(.inline).listStyle(.plain)
        .searchable(text:$search,prompt:league.tr("搜索球队","Find a club","クラブを検索"))
        .overlay { if clubs.isEmpty { ContentUnavailableView.search(text:search) } }
    }
}

private func selectionTrait(_ player:Player,_ language:Language)->String? {
    player.profile?.standout(language) ?? player.providerPosition?.name(language)
        ?? player.positionEvidence?.first(where:{!$0.isGeneral})?.name(language)
}
struct RosterView:View{
    @EnvironmentObject var l:LeagueStore
    let club:Club
    @State private var search=""
    @AppStorage("rosterCards") private var cards=false
    @AppStorage("rosterSort") private var sort=RosterSort.number
    var body:some View{
        Group {
            if cards { ClubCardWall(club:club,search:search) }
            else { List { ClubRosterRows(club:club,search:search,sort:sort) }.listStyle(.plain) }
        }
            .navigationBarTitleDisplayMode(.inline)
            .navigationTitle(club.name(l.language)).searchable(text:$search,prompt:l.tr("搜索球员","Find a player","選手を検索"))
            .toolbar {
                // One labelled menu for every way to look at the squad.
                ToolbarItem(placement:.topBarTrailing) {
                    Menu {
                        Picker(l.tr("显示方式","View","表示"),selection:Binding(get:{cards},set:{v in withAnimation{cards=v}})){
                            Label(l.tr("列表","List","リスト"),systemImage:"list.bullet").tag(false)
                            Label(l.tr("球星卡","Player cards","選手カード"),systemImage:"square.grid.3x2").tag(true)
                        }.pickerStyle(.inline)
                        if !cards {
                            Picker(l.tr("排序","Sort","並べ替え"),selection:$sort){
                                ForEach(RosterSort.allCases){Text($0.title(l)).tag($0)}
                            }.pickerStyle(.inline)
                        }
                        NavigationLink{SquadDepthView(club:club)}label:{Label(l.tr("阵容深度","Squad depth","選手層"),systemImage:"square.stack.3d.up")}
                    } label: {
                        Label(l.tr("显示与排序","View & sort","表示と並べ替え"),systemImage:"line.3.horizontal.decrease.circle")
                    }
                    .accessibilityIdentifier("roster.options")
                }
            }
    }
}
/// The squad as a wall of player cards, best first within each line.
private struct ClubCardWall:View {
    @EnvironmentObject private var l:LeagueStore
    let club:Club
    let search:String
    var body:some View {
        let players=(l.book?.players ?? []).filter{p in
            p.club==club.id && (p.matchesName(search) || p.original?.localizedCaseInsensitiveContains(search)==true)
        }
        let roles=["GK","DF","MF","FW"]+Set(players.map(\.role)).subtracting(["GK","DF","MF","FW"]).sorted()
        let columns=[GridItem(.adaptive(minimum:104,maximum:150),spacing:10)]
        ScrollView {
            if players.isEmpty && !search.isEmpty { ContentUnavailableView.search(text:search) }
            LazyVStack(alignment:.leading,spacing:16) {
                ForEach(roles,id:\.self){role in
                    let group=players.filter{$0.role==role}.sorted{($0.ratings?.overall ?? 0,-($0.number ?? 999))>($1.ratings?.overall ?? 0,-($1.number ?? 999))}
                    if !group.isEmpty {
                        Text(positionName(role,l:l)).font(.headline).foregroundStyle(Ink.forest).padding(.horizontal,4)
                        LazyVGrid(columns:columns,spacing:10) {
                            ForEach(group){p in
                                NavigationLink{PlayerView(p:p)}label:{MiniPlayerCard(model:PlayerCardModel(p,l:l))}.buttonStyle(.plain)
                            }
                        }
                    }
                }
            }.padding(14)
        }.background(Ink.paper)
    }
}
private struct ClubRosterRows:View {
    @EnvironmentObject private var l:LeagueStore
    let club:Club
    let search:String
    var sort:RosterSort = .number
    var body:some View {
        let players=sort.sorted((l.book?.players ?? []).filter{p in
            p.club==club.id && (p.matchesName(search) || p.original?.localizedCaseInsensitiveContains(search)==true)
        },language:l.language)
        if players.isEmpty {
            if search.isEmpty {Text(l.tr("本机尚无这支球队的名单。","This squad is not available on this device yet.","このクラブの名簿はまだ端末にありません。")).foregroundStyle(.secondary)}
            else {ContentUnavailableView.search(text:search)}
        }
        let roles=["GK","DF","MF","FW"]+Set(players.map(\.role)).subtracting(["GK","DF","MF","FW"]).sorted()
        ForEach(roles,id:\.self){role in
            let group=players.filter{$0.role==role}
            if !group.isEmpty {
                Section {
                    ForEach(group){p in
                        NavigationLink{PlayerView(p:p)}label:{
                            HStack(spacing:12){
                                SquadNumber(number:p.number,keeper:role=="GK")
                                VStack(alignment:.leading){
                                    Text(p.name(l.language)).font(.body.weight(.semibold))
                                    Text([l.health(p.availability),p.reason,selectionTrait(p,l.language)].compactMap{$0}.joined(separator:" · "))
                                        .font(.caption).foregroundStyle(["out","suspended"].contains(p.availability) ? Color(hex:"92411C"):Ink.quiet)
                                }
                                Spacer(minLength:4)
                                RatingChip(rating:p.ratings,role:p.role)
                            }.frame(minHeight:44)
                        }
                    }
                } header: {
                    HStack { Text(positionName(role,l:l));Spacer();Text(group.count,format:.number).monospacedDigit() }
                }
            }
        }
    }
}
private struct SquadNumber:View {
    let number:Int?
    let keeper:Bool
    @ScaledMetric(relativeTo:.body) private var badgeSize:CGFloat=36
    var body:some View {
        Text(number.map(String.init) ?? "–").font(.headline.weight(.heavy).monospacedDigit())
            .foregroundStyle(keeper ? Color(hex:"674618"):Ink.forest)
            .frame(minWidth:badgeSize,minHeight:badgeSize)
            .background(keeper ? Color(hex:"F6E6BC"):Color(hex:"E2EFE6"),in:RoundedRectangle(cornerRadius:9))
    }
}
struct LineupView:View{
    @EnvironmentObject var l:LeagueStore
    let club:Club
    var fixtureID:String?=nil
    @State private var draft=Draft()
    @State private var readiness:[String:LineupReadiness]=[:]
    @State private var issues:[LineupIssue]=[]
    /// The board slot whose player is being chosen.
    @State private var choosingSlot:Int?
    /// Board slots whose saved player can't play: marked until the lineup is saved again.
    private var flaggedSlots:Set<Int> {
        let out=Set(issues.filter(\.starter).map(\.id))
        guard !out.isEmpty else{return []}
        return Set(l.draft(club.id).ids.enumerated().compactMap{i,id in id.map(out.contains) == true ? i:nil})
    }
    /// The screen is split like a manager game's team screen: XI, bench, tactics.
    private enum Page:Hashable { case xi, bench, tactics }
    @State private var page:Page = .xi
    private struct ReadinessSnapshot:Equatable {
        let players:[LineupFitnessInput]
        let kickoff:Double?
        let clockBucket:Int
    }
    var people:[Player]{l.seasonSquad(club.id,before:fixtureID)}
    private func eligible(_ p:Player)->Bool{
        p.number.map{(1...99).contains($0)}==true && !["out","suspended"].contains(p.availability) && p.seasonAbsence==nil
    }
    var reserves:[Player]{
        let starting=Set(people.filter{draft.ids.contains($0.id)}.compactMap(\.number))
        return people.filter{p in eligible(p) && !draft.ids.contains(p.id) && p.number.map{!starting.contains($0)}==true}
            .sorted{($0.number ?? 100,$0.id)<($1.number ?? 100,$1.id)}
    }
    private func initialManualBench()->[String]{
        var numbers=Set<Int>()
        return Array(reserves.filter{p in p.number.map{numbers.insert($0).inserted} ?? false}.prefix(15).map(\.id))
    }
    func save(){
        if let bench=draft.bench {
            let available=Dictionary(reserves.map{($0.id,$0.number ?? 0)},uniquingKeysWith:{a,_ in a})
            var numbers=Set<Int>()
            draft.bench=Array(bench.filter{id in
                guard let number=available[id] else{return false}
                return numbers.insert(number).inserted
            }.prefix(15))
        }
        l.saveDraft(club.id,draft)
    }
    private func starters(for index:Int)->[Player]{
        let onPitch=people.filter{draft.ids.contains($0.id)}
        return people.filter{p in
            guard eligible(p),(index==0)==(p.role=="GK") else{return false}
            return !onPitch.contains{$0.number==p.number && $0.id != p.id && $0.id != draft.ids[index]}
        }.sorted{($0.number ?? 100,$0.id)<($1.number ?? 100,$1.id)}
    }
    /// Who is missing this fixture because of an earlier simulated match.
    var seasonAbsent:[Player]{
        people.filter{$0.seasonAbsence != nil}.sorted{($0.number ?? 100,$0.id)<($1.number ?? 100,$1.id)}
    }
    private func selectionDetail(_ p:Player)->String{
        // Fitness only when it is known; the natural position is labelled so it is not
        // mistaken for the slot the player stands in.
        let natural=selectionTrait(p,l.language).map{l.tr("擅长","Plays","得意")+" "+$0}
        return [positionName(p.role,l:l),readiness[p.id]?.label(l.language),natural].compactMap{$0}.joined(separator:" · ")
    }
    private func benchLabel(_ p:Player)->some View{
        VStack(alignment:.leading,spacing:2){
            Text("#\(p.number ?? 0)  \(p.name(l.language))")
            Text(selectionDetail(p)).font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
        }
    }
    var body:some View{
        let inputs=people.map(LineupFitnessInput.init)
        return TimelineView(.periodic(from:.now,by:60)){_ in
            let observedAt=l.now
            let kickoff=fixtureID.flatMap{l.fixture($0)}.flatMap{f -> Double? in
                guard f.status=="scheduled",let time=f.kickoff,time>observedAt,time-observedAt<=86400 else{return nil}
                return time
            }
            let snapshot=ReadinessSnapshot(players:inputs,kickoff:kickoff,clockBucket:kickoff==nil ? Int(observedAt/300):0)
            lineupForm(kickoff:kickoff).onChange(of:snapshot,initial:true){_,snapshot in
                readiness=l.lineupReadiness(snapshot.players,at:snapshot.kickoff ?? observedAt,observedAt:observedAt)
            }
        }.navigationTitle(l.tr("首发与战术","Starting XI & tactics","先発と戦術")).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement:.topBarTrailing) { HelpButton(topic:.lineup) } }
        .onAppear{
            issues=l.lineupIssues(club.id,before:fixtureID)
            draft=l.draft(club.id);draft.ids=l.lineup(club.id,draft,before:fixtureID)
        }
        .onChange(of:l.draftRevision){_,_ in issues=l.lineupIssues(club.id,before:fixtureID)}
        .sheet(isPresented:Binding(get:{choosingSlot != nil},set:{if !$0 {choosingSlot=nil}})){
            if let index=choosingSlot {
                NavigationStack{playerChooser(index)}.presentationDetents([.large])
            }
        }
        .safeAreaInset(edge:.top) {
            if !issues.isEmpty {
                VStack(alignment:.leading,spacing:6) {
                    Label(l.tr("这些球员不能参赛","These players can't play","出場できない選手"),systemImage:"exclamationmark.triangle.fill")
                        .font(.subheadline.weight(.bold))
                    ForEach(issues) { issue in
                        Text((issue.starter ? "":l.tr("替补 ","Bench: ","ベンチ "))+l.issueLine(issue)).font(.footnote)
                    }
                    Text(l.tr("橙色圈出的位置已先用可出场的球员顶上。点球员自己换人，或直接确认这套首发。","The positions ringed in orange have an available player in them for now. Tap a player to change them, or confirm this lineup.","オレンジ色の枠のポジションには出場可能な選手を仮に入れています。選手をタップして入れ替えるか、この先発で確定してください。"))
                        .font(.caption).foregroundStyle(Ink.quiet)
                    Button(l.tr("确认这套首发","Confirm this lineup","この先発で確定")){save()}
                        .buttonStyle(.borderedProminent).controlSize(.small)
                        .accessibilityIdentifier("lineup.confirmIssues")
                }
                .frame(maxWidth:.infinity,alignment:.leading).padding(12)
                .background(Color(hex:"FBE9E3"),in:RoundedRectangle(cornerRadius:12))
                .padding(.horizontal,12).padding(.top,4)
            }
        }
    }
    private func applyShape(_ shape:String) {
        let roles=Dictionary(people.map{($0.id,$0.role)},uniquingKeysWith:{a,_ in a})
        draft.ids=l.reshape(draft.shape,shape,ids:draft.ids,roles:roles,layout:draft.layout)
        draft.shape=shape;draft.layout=nil
        save()
    }
    private var board:[BoardSlot]{ l.board(draft.shape,layout:draft.layout) }
    private func moveSlot(_ index:Int,to point:[Double]){
        var next=draft.layout ?? boardLayout(l.board(draft.shape))
        guard next.indices.contains(index) else{return}
        next[index]=point;draft.layout=next;save()
    }
    private func swapSlots(_ a:Int,_ b:Int){
        guard a != 0,b != 0,draft.ids.indices.contains(a),draft.ids.indices.contains(b) else{return}
        draft.ids.swapAt(a,b);save()
    }
    private func boardToken(_ index:Int,_ slots:[BoardSlot])->some View{
        let id=draft.ids.indices.contains(index) ? draft.ids[index]:nil
        let p=id.flatMap{id in people.first{$0.id==id}}
        let keeper=index==0,kit=keeper ? "F6D27D":club.homeKit
        let name=p.map{p -> String in
            let full=p.name(l.language)
            if l.language == .en,let last=full.split(separator:" ").last {return String(last)}
            return full
        } ?? "—"
        let position=slots.indices.contains(index) ? boardPositionName(slots[index],l:l):""
        let flagged=flaggedSlots.contains(index)
        return VStack(spacing:2){
            Text(position).font(.system(size:9,weight:.bold)).foregroundStyle(Ink.leaf).lineLimit(1)
            Text(verbatim:p?.number.map(String.init) ?? "–")
                .font(.system(size:15,weight:.heavy,design:.rounded).monospacedDigit())
                .foregroundStyle(p==nil ? .white:shirtNumberInk(kit))
                .frame(width:36,height:36)
                .background(Circle().fill(p==nil ? Ink.forest:Color(hex:kit)))
                .overlay(Circle().stroke(flagged ? Color(hex:"FF8A3D"):.white.opacity(0.9),lineWidth:flagged ? 3:1.5))
                .overlay(alignment:.topTrailing){
                    if flagged {Image(systemName:"exclamationmark.circle.fill").font(.system(size:13)).foregroundStyle(Color(hex:"FF8A3D"),.white).offset(x:6,y:-4)}
                }
                .shadow(color:.black.opacity(0.3),radius:1.5,y:1.5)
            Text(name).font(.caption2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                .foregroundStyle(.white).frame(maxWidth:74)
                .padding(.horizontal,4).background(.black.opacity(0.35),in:Capsule())
        }.frame(width:78)
        .accessibilityElement(children:.ignore)
        .accessibilityLabel(Text(p.map{"#\($0.number ?? 0) \($0.name(l.language))"} ?? l.tr("空位","Vacant position","空きポジション")))
        .accessibilityValue(Text(position))
    }
    /// Pre-match team instructions (FM's tactics screen): saved with the lineup and
    /// used from kickoff; they can still be changed during the match.
    private var preMatchInstructions:some View{
        let text=InstructionText(l:l)
        let current=draft.instructions ?? TeamInstructions()
        return Section{
            ForEach(TeamInstructions.keys,id:\.self){key in
                VStack(alignment:.leading,spacing:6){
                    Text(text.title(key)).font(.subheadline.weight(.semibold))
                    Picker(text.title(key),selection:Binding(get:{current[key]},set:{value in
                        var next=current;next[key]=value
                        draft.instructions=next==TeamInstructions() ? nil:next
                        save()
                    })){
                        ForEach([-1,0,1],id:\.self){value in Text(text.option(key,value)).tag(value)}
                    }.pickerStyle(.segmented).labelsHidden()
                        .accessibilityIdentifier("lineup.instructions."+key)
                    if current[key] != 0 {
                        Text(text.effect(key,current[key])).font(.caption).foregroundStyle(Ink.quiet)
                    }
                }.padding(.vertical,4)
            }
            if draft.instructions != nil {
                Button(l.tr("全部恢复均衡","Reset to balanced","すべて標準に戻す")){draft.instructions=nil;save()}
            }
        }header:{
            HStack{
                Text(l.tr("赛前战术","Match plan","試合前の戦術"))
                Spacer()
                Text(summary(current)).font(.caption).textCase(nil)
            }
        }footer:{
            Text(l.tr("开赛时按这里的设置执行，比赛中仍可随时调整。","Your side starts the match with these instructions. You can still change them during the match.","キックオフからこの設定で戦います。試合中も変更できます。"))
        }
    }
    private func summary(_ i:TeamInstructions)->String{
        let text=InstructionText(l:l)
        let changed=TeamInstructions.keys.filter{i[$0] != 0}.map{text.option($0,i[$0])}
        return changed.isEmpty ? l.tr("均衡","Balanced","標準") : changed.joined(separator:" · ")
    }
    /// The formation as a labelled button on the board, where a manager looks for it.
    private var formationMenu:some View{
        Menu {
            ForEach(shapeGroups){group in
                Section(backLineName(group.backs,l:l)){
                    Picker(backLineName(group.backs,l:l),selection:Binding(get:{draft.shape},set:applyShape)){
                        ForEach(group.shapes,id:\.self){Text($0)}
                    }.pickerStyle(.inline).labelsHidden()
                }
            }
        } label: {
            HStack(spacing:5){
                Text(l.tr("阵型","Formation","フォーメーション")).font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.75))
                Text(draft.shape).font(.subheadline.weight(.heavy).monospacedDigit()).foregroundStyle(Ink.leaf)
                if draft.layout != nil {
                    Text(l.tr("自定义","Custom","カスタム")).font(.caption2.weight(.bold)).foregroundStyle(Ink.leaf)
                }
                Image(systemName:"chevron.down").font(.caption2.bold()).foregroundStyle(Ink.leaf)
            }
            .padding(.horizontal,10).frame(minHeight:34)
            .background(.white.opacity(0.12),in:Capsule())
            .contentShape(Capsule())
        }
        .accessibilityLabel(l.tr("阵型","Formation","フォーメーション")).accessibilityValue(draft.shape+(draft.layout==nil ? "":" "+l.tr("自定义","Custom","カスタム")))
        .accessibilityIdentifier("lineup.formation")
    }
    private func lineupForm(kickoff:Double?)->some View{
        List{
            Section {
                VStack(alignment:.leading,spacing:4) {
                    HStack(alignment:.center) {
                        VStack(alignment:.leading,spacing:1) {
                            Text(club.name(l.language)).font(.headline.weight(.heavy))
                            Text(l.tr("首发 \(draft.ids.compactMap{$0}.count)/11","\(draft.ids.compactMap{$0}.count)/11 starters","先発 \(draft.ids.compactMap{$0}.count)/11"))
                                .font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(.white.opacity(0.75))
                        }
                        Spacer(minLength:8)
                        formationMenu
                    }.foregroundStyle(.white).padding(.horizontal,12).padding(.top,8)
                    let slots=board
                    TacticsBoard(slots:slots,
                                 token:{boardToken($0,slots)},
                                 onMove:{i,point in moveSlot(i,to:point)},
                                 onSwap:{a,b in swapSlots(a,b)})
                    .frame(height:440)
                    .overlay(alignment:.topTrailing){
                        if draft.layout != nil {
                            Button{draft.layout=nil;save()}label:{
                                Label(l.tr("复位站位","Reset positions","配置をリセット"),systemImage:"arrow.uturn.backward")
                                    .font(.caption.weight(.semibold)).padding(.horizontal,9).padding(.vertical,6)
                                    .background(.black.opacity(0.45),in:Capsule()).foregroundStyle(.white)
                            }.buttonStyle(.borderless).padding(.trailing,16).padding(.top,14)
                                .accessibilityIdentifier("lineup.resetPositions")
                        }
                    }
                }.background(Ink.forest).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
            }
            Section {
                Picker(l.tr("分区","Section","区分"),selection:$page){
                    Text(l.tr("首发","Starting XI","先発")).tag(Page.xi)
                    Text(l.tr("替补","Bench","ベンチ")).tag(Page.bench)
                    Text(l.tr("战术","Tactics","戦術")).tag(Page.tactics)
                }.pickerStyle(.segmented).labelsHidden()
                    .accessibilityIdentifier("lineup.page")
                    .listRowSeparator(.hidden)
                if page == .xi {
                    TipCard(.lineupTap,text:l.tr("在球场上拖动球员可自由摆位，拖到另一名球员身上互换；在下面点任意位置换人。改动自动保存，开球时生效。","Drag players on the pitch to place them anywhere, or onto each other to swap. Tap a position below to change the player. Changes save automatically and apply at kickoff.","ピッチ上で選手をドラッグして自由に配置、重ねると入れ替え。下のポジションをタップして選手を変更。変更は自動保存され、キックオフ時に反映されます。"))
                        .listRowSeparator(.hidden)
                }
            }
            switch page {
            case .xi: startingSections(kickoff:kickoff)
            case .bench: benchSection
            case .tactics: preMatchInstructions
            }
        }.listStyle(.plain)
    }
    @ViewBuilder private func startingSections(kickoff:Double?)->some View{
            // Grouped by the line each slot stands in on the board, so a dragged slot moves section.
            let slots=board
            let roles=["GK","DF","MF","FW"].filter{role in slots.contains{$0.role==role}}
            ForEach(roles,id:\.self){role in
                let indices=slots.indices.filter{slots[$0].role==role}
                Section(boardLineName(role,l:l)){
                ForEach(indices.filter{draft.ids.indices.contains($0)},id:\.self){index in
                    let id=draft.ids[index];let current=people.first{$0.id==id}
                    // A full-height chooser, not a menu: the whole squad, grouped, with who
                    // can't play and why (TestFlight feedback: "AC Milan's squad is missing players").
                    Button{choosingSlot=index}label:{
                        HStack(spacing:12){
                            SquadNumber(number:current?.number,keeper:index==0)
                            VStack(alignment:.leading,spacing:2){
                                HStack(spacing:6){
                                    Text(current?.name(l.language) ?? "—").font(.body.weight(.semibold)).foregroundStyle(Ink.black)
                                    if slots.indices.contains(index) {
                                        Text(boardPositionName(slots[index],l:l)).font(.caption2.weight(.bold)).foregroundStyle(Ink.green)
                                            .padding(.horizontal,5).padding(.vertical,1).background(Ink.green.opacity(0.1),in:Capsule())
                                    }
                                }
                                if let current{Text(selectionDetail(current)).font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)}
                            }
                            Spacer()
                            HStack(spacing:3){
                                Text(l.tr("更换","Change","変更")).font(.caption.weight(.semibold))
                                Image(systemName:"chevron.up.chevron.down").font(.caption2)
                            }.foregroundStyle(Ink.green)
                        }.frame(minHeight:44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(l.tr("选择这个位置的球员","Choose the player for this position","このポジションの選手を選ぶ"))
                }
                }
            }
            if !seasonAbsent.isEmpty {
                Section(l.tr("缺阵（模拟赛季）","Unavailable (simulated season)","欠場（シミュレーションシーズン）")){
                    ForEach(seasonAbsent){p in
                        HStack(spacing:12){
                            SquadNumber(number:p.number,keeper:p.role=="GK")
                            VStack(alignment:.leading,spacing:2){
                                Text(p.name(l.language)).font(.body.weight(.semibold))
                                Text(seasonAbsenceText(p,l:l)).font(.caption).foregroundStyle(Ink.quiet)
                            }
                        }.accessibilityElement(children:.combine)
                    }
                }
            }
            NavigationLink(l.tr("球员资料、特点与伤停","Player profiles, traits & availability","選手の詳細・特徴・出場可否")){RosterView(club:club)}
            Section {
                if let kickoff {
                    let time=l.language.kickoffLabel(kickoff)
                    Text(l.tr("按 \(time) 开球时估计体能（0–100）。没有显示体能的球员是资料不足。","Estimated fitness at kickoff (\(time)), 0–100. Players without a figure have too little data.","\(time) のキックオフ時点の推定体力（0–100）。表示のない選手は資料不足です。"))
                }else{
                    Text(l.tr("开球前 24 小时内会显示每名球员的估计体能（0–100）。","Each player's estimated fitness (0–100) appears within 24 hours of kickoff.","キックオフ24時間前から各選手の推定体力（0–100）を表示します。"))
                }
            }.font(.footnote).foregroundStyle(.secondary)
    }
    /// Everyone in the squad for one slot: who can play it (on the pitch players swap),
    /// then who can't and why, so no player seems to be missing.
    private func playerChooser(_ index:Int)->some View{
        let slots=board
        let slot=slots.indices.contains(index) ? boardPositionName(slots[index],l:l):""
        let keeper=index==0
        let options=starters(for:index)
        let optionIDs=Set(options.map(\.id))
        let sorted={(ps:[Player]) in ps.sorted{($0.number ?? 100,$0.id)<($1.number ?? 100,$1.id)}}
        let wrongRole=sorted(people.filter{eligible($0) && !optionIDs.contains($0.id) && (keeper ? $0.role != "GK":$0.role=="GK")})
        let blocked=sorted(people.filter{!eligible($0) || (!optionIDs.contains($0.id) && (keeper ? $0.role=="GK":$0.role != "GK"))})
        let groups=["GK","DF","MF","FW","UNK"].map{role in (role,options.filter{($0.role.isEmpty ? "UNK":$0.role)==role})}.filter{!$0.1.isEmpty}
        return List{
            Section{
                Text(l.tr("全队 \(people.count) 人，其中 \(people.filter(eligible).count) 人可出场。","\(people.count) in the squad, \(people.filter(eligible).count) available.","登録\(people.count)人のうち出場可能\(people.filter(eligible).count)人。"))
                    .font(.footnote).foregroundStyle(Ink.quiet)
            }
            ForEach(groups,id:\.0){role,ps in
                Section(positionName(role,l:l)){
                    ForEach(ps){p in
                        Button{
                            if let other=draft.ids.firstIndex(of:p.id){draft.ids.swapAt(index,other)}else{draft.ids[index]=p.id}
                            save();choosingSlot=nil
                        }label:{
                            HStack(spacing:12){
                                SquadNumber(number:p.number,keeper:p.role=="GK")
                                VStack(alignment:.leading,spacing:2){
                                    Text(p.name(l.language)).font(.body.weight(.semibold)).foregroundStyle(Ink.black)
                                        .fixedSize(horizontal:false,vertical:true)
                                    Text(selectionDetail(p)).font(.caption).foregroundStyle(Ink.quiet)
                                }
                                Spacer(minLength:6)
                                if draft.ids[index]==p.id {Image(systemName:"checkmark.circle.fill").foregroundStyle(Ink.green)}
                                else if let at=draft.ids.firstIndex(of:p.id),slots.indices.contains(at) {
                                    Text(l.tr("首发·","XI · ","先発・")+boardPositionName(slots[at],l:l)+l.tr(" 互换"," swap"," 入替"))
                                        .font(.caption2.weight(.semibold)).foregroundStyle(Ink.green)
                                }
                            }.frame(minHeight:48).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    }
                }
            }
            if !wrongRole.isEmpty {
                Section(keeper ? l.tr("门将位置只能放门将","Only a goalkeeper can play in goal","GKの位置にはGKのみ")
                               : l.tr("门将只能打门将位置","Goalkeepers only play in goal","GKはGKの位置のみ")){
                    ForEach(wrongRole){p in unavailableRow(p,reason:nil)}
                }
            }
            if !blocked.isEmpty {
                Section(l.tr("不能出场","Unavailable","出場不可")){
                    ForEach(blocked){p in unavailableRow(p,reason:blockReason(p,keeper:keeper))}
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(l.tr("选择 \(slot)","Choose \(slot)","\(slot)を選ぶ")).navigationBarTitleDisplayMode(.inline)
        .toolbar{ToolbarItem(placement:.topBarLeading){Button(l.tr("关闭","Close","閉じる")){choosingSlot=nil}}}
    }
    private func blockReason(_ p:Player,keeper:Bool)->String{
        if p.seasonAbsence != nil {return seasonAbsenceText(p,l:l)}
        switch p.availability {
        case "out":return l.tr("伤缺","Injured","負傷離脱")
        case "suspended":return l.tr("停赛","Suspended","出場停止")
        default:break
        }
        if !(p.number.map{(1...99).contains($0)} ?? false) {return l.tr("未登记号码","No registered number","背番号未登録")}
        if !keeper && p.role=="GK" {return l.tr("门将只能打门将位置","Goalkeepers only play in goal","GKはGKの位置のみ")}
        return l.tr("号码和场上球员重复","Shirt number clashes with a starter","先発と背番号が重複")
    }
    private func unavailableRow(_ p:Player,reason:String?)->some View{
        HStack(spacing:12){
            SquadNumber(number:p.number,keeper:p.role=="GK")
            VStack(alignment:.leading,spacing:2){
                Text(p.name(l.language)).font(.body.weight(.semibold)).fixedSize(horizontal:false,vertical:true)
                Text([positionName(p.role,l:l),reason].compactMap{$0}.joined(separator:" · ")).font(.caption)
            }
        }.foregroundStyle(.secondary).frame(minHeight:44).accessibilityElement(children:.combine)
    }
    private var benchSection:some View{
            Section{
                Toggle(l.tr("自动选择替补","Automatic bench","控えを自動選択"),isOn:Binding(get:{draft.bench==nil},set:{on in draft.bench=on ? nil:initialManualBench();save()}))
                if let ids=draft.bench{
                    Text("\(ids.count) / 15").font(.caption.monospacedDigit())
                    let usedNumbers=Set(reserves.filter{ids.contains($0.id)}.compactMap(\.number))
                    ForEach(reserves){p in
                        Button{draft.bench=ids.contains(p.id) ? ids.filter{$0 != p.id}:ids+[p.id];save()}label:{
                            HStack{benchLabel(p);Spacer();Image(systemName:ids.contains(p.id) ? "checkmark.circle.fill":"circle")}
                        }.disabled(!ids.contains(p.id) && (ids.count>=15 || p.number.map{usedNumbers.contains($0)}==true))
                    }
                }else{
                    DisclosureGroup(l.tr("替补候选","Bench candidates","控え候補")){
                        ForEach(reserves){p in benchLabel(p)}
                    }
                }
            }header:{
                Text(l.tr("替补席","Substitutes","ベンチ"))
            }footer:{
                Text(l.tr("自动模式由系统选出替补；关闭后可以自己勾选，最多 15 人。","Automatic lets the app pick the bench. Turn it off to choose up to 15 yourself.","自動ではアプリが控えを選びます。オフにすると最大15人を自分で選べます。"))
            }
    }
}
/// Why a player misses a fixture of the simulated season.
@MainActor func seasonAbsenceText(_ p:Player,l:LeagueStore)->String{
    if p.seasonAbsence=="suspended" {
        let n=p.bannedMatches ?? 1
        return l.tr("停赛 · 还需停 \(n) 场","Suspended · \(n) more match\(n==1 ? "":"es")","出場停止・残り\(n)試合")
    }
    if let until=p.absentUntil {
        let date=Date(timeIntervalSince1970:until).formatted(.dateTime.month().day().locale(l.language.locale))
        return l.tr("伤停 · 预计 \(date) 复出","Injured · back around \(date)","負傷・\(date)頃に復帰見込み")
    }
    if p.seasonAbsence=="injured" {return l.tr("伤停","Injured","負傷")}
    return l.tr("缺阵","Unavailable","欠場")
}
func formationLines(_ shape:String)->[Range<Int>]{
    var slot=0
    return ([1]+shape.split(separator:"-").compactMap{Int($0)}).map{count in
        let start=slot
        slot+=count
        return start..<slot
    }
}
@MainActor func positionName(_ role:String,l:LeagueStore)->String{
    switch role{
    case "GK":return l.tr("门将","Goalkeeper","ゴールキーパー")
    case "DF":return l.tr("后卫","Defender","ディフェンダー")
    case "MF":return l.tr("中场","Midfielder","ミッドフィールダー")
    case "FW":return l.tr("前锋","Forward","フォワード")
    case "UNK","":return l.tr("位置未知","Position unknown","ポジション不明")
    default:return role
    }
}
@MainActor func boardLineName(_ role:String,l:LeagueStore)->String{
    switch role{
    case "GK":return positionName("GK",l:l)
    case "DF":return l.tr("后卫线","Defence","最終ライン")
    case "FW":return l.tr("锋线","Attack","前線")
    default:return l.tr("中场线","Midfield","中盤")
    }
}
/// Black or white shirt numbers, whichever reads on the kit colour.
func shirtNumberInk(_ kit:String)->Color {
    guard let rgb=Int(kit.trimmingCharacters(in:CharacterSet(charactersIn:"#")),radix:16) else{return .white}
    func linear(_ byte:Int)->Double {
        let channel=Double(byte)/255
        return channel<=0.04045 ? channel/12.92:pow((channel+0.055)/1.055,2.4)
    }
    let luminance=0.2126*linear((rgb>>16)&255)+0.7152*linear((rgb>>8)&255)+0.0722*linear(rgb&255)
    return luminance>0.179 ? .black:.white
}
