import SwiftUI

// Match and season statistics built from the per-player match reports the app
// already stores: a side-by-side team comparison and the match's standout numbers
// for each report, and more leaderboards (saves, clean sheets, tackles...) for the
// season tables.

/// Team totals summed from one side's player rows.
struct TeamTotals: Equatable {
    var values: [String: Double] = [:]
    init(_ rows: [ReportPlayer]) {
        for row in rows { for (key, value) in row.stats { values[key, default: 0] += value } }
    }
    subscript(key: String) -> Double? { values[key] }
    /// Pass completion in percent, when passes were counted.
    var passAccuracy: Double? {
        guard let passes = values["passes"], passes > 0, let done = values["completed"] else { return nil }
        return done / passes * 100
    }
}

/// Home-versus-away bars for the main team statistics of one match.
struct TeamStatsComparison: View {
    @EnvironmentObject private var l: LeagueStore
    let home: TeamTotals
    let away: TeamTotals
    let simulated: Bool

    private struct Line: Identifiable {
        let id: String
        let title: String
        let home: Double
        let away: Double
        let digits: Int
        var suffix = ""
    }

    private var lines: [Line] {
        var out: [Line] = []
        func add(_ key: String, digits: Int = 0) {
            guard let h = home[key], let a = away[key], h + a > 0 else { return }
            out.append(Line(id: key, title: l.statLabel(key), home: h, away: a, digits: digits))
        }
        if let hp = home["passes"], let ap = away["passes"], hp + ap > 0 {
            out.append(Line(id: "share", title: l.tr("传球占比", "Share of passes", "パス比率"),
                            home: hp / (hp + ap) * 100, away: ap / (hp + ap) * 100, digits: 0, suffix: "%"))
        }
        add("shots"); add("onTarget")
        if simulated { add("simXG", digits: 2) }
        add("keyPasses"); add("passes")
        if let h = home.passAccuracy, let a = away.passAccuracy {
            out.append(Line(id: "accuracy", title: l.tr("传球成功率", "Pass accuracy", "パス成功率"), home: h, away: a, digits: 0, suffix: "%"))
        }
        add("tackles"); add("interceptions"); add("saves"); add("fouls"); add("offsides"); add("yellow"); add("red")
        return out
    }

    var body: some View {
        let rows = lines
        if !rows.isEmpty {
            VStack(spacing: 10) {
                ForEach(rows) { line in bar(line) }
            }
            .padding(.vertical, 6)
            .accessibilityElement(children: .contain)
        }
    }

    private func bar(_ line: Line) -> some View {
        let total = max(line.home + line.away, 0.0001)
        let format = "%.\(line.digits)f"
        return VStack(spacing: 4) {
            HStack {
                Text(String(format: format, line.home) + line.suffix).font(.subheadline.weight(line.home >= line.away ? .heavy : .regular).monospacedDigit())
                Spacer()
                Text(line.title).font(.caption).foregroundStyle(Ink.quiet)
                Spacer()
                Text(String(format: format, line.away) + line.suffix).font(.subheadline.weight(line.away >= line.home ? .heavy : .regular).monospacedDigit())
            }
            GeometryReader { proxy in
                HStack(spacing: 3) {
                    Capsule().fill(line.home >= line.away ? Ink.green : Ink.line)
                        .frame(width: max(3, (proxy.size.width - 3) * line.home / total))
                    Capsule().fill(line.away > line.home ? Color(hex: "2D5B8A") : Ink.line)
                }
            }.frame(height: 6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line.title)
        .accessibilityValue("\(String(format: format, line.home))\(line.suffix) – \(String(format: format, line.away))\(line.suffix)")
    }
}

/// The match's leading player in a few categories (goals, chances made, ball
/// winning, saves), read straight from the report.
struct MatchStandouts: View {
    @EnvironmentObject private var l: LeagueStore
    let rows: [ReportPlayer]

    private struct Standout: Identifiable {
        let id: String
        let title: String
        let player: ReportPlayer
        let value: String
        let icon: String
    }

