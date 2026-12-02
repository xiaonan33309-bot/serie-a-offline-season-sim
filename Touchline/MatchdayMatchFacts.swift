import SwiftUI

struct MatchdayFact: Identifiable {
    enum Kind: Hashable { case goalsFor, goalsAgainst, points }
    let id: Kind
    let home: Int
    let away: Int
    let homeGames: Int
    let awayGames: Int

    static func comparison(for fixture: Fixture, fixtures: [Fixture], standings: [Standing]) -> [Self] {
        func dateKey(_ game: Fixture) -> String {
            game.kickoff.map { String(Date(timeIntervalSince1970: $0).ISO8601Format().prefix(10)) } ?? game.day
        }
        let cutoff = dateKey(fixture)
        let finals = fixtures.compactMap { game -> (game: Fixture, day: String, score: [Int])? in
            guard game.status == "final", game.id != fixture.id,
                  [fixture.home, fixture.away].contains(game.home) || [fixture.home, fixture.away].contains(game.away),
                  let score = game.score, score.count == 2 else { return nil }
            let day = dateKey(game)
            guard day < cutoff || (day == cutoff && (game.kickoff ?? .infinity) < (fixture.kickoff ?? 0)) else { return nil }
            return (game, day, score)
        }.sorted {
            ($0.day, $0.game.kickoff ?? 0, $0.game.id) > ($1.day, $1.game.kickoff ?? 0, $1.game.id)
        }
        func totals(_ club: String) -> (played: Int, scored: Int, conceded: Int) {
            let recent = finals.lazy.filter { $0.game.home == club || $0.game.away == club }.prefix(5)
            return recent.reduce((0, 0, 0)) { sum, match in
                let side = match.game.home == club ? 0 : 1
                return (sum.0 + 1, sum.1 + match.score[side], sum.2 + match.score[1 - side])
            }
        }
        let home = totals(fixture.home), away = totals(fixture.away)
        var metrics = [Self]()
        if home.played > 0, away.played > 0 {
            metrics.append(Self(id: .goalsFor, home: home.scored, away: away.scored, homeGames: home.played, awayGames: away.played))
            metrics.append(Self(id: .goalsAgainst, home: home.conceded, away: away.conceded, homeGames: home.played, awayGames: away.played))
        }
        if let h = standings.first(where: { $0.club == fixture.home }), let a = standings.first(where: { $0.club == fixture.away }),
           let hp = h.pts, let ap = a.pts, let hg = h.gp, let ag = a.gp, hg > 0 || ag > 0 {
            metrics.append(Self(id: .points, home: hp, away: ap, homeGames: hg, awayGames: ag))
        }
        return metrics
    }
}

struct MatchdayMatchFacts: View {
    @EnvironmentObject private var league: LeagueStore
    let fixture: Fixture
    let isVisible: Bool

    var body: some View {
        if fixture.status != "final", let season = league.book,
           let home = league.club(fixture.home), let away = league.club(fixture.away) {
            let facts = MatchdayFact.comparison(for: fixture, fixtures: season.fixtures, standings: league.standings(false))
            if !facts.isEmpty {
                MatchdayFactStrip(home: home, away: away, facts: facts, language: league.language, isVisible: isVisible)
                    .id(fixture.id)
            }
        }
    }
}

private struct MatchdayFactStrip: View {
    let home: Club
    let away: Club
    let facts: [MatchdayFact]
    let language: Language
    let isVisible: Bool
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
    @State private var chosen = MatchdayFact.Kind.goalsFor
    @State private var manuallyChosen = false
    @State private var inViewport = false

