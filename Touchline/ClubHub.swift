import Charts
import SwiftUI

// The club overview on the Matchday tab: a few tiles that each answer one question
// at a glance (where are we in the table, are we meeting the season target, how is
// my record as manager, who is next) and open a page with the detail. Management
// games use this tile-and-card layout for their home screens; the content here comes
// only from data the app already has (results, saved simulations, forecasts).

/// A season target in the spirit of a board's expectations: set from where the club
/// ranks on the power ranking, and checked against the projected final table.
struct SeasonObjective: Equatable {
    /// Highest finishing place that meets the target (1 = champions).
    let target: Int
    /// Place on the power ranking the target was set from.
    let expected: Int
    /// Projected final place: simulated table so far plus forecast points still to play.
    let projected: Int
    let projectedPoints: Double

    enum Status { case onTrack, close, behind }
    var status: Status {
        projected <= target ? .onTrack : projected <= target + 2 ? .close : .behind
    }

    /// Target bands by power-ranking place: the title, the Champions League places,
    /// Europe, the top half, mid-table and survival (Serie A relegates three).
    static func target(forExpectedPlace place: Int) -> Int {
        switch place {
        case ...1: return 1
        case 2...4: return 4
        case 5...7: return 7
        case 8...10: return 10
        case 11...14: return 14
        default: return 17
        }
    }
}

struct ManagerRecord: Equatable {
    var played = 0, won = 0, drawn = 0, lost = 0, scored = 0, conceded = 0
    var form = ""
    var points: Int { won * 3 + drawn }
    var winRate: Double? { played > 0 ? Double(won) / Double(played) : nil }
}

struct ProjectedRow: Identifiable, Equatable {
    let club: String
    let points: Double
    let current: Int
    var id: String { club }
}

extension LeagueStore {
    /// The final table if every unplayed fixture earns its forecast points:
    /// 3 × win chance + draw chance. Simulated scores count as played.
    func projectedTable() -> [ProjectedRow] {
        if let projectionCache { return projectionCache }
        guard let book else { return [] }
        let table = standings(true)
        guard !table.isEmpty else { return [] }
        let saved = Set(self.saved.map(\.id))
        var points = Dictionary(uniqueKeysWithValues: table.map { ($0.club, Double($0.pts ?? 0)) })
        for f in book.fixtures where !(saved.contains(f.id) || (f.status == "final" && f.score?.count == 2)) {
            let probs = forecast(f.id)?.probs ?? []
            let home = probs.count == 3 ? 3 * probs[0] + probs[1] : 1.35
            let away = probs.count == 3 ? 3 * probs[2] + probs[1] : 1.35
            points[f.home, default: 0] += home
            points[f.away, default: 0] += away
        }
        let rows = table.map { ProjectedRow(club: $0.club, points: points[$0.club] ?? 0, current: $0.pts ?? 0) }
            .sorted { ($0.points, $0.current, $1.club) > ($1.points, $1.current, $0.club) }
        projectionCache = rows
        return rows
    }

    /// Input of season-odds.js: the season so far (simulated scores count as played), the
    /// forecast goals of every match still to come, and the club's next match to watch.
    func seasonOddsInput(for club: String) throws -> Data? {
        guard let book, let outlook, !outlook.table.isEmpty else { return nil }
        let scores = Dictionary(saved.map { ($0.id, $0.score) }, uniquingKeysWith: { _, last in last })
        var played: [Payload] = [], left: [Payload] = [], open: [Fixture] = []
        for f in book.fixtures {
            if let score = scores[f.id] ?? (f.status == "final" ? f.score : nil), score.count == 2 {
                played.append(["home": f.home, "away": f.away, "score": score])
            } else {
                let goals = forecast(f.id)?.goals ?? []
                left.append(["id": f.id, "home": f.home, "away": f.away, "goals": goals.count == 2 ? goals : [1.45, 1.2]])
                if f.home == club || f.away == club { open.append(f) }
            }
        }
        var input: Payload = ["clubs": outlook.table.map { ["id": $0.club, "goalsFor": $0.goalsFor, "goalsAgainst": $0.goalsAgainst] as Payload },
                              "played": played, "left": left]
        if let next = open.min(by: { ($0.day, $0.round) < ($1.day, $1.round) }) { input["watch"] = next.id }
        return try JSONSerialization.data(withJSONObject: input, options: .sortedKeys)
    }

