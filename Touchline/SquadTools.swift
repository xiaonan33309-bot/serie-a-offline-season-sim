import SwiftUI

// Squad management pages that management games give every club: a depth chart
// for the chosen formation, sorting the squad by rating, and a side-by-side player
// comparison.

enum RosterSort: String, CaseIterable, Identifiable {
    case number, rating, name
    var id: String { rawValue }
    @MainActor func title(_ l: LeagueStore) -> String {
        switch self {
        case .number: return l.tr("按号码", "By number", "背番号順")
        case .rating: return l.tr("按评分", "By rating", "評価順")
        case .name: return l.tr("按姓名", "By name", "名前順")
        }
    }
    @MainActor func sorted(_ players: [Player], language: Language) -> [Player] {
        switch self {
        case .number: return players.sorted { ($0.number ?? 999, $0.id) < ($1.number ?? 999, $1.id) }
        case .rating: return players.sorted { ($0.ratings?.overall ?? -1, -($0.number ?? 999), $1.id) > ($1.ratings?.overall ?? -1, -($1.number ?? 999), $0.id) }
        case .name: return players.sorted { ($0.name(language), $0.id) < ($1.name(language), $1.id) }
        }
    }
}

/// Role each formation line asks for: keeper, defence, midfield lines, attack.
func formationLineRoles(_ shape: String) -> [(role: String, slots: Int)] {
    let lines = formationLines(shape)
    return lines.enumerated().map { index, range in
        let role = index == 0 ? "GK" : index == 1 ? "DF" : index == lines.count - 1 ? "FW" : "MF"
        return (role, range.count)
    }
}

/// How well covered each position is for the club's chosen formation: who starts,
/// who backs them up, and whether the line has enough fit players.
struct SquadDepthView: View {
    @EnvironmentObject private var l: LeagueStore
    let club: Club

