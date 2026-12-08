import SwiftUI

struct TablesView: View {
    @EnvironmentObject private var l: LeagueStore
    @Environment(\.dynamicTypeSize) private var typeSize
    @SceneStorage("season.table.simulated") private var sim = false
    @SceneStorage("season.table.category") private var mode = 0
    @State private var expanded: String?
    @ScaledMetric(relativeTo: .subheadline) private var numberWidth: CGFloat = 29

    private var source: String { sim ? l.tr("模拟","Simulated","シミュレーション") : l.tr("真实","Real","実際") }
    private var categories: [String] {
        [l.tr("积分榜","Standings","順位表"), l.tr("射手榜","Goals","得点"), l.tr("助攻榜","Assists","アシスト")]
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Menu {
                    Picker(l.tr("榜单来源","Results","対象"),selection:$sim) {
                        Text(l.tr("真实","Real","実際")).tag(false)
                        Text(l.tr("模拟","Simulated","シミュレーション")).tag(true)
                    }.pickerStyle(.inline)
                    Picker(l.tr("项目","Category","項目"),selection:$mode) {
                        ForEach(categories.indices,id:\.self) { i in Text(categories[i]).tag(i) }
                    }.pickerStyle(.inline)
                } label: {
                    FilterLabel(title:source + " · " + categories[categories.indices.contains(mode) ? mode : 0])
                }
                Spacer(minLength: 2)
                if mode == 0 {
                    if !typeSize.isAccessibilitySize {
                        Text(l.tr("赛","P","試")).frame(width:numberWidth,alignment:.trailing)
                        Text(l.tr("净胜","GD","差")).frame(width:numberWidth,alignment:.trailing)
                    }
                    Text(l.tr("分","PTS","点")).frame(minWidth:numberWidth,alignment:.trailing)
                }
            }
            .font(.caption.weight(.bold)).foregroundStyle(Ink.quiet)
            .padding(.horizontal,16).background(Ink.paper)
            Divider()
            List {
                if mode == 0 {
                    Section {
                        ForEach(l.standings(sim)) { row in standing(row) }
                    } footer: {
                        Text(sim ? l.tr("已完成模拟的场次使用模拟比分，其余已完场比赛使用真实比分。","Completed simulations replace the real score for those fixtures. Other finished matches use their real scores.","シミュレーションが完了した試合はそのスコアを、ほかの終了済み試合は実際のスコアを使用します。") : l.usesOfficialTable ? l.tr("数据供应方公布的联赛排名。","League standings supplied by the data provider.","データ提供元のリーグ順位です。"):l.tr("按已收录的实际赛果计算，可能晚于官方榜。","Calculated from recorded results. Official standings may be newer.","収録済みの試合結果から集計。公式順位と異なる場合があります。"))
                    }
                } else {
                    Leaders(sim:sim,stat:mode == 1 ? "goals":"assists")
                }
            }
            .listStyle(.plain)
        }
        .onChange(of:sim) { _,_ in expanded=nil }
        .onChange(of:mode) { _,_ in expanded=nil }
    }

    private func standing(_ row: Standing) -> some View {
        let mine = row.club == l.clubID
        let club = l.club(row.club)
        let name = club?.name(l.language) ?? row.club
        return Button {
            expanded = expanded == row.club ? nil : row.club
        } label: {
            VStack(alignment:.leading,spacing:6) {
                HStack(spacing:6) {
                    Text(String(row.rank)).font(.caption.weight(.bold)).frame(minWidth:22,alignment:.leading)
                    if let club { Crest(club:club,size:22).accessibilityHidden(true) }
                    Text(name).fontWeight(mine ? .bold : .medium)
                    Spacer(minLength:2)
                    if !typeSize.isAccessibilitySize {
                        Text(value(row.gp)).frame(width:numberWidth,alignment:.trailing)
                        Text(value(row.gd)).frame(width:numberWidth,alignment:.trailing)
                    }
                    Text(value(row.pts)).bold().frame(minWidth:numberWidth,alignment:.trailing)
                }
                .accessibilityElement(children:.ignore)
                .accessibilityLabel(l.tr("第 \(row.rank) 名，\(name)","Rank \(row.rank), \(name)","\(row.rank)位、\(name)"))
                .accessibilityValue(l.tr("\(value(row.pts)) 积分","\(value(row.pts)) points","勝点\(value(row.pts))"))
                if expanded == row.club {
                    if typeSize.isAccessibilitySize {
                        Text(l.tr("场次 / 净胜球","Played / goal difference","試合 / 得失点差") + "   \(value(row.gp)) / \(value(row.gd))")
                    }
                    Text(l.tr("胜 / 平 / 负","W / D / L","勝 / 分 / 敗") + "   \(value(row.w)) / \(value(row.d)) / \(value(row.l))")
                    Text(l.tr("进球 / 失球","Goals for / against","得点 / 失点") + "   \(value(row.gf)) / \(value(row.ga))")
                    Text(l.tr("近五场","Last five","直近5試合") + "   " + (row.form.isEmpty ? "—" : row.form))
                }
            }
            .font(.subheadline.monospacedDigit())
            .foregroundStyle(mine ? Ink.green : Ink.black)
            .frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(l.tr("展开或收起详细统计","Show or hide team statistics","詳細成績を開閉"))
        .listRowInsets(EdgeInsets(top:2,leading:16,bottom:2,trailing:16))
        .listRowBackground(mine ? Ink.paper : Color.white)
    }

    private func value(_ n:Int?) -> String { n.map(String.init) ?? "—" }
}

private struct FilterLabel: View {
    let title:String
    var body:some View {
        HStack(spacing:6) {
            Text(title).multilineTextAlignment(.leading)
            Image(systemName:"chevron.down").font(.caption.weight(.bold)).accessibilityHidden(true)
        }
        .font(.subheadline.weight(.semibold)).foregroundStyle(Ink.green)
        .frame(minHeight:44).contentShape(Rectangle())
    }
}

struct ReplayLibrary: View {
    @EnvironmentObject private var league: LeagueStore
    @State private var chosenSource: Source?
    @State private var clubOnly = false
    private enum Source: Hashable { case simulated, real }
    private var source: Source { chosenSource ?? (league.saved.isEmpty ? .real : .simulated) }

