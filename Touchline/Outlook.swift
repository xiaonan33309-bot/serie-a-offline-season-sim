import SwiftUI

// Shared building blocks for the redesigned pages: cards, section headers,
// pre-match forecasts, the power ranking and the simulation centre.

struct CardSurface: ViewModifier {
    var dark = false
    func body(content: Content) -> some View {
        content
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(dark ? AnyShapeStyle(LinearGradient(colors: [Color(hex: "173D34"), Color(hex: "102F28")],
                                                             startPoint: .topLeading, endPoint: .bottomTrailing))
                             : AnyShapeStyle(Color.white),
                        in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(dark ? Color.clear : Ink.line.opacity(0.7), lineWidth: 1))
    }
}
extension View {
    func card(dark: Bool = false) -> some View { modifier(CardSurface(dark: dark)) }
}

struct SectionTitle: View {
    let title: String
    var detail: String?
    var systemImage: String?
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let systemImage { Image(systemName: systemImage).font(.subheadline.weight(.bold)).foregroundStyle(Ink.green) }
            Text(title).font(.headline)
            Spacer(minLength: 6)
            if let detail { Text(detail).font(.caption).foregroundStyle(Ink.quiet).multilineTextAlignment(.trailing) }
        }.foregroundStyle(Ink.black)
    }
}

private func percent(_ value: Double) -> String { "\(Int((value * 100).rounded()))%" }

/// Three-way win/draw/win bar. `dark` adapts the labels to the green match card.
struct ForecastBar: View {
    @EnvironmentObject private var l: LeagueStore
    let forecast: MatchForecast
    var dark = false
    var compact = false
    private var colors: [Color] { [Ink.green, Color(hex: "B9C2BC"), Color(hex: "2D5B8A")] }
    var body: some View {
        let p = forecast.probs.count == 3 ? forecast.probs : [1/3, 1/3, 1/3]
        VStack(alignment: .leading, spacing: compact ? 3 : 6) {
            GeometryReader { proxy in
                HStack(spacing: 2) {
                    ForEach(0..<3, id: \.self) { i in
                        Rectangle().fill(dark && i == 1 ? Color.white.opacity(0.45) : (dark && i == 0 ? Ink.leaf : colors[i]))
                            .frame(width: max(3, (proxy.size.width - 4) * p[i]))
                    }
                }
            }
            .frame(height: compact ? 6 : 10)
            .clipShape(Capsule())
            if !compact {
                HStack {
                    label(l.tr("主胜","Home","ホーム勝"), p[0], alignment: .leading)
                    Spacer()
                    label(l.tr("平","Draw","引分"), p[1], alignment: .center)
                    Spacer()
                    label(l.tr("客胜","Away","アウェイ勝"), p[2], alignment: .trailing)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(l.tr("胜平负预测","Win, draw, loss forecast","勝敗予測"))
        .accessibilityValue("\(percent(p[0])), \(percent(p[1])), \(percent(p[2]))")
    }
    private func label(_ title: String, _ value: Double, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 0) {
            Text(percent(value)).font(.subheadline.weight(.heavy).monospacedDigit())
            Text(title).font(.caption2).opacity(0.75)
        }.foregroundStyle(dark ? .white : Ink.black)
    }
}

/// Pre-match forecast: probabilities, expected goals and the most likely scores.
struct ForecastPanel: View {
    @EnvironmentObject private var l: LeagueStore
    let fixture: Fixture
    var dark = false
    var body: some View {
        if let forecast = l.forecast(fixture.id) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    Label(l.tr("赛前预测","Pre-match forecast","試合前予測"), systemImage: "chart.bar.xaxis")
                        .font(.caption.weight(.heavy))
                        .foregroundStyle(dark ? Ink.leaf : Ink.green)
                    Spacer()
                    if forecast.goals.count == 2 {
                        Text(l.tr("预期进球","xG","期待得点") + String(format: " %.1f : %.1f", forecast.goals[0], forecast.goals[1]))
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .foregroundStyle(dark ? .white.opacity(0.85) : Ink.quiet)
                    }
                }
                ForecastBar(forecast: forecast, dark: dark)
                if let likely = forecast.likely, !likely.isEmpty {
                    HStack(spacing: 6) {
                        Text(l.tr("最可能比分","Likeliest","可能性の高いスコア")).font(.caption2).opacity(0.75)
                        ForEach(Array(likely.prefix(3).enumerated()), id: \.offset) { _, item in
                            Text(verbatim: "\(item.score.first ?? 0)–\(item.score.last ?? 0) · \(percent(item.p))")
                                .font(.caption2.weight(.bold).monospacedDigit())
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(dark ? Color.white.opacity(0.12) : Ink.paper, in: Capsule())
                        }
                    }.foregroundStyle(dark ? .white : Ink.black)
                }
                Text(basis(forecast)).font(.caption2).foregroundStyle(dark ? .white.opacity(0.6) : Ink.quiet)
            }
        }
    }
    private func basis(_ forecast: MatchForecast) -> String {
        let date = forecast.asOf ?? "—"
        return l.tr("动态攻防评分模型，依据 \(date) 前的意甲和意乙赛果。模拟结果仍有随机性。",
                    "Dynamic attack and defence ratings from Serie A and Serie B results before \(date). Simulations still vary.",
                    "\(date)までのセリエA・Bの結果に基づく攻守レーティング。シミュレーション結果には偶然性があります。")
    }
}