    /// Changes whenever a score or the forecast behind the odds does.
    func seasonOddsKey(for club: String) -> Int {
        if let key = oddsKeyCache[club] { return key }
        var hash = Hasher()
        hash.combine(club); hash.combine(outlook?.through); hash.combine(outlook?.table.map(\.rating))
        for match in saved { hash.combine(match.id); hash.combine(match.score) }
        for f in book?.fixtures ?? [] { hash.combine(f.status); hash.combine(f.score); hash.combine(f.day) }
        let key = hash.finalize()
        oddsKeyCache[club] = key
        return key
    }

    func seasonObjective(for club: String) -> SeasonObjective? {
        guard let ranking = outlook?.table, let expected = ranking.firstIndex(where: { $0.club == club }) else { return nil }
        let projection = projectedTable()
        guard let projected = projection.firstIndex(where: { $0.club == club }) else { return nil }
        return SeasonObjective(target: SeasonObjective.target(forExpectedPlace: expected + 1), expected: expected + 1,
                               projected: projected + 1, projectedPoints: projection[projected].points)
    }

    /// The managed club's simulated matches, oldest first.
    func managedResults(for club: String) -> [(fixture: Fixture, score: [Int])] {
        let rows: [(fixture: Fixture, score: [Int])] = saved.compactMap { match in
            guard let f = fixture(match.id), f.home == club || f.away == club, match.score.count == 2 else { return nil }
            return (fixture: f, score: match.score)
        }
        return rows.sorted { $0.fixture.round == $1.fixture.round ? $0.fixture.id < $1.fixture.id : $0.fixture.round < $1.fixture.round }
    }

    func managerRecord(for club: String) -> ManagerRecord {
        var record = ManagerRecord()
        for (f, score) in managedResults(for: club) {
            let side = f.home == club ? 0 : 1
            let gf = score[side], ga = score[1 - side]
            record.played += 1; record.scored += gf; record.conceded += ga
            if gf > ga { record.won += 1; record.form += "W" }
            else if gf == ga { record.drawn += 1; record.form += "D" }
            else { record.lost += 1; record.form += "L" }
        }
        record.form = String(record.form.suffix(5))
        return record
    }

    func placeLabel(_ place: Int) -> String {
        language.ordinal(place) ?? tr("第 \(place) 名", ordinal(place), "\(place)位")
    }
    private func ordinal(_ n: Int) -> String {
        let suffix = (11...13).contains(n % 100) ? "th" : n % 10 == 1 ? "st" : n % 10 == 2 ? "nd" : n % 10 == 3 ? "rd" : "th"
        return "\(n)\(suffix)"
    }
    func objectiveName(_ target: Int) -> String {
        switch target {
        case 1: return tr("夺得联赛冠军", "Win the league", "リーグ優勝")
        case 4: return tr("进入前四（欧冠资格）", "Finish in the top four", "4位以内（CL出場権）")
        case 7: return tr("拿到欧战资格（前七）", "Qualify for Europe (top seven)", "欧州カップ戦出場（7位以内）")
        case 10: return tr("进入上半区", "Finish in the top half", "上位半分でフィニッシュ")
        case 14: return tr("稳居中游", "Comfortable mid-table finish", "中位で安定")
        default: return tr("成功保级", "Avoid relegation", "残留")
        }
    }
}

/// Coloured W/D/L letters, newest on the right.
struct FormLetters: View {
    @EnvironmentObject private var l: LeagueStore
    let form: String
    var size: CGFloat = 20
    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(form.enumerated()), id: \.offset) { _, letter in
                Text(label(letter)).font(.system(size: size * 0.55, weight: .heavy))
                    .foregroundStyle(.white)
                    .frame(width: size, height: size)
                    .background(color(letter), in: RoundedRectangle(cornerRadius: 4))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(l.tr("近况 \(form)", "Form \(form)", "直近 \(form)"))
    }
    private func label(_ c: Character) -> String {
        switch c {
        case "W": return l.tr("胜", "W", "勝")
        case "D": return l.tr("平", "D", "分")
        default: return l.tr("负", "L", "敗")
        }
    }
    private func color(_ c: Character) -> Color {
        switch c {
        case "W": return Ink.green
        case "D": return Color(hex: "8A948E")
        default: return Color(hex: "A33A3A")
        }
    }
}

