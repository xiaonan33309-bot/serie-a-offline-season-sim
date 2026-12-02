import Foundation
import SafariServices
import SwiftUI

struct LeagueHeadline: Identifiable, Codable {
    let title: String
    let publisher: String
    let published: Date
    let link: URL
    var id: URL { link }
}

enum LeagueNewsFeed {
    static func isArticleURL(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == "news.google.com"
            && (url.port == nil || url.port == 443) && url.user == nil && url.password == nil
            && url.path.hasPrefix("/rss/articles/") && url.path.count > "/rss/articles/".count
    }

    static func url(for language: Language) -> URL {
        let edition: (query: String, language: String, country: String, id: String)
        switch language.resolved {
        case .zh: edition = ("意甲", "zh-CN", "CN", "CN:zh-Hans")
        case .zhHant: edition = ("義甲", "zh-TW", "TW", "TW:zh-Hant")
        case .ja: edition = ("セリエA", "ja", "JP", "JP:ja")
        default: edition = ("Italian Serie A football", "en-GB", "GB", "GB:en")
        }
        return URL(string: "https://news.google.com/rss/search")!.appending(queryItems: [
            URLQueryItem(name: "q", value: edition.query + " when:14d"),
            URLQueryItem(name: "hl", value: edition.language),
            URLQueryItem(name: "gl", value: edition.country),
            URLQueryItem(name: "ceid", value: edition.id)
        ])
    }

    static func load(for language: Language) async throws -> [LeagueHeadline] {
        var request = URLRequest(url: url(for: language), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.httpShouldHandleCookies = false
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url?.host == "news.google.com", data.count <= 2_000_000 else { throw URLError(.badServerResponse) }
        return try HeadlineParser().read(data)
    }
}

final class HeadlineParser: NSObject, XMLParserDelegate {
    private static let publishers = ["bbc.com", "bbc.co.uk", "theguardian.com", "skysports.com", "reuters.com",
        "espn.co.uk", "tntsports.co.uk", "dazn.com", "goal.com", "soccer-king.jp", "soccerdigestweb.com",
        "gekisaka.jp", "xinhuanet.com", "news.cn", "cctv.com", "zaobao.com.sg", "8world.com",
        "ftvnews.com.tw", "cna.com.tw", "tsna.com", "udn.com", "mingpao.com", "ltn.com.tw"]
    private let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss Z"
        return formatter
    }()
    private var items: [LeagueHeadline] = []
    private var entry: [String: String]?
    private var field: String?
    private var publisherHost: String?

