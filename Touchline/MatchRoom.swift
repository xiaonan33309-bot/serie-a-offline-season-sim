import SwiftUI

struct MatchRoom:View{
    @EnvironmentObject var l:LeagueStore
    @EnvironmentObject var matchDisplay:MatchDisplay
    @State private var panel: MatchPanel?
    @State private var confirmExit=false
    var body:some View{
        ScrollView{if let g=matchDisplay.game{VStack(alignment:.leading,spacing:10){
            MatchScoreboard(home:l.club(g.teams[0].club)?.name(l.language) ?? g.teams[0].club,
                            away:l.club(g.teams[1].club)?.name(l.language) ?? g.teams[1].club,
                            score:g.score,clock:clock(g),
                            state:g.phase=="final" ? l.tr("全场结束","Full time","試合終了"):g.phase=="break" ? l.tr("中场休息","Half-time","ハーフタイム"):l.tr("比赛进行中","Live match","試合中"))
            MatchPresentation(game:g)
            if g.phase=="playing" || g.phase=="break" {
                MatchSpeedControl(speed:Int(g.speed ?? 1))
            }
            if g.phase=="playing",let added=g.added {
                Label(l.tr("本半场至少补时 \(added/60) 分钟","At least \(added/60) minutes added this half","このハーフの追加時間は最低\(added/60)分"),systemImage:"timer").font(.subheadline.bold()).foregroundStyle(Ink.leaf)
            }
            ForEach(g.teams.filter{$0.ids.compactMap{$0}.count<11},id:\.club){team in
                let n=team.ids.compactMap{$0}.count
                Text(l.tr("\(team.club) 场上 \(n) 人","\(team.club) · \(n) players on the pitch","\(team.club)・現在ピッチに\(n)人"))
                    .font(.caption.bold()).foregroundStyle(Ink.leaf)
            }
            if l.canControl(g) {
                HStack(spacing:10){
                    Button{panel = .formation}label:{Label(l.tr("阵型","Formation","フォーメーション"),systemImage:"rectangle.3.group").frame(maxWidth:.infinity,minHeight:44).contentShape(Rectangle())}
                        .accessibilityIdentifier("match.tactics")
                    if g.teams[g.controlled].instructions != nil {
                        Button{panel = .instructions}label:{Label(l.tr("战术","Instructions","戦術"),systemImage:"slider.horizontal.3").frame(maxWidth:.infinity,minHeight:44).contentShape(Rectangle())}
                            .accessibilityIdentifier("match.instructions")
                    }
                    Button{panel = .substitutions}label:{Label(l.tr("换人","Substitute","選手交代"),systemImage:"arrow.left.arrow.right").frame(maxWidth:.infinity,minHeight:44).contentShape(Rectangle())}
                        .accessibilityIdentifier("match.substitutions")
                }.font(.subheadline.weight(.semibold)).buttonStyle(.plain).foregroundStyle(Ink.leaf)
                    .background(.white.opacity(0.07),in:RoundedRectangle(cornerRadius:9))
                if g.teams[g.controlled].pending{Text(l.tr("换人将在下次死球执行","Substitution queued for the next stoppage","次のプレー停止時に交代します")).font(.caption).foregroundStyle(Ink.leaf)}
            }
            if g.phase=="final"{
                ViewThatFits(in:.horizontal) {
                    HStack(spacing:22){resultLinks(g)}
                    VStack(alignment:.leading,spacing:0){resultLinks(g)}
                }.font(.subheadline.weight(.semibold)).foregroundStyle(Ink.leaf)
            }
            Text(l.tr("文字解说","Commentary","実況")).font(.headline).foregroundStyle(.white)
            LazyVStack(alignment:.leading,spacing:6){
                ForEach(g.events){e in HStack(alignment:.firstTextBaseline,spacing:12){Text(e.stamp).font(.caption.monospacedDigit()).foregroundStyle(Ink.leaf).frame(minWidth:44,alignment:.leading);Text(matchCommentary(e,g,l)).font(.subheadline).foregroundStyle(.white);Spacer()}.padding(.vertical,4)}
            }
        }.padding(.horizontal,12).padding(.vertical,8)}}.background(Ink.forest).navigationTitle(l.tr("模拟比赛","Simulation","シミュレーション")).navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Ink.forest, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Group {
                    if let game = matchDisplay.game, l.canControl(game) {
                        Button(l.tr("退出比赛","Leave match","試合を退出")) { confirmExit = true }
                    } else {
                        Button(l.tr("关闭","Close","閉じる")) { l.leaveGame() }
                    }
                }
                .tint(.white)
            }
            ToolbarItem(placement:.topBarTrailing) {
                Button { panel = .details } label:{
                    Label(l.tr("比赛资料","Match information","試合情報"),systemImage:"info.circle")
                }.tint(.white)
            }
        }
        .interactiveDismissDisabled(matchDisplay.game.map{l.canControl($0)} ?? false)
        .confirmationDialog(l.tr("退出这场模拟？","Leave this match?","試合を退出しますか？"),isPresented:$confirmExit,titleVisibility:.visible){
            Button(l.tr("退出比赛","Leave match","試合を退出"),role:.destructive){l.leaveGame()}
            Button(l.tr("继续比赛","Keep playing","試合を続ける"),role:.cancel){}
        }message:{
            if let id=matchDisplay.game?.fixture,let kickoff=l.fixture(id)?.kickoff,kickoff>l.now{
                Text(l.tr("比分和阵容将暂停在当前时刻。请在真实开球前回来续赛。","Your score and lineups will be held. Return before real kickoff to resume.","現在のスコアと布陣を保存します。実際のキックオフ前に再開してください。"))
            }else{
                Text(l.tr("真实开球时间已过，现在退出会作废这场模拟。","Real kickoff has passed. Leaving now discards this unfinished match.","実際のキックオフを過ぎました。退出するとこの試合は無効になります。"))
            }
        }
        .sheet(item:$panel){entry in
            if let g=matchDisplay.game{
                NavigationStack{
                    switch entry {
                    case .formation: MatchFormationView(fixture:g.fixture)
                    case .instructions: MatchInstructionsView(fixture:g.fixture)
                    case .substitutions: SubstitutionView(fixture:g.fixture)
                    case .details:
                        List {
                            Text(g.confirmed ? l.tr("当场球衣 · 门将预计配色","Match kits · estimated GK kits","試合ユニフォーム・GKは予測色"):l.tr("球衣使用预计配色","Kit colours are estimated","ユニフォームは予測カラー"))
                            LabeledContent(l.tr("进攻方向","Attacking direction","攻撃方向"),value:g.half==1 ? "\(g.teams[0].club) →":"← \(g.teams[0].club)")
                            MatchDataProvenance(game:g)
                        }
                        .navigationTitle(l.tr("比赛资料","Match information","試合情報"))
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement:.cancellationAction) { Button(l.tr("关闭","Close","閉じる")) { panel=nil } }
                        }
                    }
                }.environmentObject(l)
            }
        }
        .onChange(of:matchDisplay.game.map{l.canControl($0)} ?? false){_,allowed in if !allowed && panel != .details {panel=nil}}
    }
    @ViewBuilder private func resultLinks(_ g:LiveGame)->some View {
        ReplayLink(id:g.fixture)
        NavigationLink { ReportView(sim:true,id:g.fixture) } label:{
            Label(l.tr("赛后统计","Match report","試合記録"),systemImage:"list.bullet.rectangle").frame(minHeight:44)
        }
    }
    private func clock(_ g:LiveGame)->String{
        if g.phase=="final"{return "FT"}
        if g.phase=="break"{return "HT  "+String(format:"%02d:%02d",g.interval/60,g.interval%60)}
        let offset=g.half==1 ? 0:45
        if g.clock>=2700{return "\(45+offset)+"+String(format:"%d:%02d",(g.clock-2700)/60,(g.clock-2700)%60)}
        return String(format:"%02d:%02d",offset+g.clock/60,g.clock%60)
    }
}
@MainActor func matchCommentary(_ e:MatchEvent,_ g:LiveGame,_ l:LeagueStore,playerNames:[String:String]?=nil)->String{
        func name(_ id:String?)->String{
            guard let id else{return ""}
            if let playerNames{return playerNames[id] ?? ""}
            guard let p=g.teams.lazy.compactMap({$0.players.first(where:{$0.id==id})}).first else{return ""}
            return p.commentaryName(l.language)
        }
        let a=name(e.a),b=name(e.b)
        if let header=e.headerCommentary(shooter:a,other:b,language:l.language){return header}
        switch e.kind{
        case "abandoned":return l.message("abandoned")
        case "penaltyAwarded":return l.tr("\(b) 在禁区内犯规，裁判判罚点球，\(a) 主罚。","\(b) concedes a penalty. \(a) steps up to take it.","\(b)がエリア内でファウル。PKのキッカーは\(a)。")
        case "corner":return l.tr("\(a) 主罚角球。","\(a) takes the corner.","\(a)のコーナーキック。")
        case "goal" where e.shotOrigin=="freeKick":return l.tr("\(a) 直接任意球破门！","\(a) scores direct from the free kick!","\(a)が直接フリーキックを決めた！")
        case "save" where e.shotOrigin=="freeKick":return l.tr("\(a) 直接任意球攻门，\(b) 扑出。","\(b) saves \(a)’s free kick.","\(a)の直接フリーキックを\(b)がセーブ。")
        case "miss" where e.shotOrigin=="freeKick":return l.tr("\(a) 的直接任意球偏出。","\(a)’s free kick goes wide.","\(a)の直接フリーキックは枠外。")
        case "goal" where e.shotType != nil && e.shotType != "freeKick" && e.shotType != "penalty" && e.shotType != "header":
            let how=e.shotKind(l)
            return b.isEmpty ? l.tr("\(a) \(how)破门！","\(a) scores with \(how)!","\(a)が\(how)でゴール！"):l.tr("\(b) 助攻，\(a) \(how)破门！","\(b) sets up \(a), who scores with \(how)!","\(b)のアシストから\(a)が\(how)でゴール！")
        case "save" where e.shotType != nil && e.shotType != "freeKick" && e.shotType != "penalty" && e.shotType != "header":
            return l.tr("\(a) \(e.shotKind(l))，\(b) 扑出。","\(b) saves \(a)’s \(e.shotKind(l)).","\(a)の\(e.shotKind(l))を\(b)がセーブ。")
        case "miss" where e.shotType != nil && e.shotType != "freeKick" && e.shotType != "penalty" && e.shotType != "header":
            return l.tr("\(a) \(e.shotKind(l))偏出。","\(a)’s \(e.shotKind(l)) goes wide.","\(a)の\(e.shotKind(l))は枠外。")
        case "goal":return b.isEmpty ? l.tr("\(a) 破门！","\(a) scores!","\(a)がゴール！"):l.tr("\(b) 助攻，\(a) 破门！","\(b) sets up \(a) for the goal!","\(b)のアシストから\(a)がゴール！")
        case "ownGoal":return l.tr("\(b) 传中，\(a) 将球碰入自家大门。","\(a) deflects \(b)’s cross into their own net.","\(b)のクロスが\(a)に当たりオウンゴール。")
        case "save":return l.tr("\(a) 射门，\(b) 扑出。","\(b) saves from \(a).","\(a)のシュートを\(b)がセーブ。")
        case "miss":return l.tr("\(a) 的射门偏出。","\(a) shoots wide.","\(a)のシュートは枠外。")
        case "pass":
            switch e.passType {
            case "lowCross":return l.tr("\(a) 边路下地传中，\(b) 接应。","\(a) drives a low cross to \(b).","\(a)のグラウンダーのクロスを\(b)が受ける。")
            case "earlyCross":return l.tr("\(a) 45度提前传中找到 \(b)。","\(a) whips in an early cross for \(b).","\(a)のアーリークロスが\(b)へ。")
            case "bylineCross":return l.tr("\(a) 下底传中，\(b) 接球。","\(a) gets to the byline and crosses to \(b).","\(a)がえぐってクロス、\(b)が受ける。")
            case "cutback":return l.tr("\(a) 底线倒三角回敲给 \(b)。","\(a) cuts it back for \(b).","\(a)のマイナスの折り返しを\(b)へ。")
            case "through":return l.tr("\(a) 直塞身后，\(b) 插上拿球。","\(a) slides a through ball to \(b).","\(a)のスルーパスに\(b)が抜け出す。")
            case "counterLong":return l.tr("\(a) 后场一脚长传发动反击，找到 \(b)。","\(a) launches the counter with a long ball to \(b).","\(a)の後方からのロングボールでカウンター、\(b)へ。")
            case "switch":return l.tr("\(a) 大范围转移到另一侧的 \(b)。","\(a) switches play to \(b).","\(a)がサイドチェンジ、\(b)へ。")
            default:break
            }
            if e.move=="cross"{return l.tr("\(a) 从边路传中，\(b) 接球。","\(a) crosses from out wide to \(b).","\(a)のクロスを\(b)が受ける。")}
            if e.move=="long"{return l.tr("\(a) 一脚长传找到 \(b)。","\(a) finds \(b) with a long pass.","\(a)のロングパスが\(b)に通る。")}
            return l.tr("\(a) 传给 \(b)。","\(a) passes to \(b).","\(a)から\(b)へパス。")
        case "offside":return l.tr("\(b) 送出传球，\(a) 接球时被判越位。","\(a) is flagged offside on \(b)’s pass.","\(b)のパスを受けた\(a)がオフサイド。")
        case "intercept" where e.move=="tackle":return l.tr("\(b) 的传球到位，\(a) 上抢在对手接球时断下。","\(a) steps in and wins the ball as \(b)’s pass arrives.","\(b)のパスの受け手に\(a)が寄せてボールを奪う。")
        case "intercept" where e.move=="recovery":return l.tr("\(b) 传球失误，\(a) 拿回球权。","\(b) gives it away and \(a) recovers it.","\(b)のパスミスを\(a)が回収。")
        case "intercept":return l.tr("\(a) 拦截了 \(b) 的传球。","\(a) intercepts \(b)’s pass.","\(a)が\(b)のパスをカット。")
        case "tackle":return l.tr("\(a) 从 \(b) 脚下断球。","\(a) wins the ball from \(b).","\(a)が\(b)からボールを奪う。")
        case "foul":return l.tr("\(a) 对 \(b) 犯规。","\(a) fouls \(b).","\(a)が\(b)にファウル。")
        case "sub":return l.tr("\(a) 下场，\(b) 替补出场。","\(b) replaces \(a).","\(a)に代わり\(b)が出場。")
        case "injury":return e.injuryCommentary(player:a,language:l.language)
        case "yellow":return l.tr("\(a) 被出示黄牌。","Yellow card for \(a).","\(a)にイエローカード。")
        case "addedTime":
            let minutes=e.minimum.map(String.init) ?? "—"
            return l.tr("第四官员举牌，本半场至少补时 \(minutes) 分钟。","The fourth official signals at least \(minutes) added minutes.","第4審判が追加時間を表示。このハーフは最低\(minutes)分。")
        case "red":
            if e.reason=="secondYellow"{return l.tr("\(a) 两黄变一红，被罚下。","A second booking sends \(a) off.","\(a)は2枚目の警告で退場。")}
            if e.reason=="straight"{return l.tr("\(a) 被直接出示红牌。","A straight red for \(a).","\(a)に一発退場のレッドカード。")}
            return l.tr("\(a) 被罚下。","\(a) is sent off.","\(a)は退場。")
        case "carry":
            if e.move=="takeOn"{return l.tr("\(a) 面对防守，继续带球推进。","\(a) drives forward under pressure.","\(a)が相手に寄せられながらドリブルで前進。")}
            return l.tr("\(a) 带球向前。","\(a) carries the ball forward.","\(a)がドリブルで前進。")
        case "half":return l.tr("上半场结束。","Half-time.","前半終了。")
        case "second":return l.tr("下半场开始，\(a) 开球。","The second half begins. \(a) kicks off.","後半開始。\(a)がキックオフ。")
        case "full":return l.tr("全场比赛结束。","Full-time.","試合終了。")
        case "restart":return l.tr("\(a) 重新开球。","\(a) restarts play.","\(a)がプレーを再開。")
        default:return l.tr("\(a) 开球。","\(a) kicks off.","\(a)がキックオフ。")
        }
    }