private struct HubTile<Content: View>: View {
    let title: String
    let systemImage: String
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 5) {
                Image(systemName: systemImage).font(.caption.weight(.bold)).foregroundStyle(Ink.green)
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(Ink.quiet).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.quiet.opacity(0.6))
            }
            content
            Spacer(minLength: 0)
        }
        .foregroundStyle(Ink.black)
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
        .background(.white, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.line.opacity(0.7), lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 14))
    }
}

/// The tiles on the Matchday overview.
struct ClubHubTiles: View {
    @EnvironmentObject private var l: LeagueStore
    let club: Club
    var body: some View {
        let columns = [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]
        let table = l.standings(true)
        let row = table.first { $0.club == club.id }
        let objective = l.seasonObjective(for: club.id)
        let record = l.managerRecord(for: club.id)
        VStack(alignment: .leading, spacing: 6) {
            SectionTitle(title: l.tr("球队总览", "Club overview", "クラブ概要"), systemImage: "square.grid.2x2")
            LazyVGrid(columns: columns, spacing: 10) {
                NavigationLink { SeasonTablePage() } label: {
                    HubTile(title: l.tr("联赛排名", "League position", "リーグ順位"), systemImage: "list.number") {
                        if let row {
                            Text(l.placeLabel(row.rank)).font(.title2.weight(.heavy).monospacedDigit())
                            Text(l.tr("\(row.pts ?? 0) 分 · \(row.gp ?? 0) 场", "\(row.pts ?? 0) pts · \(row.gp ?? 0) played", "勝点\(row.pts ?? 0) · \(row.gp ?? 0)試合"))
                                .font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
                            if !row.form.isEmpty { FormLetters(form: row.form, size: 16) }
                        } else {
                            Text("—").font(.title2.weight(.heavy))
                        }
                    }
                }.buttonStyle(.plain).accessibilityIdentifier("hub.table")
                NavigationLink { SeasonObjectiveView(club: club) } label: {
                    HubTile(title: l.tr("赛季目标", "Season target", "シーズン目標"), systemImage: "target") {
                        if let objective {
                            Text(l.objectiveName(objective.target)).font(.subheadline.weight(.heavy)).lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                            ObjectiveStatusLabel(status: objective.status)
                            Text(l.tr("预计 \(l.placeLabel(objective.projected))", "Projected \(l.placeLabel(objective.projected))", "予想 \(l.placeLabel(objective.projected))"))
                                .font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
                        } else {
                            Text("—").font(.title2.weight(.heavy))
                        }
                    }
                }.buttonStyle(.plain).accessibilityIdentifier("hub.objective")
                NavigationLink { ManagerRecordView(club: club) } label: {
                    HubTile(title: l.tr("执教战绩", "Your record", "指揮成績"), systemImage: "person.crop.circle.badge.checkmark") {
                        if record.played > 0 {
                            Text("\(record.won)-\(record.drawn)-\(record.lost)").font(.title2.weight(.heavy).monospacedDigit())
                            Text(l.tr("胜-平-负 · 进 \(record.scored) 失 \(record.conceded)", "W-D-L · \(record.scored)–\(record.conceded) goals", "勝-分-敗 · 得\(record.scored) 失\(record.conceded)"))
                                .font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
                            FormLetters(form: record.form, size: 16)
                        } else {
                            Text(l.tr("尚未执教", "No matches yet", "未指揮")).font(.subheadline.weight(.heavy))
                            Text(l.tr("模拟本队比赛后在这里统计。", "Simulate your club's matches to build a record.", "担当クラブの試合をシミュレーションすると記録されます。"))
                                .font(.caption).foregroundStyle(Ink.quiet).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }.buttonStyle(.plain).accessibilityIdentifier("hub.record")
                NavigationLink { LineupView(club: club, fixtureID: l.upcomingFixtures(for: club.id, at: l.now).first?.id) } label: {
                    HubTile(title: l.tr("首发与战术", "XI & tactics", "先発と戦術"), systemImage: "rectangle.split.3x3") {
                        let draft = l.draft(club.id)
                        Text(draft.shape).font(.title2.weight(.heavy).monospacedDigit())
                        Text(tacticSummary(draft.instructions)).font(.caption).foregroundStyle(Ink.quiet).lineLimit(2)
                    }
                }.buttonStyle(.plain).accessibilityIdentifier("hub.tactics")
            }
        }
    }
    private func tacticSummary(_ instructions: TeamInstructions?) -> String {
        guard let instructions else { return l.tr("赛前战术：均衡", "Match plan: balanced", "試合前の戦術：標準") }
        let text = InstructionText(l: l)
        let changed = TeamInstructions.keys.filter { instructions[$0] != 0 }.map { text.option($0, instructions[$0]) }
        return changed.isEmpty ? l.tr("赛前战术：均衡", "Match plan: balanced", "試合前の戦術：標準") : changed.joined(separator: " · ")
    }
}

struct ObjectiveStatusLabel: View {
    @EnvironmentObject private var l: LeagueStore
    let status: SeasonObjective.Status
    var body: some View {
        let (text, color, icon): (String, Color, String) = switch status {
        case .onTrack: (l.tr("进度达标", "On track", "順調"), Ink.green, "checkmark.circle.fill")
        case .close: (l.tr("仍有希望", "Within reach", "射程圏内"), Color(hex: "A86A12"), "exclamationmark.circle.fill")
        case .behind: (l.tr("落后目标", "Falling short", "目標未達"), Color(hex: "A33A3A"), "xmark.circle.fill")
        }
        Label(text, systemImage: icon).font(.caption.weight(.bold)).foregroundStyle(color)
    }
}

/// The simulated league table on its own page, opened from the overview.
private struct SeasonTablePage: View {
    @EnvironmentObject private var l: LeagueStore
    var body: some View {
        TablesView().navigationTitle(l.tr("榜单", "Tables", "順位表")).navigationBarTitleDisplayMode(.inline)
    }
}

/// The season target, how it was set and the projected final table.
struct SeasonObjectiveView: View {
    @EnvironmentObject private var l: LeagueStore
    let club: Club
    @State private var odds: SeasonOdds?
    @State private var oddsFailed = false
    var body: some View {
        let projection = l.projectedTable()
        List {
            if let objective = l.seasonObjective(for: club.id) {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(l.objectiveName(objective.target)).font(.title3.weight(.heavy))
                        ObjectiveStatusLabel(status: objective.status)
                        HStack(spacing: 16) {
                            stat(l.tr("目标", "Target", "目標"), l.tr("前 \(objective.target)", "Top \(objective.target)", "\(objective.target)位以内"))
                            stat(l.tr("预计排名", "Projected", "予想順位"), l.placeLabel(objective.projected))
                            stat(l.tr("预计积分", "Proj. points", "予想勝点"), String(Int(objective.projectedPoints.rounded())))
                        }
                    }.padding(.vertical, 4)
                } footer: {
                    Text(l.tr("目标按实力榜排名（第 \(objective.expected) 名）设定。预计排名 = 模拟积分榜现有积分 + 每场未赛比赛的预测得分（3×胜率 + 平局率）。",
                              "The target follows the power ranking (\(l.placeLabel(objective.expected))). Projected place = simulated table so far plus each unplayed match's forecast points (3 × win chance + draw chance).",
                              "目標は戦力ランキング（\(objective.expected)位）から設定。予想順位＝シミュレーション順位表の現在の勝点＋未消化試合の予想勝点（3×勝率＋引分率）。"))
                }
            }
            oddsSection
            Section(l.tr("预计最终积分榜", "Projected final table", "予想最終順位")) {
                ForEach(Array(projection.enumerated()), id: \.element.club) { index, row in
                    HStack(spacing: 8) {
                        Text("\(index + 1)").font(.caption.weight(.bold).monospacedDigit()).frame(minWidth: 22, alignment: .leading)
                        if let c = l.club(row.club) { Crest(club: c, size: 22) }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(l.club(row.club)?.name(l.language) ?? row.club)
                                .fontWeight(row.club == club.id ? .bold : .regular)
                            if let own = odds?.club(row.club) {
                                Text(verbatim: tableOdds(own)).font(.caption2.monospacedDigit()).foregroundStyle(Ink.quiet)
                            }
                        }
                        Spacer()
                        Text(String(Int(row.points.rounded()))).font(.subheadline.weight(.bold).monospacedDigit())
                    }
                    .foregroundStyle(row.club == club.id ? Ink.green : Ink.black)
                    .listRowBackground(zoneColor(index + 1))
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(l.tr("赛季目标", "Season target", "シーズン目標")).navigationBarTitleDisplayMode(.inline)
        .task(id: l.seasonOddsKey(for: club.id)) { await playOut() }
    }

    private func playOut() async {
        oddsFailed = false
        guard let input = try? l.seasonOddsInput(for: club.id) else { odds = nil; oddsFailed = true; return }
        let result = await Task.detached(priority: .userInitiated) { try? Runtime.seasonOdds(input) }.value
        guard !Task.isCancelled else { return }
        odds = result; oddsFailed = result == nil
    }

    @ViewBuilder private var oddsSection: some View {
        if let odds, let own = odds.club(club.id) {
            Section {
                chance(l.tr("夺冠", "Champions", "優勝"), own.top(1))
                chance(l.tr("前四（欧冠）", "Top four", "4位以内"), own.top(4))
                chance(l.tr("前六（欧战）", "Top six", "6位以内"), own.top(6))
                chance(l.tr("降级", "Relegated", "降格"), own.relegated)
                VStack(alignment: .leading, spacing: 6) {
                    Text(l.tr("各名次的可能性", "Chance of each place", "各順位の確率")).font(.caption).foregroundStyle(Ink.quiet)
                    Chart(Array(own.places.enumerated()), id: \.offset) { index, share in
                        BarMark(x: .value(l.tr("名次", "Place", "順位"), index + 1),
                                y: .value(l.tr("可能性", "Chance", "確率"), share * 100), width: .fixed(9))
                            .foregroundStyle(Ink.green)
                    }
                    .chartXScale(domain: 0.4...(Double(own.places.count) + 0.6))
                    .chartXAxis { AxisMarks(values: [1, 4, 6, 10, 14, 17, 20]) }
                    .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) { AxisGridLine(); AxisValueLabel(format: Decimal.FormatStyle.Percent.percent.scale(1)) } }
                    .frame(height: 120)
                }.padding(.vertical, 4)
                LabeledContent(l.tr("积分区间", "Points range", "勝点の範囲"), value: "\(own.low)–\(own.high)")
                nextMatch(odds)
            } header: {
                Text(l.tr("赛季概率", "Season odds", "シーズン確率"))
            } footer: {
                Text(l.tr("把剩余赛程按赛前预测模拟 \(odds.runs) 遍，再按意甲规则排名（先比相互战绩；冠军和保级同分踢附加赛）。积分区间：五次里约有四次落在其中。",
                          "The remaining matches are played out \(odds.runs) times from the forecasts and ranked by Serie A rules (head-to-head first; play-offs for the title and survival). Points range: about four times in five.",
                          "残り試合を予測に基づいて\(odds.runs)回再現し、セリエAの規定で順位付けします（当該対戦成績を優先。優勝と残留は同点ならプレーオフ）。勝点の範囲には約5回に4回収まります。"))
            }
        } else if !oddsFailed {
            Section(l.tr("赛季概率", "Season odds", "シーズン確率")) {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(l.tr("正在推演剩余赛程…", "Playing out the season…", "残り試合を計算中…")).font(.subheadline).foregroundStyle(Ink.quiet)
                }
            }
        }
    }

    /// What the next match is worth: the chance of meeting the season target after each result.
    @ViewBuilder private func nextMatch(_ odds: SeasonOdds) -> some View {
        if let swing = odds.swing, let target = l.seasonObjective(for: club.id)?.target {
            let chances = odds.chances(club.id, top: target)
            let rival = swing.home == club.id ? swing.away : swing.home
            if chances.count == 3 {
                VStack(alignment: .leading, spacing: 6) {
                    Text(l.tr("下一场对\(l.club(rival)?.name(l.language) ?? rival)后，达成目标的可能性",
                              "Chance of meeting the target after playing \(l.club(rival)?.name(l.language) ?? rival)",
                              "次の\(l.club(rival)?.name(l.language) ?? rival)戦後に目標を達成する確率"))
                        .font(.caption).foregroundStyle(Ink.quiet)
                    HStack(spacing: 16) {
                        stat(l.tr("若赢", "If won", "勝てば"), chances[0].map { oddsText($0) } ?? "—")
                        stat(l.tr("若平", "If drawn", "引き分けなら"), chances[1].map { oddsText($0) } ?? "—")
                        stat(l.tr("若输", "If lost", "負ければ"), chances[2].map { oddsText($0) } ?? "—")
                    }
                }.padding(.vertical, 4)
            }
        }
    }

    private func chance(_ title: String, _ value: Double) -> some View {
        HStack(spacing: 10) {
            Text(title)
            Spacer(minLength: 8)
            ProgressView(value: min(1, max(0, value))).tint(Ink.green).frame(width: 90).accessibilityHidden(true)
            Text(verbatim: oddsText(value)).font(.subheadline.weight(.bold).monospacedDigit()).frame(minWidth: 48, alignment: .trailing)
        }.accessibilityElement(children: .combine)
    }
    /// A finite number of seasons cannot show that something is impossible or certain.
    private func oddsText(_ value: Double) -> String {
        if (odds?.left ?? 0) > 0 {
            if value < 0.01 { return "<1%" }
            if value > 0.99 { return ">99%" }
        }
        return "\(Int((value * 100).rounded()))%"
    }
    private func tableOdds(_ own: SeasonOdds.Club) -> String {
        var parts: [String] = []
        if own.top(1) >= 0.01 { parts.append(l.tr("夺冠", "Champions", "優勝") + " " + oddsText(own.top(1))) }
        if own.top(4) >= 0.01 { parts.append(l.tr("前四", "Top four", "4位以内") + " " + oddsText(own.top(4))) }
        if own.relegated >= 0.01 { parts.append(l.tr("降级", "Relegated", "降格") + " " + oddsText(own.relegated)) }
        return parts.isEmpty ? l.tr("\(own.low)–\(own.high) 分", "\(own.low)–\(own.high) pts", "勝点\(own.low)–\(own.high)") : parts.joined(separator: " · ")
    }
    private func stat(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(Ink.quiet)
            Text(value).font(.headline.monospacedDigit())
        }
    }
    private func zoneColor(_ place: Int) -> Color {
        if place <= 4 { return Color(hex: "E6F2EA") }
        if place >= 18 { return Color(hex: "F6E4E1") }
        return .white
    }
}