/// Compact home-win percentage for list rows.
struct ForecastChip: View {
    @EnvironmentObject private var l: LeagueStore
    let fixture: Fixture
    var body: some View {
        if let forecast = l.forecast(fixture.id), forecast.probs.count == 3 {
            VStack(alignment: .trailing, spacing: 3) {
                Text(verbatim: "\(percent(forecast.probs[0])) · \(percent(forecast.probs[1])) · \(percent(forecast.probs[2]))")
                    .font(.caption2.weight(.semibold).monospacedDigit()).foregroundStyle(Ink.quiet)
                ForecastBar(forecast: forecast, compact: true).frame(width: 92)
            }
        }
    }
}

/// Power ranking from the dynamic ratings, updated with every new result.
struct PowerRankingView: View {
    @EnvironmentObject private var l: LeagueStore
    var body: some View {
        List {
            Section {
                ForEach(Array((l.outlook?.table ?? []).enumerated()), id: \.element.club) { index, row in
                    HStack(spacing: 10) {
                        Text("\(index + 1)").font(.subheadline.weight(.heavy).monospacedDigit())
                            .frame(width: 24, alignment: .trailing).foregroundStyle(Ink.quiet)
                        if let club = l.club(row.club) { Crest(club: club, size: 28) }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(l.club(row.club)?.name(l.language) ?? row.club).font(.subheadline.bold())
                                .foregroundStyle(row.club == l.clubID ? Ink.green : Ink.black)
                            Text(l.tr("场均进 \(String(format: "%.2f", row.goalsFor)) · 失 \(String(format: "%.2f", row.goalsAgainst))",
                                      "Scores \(String(format: "%.2f", row.goalsFor)) · concedes \(String(format: "%.2f", row.goalsAgainst))",
                                      "得点 \(String(format: "%.2f", row.goalsFor)) · 失点 \(String(format: "%.2f", row.goalsAgainst))"))
                                .font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
                        }
                        Spacer(minLength: 6)
                        ratingBadge(row.rating)
                    }
                    .frame(minHeight: 48)
                    .accessibilityElement(children: .combine)
                }
            } header: {
                Text(l.tr("实力指数 = (进攻 − 防守) × 100，0 为意甲平均水平。每有新赛果就会重新计算。",
                          "Rating = (attack − defence) × 100; 0 is a Serie A average side. It is recalculated after every result.",
                          "指数＝（攻撃−守備）×100。0がセリエAの平均。新しい結果ごとに再計算します。"))
                    .font(.caption).textCase(nil).foregroundStyle(Ink.quiet)
            } footer: {
                if let through = l.outlook?.through {
                    Text(l.tr("数据截至 \(through)。来源：openfootball 公开赛果（2017 年起）。","Results through \(through). Source: openfootball open results since 2017.","\(through)までの結果。出典：openfootball（2017年以降）。"))
                        .font(.caption2)
                }
            }
        }.listStyle(.plain)
    }
    private func ratingBadge(_ value: Double) -> some View {
        Text(value >= 0 ? "+\(Int(value.rounded()))" : "\(Int(value.rounded()))")
            .font(.subheadline.weight(.heavy).monospacedDigit())
            .foregroundStyle(value >= 0 ? Ink.green : Color(hex: "A33A3A"))
            .frame(minWidth: 48, alignment: .trailing)
    }
}