    private var standouts: [Standout] {
        var out: [Standout] = []
        func best(_ id: String, _ title: String, _ icon: String, value: (ReportPlayer) -> Double, digits: Int = 0) {
            guard let top = rows.max(by: { (value($0), $1.id) < (value($1), $0.id) }), value(top) > 0 else { return }
            out.append(Standout(id: id, title: title, player: top, value: String(format: "%.\(digits)f", value(top)), icon: icon))
        }
        best("goals", l.tr("进球", "Goals", "得点"), "soccerball") { $0.stats["goals"] ?? 0 }
        best("assists", l.tr("助攻", "Assists", "アシスト"), "arrowshape.turn.up.right") { $0.stats["assists"] ?? 0 }
        best("keyPasses", l.tr("关键传球", "Key passes", "キーパス"), "sparkles") { $0.stats["keyPasses"] ?? 0 }
        best("xg", l.tr("预期进球", "xG", "期待得点"), "scope", value: { $0.stats["simXG"] ?? 0 }, digits: 2)
        best("won", l.tr("抢断 + 拦截", "Tackles + interceptions", "タックル＋インターセプト"), "shield.lefthalf.filled") { ($0.stats["tackles"] ?? 0) + ($0.stats["interceptions"] ?? 0) }
        best("saves", l.tr("扑救", "Saves", "セーブ"), "hand.raised") { $0.stats["saves"] ?? 0 }
        return out
    }

