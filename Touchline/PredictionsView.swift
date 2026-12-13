import SwiftUI

// Locked pre-match predictions against the real results.
// Models/predictions.json is written by a scheduled job (Tools/lock-predictions.mjs) one
// minute before each real kickoff and never changed afterwards, so every phone shows the
// same prediction. The real score comes from the file, or from the app's own results
// when they are newer.

struct LockedPrediction: Codable, Equatable {
    let round: Int
    let home, away: String
    let kickoff: Double
    let status: String
    var lockedAt: String?
    var goals: [Double]?
    var probs: [Double]?
    var result: String?
    var score: [Int]?
    var actual: [Int]?
}
struct LockedPredictionFile: Codable, Equatable {
    let format: Int
    var updatedAt: String?
    var predictions: [String: LockedPrediction]
}

@MainActor final class PredictionStore: ObservableObject {
    static let shared = PredictionStore()
    private static let cacheKey = "locked-predictions-v1"
    @Published private(set) var file: LockedPredictionFile?
    @Published private(set) var loading = false
    @Published private(set) var failed = false
    private var lastFetch: Date?

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.cacheKey) {
            file = try? JSONDecoder().decode(LockedPredictionFile.self, from: data)
        }
    }
    func refresh(force: Bool = false) async {
        if loading || (!force && lastFetch.map { Date().timeIntervalSince($0) < 60 } == true) { return }
        loading = true; defer { loading = false }
        do {
            let data = try await HTTP.fetch(HTTP.policyRoot.appendingPathComponent("Models/predictions.json")).data
            let decoded = try JSONDecoder().decode(LockedPredictionFile.self, from: data)
            guard decoded.format == 1 else { throw GameError.message("source") }
            file = decoded; failed = false; lastFetch = Date()
            UserDefaults.standard.set(data, forKey: Self.cacheKey)
        } catch {
            failed = true
        }
    }
}

/// One judged or pending row: the locked prediction with the best known real score.
struct PredictionRow: Identifiable {
    let id: String
    let p: LockedPrediction
    let actual: [Int]?
    var settled: Bool { actual?.count == 2 && p.score?.count == 2 }
    var resultHit: Bool {
        guard settled, let a = actual, let r = p.result else { return false }
        return r == (a[0] > a[1] ? "H" : a[0] == a[1] ? "D" : "A")
    }
    var exactHit: Bool { settled && p.score == actual }
}

struct PredictionTally {
    var n = 0, results = 0, exact = 0
    init(_ rows: [PredictionRow]) {
        for r in rows where r.settled { n += 1; results += r.resultHit ? 1 : 0; exact += r.exactHit ? 1 : 0 }
    }
    func share(_ k: Int) -> String { n == 0 ? "—" : "\(Int((Double(k) / Double(n) * 100).rounded()))%" }
}

struct PredictionsView: View {
    @EnvironmentObject private var l: LeagueStore
    @StateObject private var store = PredictionStore.shared
    @State private var chosenRound = 0

    private var rows: [PredictionRow] {
        guard let file = store.file else { return [] }
        return file.predictions.compactMap { id, p in
            guard p.status != "void" else { return nil }
            var actual = p.actual
            // Newer real result from the app's own sync (only for matches that kicked off after the lock).
            if actual == nil, p.status == "locked", let f = l.fixture(id), f.status == "final", let s = f.score, s.count == 2 { actual = s }
            return PredictionRow(id: id, p: p, actual: actual)
        }.sorted { ($0.p.kickoff, $0.id) < ($1.p.kickoff, $1.id) }
    }
    private var rounds: [Int] { Array(Set(rows.map(\.p.round))).sorted() }
    private var round: Int {
        if chosenRound != 0 { return chosenRound }
        return rows.last(where: { $0.p.status != "missed" })?.p.round ?? rounds.last ?? (l.nextFixture?.round ?? 1)
    }