    var body: some View {
        VStack(alignment:.leading,spacing:0) {
            Menu {
                Picker(league.tr("回放类型","Replay type","リプレイの種類"),
                       selection: Binding(get: { source }, set: { chosenSource = $0 })) {
                    Text(league.tr("我的模拟","My simulations","自分の試合")).tag(Source.simulated)
                    Text(league.tr("真实比赛","Real matches","実際の試合")).tag(Source.real)
                }.pickerStyle(.inline)
                if !league.clubID.isEmpty {
                    Toggle(league.tr("只看我的球队","My club only","担当クラブのみ"), isOn: $clubOnly)
                }
            } label: {
                let sourceName = source == .simulated
                    ? league.tr("我的模拟","My simulations","自分の試合")
                    : league.tr("真实比赛","Real matches","実際の試合")
                let scope = clubOnly ? (league.club(league.clubID)?.name(league.language) ?? league.clubID)
                    : league.tr("所有球队","All clubs","全クラブ")
                FilterLabel(title:sourceName + " · " + scope)
            }
            .padding(.horizontal,16).frame(maxWidth:.infinity,alignment:.leading).background(Ink.paper)
            Divider()
            List {
                switch source {
                case .simulated: simulations
                case .real: realMatches
                }
            }.listStyle(.plain)
        }
        .navigationTitle(league.tr("比赛回放","Replays","リプレイ"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func matchesClub(_ fixture: Fixture?) -> Bool {
        !clubOnly || fixture?.home == league.clubID || fixture?.away == league.clubID
    }

    @ViewBuilder private var simulations: some View {
        let fixtures = Dictionary((league.book?.fixtures ?? []).map { ($0.id,$0) }, uniquingKeysWith: { first, _ in first })
        let saved = league.saved.filter { matchesClub(fixtures[$0.id]) }
        if saved.isEmpty {
            empty
        } else {
            ForEach(saved) { game in
                NavigationLink { SavedMatchReplay(id: game.id) } label: {
                    if let fixture = fixtures[game.id] {
                        FixtureRow(f: simulatedFixture(fixture, score: game.score))
                    } else {
                        HStack {
                            Text(game.id); Spacer()
                            if game.score.count == 2 { Text("\(game.score[0]) – \(game.score[1])").monospacedDigit() }
                        }
                    }
                }
            }
        }
    }

    private func simulatedFixture(_ actual: Fixture, score: [Int]) -> Fixture {
        var fixture = actual
        fixture.score = score
        return fixture
    }

    @ViewBuilder private var realMatches: some View {
        let fixtures = (league.book?.fixtures ?? []).filter { matchesClub($0) && league.hasRealReplay($0) }
        let groups = Dictionary(grouping: fixtures, by: \.round)
        if groups.isEmpty {
            empty
        } else {
            ForEach(groups.keys.sorted(by: >), id: \.self) { round in
                Section(league.tr("第 \(round) 轮","Matchday \(round)","第\(round)節")) {
                    let games = (groups[round] ?? []).sorted {
                        ($0.day, $0.kickoff ?? 0, $0.id) > ($1.day, $1.kickoff ?? 0, $1.id)
                    }
                    ForEach(games) { fixture in
                        NavigationLink { RealMatchReplay(id: fixture.id) } label: { FixtureRow(f: fixture) }
                    }
                }
            }
        }
    }

    private var empty: some View {
        ContentUnavailableView {
            Label(league.tr("暂无回放","No replays yet","リプレイはまだありません"), systemImage: "play.rectangle")
        } description: {
            Text(source == .simulated
                 ? league.tr("完成一场模拟后，可以在这里重看。","Finish a simulation to watch it here.","シミュレーションを最後までプレイすると、ここで見返せます。")
                 : league.tr("已收录进球或红黄牌时间的完赛场次会显示在这里。","Completed matches appear here when a report includes timed goals or cards.","得点やカードの時刻が記録された終了済みの試合がここに表示されます。"))
        } actions: {
            if clubOnly {
                Button(league.tr("查看所有球队","Show all clubs","全クラブを表示")) { clubOnly = false }
            } else if source == .simulated {
                Button(league.tr("查看真实比赛","Browse real matches","実際の試合を見る")) { chosenSource = .real }
            }
        }
    }
}

private struct RealMatchReplay: View {
    @EnvironmentObject private var league: LeagueStore
    let id: String
    var body: some View {
        if let fixture = league.fixture(id), let timeline = league.realReplayTimeline(fixture) {
            MatchReplayPlayer(timeline: timeline)
        } else {
            ContentUnavailableView(league.tr("赛事记录不可用","Match events unavailable","試合記録を利用できません"),
                                   systemImage: "archivebox")
        }
    }
}
struct Leaders:View{
    @EnvironmentObject var l:LeagueStore
    let sim:Bool
    let stat:String
    var body:some View{
        let result=l.leaders(sim,stat:stat)
        Section{
            if result.isEmpty{Text(l.tr("暂无已收录的球员统计","No player totals available yet","集計できる選手記録はまだありません")).foregroundStyle(.secondary)}
            ForEach(result){r in HStack{Text(l.book?.players.first{$0.id==r.id}?.name(l.language) ?? r.name(l.language));Spacer();Text("\(r.count)").monospacedDigit().bold()}}
        }footer:{
            if let board=l.leaderboardSnapshot(sim,stat:stat) {
                let source=stat=="goals" ? "it.wikipedia.org":"hu.wikipedia.org"
                VStack(alignment:.leading,spacing:5){
                    Text(l.tr("已发布的领先球员截至 \(board.through)，另计本机收录的后续比赛记录。","Published leaders through \(board.through), plus available later match reports.","公開ランキングは \(board.through) 時点。以降は端末に記録された試合を加算します。"))
                    if let url=URL(string:"https://"+source+"/w/index.php?oldid="+String(board.revision)){Link("Wikipedia · "+board.through,destination:url)}
                }
            }else{Text(l.tr("按本机已收录的逐场球员统计累计。缺少球员记录的比赛暂未计入。","Totals include available individual match reports. Matches with missing player records are pending.","端末に保存した選手記録を集計します。個人記録のない試合は集計待ちです。"))}
        }
    }
}
struct ReportView:View{
    @EnvironmentObject var l:LeagueStore
    let sim:Bool
    let id:String
    @State private var expanded:String?
    @State private var archive:ReportIncidents?
    @State private var checkedArchive:String?
    @State private var reportDestination:ReportDestination?
    private enum ReportDestination:Hashable { case replay, commentary }
    var body:some View{
        let rows=l.report(sim,id)
        List{
            if let f=l.fixture(id){
                MatchScoreboard(home:l.club(f.home)?.name(l.language) ?? f.home,
                                away:l.club(f.away)?.name(l.language) ?? f.away,
                                score:sim ? l.saved.first{$0.id==id}?.score : f.score,
                                clock:sim || f.status=="final" ? "FT" : "—",state:l.tr("第 \(f.round) 轮","Matchday \(f.round)","第\(f.round)節")
                                     + " · " + (f.kickoff.map(l.language.kickoffLabel) ?? f.day))
                    .listRowInsets(EdgeInsets(top:4,leading:16,bottom:6,trailing:16))
                    .listRowSeparator(.hidden)
                if sim {
                    if rows.isEmpty {Text(l.tr("此存档没有球员统计。","No player statistics in this save.","このセーブには選手記録がありません。")).foregroundStyle(.secondary)}
                } else {
                    RealReportSummary(fixture:f,hasPlayerRows:!rows.isEmpty)
                }
                ForEach([f.home,f.away].filter{side in rows.contains{$0.club==side}},id:\.self){side in
                    Section(l.club(side)?.name(l.language) ?? side){
                        ForEach(rows.filter{$0.club==side}.sorted{($0.number ?? 100)<($1.number ?? 100)}){p in
                            DisclosureGroup(isExpanded:Binding(get:{expanded==p.club+p.id},set:{expanded=$0 ? p.club+p.id:nil})){
                                let incidents=archive?.byPlayer[p.id] ?? []
                                if p.appeared==false{Text(l.tr("未出场","Unused substitute","出場なし"))}
                                else if let started=p.started{Text(started ? l.tr("首发","Starter","先発"):l.tr("替补","Substitute","途中出場")).font(.caption)}
                                if p.started==false,let entered=p.entered,!incidents.contains(where:{$0.kind=="sub" && $0.b==p.id}){Text(l.tr("换入","On","出場")+"  \(entered/60)′")}
                                if let exited=p.exited,!incidents.contains(where:{$0.a==p.id && ($0.kind=="sub" || $0.kind=="red" || ($0.kind=="injury" && $0.reason != "continues"))}){Text(l.tr("离场","Off","退場・交代")+"  \(exited/60)′")}
                                if let archive {
                                    ForEach(incidents){event in
                                        HStack(alignment:.firstTextBaseline,spacing:8){
                                            Text(event.stamp).font(.caption.monospacedDigit())
                                            Text(matchCommentary(event,archive.game,l)).font(.footnote)
                                        }.accessibilityElement(children:.combine)
                                    }
                                }
                                if sim, let entry=p.fitnessAtEntry, let exit=p.fitnessAtExit {
                                    let label=p.fitnessHistory == true
                                        ? l.tr("预计体能（上场 → 离场）","Est. condition (on → off)","推定体力（出場 → 終了）")
                                        : l.tr("体能估算（仅本场）","Condition (this match only)","推定体力（今試合のみ）")
                                    LabeledContent(label,value:"\(entry) → \(exit) / 100")
                                }
                                ForEach(reportStatKeys(p.stats,simulated:sim),id:\.self){key in
                                    LabeledContent(l.statLabel(key),value:reportStatValue(p.stats[key],key:key,language:l.language))
                                        .font(.subheadline.monospacedDigit())
                                }
                            }label:{HStack{Text(p.number.map{"#\($0)"} ?? "—").font(.caption.monospacedDigit());Text(p.name(l.language));Spacer();Text(positionName(p.role,l:l)).font(.caption)}}
                        }
                    }
                }
            }
        }.listStyle(.plain)
            .navigationTitle(sim ? l.tr("模拟赛后统计","Simulated report","シミュレーション記録"):l.tr("真实赛后统计","Real match report","実際の試合記録"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.topBarTrailing) {
                    if sim {
                        Menu {
                            Button(l.tr("比赛回放","Match replay","試合リプレイ")) { reportDestination = .replay }
                            Button(l.tr("全场文字记录","Full commentary","全実況")) { reportDestination = .commentary }
                        } label: { Label(l.tr("回看比赛","Revisit match","試合を振り返る"),systemImage:"play.rectangle") }
                    } else if let f=l.fixture(id), l.hasRealReplay(f) {
                        NavigationLink { RealMatchReplay(id:id) } label: {
                            Label(l.tr("真实赛事回放","Real match event replay","実際の試合イベント再生"),systemImage:"play.rectangle")
                        }
                    }
                }
            }
            .navigationDestination(item:$reportDestination) { destination in
                switch destination {
                case .replay: SavedMatchReplay(id:id)
                case .commentary: ArchiveCommentary(id:id)
                }
            }
            .onChange(of:expanded,initial:true){_,player in
                guard sim,player != nil,checkedArchive != id else{return}
                checkedArchive=id
                archive=(try? l.archived(id)).map{ReportIncidents(game:$0.0,events:$0.1)}
            }
    }
}

private struct RealReportSummary:View {
    @EnvironmentObject private var l:LeagueStore
    let fixture:Fixture
    let hasPlayerRows:Bool

    var body:some View {
        let report=l.publicReport(fixture)
        let bookings=l.publicBookings(fixture)
        if let report {
            Section {
                if report.events.isEmpty {
                    Text(l.tr("双方均未进球","Neither team scored","両チーム無得点"))
                }
                ForEach(report.events.indices,id:\.self){index in goalRow(report.events[index])}
            } header: {
                Text(l.tr("进球记录","Goals","得点経過"))
            }
        }
        if let bookings {
            Section {
                ForEach(bookings.events.indices,id:\.self){index in bookingRow(bookings.events[index])}
            } header: {
                Text(l.tr("已记录的红黄牌","Recorded bookings","記録された警告・退場"))
            }
        }
        if !hasPlayerRows {
            Section {
                Text(report == nil && bookings == nil
                     ? l.tr("本机已有终场比分，尚未收录本场的球员明细。","The final score is saved. Individual match records are unavailable on this device.","最終スコアは保存済みです。この試合の選手記録はまだ収録されていません。")
                     : l.tr("逐人出场时间、射门和传球统计尚未收录。","Individual minutes, shot and pass totals are unavailable for this match.","この試合の選手別出場時間・シュート数・パス数は未収録です。"))
                    .font(.footnote).foregroundStyle(.secondary)
                DataChoiceButton(action:.refresh){Label(l.tr("更新比赛资料","Update match data","試合データを更新"),systemImage:"arrow.clockwise")}
                    .disabled(l.syncing)
            } header: { Text(l.tr("球员统计","Player statistics","選手成績")) }
        }
        if report?.sourceURL != nil || report?.officialURL != nil || bookings != nil {
            DisclosureGroup(l.tr("赛事资料来源","Match sources","試合データの出典")) {
                if let official=report?.officialURL {
                    Link(l.tr("查看官方赛报","Official match report","公式マッチレポート"),destination:official)
                }
                if let source=report?.sourceURL {
                    Link(l.tr("进球 · 维基百科贡献者 · CC BY-SA 4.0","Goals · Wikipedia contributors · CC BY-SA 4.0","得点 · Wikipedia 執筆者 · CC BY-SA 4.0"),destination:source)
                }
                if let bookings,let source=URL(string:"https://en.wikipedia.org/w/index.php?oldid=" + String(bookings.revision)) {
                    Link("Wikipedia · " + bookings.updated + " · CC BY-SA 4.0",destination:source)
                }
            }
        }
    }

    private func goalRow(_ goal:PublicGoal)->some View {
        let team=l.club(goal.club)?.name(l.language) ?? goal.club
        let description:String = switch goal.kind {
        case "ownGoal": l.tr("乌龙球 · \(team)得分","Own goal for \(team)","オウンゴール · \(team)の得点")
        case "penalty": l.tr("\(team) · 点球","\(team) · Penalty","\(team) · PK")
        default: team
        }
        return eventRow(playerID:goal.playerID,name:goal.player,minute:goal.minute,added:goal.added ?? 0,detail:description)
    }

    private func bookingRow(_ event:PublicBookingEvent)->some View {
        let team=l.club(event.club)?.name(l.language) ?? event.club
        let ruling=RecordedMatchAction(rawValue:event.type)?.title(l.language) ?? event.type
        return eventRow(playerID:event.playerID,name:event.name,minute:event.minute,added:event.added,detail:team+" · "+ruling)
    }

    private func eventRow(playerID:String?,name:String,minute:Int,added:Int,detail:String)->some View {
        let player=playerID.flatMap{id in l.book?.players.first{$0.id==id}}
        return RealReportEventRow(player:player,sourceName:name,language:l.language,minute:minute,added:added,detail:detail)
    }
}

struct RealReportEventRow:View {
    let player:Player?
    let sourceName:String
    let language:Language
    let minute,added:Int
    let detail:String

    var displayName:String {player?.name(language) ?? sourceName}
    var stamp:String {matchEventMinute(minute,added:added)}

    var body:some View {
        HStack(alignment:.firstTextBaseline,spacing:12){
            Text(stamp)
                .font(.subheadline.monospacedDigit().weight(.semibold)).foregroundStyle(Ink.green)
            VStack(alignment:.leading,spacing:3){
                Text(displayName).font(.body.weight(.medium))
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
        }.accessibilityElement(children:.combine)
    }
}

private func matchEventMinute(_ minute:Int,added:Int)->String {
    added>0 ? "\(minute)+\(added)′" : "\(minute)′"
}

private enum RecordedMatchAction:String {
    case goal, penalty, ownGoal, yellow, secondYellow, red
    var scoresGoal:Bool {
        switch self {
        case .goal, .penalty, .ownGoal: return true
        case .yellow, .red, .secondYellow: return false
        }
    }
    static func timed(_ kind:String, goal:Bool, club:String, minute:Int, added:Int,
                      in fixture:Fixture)->Self? {
        guard let action=Self(rawValue:kind), action.scoresGoal==goal,
              club==fixture.home || club==fixture.away,
              (1...90).contains(minute), (0...99).contains(added),
              added==0 || minute==45 || minute==90 else{return nil}
        return action
    }
    func title(_ language:Language)->String {
        switch self {
        case .goal: return language.text("进球","Goal","ゴール")
        case .penalty: return language.text("点球进球","Penalty goal","PK得点")
        case .ownGoal: return language.text("乌龙球","Own goal","オウンゴール")
        case .yellow: return language.text("黄牌","Yellow card","警告")
        case .secondYellow: return language.text("两黄罚下","Second yellow, sent off","警告2回で退場")
        case .red: return language.text("红牌罚下","Straight red","一発退場")
        }
    }
}

extension LeagueStore {
    func hasRealReplay(_ fixture:Fixture)->Bool {
        guard fixture.status=="final",fixture.score?.count==2 else{return false}
        if publicReport(fixture)?.events.contains(where:{e in
            RecordedMatchAction.timed(e.kind,goal:true,club:e.club,minute:e.minute,added:e.added ?? 0,in:fixture) != nil
        }) == true {return true}
        return publicBookings(fixture)?.events.contains(where:{e in
            RecordedMatchAction.timed(e.type,goal:false,club:e.club,minute:e.minute,added:e.added,in:fixture) != nil
        }) == true
    }
    func realReplayTimeline(_ fixture: Fixture) -> ReplayTimeline? {
        guard fixture.status == "final", let score = fixture.score, score.count == 2 else { return nil }
        typealias Incident = (minute: Int, added: Int, club: String, action: RecordedMatchAction, playerID: String?, name: String)
        let goals: [Incident] = (publicReport(fixture)?.events ?? []).compactMap { goal in
            guard let action = RecordedMatchAction.timed(goal.kind,goal:true,club:goal.club,
                                                        minute:goal.minute,added:goal.added ?? 0,in:fixture) else { return nil }
            return (goal.minute, goal.added ?? 0, goal.club, action, goal.playerID, goal.player)
        }
        let cards: [Incident] = (publicBookings(fixture)?.events ?? []).compactMap { card in
            guard let action = RecordedMatchAction.timed(card.type,goal:false,club:card.club,
                                                        minute:card.minute,added:card.added,in:fixture) else { return nil }
            return (card.minute, card.added, card.club, action, card.playerID, card.name)
        }
        let incidents = goals + cards
        guard !incidents.isEmpty else { return nil }

        // The public reports carry a minute and any added time; seconds are playback positions.
        let addedFirst = incidents.filter { $0.minute == 45 }.map { $0.added }.max() ?? 0
        let firstHalfEnd = (45 + addedFirst) * 60
        let secondHalfStart = firstHalfEnd + ReplayTimeline.interval
        let home = club(fixture.home)?.name(language) ?? fixture.home
        let away = club(fixture.away)?.name(language) ?? fixture.away
        let entries: [ReplayEntry] = incidents.map { event in
            let side = event.club == fixture.home ? 0 : 1
            let team = side == 0 ? home : away
            let player = event.playerID.flatMap { id in book?.players.first { $0.id == id }?.name(language) } ?? event.name
            let description = event.action == .ownGoal
                ? tr("乌龙球 · \(team)得分", "Own goal for \(team)", "オウンゴール · \(team)の得点")
                : team + " · " + event.action.title(language)
            let second = event.minute <= 45 ? (event.minute + event.added) * 60
                : secondHalfStart + (event.minute - 45 + event.added) * 60
            return ReplayEntry(second: second, stamp: matchEventMinute(event.minute, added: event.added),
                               text: description + " · " + player, kind: event.action.rawValue,
                               scoringSide: event.action.scoresGoal ? side : nil)
        }
        return ReplayTimeline(home: home, away: away, finalScore: score, firstHalfEnd: firstHalfEnd,
                              duration: max(secondHalfStart + 45 * 60, entries.map(\.second).max() ?? 0),
                              entries: entries, runningScoreKnown: true, source: .real)
    }
}

struct PlayerMatchHistoryEntry:Identifiable {
    struct Event {
        fileprivate let action:RecordedMatchAction
        let minute,added:Int
        func label(_ language:Language)->String {
            action.title(language) + " " + matchEventMinute(minute,added:added)
        }
    }
    let fixture:Fixture
    let appearance:ReportPlayer?
    let events:[Event]
    var id:String {fixture.id}
}

extension LeagueStore {
    func playerMatchHistory(_ player:Player,simulated:Bool)->[PlayerMatchHistoryEntry] {
        let rows=self.appearances(simulated,player.id)
        let ids=Set([player.id,player.qid].compactMap{$0})
        return (book?.fixtures ?? []).compactMap{ fixture -> PlayerMatchHistoryEntry? in
            let appearance=rows[fixture.id]
            var events:[PlayerMatchHistoryEntry.Event]=[]
            if !simulated,fixture.status=="final" {
                if let goals=publicReport(fixture) {
                    for goal in goals.events {
                        guard let id=goal.playerID,ids.contains(id),let action=RecordedMatchAction(rawValue:goal.kind) else{continue}
                        events.append(.init(action:action,minute:goal.minute,added:goal.added ?? 0))
                    }
                }
                if let bookings=publicBookings(fixture) {
                    for booking in bookings.events {
                        guard let id=booking.playerID,ids.contains(id),let action=RecordedMatchAction(rawValue:booking.type) else{continue}
                        events.append(.init(action:action,minute:booking.minute,added:booking.added))
                    }
                }
            }
            guard appearance != nil || !events.isEmpty else {return nil}
            events.sort{($0.minute,$0.added)<($1.minute,$1.added)}
            return PlayerMatchHistoryEntry(fixture:fixture,appearance:appearance,events:events)
        }.sorted { ($0.fixture.day,$0.fixture.round,$0.id)>($1.fixture.day,$1.fixture.round,$1.id) }
    }
}

private struct ReportIncidents {
    let game:LiveGame
    let byPlayer:[String:[MatchEvent]]
    init(game:LiveGame,events:[MatchEvent]){
        self.game=game
        var indexed:[String:[MatchEvent]]=[:]
        // Saved commentary is newest-first. Keep one dismissal line for the second caution.
        for event in events.reversed() where ["yellow","red","injury","sub"].contains(event.kind) {
            guard let id=event.a else{continue}
            if event.kind=="red",event.reason=="secondYellow",let prior=indexed[id]?.last,
               prior.kind=="yellow",prior.time==event.time,prior.half==event.half {
                indexed[id]?.removeLast()
            }
            indexed[id,default:[]].append(event)
            if event.kind=="sub",let replacement=event.b,replacement != id {
                indexed[replacement,default:[]].append(event)
            }
        }
        byPlayer=indexed
    }
}
let statKeys=["minutes","goals","assists","shots","onTarget","passes","completed","tackles","fouls","yellow","red","saves","interceptions","conceded","ownGoals","offsides"]
#if DEBUG
extension ReportView {
    init(sim: Bool, id: String, openedPlayer: ReportPlayer) {
        self.init(sim: sim, id: id)
        _expanded = State(initialValue: openedPlayer.club + openedPlayer.id)
    }
}
#endif
private let styleStatKeys=["dribbleAttempts","longPasses","crosses","keyPasses"]
private let simulationShotKeys=["headedShots","headedGoals","shotsAfterCross","simXG"]
func reportStatKeys(_ stats:[String:Double],simulated:Bool)->[String] {
    if !simulated {return (statKeys+styleStatKeys).filter{stats[$0] != nil}}
    let optionalKeys=styleStatKeys+simulationShotKeys+["injuries","injuryWithdrawals"]
    return statKeys+optionalKeys.filter{stats[$0] != nil}
}
func reportStatValue(_ value:Double?,key:String,language:Language)->String {
    guard let value else{return "—"}
    if key == "simXG" {
        return value.formatted(.number.precision(.fractionLength(2)).locale(language.locale))
    }
    return String(Int(value))
}
extension LeagueStore{
    func statLabel(_ key:String)->String{
        if key=="injuries"{return tr("本场模拟受伤","Simulated injuries","シミュレーション内の負傷")}
        if key=="injuryWithdrawals"{return tr("本场模拟伤退","Simulated injury withdrawals","シミュレーション内の負傷離脱")}
        let a=[["分钟","Minutes","出場時間"],["进球","Goals","得点"],["助攻","Assists","アシスト"],["射门","Shots","シュート"],["射正","On target","枠内"],["传球","Passes","パス"],["成功传球","Completed passes","パス成功"],["抢断","Tackles","タックル"],["犯规","Fouls","ファウル"],["黄牌","Yellow cards","警告"],["红牌","Red cards","退場"],["扑救","Saves","セーブ"]]
        if key=="interceptions"{return tr("拦截","Interceptions","インターセプト")}
        if key=="conceded"{return tr("失球","Goals conceded","失点")}
        if key=="ownGoals"{return tr("乌龙球","Own goals","オウンゴール")}
        if key=="offsides"{return tr("越位","Offsides","オフサイド")}
        if key=="dribbleAttempts"{return tr("过人尝试","Take-on attempts","ドリブル突破の試行")}
        if key=="longPasses"{return tr("长传尝试","Long passes attempted","ロングパスの試行")}
        if key=="crosses"{return tr("传中尝试","Crosses attempted","クロスの試行")}
        if key=="keyPasses"{return tr("关键传球","Key passes","キーパス")}
        if key=="headedShots"{return tr("头球射门","Headers attempted","ヘディングシュート")}
        if key=="headedGoals"{return tr("头球进球","Headed goals","ヘディング得点")}
        if key=="shotsAfterCross"{return tr("接传中射门","Shots from crosses","クロスからのシュート")}
        if key=="simXG"{return tr("模拟预期进球（xG）","Simulated expected goals (xG)","シミュレーションの期待得点（xG）")}
        guard let i=statKeys.firstIndex(of:key) else{return key};return tr(a[i][0],a[i][1],a[i][2])
    }
}
struct SettingsView:View{
    @EnvironmentObject var l:LeagueStore
    @AppStorage("showMatchdayNews") private var showNews = true
    @State private var token=""
    @State private var edit=false
    var body:some View{
        Form{
            Section{
                Picker(l.tr("语言","Language","言語"),selection:Binding(get:{l.language},set:{l.language($0)})){
                    Text(l.tr("跟随系统","System","システム")).tag(Language.system)
                    Text(verbatim:"简体中文").tag(Language.zh)
                    Text(verbatim:"繁體中文").tag(Language.zhHant)
                    Text("English").tag(Language.en);Text("日本語").tag(Language.ja)
                }
            }
            Section{
                AutoUpdateStatus()
                Toggle(l.tr("查看赛季新闻时更新","Refresh news when viewing Season news","シーズンニュースを開いたときに更新"),isOn:$showNews)
                DataChoiceButton(action:.refresh){
                    HStack { Text(l.tr("立即更新","Update now","今すぐ更新")); Spacer(); if l.syncing || l.autoUpdating { ProgressView() } }
                }.disabled(l.syncing || l.autoUpdating)
                DisclosureGroup(l.tr("同步记录","Sync details","同期履歴")) {
                    Text(l.sourceLabel())
                    if let channel=l.lastUpdateChannel {
                        LabeledContent(l.tr("最近更新来源","Last update source","直近の更新元"),value:channel.title(l.language))
                    }
                    DataUpdateLabel()
                }
            }header:{Text(l.tr("数据同步","Data sync","データ同期"))}footer:{
                Text(l.tr("App 每次打开时自动更新：比分和赛程最多每 10 分钟一次，名单和球员资料每天一次。","The app updates itself whenever it opens: scores and fixtures at most every 10 minutes, squads and player profiles once a day.","起動するたびに自動更新します。スコアと日程は最短10分ごと、名簿と選手情報は1日1回です。"))
            }
            Section{
                Button(l.hasProvider ? l.tr("更换 Sportmonks 令牌","Change Sportmonks token","Sportmonksトークンを変更"):l.tr("连接 Sportmonks","Connect Sportmonks","Sportmonksに接続")){edit=true}
                if l.hasProvider{Button(l.tr("断开连接","Disconnect","接続を解除"),role:.destructive){Task{await l.setToken("")}}}
            }header:{Text(l.tr("可选数据源","Optional data source","任意のデータ提供元"))}footer:{
                Text(l.tr("默认使用公开赛程和名单，游戏不按场收费。已有意甲数据权限的玩家可以连接 Sportmonks，补充伤停和球员统计。个人令牌保存在本机钥匙串。","Public fixtures and squads are included. The game charges no fee per simulation. If you have Sportmonks Serie A coverage, connect it for injury reports and player statistics. Your token stays in Keychain.","公開日程と選手名簿でプレイでき、試合ごとの料金はかかりません。セリエAを利用できるSportmonksアカウントがあれば、けがや選手成績を取得できます。トークンは端末のキーチェーンに保存されます。"))
            }
            DisclosureGroup(l.tr("本机球员 ID","Local player ID","端末内プレイヤーID")) {
                if let id=l.localPlayerID {
                    Text(id).font(.footnote.monospaced()).textSelection(.enabled)
                        .accessibilityLabel(l.tr("本机球员 ID","Local player ID","端末内プレイヤーID")+" "+id)
                } else {
                    Text(l.tr("本机身份暂不可用","Local identity temporarily unavailable","端末内IDを一時的に利用できません"))
                    Button(l.tr("重试","Retry","再試行")) { l.refreshLocalIdentity() }
                }
                Text(l.tr("无需登录。此 ID 仅在本机关联存档。","No sign-in required. This ID links saves on this device.","ログイン不要。このIDは端末内のセーブデータにのみ使用します。")).font(.footnote).foregroundStyle(.secondary)
            }
            Link(l.tr("隐私政策","Privacy Policy","プライバシーポリシー"),
                 destination:URL(string:"https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/blob/main/PRIVACY.md")!)
            NavigationLink(l.tr("数据与开源许可","Data & open-source notices","データ・ライセンス")){ScrollView{Text((try? Runtime.resource("Notices","txt")) ?? "").font(.footnote).textSelection(.enabled).padding()}.navigationTitle(l.tr("来源","Credits","出典"))}
        }.navigationTitle(l.tr("设置","Settings","設定")).navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented:$edit,onDismiss:{token=""}){NavigationStack{Form{
            SecureField(l.tr("个人访问令牌","Personal API token","個人APIトークン"),text:$token).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button(l.tr("保存令牌","Save token","トークンを保存")){let value=token;token="";edit=false;Task{await l.setToken(value)}}.disabled(token.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
        }.navigationTitle("Sportmonks").toolbar{ToolbarItem(placement:.cancellationAction){Button(l.tr("取消","Cancel","キャンセル")){edit=false}}}}.presentationDetents([.medium])}
    }
}
struct PlayerView:View{
    @EnvironmentObject var l:LeagueStore
    let p:Player
    @State private var sim=false
    var body:some View{
        let p=l.book?.players.first(where:{$0.id==self.p.id}) ?? self.p
        let history=l.playerMatchHistory(p,simulated:sim)
        let profile=l.profile(p)
        let fitness=l.fitness(p)
        List{
            Section{
                HStack(spacing:9) {
                    if let number=p.number { Text("#\(number)").font(.headline.monospacedDigit()).foregroundStyle(Ink.green) }
                    Text([positionName(p.role,l:l),l.health(p.availability),p.reason].compactMap{$0}.joined(separator:" · "))
                }.accessibilityElement(children:.combine)
                DisclosureGroup(l.tr("姓名、位置与伤停资料","Names, positions and availability","名前・ポジション・出場可否")) {
                    Text(p.en).font(.headline)
                    let chineseName = p.name(l.language.resolved == .zhHant ? .zhHant : .zh)
                    if chineseName != p.en { Text(chineseName) }
                    if let ja=p.ja{Text(ja)}
                    if ([Language.zh,.zhHant].contains(l.language.resolved) && chineseName == p.en) || (l.language.resolved == .ja && p.ja==nil) {Text(l.tr("本地译名待补","Local name pending","現地表記は更新待ち")).font(.caption)}
                    if let registered=p.providerPosition {
                        LabeledContent(l.tr("登记位置 · Sportmonks","Registered position · Sportmonks","登録ポジション · Sportmonks"),
                                       value:registered.name(l.language))
                    }
                    let positions=(p.positionEvidence ?? []).map{$0.name(l.language)}
                    if !positions.isEmpty {
                        LabeledContent(l.tr("已知位置 · Wikidata","Listed positions · Wikidata","記録上のポジション · Wikidata"),
                                       value:positions.joined(separator:" / "))
                    }
                    if let checked=p.availabilityUpdatedAt {
                        LabeledContent(l.tr("伤停核验于","Availability checked","出場可否の確認日時")){
                            Text(Date(timeIntervalSince1970:checked),format:.dateTime.month().day().hour().minute())
                        }.font(.caption).foregroundStyle(.secondary)
                    } else if !["available","out","suspended","doubtful"].contains(p.availability) {
                        Text(l.tr("公开名单没有确认该球员的伤病或停赛情况。","The public squad list does not confirm this player’s injury or suspension status.","公開名簿では、この選手のけが・出場停止の状況は確認できません。"))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Section(l.tr("真实赛季表现","Real season totals","実際のシーズン成績")){
                let keys=(statKeys+styleStatKeys).filter{p.stats[$0] != nil}
                let published=publishedTotals(for:p)
                if keys.isEmpty && published.isEmpty {
                    Text(l.tr("还没有本赛季的个人比赛统计。同步有覆盖的比赛数据后，可查看出场分钟、位置相关统计和能力估计。",
                              "No individual match statistics are available for this season yet. Synced match records can add playing time, position-specific totals and ability estimates.",
                              "今季の個人試合記録はまだありません。対象の試合データを同期すると、出場時間、ポジション別成績、推定能力を確認できます。"))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                ForEach(keys,id:\.self){key in LabeledContent(l.statLabel(key),value:String(Int(p.stats[key] ?? 0)))}
                ForEach(published,id:\.stat){total in
                    LabeledContent {
                        Text(String(total.count)).monospacedDigit()
                    } label: {
                        VStack(alignment:.leading,spacing:2) {
                            Text(l.statLabel(total.stat))
                            Text(l.tr("公开榜单截至 \(total.through)","Published table through \(total.through)","公開ランキング・\(total.through) 時点"))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if let ps=p.publicStats { publicSeason(ps) }
            biography(p,age:fitness?.ageYears)
            if p.stats["minutes"] != nil || !(profile?.traits ?? []).isEmpty {
                playingTraits(profile,role:p.role,minutes:p.stats["minutes"])
            }
            if fitness?.minutes7d != nil || fitness?.estimatedReadiness != nil || (p.recentAppearanceFixtures ?? 0)>0 {
                Section{
                    metric(l.tr("近 7 天已记录分钟","Recorded minutes in 7 days","直近7日間の記録済み出場時間"),fitness?.minutes7d)
                    metric(l.tr("距上次出场比赛开球（小时）","Hours since last appearance kicked off","前回出場のキックオフからの時間"),fitness?.hoursSinceKickoff,digits:1)
                    metric(l.tr("当前体能估计 · 0–100","Estimated readiness · 0–100","現在の推定コンディション · 0–100"),fitness?.estimatedReadiness)
                    if let expected=p.recentAppearanceFixtures,expected>0 {
                        LabeledContent(l.tr("有个人分钟的比赛","Matches with minutes recorded","個人の出場時間がある試合"),
                                       value:"\(fitness?.observedGames ?? 0) / \(expected)")
                    }
                } header: {
                    Text(l.tr("体能与恢复","Fitness and recovery","体力と回復"))
                } footer: {
                    Text(loadSource(p.recentAppearanceScope))
                }
            }
            if let a=profile?.attributes, [a.passing,a.finishing,a.ballWinning,a.goalkeeping].contains(where:{$0 != nil}) {
                Section{
                    metric(l.tr("传球","Passing","パス"),a.passing)
                    metric(l.tr("射门终结","Finishing","決定力"),a.finishing)
                    metric(l.tr("夺回球权","Ball winning","ボール奪取"),a.ballWinning)
                    metric(l.tr("守门","Goalkeeping","ゴールキーピング"),a.goalkeeping)
                } header: {
                    Text(l.tr("模拟能力估计 · 0–100","Estimated abilities · 0–100","推定能力 · 0–100"))
                } footer: {
                    if profile?.estimatedFrom != nil {
                        Text(l.tr("根据 Understat 公开数据估算：终结看进球与预期进球之差，传球看组织参与度，守门看少丢的球。抢断数据暂缺。","Estimated from Understat public data: finishing from goals against expected goals, passing from build-up involvement, goalkeeping from goals prevented. Tackling data is not available.","Understatの公開データから推定。決定力は得点と期待得点の差、パスはビルドアップ関与、GKは防いだ失点から。ボール奪取は未収録。"))
                    } else {
                        Text(l.tr("由本机根据真实比赛记录估算。","Estimated on this device from real match records.","実際の試合記録から端末で推定します。"))
                    }
                }
            }
            if let profile,[profile.dynamic.form,profile.dynamic.workload,profile.style.shooting,profile.style.discipline].contains(where:{$0 != nil}) {
                Section{
                    metric(l.tr("近期赛后评分 · 满分 10","Recent match rating · out of 10","直近の試合評価 · 10点満点"),profile.dynamic.form,digits:1)
                    metric(l.tr("近五场有记录的出场分钟","Recorded minutes · last five","直近5試合の記録済み出場時間"),profile.dynamic.workload)
                    metric(l.tr("每 90 分钟射门","Shots per 90","90分あたりのシュート"),profile.style.shooting,digits:1)
                    metric(l.tr("每 90 分钟犯规","Fouls per 90","90分あたりのファウル"),profile.style.discipline,digits:1)
                } header: {
                    Text(l.tr("状态与场上倾向","Form and playing tendencies","コンディションとプレー傾向"))
                } footer: {
                    Text(l.tr("数据源为 Sportmonks 真实比赛记录。评分按近期出场时间加权，射门和犯规来自赛场统计。","Ratings use recent playing time. Shots and fouls come from Sportmonks real match records.","出典はSportmonksの実際の試合記録。評価は直近の出場時間で重み付けし、シュートとファウルは試合での行動を示します。"))
                }
            }
            if let profile,let personality=profile.personality,
               personality.challenges != nil || (profile.traits == nil && personality.shotSelection != nil) {
                Section{
                    if profile.traits == nil,let shooting=personality.shotSelection {
                        LabeledContent(l.tr("起脚选择","Shot selection","シュートの選択"),value:tendency(shooting))
                    }
                    if let challenges=personality.challenges {
                        LabeledContent(l.tr("上抢时的犯规倾向","Foul tendency when challenging","守備時のファウル傾向"),value:tendency(challenges))
                    }
                } header: {
                    Text(l.tr("模拟比赛性格","Simulated playing personality","シミュレーションでのプレー傾向"))
                } footer: {
                    Text(l.tr("有至少 450 分钟真实出场和个人犯规记录后，模型估算上抢时的犯规倾向。","The model estimates foul tendency from recorded fouls and at least 450 minutes played.","出場時間450分以上で、記録されたファウル数から守備時の傾向を推定します。"))
                }
            }
            Section(l.tr("逐场记录","Match history","出場記録")){
                Picker("",selection:$sim){Text(l.tr("真实","Real","実際")).tag(false);Text(l.tr("模拟","Simulated","シミュレーション")).tag(true)}.pickerStyle(.segmented)
                if history.isEmpty{Text(l.tr("暂无已保存记录","No saved match records","保存された記録はありません")).foregroundStyle(.secondary)}
                ForEach(history){entry in
                    NavigationLink{ReportView(sim:sim,id:entry.id)}label:{
                        VStack(alignment:.leading,spacing:4){
                            HStack {
                                Text(entry.fixture.home + " – " + entry.fixture.away)
                                Spacer()
                                if let minutes=entry.appearance?.stats["minutes"] {
                                    Text(l.tr("出场 \(Int(minutes))′","\(Int(minutes)) min played","出場 \(Int(minutes))分")).font(.caption.monospacedDigit())
                                }
                            }
                            if !entry.events.isEmpty {
                                Text(entry.events.map{$0.label(l.language)}.joined(separator:" · "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }.listStyle(.plain).navigationTitle(p.name(l.language)).navigationBarTitleDisplayMode(.inline)
    }
    private var unknown:String {l.tr("未知","Unknown","不明")}
    private func publishedTotals(for player:Player)->[(stat:String,count:Int,through:String)] {
        ["goals","assists"].compactMap { stat in
            guard player.stats[stat] == nil, let board=l.book?.leaderboards?[stat],
                  let row=board.rows.first(where:{$0.id==player.id || $0.id==player.qid}) else {return nil}
            return (stat,row.count,board.through)
        }
    }
    private func biography(_ player:Player,age:Int?)->some View {
        let catalog=PlayerBiographies.bundled
        let entry=player.qid.flatMap{catalog?.byPlayer[$0]}
        let citizenships=player.countries?.citizenships ?? (entry?.citizenships ?? []).compactMap{catalog?.labels[$0]}
        let sporting=player.countries?.sportCountries ?? (entry?.sportCountries ?? []).compactMap{catalog?.labels[$0]}
        return Section {
            if let club=l.club(player.club) {
                LabeledContent(l.tr("俱乐部","Club","所属クラブ"),value:club.name(l.language))
            }
            if let number=player.number {
                LabeledContent(l.tr("球衣号码","Squad number","背番号"),value:String(number))
            }
            if let date=player.birthDate {
                let years=age.map{l.tr("（\($0) 岁）"," (age \($0))","（\($0)歳）")} ?? ""
                LabeledContent(l.tr("出生日期","Date of birth","生年月日"),value:date+years)
            }
            if let id=entry?.birthplace,let place=catalog?.labels[id] {
                LabeledContent(l.tr("出生地","Birthplace","出生地"),value:place.display(l.language))
            }
            if let cm=entry?.heightCm {
                LabeledContent(l.tr("身高","Height","身長"),value:"\(cm) cm")
            }
            if let foot=entry?.foot {
                let labels=["left":l.tr("左脚","Left","左足"),"right":l.tr("右脚","Right","右足"),"both":l.tr("双脚","Both","両足")]
                if let value=labels[foot] {
                    LabeledContent(l.tr("惯用脚","Preferred foot","利き足")) {
                        if let source=entry?.footSource,let url=URL(string:source) {
                            Link(value+" · AC Milan",destination:url)
                        } else { Text(value) }
                    }
                }
            }
            countryRow(l.tr("国籍","Citizenship","国籍"),citizenships)
            countryRow(l.tr("体育代表国家或地区","Country for sport","スポーツ代表国・地域"),sporting)
            if let nationality=player.providerNationality {
                countryRow(l.tr("登记国籍 · Sportmonks","Listed nationality · Sportmonks","登録国籍 · Sportmonks"),[nationality])
            }
        } header: {
            Text(l.tr("球员资料","Player details","選手プロフィール"))
        } footer: {
            if let qid=player.qid,entry != nil,let url=URL(string:"https://www.wikidata.org/wiki/"+qid) {
                Link(l.tr("查看 Wikidata 球员资料","View player on Wikidata","Wikidataで選手情報を確認"),destination:url)
            }
        }
    }
    private func playingTraits(_ profile:PlayerProfile?,role:String,minutes:Double?)->some View {
        let traits=(profile?.traits ?? []).filter{$0.title(l.language) != nil}
        let position=positionName(role,l:l)
        return Section{
            if traits.isEmpty {
                if let minutes,minutes.isFinite,minutes>=0 {
                    let sample=minutes.formatted(.number.precision(.fractionLength(0)).locale(l.language.locale))
                    let message=minutes<450
                        ? l.tr("已记录 \(sample) 分钟，满 450 分钟后可分析个人特点。",
                               "\(sample) minutes recorded. Playing traits need at least 450 minutes.",
                               "記録済みの出場時間は\(sample)分です。特徴の分析には450分以上必要です。")
                        : l.tr("已记录 \(sample) 分钟，尚缺可比较的个人动作统计或同位置参考。",
                               "\(sample) minutes recorded. Comparable action counts or positional references are still missing.",
                               "出場\(sample)分を記録。比較に必要な個人のプレー記録または同じポジションの基準値が不足しています。")
                    Text(message).font(.subheadline).foregroundStyle(.secondary)
                } else {
                    Text(l.tr("等待本赛季出场分钟和个人动作记录。","Awaiting this season’s minutes and action counts.","今季の出場時間とプレー記録の更新を待っています。"))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            } else {
                ForEach(traits){trait in
                    VStack(alignment:.leading,spacing:4){
                        Text(trait.title(l.language) ?? "").font(.subheadline.weight(.semibold))
                        let format=FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...2)).locale(l.language.locale)
                        let own=trait.rate.formatted(format),reference=trait.baseline.formatted(format)
                        let referenceLabel=trait.referenceLabel(l.language,position:position)
                        Text(l.tr("本人 \(own) · \(referenceLabel) \(reference) · 样本 \(trait.minutes) 分钟",
                                  "Player \(own) · \(referenceLabel) \(reference) · \(trait.minutes) min",
                                  "本人 \(own) · \(referenceLabel) \(reference) · 出場 \(trait.minutes)分"))
                            .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }.accessibilityElement(children:.combine)
                }
            }
        } header: {
            Text(l.tr("踢球特点 · 每 90 分钟","Playing traits · per 90 minutes","プレーの特徴 · 90分あたり"))
        } footer: {
            if !traits.isEmpty {
                Text(l.tr("本人和本季位置参考使用 Sportmonks 意甲统计。历史参考使用 Wyscout 的 2017/18 意甲比赛事件。",
                          "Player and current-season reference rates use Sportmonks Serie A records. Historical references use 2017/18 Serie A events from Wyscout.",
                          "本人および今季の基準値はSportmonksのセリエA記録、過去の基準値はWyscoutの2017/18セリエAの試合データに基づきます。"))
            }
        }
    }
    private func loadSource(_ scope:String?)->String {
        switch scope {
        case "club":
            return l.tr("按近 14 天可查询的俱乐部比赛估计。国家队比赛和缺失的出场分钟会使负荷被低估。","Based on available club matches over 14 days. International duties and missing minutes can add unobserved load.","直近14日間に取得できたクラブ戦から推定します。代表戦や出場記録の欠落により負荷を過小評価することがあります。")
        case "clubCache":
            return l.tr("使用意甲赛报与上次同步的俱乐部记录。杯赛、国家队和缺失分钟可能使负荷被低估。","Uses Serie A reports and previously synced club records. Cup matches, internationals and missing minutes may add load.","セリエAと前回同期したクラブ戦の記録を使用。カップ戦・代表戦や出場時間の欠落により負荷を過小評価することがあります。")
        default:
            return l.tr("当前仅依据可用的意甲赛报估计。杯赛、国家队和缺失分钟可能使负荷被低估。","Uses available Serie A reports. Cup matches, internationals and missing minutes may add load.","取得済みのセリエAの試合記録から推定します。カップ戦・代表戦や記録の欠落により負荷を過小評価することがあります。")
        }
    }
    private func tendency(_ value:String?)->String {
        switch value {
        case "proactive":return l.tr("积极起脚","Looks for the shot","積極的に狙う")
        case "balanced":return l.tr("均衡","Balanced","バランス型")
        case "selective":return l.tr("谨慎选点","Selective","好機を選ぶ")
        case "frequent":return l.tr("较易犯规","More prone to fouls","ファウルが多め")
        case "restrained":return l.tr("较少犯规","Less prone to fouls","ファウルが少なめ")
        default:return unknown
        }
    }
    @ViewBuilder private func countryRow(_ title:String,_ countries:[PlayerCountry])->some View {
        if !countries.isEmpty {
            LabeledContent(title,value:countries.map{$0.display(l.language)}.joined(separator:" / "))
        }
    }
    @ViewBuilder private func metric(_ title:String,_ value:Double?,digits:Int=0)->some View {
        if let value {
            LabeledContent(title,value:value.formatted(.number.precision(.fractionLength(digits)).locale(l.language.locale)))
        }
    }
}

extension PlayerView {
    @ViewBuilder func publicSeason(_ ps:PublicPlayerStats)->some View {
        Section {
            let rows:[(String,Double?,Int)]=[
                (l.tr("出场","Appearances","出場"),ps.games,0),(l.tr("出场分钟","Minutes","出場時間"),ps.minutes,0),
                (l.tr("进球","Goals","得点"),ps.goals,0),(l.tr("预期进球 xG","Expected goals (xG)","期待得点 xG"),ps.xG,2),
                (l.tr("助攻","Assists","アシスト"),ps.assists,0),(l.tr("预期助攻 xA","Expected assists (xA)","期待アシスト xA"),ps.xA,2),
                (l.tr("射门","Shots","シュート"),ps.shots,0),(l.tr("关键传球","Key passes","キーパス"),ps.keyPasses,0),
                (l.tr("黄牌","Yellow cards","警告"),ps.yellow,0),(l.tr("红牌","Red cards","退場"),ps.red,0)]
            ForEach(rows.indices,id:\.self){i in
                if let value=rows[i].1 {
                    LabeledContent(rows[i].0,value:value.formatted(.number.precision(.fractionLength(rows[i].2))))
                }
            }
            if let prevented=ps.goalsPrevented {
                LabeledContent(l.tr("比预期少丢球","Goals prevented","防いだ失点"),value:prevented.formatted(.number.precision(.fractionLength(1)).sign(strategy:.always())))
            }
        } header: {
            Text(l.tr("本赛季公开数据","Season data from public sources","今季の公開データ"))
        } footer: {
            Text(l.tr("来源：Understat，App 打开时自动更新。","Source: Understat, updated automatically when the app opens.","出典：Understat。アプリ起動時に自動更新。"))
        }
    }
}

