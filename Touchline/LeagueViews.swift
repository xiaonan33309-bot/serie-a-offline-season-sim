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
            + SeasonStat.allCases.map { $0.title(l) }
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
                    Color.clear.frame(width:12,height:1)
                }
            }
            .font(.caption.weight(.bold)).foregroundStyle(Ink.quiet)
            .padding(.horizontal,16).background(Ink.paper)
            Divider()
            List {
                if mode == 0 {
                    TipCard(.tablesExpand, text: l.tr("点任意球队展开胜平负、进失球和近五场；左上角切换真实/模拟和其他榜单。","Tap a club for W/D/L, goals and the last five. Use the filter at the top left for simulated results and other tables.","クラブをタップすると勝敗・得失点・直近5試合を表示。左上で実際/シミュレーションや他の表に切り替えます。"))
                        .listRowSeparator(.hidden)
                    Section {
                        let rows = l.standings(sim)
                        ForEach(rows) { row in
                            standing(row, zone: rows.count == 20 ? LeagueZone(rank: row.rank) : nil)
                            if expanded == row.club { standingDetail(row) }
                        }
                    } footer: {
                        VStack(alignment: .leading, spacing: 8) {
                            if l.standings(sim).count == 20 { LeagueZoneLegend() }
                            Text(sim ? l.tr("已完成模拟的场次使用模拟比分，其余已完场比赛使用真实比分。","Completed simulations replace the real score for those fixtures. Other finished matches use their real scores.","シミュレーションが完了した試合はそのスコアを、ほかの終了済み試合は実際のスコアを使用します。") : l.usesOfficialTable ? l.tr("数据供应方公布的联赛排名。","League standings supplied by the data provider.","データ提供元のリーグ順位です。"):l.tr("按已收录的实际赛果计算，可能晚于官方榜。","Calculated from recorded results. Official standings may be newer.","収録済みの試合結果から集計。公式順位と異なる場合があります。"))
                        }
                    }
                } else if mode <= 2 {
                    Leaders(sim:sim,stat:mode == 1 ? "goals":"assists")
                } else if SeasonStat.allCases.indices.contains(mode-3) {
                    SeasonStatLeaders(stat:SeasonStat.allCases[mode-3],simulated:sim)
                }
            }
            .listStyle(.plain)
            .refreshable { await l.pullToRefresh() }
        }
        .sensoryFeedback(.selection, trigger: expanded)
        .sensoryFeedback(.selection, trigger: mode)
        .onChange(of:sim) { _,_ in expanded=nil }
        .onChange(of:mode) { _,_ in expanded=nil }
    }

    private func standing(_ row: Standing, zone: LeagueZone?) -> some View {
        let mine = row.club == l.clubID
        let club = l.club(row.club)
        let name = club?.name(l.language) ?? row.club
        return Button {
            expanded = expanded == row.club ? nil : row.club
        } label: {
            VStack(alignment:.leading,spacing:6) {
                HStack(spacing:6) {
                    // Coloured edge for the European and relegation places, as league tables show them.
                    Capsule().fill(zone?.color ?? .clear).frame(width:3,height:22).accessibilityHidden(true)
                    Text(String(row.rank)).font(.caption.weight(.bold)).frame(minWidth:22,alignment:.leading)
                    if let club { Crest(club:club,size:22).accessibilityHidden(true) }
                    Text(name).fontWeight(mine ? .bold : .medium)
                    Spacer(minLength:2)
                    if !typeSize.isAccessibilitySize {
                        Text(value(row.gp)).frame(width:numberWidth,alignment:.trailing)
                        Text(value(row.gd)).frame(width:numberWidth,alignment:.trailing)
                    }
                    Text(value(row.pts)).bold().frame(minWidth:numberWidth,alignment:.trailing)
                    Image(systemName:expanded == row.club ? "chevron.up" : "chevron.down")
                        .font(.caption2.weight(.bold)).foregroundStyle(Ink.quiet.opacity(0.7)).frame(width:12)
                        .accessibilityHidden(true)
                }
                .accessibilityElement(children:.ignore)
                .accessibilityLabel(l.tr("第 \(row.rank) 名，\(name)","Rank \(row.rank), \(name)","\(row.rank)位、\(name)") + (zone.map { " · " + $0.title(l) } ?? ""))
                .accessibilityValue(l.tr("\(value(row.pts)) 积分","\(value(row.pts)) points","勝点\(value(row.pts))"))
            }
            .font(.subheadline.monospacedDigit())
            .foregroundStyle(mine ? Ink.green : Ink.black)
            .frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(l.tr("展开或收起详细统计","Show or hide team statistics","詳細成績を開閉"))
        .listRowInsets(EdgeInsets(top:2,leading:10,bottom:2,trailing:16))
        .listRowBackground(mine ? Ink.paper : Color.white)
    }

    /// The opened club: a compact stat strip, coloured form, the next fixture and a
    /// way into its squad, in place of plain text lines.
    @ViewBuilder private func standingDetail(_ row: Standing) -> some View {
        let next = l.upcomingFixtures(for: row.club, at: l.now).first
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 0) {
                detailCell(l.tr("赛","P","試"), value(row.gp))
                detailCell(l.tr("胜","W","勝"), value(row.w))
                detailCell(l.tr("平","D","分"), value(row.d))
                detailCell(l.tr("负","L","敗"), value(row.l))
                detailCell(l.tr("进/失","GF/GA","得/失"), "\(value(row.gf))/\(value(row.ga))")
                detailCell(l.tr("净胜","GD","差"), value(row.gd))
            }
            HStack(spacing: 8) {
                Text(l.tr("近五场","Last five","直近5試合")).font(.caption).foregroundStyle(Ink.quiet)
                if row.form.isEmpty { Text(verbatim: "—").font(.caption) } else { FormLetters(form: row.form, size: 18) }
                Spacer(minLength: 0)
            }
            if let next {
                let home = next.home == row.club
                let opponent = home ? next.away : next.home
                NavigationLink { FixtureView(id: next.id) } label: {
                    HStack(spacing: 8) {
                        Text(l.tr("下一场","Next","次戦")).font(.caption).foregroundStyle(Ink.quiet)
                        if let c = l.club(opponent) { Crest(club: c, size: 20) }
                        Text((home ? l.tr("主 · ","H · ","H · ") : l.tr("客 · ","A · ","A · ")) + (l.club(opponent)?.name(l.language) ?? opponent))
                            .font(.caption.weight(.semibold)).lineLimit(1)
                        Spacer(minLength: 4)
                        ForecastChip(fixture: next)
                        Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.quiet)
                    }.frame(minHeight: 40).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            if let club = l.club(row.club) {
                NavigationLink { RosterView(club: club) } label: {
                    HStack {
                        Label(l.tr("查看球队阵容","View squad","スカッドを見る"), systemImage: "person.3")
                        Spacer()
                        Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.quiet)
                    }.font(.subheadline.weight(.semibold)).foregroundStyle(Ink.green)
                        .frame(minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
        .foregroundStyle(Ink.black)
        .padding(.vertical, 6)
        .listRowInsets(EdgeInsets(top: 0, leading: 40, bottom: 4, trailing: 16))
        .listRowBackground(Ink.paper)
        .listRowSeparator(.hidden, edges: .top)
    }

    private func detailCell(_ title: String, _ text: String) -> some View {
        VStack(spacing: 2) {
            Text(text).font(.subheadline.weight(.bold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
            Text(title).font(.caption2).foregroundStyle(Ink.quiet).lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    private func value(_ n:Int?) -> String { n.map(String.init) ?? "—" }
}

/// The places a Serie A finish usually earns. Cup winners and extra UEFA places can
/// move the cut-offs, so the legend calls them the usual places.
enum LeagueZone: CaseIterable {
    case championsLeague, europaLeague, conferenceLeague, relegation
    init?(rank: Int) {
        switch rank {
        case 1...4: self = .championsLeague
        case 5: self = .europaLeague
        case 6: self = .conferenceLeague
        case 18...20: self = .relegation
        default: return nil
        }
    }
    var color: Color {
        switch self {
        case .championsLeague: return Color(hex: "2D5B8A")
        case .europaLeague: return Color(hex: "D9822B")
        case .conferenceLeague: return Color(hex: "2E9E7A")
        case .relegation: return Color(hex: "B23B3B")
        }
    }
    @MainActor func title(_ l: LeagueStore) -> String {
        switch self {
        case .championsLeague: return l.tr("欧冠","Champions League","CL")
        case .europaLeague: return l.tr("欧联","Europa League","EL")
        case .conferenceLeague: return l.tr("欧协联","Conference League","ECL")
        case .relegation: return l.tr("降级","Relegation","降格")
        }
    }
}

/// Key to the coloured edges of the league table.
struct LeagueZoneLegend: View {
    @EnvironmentObject private var l: LeagueStore
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { items }
                VStack(alignment: .leading, spacing: 4) { items }
            }
            Text(l.tr("按常规名额标注；杯赛冠军和欧足联额外名额可能改变分界。","Usual places. Cup winners and extra UEFA places can move the cut-offs.","通常の出場枠です。カップ優勝や追加枠で変わることがあります。"))
        }
        .font(.caption).foregroundStyle(Ink.quiet)
    }
    @ViewBuilder private var items: some View {
        ForEach(LeagueZone.allCases, id: \.self) { zone in
            HStack(spacing: 5) {
                Capsule().fill(zone.color).frame(width: 3, height: 12)
                Text(zone.title(l))
            }
        }
    }
}

private struct FilterLabel: View {
    let title:String
    var body:some View {
        HStack(spacing:6) {
            Image(systemName:"line.3.horizontal.decrease.circle").accessibilityHidden(true)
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
            ForEach(result){r in HStack{Text(l.player(r.id)?.name(l.language) ?? r.name(l.language));Spacer();Text("\(r.count)").monospacedDigit().bold()}}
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
    private var publishedRatings:[String:[String:Double]] {
        guard !sim,let fixture=l.fixture(id) else{return [:]}
        return l.realRatings(fixture)
    }
    var body:some View{
        let rows=l.report(sim,id)
        let published:[String:[String:Double]]=publishedRatings
        let ratings:[String:Double]=sim ? l.simulatedRatings(id) : published.values.reduce(into:[:]){all,side in all.merge(side){a,_ in a}}
        List{
            if let f=l.fixture(id){
                MatchScoreboard(home:l.club(f.home)?.name(l.language) ?? f.home,
                                away:l.club(f.away)?.name(l.language) ?? f.away,
                                score:sim ? l.saved.first{$0.id==id}?.score : f.score,
                                clock:sim || f.status=="final" ? "FT" : "—",state:l.tr("第 \(f.round) 轮","Matchday \(f.round)","第\(f.round)節")
                                     + " · " + (f.kickoff.map(l.language.kickoffLabel) ?? f.day))
                    .listRowInsets(EdgeInsets(top:4,leading:16,bottom:6,trailing:16))
                    .listRowSeparator(.hidden)
                if let best=l.bestRated(f,ratings:ratings,rows:rows,simulated:sim) {
                    Section(l.tr("本场最佳","Player of the match","マン・オブ・ザ・マッチ")){BestRatedRow(best:best)}
                }
                if sim {
                    if rows.isEmpty {Text(l.tr("此存档没有球员统计。","No player statistics in this save.","このセーブには選手記録がありません。")).foregroundStyle(.secondary)}
                } else {
                    RealReportSummary(fixture:f,hasPlayerRows:!rows.isEmpty,hasRatings:!ratings.isEmpty)
                    if rows.isEmpty {RealMatchRatings(fixture:f,ratings:published)}
                }
                if sim, let archive {
                    Section(l.tr("进球与红黄牌","Goals & cards","得点・警告・退場")){
                        MatchGoalsAndCards(game:archive.game,events:archive.keyEvents)
                    }
                } else if sim, checkedArchive==id, !rows.isEmpty {
                    // The match log is unavailable: name scorers and booked players from the report rows.
                    Section(l.tr("进球与红黄牌","Goals & cards","得点・警告・退場")){
                        ForEach(rows.filter{($0.stats["goals"] ?? 0)+($0.stats["ownGoals"] ?? 0)+($0.stats["yellow"] ?? 0)+($0.stats["red"] ?? 0)>0}){p in
                            HStack(alignment:.firstTextBaseline){
                                VStack(alignment:.leading,spacing:2){
                                    Text(p.name(l.language)).font(.subheadline.weight(.semibold))
                                    Text(l.club(p.club)?.name(l.language) ?? p.club).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text([("⚽",p.stats["goals"]),(l.tr("乌龙","OG","OG"),p.stats["ownGoals"]),("🟨",p.stats["yellow"]),("🟥",p.stats["red"])]
                                        .compactMap{(label:String,value:Double?)->String? in
                                            guard let value,value>0 else{return nil}
                                            return "\(label)×\(Int(value))"
                                        }.joined(separator:"  "))
                                    .font(.subheadline.monospacedDigit())
                            }
                        }
                    }
                }
                if rows.contains(where:{$0.club==f.home}) && rows.contains(where:{$0.club==f.away}) {
                    Section(l.tr("全场数据","Match stats","試合スタッツ")){
                        TeamStatsComparison(home:TeamTotals(rows.filter{$0.club==f.home}),away:TeamTotals(rows.filter{$0.club==f.away}),simulated:sim)
                    }
                    Section(l.tr("本场之最","Standout numbers","この試合のトップ")){
                        MatchStandouts(rows:rows).listRowInsets(EdgeInsets(top:6,leading:16,bottom:6,trailing:16))
                    }
                }
                ForEach([f.home,f.away].filter{side in rows.contains{$0.club==side}},id:\.self){side in
                    Section(l.club(side)?.name(l.language) ?? side){
                        ForEach(rows.filter{$0.club==side}.sorted{($0.number ?? 100)<($1.number ?? 100)}){p in
                            ReportPlayerLine(p:p,sim:sim,rating:ratings[p.id],archive:archive,expanded:$expanded)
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
            .onChange(of:expanded,initial:true){_,_ in
                // Loaded at once: the goals-and-cards summary and each player's incidents need it.
                guard sim,checkedArchive != id else{return}
                checkedArchive=id
                archive=(try? l.archived(id)).map{ReportIncidents(game:$0.0,events:$0.1)}
            }
    }
}

/// One player in a match report: the rating line, which opens to incidents and statistics.
private struct ReportPlayerLine:View {
    @EnvironmentObject private var l:LeagueStore
    let p:ReportPlayer
    let sim:Bool
    let rating:Double?
    let archive:ReportIncidents?
    @Binding var expanded:String?
    private var key:String {p.club+p.id}
    private var isExpanded:Binding<Bool> {
        Binding(get:{expanded==key},set:{open in expanded=open ? key:nil})
    }
    var body:some View {
        DisclosureGroup(isExpanded:isExpanded) {
            appearance
            incidentLines
            statistics
        } label:{
            RatedPlayerLabel(number:p.number,name:p.name(l.language),role:p.role,rating:rating)
        }
    }
    @ViewBuilder private var appearance:some View {
        let incidents=archive?.byPlayer[p.id] ?? []
        if p.appeared==false{Text(l.tr("未出场","Unused substitute","出場なし"))}
        else if let started=p.started{Text(started ? l.tr("首发","Starter","先発"):l.tr("替补","Substitute","途中出場")).font(.caption)}
        if p.started==false,let entered=p.entered,!incidents.contains(where:{$0.kind=="sub" && $0.b==p.id}){Text(l.tr("换入","On","出場")+"  \(entered/60)′")}
        if let exited=p.exited,!incidents.contains(where:{$0.a==p.id && ($0.kind=="sub" || $0.kind=="red" || ($0.kind=="injury" && $0.reason != "continues"))}){Text(l.tr("离场","Off","退場・交代")+"  \(exited/60)′")}
    }
    @ViewBuilder private var incidentLines:some View {
        let incidents=archive?.byPlayer[p.id] ?? []
        if let archive {
            ForEach(incidents){event in
                HStack(alignment:.firstTextBaseline,spacing:8){
                    Text(event.stamp).font(.caption.monospacedDigit())
                    Text(matchCommentary(event,archive.game,l)).font(.footnote)
                }.accessibilityElement(children:.combine)
            }
        }
    }
    @ViewBuilder private var statistics:some View {
        if sim, let entry=p.fitnessAtEntry, let exit=p.fitnessAtExit {
            let label=p.fitnessHistory == true
                ? l.tr("预计体能（上场 → 离场）","Est. condition (on → off)","推定体力（出場 → 終了）")
                : l.tr("体能估算（仅本场）","Condition (this match only)","推定体力（今試合のみ）")
            LabeledContent(label,value:"\(entry) → \(exit) / 100")
        }
        ForEach(reportStatKeys(p.stats,simulated:sim),id:\.self){stat in
            LabeledContent(l.statLabel(stat),value:reportStatValue(p.stats[stat],key:stat,language:l.language))
                .font(.subheadline.monospacedDigit())
        }
    }
}

private struct RealReportSummary:View {
    @EnvironmentObject private var l:LeagueStore
    let fixture:Fixture
    let hasPlayerRows:Bool
    let hasRatings:Bool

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
                Text(report == nil && bookings == nil && !hasRatings
                     ? l.tr("本机已有终场比分，尚未收录本场的球员明细。","The final score is saved. Individual match records are unavailable on this device.","最終スコアは保存済みです。この試合の選手記録はまだ収録されていません。")
                     : l.tr("逐人出场时间、射门和传球统计尚未收录。","Individual minutes, shot and pass totals are unavailable for this match.","この試合の選手別出場時間・シュート数・パス数は未収録です。"))
                    .font(.footnote).foregroundStyle(.secondary)
                if !hasRatings {
                    Text(l.tr("球员评分通常在赛后一天内更新。","Player ratings usually arrive within a day of the match.","選手採点は通常、試合後1日以内に更新されます。"))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                DataChoiceButton(action:.refresh){Label(l.tr("更新比赛资料","Update match data","試合データを更新"),systemImage:"arrow.clockwise")}
                    .disabled(l.syncing)
            } header: { Text(l.tr("球员统计","Player statistics","選手成績")) }
        }
        if report?.sourceURL != nil || report?.officialURL != nil || bookings != nil || hasRatings {
            DisclosureGroup(l.tr("赛事资料来源","Match sources","試合データの出典")) {
                if let official=report?.officialURL {
                    Link(l.tr("查看官方赛报","Official match report","公式マッチレポート"),destination:official)
                }
                if let source=report?.sourceURL {
                    Link(l.tr("进球 · 维基百科贡献者 · CC BY-SA 4.0","Goals · Wikipedia contributors · CC BY-SA 4.0","得点 · Wikipedia 執筆者 · CC BY-SA 4.0"),destination:source)
                }
                if hasRatings {
                    Text(l.tr("评分 · 由意大利媒体的赛后打分平均后换算","Ratings · converted from the average of Italian press marks","採点 · イタリアメディアの採点平均から換算"))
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
        let player=playerID.flatMap{l.player($0)}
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
            let player = event.playerID.flatMap { self.player($0)?.name(language) } ?? event.name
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
    var rating:Double?=nil
    var id:String {fixture.id}
}

extension LeagueStore {
    func playerMatchHistory(_ player:Player,simulated:Bool)->[PlayerMatchHistoryEntry] {
        let rows=self.appearances(simulated,player.id)
        let ids=Set([player.id,player.qid].compactMap{$0}),ratings=ratingHistory(player,simulated:simulated)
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
            guard appearance != nil || !events.isEmpty || ratings[fixture.id] != nil else {return nil}
            events.sort{($0.minute,$0.added)<($1.minute,$1.added)}
            return PlayerMatchHistoryEntry(fixture:fixture,appearance:appearance,events:events,rating:ratings[fixture.id])
        }.sorted { ($0.fixture.day,$0.fixture.round,$0.id)>($1.fixture.day,$1.fixture.round,$1.id) }
    }
}

private struct ReportIncidents {
    let game:LiveGame
    let byPlayer:[String:[MatchEvent]]
    /// Goals and cards, oldest first.
    let keyEvents:[MatchEvent]
    init(game:LiveGame,events:[MatchEvent]){
        self.game=game
        keyEvents=game.keyEvents ?? Array(events.reversed())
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
    let optionalKeys=styleStatKeys+simulationShotKeys+["clearances","aerialWon","claims","injuries","injuryWithdrawals"]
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
        if key=="clearances"{return tr("解围","Clearances","クリア")}
        if key=="aerialWon"{return tr("争顶成功","Aerial duels won","空中戦勝利")}
        if key=="claims"{return tr("出击摘高球","Crosses claimed","ハイボール処理")}
        if key=="concededOnPitch"{return tr("场上失球","Conceded on pitch","出場中の失点")}
        if key=="simXG"{return tr("模拟预期进球（xG）","Simulated expected goals (xG)","シミュレーションの期待得点（xG）")}
        guard let i=statKeys.firstIndex(of:key) else{return key};return tr(a[i][0],a[i][1],a[i][2])
    }
}
struct SettingsView:View{
    @EnvironmentObject var l:LeagueStore
    @AppStorage(Guide.onboardingKey) private var onboarded = false
    @State private var tipsRestored = false
    @State private var confirmDisconnect=false
    @State private var confirmReset=false
    var body:some View{
        Form{
            Section{
                Picker(l.tr("语言","Language","言語"),selection:Binding(get:{l.language},set:{l.language($0)})){
                    Text(l.tr("跟随系统","System","システム")).tag(Language.system)
                    ForEach(Language.allCases.filter{$0 != .system},id:\.self) { language in
                        Text(verbatim:language.nativeName).tag(language)
                    }
                }
            }
            Section{
                Button { onboarded=false } label: {
                    Label(l.tr("新手引导","Getting started guide","はじめてガイド"),systemImage:"graduationcap")
                }
                Button {
                    for tip in GuideTip.allCases { UserDefaults.standard.removeObject(forKey:tip.storageKey) }
                    tipsRestored=true
                } label: {
                    HStack {
                        Label(l.tr("重新显示操作提示","Show tips again","ヒントを再表示"),systemImage:"lightbulb")
                        Spacer()
                        if tipsRestored { Image(systemName:"checkmark").foregroundStyle(Ink.green) }
                    }
                }
            }header:{Text(l.tr("使用帮助","Help","ヘルプ"))}footer:{
                Text(l.tr("各页面右上角的 ? 按钮会说明这一页怎么操作。","The ? button at the top of each screen explains how that screen works.","各画面右上の ? ボタンでその画面の操作を説明します。"))
            }
            Section{
                AutoUpdateStatus()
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
                Text(l.tr("每天第一次打开 App 时自动同步一次比分、赛程、名单和球员资料；当天再打开不会重复同步。需要时可以下拉刷新或在这里手动更新。","The first time you open the app each day it syncs scores, fixtures, squads and player details once; later opens that day don't repeat it. Pull to refresh or update here any time.","毎日最初の起動時に、スコア・日程・名簿・選手情報を1回同期します。同じ日の再起動では繰り返しません。必要なときは引っ張って更新するか、ここで手動更新できます。"))
            }
            if l.hasProvider {
                // Connecting a paid source is no longer offered; an existing token can be removed.
                Section{
                    Button(l.tr("断开 Sportmonks","Disconnect Sportmonks","Sportmonksの接続を解除"),role:.destructive){confirmDisconnect=true}
                }
            }
            if l.simShareAvailable {
                Section{
                    Toggle(l.tr("分享模拟数据","Share simulation data","シミュレーションデータを共有"),
                           isOn:Binding(get:{l.simShare==true},set:{l.setSimShare($0)}))
                }footer:{
                    Text(l.tr("比赛结束后，把匿名的比赛记录（阵容、战术、换人、比分和球员数据）发送到本项目的公开 GitHub 仓库，用来改进比赛模型。不含设备编号或个人信息。","After each match, an anonymous match record (lineups, tactics, substitutions, score and player stats) is sent to this project's public GitHub repository to improve the match model. It contains no device identifier or personal information.","試合終了後、匿名の試合記録（先発、戦術、交代、スコア、選手成績）を本プロジェクトの公開GitHubリポジトリへ送り、試合モデルの改善に使います。端末IDや個人情報は含みません。"))
                }
            }
            Section{
                Button(role:.destructive){confirmReset=true}label:{
                    Label(l.tr("重开赛季存档","Restart season save","シーズンを最初から"),systemImage:"arrow.counterclockwise")
                }
            }footer:{
                Text(l.tr("删除所有模拟结果和未踢完的模拟，每场比赛都可以重新模拟一次。真实赛程、比分和你的首发不受影响。","Deletes every simulated result and unfinished simulation, so each fixture can be simulated once again. Real fixtures, scores and your lineups stay.","すべてのシミュレーション結果と途中の試合を削除し、各試合をもう一度シミュレーションできるようにします。実際の日程・スコアと先発は残ります。"))
            }
            Link(l.tr("隐私政策","Privacy Policy","プライバシーポリシー"),
                 destination:URL(string:"https://github.com/xiaonan33309-bot/serie-a-offline-season-sim/blob/main/PRIVACY.md")!)
            NavigationLink(l.tr("数据与开源许可","Data & open-source notices","データ・ライセンス")){ScrollView{Text((try? Runtime.resource("Notices","txt")) ?? "").font(.footnote).textSelection(.enabled).padding()}.navigationTitle(l.tr("来源","Credits","出典"))}
        }.navigationTitle(l.tr("设置","Settings","設定")).navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(l.tr("断开 Sportmonks？","Disconnect Sportmonks?","Sportmonksの接続を解除しますか？"),isPresented:$confirmDisconnect,titleVisibility:.visible){
            Button(l.tr("断开连接","Disconnect","接続を解除"),role:.destructive){Task{await l.setToken("")}}
            Button(l.tr("取消","Cancel","キャンセル"),role:.cancel){}
        }message:{
            Text(l.tr("本机钥匙串里的令牌会被删除，之后只用公开赛程和名单。","The token is removed from Keychain and the app uses public fixtures and squads only.","キーチェーンのトークンを削除し、以後は公開日程と名簿のみを使います。"))
        }
        .confirmationDialog(l.tr("重开赛季存档？","Restart the season save?","シーズンを最初からやり直しますか？"),isPresented:$confirmReset,titleVisibility:.visible){
            Button(l.tr("删除模拟并重开","Delete simulations and restart","削除してやり直す"),role:.destructive){l.resetSeason()}
            Button(l.tr("取消","Cancel","キャンセル"),role:.cancel){}
        }message:{
            Text(l.tr("所有模拟比分、模拟积分榜和模拟球员数据都会删除，不能恢复。","All simulated scores, the simulated table and simulated player stats are deleted. This cannot be undone.","シミュレーションのスコア・順位表・選手成績はすべて削除され、元に戻せません。"))
        }
    }
}
enum PositionGroup {
    case keeper, defender, midfielder, forward
    init(_ role:String) {
        switch role {
        case "GK": self = .keeper
        case "DF": self = .defender
        case "FW": self = .forward
        default: self = .midfielder
        }
    }
}

/// Totals of this save's simulated appearances for one player.
struct PlayerSeasonTotals {
    private(set) var apps=0, starts=0, cleanSheets=0, cleanSheetGames=0
    private(set) var stats:[String:Double]=[:]
    init(_ entries:[PlayerMatchHistoryEntry],keeper:Bool) {
        for entry in entries {
            guard let a=entry.appearance,let minutes=a.stats["minutes"],minutes>0 else {continue}
            apps+=1
            if a.started==true {starts+=1}
            for (key,value) in a.stats where value.isFinite {stats[key,default:0]+=value}
            // A clean sheet needs at least an hour on the pitch without conceding.
            if minutes>=60,let against=keeper ? a.stats["conceded"] : a.stats["concededOnPitch"] {
                cleanSheetGames+=1
                if against==0 {cleanSheets+=1}
            }
        }
    }
    var minutes:Double {stats["minutes"] ?? 0}
    subscript(_ key:String)->Double? {stats[key]}
    func per90(_ key:String)->Double? {
        guard let value=stats[key],minutes>0 else {return nil}
        return value*90/minutes
    }
    func ratio(_ part:String,_ whole:String)->Double? {
        guard let a=stats[part],let b=stats[whole],b>0 else {return nil}
        return a/b
    }
    func sum(_ keys:String...)->Double? {
        let values=keys.compactMap{stats[$0]}
        return values.isEmpty ? nil : values.reduce(0,+)
    }
}

struct PlayerStatRow:Identifiable {
    let label:String
    let value:String
    var id:String {label}
}

struct PlayerView:View{
    @EnvironmentObject var l:LeagueStore
    let p:Player
    @State private var sim=false
    /// Pages of the profile, as in a manager game, instead of one long scroll.
    private enum Page:Hashable { case overview, stats, ratings, matches }
    @State private var page:Page = .overview
    var body:some View{
        let p=l.book?.players.first(where:{$0.id==self.p.id}) ?? self.p
        let group=PositionGroup(p.role)
        let history=l.playerMatchHistory(p,simulated:sim)
        let simulated=PlayerSeasonTotals(sim ? history : l.playerMatchHistory(p,simulated:true),keeper:group == .keeper)
        let profile=l.profile(p)
        let fitness=l.fitness(p)
        List{
            Section{
                PlayerStarCard(model:PlayerCardModel(p,l:l,age:fitness?.ageYears))
                    .frame(maxWidth:.infinity).padding(.vertical,18)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
            Section{
                HStack(spacing:9) {
                    if let number=p.number { Text("#\(number)").font(.headline.monospacedDigit()).foregroundStyle(Ink.green) }
                    let status=l.squadStatus(l.currentSquad(p.club).first{$0.id==p.id} ?? p)
                    Text([positionName(p.role,l:l),status.text,p.reason].compactMap{$0}.joined(separator:" · "))
                }.accessibilityElement(children:.combine)
                let tiles=headlineTiles(p,group:group,simulated:simulated)
                if !tiles.isEmpty {
                    HStack(spacing:0) {
                        ForEach(tiles) { tile in
                            VStack(spacing:2) {
                                Text(tile.value).font(.title2.weight(.semibold).monospacedDigit()).foregroundStyle(Ink.forest)
                                Text(tile.label).font(.caption).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                            }.frame(maxWidth:.infinity)
                        }
                    }.padding(.vertical,4).accessibilityElement(children:.combine)
                }
                DisclosureGroup(l.tr("姓名与位置","Names and positions","名前・ポジション")) {
                    Text(p.en).font(.headline)
                    let chineseName = p.name(l.language.resolved == .zhHant ? .zhHant : .zh)
                    if chineseName != p.en { Text(chineseName) }
                    if let ja=p.ja{Text(ja)}
                    if let registered=p.providerPosition {
                        LabeledContent(l.tr("登记位置","Registered position","登録ポジション"),value:registered.name(l.language))
                    }
                    let positions=(p.positionEvidence ?? []).map{$0.name(l.language)}
                    if !positions.isEmpty {
                        LabeledContent(l.tr("可踢位置","Positions played","プレー可能ポジション"),value:positions.joined(separator:" / "))
                    }
                    if let checked=p.availabilityUpdatedAt {
                        LabeledContent(l.tr("伤停更新","Availability updated","出場可否の更新")){
                            Text(Date(timeIntervalSince1970:checked),format:.dateTime.month().day().hour().minute())
                        }.font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Section {
                Picker(l.tr("分页","Section","区分"),selection:$page){
                    Text(l.tr("概览","Overview","概要")).tag(Page.overview)
                    Text(l.tr("数据","Stats","データ")).tag(Page.stats)
                    Text(l.tr("能力","Ratings","能力")).tag(Page.ratings)
                    Text(l.tr("记录","Matches","記録")).tag(Page.matches)
                }.pickerStyle(.segmented).labelsHidden()
                    .accessibilityIdentifier("player.page")
                    .listRowSeparator(.hidden)
                if page == .overview {
                    TipCard(.playerTabs,text:l.tr("用上面的分页查看本赛季数据、能力评分和逐场记录。","Use the tabs above for season stats, ratings and match-by-match records.","上のタブで今季データ、能力評価、試合ごとの記録を切り替えます。"))
                        .listRowSeparator(.hidden)
                }
            }
            switch page {
            case .overview:
                biography(p,age:fitness?.ageYears)
                if fitness?.minutes7d != nil || fitness?.estimatedReadiness != nil {
                    Section(l.tr("体能与恢复","Fitness and recovery","体力と回復")){
                        metric(l.tr("当前体能 · 0–100","Readiness · 0–100","現在のコンディション · 0–100"),fitness?.estimatedReadiness)
                        metric(l.tr("近 7 天出场分钟","Minutes in last 7 days","直近7日間の出場時間"),fitness?.minutes7d)
                        metric(l.tr("距上次出场（小时）","Hours since last match","前回出場からの時間"),fitness?.hoursSinceKickoff,digits:0)
                    }
                }
            case .stats:
                realSeason(p,group:group)
                simulatedSeason(simulated,group:group)
                percentileSection(p.ratings?.profile?.percentiles,group:group)
                if simulated.apps==0 {
                    Section {
                        Text(l.tr("这名球员还没在你的存档里出场。踢几场模拟比赛后，这里会出现抢断、传球、射门等详细数据。","He has not played in your save yet. After a few simulated matches, detailed tackles, passing and shooting stats appear here.","このセーブではまだ出場していません。シミュレーションで出場すると、タックル、パス、シュートなどの詳細が表示されます。"))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            case .ratings:
                if let rating=p.ratings { playerRating(rating) } else if let profile { abilities(profile,group:group) }
                if let profile { formAndTendencies(profile,group:group) }
                playingTraits(profile,role:p.role,minutes:p.stats["minutes"])
            case .matches:
            Section(l.tr("逐场记录","Match history","出場記録")){
                Picker("",selection:$sim){Text(l.tr("真实","Real","実際")).tag(false);Text(l.tr("模拟","Simulated","シミュレーション")).tag(true)}.pickerStyle(.segmented)
                if history.isEmpty{Text(l.tr("暂无记录","No matches yet","記録はありません")).foregroundStyle(.secondary)}
                let rated=history.compactMap(\.rating)
                if !rated.isEmpty {
                    LabeledContent(l.tr("平均评分","Average rating","平均採点")){
                        MatchRatingBadge(value:rated.reduce(0,+)/Double(rated.count))
                    }
                }
                ForEach(history){entry in
                    NavigationLink{ReportView(sim:sim,id:entry.id)}label:{
                        VStack(alignment:.leading,spacing:4){
                            HStack {
                                Text(entry.fixture.home + " – " + entry.fixture.away)
                                Spacer()
                                if let minutes=entry.appearance?.stats["minutes"] {
                                    Text(l.tr("出场 \(Int(minutes))′","\(Int(minutes)) min played","出場 \(Int(minutes))分")).font(.caption.monospacedDigit())
                                }
                                if let rating=entry.rating {MatchRatingBadge(value:rating)}
                            }
                            let line=matchLine(entry,group:group)
                            if !line.isEmpty {
                                Text(line).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            }
        }.listStyle(.plain).navigationTitle(p.name(l.language)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) { HelpButton(topic:.player) }
            if p.ratings != nil {
                ToolbarItem(placement:.topBarTrailing) {
                    // Text, not an icon: "compare" is easy to miss as a glyph.
                    NavigationLink { PlayerCompareView(first:p) } label: {
                        Text(l.tr("对比","Compare","比較"))
                    }.accessibilityIdentifier("player.compare")
                }
            }
        }
    }
    private var unknown:String {l.tr("未知","Unknown","不明")}

    // MARK: Formatting
    private func count(_ value:Double?)->String? {
        value.map{ $0.formatted(.number.precision(.fractionLength(0)).locale(l.language.locale)) }
    }
    private func decimal(_ value:Double?,_ digits:Int=1)->String? {
        value.map{ $0.formatted(.number.precision(.fractionLength(digits)).locale(l.language.locale)) }
    }
    private func percent(_ value:Double?)->String? {
        value.map{ $0.formatted(.percent.precision(.fractionLength(0)).locale(l.language.locale)) }
    }
    private func rows(_ items:[(String,String?)])->[PlayerStatRow] {
        items.compactMap{ label,value in value.map{PlayerStatRow(label:label,value:$0)} }
    }
    @ViewBuilder private func statGroup(_ title:String,_ items:[PlayerStatRow])->some View {
        if !items.isEmpty {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(Ink.green).textCase(nil)
            ForEach(items){row in LabeledContent(row.label,value:row.value).monospacedDigit()}
        }
    }

    // MARK: Headline
    private func headlineTiles(_ p:Player,group:PositionGroup,simulated:PlayerSeasonTotals)->[PlayerStatRow] {
        let ps=p.publicStats
        let apps=ps?.games ?? (simulated.apps>0 ? Double(simulated.apps) : nil)
        let goals=ps?.goals ?? p.stats["goals"] ?? simulated["goals"]
        let assists=ps?.assists ?? p.stats["assists"] ?? simulated["assists"]
        var tiles:[(String,String?)]=[(l.tr("出场","Apps","出場"),count(apps))]
        switch group {
        case .keeper:
            let conceded=ps?.conceded ?? p.stats["conceded"] ?? simulated["conceded"]
            tiles.append((l.tr("失球","Conceded","失点"),count(conceded)))
            if simulated.cleanSheetGames>0 {
                tiles.append((l.tr("零封（模拟）","Clean sheets (sim)","無失点（シム）"),String(simulated.cleanSheets)))
            } else if let conceded,let games=apps,games>0 {
                tiles.append((l.tr("场均失球","Conceded / game","1試合平均失点"),decimal(conceded/games,2)))
            }
        case .defender:
            if simulated.apps>0 {
                tiles.append((l.tr("抢断+拦截（模拟）","Tkl+Int (sim)","タックル+インターセプト"),count(simulated.sum("tackles","interceptions"))))
                tiles.append((l.tr("解围（模拟）","Clearances (sim)","クリア（シム）"),count(simulated["clearances"])))
            } else {
                tiles.append((l.tr("进球","Goals","得点"),count(goals)))
                tiles.append((l.tr("助攻","Assists","アシスト"),count(assists)))
            }
        case .midfielder,.forward:
            tiles.append((l.tr("进球","Goals","得点"),count(goals)))
            tiles.append((l.tr("助攻","Assists","アシスト"),count(assists)))
        }
        let result=rows(tiles)
        return result.count>1 ? result : []
    }

    // MARK: Real season
    @ViewBuilder private func realSeason(_ p:Player,group:PositionGroup)->some View {
        let items=realRows(p,group:group)
        Section(l.tr("本赛季真实数据","This season (real)","今季の実データ")){
            if items.isEmpty {
                Text(l.tr("暂无本赛季出场数据","No appearances this season yet","今季の出場データはまだありません")).foregroundStyle(.secondary)
            }
            ForEach(items){row in LabeledContent(row.label,value:row.value).monospacedDigit()}
        }
    }
    private func realRows(_ p:Player,group:PositionGroup)->[PlayerStatRow] {
        let ps=p.publicStats,s=p.stats
        let games=ps?.games,minutes=s["minutes"] ?? ps.map{$0.minutes}
        let board={(stat:String)->Double? in
            guard let row=self.l.book?.leaderboards?[stat]?.rows.first(where:{$0.id==p.id || $0.id==p.qid}) else {return nil}
            return Double(row.count)
        }
        let goals=s["goals"] ?? ps?.goals ?? board("goals"),assists=s["assists"] ?? ps?.assists ?? board("assists")
        let per90={(value:Double?)->Double? in
            guard let value,let minutes,minutes>=90 else {return nil}
            return value*90/minutes
        }
        var items:[(String,String?)]=[
            (l.tr("出场","Appearances","出場"),count(games)),
            (l.tr("首发","Starts","先発"),count(ps?.starts)),
            (l.tr("出场分钟","Minutes","出場時間"),count(minutes)),
        ]
        switch group {
        case .keeper:
            let conceded=s["conceded"] ?? ps?.conceded
            items+=[
                (l.tr("失球","Goals conceded","失点"),count(conceded)),
                (l.tr("每 90 分钟失球","Conceded per 90","90分あたり失点"),decimal(per90(conceded),2)),
                (l.tr("扑救","Saves","セーブ"),count(s["saves"])),
                (l.tr("扑救成功率","Save percentage","セーブ率"),percent(s["saves"].flatMap{sv in conceded.flatMap{c in sv+c>0 ? sv/(sv+c) : nil}})),
                (l.tr("传球成功率","Pass accuracy","パス成功率"),percent(ratioOf(s["completed"],s["passes"]))),
                (l.tr("长传","Long passes","ロングパス"),count(s["longPasses"])),
            ]
        case .defender:
            items+=[
                (l.tr("抢断","Tackles","タックル"),count(s["tackles"])),
                (l.tr("拦截","Interceptions","インターセプト"),count(s["interceptions"])),
                (l.tr("球权回收","Recoveries","ボール回収"),count(s["recoveries"])),
                (l.tr("传球成功率","Pass accuracy","パス成功率"),percent(ratioOf(s["completed"],s["passes"]))),
                (l.tr("长传","Long passes","ロングパス"),count(s["longPasses"])),
                (l.tr("传中","Crosses","クロス"),count(s["crosses"])),
                (l.tr("进球","Goals","得点"),count(goals)),
                (l.tr("助攻","Assists","アシスト"),count(assists)),
                (l.tr("犯规","Fouls","ファウル"),count(s["fouls"])),
            ]
        case .midfielder:
            items+=[
                (l.tr("进球","Goals","得点"),count(goals)),
                (l.tr("助攻","Assists","アシスト"),count(assists)),
                (l.tr("每 90 分钟进球+助攻","Goals + assists per 90","90分あたり得点+アシスト"),decimal(per90(goals.map{$0+(assists ?? 0)}),2)),
                (l.tr("关键传球","Key passes","キーパス"),count(s["keyPasses"])),
                (l.tr("传球成功率","Pass accuracy","パス成功率"),percent(ratioOf(s["completed"],s["passes"]))),
                (l.tr("抢断","Tackles","タックル"),count(s["tackles"])),
                (l.tr("拦截","Interceptions","インターセプト"),count(s["interceptions"])),
                (l.tr("射门","Shots","シュート"),count(s["shots"])),
            ]
        case .forward:
            items+=[
                (l.tr("进球","Goals","得点"),count(goals)),
                (l.tr("助攻","Assists","アシスト"),count(assists)),
                (l.tr("每 90 分钟进球","Goals per 90","90分あたり得点"),decimal(per90(goals),2)),
                (l.tr("每球耗时（分钟）","Minutes per goal","1得点あたりの出場時間"),goals.flatMap{g in minutes.flatMap{m in g>0 ? count(m/g) : nil}}),
                (l.tr("射门","Shots","シュート"),count(s["shots"])),
                (l.tr("射正","Shots on target","枠内シュート"),count(s["onTarget"])),
                (l.tr("关键传球","Key passes","キーパス"),count(s["keyPasses"])),
                (l.tr("过人尝试","Take-ons","ドリブル突破"),count(s["dribbleAttempts"])),
                (l.tr("越位","Offsides","オフサイド"),count(s["offsides"])),
            ]
        }
        items+=[
            (l.tr("黄牌","Yellow cards","警告"),count(s["yellow"] ?? ps?.yellow)),
            (l.tr("红牌","Red cards","退場"),count(s["red"] ?? ps?.red)),
        ]
        return rows(items)
    }
    private func ratioOf(_ part:Double?,_ whole:Double?)->Double? {
        guard let part,let whole,whole>0 else {return nil}
        return part/whole
    }

    // MARK: Simulated season
    @ViewBuilder private func simulatedSeason(_ t:PlayerSeasonTotals,group:PositionGroup)->some View {
        if t.apps>0 {
            Section {
                statGroup(l.tr("出场","Playing time","出場"),rows([
                    (l.tr("出场 / 首发","Apps / starts","出場 / 先発"),"\(t.apps) / \(t.starts)"),
                    (l.tr("出场分钟","Minutes","出場時間"),count(t.minutes)),
                ]))
                ForEach(Array(simGroups(t,group:group).enumerated()),id:\.offset){_,item in
                    statGroup(item.0,item.1)
                }
                statGroup(l.tr("纪律","Discipline","規律"),rows([
                    (l.tr("犯规","Fouls","ファウル"),count(t["fouls"])),
                    (l.tr("黄牌","Yellow cards","警告"),count(t["yellow"])),
                    (l.tr("红牌","Red cards","退場"),count(t["red"])),
                ]))
            } header: {
                Text(l.tr("本存档模拟数据","This save (simulated)","このセーブのシミュレーション成績"))
            }
        }
    }
    private func simGroups(_ t:PlayerSeasonTotals,group:PositionGroup)->[(String,[PlayerStatRow])] {
        let cleanSheets:String?=t.cleanSheetGames>0 ? "\(t.cleanSheets)" : nil
        let passing=rows([
            (l.tr("传球（成功/尝试）","Passes (completed / attempted)","パス（成功 / 試行）"),t["passes"].map{"\(count(t["completed"]) ?? "0") / \(count($0) ?? "0")"}),
            (l.tr("传球成功率","Pass accuracy","パス成功率"),percent(t.ratio("completed","passes"))),
            (l.tr("长传","Long passes","ロングパス"),count(t["longPasses"])),
        ])
        let defending=rows([
            (l.tr("抢断","Tackles","タックル"),count(t["tackles"])),
            (l.tr("拦截","Interceptions","インターセプト"),count(t["interceptions"])),
            (l.tr("解围","Clearances","クリア"),count(t["clearances"])),
            (l.tr("争顶成功","Aerial duels won","空中戦勝利"),count(t["aerialWon"])),
            (l.tr("每 90 分钟抢断+拦截","Tackles + interceptions per 90","90分あたりタックル+インターセプト"),decimal(t.minutes>=90 ? t.sum("tackles","interceptions").map{$0*90/t.minutes} : nil)),
        ])
        let attacking=rows([
            (l.tr("进球","Goals","得点"),count(t["goals"])),
            (l.tr("助攻","Assists","アシスト"),count(t["assists"])),
            (l.tr("射门 / 射正","Shots / on target","シュート / 枠内"),t["shots"].map{"\(count($0) ?? "0") / \(count(t["onTarget"]) ?? "0")"}),
            (l.tr("关键传球","Key passes","キーパス"),count(t["keyPasses"])),
        ])
        switch group {
        case .keeper:
            let saves=t["saves"],conceded=t["conceded"]
            let rate=saves.flatMap{s in conceded.flatMap{c in s+c>0 ? s/(s+c) : nil}}
            return [
                (l.tr("门前","Goalkeeping","ゴールキーピング"),rows([
                    (l.tr("零封","Clean sheets","無失点試合"),cleanSheets),
                    (l.tr("失球","Goals conceded","失点"),count(conceded)),
                    (l.tr("每 90 分钟失球","Conceded per 90","90分あたり失点"),decimal(t.per90("conceded"),2)),
                    (l.tr("扑救","Saves","セーブ"),count(saves)),
                    (l.tr("扑救成功率","Save percentage","セーブ率"),percent(rate)),
                    (l.tr("出击摘高球","Crosses claimed","ハイボール処理"),count(t["claims"])),
                    (l.tr("禁区内解围","Clearances","クリア"),count(t["clearances"])),
                ])),
                (l.tr("出球","Distribution","配球"),passing),
            ]
        case .defender:
            return [
                (l.tr("防守","Defending","守備"),rows([(l.tr("场上零封","Clean sheets on pitch","出場中の無失点"),cleanSheets),
                    (l.tr("场上失球","Conceded on pitch","出場中の失点"),count(t["concededOnPitch"]))])+defending),
                (l.tr("出球","Build-up","ビルドアップ"),passing+rows([(l.tr("传中","Crosses","クロス"),count(t["crosses"]))])),
                (l.tr("进攻","Attacking","攻撃"),attacking),
            ]
        case .midfielder:
            return [
                (l.tr("组织","Passing","パス"),passing+rows([(l.tr("关键传球","Key passes","キーパス"),count(t["keyPasses"])),
                    (l.tr("传中","Crosses","クロス"),count(t["crosses"]))])),
                (l.tr("进攻","Attacking","攻撃"),rows([
                    (l.tr("进球","Goals","得点"),count(t["goals"])),
                    (l.tr("助攻","Assists","アシスト"),count(t["assists"])),
                    (l.tr("射门 / 射正","Shots / on target","シュート / 枠内"),t["shots"].map{"\(count($0) ?? "0") / \(count(t["onTarget"]) ?? "0")"}),
                    (l.tr("过人尝试","Take-ons","ドリブル突破"),count(t["dribbleAttempts"])),
                ])),
                (l.tr("防守","Defending","守備"),defending),
            ]
        case .forward:
            return [
                (l.tr("射门","Shooting","シュート"),rows([
                    (l.tr("进球","Goals","得点"),count(t["goals"])),
                    (l.tr("每 90 分钟进球","Goals per 90","90分あたり得点"),decimal(t.per90("goals"),2)),
                    (l.tr("射门 / 射正","Shots / on target","シュート / 枠内"),t["shots"].map{"\(count($0) ?? "0") / \(count(t["onTarget"]) ?? "0")"}),
                    (l.tr("射正率","Shot accuracy","枠内率"),percent(t.ratio("onTarget","shots"))),
                    (l.tr("转化率","Conversion","決定率"),percent(t.ratio("goals","shots"))),
                    (l.tr("预期进球（xG）","Expected goals (xG)","期待得点（xG）"),decimal(t["simXG"],2)),
                    (l.tr("头球射门 / 进球","Headers / headed goals","ヘディング / 得点"),t["headedShots"].map{"\(count($0) ?? "0") / \(count(t["headedGoals"]) ?? "0")"}),
                ])),
                (l.tr("创造","Creating","チャンスメイク"),rows([
                    (l.tr("助攻","Assists","アシスト"),count(t["assists"])),
                    (l.tr("关键传球","Key passes","キーパス"),count(t["keyPasses"])),
                    (l.tr("过人尝试","Take-ons","ドリブル突破"),count(t["dribbleAttempts"])),
                    (l.tr("传球成功率","Pass accuracy","パス成功率"),percent(t.ratio("completed","passes"))),
                    (l.tr("越位","Offsides","オフサイド"),count(t["offsides"])),
                ])),
            ]
        }
    }

    // MARK: Per-match summary
    private func matchLine(_ entry:PlayerMatchHistoryEntry,group:PositionGroup)->String {
        var parts:[String]=entry.events.map{$0.label(l.language)}
        guard let s=entry.appearance?.stats else {return parts.joined(separator:" · ")}
        func add(_ label:String,_ key:String,showZero:Bool=false) {
            if let v=s[key],v>0||showZero {parts.append("\(label) \(Int(v))")}
        }
        if entry.events.isEmpty {
            add(l.tr("进球","Goals","得点"),"goals")
            add(l.tr("助攻","Assists","アシスト"),"assists")
        }
        switch group {
        case .keeper:
            add(l.tr("扑救","Saves","セーブ"),"saves",showZero:true)
            add(l.tr("失球","Conceded","失点"),"conceded",showZero:true)
        case .defender:
            add(l.tr("抢断","Tkl","タックル"),"tackles")
            add(l.tr("拦截","Int","インターセプト"),"interceptions")
            add(l.tr("解围","Clr","クリア"),"clearances")
            add(l.tr("争顶","Aerials","空中戦"),"aerialWon")
        case .midfielder:
            if let passes=s["passes"],passes>0 {parts.append(l.tr("传球","Passes","パス")+" \(Int(s["completed"] ?? 0))/\(Int(passes))")}
            add(l.tr("关键传球","Key passes","キーパス"),"keyPasses")
            add(l.tr("抢断","Tkl","タックル"),"tackles")
        case .forward:
            if let shots=s["shots"],shots>0 {parts.append(l.tr("射门","Shots","シュート")+" \(Int(shots))（\(l.tr("射正","on target","枠内")) \(Int(s["onTarget"] ?? 0))）")}
            add(l.tr("关键传球","Key passes","キーパス"),"keyPasses")
        }
        if let y=s["yellow"],y>0,entry.events.isEmpty {parts.append(l.tr("黄牌","Yellow","警告"))}
        if let r=s["red"],r>0,entry.events.isEmpty {parts.append(l.tr("红牌","Red","退場"))}
        return parts.joined(separator:" · ")
    }

    // MARK: Profile sections
    /// Touchline's rating: overall out of 100 and detailed attributes. Attributes the
    /// public sources do not measure are estimates and carry "≈".
    @ViewBuilder private func playerRating(_ r:PlayerRating)->some View {
        let name=attributeNames(l)
        let groups:[(String,[String])] = r.group=="GK" ? [
            (l.tr("门将","Goalkeeping","GK"),["reflexes","diving","handling","oneOnOne","positioning"]),
            (l.tr("出击与出球","Sweeping and distribution","飛び出しと配球"),["aerial","commanding","sweeping","distribution","kicking"]),
            (l.tr("心理","Mental","メンタル"),["anticipation","decisions","concentration","discipline","experience"]),
            (l.tr("身体","Physical","フィジカル"),["agility","jumping"])] : [
            (l.tr("进攻","Attacking","攻撃"),["finishing","longShots","power","heading","offTheBall","dribbling","firstTouch","technique"]),
            (l.tr("组织","Playmaking","組み立て"),["passing","vision","crossing","longPassing"]),
            (l.tr("定位球","Set pieces","セットプレー"),["freeKicks","penalties"]),
            (l.tr("防守","Defending","守備"),["tackling","sliding","marking","interceptions","blocking","positioning","aerial"]),
            (l.tr("心理","Mental","メンタル"),["anticipation","decisions","concentration","workRate","bravery","discipline","experience"]),
            (l.tr("身体","Physical","フィジカル"),["pace","acceleration","agility","balance","jumping","strength","stamina","naturalFitness","recovery"])]
        let measured=Set(r.measured ?? [])
        Section{
            HStack(alignment:.firstTextBaseline,spacing:10) {
                Text(String(r.overall)).font(.system(size:44,weight:.bold).monospacedDigit()).foregroundStyle(Ink.forest)
                Text(l.tr("总评","Overall","総合")).font(.headline).foregroundStyle(Ink.green)
                if r.captain == true {
                    Text((r.captainEstimated == true ? "≈ " : "")+l.tr("队长","Captain","キャプテン"))
                        .font(.caption.weight(.bold)).padding(.horizontal,8).padding(.vertical,3)
                        .background(Ink.green.opacity(0.15),in:Capsule()).foregroundStyle(Ink.forest)
                }
            }.accessibilityElement(children:.combine)
            ForEach(groups,id:\.0){item in
                Text(item.0).font(.caption.weight(.semibold)).foregroundStyle(Ink.green)
                ForEach(item.1.filter{r.attrs[$0] != nil},id:\.self){key in
                    let value=r.attrs[key] ?? 0
                    LabeledContent(name[key] ?? key){
                        HStack(spacing:8) {
                            ProgressView(value:Double(value),total:100).tint(value>=80 ? Ink.green : Ink.quiet).frame(width:72)
                            Text((measured.contains(key) ? "" : "≈")+String(value)).monospacedDigit().frame(minWidth:34,alignment:.trailing)
                        }
                    }
                }
            }
            if let tags=r.specialties, !tags.isEmpty {
                LabeledContent(l.tr("擅长","Strengths","得意")){
                    Text(tags.map{specialty($0)}.joined(separator:" · ")).foregroundStyle(Ink.forest)
                }
            }
            if let character=r.personality, !character.isEmpty {
                Text(l.tr("性格","Character","性格")).font(.caption.weight(.semibold)).foregroundStyle(Ink.green)
                ForEach(["aggression","composure","flair","ambition","leadership","determination"].filter{character[$0] != nil},id:\.self){key in
                    let value=character[key] ?? 0
                    LabeledContent(name[key] ?? key){
                        HStack(spacing:8) {
                            ProgressView(value:Double(value),total:100).tint(value>=80 ? Ink.green : Ink.quiet).frame(width:72)
                            Text("≈"+String(value)).monospacedDigit().frame(minWidth:34,alignment:.trailing)
                        }
                    }
                }
            }
            if let hidden=r.hidden, !hidden.isEmpty {
                let known=Set(r.hiddenMeasured ?? [])
                Text(l.tr("隐藏属性","Hidden attributes","隠し能力")).font(.caption.weight(.semibold)).foregroundStyle(Ink.green)
                ForEach(["consistency","importantMatches","versatility","adaptability","loyalty","temperament"].filter{hidden[$0] != nil},id:\.self){key in
                    let value=hidden[key] ?? 0
                    LabeledContent(name[key] ?? key){
                        HStack(spacing:8) {
                            ProgressView(value:Double(value),total:100).tint(value>=80 ? Ink.green : Ink.quiet).frame(width:72)
                            Text((known.contains(key) ? "" : "≈")+String(value)).monospacedDigit().frame(minWidth:34,alignment:.trailing)
                        }
                    }
                }
            }
        }header:{
            Text(l.tr("球员评分 · 满分 100","Player rating · out of 100","選手評価 · 100点満点"))
        }footer:{
            Text(l.tr("总评与同位置球员比较。带 ≈ 的数值是估算，没有 ≈ 的来自比赛数据。80 分以上标为绿色。","Overall is compared within the position. Values marked ≈ are estimates; the others come from match data. 80 and above are shown in green.","総合は同じポジション内での比較です。≈ は推定値、それ以外は試合データに基づきます。80以上は緑で表示します。"))
        }
    }
    private func specialty(_ key:String)->String {
        switch key {
        case "finisher": l.tr("门前终结","Finishing","決定力")
        case "aerial": l.tr("头球争顶","In the air","空中戦")
        case "dribbler": l.tr("盘带突破","Dribbling","ドリブル突破")
        case "throughBalls": l.tr("直塞","Through balls","スルーパス")
        case "crosser": l.tr("传中","Crossing","クロス")
        case "longBalls": l.tr("长传转移","Long balls","ロングパス")
        case "longShots": l.tr("远射","Long shots","ミドルシュート")
        case "powerShot": l.tr("大力抽射","Power shots","強烈なシュート")
        case "technique": l.tr("脚下技术","Technique","テクニック")
        case "freeKicks": l.tr("任意球","Free kicks","フリーキック")
        case "penalties": l.tr("点球","Penalties","PK")
        case "pace": l.tr("速度","Pace","スピード")
        case "tackling": l.tr("抢断","Tackling","タックル")
        case "reading": l.tr("防守站位","Reading the game","読み")
        case "passing": l.tr("短传组织","Passing","パス")
        case "shotStopper": l.tr("扑救","Shot stopping","セービング")
        case "commanding": l.tr("出击控制禁区","Commanding the box","エリア支配")
        case "marking": l.tr("盯人","Marking","マーク")
        case "interceptions": l.tr("拦截预判","Interceptions","インターセプト")
        case "blocking": l.tr("封堵射门","Blocking","シュートブロック")
        case "strength": l.tr("身体对抗","Strength","フィジカル")
        case "sliding": l.tr("滑铲","Sliding tackles","スライディング")
        case "recovery": l.tr("回追","Recovery pace","戻りの速さ")
        case "oneOnOne": l.tr("单刀扑救","One-on-ones","1対1")
        case "sweeper": l.tr("门将出击","Sweeper keeper","飛び出し")
        case "diving": l.tr("扑救范围","Diving reach","ダイビング")
        case "kicking": l.tr("大脚开球","Long kicking","ロングキック")
        case "distribution": l.tr("门将出球","Distribution","配球")
        default: key
        }
    }
    @ViewBuilder private func abilities(_ profile:PlayerProfile,group:PositionGroup)->some View {
        let a=profile.attributes
        let ordered:[(String,Double?)]={
            let passing=(l.tr("传球","Passing","パス"),a.passing)
            let finishing=(l.tr("射门终结","Finishing","決定力"),a.finishing)
            let winning=(l.tr("抢断与拦截","Ball winning","ボール奪取"),a.ballWinning)
            let keeping=(l.tr("扑救","Shot stopping","セービング"),a.goalkeeping)
            switch group {
            case .keeper: return [keeping,(l.tr("出球","Distribution","配球"),a.passing)]
            case .defender: return [winning,passing]
            case .midfielder: return [passing,winning,finishing]
            case .forward: return [finishing,passing]
            }
        }()
        if ordered.contains(where:{$0.1 != nil}) {
            Section(l.tr("能力评估 · 0–100","Ability ratings · 0–100","能力評価 · 0–100")){
                ForEach(ordered.indices,id:\.self){i in
                    if let value=ordered[i].1 {
                        VStack(alignment:.leading,spacing:4) {
                            LabeledContent(ordered[i].0,value:String(Int(value.rounded())))
                            ProgressView(value:min(max(value,0),100),total:100).tint(Ink.green)
                        }
                    }
                }
            }
        }
    }
    @ViewBuilder private func formAndTendencies(_ profile:PlayerProfile,group:PositionGroup)->some View {
        let attacking = group == .midfielder || group == .forward
        let shooting=attacking ? profile.style.shooting : nil
        let shotSelection=attacking && profile.traits == nil ? profile.personality?.shotSelection : nil
        let challenges=group == .keeper ? nil : profile.personality?.challenges
        if [profile.dynamic.form,profile.dynamic.workload,shooting,profile.style.discipline].contains(where:{$0 != nil}) || shotSelection != nil || challenges != nil {
            Section(l.tr("状态与风格","Form and style","調子とスタイル")){
                metric(l.tr("近期评分 · 满分 10","Recent rating · out of 10","最近の評価 · 10点満点"),profile.dynamic.form,digits:1)
                metric(l.tr("近五场出场分钟","Minutes · last five","直近5試合の出場時間"),profile.dynamic.workload)
                metric(l.tr("每 90 分钟射门","Shots per 90","90分あたりのシュート"),shooting,digits:1)
                if group != .keeper {
                    metric(l.tr("每 90 分钟犯规","Fouls per 90","90分あたりのファウル"),profile.style.discipline,digits:1)
                }
                if let shotSelection {
                    LabeledContent(l.tr("起脚选择","Shot selection","シュートの選択"),value:tendency(shotSelection))
                }
                if let challenges {
                    LabeledContent(l.tr("上抢风格","Challenging style","守備時の傾向"),value:tendency(challenges))
                }
            }
        }
    }
    private func biography(_ player:Player,age:Int?)->some View {
        let catalog=PlayerBiographies.bundled
        let entry=player.qid.flatMap{catalog?.byPlayer[$0]}
        let profile=player.ratings?.profile
        let listed=player.countries?.citizenships ?? (entry?.citizenships ?? []).compactMap{catalog?.labels[$0]}
        let citizenships=listed.isEmpty ? ((player.providerNationality ?? profile?.country).map{[$0]} ?? []) : listed
        let sporting=player.countries?.sportCountries ?? (entry?.sportCountries ?? []).compactMap{catalog?.labels[$0]}
        let sameCountries=sporting.map{$0.display(l.language)} == citizenships.map{$0.display(l.language)}
        return Section(l.tr("球员资料","Player details","選手プロフィール")) {
            if let club=l.club(player.club) {
                LabeledContent(l.tr("俱乐部","Club","所属クラブ"),value:club.name(l.language))
            }
            if let number=player.number {
                LabeledContent(l.tr("球衣号码","Squad number","背番号"),value:String(number))
            }
            LabeledContent(l.tr("位置","Position","ポジション"),value:positionName(player.role,l:l))
            if let date=player.birthDate {
                let years=age.map{l.tr("（\($0) 岁）"," (age \($0))","（\($0)歳）")} ?? ""
                LabeledContent(l.tr("出生日期","Date of birth","生年月日"),value:date+years)
            }
            if let id=entry?.birthplace,let place=catalog?.labels[id] {
                LabeledContent(l.tr("出生地","Birthplace","出生地"),value:place.display(l.language))
            }
            if let cm=entry?.heightCm ?? profile?.heightCm {
                LabeledContent(l.tr("身高","Height","身長"),value:"\(cm) cm")
            }
            if let foot=entry?.foot ?? profile?.foot {
                let labels=["left":l.tr("左脚","Left","左足"),"right":l.tr("右脚","Right","右足"),"both":l.tr("双脚","Both","両足")]
                if let value=labels[foot] {
                    LabeledContent(l.tr("惯用脚","Preferred foot","利き足"),value:value)
                }
            }
            if let weak=profile?.weakFoot,(1...5).contains(weak) {
                LabeledContent(l.tr("非惯用脚","Weaker foot","逆足")){
                    Text(String(repeating:"★",count:weak)+String(repeating:"☆",count:5-weak))
                        .foregroundStyle(Ink.forest)
                        .accessibilityLabel(l.tr("\(weak) / 5","\(weak) of 5","\(weak) / 5"))
                }
            }
            if let end=profile?.contractEnd,end.count>=4 {
                LabeledContent(l.tr("合同到期","Contract until","契約満了"),value:String(end.prefix(7)))
            }
            countryRow(l.tr("国籍","Nationality","国籍"),citizenships)
            if !sameCountries {
                countryRow(l.tr("代表国家队","National team","代表"),sporting)
            }
        }
    }
    @ViewBuilder private func playingTraits(_ profile:PlayerProfile?,role:String,minutes:Double?)->some View {
        let group=PositionGroup(role)
        // Shooting and dribbling volume say little about keepers and defenders.
        let hidden:Set<String>=group == .keeper || group == .defender ? ["shotVolume","dribbleFrequency"] : []
        let traits=(profile?.traits ?? []).filter{$0.title(l.language) != nil && !hidden.contains($0.kind)}
        let position=positionName(role,l:l)
        if !traits.isEmpty {
            Section(l.tr("踢球特点 · 每 90 分钟","Playing traits · per 90 minutes","プレーの特徴 · 90分あたり")){
                ForEach(traits){trait in
                    VStack(alignment:.leading,spacing:4){
                        Text(trait.title(l.language) ?? "").font(.subheadline.weight(.semibold))
                        let format=FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...2)).locale(l.language.locale)
                        let own=trait.rate.formatted(format),reference=trait.baseline.formatted(format)
                        Text(l.tr("本人 \(own) · \(position)平均 \(reference)",
                                  "Player \(own) · \(position) average \(reference)",
                                  "本人 \(own) · \(position)平均 \(reference)"))
                            .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }.accessibilityElement(children:.combine)
                }
            }
        }
    }
    /// This season's statistics against players of the same line, as a scouting report:
    /// a percentile bar per item, grouped by phase of play.
    @ViewBuilder private func percentileSection(_ values:[String:Int]?,group:PositionGroup)->some View {
        if let values, !values.isEmpty {
            let keeper:[(String,[String])]=[
                (l.tr("扑救","Shot stopping","セービング"),["saves","saveRate","goalsPrevented","conceded"]),
                (l.tr("出击","Claiming and sweeping","飛び出し"),["claims","sweeper","errors"]),
                (l.tr("出球","Distribution","配球"),["passes","passAccuracy","longBalls","longAccuracy"])]
            let shooting=(l.tr("射门","Shooting","シュート"),["goals","xg","shots","shotsOnTarget","headedShots"])
            let creating=(l.tr("创造机会","Chance creation","チャンス創出"),["assists","xa","chances","bigChances","crosses","crossAccuracy"])
            let passing=(l.tr("传球","Passing","パス"),["passes","passAccuracy","longBalls","longAccuracy","lineBreaking"])
            let carrying=(l.tr("持球","On the ball","ボール保持"),["dribbles","dribbleRate","touches","touchesInBox","fouled","dispossessed"])
            let defending=(l.tr("防守","Defending","守備"),["tackles","interceptions","recoveries","clearances","blocks","defensiveActions","possessionWonFinalThird","dribbledPast","errors"])
            let duels=(l.tr("对抗","Duels","デュエル"),["duels","duelRate","aerials","aerialRate"])
            let groups:[(String,[String])] = switch group {
            case .keeper: keeper
            case .defender: [defending,duels,passing,carrying,creating,shooting]
            case .midfielder: [passing,creating,carrying,defending,duels,shooting]
            case .forward: [shooting,creating,carrying,duels,passing,defending]
            }
            let names=percentileNames
            Section{
                ForEach(groups.filter{$0.1.contains{values[$0] != nil}},id:\.0){item in
                    Text(item.0).font(.caption.weight(.semibold)).foregroundStyle(Ink.green)
                    ForEach(item.1.filter{values[$0] != nil},id:\.self){key in
                        let value=min(max(values[key] ?? 0,0),100)
                        LabeledContent(names[key] ?? key){
                            HStack(spacing:8){
                                ProgressView(value:Double(value),total:100)
                                    .tint(value>=70 ? Ink.green : value<30 ? Color.orange : Ink.quiet).frame(width:72)
                                Text(String(value)).monospacedDigit().frame(minWidth:28,alignment:.trailing)
                            }
                        }
                    }
                }
            } header: {
                Text(l.tr("同位置对比","Compared with same position","同ポジション比較"))
            } footer: {
                Text(l.tr("本赛季与同位置球员相比的百分位，100 为最好。","This season's percentile among players in the same position; 100 is best.","今季の同ポジション内パーセンタイル。100が最高。"))
            }
        }
    }
    private var percentileNames:[String:String] {[
        "goals":l.tr("进球","Goals","ゴール"),"xg":l.tr("预期进球 xG","Expected goals (xG)","期待値 xG"),"shots":l.tr("射门","Shots","シュート"),
        "shotsOnTarget":l.tr("射正","Shots on target","枠内シュート"),"headedShots":l.tr("头球射门","Headed shots","ヘディングシュート"),
        "assists":l.tr("助攻","Assists","アシスト"),"xa":l.tr("预期助攻 xA","Expected assists (xA)","期待アシスト xA"),
        "chances":l.tr("创造机会","Chances created","チャンス創出"),"bigChances":l.tr("创造绝佳机会","Big chances created","決定機創出"),
        "passes":l.tr("成功传球","Passes completed","パス成功"),"passAccuracy":l.tr("传球成功率","Pass accuracy","パス成功率"),
        "longBalls":l.tr("成功长传","Accurate long balls","ロングパス成功"),"longAccuracy":l.tr("长传成功率","Long-ball accuracy","ロングパス成功率"),
        "lineBreaking":l.tr("穿透防线传球","Line-breaking passes","ライン突破パス"),"crosses":l.tr("成功传中","Accurate crosses","クロス成功"),
        "crossAccuracy":l.tr("传中成功率","Cross accuracy","クロス成功率"),"dribbles":l.tr("成功过人","Successful dribbles","ドリブル成功"),
        "dribbleRate":l.tr("过人成功率","Dribble success","ドリブル成功率"),"touches":l.tr("触球","Touches","タッチ数"),
        "touchesInBox":l.tr("禁区内触球","Touches in the box","PA内タッチ"),"fouled":l.tr("被犯规","Fouls won","被ファウル"),
        "dispossessed":l.tr("护球（少被断）","Ball retention","ボールキープ"),"duels":l.tr("对抗成功","Duels won","デュエル勝利"),
        "duelRate":l.tr("对抗成功率","Duel success","デュエル勝率"),"aerials":l.tr("争顶成功","Aerials won","空中戦勝利"),
        "aerialRate":l.tr("争顶成功率","Aerial success","空中戦勝率"),"tackles":l.tr("抢断","Tackles","タックル"),
        "interceptions":l.tr("拦截","Interceptions","インターセプト"),"recoveries":l.tr("夺回球权","Recoveries","ボール回収"),
        "clearances":l.tr("解围","Clearances","クリア"),"blocks":l.tr("封堵","Blocks","ブロック"),
        "defensiveActions":l.tr("防守动作","Defensive actions","守備アクション"),"possessionWonFinalThird":l.tr("前场夺回球权","Possession won in final third","敵陣でのボール奪取"),
        "dribbledPast":l.tr("不易被过","Hard to dribble past","抜かれにくさ"),"errors":l.tr("少犯致命失误","Few costly errors","致命的ミスの少なさ"),
        "saves":l.tr("扑救","Saves","セーブ"),"saveRate":l.tr("扑救成功率","Save percentage","セーブ率"),
        "goalsPrevented":l.tr("扑救贡献（少丢球）","Goals prevented","失点阻止"),"conceded":l.tr("少丢球","Goals conceded (fewer)","失点の少なさ"),
        "claims":l.tr("高空出击","High claims","ハイボール処理"),"sweeper":l.tr("出击清道","Sweeper actions","スイーパー")]}
    private func tendency(_ value:String?)->String {
        switch value {
        case "proactive":return l.tr("积极起脚","Looks for the shot","積極的に狙う")
        case "balanced":return l.tr("均衡","Balanced","バランス型")
        case "selective":return l.tr("谨慎选点","Selective","好機を選ぶ")
        case "frequent":return l.tr("动作较大，易犯规","Aggressive, fouls more","激しく、ファウル多め")
        case "restrained":return l.tr("动作干净","Clean tackler","クリーンな守備")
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

/// Display names of the player rating attributes.
@MainActor func attributeNames(_ l:LeagueStore)->[String:String] {
    return [
            "finishing":l.tr("射门","Finishing","決定力"),"heading":l.tr("头球","Heading","ヘディング"),"dribbling":l.tr("盘带","Dribbling","ドリブル"),
            "passing":l.tr("传球","Passing","パス"),"vision":l.tr("视野","Vision","視野"),"crossing":l.tr("传中","Crossing","クロス"),
            "tackling":l.tr("抢断","Tackling","タックル"),"positioning":l.tr("站位","Positioning","ポジショニング"),"aerial":l.tr("制空","Aerial","空中戦"),
            "pace":l.tr("速度","Pace","スピード"),"stamina":l.tr("体能","Stamina","スタミナ"),"discipline":l.tr("纪律","Discipline","規律"),
            "experience":l.tr("经验","Experience","経験"),"reflexes":l.tr("扑救","Reflexes","反応"),"handling":l.tr("手型与出击","Handling","キャッチング"),
            "distribution":l.tr("出球","Distribution","配球"),
            "longShots":l.tr("远射","Long shots","ミドルシュート"),"power":l.tr("射门力量","Shot power","シュート力"),"technique":l.tr("技术","Technique","テクニック"),
            "marking":l.tr("盯人","Marking","マーク"),"interceptions":l.tr("拦截预判","Interceptions","インターセプト"),"blocking":l.tr("封堵","Blocking","シュートブロック"),
            "strength":l.tr("身体对抗","Strength","フィジカル"),"sliding":l.tr("滑铲","Sliding tackle","スライディング"),"recovery":l.tr("回追","Recovery pace","戻りの速さ"),
            "diving":l.tr("扑救范围","Diving","ダイビング"),"oneOnOne":l.tr("单刀扑救","One-on-ones","1対1"),"sweeping":l.tr("出击清道","Sweeping","飛び出し"),
            "commanding":l.tr("控制禁区","Command of area","エリア支配"),"kicking":l.tr("大脚开球","Kicking","キック"),
            "freeKicks":l.tr("任意球","Free kicks","フリーキック"),"penalties":l.tr("点球","Penalties","PK"),"longPassing":l.tr("长传","Long passing","ロングパス"),
            "aggression":l.tr("侵略性","Aggression","闘争心"),"composure":l.tr("冷静","Composure","冷静さ"),"flair":l.tr("创造力","Flair","閃き"),
            "ambition":l.tr("射门欲望","Shooting appetite","シュート意欲"),
            "firstTouch":l.tr("停球","First touch","ファーストタッチ"),"anticipation":l.tr("预判","Anticipation","予測"),"decisions":l.tr("决断","Decisions","判断力"),
            "offTheBall":l.tr("无球跑动","Off the ball","オフ・ザ・ボール"),"workRate":l.tr("工作投入","Work rate","運動量"),"bravery":l.tr("勇敢","Bravery","勇敢さ"),
            "concentration":l.tr("集中","Concentration","集中力"),"acceleration":l.tr("爆发力","Acceleration","加速力"),"agility":l.tr("灵活","Agility","敏捷性"),
            "balance":l.tr("平衡","Balance","バランス"),"jumping":l.tr("弹跳","Jumping reach","ジャンプ力"),"naturalFitness":l.tr("体质","Natural fitness","持久体質"),
            "consistency":l.tr("稳定性","Consistency","安定感"),"importantMatches":l.tr("大赛发挥","Important matches","大舞台での強さ"),
            "versatility":l.tr("多面性","Versatility","万能性"),"adaptability":l.tr("适应性","Adaptability","適応力"),
            "loyalty":l.tr("忠诚度","Loyalty","忠誠心"),"temperament":l.tr("情绪控制","Temperament","気性の安定"),"leadership":l.tr("领导力","Leadership","リーダーシップ"),"determination":l.tr("斗志","Determination","不屈")]
}
