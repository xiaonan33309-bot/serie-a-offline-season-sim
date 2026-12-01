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
struct RootView: View {
    @EnvironmentObject var l:LeagueStore
    @State private var tab=0
    @Environment(\.scenePhase) var phase
    @State private var selectedGame: String?
    @State private var offeredLaunchUpdate=false
    @State private var showingSources=false
    private var canOfferLaunchUpdate:Bool {
        phase == .active && l.book != nil && !l.clubID.isEmpty && l.notice.isEmpty && l.live == nil
    }
    var body: some View {
        Group {
            if l.book == nil {
                VStack(spacing:18){Text("Serie A: Offline Season Sim").font(.title.weight(.black));if l.notice.isEmpty{ProgressView()}else{Text(l.tr("本机存档未能读取","Local storage unavailable","保存データを読み込めません"));Button(l.tr("重试","Retry","再試行")){l.boot()}}}
            } else if l.clubID.isEmpty {NavigationStack{ClubPicker()}}
            else {
                TabView(selection:$tab) {
                    NavigationStack{Matchday()}.tabItem{Label(l.tr("比赛日","Matchday","マッチデー"),systemImage:"sportscourt")}.tag(0)
                    NavigationStack{ScheduleView()}.tabItem{Label(l.tr("赛程","Fixtures","日程"),systemImage:"calendar")}.tag(1)
                    NavigationStack{TablesView()}.tabItem{Label(l.tr("榜单","Tables","順位表"),systemImage:"list.number")}.tag(2)
                    NavigationStack{PlayerDirectory()}.tabItem{Label(l.tr("球员","Players","選手"),systemImage:"person.3")}.tag(3)
                    NavigationStack{SettingsView()}.tabItem{Label(l.tr("设置","Settings","設定"),systemImage:"gearshape")}.tag(4)
                }
            }
        }
        .preferredColorScheme(.light)
        .onChange(of:canOfferLaunchUpdate,initial:true){_,ready in
            guard ready,!offeredLaunchUpdate else{return}
            offeredLaunchUpdate=true
            let returning=l.returnableMatches.contains{draft in l.fixture(draft.id).map{[$0.home,$0.away].contains(l.clubID)}==true}
            if !returning {showingSources=true}
        }
        .modifier(DataChoiceSheet(isPresented:$showingSources,action:.refresh))
        .onChange(of:l.live?.fixture){_,id in selectedGame=id}
        .sheet(isPresented:Binding(get:{selectedGame != nil},set:{if !$0{selectedGame=nil;l.leaveGame()}})){
            NavigationStack{MatchRoom()}.environmentObject(l)
        }
        .alert(l.tr("比赛日提示","Matchday notice","お知らせ"),isPresented:Binding(get:{!l.notice.isEmpty},set:{if !$0{l.notice=""}})){Button("OK"){l.notice=""}}message:{Text(l.message(l.notice))}
        .task(id:phase) {
            guard phase == .active else{return}
            var n=0
            while !Task.isCancelled {
                if l.live != nil || n%15==0 {l.catchUp()}
                n+=1;do{try await Task.sleep(for:.seconds(1))}catch{break}
            }
        }
    }
}
extension LeagueStore {
    func message(_ key:String)->String{
        switch key {
        case "abandoned":return tr("一方场上不足七人，裁判已中止比赛。本场模拟作废，双方不计积分。","One side has fewer than seven players. The referee has abandoned the match. No simulated result or points are recorded.","一方の出場選手が7人未満となり、主審が試合を打ち切りました。この試合は無効で、勝点も付きません。")
        case "connection":return tr("无法连接赛程来源，请联网后重试。","The fixture source could not be reached. Reconnect and try again.","日程の提供元に接続できませんでした。通信環境を確認して再試行してください。")
        case "access":return tr("Sportmonks 授权不可用，仍可使用公开赛程和名单。","Sportmonks access is unavailable. Public fixtures and squads are still supported.","Sportmonksを利用できません。公開日程と選手名簿は引き続き利用できます。")
        case "early":return tr("真实开球前 24 小时开放","Opens 24 hours before kickoff","実際のキックオフ24時間前から開始できます")
        case "offline":return tr("请联网后再进入比赛。","Reconnect before entering the match.","オンラインにしてから試合に入ってください。")
        case "interrupted":return tr("连接已中断。真实开球前可从比赛日续赛，超过开球时间的未完赛事作废。","Connection lost. Resume from Matchday before real kickoff. Unfinished interrupted matches expire at kickoff.","接続が切れました。実際のキックオフ前にマッチデーから再開できます。再開せずに締切を過ぎた試合は無効です。")
        case "clock":return tr("正在核验比赛时间，请稍后再试。","Verifying the match clock. Try again shortly.","時刻を確認しています。少し待ってから再試行してください。")
        case "closed":return tr("新开模拟的窗口已关闭","The start window has closed","開始可能な時間を過ぎました")
        case "used":return tr("这场比赛已在本机模拟","This fixture already has a simulation","この試合は開始済みです")
        case "unconfirmed":return tr("开球时间待定","Kickoff to be confirmed","キックオフ時刻未定")
        case "lineup":return tr("名单有变化，请重新确认首发。","The squad changed. Review your XI.","選手情報が更新されました。先発を再確認してください。")
        case "roster":return tr("未能核验本赛季两队的登记名单，请稍后重试。","The registered squads for this season could not be verified. Try again shortly.","今季の両クラブの登録名簿を確認できませんでした。しばらくしてから再試行してください。")
        case "coverage":return tr("当前名单不足以组成有效首发，请检查球衣号码与门将人选。","The current squad cannot field a valid XI. Check shirt numbers and goalkeeper availability.","現在の名簿では先発を組めません。背番号と起用可能なゴールキーパーを確認してください。")
        case "windows","subs","subChoice":return tr("请检查换人名额、窗口和上场球员。","Check the remaining substitutions, windows and players.","交代人数・回数と選手を確認してください。")
        case "rate":return tr("数据源暂时限流，已保留上次更新。","The provider is rate-limiting requests. Your last update is saved.","データ提供元がアクセスを制限中です。前回のデータを表示します。")
        case "database-write","database-open","database-read","database-query","database-bind":return tr("无法读写本机数据库。","Local database access failed.","端末のデータベースにアクセスできません。")
        default:return tr("暂时无法完成操作，请稍后重试。","This action could not be completed. Try again shortly.","処理を完了できません。しばらくしてから再試行してください。")
        }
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

struct DataChoiceSheet:ViewModifier {
    @EnvironmentObject var league:LeagueStore
    @Binding var isPresented:Bool
    let action:FootballDataAction
    @State private var choice:DataUpdateChannel?

    func body(content:Content)->some View {
        content.sheet(isPresented:$isPresented,onDismiss:{
            guard let channel=choice else{return}
            choice=nil
            Task{await action.apply(channel,to:league)}
        }){
            NavigationStack{
                List{
                    Section{
                        sourceRow(.cached)
                        DataUpdateLabel().font(.footnote).foregroundStyle(.secondary)
                        if case .resume = action {
                            Text(league.tr("从中断时的比分和阵容继续。","Resume with the score and lineups from your checkpoint.","中断時のスコアと選手配置から再開します。"))
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Section(league.tr("更新资料","Update data","データを更新")){
                        ForEach([DataUpdateChannel.openData,.openfootball,.calendar,.roster,.wikidata,.sportmonks],id:\.rawValue){channel in
                            sourceRow(channel)
                        }
                    }
                }
                .navigationTitle(action.title(league.language))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar{ToolbarItem(placement:.cancellationAction){
                    Button(league.tr("取消","Cancel","キャンセル")){isPresented=false}
                }}
            }
            .environmentObject(league)
            .environment(\.locale,league.language.locale)
        }
    }
    private func sourceRow(_ channel:DataUpdateChannel)->some View {
        let needsToken=channel == .sportmonks && !league.hasProvider
        return Button{
            choice=channel
            isPresented=false
        }label:{
            VStack(alignment:.leading,spacing:4){
                Text(channel.title(league.language)).font(.body.weight(.medium))
                Text(needsToken
                     ? league.tr("可在设置中添加个人令牌，或选择上方任一公开来源。","Add a personal token in Settings, or choose a public source above.","設定で個人トークンを追加するか、上の公開データを選んでください。")
                     : channel.detail(league.language))
                    .font(.footnote).foregroundStyle(.secondary)
            }.frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
        }.disabled(needsToken)
         .accessibilityIdentifier("dataSource."+channel.rawValue)
    }
}
struct DataChoiceButton<Label:View>:View {
    let action:FootballDataAction
    let label:()->Label
    @State private var showing=false
    init(action:FootballDataAction,@ViewBuilder label:@escaping ()->Label) {
        self.action=action
        self.label=label
    }
    var body:some View {
        Button{showing=true}label:{label()}.modifier(DataChoiceSheet(isPresented:$showing,action:action))
    }
}
struct Crest: View {
    let club:Club
    var size:CGFloat=42
    var body:some View{
        ZStack {
            RoundedRectangle(cornerRadius:size*0.25).fill(Color(hex:club.homeKit))
            RoundedRectangle(cornerRadius:size*0.25).fill(.black.opacity(0.16))
            Text(club.id).font(.system(size:size*0.29,weight:.heavy,design:.rounded)).foregroundStyle(.white)
        }.frame(width:size,height:size).accessibilityHidden(true)
    }
}
struct ClubPicker:View{
    @EnvironmentObject var l:LeagueStore
    @Environment(\.dismiss) var dismiss
    @State var filter=""
    var body:some View{
        List{
            if l.clubID.isEmpty{
                VStack(alignment:.leading,spacing:10){
                    Text("Serie A: Offline Season Sim").font(.system(.title,design:.rounded,weight:.black)).foregroundStyle(Ink.green)
                    Text(l.tr("选择你的意甲球队","Choose your Serie A club","指揮するクラブを選択")).font(.title2.bold())
                    Text("SERIE A    /    2026–27").font(.caption.monospaced().weight(.semibold)).foregroundStyle(Ink.quiet)
                }.padding(.vertical,12).listRowBackground(Ink.paper)
            }
            ForEach((l.book?.clubs ?? []).filter{$0.matchesName(filter)||$0.id.localizedCaseInsensitiveContains(filter)}){c in
                Button{l.choose(c.id);dismiss()}label:{HStack(spacing:14){Crest(club:c,size:38);Text(c.name(l.language)).foregroundStyle(Ink.black);Spacer();if l.clubID==c.id{Image(systemName:"checkmark")}}}.padding(.vertical,2)
            }
        }.searchable(text:$filter,prompt:l.tr("搜索球队","Search clubs","クラブを検索")).navigationTitle(l.clubID.isEmpty ? "" : l.tr("执教球队","Your club","担当クラブ")).scrollContentBackground(.hidden).background(Ink.paper)
    }
}
struct Matchday:View {
    @EnvironmentObject var l:LeagueStore
    private var masthead: some View {
        let title = Text(verbatim: "Serie A: Offline Season Sim").font(.headline.weight(.heavy))
        let season = Text(verbatim: "2026/27").font(.caption.monospaced().bold())
        return ViewThatFits(in: .horizontal) {
            HStack { title.fixedSize(); Spacer(minLength: 12); season.fixedSize() }
            VStack(alignment: .leading, spacing: 4) { title; season }
        }.foregroundStyle(Ink.green)
    }
    var body:some View{
        ScrollView{VStack(alignment:.leading,spacing:19){
            masthead
            if let team=l.club(l.clubID){
                HStack{Crest(club:team,size:49);VStack(alignment:.leading){Text(l.tr("执教俱乐部","Your club","担当クラブ")).font(.caption).foregroundStyle(Ink.quiet);Text(team.name(l.language)).font(.title2.bold())};Spacer();NavigationLink{RosterView(club:team)}label:{Image(systemName:"person.3.fill").frame(width:44,height:44)}}
            }
            if !l.matches.isEmpty {
                TimelineView(.periodic(from:.now,by:1)){_ in
                    ForEach(l.returnableMatches.filter { game in l.fixture(game.id).map{[$0.home,$0.away].contains(l.clubID)}==true }) {game in
                        if game.pausedAt != nil {
                            DataChoiceButton(action:.resume(game.id)){Label(l.tr("从中断处续赛","Resume from checkpoint","中断した場面から再開"),systemImage:"play.circle.fill").frame(maxWidth:.infinity)}
                                .buttonStyle(.borderedProminent).disabled(l.opening)
                        } else {
                            Button{Task{await l.openGame(game.id,channel:.cached)}}label:{Label(l.tr("返回进行中的比赛","Return to match","試合に戻る"),systemImage:"play.circle.fill").frame(maxWidth:.infinity)}
                                .buttonStyle(.borderedProminent).disabled(l.opening)
                        }
                    }
                }
            }
            if let f=l.nextFixture {
                VStack(alignment:.leading,spacing:18){
                    HStack{Text(l.tr("下一场","NEXT MATCH","次の試合")).font(.caption.weight(.heavy)).tracking(1.6);Spacer();Text("MD \(String(format:"%02d",f.round))").font(.caption.monospaced())}.foregroundStyle(Ink.leaf)
                    FixtureMatchup(f: f, featured: true)
                    Text(f.kickoff.map(l.language.kickoffLabel) ?? l.tr("第 \(f.round) 轮 · 开球时间待定","Matchday \(f.round) · Kickoff TBC","第\(f.round)節 · 開始時刻未定")).font(.subheadline)
                    Divider().overlay(.white.opacity(0.4))
                    NavigationLink{FixtureView(id:f.id)}label:{HStack{Text(l.tr("进入赛前准备","Match preparation","試合の準備"));Spacer();Image(systemName:"arrow.up.right")}.font(.headline).foregroundStyle(Ink.leaf)}
                }.padding(22).foregroundStyle(.white).background(Ink.forest,in:RoundedRectangle(cornerRadius:22))
            }
            if let team=l.club(l.clubID){NavigationLink{LineupView(club:team)}label:{HStack{Image(systemName:"rectangle.3.group");Text(l.tr("阵型与首发","Formation & XI","フォーメーション・先発"));Spacer();Image(systemName:"chevron.right")}.padding().background(.white,in:RoundedRectangle(cornerRadius:15))}}
            MatchdayNewsView()
            let past=(l.book?.fixtures ?? []).filter{[$0.home,$0.away].contains(l.clubID)&&$0.status=="final"}.sorted{$0.round>$1.round}
            if !past.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(l.tr("近期赛果","Recent results","最近の試合結果")).font(.headline)
                    VStack(spacing: 0) {
                        ForEach(Array(past.prefix(3))) { f in
                            if f.id != past.first?.id { Divider() }
                            NavigationLink { FixtureView(id: f.id) } label: {
                                FixtureRow(f: f)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 6)
                                    .contentShape(Rectangle())
                            }.buttonStyle(.plain)
                        }
                    }.background(.white, in: RoundedRectangle(cornerRadius: 15))
                }
            }
        }.padding(20)}.background(Ink.paper).navigationTitle(l.tr("比赛日","Matchday","マッチデー")).navigationBarTitleDisplayMode(.inline)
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
    private var nameFont: Font { featured ? .system(.title2, design: .rounded, weight: .heavy) : .subheadline.bold() }
    private var secondaryColor: Color { featured ? Ink.leaf : Ink.quiet }

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: 10) {
                        team(home, role: homeLabel, alignment: .leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(verbatim: score.map { "\($0[0]) – \($0[1])" } ?? "VS")
                            .font(score == nil ? .caption.bold() : .headline.monospacedDigit())
                            .foregroundStyle(featured ? Ink.leaf : Ink.green).fixedSize()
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
            team(name, role: role, alignment: .leading, alwaysShowRole: true)
            Spacer(minLength: 6)
            if let goals {
                Text(verbatim: String(goals)).font(.headline.monospacedDigit())
            }
        }
    }
}
struct ScheduleView:View{
    @EnvironmentObject var l:LeagueStore
    @State private var round=1
    @State private var teamOnly=false
    var body:some View{
        List{
            Section{
                Picker(l.tr("轮次","Matchday","節"),selection:$round){ForEach(1...38,id:\.self){Text(l.tr("第 \($0) 轮","Matchday \($0)","第\($0)節")).tag($0)}}
                Toggle(l.tr("只看我的球队","My club only","担当クラブのみ"),isOn:$teamOnly)
            }
            ForEach((l.book?.fixtures ?? []).filter{$0.round==round && (!teamOnly||[$0.home,$0.away].contains(l.clubID))}){f in
                NavigationLink{FixtureView(id:f.id)}label:{VStack(alignment:.leading){FixtureRow(f:f);if f.status != "final",let game=l.saved.first(where:{$0.id==f.id}){Text(l.tr("模拟","Sim","シミュレーション")+"  \(game.score[0]) – \(game.score[1])").font(.caption).foregroundStyle(Ink.green)}}}
            }
        }.navigationTitle(l.tr("意甲赛程","Fixtures","日程")).onAppear{round=l.nextFixture?.round ?? round}
    }
}
struct FixtureView:View{
    @EnvironmentObject var l:LeagueStore
    let id:String
    var body:some View{
        List{
            if let f=l.fixture(id){
                Section(l.tr("真实比赛","Real fixture","実際の試合")){
                    FixtureRow(f:f)
                    if let time=f.kickoff{Text(Date(timeIntervalSince1970:time),format:.dateTime.year().month().day().hour().minute())}
                    else{Text(l.tr("轮次参考日","Round reference date","節の基準日")+"  "+f.day).font(.footnote);Text(l.message("unconfirmed")).font(.footnote)}
                }
                if f.status=="final"{
                    NavigationLink(l.tr("真实球员统计","Real player statistics","実際の選手成績")){ReportView(sim:false,id:id)}
                }else{
                    Section(l.tr("模拟比赛","Simulation","シミュレーション")){
                        if l.saved.contains(where:{$0.id==id}){NavigationLink(l.tr("赛后统计","Match report","試合記録")){ReportView(sim:true,id:id)}}
                        else {
                            if !l.matches.contains(where:{$0.id==id}),[f.home,f.away].contains(l.clubID),let c=l.club(l.clubID){NavigationLink(l.tr("排阵与选人","Select your XI","先発を選ぶ")){LineupView(club:c,fixtureID:f.id)}}
                            TimelineView(.periodic(from:.now,by:1)){_ in
                                if let game=l.returnableMatches.first(where:{$0.id==id}){
                                    if game.pausedAt != nil {
                                        DataChoiceButton(action:.resume(id)){Text(l.tr("从中断处续赛","Resume match","中断から再開"))}.disabled(l.opening)
                                    } else {
                                        Button(l.tr("进入比赛","Enter match","試合へ")){Task{await l.openGame(id,channel:.cached)}}.disabled(l.opening)
                                    }
                                }else if [f.home,f.away].contains(l.clubID){
                                    let gate=l.gate(f)
                                    if gate=="open" {
                                        DataChoiceButton(action:.start(id)){HStack{Text(l.tr("开始模拟","Start simulation","シミュレーション開始"));Spacer();if l.opening{ProgressView()}}}.disabled(l.opening)
                                    }
                                    else{Text(l.message(gate)).foregroundStyle(.secondary);if gate=="early",let k=f.kickoff{Text(Date(timeIntervalSince1970:k-86400),format:.dateTime.month().day().hour().minute()).font(.caption)}}
                                }
                            }
                        }
                    }
                    if f.status=="scheduled",[f.home,f.away].contains(l.clubID),
                       !l.saved.contains(where:{$0.id==id}),!l.matches.contains(where:{$0.id==id}) {
                        Section(l.tr("赛前资料","Pre-match data","試合前データ")) {
                            Text(l.tr("可使用本机资料或选择更新来源。公开赛程和名单未核验伤病及停赛。","Use this iPhone’s data or choose a source to refresh. Public fixtures and squads do not verify injuries or suspensions.","端末にあるデータで開始するか、更新する提供元を選べます。公開日程と名簿ではけが・出場停止は未確認です。"))
                            DataUpdateLabel().font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }.navigationTitle(l.tr("比赛详情","Fixture","試合詳細"))
    }
}
struct PlayerDirectory: View {
    @EnvironmentObject var l: LeagueStore
    @State private var selectedClub: String?

    var body: some View {
        if let club = l.club(selectedClub ?? l.clubID) {
            RosterView(club: club)
                .id(club.id)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Picker(l.tr("球队","Club","クラブ"), selection: Binding(
                                get: { club.id }, set: { selectedClub = $0 }
                            )) {
                                ForEach((l.book?.clubs ?? []).sorted { $0.name(l.language) < $1.name(l.language) }) { item in
                                    Text(item.name(l.language)).tag(item.id)
                                }
                            }
                        } label: {
                            Label(l.tr("切换球队","Switch club","クラブ変更"), systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                }
        }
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
    var body:some View{
        List((l.book?.players ?? []).filter{p in p.club==club.id && (p.matchesName(search) || p.original?.localizedCaseInsensitiveContains(search)==true)}.sorted{($0.number ?? 999)<($1.number ?? 999)}){p in
            NavigationLink{PlayerView(p:p)}label:{
                HStack{
                    Text(p.number.map(String.init) ?? "—").font(.headline.monospacedDigit()).frame(width:32)
                    VStack(alignment:.leading){
                        Text(p.name(l.language))
                        Text([positionName(p.role,l:l),l.health(p.availability),p.reason].compactMap{$0}.joined(separator:" · ")).font(.caption).foregroundStyle(.secondary)
                        if let trait=selectionTrait(p,l.language){Text(trait).font(.caption).foregroundStyle(.secondary)}
                    }
                }
            }
        }.navigationTitle(club.name(l.language)).searchable(text:$search,prompt:l.tr("搜索球员","Find a player","選手を検索"))
    }
}
struct LineupView:View{
    @EnvironmentObject var l:LeagueStore
    let club:Club
    var fixtureID:String?=nil
    @State private var draft=Draft()
    @State private var readiness:[String:LineupReadiness]=[:]
    private struct ReadinessSnapshot:Equatable {
        let players:[LineupFitnessInput]
        let kickoff:Double?
        let clockBucket:Int
    }
    var people:[Player]{(l.book?.players ?? []).filter{$0.club==club.id}}
    private func eligible(_ p:Player)->Bool{
        p.number.map{(1...99).contains($0)}==true && !["out","suspended"].contains(p.availability)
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
    private func condition(_ p:Player)->String{
        readiness[p.id]?.label(l.language) ?? l.tr("体能 —","Fitness —","体力 —")
    }
    private func selectionDetail(_ p:Player)->String{
        [positionName(p.role,l:l),condition(p),selectionTrait(p,l.language)].compactMap{$0}.joined(separator:" · ")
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
        }.navigationTitle(l.tr("首发阵容","Starting XI","先発選択")).onAppear{draft=l.draft(club.id);draft.ids=l.lineup(club.id,draft)}
    }
    private func lineupForm(kickoff:Double?)->some View{
        List{
            Section{Picker(l.tr("阵型","Formation","フォーメーション"),selection:Binding(get:{draft.shape},set:{shape in
                let roles=Dictionary(people.map{($0.id,$0.role)},uniquingKeysWith:{a,_ in a})
                draft.ids=l.reshape(draft.shape,shape,ids:draft.ids,roles:roles)
                draft.shape=shape
                save()
            })){ForEach(shapes,id:\.self){Text($0)}}} footer:{
                if let kickoff {
                    let time=l.language.kickoffLabel(kickoff)
                    Text(l.tr("按 \(time) 开球时估计体能（0–100）。— 表示资料不足。","Estimated fitness at kickoff (\(time)), 0–100. A dash means insufficient data.","\(time) のキックオフ時点の推定体力（0–100）。資料不足は「—」で表示します。"))
                }else{
                    Text(l.tr("显示当前估计体能（0–100）。— 表示资料不足。","Current estimated fitness, 0–100. A dash means insufficient data.","現在の推定体力（0–100）。資料不足は「—」で表示します。"))
                }
            }
            FormationBoard(shape:draft.shape,numbers:draft.ids.map{id in people.first{$0.id==id}?.number},color:club.homeKit).listRowInsets(EdgeInsets())
            let lines=formationLines(draft.shape)
            ForEach(lines.indices,id:\.self){line in
                Section(formationLineName(line,count:lines.count,l:l)){
                ForEach(lines[line].filter{draft.ids.indices.contains($0)},id:\.self){index in
                    let id=draft.ids[index];let current=people.first{$0.id==id}
                    Menu{
                        ForEach(starters(for:index)){p in
                            Button{
                                if let other=draft.ids.firstIndex(of:p.id){draft.ids.swapAt(index,other)}else{draft.ids[index]=p.id}
                                save()
                            }label:{
                                Text("#\(p.number ?? 0) \(p.name(l.language))")
                                Text(selectionDetail(p))
                            }
                        }
                    }label:{
                        HStack{
                            Text(current?.number.map{"#\($0)"} ?? "—").font(.caption.monospacedDigit()).frame(width:32)
                            VStack(alignment:.leading,spacing:2){
                                Text(current?.name(l.language) ?? "—")
                                if let current{Text(selectionDetail(current)).font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)}
                            }
                            Spacer()
                            Image(systemName:"chevron.up.chevron.down").font(.caption2)
                        }
                    }
                }
                }
            }
            Section(l.tr("替补席","Substitutes","ベンチ")){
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
            }
            NavigationLink(l.tr("球员资料、特点与伤停","Player profiles, traits & availability","選手の詳細・特徴・出場可否")){RosterView(club:club)}
        }
    }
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
@MainActor func formationLineName(_ line:Int,count:Int,l:LeagueStore)->String{
    if line==0{return positionName("GK",l:l)}
    if line==1{return l.tr("后卫线","Defence","最終ライン")}
    if line==count-1{return l.tr("锋线","Attack","前線")}
    if count==5{return line==2 ? l.tr("后腰线","Holding midfield","ボランチ"):l.tr("前腰线","Attacking midfield","攻撃的MF")}
    return positionName("MF",l:l)
}
struct FormationBoard:View{
    @EnvironmentObject var l:LeagueStore
    let shape:String
    let numbers:[Int?]
    let color:String
    var body:some View{
        Canvas{ctx,size in
            let inset:CGFloat=10,field=CGRect(origin:.zero,size:size).insetBy(dx:inset,dy:inset)
            let mx=field.midX,my=field.midY
            ctx.stroke(Path(field),with:.color(.white.opacity(0.45)),lineWidth:1)
            var half=Path();half.move(to:CGPoint(x:mx,y:field.minY));half.addLine(to:CGPoint(x:mx,y:field.maxY));ctx.stroke(half,with:.color(.white.opacity(0.45)))
            ctx.stroke(Path(ellipseIn:CGRect(x:mx-18,y:my-18,width:36,height:36)),with:.color(.white.opacity(0.45)))
            let boxWidth=field.width*0.15,boxHeight=field.height*0.58
            for x in [field.minX,field.maxX-boxWidth]{
                ctx.stroke(Path(CGRect(x:x,y:my-boxHeight/2,width:boxWidth,height:boxHeight)),with:.color(.white.opacity(0.4)))
            }
            let rows=[1]+shape.split(separator:"-").compactMap{Int($0)};var index=0
            for (r,count) in rows.enumerated(){for j in 0..<count{
                let x=field.minX+field.width*(0.08+0.83*CGFloat(r)/CGFloat(max(1,rows.count-1)))
                let y=field.minY+field.height*CGFloat(j+1)/CGFloat(count+1)
                let circle=Path(ellipseIn:CGRect(x:x-12,y:y-12,width:24,height:24))
                let number=numbers.indices.contains(index) ? numbers[index]:nil
                if number != nil {
                    ctx.fill(circle,with:.color(.white))
                    ctx.stroke(circle,with:.color(r==0 ? Color(hex:"DFAC43"):Color(hex:color)),lineWidth:3)
                }else{
                    ctx.stroke(circle,with:.color(.white.opacity(0.8)),style:StrokeStyle(lineWidth:1,dash:[3,2]))
                }
                let text=Text(number.map(String.init) ?? "–").font(.system(size:13,weight:.heavy)).foregroundColor(number==nil ? .white:Ink.black)
                ctx.draw(text,at:CGPoint(x:x,y:y));index+=1
            }}
        }.frame(height:190).background(Ink.forest)
            .accessibilityElement(children:.ignore)
            .accessibilityLabel(Text(l.tr("阵型图","Formation board","布陣図")))
            .accessibilityValue(Text(shape))
    }
}