extension MatchEvent {
    func injuryCommentary(player:String,language:Language)->String {
        switch reason {
        case "continues":return language.text("\(player) 在本场模拟中受伤，经处理后继续比赛。","\(player) picks up a simulated injury and plays on after treatment.","\(player)がこのシミュレーションで負傷。手当てを受けてプレーを続行。")
        case "noSubstitutions":return language.text("\(player) 在本场模拟中伤退。换人名额已用完，球队少一人作战。","\(player) goes off with a simulated injury. With all substitutions used, the team plays short.","\(player)がこのシミュレーションで負傷離脱。交代枠を使い切り、1人少ない状態で続行。")
        case "noWindow":return language.text("\(player) 在本场模拟中伤退。常规换人窗口已用完，球队暂时少一人。","\(player) goes off with a simulated injury. No regular substitution window remains, so the team plays short.","\(player)がこのシミュレーションで負傷離脱。通常の交代機会が残っておらず、1人少ない状態で続行。")
        case "noReplacement":return language.text("\(player) 在本场模拟中伤退。没有符合条件的替补，球队少一人作战。","\(player) goes off with a simulated injury. No eligible replacement is available, so the team plays short.","\(player)がこのシミュレーションで負傷離脱。起用できる控えがおらず、1人少ない状態で続行。")
        default:return language.text("\(player) 在本场模拟中受伤，无法坚持，离开球场。","\(player) cannot continue after a simulated injury and leaves the pitch.","\(player)がこのシミュレーションで負傷。プレーを続けられずピッチを退く。")
        }
    }
    func headerCommentary(shooter:String,other:String,language:Language)->String? {
        guard shotBody == "head" else{return nil}
        let cross = shotOrigin == "cross"
        switch kind {
        case "goal":
            if !other.isEmpty {
                return cross
                    ? language.text("\(other) 传中，\(shooter) 头球破门！","\(shooter) heads in \(other)’s cross!","\(other)のクロスを\(shooter)が頭で決めた！")
                    : language.text("\(other) 助攻，\(shooter) 头球破门！","\(other) sets up \(shooter) for a headed goal!","\(other)のアシストから\(shooter)がヘディングでゴール！")
            }
            return cross
                ? language.text("\(shooter) 接传中头球破门！","\(shooter) heads the cross in!","\(shooter)がクロスに頭で合わせてゴール！")
                : language.text("\(shooter) 头球破门！","\(shooter) scores with a header!","\(shooter)がヘディングで決めた！")
        case "save":
            return cross
                ? language.text("\(shooter) 迎着传中头球攻门，\(other) 将球扑出。","\(shooter) heads the cross on target, but \(other) saves.","\(shooter)がクロスに頭で合わせるも、\(other)がセーブ。")
                : language.text("\(other) 扑出了 \(shooter) 的头球。","\(other) saves \(shooter)’s header.","\(shooter)のヘディングシュートを\(other)がセーブ。")
        case "miss":
            return cross
                ? language.text("\(shooter) 接传中头球攻门，顶偏了。","\(shooter) heads the cross wide.","\(shooter)がクロスに頭で合わせるも枠外。")
                : language.text("\(shooter) 的头球偏出。","\(shooter) heads wide.","\(shooter)のヘディングシュートは枠外。")
        default:return nil
        }
    }
}
private struct MatchDataProvenance:View {
    @EnvironmentObject var l:LeagueStore
    let game:LiveGame
    var body:some View {
        if let mode=game.dataMode {
            DisclosureGroup {
                VStack(alignment:.leading,spacing:5) {
                    if let label=game.dataChannel.flatMap(DataUpdateChannel.init(rawValue:)) {
                        Text(l.tr("所选来源","Selected source","選択した取得先")+" · "+label.title(l.language))
                    }
                    if game.usedCachedData==true {
                        Text(l.tr("使用本机保存的资料，比赛前的最新变化可能尚未反映。","Using saved data. Recent changes may be missing.","端末の保存データを使用しています。直前の変更が反映されていない場合があります。"))
                    }
                    if let observed=game.availabilityAsOf {
                        Text(l.tr("已覆盖球队的伤停核验时间","Availability checked for covered squads","対象チームの出場可否を確認した時刻")+" · "+l.language.kickoffLabel(observed))
                    }
                    if let time=game.verifiedAt {
                        Text(l.tr("开赛窗口核验时间","Start window checked","開始可能時間の確認")+" · "+l.language.kickoffLabel(time))
                    }
                    if let raw=game.rosterAsOf,let date=rosterSnapshotDate(raw) {
                        Text(l.tr("名单版本日期","Roster snapshot","名簿の更新日時")+" · "+l.language.kickoffLabel(date.timeIntervalSince1970))
                    }
                }.frame(maxWidth:.infinity,alignment:.leading)
            } label: {
                switch mode {
                case "licensed":
                    Text(l.tr("赛前资料 · Sportmonks","Pre-match data · Sportmonks","試合前データ・Sportmonks"))
                case "mixed":
                    Text(l.tr("部分专业资料 · 另一队伤停未确认","Partial Sportmonks coverage · one squad’s absences unconfirmed","Sportmonksは一部のみ・一方のチームの出場可否は未確認"))
                default:
                    Text(l.tr("公开名单 · 伤停未确认","Public squads · injuries and suspensions unconfirmed","公開名簿・けがと出場停止は未確認"))
                }
            }
        }
    }
}
struct ArchiveCommentary:View{
    @EnvironmentObject var l:LeagueStore
    let id:String
    @State private var state:LiveGame?
    @State private var events:[MatchEvent]=[]
    var body:some View{
        List{if let state{
            if state.dataMode != nil {MatchDataProvenance(game:state)}
            ForEach(events){e in HStack(alignment:.firstTextBaseline){Text(e.stamp).font(.caption.monospacedDigit()).frame(width:45);Text(matchCommentary(e,state,l)).font(.subheadline)}}
        }}
            .navigationTitle(l.tr("全场文字记录","Full commentary","全実況")).onAppear{do{let archive=try l.archived(id);state=archive.0;events=archive.1}catch{l.notice=error.localizedDescription}}
    }
}
/// 1× follows the real clock; 4× finishes 90 minutes in about 25 minutes.
private struct MatchSpeedControl: View {
    @EnvironmentObject private var l: LeagueStore
    let speed: Int
    var body: some View {
        HStack(spacing:10) {
            Label(l.tr("速度","Speed","速度"),systemImage:"forward").font(.subheadline.weight(.semibold)).foregroundStyle(Ink.leaf)
            Picker(l.tr("比赛速度","Match speed","試合速度"),selection:Binding(get:{speed},set:{l.setSpeed($0)})) {
                ForEach(LeagueStore.matchSpeeds,id:\.self) { Text("\($0)×").tag($0) }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("match.speed")
        }
    }
}
private enum MatchPanel: String, Identifiable {
    case formation, instructions, substitutions, details
    var id: String {rawValue}
}

@MainActor private func substitutionStatus(_ team: ActiveTeam, _ phase: String, _ l: LeagueStore) -> String? {
    if team.pending {return l.tr("已提交，等待下一次死球。","Submitted. Waiting for the next stoppage.","交代申請済み。次のプレー停止を待っています。")}
    if team.subs>=5 {return l.tr("本场五个换人名额已用完。","All five substitutions have been used.","この試合の交代枠は使用済みです。")}
    if phase != "break" && team.windows>=3 {
        return l.tr("三个常规换人窗口已用完。","All three regular substitution windows have been used.","通常の交代機会を3回とも使いました。")
    }
    return nil
}

struct MatchFormationView: View {
    @EnvironmentObject var l: LeagueStore
    @EnvironmentObject var matchDisplay: MatchDisplay
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo:.subheadline) private var formationButtonWidth:CGFloat=86
    let fixture: String
    @State private var selection=""
    @State private var preview:[String?]=[]
    @State private var error=""
    private var team:ActiveTeam?{
        guard let g=matchDisplay.game,g.fixture==fixture,l.canControl(g) else{return nil}
        return g.teams[g.controlled]
    }

