import SwiftUI

struct MatchRoom:View{
    @EnvironmentObject var l:LeagueStore
    @EnvironmentObject var matchDisplay:MatchDisplay
    @State private var panel: MatchPanel?
    @State private var confirmExit=false
    @State private var helpOpen=false
    var body:some View{
        room.onChange(of:panel){_,entry in
            // Editing the lineup or instructions stops the clock; closing the sheet restarts it.
            l.holdMatch(entry == .lineup || entry == .instructions)
        }
        // The lineup and tactics sheets show their own errors inline.
        .noticeAlert(active:panel == nil && !helpOpen && !confirmExit,actions:[.fixLineup]){action in
            if action == .fixLineup {panel = .lineup}
        }
    }
    private var room:some View{
        ScrollView{if let g=matchDisplay.game{VStack(alignment:.leading,spacing:10){
            MatchScoreboard(home:l.club(g.teams[0].club)?.name(l.language) ?? g.teams[0].club,
                            away:l.club(g.teams[1].club)?.name(l.language) ?? g.teams[1].club,
                            score:g.score,clock:clock(g),
                            state:g.phase=="final" ? l.tr("全场结束","Full time","試合終了"):g.phase=="break" ? l.tr("中场休息","Half-time","ハーフタイム"):tense(g) ? l.tr("最后时刻","Closing minutes","終盤"):l.tr("比赛进行中","Live match","試合中"),tense:tense(g))
            MatchPresentation(game:g)
            if g.phase=="playing" || g.phase=="break" {
                MatchSpeedControl(speed:Int(g.speed ?? 1)).disabled(l.finishing[g.fixture] != nil)
                Button{l.finishNowReporting(g.fixture)}label:{
                    HStack(spacing:8) {
                        if l.finishing[g.fixture] != nil {ProgressView()}
                        Label(l.tr("直接出结果","Show the result now","すぐに結果を見る"),systemImage:"forward.end.fill")
                    }.font(.subheadline.weight(.semibold)).frame(maxWidth:.infinity,minHeight:40)
                }.disabled(l.finishing[g.fixture] != nil).buttonStyle(.bordered).tint(Ink.leaf).accessibilityIdentifier("match.finishNow")
            }
            if g.phase=="playing",let added=g.added {
                Label(l.tr("本半场至少补时 \(added/60) 分钟","At least \(added/60) minutes added this half","このハーフの追加時間は最低\(added/60)分"),systemImage:"timer").font(.subheadline.bold()).foregroundStyle(Ink.leaf)
            }
            ForEach(g.teams.filter{$0.ids.compactMap{$0}.count<11},id:\.club){team in
                let n=team.ids.compactMap{$0}.count,name=l.club(team.club)?.name(l.language) ?? team.club
                Text(l.tr("\(name) 场上 \(n) 人","\(name) · \(n) players on the pitch","\(name)・現在ピッチに\(n)人"))
                    .font(.caption.bold()).foregroundStyle(Ink.leaf)
            }
            if l.canControl(g) {
                let team=g.teams[g.controlled]
                // The manager's two touchline actions, as labelled buttons that say what is left.
                HStack(spacing:8){
                    Button{panel = .lineup}label:{
                        controlLabel(l.tr("换人与换位","Subs & positions","交代・配置"),
                                     detail:l.tr("剩余换人 \(max(0,5-team.subs))/5","\(max(0,5-team.subs))/5 subs left","残り交代 \(max(0,5-team.subs))/5"),
                                     icon:"arrow.left.arrow.right")
                    }.accessibilityIdentifier("match.lineup")
                    if let instructions=team.instructions {
                        Button{panel = .instructions}label:{
                            controlLabel(l.tr("战术","Tactics","戦術"),detail:tacticsSummary(instructions),icon:"slider.horizontal.3")
                        }.accessibilityIdentifier("match.instructions")
                    }
                }.buttonStyle(.plain)
                if team.pending{Text(l.tr("换人将在下次死球执行","Substitution queued for the next stoppage","次のプレー停止時に交代します")).font(.caption).foregroundStyle(Ink.leaf)}
                TipCard(.matchControls,text:l.tr("比赛不会等你：随时用「换人与换位」和「战术」调整，改完点「确认」。右上角 ? 有详细说明。","Make changes any time with Subs & positions and Tactics, then tap Confirm. The ? at the top explains each step.","「交代・配置」と「戦術」でいつでも変更し、「確定」で反映します。右上の ? で詳しく説明しています。"),dark:true)
            }
            if g.phase=="final"{
                ViewThatFits(in:.horizontal) {
                    HStack(spacing:22){resultLinks(g)}
                    VStack(alignment:.leading,spacing:0){resultLinks(g)}
                }.font(.subheadline.weight(.semibold)).foregroundStyle(Ink.leaf)
                if let f=l.fixture(g.fixture),
                   let best=l.bestRated(f,ratings:l.simulatedRatings(g.fixture),rows:l.report(true,g.fixture),simulated:true) {
                    Text(l.tr("本场最佳","Player of the match","マン・オブ・ザ・マッチ")).font(.headline).foregroundStyle(.white)
                    BestRatedRow(best:best,dark:true)
                        .padding(10).frame(maxWidth:.infinity,alignment:.leading)
                        .background(.white.opacity(0.06),in:RoundedRectangle(cornerRadius:12))
                }
            }
            Text(l.tr("进球与红黄牌","Goals & cards","得点・警告・退場")).font(.headline).foregroundStyle(.white)
            MatchGoalsAndCards(game:g,events:g.keyEvents ?? Array(g.events.reversed()),dark:true)
                .padding(10).frame(maxWidth:.infinity,alignment:.leading)
                .background(.white.opacity(0.06),in:RoundedRectangle(cornerRadius:12))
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
                        Button(l.tr("离开","Leave","退出")) { confirmExit = true }
                    } else {
                        Button(l.tr("关闭","Close","閉じる")) { l.leaveGame() }
                    }
                }
                .tint(.white)
            }
            ToolbarItem(placement:.topBarTrailing) {
                // Reading the help stops the clock, like the lineup and tactics sheets.
                HelpButton(topic:.match,onShow:{open in helpOpen=open;l.holdMatch(open)}).tint(.white)
            }
            ToolbarItem(placement:.topBarTrailing) {
                Button { panel = .details } label:{
                    Label(l.tr("比赛资料","Match information","試合情報"),systemImage:"info.circle")
                }.tint(.white)
            }
        }
        .interactiveDismissDisabled(matchDisplay.game.map{l.canControl($0)} ?? false)
        .confirmationDialog(l.tr("退出这场模拟？","Leave this match?","試合を退出しますか？"),isPresented:$confirmExit,titleVisibility:.visible){
            Button(l.tr("后台继续比赛","Keep it running in the background","バックグラウンドで続ける")){l.backgroundGame()}
            Button(l.tr("暂停并退出","Pause and leave","一時停止して退出")){l.leaveGame()}
            Button(l.tr("继续观看","Keep watching","観戦を続ける"),role:.cancel){}
        }message:{
            // Background: the match plays on and the assistant makes the substitutions.
            // Pause (LeagueStore.leaveGame) holds it, to resume any time.
            Text(l.tr("后台继续：比赛照常进行，由助理换人，随时可以回来接手。暂停：比分和比赛时间停在当前时刻，之后随时继续。","In the background the match plays on and your assistant makes the substitutions; come back any time to take over. Pause holds the score and clock until you resume.","バックグラウンドでは試合が続き、交代はアシスタントが行います。いつでも戻って指揮できます。一時停止ではスコアと時間を保存し、いつでも再開できます。"))
        }
        .sheet(item:$panel){entry in
            if let g=matchDisplay.game{
                NavigationStack{
                    switch entry {
                    case .lineup: MatchLineupView(fixture:g.fixture)
                    case .instructions: MatchInstructionsView(fixture:g.fixture)
                    case .details:
                        List {
                            Text(g.confirmed ? l.tr("当场球衣 · 门将预计配色","Match kits · estimated GK kits","試合ユニフォーム・GKは予測色"):l.tr("球衣使用预计配色","Kit colours are estimated","ユニフォームは予測カラー"))
                            LabeledContent(l.tr("进攻方向","Attacking direction","攻撃方向"),value:{let home=l.club(g.teams[0].club)?.name(l.language) ?? g.teams[0].club;return g.half==1 ? "\(home) →":"← \(home)"}())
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
    private func controlLabel(_ title:String,detail:String,icon:String)->some View {
        HStack(spacing:8){
            Image(systemName:icon).font(.body.weight(.semibold)).foregroundStyle(Ink.forest)
                .frame(width:30,height:30).background(Ink.leaf,in:RoundedRectangle(cornerRadius:8))
            VStack(alignment:.leading,spacing:1){
                Text(title).font(.subheadline.weight(.bold)).foregroundStyle(.white)
                Text(detail).font(.caption2.monospacedDigit()).foregroundStyle(Ink.leaf).lineLimit(1).minimumScaleFactor(0.75)
            }
            Spacer(minLength:0)
        }
        .padding(.horizontal,10).frame(maxWidth:.infinity,minHeight:52)
        .background(.white.opacity(0.1),in:RoundedRectangle(cornerRadius:10))
        .contentShape(Rectangle())
    }
    private func tacticsSummary(_ i:TeamInstructions)->String {
        let text=InstructionText(l:l)
        let changed=TeamInstructions.keys.filter{i[$0] != 0}.map{text.option($0,i[$0])}
        return changed.isEmpty ? l.tr("均衡","Balanced","標準") : changed.joined(separator:" · ")
    }
    @ViewBuilder private func resultLinks(_ g:LiveGame)->some View {
        ReplayLink(id:g.fixture)
        NavigationLink { ReportView(sim:true,id:g.fixture) } label:{
            Label(l.tr("赛后统计","Match report","試合記録"),systemImage:"list.bullet.rectangle").frame(minHeight:44)
        }
    }
    /// From the 80th minute with at most one goal between the sides.
    private func tense(_ g:LiveGame)->Bool {
        g.phase=="playing" && g.half==2 && g.clock>=2100 && abs(g.score[0]-g.score[1])<=1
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
            if !b.isEmpty {
                switch e.trick {
                case "stepover":return l.tr("\(a) 踩单车晃开 \(b)！","\(a) goes past \(b) with a stepover!","\(a)がシザースで\(b)をかわす！")
                case "roulette":return l.tr("\(a) 马赛回旋转过 \(b)！","\(a) spins away from \(b) with a roulette!","\(a)がマルセイユルーレットで\(b)をかわす！")
                case "elastico":return l.tr("\(a) 牛尾巴过掉 \(b)！","\(a) wrong-foots \(b) with an elastico!","\(a)がエラシコで\(b)を抜く！")
                case "rainbow":return l.tr("\(a) 彩虹过人，球从 \(b) 头顶飞过！","\(a) flicks the ball over \(b) with a rainbow!","\(a)がヒールリフトで\(b)の頭上を抜く！")
                default:break
                }
            }
            if e.move=="takeOn",!b.isEmpty{return l.tr("\(a) 带球突破，过掉了 \(b)！","\(a) dribbles past \(b)!","\(a)がドリブル突破、\(b)をかわす！")}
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
                    Text(l.availability == nil
                         ? l.tr("公开名单 · 伤停未确认","Public squads · injuries and suspensions unconfirmed","公開名簿・けがと出場停止は未確認")
                         : l.tr("公开名单 · 按公开伤停名单排除缺阵球员","Public squads · absences from the published injury list","公開名簿・公開された負傷者リストを反映"))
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
    case lineup, instructions, details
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

/// One FM-style screen for in-match changes: the pitch on top, the bench below. Tap a
/// player, then tap another player on the pitch to swap their positions, or a substitute
/// to bring him on in that slot. Formation changes re-seat the planned eleven. Nothing
/// reaches the match until Confirm: position changes apply at once, substitutions at the
/// next stoppage (immediately at half-time).
struct MatchLineupView: View {
    @EnvironmentObject var l: LeagueStore
    @EnvironmentObject var matchDisplay: MatchDisplay
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo:.subheadline) private var formationButtonWidth:CGFloat=78
    let fixture: String
    private enum Pick: Equatable { case slot(Int), bench(String) }
    private struct LineupCommand: Encodable {
        let shape:String; let ids:[String?]; let layout:[[Double]]?
        enum CodingKeys:String,CodingKey {case shape,ids,layout}
        // null (not a missing key) tells the engine to return to the plain shape.
        func encode(to encoder:Encoder) throws {
            var c=encoder.container(keyedBy:CodingKeys.self)
            try c.encode(shape,forKey:.shape);try c.encode(ids,forKey:.ids);try c.encode(layout,forKey:.layout)
        }
    }
    @State private var shape=""
    @State private var layout:[[Double]]?
    @State private var ids:[String?]=[]
    @State private var base:[String?]=[]
    @State private var pairs:[SwapChoice]=[]
    @State private var picked:Pick?
    @State private var error=""
    @State private var fits:[Double?]=[]

    private var game:LiveGame?{
        guard let g=matchDisplay.game,g.fixture==fixture,l.canControl(g) else{return nil}
        return g
    }
    /// The live eleven as the formation sees it: an injury vacancy keeps the injured player's id.
    private func liveIDs(_ team:ActiveTeam)->[String?]{
        var ids=team.ids
        for (id,slot) in team.injuryVacancies ?? [:] where ids.indices.contains(slot) && ids[slot]==nil {ids[slot]=id}
        return ids
    }
    private func reset(_ team:ActiveTeam){
        shape=team.shape;layout=team.layout;ids=liveIDs(team);base=ids;pairs=[];picked=nil
    }
    private func player(_ id:String?,_ team:ActiveTeam)->ActivePlayer?{
        id.flatMap{id in team.players.first{$0.id==id}}
    }
    private func injuredVacancy(_ id:String?,_ team:ActiveTeam)->Bool{
        guard let id else{return false}
        return team.injuryVacancies?[id] != nil && !team.ids.contains(id)
    }
    private func incoming(_ id:String?)->Bool{ id.map{id in pairs.contains{$0.on==id}} ?? false }
    private func subsBlocked(_ team:ActiveTeam,_ g:LiveGame)->String?{
        if let status=substitutionStatus(team,g.phase,l){return status}
        if team.subs+pairs.count>=5{return l.tr("本场五个换人名额已用完。","All five substitutions have been used.","この試合の交代枠は使用済みです。")}
        return nil
    }
    private func bench(_ team:ActiveTeam)->[ActivePlayer]{
        team.players.filter{p in
            team.bench.contains(p.id) && !p.appeared && p.number != nil &&
            !["out","suspended"].contains(p.availability) && p.injury != "withdrawn" && (p.red ?? 0)==0
        }.sorted{($0.number ?? 100)<($1.number ?? 100)}
    }
    private var slots:[BoardSlot]{ l.board(shape,layout:layout) }
    private func changeCount(_ team:ActiveTeam)->Int{
        let moved=zip(committed,base).filter{$0 != $1}.count
        let dragged=shape==team.shape && layout != team.layout
        return pairs.count+(shape != team.shape ? 1:0)+(moved>0 ? max(1,moved/2):0)+(dragged ? 1:0)
    }
    private func moveSlot(_ index:Int,to point:[Double]){
        var next=layout ?? boardLayout(l.board(shape))
        guard next.indices.contains(index) else{return}
        next[index]=point;layout=next;error=""
    }
    private func dragSwap(_ a:Int,_ b:Int){
        error="";picked=nil
        guard a != 0 && b != 0 else{return}
        ids.swapAt(a,b)
    }
    /// The planned slots with each incoming substitute replaced by the player he will replace.
    private var committed:[String?]{
        ids.map{id in pairs.first{$0.on==id}?.off ?? id}
    }

    private func tapSlot(_ index:Int,_ team:ActiveTeam,_ g:LiveGame){
        error=""
        switch picked {
        case .slot(let other)?:
            if other==index {picked=nil;return}
            guard index != 0 && other != 0 else{
                error=l.tr("门将位置只能换上替补门将。","Only a substitute goalkeeper can take the goalkeeper's place.","GKの位置には控えGKしか入れません。")
                picked = .slot(index);return
            }
            ids.swapAt(index,other);picked=nil
        case .bench(let id)?:
            substitute(slot:index,with:id,team,g)
        case nil:
            picked = .slot(index)
        }
    }
    private func tapBench(_ id:String,_ team:ActiveTeam,_ g:LiveGame){
        error=""
        switch picked {
        case .slot(let index)?: substitute(slot:index,with:id,team,g)
        case .bench(id)?: picked=nil
        default: picked = .bench(id)
        }
    }
    private func substitute(slot index:Int,with id:String,_ team:ActiveTeam,_ g:LiveGame){
        picked=nil
        if let reason=subsBlocked(team,g),!incoming(ids[index]) {error=reason;return}
        guard let current=ids[index],let on=player(id,team) else{
            error=l.tr("罚下留下的空位不能用换人补上。","A sent-off player's place cannot be filled.","退場者の枠は交代で埋められません。");return
        }
        guard (index==0)==(on.role=="GK") else{
            error=index==0 ? l.tr("门将位置只能换上替补门将。","Only a substitute goalkeeper can take the goalkeeper's place.","GKの位置には控えGKしか入れません。")
                           : l.tr("替补门将只能换下门将。","A substitute goalkeeper can only replace the goalkeeper.","控えGKはGKとしか交代できません。")
            return
        }
        let numbers=Set(ids.enumerated().filter{$0.offset != index}.compactMap{player($0.element,team)?.number})
        guard let n=on.number,!numbers.contains(n) else{
            error=l.tr("场上已有同号球员。","A player with that number is already on the pitch.","同じ背番号の選手がピッチにいます。");return
        }
        if let i=pairs.firstIndex(where:{$0.on==current}) {
            pairs[i]=SwapChoice(off:pairs[i].off,on:id)
        }else{
            pairs.append(SwapChoice(off:current,on:id))
        }
        ids[index]=id
    }
    private func undo(_ pair:SwapChoice){
        if let i=ids.firstIndex(of:pair.on){ids[i]=pair.off}
        pairs.removeAll{$0.id==pair.id};error=""
    }
    private func setShape(_ new:String,_ team:ActiveTeam,_ g:LiveGame){
        error="";picked=nil
        guard new != shape else{return}
        // Earlier saved games change the formation around existing slot indices.
        if g.rulesVersion == 2 {
            let roles=Dictionary(uniqueKeysWithValues:team.players.map{($0.id,$0.role)})
            ids=l.reshape(shape,new,ids:ids,roles:roles,layout:layout)
        }
        shape=new;layout=nil
    }
    private func confirm(_ team:ActiveTeam){
        guard liveIDs(team)==base else{
            reset(team);error=l.tr("场上情况有变，请重新安排。","The lineup changed on the pitch. Please plan again.","ピッチ上の状況が変わりました。もう一度設定してください。");return
        }
        let moves=committed
        if shape != team.shape || moves != base || layout != team.layout {
            guard let value=try? LineupCommand(shape:shape,ids:moves,layout:layout).object(),l.command("lineup",value) else{
                error=l.message(l.notice);l.consumeMatchNotice();return
            }
        }
        if !pairs.isEmpty {
            guard l.command("sub",pairs.map(\.payload)) else{
                error=l.message(l.notice);l.consumeMatchNotice();return
            }
        }
        dismiss()
    }

    var body:some View{
        ScrollView{
            if let g=game{
                let team=g.teams[g.controlled]
                VStack(alignment:.leading,spacing:12){
                    header(team,g)
                    pitch(team,g)
                    hint(team)
                    formationPicker(team,g)
                    if !pairs.isEmpty {plannedSubs(team)}
                    benchList(team,g)
                    let off=team.players.filter{$0.appeared && !liveIDs(team).contains($0.id)}
                    if !off.isEmpty {
                        DisclosureGroup(l.tr("已离场","Off the pitch","退いた選手")){
                            ForEach(off){p in MatchPlayerRow(player:p)}
                        }.padding(.horizontal,14)
                    }
                }.padding(.vertical,10)
            }
        }
        .background(Color(.systemGroupedBackground))
        .safeAreaInset(edge:.bottom,spacing:0){
            if !error.isEmpty {Text(error).foregroundStyle(.red).font(.footnote).frame(maxWidth:.infinity).padding(8).background(.bar)}
        }
        .navigationTitle(l.tr("换人与换位","Subs & positions","交代・配置"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar{
            ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}
            ToolbarItem(placement:.confirmationAction){
                if let g=game{
                    let team=g.teams[g.controlled],count=changeCount(team)
                    Button(l.tr("确认","Confirm","確定")+(count==0 ? "":" (\(count))")){confirm(team)}
                        .disabled(count==0)
                        .accessibilityIdentifier("lineup.confirm")
                }
            }
        }
        .onChange(of:[shape]+ids.map{$0 ?? ""},initial:true){_,_ in
            guard let g=game,!ids.isEmpty else{fits=[];return}
            fits=l.positionFits(fixture,side:g.controlled,shape:shape,ids:ids,layout:layout)
        }
        .onChange(of:layout){_,_ in
            guard let g=game,!ids.isEmpty else{return}
            fits=l.positionFits(fixture,side:g.controlled,shape:shape,ids:ids,layout:layout)
        }
        .onChange(of:game.map{liveIDs($0.teams[$0.controlled])},initial:true){_,live in
            guard let live,let g=game else{return}
            if ids.isEmpty {reset(g.teams[g.controlled])}
            else if live != base {
                reset(g.teams[g.controlled])
                error=l.tr("场上情况有变，已重置安排。","The lineup changed on the pitch, so your plan was reset.","ピッチ上の状況が変わったため、設定をリセットしました。")
            }
        }
    }

    @ViewBuilder private func header(_ team:ActiveTeam,_ g:LiveGame)->some View{
        let subs=max(0,5-team.subs-pairs.count),windows=max(0,3-team.windows)
        VStack(alignment:.leading,spacing:3){
            Text(l.tr("剩余换人 \(subs)/5  ·  常规窗口 \(windows)/3","Subs left \(subs)/5  ·  Regular windows \(windows)/3","残り交代 \(subs)/5人  ·  通常の交代機会 \(windows)/3回"))
                .font(.subheadline.weight(.semibold).monospacedDigit())
            Text(substitutionStatus(team,g.phase,l) ?? (g.phase=="break"
                ? l.tr("中场调整立即生效，换人不占窗口。","Half-time changes are immediate; substitutions use no window.","ハーフタイムの変更は即時反映。交代機会の消費なし。")
                : l.tr("位置调整立即生效；换人在下一次死球执行，本批共用一个窗口。","Position changes apply at once; substitutions at the next stoppage, as one window.","ポジション変更は即時、交代は次のプレー停止時にまとめて行い交代機会を1回消費。")))
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(.trailing,34)
        .frame(maxWidth:.infinity,alignment:.leading)
        .overlay(alignment:.topTrailing){ HelpButton(topic:.matchChanges).labelStyle(.iconOnly).font(.title3) }
        .padding(.horizontal,14)
    }

    private func pitch(_ team:ActiveTeam,_ g:LiveGame)->some View{
        let board=slots
        return TacticsBoard(slots:board,
                            token:{slotToken($0,team,board)},
                            onTap:{i in tapSlot(i,team,g)},
                            onMove:{i,point in moveSlot(i,to:point)},
                            onSwap:{a,b in dragSwap(a,b)})
        .frame(height:470)
        .clipShape(RoundedRectangle(cornerRadius:12))
        .padding(.horizontal,12)
        .overlay(alignment:.topTrailing){
            if layout != nil {
                Button{layout=nil;error=""}label:{
                    Label(l.tr("复位站位","Reset positions","配置をリセット"),systemImage:"arrow.uturn.backward")
                        .font(.caption.weight(.semibold)).padding(.horizontal,9).padding(.vertical,6)
                        .background(.black.opacity(0.45),in:Capsule()).foregroundStyle(.white)
                }.buttonStyle(.plain).padding(.trailing,20).padding(.top,8)
                    .accessibilityIdentifier("lineup.resetPositions")
            }
        }
    }

    @ViewBuilder private func slotToken(_ slot:Int,_ team:ActiveTeam,_ board:[BoardSlot])->some View{
        let id=ids.indices.contains(slot) ? ids[slot]:nil
        let p=player(id,team),vacant=p==nil || injuredVacancy(id,team)
        let selected=picked == .slot(slot)
        let keeper=slot==0
        // Under half a percent is within the noise of the fitted curve, so it is not flagged.
        let flagged=fits.indices.contains(slot) ? fits[slot].flatMap{$0 >= 0.5 ? $0:nil}:nil
        let drop=vacant ? nil:flagged
        let pct=drop.map{String(format:"%.1f",$0)}
            VStack(spacing:2){
                if board.indices.contains(slot) {
                    Text(boardPositionName(board[slot],l:l))
                        .font(.system(size:9,weight:.bold)).foregroundStyle(Ink.leaf).lineLimit(1)
                }
                ZStack(alignment:.topTrailing){
                    Text(vacant ? "–":p?.number.map(String.init) ?? "–")
                        .font(.system(size:15,weight:.heavy,design:.rounded).monospacedDigit())
                        .foregroundStyle(vacant ? .white:keeper ? Color(hex:"674618"):Ink.forest)
                        .frame(width:38,height:38)
                        .background(Circle().fill(vacant ? Ink.forest:keeper ? Color(hex:"F6D27D"):.white))
                        .overlay(Circle().stroke(selected ? Ink.leaf:.white.opacity(vacant ? 0.8:0.9),style:StrokeStyle(lineWidth:selected ? 3.5:1.3,dash:vacant ? [3,2]:[])))
                        .shadow(color:.black.opacity(0.3),radius:1.5,y:1.5)
                    if incoming(id) {
                        Image(systemName:"arrow.up.circle.fill").font(.caption).foregroundStyle(Ink.leaf,Ink.green).offset(x:6,y:-4)
                    }else if (p?.red ?? 0)==0,(p?.yellow ?? 0)>0,!vacant {
                        RoundedRectangle(cornerRadius:1.5).fill(.yellow).frame(width:7,height:10).offset(x:3,y:-2)
                    }
                }
                Text(vacant ? (injuredVacancy(id,team) ? l.tr("伤退空位","Injury gap","負傷で空き"):l.tr("空位","Vacant","空き")) : shortName(p))
                    .font(.caption2.weight(.semibold)).lineLimit(2).minimumScaleFactor(0.6).multilineTextAlignment(.center)
                    .fixedSize(horizontal:false,vertical:true)
                    .foregroundStyle(.white).frame(maxWidth:78)
                    .padding(.horizontal,4).background(selected ? Ink.green:.black.opacity(0.35),in:Capsule())
                if let fitness=p?.fitness,!vacant {
                    Capsule().fill(.white.opacity(0.25)).frame(width:34,height:3)
                        .overlay(alignment:.leading){Capsule().fill(fitness>=70 ? Ink.leaf:fitness>=50 ? .yellow:.orange).frame(width:34*CGFloat(fitness)/100,height:3)}
                }
                if let pct {
                    Text(l.tr("非本位","Out of position","本職外")+" −\(pct)%")
                        .font(.system(size:9,weight:.semibold).monospacedDigit()).foregroundStyle(.orange)
                        .lineLimit(1).minimumScaleFactor(0.7)
                }
            }.frame(width:80).contentShape(Rectangle())
            .accessibilityLabel(Text(vacant ? l.tr("空位","Vacant position","空きポジション"):p.map{"#\($0.number ?? 0) \($0.name(l.language))"} ?? ""))
            .accessibilityValue(Text([board.indices.contains(slot) ? boardPositionName(board[slot],l:l):nil,pct.map{l.tr("非本位，能力下降 \($0)%","Out of position, ability −\($0)%","本職外、能力 −\($0)%")}].compactMap{$0}.joined(separator:", ")))
            .accessibilityAddTraits(selected ? .isSelected:[])
    }
    private func shortName(_ p:ActivePlayer?)->String{
        guard let p else{return ""}
        return pitchName(p.name(l.language),language:l.language)
    }

    @ViewBuilder private func hint(_ team:ActiveTeam)->some View{
        Group{
            switch picked {
            case .slot(let i)?:
                if let p=player(ids[i],team),!injuredVacancy(ids[i],team) {
                    MatchPlayerRow(player:p,keeperSlot:i==0).padding(.horizontal,14)
                        .background(Ink.green.opacity(0.1),in:RoundedRectangle(cornerRadius:10)).padding(.horizontal,12)
                }
                Text(l.tr("再点另一名场上球员互换位置，或点下面的替补把他换下。","Tap another player on the pitch to swap positions, or a substitute below to replace him.","ピッチ上の別の選手をタップで位置を入れ替え、下の控え選手をタップで交代。"))
            case .bench(let id)?:
                Text(l.tr("再点场上球员，让 \(player(id,team)?.name(l.language) ?? "") 替换他。","Now tap the player on the pitch that \(player(id,team)?.name(l.language) ?? "") replaces.","\(player(id,team)?.name(l.language) ?? "")と交代するピッチ上の選手をタップ。"))
            case nil:
                Text(l.tr("拖动球员到球场任意位置改变站位，拖到另一名球员身上互换；点选球员再点替补即可换人。","Drag a player anywhere on the pitch to move his position, or onto another player to swap them. Tap a player, then a substitute, to bring him on.","選手をドラッグして配置を自由に変更、別の選手に重ねると入れ替え。選手をタップしてから控え選手で交代。"))
            }
        }.font(.footnote).foregroundStyle(.secondary).padding(.horizontal,14)
    }

    private func formationPicker(_ team:ActiveTeam,_ g:LiveGame)->some View{
        VStack(alignment:.leading,spacing:6){
            Text(l.tr("阵型","Formation","フォーメーション")).font(.subheadline.weight(.semibold))
            ForEach(shapeGroups){group in
            Text(backLineName(group.backs,l:l)).font(.caption).foregroundStyle(.secondary).padding(.top,4)
            LazyVGrid(columns:[GridItem(.adaptive(minimum:formationButtonWidth),spacing:6)],spacing:6){
                ForEach(group.shapes,id:\.self){option in
                    let selected=option==shape
                    Button{setShape(option,team,g)}label:{
                        Text(option).font(.subheadline.weight(.semibold).monospacedDigit())
                            .frame(maxWidth:.infinity,minHeight:40)
                            .foregroundStyle(selected ? .white:Ink.forest)
                            .background(selected ? Ink.green:Ink.paper,in:RoundedRectangle(cornerRadius:9))
                    }.buttonStyle(.plain).accessibilityLabel(option)
                        .accessibilityAddTraits(selected ? .isSelected:[])
                }
            }
            }
        }.padding(.horizontal,14)
    }

    private func plannedSubs(_ team:ActiveTeam)->some View{
        VStack(alignment:.leading,spacing:8){
            Text(l.tr("本次换人","Planned substitutions","今回の交代")).font(.subheadline.weight(.semibold))
            ForEach(pairs){pair in
                HStack{
                    VStack(alignment:.leading,spacing:4){
                        Label(player(pair.on,team).map{"#\($0.number ?? 0) \($0.name(l.language))"} ?? "—",systemImage:"arrow.up.right").foregroundStyle(Ink.green)
                        Label(player(pair.off,team).map{"#\($0.number ?? 0) \($0.name(l.language))"} ?? "—",systemImage:"arrow.down.left").foregroundStyle(.secondary)
                    }.font(.subheadline)
                    Spacer()
                    Button{undo(pair)}label:{Image(systemName:"minus.circle").frame(minWidth:44,minHeight:44)}
                        .buttonStyle(.borderless)
                        .accessibilityLabel(Text(l.tr("撤回这组换人","Remove this change","この交代を取り消す")))
                }
            }
        }.padding(.horizontal,14)
    }

    private func benchList(_ team:ActiveTeam,_ g:LiveGame)->some View{
        let options=bench(team).filter{!incoming($0.id)}
        return VStack(alignment:.leading,spacing:4){
            Text(l.tr("替补席","Substitutes","ベンチ")).font(.subheadline.weight(.semibold))
            if options.isEmpty {
                Text(l.tr("没有可用的替补。","No substitutes available.","交代できる控え選手がいません。")).font(.footnote).foregroundStyle(.secondary)
            }
            ForEach(options){p in
                let selected=picked == .bench(p.id)
                Button{tapBench(p.id,team,g)}label:{
                    MatchPlayerRow(player:p).padding(.horizontal,8)
                        .background(selected ? Ink.green.opacity(0.15):Color(.secondarySystemGroupedBackground),in:RoundedRectangle(cornerRadius:9))
                        .overlay(RoundedRectangle(cornerRadius:9).stroke(selected ? Ink.green:.clear,lineWidth:2))
                }.buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected:[])
            }
        }.padding(.horizontal,14)
            .opacity(subsBlocked(team,g)==nil ? 1:0.55)
    }
}

/// FM-style tactics board: the pitch drawn to scale, attacking upwards, with one token per slot.
/// Drag a token to move its slot anywhere between the two boxes; drop it on another outfield
/// token to swap the two players. The goalkeeper's slot is fixed. Coordinates are the engine's
/// metres: x from the side's own goal line (bottom), y from its left touchline.
struct TacticsBoard<Token:View>:View {
    @EnvironmentObject private var l:LeagueStore
    let slots:[BoardSlot]
    var editable=true
    let token:(Int)->Token
    var onTap:((Int)->Void)?=nil
    let onMove:(Int,[Double])->Void
    let onSwap:(Int,Int)->Void
    @State private var dragging:Int?
    @State private var translation:CGSize = .zero

    static var bounds:(x:ClosedRange<Double>,y:ClosedRange<Double>){(12...90,2...66)}
    static func field(_ size:CGSize)->CGRect {CGRect(origin:.zero,size:size).insetBy(dx:10,dy:10)}
    static func point(_ x:Double,_ y:Double,in size:CGSize)->CGPoint {
        let f=field(size)
        return CGPoint(x:f.minX+f.width*CGFloat(y/68),y:f.minY+f.height*CGFloat(1-x/105))
    }
    static func metres(_ p:CGPoint,in size:CGSize)->[Double] {
        let f=field(size)
        let x=105*(1-Double((p.y-f.minY)/max(1,f.height))),y=68*Double((p.x-f.minX)/max(1,f.width))
        return [min(bounds.x.upperBound,max(bounds.x.lowerBound,x)),min(bounds.y.upperBound,max(bounds.y.lowerBound,y))]
    }

    var body:some View {
        GeometryReader{geo in
            let size=geo.size
            ZStack{
                VerticalPitch()
                if editable,dragging != nil {
                    // The band where outfield slots may stand.
                    let top=Self.point(Self.bounds.x.upperBound,Self.bounds.y.lowerBound,in:size)
                    let bottom=Self.point(Self.bounds.x.lowerBound,Self.bounds.y.upperBound,in:size)
                    Rectangle().strokeBorder(Ink.leaf.opacity(0.5),style:StrokeStyle(lineWidth:1,dash:[5,4]))
                        .frame(width:bottom.x-top.x,height:bottom.y-top.y)
                        .position(x:(top.x+bottom.x)/2,y:(top.y+bottom.y)/2)
                }
                ForEach(slots.indices,id:\.self){i in
                    let base=Self.point(slots[i].x,slots[i].y,in:size)
                    let moving=dragging==i
                    let at=moving ? CGPoint(x:base.x+translation.width,y:base.y+translation.height):base
                    tokenView(i,size:size,base:base)
                        .scaleEffect(moving ? 1.12:1)
                        .position(at)
                        .zIndex(moving ? 2:i==0 ? 0:1)
                }
            }
        }
        .accessibilityElement(children:.contain)
        .accessibilityLabel(l.tr("战术板","Tactics board","戦術ボード"))
    }

    @ViewBuilder private func tokenView(_ i:Int,size:CGSize,base:CGPoint)->some View {
        let content=token(i).contentShape(Rectangle())
            .onTapGesture{onTap?(i)}
            .accessibilityElement(children:.combine)
            .accessibilityAddTraits(onTap==nil ? []:.isButton)
            .accessibilityAction{onTap?(i)}
        if editable && i != 0 {
            content
                // Global space: the token follows the finger, so its own frame moves during the drag.
                .highPriorityGesture(DragGesture(minimumDistance:6,coordinateSpace:.global)
                    .onChanged{value in dragging=i;translation=value.translation}
                    .onEnded{value in
                        let drop=CGPoint(x:base.x+value.translation.width,y:base.y+value.translation.height)
                        dragging=nil;translation = .zero
                        if let target=swapTarget(for:i,at:drop,size:size) {onSwap(i,target)}
                        else {onMove(i,Self.metres(drop,in:size))}
                    })
                .accessibilityAction(named:Text(l.tr("向前移动","Move forward","前へ移動"))){nudge(i,dx:4,dy:0)}
                .accessibilityAction(named:Text(l.tr("向后移动","Move back","後ろへ移動"))){nudge(i,dx:-4,dy:0)}
                .accessibilityAction(named:Text(l.tr("向左移动","Move left","左へ移動"))){nudge(i,dx:0,dy:-4)}
                .accessibilityAction(named:Text(l.tr("向右移动","Move right","右へ移動"))){nudge(i,dx:0,dy:4)}
        }else{
            content
        }
    }
    /// The outfield token a dragged one was dropped on, if any.
    private func swapTarget(for i:Int,at drop:CGPoint,size:CGSize)->Int? {
        var best:Int?,bestDistance=CGFloat(24)
        for j in slots.indices where j != 0 && j != i {
            let p=Self.point(slots[j].x,slots[j].y,in:size)
            let d=hypot(p.x-drop.x,p.y-drop.y)
            if d<bestDistance {best=j;bestDistance=d}
        }
        return best
    }
    private func nudge(_ i:Int,dx:Double,dy:Double){
        let b=Self.bounds
        onMove(i,[min(b.x.upperBound,max(b.x.lowerBound,slots[i].x+dx)),min(b.y.upperBound,max(b.y.lowerBound,slots[i].y+dy))])
    }
}

@MainActor func backLineName(_ backs:Int,l:LeagueStore)->String {
    switch backs {
    case 3: return l.tr("三后卫","Back three","3バック")
    case 5: return l.tr("五后卫","Back five","5バック")
    default: return l.tr("四后卫","Back four","4バック")
    }
}
/// The position a slot plays, judged from where it stands (the engine's own reading of the board).
func boardPositionCode(_ slot:BoardSlot)->String {
    let width=abs(slot.y-34),left=slot.y<34
    switch slot.role {
    case "GK": return "GK"
    case "DF": return width>17 ? (slot.x>30 ? (left ? "LWB":"RWB"):(left ? "LB":"RB")):"CB"
    case "FW": return width>13 ? (left ? "LW":"RW"):"CF"
    default:
        if slot.x<45 {return width>20 ? (left ? "LM":"RM"):"DM"}
        if slot.x>62 {return width>17 ? (left ? "LW":"RW"):"AM"}
        return width>19 ? (left ? "LM":"RM"):"CM"
    }
}
@MainActor func boardPositionName(_ slot:BoardSlot,l:LeagueStore)->String {
    let code=boardPositionCode(slot)
    switch code {
    case "GK": return l.tr("门将","GK","GK")
    case "CB": return l.tr("中卫","CB","CB")
    case "LB": return l.tr("左后卫","LB","LSB")
    case "RB": return l.tr("右后卫","RB","RSB")
    case "LWB": return l.tr("左翼卫","LWB","LWB")
    case "RWB": return l.tr("右翼卫","RWB","RWB")
    case "DM": return l.tr("后腰","DM","DMF")
    case "CM": return l.tr("中场","CM","CMF")
    case "AM": return l.tr("前腰","AM","OMF")
    case "LM": return l.tr("左中场","LM","LMF")
    case "RM": return l.tr("右中场","RM","RMF")
    case "LW": return l.tr("左边锋","LW","LWG")
    case "RW": return l.tr("右边锋","RW","RWG")
    default: return l.tr("中锋","ST","CF")
    }
}
/// A layout to edit: the board as it stands, as eleven [x, y] points.
func boardLayout(_ slots:[BoardSlot])->[[Double]] { slots.map(\.point) }

/// A plain vertical pitch, attacking upwards, behind the lineup tokens.
struct VerticalPitch:View {
    var body:some View {
        Canvas{context,size in
            let stripes=10,band=size.height/CGFloat(stripes)
            for i in 0..<stripes {
                context.fill(Path(CGRect(x:0,y:CGFloat(i)*band,width:size.width,height:band+0.3)),
                             with:.color(i.isMultiple(of:2) ? Color(hex:"225E48"):Color(hex:"28694F")))
            }
            let field=CGRect(origin:.zero,size:size).insetBy(dx:10,dy:10)
            let line=GraphicsContext.Shading.color(.white.opacity(0.5))
            context.stroke(Path(field),with:line,lineWidth:1)
            var mid=Path();mid.move(to:CGPoint(x:field.minX,y:field.midY));mid.addLine(to:CGPoint(x:field.maxX,y:field.midY))
            context.stroke(mid,with:line,lineWidth:1)
            let r=field.width*0.14
            context.stroke(Path(ellipseIn:CGRect(x:field.midX-r,y:field.midY-r,width:2*r,height:2*r)),with:line,lineWidth:1)
            for top in [true,false] {
                for (w,d) in [(0.58,0.15),(0.27,0.055)] as [(CGFloat,CGFloat)] {
                    let box=CGRect(x:field.midX-w*field.width/2,y:top ? field.minY:field.maxY-d*field.height,width:w*field.width,height:d*field.height)
                    context.stroke(Path(box),with:line,lineWidth:1)
                }
            }
        }.background(Ink.forest)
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
        .navigationTitle(l.tr("战术","Tactics","戦術"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}
            ToolbarItem(placement:.confirmationAction){
                Button(l.tr("确认","Confirm","確定")){
                    if l.command("instructions",current.payload){dismiss()}else{error=l.message(l.notice);l.consumeMatchNotice()}
                }.disabled(draft==nil || draft==team?.instructions)
                    .accessibilityIdentifier("instructions.apply")
            }
        }
    }
    private func title(_ key:String)->String { InstructionText(l:l).title(key) }
    private func option(_ key:String,_ value:Int)->String { InstructionText(l:l).option(key,value) }
    private func effect(_ key:String,_ value:Int)->String { InstructionText(l:l).effect(key,value) }
}
/// Names and explanations of the team instructions, shared by the in-match panel and
/// the pre-match tactics on the lineup screen.
@MainActor struct InstructionText {
    let l: LeagueStore
    func title(_ key:String)->String {
        switch key {
        case "mentality": l.tr("心态","Mentality","メンタリティ")
        case "pressing": l.tr("逼抢","Pressing","プレス")
        case "tempo": l.tr("节奏","Tempo","テンポ")
        case "route": l.tr("进攻路线","Attacking route","攻撃ルート")
        case "delivery": l.tr("传中方式","Crossing style","クロスの種類")
        default: l.tr("宽度","Width","幅")
        }
    }
    func option(_ key:String,_ value:Int)->String {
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
    func effect(_ key:String,_ value:Int)->String {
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
