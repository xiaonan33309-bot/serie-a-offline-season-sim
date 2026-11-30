import SwiftUI

struct MatchRoom:View{
    @EnvironmentObject var l:LeagueStore
    @EnvironmentObject var matchDisplay:MatchDisplay
    @State private var panel: MatchPanel?
    @State private var confirmExit=false
    var body:some View{
        ScrollView{if let g=matchDisplay.game{VStack(alignment:.leading,spacing:15){
            HStack{Text(g.phase=="final" ? l.tr("全场结束","FULL TIME","試合終了"):g.phase=="break" ? l.tr("中场休息","HALF TIME","ハーフタイム"):l.tr("比赛进行中","LIVE MATCH","試合中")).font(.caption.monospaced().weight(.bold)).foregroundStyle(Ink.leaf);Spacer();Text(clock(g)).font(.headline.monospacedDigit()).foregroundStyle(.white)}
            HStack{if let c=l.club(g.teams[0].club){Crest(club:c);Text(c.id)};Spacer();Text("\(g.score[0]) : \(g.score[1])").font(.system(size:41,weight:.heavy,design:.rounded)).monospacedDigit();Spacer();if let c=l.club(g.teams[1].club){Text(c.id);Crest(club:c)}}.font(.headline).foregroundStyle(.white)
            MatchPresentation(game:g)
            if g.phase=="playing",let added=g.added {
                Label(l.tr("本半场至少补时 \(added/60) 分钟","At least \(added/60) minutes added this half","このハーフの追加時間は最低\(added/60)分"),systemImage:"timer").font(.subheadline.bold()).foregroundStyle(Ink.leaf)
            }
            HStack{Text(g.confirmed ? l.tr("当场球衣 · 门将预计配色","Match kits · estimated GK kits","試合ユニフォーム・GKは予測色"):l.tr("预计配色","Estimated kits","予測カラー"));Spacer();Text(g.half==1 ? "\(g.teams[0].club) →":"← \(g.teams[0].club)")}.font(.caption).foregroundStyle(.white.opacity(0.78))
            ForEach(g.teams.filter{$0.ids.compactMap{$0}.count<11},id:\.club){team in
                let n=team.ids.compactMap{$0}.count
                Text(l.tr("\(team.club) 场上 \(n) 人","\(team.club) · \(n) players on the pitch","\(team.club)・現在ピッチに\(n)人"))
                    .font(.caption.bold()).foregroundStyle(Ink.leaf)
            }
            MatchDataProvenance(game:g).font(.caption).tint(Ink.leaf).foregroundStyle(.white)
            if l.canControl(g) {
                HStack(spacing:12){
                    Button{panel = .tactics}label:{Label(l.tr("战术板","Tactics","戦術ボード"),systemImage:"rectangle.3.group").frame(maxWidth:.infinity,minHeight:32)}
                        .accessibilityIdentifier("match.tactics")
                    Button{panel = .substitutions}label:{Label(l.tr("换人","Substitute","選手交代"),systemImage:"arrow.left.arrow.right").frame(maxWidth:.infinity,minHeight:32)}
                        .accessibilityIdentifier("match.substitutions")
                }.buttonStyle(.borderedProminent).tint(Ink.green)
                if g.teams[g.controlled].pending{Text(l.tr("换人将在下次死球执行","Substitution queued for the next stoppage","次のプレー停止時に交代します")).font(.caption).foregroundStyle(Ink.leaf)}
            }
            if g.phase=="final"{NavigationLink{ReportView(sim:true,id:g.fixture)}label:{Label(l.tr("赛后统计","Match report","試合記録"),systemImage:"list.bullet.rectangle").foregroundStyle(Ink.leaf)}}
            Text(l.tr("文字解说","Commentary","実況")).font(.headline).foregroundStyle(.white).padding(.top,5)
            LazyVStack(alignment:.leading,spacing:12){
                ForEach(g.events){e in HStack(alignment:.firstTextBaseline,spacing:12){Text(e.stamp).font(.caption.monospacedDigit()).foregroundStyle(Ink.leaf).frame(minWidth:44,alignment:.leading);Text(matchCommentary(e,g,l)).font(.subheadline).foregroundStyle(.white);Spacer()}.padding(.vertical,4)}
            }
        }.padding(17)}}.background(Ink.forest).navigationTitle(l.tr("模拟比赛","Simulation","シミュレーション")).navigationBarTitleDisplayMode(.inline)
        .toolbar{ToolbarItem(placement:.topBarLeading){
            if let game=matchDisplay.game,l.canControl(game){
                Button(l.tr("退出比赛","Leave match","試合を退出")){confirmExit=true}
            }else{Button(l.tr("关闭","Close","閉じる")){l.leaveGame()}}
        }}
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
                    if entry == .tactics {TacticsView(fixture:g.fixture)}
                    else{SubstitutionView(fixture:g.fixture,standalone:true)}
                }.environmentObject(l)
            }
        }
        .onChange(of:matchDisplay.game.map{l.canControl($0)} ?? false){_,allowed in if !allowed{panel=nil}}
    }
    private func clock(_ g:LiveGame)->String{
        if g.phase=="final"{return "FT"}
        if g.phase=="break"{return "HT  "+String(format:"%02d:%02d",g.interval/60,g.interval%60)}
        let offset=g.half==1 ? 0:45
        if g.clock>=2700{return "\(45+offset)+"+String(format:"%d:%02d",(g.clock-2700)/60,(g.clock-2700)%60)}
        return String(format:"%02d:%02d",offset+g.clock/60,g.clock%60)
    }
}
@MainActor func matchCommentary(_ e:MatchEvent,_ g:LiveGame,_ l:LeagueStore)->String{
        func name(_ id:String?)->String{
            guard let id,let p=g.teams.lazy.compactMap({$0.players.first(where:{$0.id==id})}).first else{return ""}
            return p.commentaryName(l.language)
        }
        let a=name(e.a),b=name(e.b)
        if let header=e.headerCommentary(shooter:a,other:b,language:l.language){return header}
        switch e.kind{
        case "abandoned":return l.message("abandoned")
        case "penaltyAwarded":return l.tr("\(b) 在禁区内犯规，裁判判罚点球，\(a) 主罚。","\(b) concedes a penalty. \(a) steps up to take it.","\(b)がエリア内でファウル。PKのキッカーは\(a)。")
        case "goal":return b.isEmpty ? l.tr("\(a) 破门！","\(a) scores!","\(a)がゴール！"):l.tr("\(b) 助攻，\(a) 破门！","\(b) sets up \(a) for the goal!","\(b)のアシストから\(a)がゴール！")
        case "ownGoal":return l.tr("\(b) 传中，\(a) 将球碰入自家大门。","\(a) deflects \(b)’s cross into their own net.","\(b)のクロスが\(a)に当たりオウンゴール。")
        case "save":return l.tr("\(a) 射门，\(b) 扑出。","\(b) saves from \(a).","\(a)のシュートを\(b)がセーブ。")
        case "miss":return l.tr("\(a) 的射门偏出。","\(a) shoots wide.","\(a)のシュートは枠外。")
        case "pass":
            if e.move=="cross"{return l.tr("\(a) 从边路传中，\(b) 接球。","\(a) crosses from out wide to \(b).","\(a)のクロスを\(b)が受ける。")}
            if e.move=="long"{return l.tr("\(a) 一脚长传找到 \(b)。","\(a) finds \(b) with a long pass.","\(a)のロングパスが\(b)に通る。")}
            return l.tr("\(a) 传给 \(b)。","\(a) passes to \(b).","\(a)から\(b)へパス。")
        case "offside":return l.tr("\(b) 送出传球，\(a) 接球时被判越位。","\(a) is flagged offside on \(b)’s pass.","\(b)のパスを受けた\(a)がオフサイド。")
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
private enum MatchPanel: String, Identifiable {
    case tactics, substitutions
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

private struct TacticsView: View {
    @EnvironmentObject var l: LeagueStore
    @EnvironmentObject var matchDisplay: MatchDisplay
    @Environment(\.dismiss) private var dismiss
    let fixture: String

    var body: some View {
        List {
            if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game) {
                let team=game.teams[game.controlled]
                let opponent=game.teams[1-game.controlled]
                Section {
                    HStack{
                        if let club=l.club(team.club) {Crest(club:club,size:42)}
                        VStack(alignment:.leading) {
                            Text(l.club(team.club)?.name(l.language) ?? team.club).font(.headline)
                            Text(team.shape).font(.title2.bold().monospacedDigit())
                        }
                        Spacer()
                        VStack(alignment:.trailing){
                            Text(l.club(opponent.club)?.name(l.language) ?? opponent.club).font(.caption).foregroundStyle(.secondary)
                            Text(opponent.shape).font(.headline.monospacedDigit())
                        }
                    }
                    FormationBoard(shape:team.shape,numbers:team.ids.map{id in team.players.first{$0.id==id}?.number},color:team.kit)
                        .listRowInsets(EdgeInsets())
                }
                Section {
                    NavigationLink {MatchFormationView(fixture:fixture)} label: {
                        Label(l.tr("调整阵型","Change formation","フォーメーション変更"),systemImage:"rectangle.3.group")
                    }.accessibilityIdentifier("tactics.formation")
                    NavigationLink {SubstitutionView(fixture:fixture)} label: {
                        Label(l.tr("调整人员","Substitutions","選手交代"),systemImage:"arrow.left.arrow.right")
                    }
                }
                Section(l.tr("场上球员","On the pitch","出場中の選手")){
                    ForEach(team.ids.compactMap{id in team.players.first{$0.id==id}}) {player in
                        MatchPlayerRow(player:player,keeperSlot:team.ids.first.flatMap{$0}==player.id)
                    }
                }
                let off=team.players.filter{$0.appeared && !team.ids.contains($0.id)}
                if !off.isEmpty {
                    Section(l.tr("已离场","Off the pitch","ピッチを退いた選手")){
                        ForEach(off){player in MatchPlayerRow(player:player)}
                    }
                }
            }
        }
        .navigationTitle(l.tr("战术板","Tactics","戦術ボード"))
        .toolbar {ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}}
    }
}

private struct MatchFormationView: View {
    @EnvironmentObject var l: LeagueStore
    @EnvironmentObject var matchDisplay: MatchDisplay
    @Environment(\.dismiss) private var dismiss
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
                    LabeledContent(l.tr("当前阵型","Current formation","現在の布陣"),value:team.shape)
                    Picker(l.tr("预览阵型","Preview formation","布陣プレビュー"),selection:Binding(get:{selection.isEmpty ? team.shape:selection},set:{project($0,team:team)})){
                        ForEach(shapes,id:\.self){Text($0).tag($0)}
                    }.accessibilityIdentifier("formation.preview")
                    FormationBoard(shape:selection.isEmpty ? team.shape:selection,numbers:preview.map{id in team.players.first{$0.id==id}?.number},color:team.kit)
                        .listRowInsets(EdgeInsets())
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
            }
        }.safeAreaInset(edge:.bottom){
            if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game){
                VStack(alignment:.leading,spacing:8){
                    if !error.isEmpty {Text(error).foregroundStyle(.red).font(.footnote)}
                    Button{
                        if l.command("shape",selection){dismiss()}else{error=l.message(l.notice)}
                    }label:{Text(l.tr("应用阵型","Apply formation","布陣を適用")).frame(maxWidth:.infinity,minHeight:32)}
                        .buttonStyle(.borderedProminent).disabled(selection.isEmpty || selection==game.teams[game.controlled].shape)
                        .accessibilityIdentifier("formation.apply")
                }.padding().background(.bar)
            }
        }.navigationTitle(l.tr("调整阵型","Formation","フォーメーション"))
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
                Text(keeperSlot && player.role != "GK" ? l.tr("临时门将","Emergency goalkeeper","臨時GK")+" · "+role:role).font(.caption).foregroundStyle(.secondary)
                if let trait=player.playingTendency?.title(l.language) {
                    Text(trait).font(.caption).foregroundStyle(.secondary)
                }
                if let fitness=player.fitness {
                    let label=player.fitnessHistory == true
                        ? l.tr("预计体能","Est. condition","推定体力")
                        : l.tr("体能估算（仅本场）","Condition (this match only)","推定体力（今試合のみ）")
                    Text("\(label)  \(fitness)/100").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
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
        }.accessibilityElement(children:.combine)
    }
}