/// Status of the automatic public-data update that runs when the app opens.
struct AutoUpdateStatus: View {
    @EnvironmentObject private var l: LeagueStore
    var body: some View {
        HStack(spacing: 8) {
            if l.autoUpdating || l.syncing {
                ProgressView().controlSize(.small)
                Text(l.tr("正在更新赛程、比分和实力评分…","Updating fixtures, scores and ratings…","日程・スコア・レーティングを更新中…"))
            } else if let date = l.lastAutoUpdate ?? l.lastSync {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Ink.green)
                Text(l.tr("公开数据已更新","Public data updated","公開データを更新済み") + " · " + date.formatted(.dateTime.month().day().hour().minute().locale(l.language.locale)))
            } else {
                Image(systemName: "internaldrive").foregroundStyle(Ink.quiet)
                Text(l.tr("使用本机赛季资料，联网后打开 App 会自动更新。","Using saved season data. Opening the app online updates it automatically.","保存済みデータを使用中。オンラインで起動すると自動更新します。"))
            }
            Spacer(minLength: 0)
        }
        .font(.caption).foregroundStyle(Ink.quiet)
        .frame(minHeight: 32)
    }
}

/// Every fixture of the season, any of which can be simulated once, at any time.
struct SimulationCenter: View {
    @EnvironmentObject private var l: LeagueStore
    private enum Mode: Hashable { case fixtures, running, replays }
    @State private var mode: Mode = .fixtures
    @SceneStorage("simulation.round") private var chosenRound = 0
    @SceneStorage("simulation.myClubOnly") private var clubOnly = false
    @State private var askRound = false

    private var round: Int { chosenRound == 0 ? (l.nextFixture?.round ?? 1) : chosenRound }