    var body: some View {
        let draft = l.draft(club.id)
        let next = l.upcomingFixtures(for: club.id, at: l.now).first?.id
        let starters = Set(l.lineup(club.id, draft, before: next).compactMap { $0 })
        let squad = l.seasonSquad(club.id, before: next)
        var needs: [String: Int] = [:]
        for line in formationLineRoles(draft.shape) { needs[line.role, default: 0] += line.slots }
        let roles = ["GK", "DF", "MF", "FW"]
        return List {
            Section {
                HStack {
                    Text(l.tr("当前阵型", "Formation", "フォーメーション")).foregroundStyle(Ink.quiet)
                    Spacer()
                    Text(draft.shape).font(.headline.monospacedDigit())
                }
                NavigationLink(l.tr("调整阵型与首发", "Edit formation and XI", "フォーメーション・先発を編集")) {
                    LineupView(club: club, fixtureID: l.upcomingFixtures(for: club.id, at: l.now).first?.id)
                }
            } footer: {
                Text(l.tr("每个位置需要的人数来自当前阵型。可用球员不少于需要人数的两倍为“充足”。",
                          "Slots per position come from the current formation. A position is well covered with at least twice as many fit players as slots.",
                          "各ポジションの必要人数は現在のフォーメーションから算出。出場可能な選手が必要人数の2倍以上なら「十分」。"))
            }
            ForEach(roles, id: \.self) { role in
                let group = RosterSort.rating.sorted(squad.filter { $0.role == role }, language: l.language)
                let fit = group.filter { !["out", "suspended"].contains($0.availability) && $0.seasonAbsence == nil }
                let need = needs[role] ?? 0
                Section {
                    ForEach(group) { p in
                        NavigationLink { PlayerView(p: p) } label: { depthRow(p, starting: starters.contains(p.id)) }
                    }
                } header: {
                    HStack {
                        Text(positionName(role, l: l))
                        Spacer()
                        coverage(fit: fit.count, need: need)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(l.tr("阵容深度", "Squad depth", "選手層")).navigationBarTitleDisplayMode(.inline)
    }

    private func coverage(fit: Int, need: Int) -> some View {
        let (text, color): (String, Color) = need == 0 ? (l.tr("\(fit) 人可用", "\(fit) fit", "\(fit)人出場可"), Ink.quiet)
            : fit >= need * 2 ? (l.tr("充足 · \(fit)/\(need)", "Well covered · \(fit)/\(need)", "十分 · \(fit)/\(need)"), Ink.green)
            : fit > need ? (l.tr("偏薄 · \(fit)/\(need)", "Thin · \(fit)/\(need)", "やや薄い · \(fit)/\(need)"), Color(hex: "A86A12"))
            : (l.tr("不足 · \(fit)/\(need)", "Short · \(fit)/\(need)", "不足 · \(fit)/\(need)"), Color(hex: "A33A3A"))
        return Text(text).font(.caption.weight(.bold)).foregroundStyle(color).textCase(nil)
    }

    private func depthRow(_ p: Player, starting: Bool) -> some View {
        let unavailable = ["out", "suspended"].contains(p.availability) || p.seasonAbsence != nil
        return HStack(spacing: 10) {
            Text(p.number.map(String.init) ?? "–").font(.subheadline.weight(.heavy).monospacedDigit())
                .frame(minWidth: 28).foregroundStyle(Ink.forest)
            VStack(alignment: .leading, spacing: 1) {
                Text(p.name(l.language)).font(.subheadline.weight(.semibold))
                    .strikethrough(unavailable)
                Text(starting ? l.tr("首发", "Starter", "先発") : unavailable ? (p.seasonAbsence != nil ? seasonAbsenceText(p, l: l) : l.health(p.availability)) : l.tr("替补", "Backup", "控え"))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(starting ? Ink.green : unavailable ? Color(hex: "92411C") : Ink.quiet)
            }
            Spacer()
            RatingChip(rating: p.ratings, role: p.role)
        }
        .opacity(unavailable ? 0.6 : 1)
    }
}

/// Two players side by side: overall, each rated attribute and season numbers.
struct PlayerCompareView: View {
    @EnvironmentObject private var l: LeagueStore
    let first: Player
    @State private var secondID: String?
    @State private var picking = false

    private static let outfield = ["finishing", "longShots", "heading", "dribbling", "technique", "passing", "vision", "crossing", "longPassing",
                                   "tackling", "marking", "interceptions", "positioning", "aerial", "pace", "strength", "stamina", "discipline", "experience"]
    private static let keeper = ["reflexes", "diving", "handling", "oneOnOne", "positioning", "aerial", "commanding", "sweeping", "distribution", "kicking", "experience"]

    var body: some View {
        let players = l.book?.players ?? []
        let a = players.first { $0.id == first.id } ?? first
        let b = secondID.flatMap { id in players.first { $0.id == id } }
        let names = attributeNames(l)
        List {
            Section {
                HStack(alignment: .top, spacing: 8) {
                    header(a).frame(maxWidth: .infinity)
                    Text("VS").font(.caption.weight(.heavy)).foregroundStyle(Ink.quiet).padding(.top, 20)
                    Button { picking = true } label: {
                        if let b { header(b) } else {
                            VStack(spacing: 6) {
                                Image(systemName: "plus.circle.fill").font(.largeTitle).foregroundStyle(Ink.green)
                                Text(l.tr("选择球员", "Choose a player", "選手を選択")).font(.subheadline.weight(.semibold))
                            }.padding(.vertical, 12)
                        }
                    }.buttonStyle(.plain).frame(maxWidth: .infinity).accessibilityIdentifier("compare.pick")
                }
            }
            if let b, let ra = a.ratings, let rb = b.ratings {
                Section(l.tr("评分对比 · 满分 100", "Ratings · out of 100", "評価比較 · 100点満点")) {
                    compareRow(l.tr("总评", "Overall", "総合"), Double(ra.overall), Double(rb.overall), digits: 0, bold: true)
                    let keys = (ra.group == "GK" && rb.group == "GK") ? Self.keeper : Self.outfield
                    ForEach(keys.filter { ra.attrs[$0] != nil && rb.attrs[$0] != nil }, id: \.self) { key in
                        compareRow(names[key] ?? key, Double(ra.attrs[key] ?? 0), Double(rb.attrs[key] ?? 0), digits: 0)
                    }
                }
                Section(l.tr("本赛季真实数据", "This season (real)", "今季の実データ")) {
                    seasonRow(l.tr("出场", "Appearances", "出場"), a.publicStats?.games, b.publicStats?.games)
                    seasonRow(l.tr("进球", "Goals", "得点"), a.publicStats?.goals, b.publicStats?.goals)
                    seasonRow(l.tr("助攻", "Assists", "アシスト"), a.publicStats?.assists, b.publicStats?.assists)
                    if a.role == "GK" || b.role == "GK" {
                        seasonRow(l.tr("失球", "Conceded", "失点"), a.publicStats?.conceded, b.publicStats?.conceded, higherIsBetter: false)
                    }
                }
            } else if b != nil {
                Text(l.tr("其中一名球员还没有评分。", "One of these players has no rating yet.", "どちらかの選手にまだ評価がありません。")).foregroundStyle(.secondary)
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(l.tr("球员对比", "Compare players", "選手比較")).navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $picking) {
            NavigationStack { PlayerPicker(excluding: a.id, role: a.role) { secondID = $0; picking = false } }
        }
    }

    private func header(_ p: Player) -> some View {
        VStack(spacing: 4) {
            if let club = l.club(p.club) { Crest(club: club, size: 34) }
            Text(p.name(l.language)).font(.subheadline.weight(.bold)).multilineTextAlignment(.center).lineLimit(2)
            Text(positionName(p.role, l: l)).font(.caption).foregroundStyle(Ink.quiet)
        }.padding(.vertical, 6)
    }

    private func compareRow(_ title: String, _ a: Double, _ b: Double, digits: Int, bold: Bool = false, higherIsBetter: Bool = true) -> some View {
        let format = "%.\(digits)f"
        let aWins = higherIsBetter ? a > b : a < b, bWins = higherIsBetter ? b > a : b < a
        return VStack(spacing: 4) {
            HStack {
                Text(String(format: format, a)).font((bold ? Font.title3 : .subheadline).weight(aWins ? .heavy : .regular).monospacedDigit())
                    .foregroundStyle(aWins ? Ink.green : Ink.black)
                Spacer()
                Text(title).font(.caption).foregroundStyle(Ink.quiet)
                Spacer()
                Text(String(format: format, b)).font((bold ? Font.title3 : .subheadline).weight(bWins ? .heavy : .regular).monospacedDigit())
                    .foregroundStyle(bWins ? Color(hex: "2D5B8A") : Ink.black)
            }
            if !bold {
                GeometryReader { proxy in
                    let half = (proxy.size.width - 6) / 2
                    HStack(spacing: 6) {
                        HStack { Spacer(minLength: 0); Capsule().fill(aWins ? Ink.green : Ink.line).frame(width: half * min(1, a / 100)) }
                        HStack { Capsule().fill(bWins ? Color(hex: "2D5B8A") : Ink.line).frame(width: half * min(1, b / 100)); Spacer(minLength: 0) }
                    }
                }.frame(height: 5)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue("\(String(format: format, a)) – \(String(format: format, b))")
    }

    @ViewBuilder private func seasonRow(_ title: String, _ a: Double?, _ b: Double?, higherIsBetter: Bool = true) -> some View {
        if a != nil || b != nil {
            compareRow(title, a ?? 0, b ?? 0, digits: 0, bold: true, higherIsBetter: higherIsBetter)
        }
    }
}

/// Search every squad in the league for a player to compare with.
private struct PlayerPicker: View {
    @EnvironmentObject private var l: LeagueStore
    @Environment(\.dismiss) private var dismiss
    let excluding: String
    let role: String
    let choose: (String) -> Void
    @State private var search = ""
    @State private var sameRole = true

    var body: some View {
        let players = (l.book?.players ?? []).filter { p in
            p.id != excluding && p.ratings != nil && (!sameRole || p.role == role)
                && (search.isEmpty || p.matchesName(search) || p.original?.localizedCaseInsensitiveContains(search) == true)
        }
        let shown = Array(RosterSort.rating.sorted(players, language: l.language).prefix(80))
        List {
            Toggle(l.tr("只看同位置（\(positionName(role, l: l))）", "Same position only (\(positionName(role, l: l)))", "同じポジションのみ（\(positionName(role, l: l))）"), isOn: $sameRole)
            ForEach(shown) { p in
                Button { choose(p.id) } label: {
                    HStack(spacing: 10) {
                        if let club = l.club(p.club) { Crest(club: club, size: 24) }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(p.name(l.language)).font(.subheadline.weight(.semibold)).foregroundStyle(Ink.black)
                            Text(l.club(p.club)?.name(l.language) ?? p.club).font(.caption).foregroundStyle(Ink.quiet)
                        }
                        Spacer()
                        RatingChip(rating: p.ratings, role: p.role)
                    }
                }
            }
        }
        .listStyle(.plain)
        .searchable(text: $search, prompt: l.tr("搜索球员", "Find a player", "選手を検索"))
        .navigationTitle(l.tr("选择对比球员", "Compare with", "比較する選手")).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(l.tr("取消", "Cancel", "キャンセル")) { dismiss() } } }
    }
}