    var body: some View {
        List {
            Section { summary } header: { Text(l.tr("总体准确率","Overall accuracy","全体の的中率")) }
            if !rounds.isEmpty {
                Section {
                    roundPicker
                    let inRound = rows.filter { $0.p.round == round }
                    ForEach(inRound) { row in PredictionLine(row: row) }
                    ForEach(pending(round)) { f in pendingLine(f) }
                } header: {
                    let t = PredictionTally(rows.filter { $0.p.round == round })
                    Text(l.tr("第 \(round) 轮","Matchday \(round)","第\(round)節") + (t.n > 0 ? "  ·  " + l.tr("赛果 \(t.results)/\(t.n)  比分 \(t.exact)/\(t.n)","Results \(t.results)/\(t.n)  Scores \(t.exact)/\(t.n)","結果 \(t.results)/\(t.n)  スコア \(t.exact)/\(t.n)") : ""))
                }
                if rounds.count > 1 {
                    Section { ForEach(rounds.reversed(), id: \.self) { r in roundTally(r) } } header: { Text(l.tr("每轮命中","By matchday","節ごとの的中")) }
                }
            }
            Section {
                Text(l.tr("每场真实比赛开球前 1 分钟，服务器用 App 的预测模型（球队实时攻防评分 + 真实伤停）锁定一个比分预测，之后不再改动，所有人看到的都一样。预测方式：先选最可能的赛果（主胜/平/客胜），再选这个赛果里最可能的比分。GitHub 的定时任务偶尔会延迟，如果没能在开球前锁定，这场会标为“未锁定”，不会事后补预测。",
                          "One minute before every real kickoff a server job locks a score prediction from the app's forecast model (live team attack/defence ratings plus real injuries and suspensions). It never changes afterwards and everyone sees the same one. The pick is the most likely result (home win, draw, away win), then the most likely score with that result. If the scheduled job is late and misses a kickoff, that match is marked \"not locked\" and is never predicted afterwards.",
                          "実際の各試合のキックオフ1分前に、サーバーがアプリの予測モデル（チームの攻守レーティング＋実際の負傷・出場停止）でスコア予想を確定します。確定後は変更されず、全員が同じ予想を見ます。最も可能性の高い結果（ホーム勝ち・引き分け・アウェー勝ち）を選び、その中で最も可能性の高いスコアを選びます。定時ジョブが遅れて間に合わなかった試合は「未確定」と表示し、後から予想しません。"))
                    .font(.footnote).foregroundStyle(Ink.quiet)
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { await store.refresh(force: true) }
        .task { await store.refresh() }
    }

    @ViewBuilder private var summary: some View {
        let t = PredictionTally(rows)
        if store.file == nil {
            if store.loading { ProgressView().frame(maxWidth: .infinity) }
            else {
                Text(store.failed ? l.tr("暂时无法下载预测，下拉重试。","Couldn't download the predictions. Pull to retry.","予想を取得できません。引っ張って再試行してください。")
                                  : l.tr("还没有锁定的预测。下一场真实比赛开球前 1 分钟会出现。","No locked predictions yet. The next one appears a minute before the next real kickoff.","確定した予想はまだありません。次の試合のキックオフ1分前に表示されます。"))
                    .font(.subheadline).foregroundStyle(Ink.quiet)
            }
        } else {
            HStack(spacing: 0) {
                stat(t.share(t.results), l.tr("赛果命中","Correct result","結果的中"), "\(t.results)/\(t.n)")
                Divider()
                stat(t.share(t.exact), l.tr("比分全中","Exact score","スコア的中"), "\(t.exact)/\(t.n)")
                Divider()
                stat("\(t.n)", l.tr("已赛场次","Matches judged","判定済み"), l.tr("共 \(rows.count) 场预测","\(rows.count) predicted","予想 \(rows.count) 試合"))
            }.padding(.vertical, 4)
        }
    }
    private func stat(_ value: String, _ label: String, _ detail: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.title2.weight(.heavy).monospacedDigit()).foregroundStyle(Ink.green)
            Text(label).font(.caption.weight(.semibold)).foregroundStyle(Ink.black)
            Text(detail).font(.caption2.monospacedDigit()).foregroundStyle(Ink.quiet)
        }.frame(maxWidth: .infinity)
    }
    private var roundPicker: some View {
        Picker(l.tr("轮次","Matchday","節"), selection: Binding(get: { round }, set: { chosenRound = $0 })) {
            ForEach(rounds, id: \.self) { Text(l.tr("第 \($0) 轮","Matchday \($0)","第\($0)節")).tag($0) }
        }
    }
    private func roundTally(_ r: Int) -> some View {
        let t = PredictionTally(rows.filter { $0.p.round == r })
        return Button { chosenRound = r } label: {
            HStack {
                Text(l.tr("第 \(r) 轮","Matchday \(r)","第\(r)節")).foregroundStyle(Ink.black)
                Spacer()
                Text(t.n == 0 ? l.tr("待赛","Pending","未判定") : l.tr("赛果 \(t.results)/\(t.n) · 比分 \(t.exact)/\(t.n)","Results \(t.results)/\(t.n) · Scores \(t.exact)/\(t.n)","結果 \(t.results)/\(t.n) · スコア \(t.exact)/\(t.n)"))
                    .font(.subheadline.monospacedDigit()).foregroundStyle(Ink.quiet)
            }
        }
    }
    /// Fixtures of the round not locked yet: they get their prediction a minute before kickoff.
    private func pending(_ r: Int) -> [Fixture] {
        let known = Set(rows.map(\.id))
        return (l.book?.fixtures ?? []).filter { $0.round == r && !known.contains($0.id) && $0.status != "final" }
            .sorted { ($0.kickoff ?? .infinity) < ($1.kickoff ?? .infinity) }
    }
    private func pendingLine(_ f: Fixture) -> some View {
        HStack {
            Text("\(l.club(f.home)?.name(l.language) ?? f.home) – \(l.club(f.away)?.name(l.language) ?? f.away)")
                .font(.subheadline.weight(.semibold)).foregroundStyle(Ink.black).lineLimit(1)
            Spacer()
            Text(l.tr("开球前 1 分钟公布","Shown 1 min before kickoff","キックオフ1分前に公開")).font(.caption2).foregroundStyle(Ink.quiet)
        }
    }
}