    private func advance(_ step: Int, manual: Bool) {
        if manual { manuallyChosen = true }
        let index = facts.firstIndex { $0.id == chosen } ?? 0
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
            chosen = facts[(index + step + facts.count) % facts.count].id
        }
    }

    var body: some View {
        let fact = facts.first { $0.id == chosen } ?? facts[0]
        let canRotate = isVisible && inViewport && phase == .active && !reduceMotion && !voiceOver && !switchControl
            && !manuallyChosen && facts.count > 1
        let caption = title(fact)
        VStack(spacing: 4) {
            HStack(spacing: 6) {
                Text(verbatim: home.id).font(.caption2.bold()).foregroundStyle(.white.opacity(0.8))
                Text("\(fact.home)").font(.headline.monospacedDigit()).contentTransition(.numericText())
                Spacer(minLength: 0)
                HStack(spacing: 3) {
                    Text(caption).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
                    if facts.count > 1 { Image(systemName: "chevron.forward").font(.caption2.bold()) }
                }
                Spacer(minLength: 0)
                Text("\(fact.away)").font(.headline.monospacedDigit()).contentTransition(.numericText())
                Text(verbatim: away.id).font(.caption2.bold()).foregroundStyle(.white.opacity(0.8))
            }
            if fact.id != .points, fact.homeGames != fact.awayGames {
                Text(language.text("主队近\(fact.homeGames)场 · 客队近\(fact.awayGames)场",
                                   "Home: last \(fact.homeGames) · Away: last \(fact.awayGames)",
                                   "ホーム直近\(fact.homeGames)試合 · アウェイ直近\(fact.awayGames)試合"))
                    .font(.caption2).foregroundStyle(.white.opacity(0.85))
            }
            GeometryReader { proxy in
                let total = fact.home + fact.away
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.25))
                    if total > 0, fact.home >= 0, fact.away >= 0 {
                        let drawable = max(0, proxy.size.width - (fact.home > 0 && fact.away > 0 ? 2 : 0))
                        let homeWidth = drawable * CGFloat(fact.home) / CGFloat(total)
                        HStack(spacing: 2) {
                            if fact.home > 0 { Capsule().fill(barColor(home.homeKit)).frame(width: homeWidth) }
                            if fact.away > 0 {
                                Capsule().fill(barColor(away.awayKit))
                                    .overlay {
                                        // Texture distinguishes the away kit even when both clubs wear white.
                                        Path { path in
                                            path.move(to: CGPoint(x: 0, y: 1.5))
                                            path.addLine(to: CGPoint(x: drawable - homeWidth, y: 1.5))
                                        }.stroke(.black.opacity(0.5), style: StrokeStyle(lineWidth: 3, dash: [1, 5]))
                                    }.clipShape(Capsule()).frame(width: drawable - homeWidth)
                            }
                        }
                    }
                }
            }.frame(height: 3).accessibilityHidden(true)
        }
        .foregroundStyle(.white).frame(minHeight: 44)
        .contentShape(Rectangle())
        .onTapGesture { if facts.count > 1 { advance(1, manual: true) } }
        .simultaneousGesture(DragGesture(minimumDistance: 18).onEnded { drag in
            let delta = drag.translation
            guard facts.count > 1, abs(delta.width) > abs(delta.height) * 1.5 else { return }
            advance(delta.width < 0 ? 1 : -1, manual: true)
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(caption)
        .accessibilityValue(accessibleValues(fact))
        .accessibilityHint(facts.count > 1 ? language.text("上下轻扫切换对比项目", "Swipe up or down to compare another statistic", "上下にスワイプして比較項目を切り替えます") : "")
        .accessibilityAdjustableAction { direction in
            if facts.count > 1 { advance(direction == .increment ? 1 : -1, manual: true) }
        }
        .background {
            GeometryReader { proxy in
                let visible = proxy.bounds(of: .scrollView)?.intersects(CGRect(origin: .zero, size: proxy.size)) ?? true
                Color.clear.onChange(of: visible, initial: true) { _, value in inViewport = value }
            }
        }
        .task(id: canRotate ? facts.map(\.id) : []) {
            guard canRotate else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(7)) } catch { return }
                advance(1, manual: false)
            }
        }
    }

    private func title(_ fact: MatchdayFact) -> String {
        if fact.id == .points { return language.text("真实积分", "League points", "実際の勝点") }
        let goals = fact.id == .goalsFor
        let label = goals ? language.text("进球", "Goals for", "得点") : language.text("失球", "Goals against", "失点")
        guard fact.homeGames == fact.awayGames else { return label }
        let n = fact.homeGames
        return language.text("近\(n)场\(label)", "\(label) · last \(n)", "直近\(n)試合の\(label)")
    }

    private func accessibleValues(_ fact: MatchdayFact) -> String {
        let h = home.name(language), a = away.name(language)
        return language.text("主队\(h)，\(fact.home)；客队\(a)，\(fact.away)。主队\(fact.homeGames)场，客队\(fact.awayGames)场。",
                             "Home, \(h), \(fact.home). Away, \(a), \(fact.away). Home games: \(fact.homeGames). Away games: \(fact.awayGames).",
                             "ホーム、\(h)、\(fact.home)。アウェイ、\(a)、\(fact.away)。ホーム\(fact.homeGames)試合、アウェイ\(fact.awayGames)試合。")
    }

    // Lift dark kits on the charcoal scoreboard while keeping each club's hue.
    private func barColor(_ hex: String) -> Color {
        let rgb = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x91A69E
        let r = Double((rgb >> 16) & 255) / 255, g = Double((rgb >> 8) & 255) / 255, b = Double(rgb & 255) / 255
        let lightness = 0.21 * r + 0.72 * g + 0.07 * b
        let lift = lightness < 0.62 ? (0.62 - lightness) / (1 - lightness) : 0
        return Color(red: r + (1 - r) * lift, green: g + (1 - g) * lift, blue: b + (1 - b) * lift)
    }
}