    var body: some View {
        VStack(spacing: 0) {
            Picker("", selection: $mode) {
                Text(l.tr("赛程","Fixtures","試合一覧")).tag(Mode.fixtures)
                Text(l.tr("进行中","In progress","進行中") + (l.returnableMatches.isEmpty ? "" : " \(l.returnableMatches.count)")).tag(Mode.running)
                Text(l.tr("回放","Replays","リプレイ")).tag(Mode.replays)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 14).padding(.vertical, 8)
            .background(Ink.paper)
            Divider()
            switch mode {
            case .fixtures: fixtures
            case .running: running
            case .replays: ReplayLibrary()
            }
        }
        .navigationTitle(l.tr("赛程","Fixtures","日程"))
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.selection, trigger: mode)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { HelpButton(topic: .fixtures) } }
    }

    /// Previous / next matchday arrows around a menu that jumps to any round, plus the
    /// club filter as a visible switch: the controls a manager game shows on its schedule.
    private var roundBar: some View {
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                Button { chosenRound = max(1, round - 1) } label: {
                    Image(systemName: "chevron.backward").frame(width: 44, height: 44)
                }
                .disabled(round <= 1)
                .accessibilityLabel(l.tr("上一轮","Previous matchday","前の節"))
                Menu {
                    Picker(l.tr("轮次","Matchday","節"), selection: Binding(get: { round }, set: { chosenRound = $0 })) {
                        ForEach(1...38, id: \.self) { Text(l.tr("第 \($0) 轮","Matchday \($0)","第\($0)節")).tag($0) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(l.tr("第 \(round) 轮","Matchday \(round)","第\(round)節")).font(.headline.monospacedDigit())
                        Image(systemName: "chevron.down").font(.caption.bold())
                    }
                    .foregroundStyle(Ink.black).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityHint(l.tr("选择要显示的轮次","Choose a matchday","表示する節を選ぶ"))
                Button { chosenRound = min(38, round + 1) } label: {
                    Image(systemName: "chevron.forward").frame(width: 44, height: 44)
                }
                .disabled(round >= 38)
                .accessibilityLabel(l.tr("下一轮","Next matchday","次の節"))
            }
            .font(.body.weight(.semibold))
            Toggle(l.tr("只看我的球队","My club only","担当クラブのみ"), isOn: $clubOnly)
                .font(.subheadline).tint(Ink.green)
        }
    }

    private var fixtures: some View {
        let shown = (l.book?.fixtures ?? []).filter { $0.round == round && (!clubOnly || [$0.home, $0.away].contains(l.clubID)) }
        return List {
            Section {
                TipCard(.fixturesAny, text: l.tr("任何一场都可以随时模拟一次，包括已经踢完的比赛。绿色 ▶ 表示可以开始，点比赛进入详情。",
                                                 "Any fixture can be simulated once, at any time, even if it has been played. A green ▶ means it is ready: tap the fixture to open it.",
                                                 "終了済みを含むどの試合もいつでも1回シミュレーションできます。緑の▶が開始可能、試合をタップで詳細へ。"))
                    .listRowSeparator(.hidden)
                roundButton(shown).listRowSeparator(.hidden)
            } header: {
                roundBar.textCase(nil)
            }
            // Grouped by the day they are played, with sticky date headers, the way
            // football apps lay out a matchday that spreads over a weekend.
            ForEach(Self.days(shown)) { group in
                Section {
                    ForEach(group.fixtures) { f in
                        NavigationLink { FixtureView(id: f.id) } label: { SimulationRow(fixture: f, showsDate: false) }
                    }
                } header: {
                    dayHeader(group.day)
                }
            }
        }
        .listStyle(.plain)
        .refreshable { await l.pullToRefresh() }
        .sensoryFeedback(.selection, trigger: round)
        .sensoryFeedback(.selection, trigger: clubOnly)
    }

    /// Plays every other fixture of the round that is still open straight to full time,
    /// so the simulated table fills without watching each match.
    @ViewBuilder private func roundButton(_ shown: [Fixture]) -> some View {
        let open = shown.filter { ![$0.home, $0.away].contains(l.clubID) && l.gate($0) == "open" }.count
        if let progress = l.roundProgress {
            HStack(spacing: 10) {
                ProgressView(value: Double(progress.done), total: Double(max(1, progress.total))).tint(Ink.green)
                Text("\(progress.done)/\(progress.total)").font(.caption.monospacedDigit()).foregroundStyle(Ink.quiet)
            }.frame(minHeight: 44)
        } else if open > 0 {
            Button { askRound = true } label: {
                Label(l.tr("本轮其他 \(open) 场直接出结果","Show results for \(open) other fixtures","この節の他の\(open)試合の結果を見る"), systemImage: "forward.end.alt.fill")
                    .font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered).tint(Ink.green).disabled(l.opening)
            .confirmationDialog(l.tr("模拟本轮其他场次？","Simulate the rest of this matchday?","この節の他の試合をシミュレーションしますか？"), isPresented: $askRound, titleVisibility: .visible) {
                Button(l.tr("直接出结果","Show the results","結果を見る")) { Task { await l.simulateRound(round) } }
                Button(l.tr("取消","Cancel","キャンセル"), role: .cancel) {}
            } message: {
                Text(l.tr("每场只能模拟一次，开始后不能重来。你自己球队的比赛不包括在内。","Each fixture can be simulated once and cannot be replayed. Your own club's fixture is not included.","各試合は1回だけで、やり直せません。担当クラブの試合は含みません。"))
            }
        }
    }

    /// Fixtures by local calendar day of their kickoff; a date-only fixture uses its
    /// published day. Within a day, by kickoff time.
    struct DayGroup: Identifiable {
        let day: String
        let fixtures: [Fixture]
        var id: String { day }
    }
    static func days(_ fixtures: [Fixture]) -> [DayGroup] {
        let local = DateFormatter()
        local.calendar = Calendar(identifier: .gregorian)
        local.locale = Locale(identifier: "en_US_POSIX")
        local.dateFormat = "yyyy-MM-dd"
        let keyed = fixtures.map { f in (f.kickoff.map { local.string(from: Date(timeIntervalSince1970: $0)) } ?? f.day, f) }
        let grouped = Dictionary(grouping: keyed, by: { $0.0 })
        return grouped.keys.sorted().map { day in
            DayGroup(day: day, fixtures: grouped[day]!.map { $0.1 }.sorted { ($0.kickoff ?? .infinity, $0.id) < ($1.kickoff ?? .infinity, $1.id) })
        }
    }

    private func dayHeader(_ day: String) -> some View {
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        let date = parser.date(from: day)
        let today = parser.string(from: Date(timeIntervalSince1970: l.now))
        let label = date.map { $0.formatted(.dateTime.weekday(.wide).month(.abbreviated).day().locale(l.language.locale)) } ?? day
        return HStack(spacing: 6) {
            if day == today {
                Text(l.tr("今天","Today","今日")).font(.caption.weight(.heavy)).foregroundStyle(.white)
                    .padding(.horizontal, 6).padding(.vertical, 1).background(Ink.green, in: Capsule())
            }
            Text(label).font(.subheadline.weight(.semibold)).foregroundStyle(day == today ? Ink.green : Ink.black)
            Spacer(minLength: 0)
        }
        .textCase(nil)
        .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var running: some View {
        let drafts = l.returnableMatches
        if drafts.isEmpty {
            ContentUnavailableView {
                Label(l.tr("没有进行中的模拟","No simulations in progress","進行中のシミュレーションはありません"), systemImage: "play.circle")
            } description: {
                Text(l.tr("在“赛程”里选择任意一场比赛开始。","Pick any fixture under Fixtures to start.","「試合一覧」から好きな試合を選んで開始できます。"))
            } actions: {
                Button(l.tr("查看赛程","Browse fixtures","試合一覧を見る")) { mode = .fixtures }
            }
        } else {
            List {
                ForEach(drafts, id: \.id) { draft in
                    if let f = l.fixture(draft.id) {
                        NavigationLink { FixtureView(id: f.id) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                SimulationRow(fixture: f)
                                Text(draft.pausedAt == nil ? l.tr("模拟进行中","Running","進行中") : l.tr("已暂停，可随时继续","Paused, resume any time","一時停止中（いつでも再開可）"))
                                    .font(.caption.weight(.semibold)).foregroundStyle(Ink.green)
                            }
                        }
                    }
                }
            }.listStyle(.plain)
        }
    }
}

