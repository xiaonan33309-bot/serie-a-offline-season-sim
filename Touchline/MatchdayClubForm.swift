import SwiftUI

struct MatchdayClubForm: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var selectedID: String?
    let club: Club

    private struct Result: Identifiable {
        let fixture: Fixture
        let dateKey: String
        let homeGoals: Int
        let awayGoals: Int
        let margin: Int
        var id: String { fixture.id }
    }

    private var results: [Result] {
        let completed = (league.book?.fixtures ?? []).compactMap { fixture -> Result? in
            guard fixture.status == "final", fixture.home == club.id || fixture.away == club.id,
                  let score = fixture.score, score.count == 2 else { return nil }
            let day = fixture.kickoff.map { String(Date(timeIntervalSince1970: $0).ISO8601Format().prefix(10)) } ?? fixture.day
            let margin = (score[0] - score[1]) * (fixture.home == club.id ? 1 : -1)
            return Result(fixture: fixture, dateKey: day, homeGoals: score[0], awayGoals: score[1], margin: margin)
        }
        return Array(completed.sorted {
            ($0.dateKey, $0.fixture.kickoff ?? 0, $0.fixture.round, $0.id) <
            ($1.dateKey, $1.fixture.kickoff ?? 0, $1.fixture.round, $1.id)
        }.suffix(5))
    }

    var body: some View {
        let recent = results
        if let match = recent.first(where: { $0.id == selectedID }) ?? recent.last {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline) {
                    Text(league.tr("本队近况", "Club form", "直近の成績")).font(.headline)
                    Spacer(minLength: 8)
                    Text(league.tr("真实赛果", "Real results", "実際の結果")).font(.caption).foregroundStyle(Ink.quiet)
                }
                if typeSize.isAccessibilitySize {
                    ScrollView(.horizontal) { resultButtons(recent, selected: match.id) }
                } else {
                    resultButtons(recent, selected: match.id)
                }
                Divider()
                NavigationLink {
                    ReportView(sim: false, id: match.id)
                } label: {
                    HStack(spacing: 6) {
                        Text(clubName(match.fixture.home)).frame(maxWidth: .infinity, alignment: .leading)
                        Text("\(match.homeGoals) – \(match.awayGoals)").font(.headline.monospacedDigit())
                            .contentTransition(.numericText())
                        Text(clubName(match.fixture.away)).frame(maxWidth: .infinity, alignment: .trailing)
                        Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Ink.quiet)
                    }
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(resultDescription(match))
                .accessibilityHint(league.tr("打开真实比赛报告", "Open real match report", "実際の試合記録を開きます"))
                if let saved = league.saved.first(where: { $0.id == match.id }) {
                    Divider()
                    NavigationLink {
                        SavedMatchReplay(id: match.id)
                    } label: {
                        HStack(spacing: 6) {
                            Label(league.tr("模拟比赛回放", "Simulation replay", "シミュレーションのリプレイ"),
                                  systemImage: "play.rectangle")
                            Spacer(minLength: 4)
                            if saved.score.count == 2 {
                                Text("\(saved.score[0]) – \(saved.score[1])").monospacedDigit()
                            }
                            Image(systemName: "chevron.forward").font(.caption2.bold())
                        }.font(.subheadline.weight(.semibold)).foregroundStyle(Ink.green)
                            .frame(minHeight: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 2)
            .foregroundStyle(Ink.black)
            .background(.white, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func resultButtons(_ items: [Result], selected: String) -> some View {
        HStack(spacing: 5) {
            ForEach(items) { item in
                let active = item.id == selected
                let tint = item.margin > 0 ? Ink.green : item.margin < 0 ? Color(hex: "993F35") : Ink.quiet
                Button {
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { selectedID = item.id }
                } label: {
                    HStack(spacing: 3) {
                        Text(item.margin > 0 ? league.tr("胜", "W", "勝") : item.margin < 0 ? league.tr("负", "L", "敗") : league.tr("平", "D", "分"))
                            .font(.subheadline.bold())
                        Text("\(item.fixture.round)").font(.caption.monospacedDigit())
                    }
                    .padding(.horizontal, 5).padding(.vertical, 4)
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(active ? Color.white : tint)
                    .background(active ? tint : tint.opacity(0.10), in: RoundedRectangle(cornerRadius: 6))
                    .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(resultDescription(item))
                .accessibilityAddTraits(active ? .isSelected : [])
            }
        }
    }

    private func clubName(_ id: String) -> String { league.club(id)?.name(league.language) ?? id }

    private func round(_ f: Fixture) -> String {
        league.tr("第 \(f.round) 轮", "Matchday \(f.round)", "第\(f.round)節")
    }

    private func resultDescription(_ item: Result) -> String {
        "\(round(item.fixture)) · \(clubName(item.fixture.home)) \(item.homeGoals) – \(item.awayGoals) \(clubName(item.fixture.away))"
    }
}