private struct PredictionLine: View {
    @EnvironmentObject private var l: LeagueStore
    let row: PredictionRow
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                team(row.p.home)
                Text("–").foregroundStyle(Ink.quiet)
                team(row.p.away)
                Spacer(minLength: 4)
                verdict
            }
            HStack(spacing: 12) {
                if row.p.status == "missed" {
                    Text(l.tr("未在开球前锁定","Not locked before kickoff","キックオフ前に未確定")).font(.caption).foregroundStyle(Ink.quiet)
                } else if let s = row.p.score, s.count == 2 {
                    label(l.tr("预测","Predicted","予想"), "\(s[0])–\(s[1])", Ink.green)
                }
                if let a = row.actual, a.count == 2 { label(l.tr("真实","Real","実際"), "\(a[0])–\(a[1])", Ink.black) }
                else if row.p.status != "missed" { Text(l.tr("等待比赛结果","Awaiting result","結果待ち")).font(.caption).foregroundStyle(Ink.quiet) }
                Spacer(minLength: 0)
            }
            if let p = row.p.probs, p.count == 3 {
                Text(l.tr("主胜 \(pct(p[0])) · 平 \(pct(p[1])) · 客胜 \(pct(p[2]))","Home \(pct(p[0])) · Draw \(pct(p[1])) · Away \(pct(p[2]))","ホーム \(pct(p[0])) · 引分 \(pct(p[1])) · アウェー \(pct(p[2]))")
                     + (row.p.lockedAt.flatMap(lockLabel).map { "  ·  " + $0 } ?? ""))
                    .font(.caption2.monospacedDigit()).foregroundStyle(Ink.quiet)
            }
        }.padding(.vertical, 3)
    }
    private func team(_ id: String) -> some View {
        HStack(spacing: 4) {
            if let c = l.club(id) { Crest(club: c, size: 18) }
            Text(l.club(id)?.name(l.language) ?? id).font(.subheadline.weight(.semibold)).foregroundStyle(Ink.black).lineLimit(1)
        }
    }
    private func label(_ title: String, _ value: String, _ color: Color) -> some View {
        HStack(spacing: 4) {
            Text(title).font(.caption).foregroundStyle(Ink.quiet)
            Text(value).font(.subheadline.weight(.heavy).monospacedDigit()).foregroundStyle(color)
        }
    }
    @ViewBuilder private var verdict: some View {
        if row.settled {
            let (text, color): (String, Color) = row.exactHit ? (l.tr("比分全中","Exact","スコア的中"), Ink.green)
                : row.resultHit ? (l.tr("赛果对","Result","結果的中"), Color(hex: "3C7A2E")) : (l.tr("未中","Miss","外れ"), Color(hex: "B04A3A"))
            Text(text).font(.caption.weight(.bold)).foregroundStyle(color)
                .padding(.horizontal, 7).padding(.vertical, 2).background(color.opacity(0.12), in: Capsule())
        }
    }
    private func pct(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }
    private func lockLabel(_ iso: String) -> String? {
        guard let t = ISO8601DateFormatter().date(from: iso) else { return nil }
        let left = Int(((row.p.kickoff - t.timeIntervalSince1970) / 60).rounded())
        return left <= 1 ? l.tr("开球前 1 分钟锁定","Locked 1 min before kickoff","キックオフ1分前に確定")
                         : l.tr("开球前 \(left) 分钟锁定","Locked \(left) min before kickoff","キックオフ\(left)分前に確定")
    }
}