    var body: some View {
        let items = standouts
        if !items.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(items) { item in
                        VStack(alignment: .leading, spacing: 4) {
                            Label(item.title, systemImage: item.icon).font(.caption.weight(.semibold)).foregroundStyle(Ink.quiet)
                            Text(item.value).font(.title3.weight(.heavy).monospacedDigit())
                            Text(item.player.name(l.language)).font(.caption.weight(.semibold)).lineLimit(1)
                            if let club = l.club(item.player.club) {
                                Text(club.name(l.language)).font(.caption2).foregroundStyle(Ink.quiet).lineLimit(1)
                            }
                        }
                        .padding(10).frame(width: 132, alignment: .leading)
                        .background(Ink.paper, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }
}

/// One player's season total for a statistic.
struct StatLeader: Identifiable, Equatable {
    let id: String
    let name: String
    let club: String
    let value: Double
    let games: Int
}

/// Season statistics beyond goals and assists. Real match reports only carry goals,
/// assists, cards and goals conceded, so the other categories come from this save's
/// simulated matches.
enum SeasonStat: String, CaseIterable, Identifiable {
    case cleanSheets, saves, tackles, interceptions, keyPasses, shots, yellow, red
    var id: String { rawValue }
    var needsSimulation: Bool { ![.cleanSheets, .yellow, .red].contains(self) }

    @MainActor func title(_ l: LeagueStore) -> String {
        switch self {
        case .cleanSheets: return l.tr("零封榜", "Clean sheets", "無失点")
        case .saves: return l.tr("扑救榜", "Saves", "セーブ")
        case .tackles: return l.tr("抢断榜", "Tackles", "タックル")
        case .interceptions: return l.tr("拦截榜", "Interceptions", "インターセプト")
        case .keyPasses: return l.tr("关键传球榜", "Key passes", "キーパス")
        case .shots: return l.tr("射门榜", "Shots", "シュート")
        case .yellow: return l.tr("黄牌榜", "Yellow cards", "警告")
        case .red: return l.tr("红牌榜", "Red cards", "退場")
        }
    }

    /// What one report row adds to the total.
    func value(_ row: ReportPlayer) -> Double {
        switch self {
        case .cleanSheets:
            guard row.role == "GK", row.started != false, (row.stats["minutes"] ?? 0) >= 60,
                  let conceded = row.stats["conceded"] else { return 0 }
            return conceded == 0 ? 1 : 0
        default: return row.stats[rawValue] ?? 0
        }
    }

    /// Season totals: simulated reports for the simulated table, plus real reports
    /// for fixtures that were not simulated (real reports only for the real table).
    static func leaders(_ stat: SeasonStat, simulated: Bool, sim: [(fixture: String, row: ReportPlayer)],
                        real: [(fixture: String, row: ReportPlayer)]) -> [StatLeader] {
        var totals: [String: (row: ReportPlayer, value: Double, games: Int)] = [:]
        func add(_ row: ReportPlayer) {
            let appeared = row.appeared != false && (row.stats["minutes"] ?? 1) > 0
            var entry = totals[row.id] ?? (row, 0, 0)
            entry.value += stat.value(row)
            if appeared { entry.games += 1 }
            totals[row.id] = entry
        }
        let simulatedFixtures = simulated ? Set(sim.map(\.fixture)) : []
        if simulated { sim.forEach { add($0.row) } }
        for item in real where !simulatedFixtures.contains(item.fixture) { add(item.row) }
        return totals.values.filter { $0.value > 0 }
            .map { StatLeader(id: $0.row.id, name: $0.row.en, club: $0.row.club, value: $0.value, games: $0.games) }
            .sorted { ($0.value, -$0.games, $1.id) > ($1.value, -$1.games, $0.id) }
    }
}

/// A leaderboard for one of the extra statistics.
struct SeasonStatLeaders: View {
    @EnvironmentObject private var l: LeagueStore
    let stat: SeasonStat
    let simulated: Bool
    @State private var rows: [StatLeader]?

    var body: some View {
        Section {
            if let rows {
                if rows.isEmpty {
                    Text(stat.needsSimulation && !simulated
                         ? l.tr("真实比赛数据不含这一项，切换到“模拟”查看本存档模拟比赛的统计。", "Real match data does not include this. Switch to Simulated to see this save's simulated matches.", "実際の試合データにはこの項目がありません。「シミュレーション」に切り替えると、このセーブの記録を表示します。")
                         : l.tr("暂无统计", "No totals yet", "記録はまだありません"))
                        .foregroundStyle(.secondary)
                }
                ForEach(Array(rows.prefix(30).enumerated()), id: \.element.id) { index, row in
                    leaderRow(index + 1, row)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        } footer: {
            Text(stat.needsSimulation
                 ? l.tr("真实比赛只有进球、助攻、红黄牌和失球数据，这一项只统计本存档模拟过的比赛。", "Real match data only has goals, assists, cards and goals conceded, so this counts only the matches simulated in this save.", "実際の試合データは得点・アシスト・警告・失点のみのため、この項目はこのセーブでシミュレーションした試合だけを集計します。")
                 : l.tr("零封：门将首发且出场 60 分钟以上未失球。", "Clean sheet: a goalkeeper who started and played at least 60 minutes without conceding.", "無失点：先発GKが60分以上出場し失点なし。"))
        }
        .task(id: "\(stat.rawValue)-\(simulated)-\(l.saved.count)-\(l.reportVersion)") { load() }
    }

    private func load() {
        rows = SeasonStat.leaders(stat, simulated: simulated,
                                  sim: simulated ? l.fixtureReports(true) : [], real: l.fixtureReports(false))
    }

    private func leaderRow(_ rank: Int, _ row: StatLeader) -> some View {
        let player = l.book?.players.first { $0.id == row.id }
        let value = String(Int(row.value))
        return NavigationLink {
            if let player { PlayerView(p: player) } else { Text(row.name) }
        } label: {
            HStack(spacing: 8) {
                Text("\(rank)").font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(Ink.quiet).frame(minWidth: 22, alignment: .leading)
                if let club = l.club(row.club) { Crest(club: club, size: 22) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(player?.name(l.language) ?? row.name).font(.subheadline.weight(.semibold))
                    Text(l.tr("\(row.games) 场", "\(row.games) apps", "\(row.games)試合")).font(.caption2).foregroundStyle(Ink.quiet)
                }
                Spacer()
                Text(value).font(.headline.monospacedDigit())
            }
        }
    }
}