/// Every simulated match of the managed club with the running record.
struct ManagerRecordView: View {
    @EnvironmentObject private var l: LeagueStore
    let club: Club
    var body: some View {
        let record = l.managerRecord(for: club.id)
        let results = l.managedResults(for: club.id)
        List {
            Section {
                HStack(spacing: 0) {
                    cell(l.tr("场次", "P", "試合"), record.played)
                    cell(l.tr("胜", "W", "勝"), record.won)
                    cell(l.tr("平", "D", "分"), record.drawn)
                    cell(l.tr("负", "L", "敗"), record.lost)
                    cell(l.tr("积分", "Pts", "勝点"), record.points)
                }
                if let rate = record.winRate {
                    LabeledContent(l.tr("胜率", "Win rate", "勝率"), value: "\(Int((rate * 100).rounded()))%")
                    LabeledContent(l.tr("进球 / 失球", "Goals for / against", "得点 / 失点"), value: "\(record.scored) / \(record.conceded)")
                }
            }
            Section(l.tr("模拟赛果", "Simulated results", "シミュレーション結果")) {
                if results.isEmpty {
                    Text(l.tr("还没有模拟过本队的比赛。", "No simulated matches for your club yet.", "担当クラブのシミュレーションはまだありません。"))
                        .foregroundStyle(.secondary)
                }
                ForEach(results.reversed(), id: \.fixture.id) { item in
                    NavigationLink { ReportView(sim: true, id: item.fixture.id) } label: {
                        resultRow(item.fixture, item.score)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(l.tr("执教战绩", "Your record", "指揮成績")).navigationBarTitleDisplayMode(.inline)
    }
    private func cell(_ title: String, _ value: Int) -> some View {
        VStack(spacing: 2) {
            Text("\(value)").font(.title3.weight(.heavy).monospacedDigit())
            Text(title).font(.caption).foregroundStyle(Ink.quiet)
        }.frame(maxWidth: .infinity)
    }
    private func resultRow(_ f: Fixture, _ score: [Int]) -> some View {
        let side = f.home == club.id ? 0 : 1
        let gf = score[side], ga = score[1 - side]
        let letter = gf > ga ? "W" : gf == ga ? "D" : "L"
        let opponent = side == 0 ? f.away : f.home
        return HStack(spacing: 10) {
            FormLetters(form: letter, size: 22)
            if let c = l.club(opponent) { Crest(club: c, size: 24) }
            VStack(alignment: .leading, spacing: 1) {
                Text((side == 0 ? l.tr("主 ", "vs ", "H ") : l.tr("客 ", "at ", "A ")) + (l.club(opponent)?.name(l.language) ?? opponent))
                    .font(.subheadline.weight(.semibold))
                Text(l.tr("第 \(f.round) 轮", "Matchday \(f.round)", "第\(f.round)節")).font(.caption).foregroundStyle(Ink.quiet)
            }
            Spacer()
            Text("\(score[0]) – \(score[1])").font(.headline.monospacedDigit())
        }
    }
}

/// Side-by-side preview of a fixture's two clubs, as match pages in football apps
/// show before kickoff: table place, points, scoring and conceding rates, goal
/// difference and form, then this season's other meeting of the pair.
struct FixturePreviewCard: View {
    @EnvironmentObject private var l: LeagueStore
    let fixture: Fixture
    var body: some View {
        let table = l.standings(false)
        let home = table.first { $0.club == fixture.home }
        let away = table.first { $0.club == fixture.away }
        if let home, let away, (home.gp ?? 0) + (away.gp ?? 0) > 0 {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(title: l.tr("赛前对比", "Head to head", "直接比較"),
                             detail: l.tr("真实积分榜", "Real table", "実際の順位"), systemImage: "chart.bar.xaxis")
                HStack {
                    side(fixture.home, alignment: .leading)
                    Spacer(minLength: 8)
                    side(fixture.away, alignment: .trailing)
                }
                VStack(spacing: 7) {
                    row(l.tr("排名", "Position", "順位"), Double(home.rank), Double(away.rank), digits: 0, higherIsBetter: false)
                    row(l.tr("积分", "Points", "勝点"), home.pts.map(Double.init), away.pts.map(Double.init), digits: 0)
                    row(l.tr("场均进球", "Scored per game", "1試合平均得点"), perGame(home.gf, home.gp), perGame(away.gf, away.gp), digits: 2)
                    row(l.tr("场均失球", "Conceded per game", "1試合平均失点"), perGame(home.ga, home.gp), perGame(away.ga, away.gp), digits: 2, higherIsBetter: false)
                    row(l.tr("净胜球", "Goal difference", "得失点差"), home.gd.map(Double.init), away.gd.map(Double.init), digits: 0)
                    HStack {
                        form(home.form)
                        Spacer(minLength: 4)
                        Text(l.tr("近五场", "Last five", "直近5試合")).font(.caption).foregroundStyle(Ink.quiet)
                        Spacer(minLength: 4)
                        form(away.form)
                    }
                }
                if let meeting = otherMeeting {
                    Divider()
                    meetingRow(meeting)
                }
            }
            .card()
            .accessibilityIdentifier("fixture.preview")
        }
    }

    /// The pair's other league fixture this season (the reverse fixture).
    private var otherMeeting: Fixture? {
        (l.book?.fixtures ?? []).first { $0.id != fixture.id && $0.home == fixture.away && $0.away == fixture.home }
    }

    private func perGame(_ goals: Int?, _ played: Int?) -> Double? {
        guard let goals, let played, played > 0 else { return nil }
        return Double(goals) / Double(played)
    }

    private func side(_ id: String, alignment: HorizontalAlignment) -> some View {
        HStack(spacing: 6) {
            if alignment == .leading, let c = l.club(id) { Crest(club: c, size: 26) }
            Text(l.club(id)?.name(l.language) ?? id).font(.subheadline.weight(.bold)).lineLimit(1).minimumScaleFactor(0.8)
            if alignment == .trailing, let c = l.club(id) { Crest(club: c, size: 26) }
        }
    }

    @ViewBuilder private func form(_ letters: String) -> some View {
        if letters.isEmpty { Text(verbatim: "—").font(.caption).foregroundStyle(Ink.quiet) }
        else { FormLetters(form: letters, size: 16) }
    }

    /// Values on both sides of a centred label; the better side is green.
    private func row(_ title: String, _ a: Double?, _ b: Double?, digits: Int, higherIsBetter: Bool = true) -> some View {
        let text = { (v: Double?) in v.map { String(format: "%.\(digits)f", $0) } ?? "—" }
        let better: Int? = {
            guard let a, let b, a != b else { return nil }
            return (a > b) == higherIsBetter ? 0 : 1
        }()
        let share: Double? = {
            guard let a, let b, a >= 0, b >= 0, a + b > 0, higherIsBetter else { return nil }
            return a / (a + b)
        }()
        return VStack(spacing: 3) {
            HStack {
                Text(text(a)).font(.subheadline.weight(.bold).monospacedDigit())
                    .foregroundStyle(better == 0 ? Ink.green : Ink.black).frame(minWidth: 44, alignment: .leading)
                Text(title).font(.caption).foregroundStyle(Ink.quiet).frame(maxWidth: .infinity)
                Text(text(b)).font(.subheadline.weight(.bold).monospacedDigit())
                    .foregroundStyle(better == 1 ? Color(hex: "2D5B8A") : Ink.black).frame(minWidth: 44, alignment: .trailing)
            }
            if let share {
                GeometryReader { g in
                    HStack(spacing: 2) {
                        Capsule().fill(Ink.green.opacity(better == 1 ? 0.35 : 1)).frame(width: max(2, (g.size.width - 2) * share))
                        Capsule().fill(Color(hex: "2D5B8A").opacity(better == 0 ? 0.35 : 1))
                    }
                }.frame(height: 4).accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func meetingRow(_ f: Fixture) -> some View {
        let simulated = l.saved.first { $0.id == f.id }?.score
        let real = f.status == "final" ? f.score.flatMap { $0.count == 2 ? $0 : nil } : nil
        return NavigationLink { FixtureView(id: f.id) } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(real == nil ? l.tr("本赛季另一回合", "Reverse fixture", "もう一方の対戦") : l.tr("本赛季交手", "Earlier this season", "今季の対戦"))
                        .font(.caption).foregroundStyle(Ink.quiet)
                    Text((l.club(f.home)?.name(l.language) ?? f.home) + " – " + (l.club(f.away)?.name(l.language) ?? f.away))
                        .font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                    Text(l.tr("第 \(f.round) 轮", "Matchday \(f.round)", "第\(f.round)節") + (f.kickoff.map { " · " + l.language.kickoffLabel($0) } ?? ""))
                        .font(.caption2).foregroundStyle(Ink.quiet)
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 3) {
                    if let real {
                        Text(verbatim: "\(real[0]) – \(real[1])").font(.headline.monospacedDigit())
                    }
                    if let simulated, simulated.count == 2 {
                        Text(l.tr("模拟", "Sim", "シム") + " \(simulated[0])–\(simulated[1])")
                            .font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(Ink.green)
                    }
                }
                Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.quiet)
            }
            .foregroundStyle(Ink.black).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
}