    func read(_ data: Data) throws -> [LeagueHeadline] {
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = self
        guard parser.parse() else { throw URLError(.cannotParseResponse) }
        var links = Set<URL>(), titles = Set<String>()
        let sorted = items.sorted { $0.published > $1.published }
        return Array(sorted.filter { links.insert($0.link).inserted && titles.insert($0.title).inserted }.prefix(5))
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                qualifiedName: String?, attributes: [String: String] = [:]) {
        if name == "item" { entry = [:]; publisherHost = nil }
        guard entry != nil, ["title", "link", "pubDate", "source"].contains(name) else { return }
        field = name
        entry?[name] = ""
        if name == "source" { publisherHost = attributes["url"].flatMap(URL.init(string:))?.host?.lowercased() }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if let field { entry?[field, default: ""] += string }
    }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        if let string = String(data: data, encoding: .utf8) { self.parser(parser, foundCharacters: string) }
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        if name == field { field = nil }
        guard name == "item", let values = entry else { return }
        defer { entry = nil }
        guard let host = publisherHost, Self.publishers.contains(where: { host == $0 || host.hasSuffix("." + $0) }),
              let link = URL(string: values["link"] ?? ""), LeagueNewsFeed.isArticleURL(link),
              let published = dateFormatter.date(from: values["pubDate"] ?? "") else { return }
        let publisher = (values["source"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var title = (values["title"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let suffix = " - " + publisher
        if title.hasSuffix(suffix) { title.removeLast(suffix.count) }
        if !title.isEmpty, !publisher.isEmpty {
            items.append(LeagueHeadline(title: title, publisher: publisher, published: published, link: link))
        }
    }
}

final class LeagueNewsStore {
    private struct Request {
        let task: Task<[LeagueHeadline], Error>
        var readers: Set<UUID>
    }

    private let defaults: UserDefaults
    private let load: (Language) async throws -> [LeagueHeadline]
    @MainActor private var requests: [Language: Request] = [:]

    init(defaults: UserDefaults = .standard,
         load: @escaping (Language) async throws -> [LeagueHeadline] = LeagueNewsFeed.load(for:)) {
        self.defaults = defaults
        self.load = load
    }

    private func key(for edition: Language) -> String { "league-news-v1-" + edition.rawValue }

    func cached(for edition: Language) -> [LeagueHeadline] {
        guard let data = defaults.data(forKey: key(for: edition)),
              let saved = try? JSONDecoder().decode([LeagueHeadline].self, from: data) else { return [] }
        return saved.filter { LeagueNewsFeed.isArticleURL($0.link) }
    }

    @MainActor func headlines(for edition: Language, force: Bool = false) async throws -> [LeagueHeadline] {
        try Task.checkCancellation()
        let key = key(for: edition)
        if !force, let updated = defaults.object(forKey: key + "-updated") as? Date,
           (0..<1800.0).contains(-updated.timeIntervalSinceNow) {
            let saved = cached(for: edition)
            if !saved.isEmpty { return saved }
        }

        let reader = UUID()
        let task: Task<[LeagueHeadline], Error>
        if let pending = requests[edition] {
            task = pending.task
            requests[edition]?.readers.insert(reader)
        } else {
            task = Task { try await load(edition) }
            requests[edition] = Request(task: task, readers: [reader])
        }
        defer { release(reader, edition: edition) }
        return try await withTaskCancellationHandler {
            let fresh = try await task.value
            try Task.checkCancellation()
            guard !fresh.isEmpty else { throw URLError(.resourceUnavailable) }
            defaults.set(try JSONEncoder().encode(fresh), forKey: key)
            defaults.set(Date(), forKey: key + "-updated")
            return fresh
        } onCancel: {
            Task { @MainActor in self.release(reader, edition: edition) }
        }
    }

    @MainActor private func release(_ reader: UUID, edition: Language) {
        guard requests[edition]?.readers.remove(reader) != nil,
              let request = requests[edition], request.readers.isEmpty else { return }
        requests[edition] = nil
        request.task.cancel()
    }
}

private enum LeagueNewsStoreKey: EnvironmentKey {
    static let defaultValue = LeagueNewsStore()
}

extension EnvironmentValues {
    var leagueNewsStore: LeagueNewsStore {
        get { self[LeagueNewsStoreKey.self] }
        set { self[LeagueNewsStoreKey.self] = newValue }
    }
}

struct MatchdayNewsView: View {
    @EnvironmentObject private var league: LeagueStore
    @AppStorage("showMatchdayNews") private var enabled = true
    var preview = false

    var body: some View {
        if enabled {
            LeagueNewsList(edition: league.language.resolved, preview: preview)
                .id(league.language.resolved)
        }
    }
}

private struct LeagueNewsList: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.leagueNewsStore) private var news
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var textSize
    let edition: Language
    let preview: Bool
    @State private var headlines: [LeagueHeadline] = []
    @State private var failed = false
    @State private var retry = 0
    @State private var lastRetry = 0
    @State private var selectedArticle: LeagueHeadline?

    private var heading: String { league.tr("意甲新闻", "Serie A news", "セリエAニュース") }
    private var rows: ArraySlice<LeagueHeadline> { headlines.prefix(preview ? 2 : headlines.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if preview {
                HStack {
                    Text(heading).font(.title3.bold()).foregroundStyle(Ink.black)
                    Spacer()
                    NavigationLink {
                        ScrollView { MatchdayNewsView() }
                            .navigationTitle(heading).navigationBarTitleDisplayMode(.inline)
                    } label: {
                        HStack(spacing: 4) {
                            Text(league.tr("全部", "See all", "すべて"))
                            Image(systemName: "chevron.forward").font(.caption2.bold())
                        }.font(.subheadline.weight(.semibold)).frame(minHeight: 44)
                    }.accessibilityLabel(league.tr("查看全部意甲新闻", "See all Serie A news", "セリエAニュースをすべて見る"))
                }
            }
            ForEach(rows) { item in
                Button { selectedArticle = item } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(verbatim: item.title).font(.subheadline.weight(.semibold)).foregroundStyle(Ink.black)
                            .lineLimit(preview && !textSize.isAccessibilitySize ? 2 : nil)
                            .fixedSize(horizontal: false, vertical: true)
                        HStack(spacing: 8) {
                            Text(verbatim: item.publisher)
                            Text(item.published, format: .dateTime.month().day())
                        }.font(.caption).foregroundStyle(Ink.quiet)
                    }.padding(.vertical, 5)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }.buttonStyle(.plain)
                    .accessibilityHint(league.tr("在应用内阅读新闻", "Read article in the app", "アプリ内で記事を開きます"))
                if item.id != rows.last?.id { Divider() }
            }
            if failed {
                HStack {
                    Text(headlines.isEmpty ? league.tr("暂时没有可用新闻", "No headlines available", "現在ニュースを取得できません")
                                           : league.tr("上次保存的新闻", "Showing saved headlines", "保存済みのニュース"))
                        .font(.footnote).foregroundStyle(.secondary)
                    Spacer()
                    Button(league.tr("重试", "Retry", "再試行")) { retry += 1 }
                        .font(.subheadline).frame(minHeight: 44)
                }
            } else if headlines.isEmpty {
                ProgressView().frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel(league.tr("正在载入新闻", "Loading headlines", "ニュースを読み込み中"))
            }
        }
        .padding(.horizontal, preview ? 0 : 16)
        .fullScreenCover(item: $selectedArticle) { article in
            MatchdayArticleReader(url: article.link) { selectedArticle = nil }.ignoresSafeArea()
        }
        .task(id: "\(phase == .active)-\(retry)") {
            headlines = news.cached(for: edition)
            guard phase == .active else { return }
            let force = retry != lastRetry
            lastRetry = retry
            failed = false
            do {
                headlines = try await news.headlines(for: edition, force: force)
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

private struct MatchdayArticleReader: UIViewControllerRepresentable {
    let url: URL
    let close: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(close: close) }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let controller = SFSafariViewController(url: url)
        controller.delegate = context.coordinator
        controller.dismissButtonStyle = .close
        return controller
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}

    final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        let close: () -> Void
        init(close: @escaping () -> Void) { self.close = close }
        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { close() }
    }
}