/// One fixture with its simulation state and forecast.
struct SimulationRow: View {
    @EnvironmentObject private var l: LeagueStore
    let fixture: Fixture
    /// Under a date header the row only needs the kickoff time.
    var showsDate = true
    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                teamLine(fixture.home)
                teamLine(fixture.away)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 4) {
                status
                ForecastChip(fixture: fixture)
            }
        }.padding(.vertical, 4)
    }
    private func teamLine(_ id: String) -> some View {
        HStack(spacing: 6) {
            if let club = l.club(id) { Crest(club: club, size: 20) }
            Text(l.club(id)?.name(l.language) ?? id).font(.subheadline.weight(id == l.clubID ? .heavy : .semibold))
                .foregroundStyle(id == l.clubID ? Ink.green : Ink.black).lineLimit(1)
        }
    }
    @ViewBuilder private var status: some View {
        if let saved = l.saved.first(where: { $0.id == fixture.id }), saved.score.count == 2 {
            tag(l.tr("模拟","Sim","シム") + " \(saved.score[0])–\(saved.score[1])", color: Ink.green)
        } else if l.returnableMatches.contains(where: { $0.id == fixture.id }) {
            tag(l.tr("进行中","Live","進行中"), color: Color(hex: "C0702A"))
        } else {
            HStack(spacing: 6) {
                if fixture.status == "final", let score = fixture.score, score.count == 2 {
                    tag(l.tr("真实","Real","実際") + " \(score[0])–\(score[1])", color: Ink.quiet)
                } else {
                    Text(fixture.kickoff.map(kickoff) ?? l.tr("时间待定","TBC","時刻未定"))
                        .font(showsDate ? .caption2 : .caption.weight(.semibold).monospacedDigit()).foregroundStyle(Ink.quiet)
                }
                // Not simulated yet: say so plainly, so the start is easy to find.
                if l.gate(fixture) == "open" {
                    Image(systemName: "play.circle.fill").font(.body).foregroundStyle(Ink.green)
                        .accessibilityLabel(l.tr("可模拟","Can be simulated","シミュレーション可能"))
                }
            }
        }
    }
    private func kickoff(_ time: Double) -> String {
        showsDate ? l.language.kickoffLabel(time)
            : Date(timeIntervalSince1970: time).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(l.language.locale))
    }
    private func tag(_ text: String, color: Color) -> some View {
        Text(text).font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(color.opacity(0.1), in: Capsule())
    }
}