    private func project(_ shape:String,team:ActiveTeam){
        selection=shape
        error=""
        // Earlier saved games change the formation around existing slot indices.
        if shape==team.shape || matchDisplay.game?.rulesVersion != 2 {preview=team.ids;return}
        let roles=Dictionary(uniqueKeysWithValues:team.players.map{($0.id,$0.role)})
        preview=l.reshape(team.shape,shape,ids:team.ids,roles:roles)
    }

    var body:some View{
        List{
            if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game){
                let team=game.teams[game.controlled]
                Section{
                    FormationBoard(shape:selection.isEmpty ? team.shape:selection,numbers:preview.map{id in team.players.first{$0.id==id}?.number},color:team.kit)
                        .listRowInsets(EdgeInsets())
                    LazyVGrid(columns:[GridItem(.adaptive(minimum:formationButtonWidth),spacing:6)],spacing:4){
                        ForEach(shapes,id:\.self){shape in
                            let selected=shape==(selection.isEmpty ? team.shape:selection)
                            Button{project(shape,team:team)}label:{
                                HStack(spacing:4){
                                    if selected{Image(systemName:"checkmark").font(.caption.bold())}
                                    Text(shape).font(.subheadline.weight(.semibold))
                                }.frame(maxWidth:.infinity,minHeight:44)
                                    .foregroundStyle(selected ? .white:Ink.forest)
                                    .background(selected ? Ink.green:Ink.paper,in:RoundedRectangle(cornerRadius:9))
                            }.buttonStyle(.plain).accessibilityLabel(shape)
                                .accessibilityAddTraits(selected ? .isSelected:[])
                        }
                    }.accessibilityIdentifier("formation.preview")
                } header:{
                    let opponent=game.teams[1-game.controlled]
                    Text("\(team.club) \(team.shape)  ·  \(opponent.club) \(opponent.shape)")
                        .accessibilityLabel([l.club(team.club)?.name(l.language) ?? team.club,team.shape,
                                             l.club(opponent.club)?.name(l.language) ?? opponent.club,opponent.shape].joined(separator:", "))
                }
                let lines=formationLines(selection.isEmpty ? team.shape:selection)
                ForEach(lines.indices,id:\.self){line in
                    Section(formationLineName(line,count:lines.count,l:l)){
                        ForEach(lines[line],id:\.self){slot in
                            if preview.indices.contains(slot),let id=preview[slot],let player=team.players.first(where:{$0.id==id}){
                                MatchPlayerRow(player:player,keeperSlot:slot==0)
                            }else{
                                Label(l.tr("空位","Vacant position","空きポジション"),systemImage:"person.slash").foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                let off=team.players.filter{$0.appeared && !team.ids.contains($0.id)}
                if !off.isEmpty {
                    DisclosureGroup(l.tr("已离场","Off the pitch","退いた選手")){
                        ForEach(off){player in MatchPlayerRow(player:player)}
                    }
                }
            }
        }.safeAreaInset(edge:.bottom,spacing:0){
            if !error.isEmpty {Text(error).foregroundStyle(.red).font(.footnote).padding(8).background(.bar)}
        }.navigationTitle(l.tr("调整阵型","Formation","フォーメーション"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar{
                ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}
                ToolbarItem(placement:.confirmationAction){
                    Button{
                        if l.command("shape",selection){dismiss()}else{error=l.message(l.notice)}
                    }label:{Text(l.tr("应用","Apply","適用"))}
                        .disabled(team==nil || selection.isEmpty || selection==team?.shape)
                        .accessibilityLabel(l.tr("应用阵型","Apply formation","布陣を適用"))
                        .accessibilityIdentifier("formation.apply")
                }
            }
            .onChange(of:team?.ids,initial:true){_,_ in
                if let team {project(selection.isEmpty ? team.shape:selection,team:team)}
            }
    }
}

private struct MatchPlayerRow:View {
    @EnvironmentObject var l:LeagueStore
    let player:ActivePlayer
    var keeperSlot=false
    var body:some View {
        HStack(spacing:10){
            Text(player.number.map{"#\($0)"} ?? "—").font(.subheadline.bold().monospacedDigit()).frame(minWidth:34,alignment:.leading)
            VStack(alignment:.leading,spacing:3){
                Text(player.name(l.language)).foregroundStyle(.primary)
                let role=player.positions?.first(where:{!$0.isGeneral})?.name(l.language) ?? positionName(player.role,l:l)
                let roleLabel=keeperSlot && player.role != "GK" ? l.tr("临时门将","Emergency goalkeeper","臨時GK")+" · "+role:role
                let fitness=player.fitness.map { value in
                    let label=player.fitnessHistory == true
                        ? l.tr("预计体能","Est. fitness","推定体力")
                        : l.tr("本场预计体能","Est. match fitness","今試合の推定体力")
                    return "\(label) \(value)/100"
                }
                Text([roleLabel,fitness,player.playingTendency?.title(l.language)].compactMap{$0}.joined(separator:" · "))
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                if let injury=player.injury {
                    Label(injury=="continues" ? l.tr("模拟受伤 · 继续比赛","Simulated injury · playing on","シミュレーション内で負傷・続行")
                          : l.tr("模拟伤退","Off with a simulated injury","シミュレーション内で負傷離脱"),systemImage:"bandage")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if (player.red ?? 0)>0 {
                Label(l.tr("罚下","Sent off","退場"),systemImage:"rectangle.portrait.fill").font(.caption).foregroundStyle(.red)
            }else if (player.yellow ?? 0)>0 {
                Image(systemName:"rectangle.portrait.fill").foregroundStyle(.yellow)
                    .accessibilityLabel(Text(l.tr("已领黄牌","On a yellow card","警告あり")))
            }
            if let played=player.played,played>0 {
                Text("\(played/60)′").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }.frame(maxWidth:.infinity,minHeight:44,alignment:.leading).contentShape(Rectangle()).accessibilityElement(children:.combine)
    }
}

private struct SwapChoice: Identifiable {
    let off:String
    let on:String
    var id:String {off}
    var payload:[String:String]{["out":off,"in":on]}
}

struct SubstitutionView: View {
    @EnvironmentObject var l:LeagueStore
    @EnvironmentObject var matchDisplay:MatchDisplay
    @Environment(\.dismiss) private var dismiss
    let fixture:String
    @State private var outgoing:String?
    @State private var pairs:[SwapChoice]=[]
    @State private var error=""

    private func field(_ team:ActiveTeam)->[ActivePlayer]{
        team.ids.compactMap{id in team.players.first{$0.id==id}}
    }
    private func injurySlots(_ team:ActiveTeam)->[ActivePlayer]{
        (team.injuryVacancies ?? [:]).sorted{$0.value<$1.value}.compactMap{id,slot in
            guard team.ids.indices.contains(slot),team.ids[slot]==nil else{return nil}
            return team.players.first{$0.id==id}
        }
    }
    private func slot(for id:String,in team:ActiveTeam)->Int?{
        team.ids.firstIndex(where:{$0==id}) ?? team.injuryVacancies?[id]
    }
    private func candidates(_ team:ActiveTeam,for player:ActivePlayer)->[ActivePlayer]{
        let keeperSlot=slot(for:player.id,in:team)==0
        return team.players.filter{p in
            team.bench.contains(p.id) && !p.appeared && p.number != nil && (p.role=="GK")==keeperSlot &&
            !["out","suspended"].contains(p.availability) && p.injury != "withdrawn" && (p.red ?? 0)==0
        }.sorted{a,b in
            if (a.role==player.role) != (b.role==player.role){return a.role==player.role}
            return (a.number ?? 100)<(b.number ?? 100)
        }
    }
    private func valid(_ team:ActiveTeam)->Bool {
        guard !pairs.isEmpty,team.subs+pairs.count<=5 else{return false}
        let leaving=Set(pairs.map(\.off))
        var numbers=Set(field(team).filter{!leaving.contains($0.id)}.compactMap(\.number))
        for pair in pairs{
            guard let off=(field(team)+injurySlots(team)).first(where:{$0.id==pair.off}),
                  let on=candidates(team,for:off).first(where:{$0.id==pair.on}),
                  let n=on.number,numbers.insert(n).inserted else{return false}
        }
        return true
    }
    private func label(_ id:String,team:ActiveTeam)->String{
        guard let p=team.players.first(where:{$0.id==id}) else{return "—"}
        return "#\(p.number ?? 0) \(p.name(l.language))"
    }
    @ViewBuilder private func selections(_ team:ActiveTeam)->some View {
        if let id=outgoing,let player=(field(team)+injurySlots(team)).first(where:{$0.id==id}){
            Section(l.tr("被替换球员","Player to replace","交代対象の選手")){
                Button{outgoing=nil}label:{HStack{MatchPlayerRow(player:player,keeperSlot:slot(for:id,in:team)==0);Image(systemName:"arrow.uturn.left")}}
                    .accessibilityHint(Text(l.tr("重新选择下场球员","Choose another player to come off","交代で退く選手を選び直す")))
            }
            let options=candidates(team,for:player).filter{p in !pairs.contains{$0.on==p.id}}
            Section(l.tr("选择替补上场","Choose a replacement","交代で入る選手")){
                if options.isEmpty {Text(l.tr("没有符合条件的替补。","No eligible substitute.","交代できる控え選手がいません。")).foregroundStyle(.secondary)}
                ForEach(options){p in
                    Button{
                        pairs.append(SwapChoice(off:id,on:p.id))
                        outgoing=nil;error=""
                    }label:{MatchPlayerRow(player:p)}
                }
            }
        }else{
            let vacancies=injurySlots(team).filter{p in !pairs.contains{$0.off==p.id}}
            if !vacancies.isEmpty {
                Section(l.tr("填补伤退空位","Fill an injury vacancy","負傷離脱した選手の枠")){
                    ForEach(vacancies){p in
                        Button{outgoing=p.id;error=""}label:{MatchPlayerRow(player:p,keeperSlot:slot(for:p.id,in:team)==0)}
                    }
                }
            }
            Section(l.tr("选择下场球员","Choose a player to come off","交代で退く選手")){
                ForEach(field(team).filter{p in !pairs.contains{$0.off==p.id}}){p in
                    Button{outgoing=p.id;error=""}label:{MatchPlayerRow(player:p,keeperSlot:team.ids.first.flatMap{$0}==p.id)}
                }
            }
        }
    }
    var body:some View{
        List{
            if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game){
                let team=game.teams[game.controlled]
                let status=substitutionStatus(team,game.phase,l)
                Section{
                    let subs=max(0,5-team.subs),windows=max(0,3-team.windows)
                    Text(l.tr("剩余换人 \(subs)/5  ·  常规窗口 \(windows)/3","Subs left \(subs)/5  ·  Regular windows \(windows)/3","残り交代 \(subs)/5人  ·  通常の交代機会 \(windows)/3回"))
                        .font(.subheadline.weight(.semibold).monospacedDigit())
                }footer:{
                    Text(status ?? (game.phase=="break" ? l.tr("中场换人立即生效，不占窗口。","Half-time changes are immediate and use no window.","ハーフタイムの交代は即時反映。交代機会の消費なし。"):l.tr("下一次死球时执行，本批共用一个窗口。","At the next stoppage, this batch uses one window.","次のプレー停止時にまとめて交代し、交代機会を1回消費。")))
                }
                if !pairs.isEmpty{
                    Section(l.tr("本次换人","Changes to submit","今回の交代")){
                        ForEach(pairs){pair in
                            HStack{
                                VStack(alignment:.leading,spacing:6){
                                    Label(label(pair.on,team:team),systemImage:"arrow.up.right").foregroundStyle(Ink.green)
                                    Label(label(pair.off,team:team),systemImage:"arrow.down.left").foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button{pairs.removeAll{$0.id==pair.id};error=""}label:{Image(systemName:"minus.circle").frame(minWidth:44,minHeight:44)}
                                    .buttonStyle(.borderless)
                                    .accessibilityLabel(Text(l.tr("撤回这组换人","Remove this change","この交代を取り消す")+" "+label(pair.on,team:team)))
                            }
                        }
                        if !valid(team){
                            Text(l.tr("场上人员或号码有变化，请移除失效的一组后重新选择。","The lineup or shirt numbers have changed. Remove the affected change and select again.","出場選手または背番号が変わりました。該当する交代を取り消して選び直してください。")).foregroundStyle(.red)
                        }
                    }
                }
                if status==nil && team.subs+pairs.count<5 {selections(team).buttonStyle(.plain)}
            }
        }
        .safeAreaInset(edge:.bottom,spacing:0){
            if !error.isEmpty {Text(error).foregroundStyle(.red).font(.footnote).padding(8).background(.bar)}
        }
        .navigationTitle(l.tr("换人","Substitutions","選手交代"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar{
            ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}
            ToolbarItem(placement:.confirmationAction){
                if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game){
                    let team=game.teams[game.controlled]
                    Button(l.tr("确认","Confirm","確定")+(pairs.isEmpty ? "":" (\(pairs.count))")){
                        if l.command("sub",pairs.map(\.payload)){dismiss()}else{error=l.message(l.notice)}
                    }.disabled(!valid(team) || substitutionStatus(team,game.phase,l) != nil)
                        .accessibilityLabel(l.tr("确认换人","Confirm substitutions","交代を確定"))
                        .accessibilityIdentifier("substitutions.confirm")
                }
            }
        }
    }
}


/// Team instructions with their football trade-offs spelled out, as in a
/// manager game: every choice gains something and gives something up.
struct MatchInstructionsView: View {
    @EnvironmentObject var l: LeagueStore
    @EnvironmentObject var matchDisplay: MatchDisplay
    @Environment(\.dismiss) private var dismiss
    let fixture: String
    @State private var draft: TeamInstructions?
    @State private var error = ""

    private var team: ActiveTeam? {
        guard let g=matchDisplay.game, g.fixture==fixture, g.teams.indices.contains(g.controlled) else {return nil}
        return g.teams[g.controlled]
    }
    private var opponent: ActiveTeam? {
        guard let g=matchDisplay.game, g.fixture==fixture, g.teams.indices.contains(1-g.controlled) else {return nil}
        return g.teams[1-g.controlled]
    }
    var body: some View {
        let current=draft ?? team?.instructions ?? TeamInstructions()
        List {
            ForEach(TeamInstructions.keys, id:\.self) { key in
                Section {
                    Picker(title(key), selection: Binding(get:{current[key]}, set:{ value in
                        var next=current; next[key]=value; draft=next
                    })) {
                        ForEach([-1,0,1], id:\.self) { value in Text(option(key,value)).tag(value) }
                    }.pickerStyle(.segmented)
                        .accessibilityIdentifier("instructions."+key)
                } header: { Text(title(key)) } footer: { Text(effect(key,current[key])) }
            }
            if let other=opponent?.instructions {
                Section(l.tr("对手当前打法","Opponent's approach","相手の戦い方")) {
                    Text(TeamInstructions.keys.filter{other[$0] != 0}.map{option($0,other[$0])}.joined(separator:" · ").ifEmpty(l.tr("均衡","Balanced","バランス")))
                }
            }
        }
        .safeAreaInset(edge:.bottom,spacing:0){
            if !error.isEmpty {Text(error).foregroundStyle(.red).font(.footnote).padding(8).background(.bar)}
        }
        .navigationTitle(l.tr("球队战术","Team instructions","チーム戦術"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}
            ToolbarItem(placement:.confirmationAction){
                Button(l.tr("应用","Apply","適用")){
                    if l.command("instructions",current.payload){dismiss()}else{error=l.message(l.notice)}
                }.disabled(draft==nil || draft==team?.instructions)
                    .accessibilityIdentifier("instructions.apply")
            }
        }
    }
    private func title(_ key:String)->String {
        switch key {
        case "mentality": l.tr("心态","Mentality","メンタリティ")
        case "pressing": l.tr("逼抢","Pressing","プレス")
        case "tempo": l.tr("节奏","Tempo","テンポ")
        case "route": l.tr("进攻路线","Attacking route","攻撃ルート")
        case "delivery": l.tr("传中方式","Crossing style","クロスの種類")
        default: l.tr("宽度","Width","幅")
        }
    }
    private func option(_ key:String,_ value:Int)->String {
        switch (key,value) {
        case ("mentality",-1): l.tr("防守","Defensive","守備的")
        case ("mentality",1): l.tr("进攻","Attacking","攻撃的")
        case ("pressing",-1): l.tr("低位防守","Low block","リトリート")
        case ("pressing",1): l.tr("高位逼抢","High press","ハイプレス")
        case ("tempo",-1): l.tr("耐心控球","Patient","ゆっくり")
        case ("tempo",1): l.tr("快速推进","Fast","速い")
        case ("width",-1): l.tr("收窄","Narrow","狭く")
        case ("width",1): l.tr("拉宽","Wide","広く")
        case ("route",-1): l.tr("地面渗透","Build up and play through","崩し")
        case ("route",1): l.tr("长传反击","Direct counter","ロングカウンター")
        case ("delivery",-1): l.tr("下地传中","Low crosses","グラウンダー")
        case ("delivery",1): l.tr("高球传中","High crosses","ハイクロス")
        default: l.tr("均衡","Balanced","標準")
        }
    }
    private func effect(_ key:String,_ value:Int)->String {
        switch (key,value) {
        case ("mentality",-1): l.tr("对手机会更少、质量更低，但自己也很难创造机会。适合弱队守住比分。","Fewer and poorer chances for the opponent, but fewer for you too. Suits an underdog or protecting a lead.","相手の決定機は減るが、自分たちのチャンスも減る。格下や逃げ切りに向く。")
        case ("mentality",1): l.tr("射门更多，但身后空当更大，对手反击质量更高。适合强队或落后时追分。","More shots, but more space behind and better counter-attacks against you. Suits a favourite or chasing a goal.","シュートは増えるが背後のスペースが広がり、カウンターの質が上がる。格上や追う展開に向く。")
        case ("pressing",-1): l.tr("体能消耗小，对手出球更轻松，但难以打穿你的防线。","Saves energy. The opponent builds up freely but finds little space behind.","体力を温存。相手は楽に組み立てるが、背後のスペースは少ない。")
        case ("pressing",1): l.tr("对手传球失误更多、在前场丢球，但犯规增多、体能下降更快，被打穿时机会更好。","More forced errors high up, but more fouls, faster fatigue and better chances against you when the press is beaten.","高い位置でミスを誘うが、ファウルと疲労が増え、かわされると大きなチャンスを与える。")
        case ("tempo",-1): l.tr("传球更稳、体能更省，进攻回合变少。","Safer passing and less fatigue, with fewer attacks.","パスが安定し疲労も少ないが、攻撃回数は減る。")
        case ("tempo",1): l.tr("回合更多、射门更多，但传球失误和体能消耗增加。","More attacks and shots, but more misplaced passes and fatigue.","攻撃回数とシュートが増えるが、パスミスと疲労も増える。")
        case ("width",-1): l.tr("多走中路短传，少传中。","More central passing, fewer crosses.","中央で短くつなぎ、クロスは減る。")
        case ("width",1): l.tr("多用边路和传中，头球机会更多。","More wing play and crosses, with more headed chances.","サイドとクロスを多用し、ヘディングの機会が増える。")
        case ("route",-1): l.tr("多短传配合和直塞身后，少打长传。","More short combinations and through balls, fewer long balls.","短いパスとスルーパスで崩し、ロングボールは減る。")
        case ("route",1): l.tr("抢断后由后场长传直接找前锋打反击。","Win it and go long from the back on the counter.","奪ったら後方からロングボールでカウンター。")
        case ("delivery",-1): l.tr("多打下地低平球和底线倒三角，适合矮个前锋。","More low balls and cut-backs. Suits small forwards.","グラウンダーとマイナスのクロスを多用。小柄なFW向き。")
        case ("delivery",1): l.tr("多打45度早传和底线高球，头球机会更多，适合高中锋。","More early crosses and high balls from the byline, more headers. Suits a tall striker.","アーリークロスとハイクロスを多用。長身FW向き。")
        default: l.tr("不做额外调整。","No adjustment.","調整なし。")
        }
    }
}
private extension String {
    func ifEmpty(_ fallback:String)->String { isEmpty ? fallback : self }
}

extension MatchEvent {
    /// The kind of shot, for commentary ("a long-range effort", "a volley", ...).
    @MainActor func shotKind(_ l:LeagueStore)->String {
        switch shotType {
        case "longRange": l.tr("远射","a long-range strike","ミドルシュート")
        case "volley": l.tr("凌空抽射","a volley","ボレー")
        case "rebound": l.tr("补射","a follow-up","こぼれ球へのシュート")
        case "oneOnOne": l.tr("单刀","a one-on-one finish","1対1のシュート")
        case "power": l.tr("大力抽射","a powerful shot","強烈なシュート")
        case "placed": l.tr("推射","a placed finish","コースを狙ったシュート")
        default: l.tr("射门","a shot","シュート")
        }
    }
}