private struct SwapChoice: Identifiable {
    let off:String
    let on:String
    var id:String {off}
    var payload:[String:String]{["out":off,"in":on]}
}

private struct SubstitutionView: View {
    @EnvironmentObject var l:LeagueStore
    @EnvironmentObject var matchDisplay:MatchDisplay
    @Environment(\.dismiss) private var dismiss
    let fixture:String
    var standalone=false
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
                    LabeledContent(l.tr("剩余换人名额","Substitutes remaining","残り交代人数"),value:"\(max(0,5-team.subs)) / 5")
                    LabeledContent(l.tr("剩余常规窗口","Regular windows left","残りの通常交代機会"),value:"\(max(0,3-team.windows)) / 3")
                }footer:{
                    Text(status ?? (game.phase=="break" ? l.tr("中场换人立即生效，不占常规窗口。","Half-time changes take effect immediately and use no regular window.","ハーフタイムの交代は即時反映され、通常の交代機会を消費しません。"):l.tr("同批换人共用一个窗口，在下一次死球时执行。","Changes in this batch use one window at the next stoppage.","まとめた交代は次のプレー停止時に1回の機会として実施します。")))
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
                if status==nil && team.subs+pairs.count<5 {selections(team)}
                if !error.isEmpty {Text(error).foregroundStyle(.red)}
            }
        }
        .safeAreaInset(edge:.bottom){
            if let game=matchDisplay.game,game.fixture==fixture,l.canControl(game){
                let team=game.teams[game.controlled]
                Button{
                    if l.command("sub",pairs.map(\.payload)){dismiss()}else{error=l.message(l.notice)}
                }label:{Text(l.tr("确认换人","Confirm substitutions","交代を確定")+(pairs.isEmpty ? "":" (\(pairs.count))")).frame(maxWidth:.infinity,minHeight:32)}
                    .buttonStyle(.borderedProminent).disabled(!valid(team)||substitutionStatus(team,game.phase,l) != nil)
                    .accessibilityIdentifier("substitutions.confirm").padding().background(.bar)
            }
        }
        .navigationTitle(l.tr("换人","Substitutions","選手交代"))
        .toolbar{if standalone{ToolbarItem(placement:.cancellationAction){Button(l.tr("关闭","Close","閉じる")){dismiss()}}}}
    }
}

