import Foundation
import SwiftUI
import Combine

struct LeagueHeadline: Identifiable, Codable {
    let title: String
    let publisher: String
    let published: Date
    let link: URL
    var id: URL { link }
}

enum NewsSource: Hashable {
    case google, dongqiudi, chinaNews, libertyTimes, bingTaiwan, soccerKing, getItalianFootballNews, bingEngland

    var publisher: (name: String, domain: String)? {
        switch self {
        case .dongqiudi: return ("懂球帝", "dongqiudi.com")
        case .chinaNews: return ("中国新闻网", "chinanews.com.cn")
        case .libertyTimes: return ("自由時報", "ltn.com.tw")
        case .soccerKing: return ("サッカーキング", "soccer-king.jp")
        case .getItalianFootballNews: return ("Get Italian Football News", "getfootballnewsitaly.com")
        case .google, .bingTaiwan, .bingEngland: return nil
        }
    }

    func url(for language: Language) -> URL {
        switch self {
        case .google: return LeagueNewsFeed.url(for: language)
        case .dongqiudi: return URL(string: "https://api.dongqiudi.com/app/tabs/web/4.json")!
        case .chinaNews: return URL(string: "https://www.chinanews.com.cn/rss/sports.xml")!
        case .libertyTimes: return URL(string: "https://news.ltn.com.tw/rss/sports.xml")!
        case .soccerKing: return URL(string: "https://www.soccer-king.jp/news/world/ita/feed")!
        case .getItalianFootballNews: return URL(string: "https://www.getfootballnewsitaly.com/feed/")!
        case .bingTaiwan, .bingEngland:
            let taiwan = self == .bingTaiwan
            return URL(string: "https://www.bing.com/news/search")!.appending(queryItems: [
                URLQueryItem(name: "q", value: taiwan ? "義甲" : "\"Serie A\" Italian football"),
                URLQueryItem(name: "format", value: "rss"),
                URLQueryItem(name: "mkt", value: taiwan ? "zh-TW" : "en-GB"),
                URLQueryItem(name: "setlang", value: taiwan ? "zh-Hant" : "en")
            ])
        }
    }
}

enum LeagueNewsFeed {
    static let headlineLimit = 20
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 8
        configuration.timeoutIntervalForResource = 12
        return URLSession(configuration: configuration)
    }()

    static func sources(for language: Language) -> [NewsSource] {
        switch language.resolved {
        case .zh: return [.dongqiudi, .google, .chinaNews]
        case .zhHant: return [.bingTaiwan, .google, .libertyTimes]
        case .ja: return [.soccerKing, .google]
        default: return [.getItalianFootballNews, .bingEngland, .google]
        }
    }

    private static let publisherDomains = ["bbc.com", "bbc.co.uk", "theguardian.com", "skysports.com", "reuters.com",
        "espn.co.uk", "tntsports.co.uk", "dazn.com", "goal.com", "soccer-king.jp", "soccerdigestweb.com",
        "gekisaka.jp", "xinhuanet.com", "news.cn", "cctv.com", "zaobao.com.sg", "8world.com",
        "ftvnews.com.tw", "cna.com.tw", "tsna.com", "udn.com", "mingpao.com", "ltn.com.tw",
        "getfootballnewsitaly.com", "football-italia.net", "dongqiudi.com", "chinanews.com.cn", "sports.yahoo.com",
        "tw.news.yahoo.com", "yam.com", "nownews.com", "setn.com", "msn.com", "thestar.com.my", "thedailystar.net"]

    static func matches(_ host: String?, domain: String) -> Bool {
        guard let host = host?.lowercased() else { return false }
        return host == domain || host.hasSuffix("." + domain)
    }

    static func isPublisher(_ host: String?) -> Bool { publisherDomains.contains { matches(host, domain: $0) } }

    static func isArticleURL(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.port == nil || url.port == 443,
              url.user == nil, url.password == nil, url.path.count > 1 else { return false }
        if url.host?.lowercased() == "news.google.com" {
            return url.path.hasPrefix("/rss/articles/") && url.path.count > "/rss/articles/".count
        }
        return isPublisher(url.host)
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
        try await load(for: language, now: Date()) { _, url in
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
            request.httpShouldHandleCookies = false
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  http.url?.host == url.host, http.url?.scheme == "https",
                  http.expectedContentLength <= 2_000_000 else { throw URLError(.badServerResponse) }
            var data = Data()
            if http.expectedContentLength > 0 { data.reserveCapacity(Int(http.expectedContentLength)) }
            for try await byte in bytes {
                guard data.count < 2_000_000 else { throw URLError(.dataLengthExceedsMaximum) }
                data.append(byte)
            }
            return data
        }
    }

    static func load(for language: Language, now: Date,
                     fetch: @escaping (NewsSource, URL) async throws -> Data) async throws -> [LeagueHeadline] {
        let all = await withTaskGroup(of: [LeagueHeadline].self) { group in
            for source in sources(for: language) {
                group.addTask {
                    do {
                        let data = try await fetch(source, source.url(for: language))
                        guard data.count <= 2_000_000 else { return [] }
                        if source == .dongqiudi { return try readDongqiudi(data) }
                        return try HeadlineParser(source: source).read(data)
                    } catch { return [] }
                }
            }
            var results = [LeagueHeadline]()
            for await items in group { results += items }
            return results
        }
        try Task.checkCancellation()
        let recent = all.filter { isRecent($0, asOf: now) }
        guard !recent.isEmpty else { throw URLError(.resourceUnavailable) }
        return selection(from: recent)
    }

    static func isRecent(_ article: LeagueHeadline, asOf date: Date) -> Bool {
        let age = date.timeIntervalSince(article.published)
        return age >= -300 && age <= 14 * 86_400
    }

    static func selection(from items: [LeagueHeadline]) -> [LeagueHeadline] {
        var links = Set<URL>(), titles = Set<String>()
        let sorted = items.sorted {
            $0.published == $1.published ? $0.link.absoluteString < $1.link.absoluteString : $0.published > $1.published
        }
        let distinct = sorted.filter {
            let title = $0.title.folding(options: [.caseInsensitive, .widthInsensitive, .diacriticInsensitive],
                                        locale: Locale(identifier: "en_US_POSIX"))
                .components(separatedBy: CharacterSet.alphanumerics.inverted).joined()
            guard !title.isEmpty, !links.contains($0.link), !titles.contains(title) else { return false }
            links.insert($0.link)
            titles.insert(title)
            return true
        }
        guard let first = distinct.first else { return [] }
        var publishers = Set<String>()
        // A busy transfer feed can publish dozens of stories between matchday roundups.
        let differentOutlets = distinct.prefix { first.published.timeIntervalSince($0.published) < 3 * 86_400 }
            .filter { publishers.insert($0.publisher.lowercased()).inserted }
        let firstPerOutlet = Array(differentOutlets.prefix(5))
        let selected = Set(firstPerOutlet.map(\.id))
        return Array((firstPerOutlet + distinct.filter { !selected.contains($0.id) }).prefix(headlineLimit))
    }

    private static func readDongqiudi(_ data: Data) throws -> [LeagueHeadline] {
        guard let channel = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              channel["label"] as? String == "意甲", let articles = channel["articles"] as? [[String: Any]]
        else { throw URLError(.cannotParseResponse) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return articles.compactMap { row in
            guard (row["is_business_ad"] as? Int ?? 0) == 0, let raw = row["title"] as? String,
                  let date = row["published_at"] as? String, let published = formatter.date(from: date),
                  let address = row["url"] as? String, let link = URL(string: address),
                  matches(link.host, domain: "dongqiudi.com"), isArticleURL(link) else { return nil }
            let title = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            return LeagueHeadline(title: title, publisher: "懂球帝", published: published, link: link)
        }
    }
}

final class HeadlineParser: NSObject, XMLParserDelegate {
    private let source: NewsSource
    init(source: NewsSource = .google) { self.source = source }

    // The general Chinese sports feeds also carry many other sports and leagues.
    private static let chineseLeagueTerms = ["意甲", "義甲", "尤文图斯", "尤文圖斯", "祖雲達斯", "祖云达斯", "祖文特斯", "国际米兰", "國際米蘭",
        "AC米兰", "AC米蘭", "拿玻里", "那不勒斯", "亞特蘭大隊", "拉齐奥", "拉齊奧", "拉素", "羅馬隊", "罗马队", "祖記", "國米", "国米"]
    private static let englishLeagueTerms = ["serie a", "italian football", "coppa italia", "juventus", "atalanta", "milan",
        "roma", "napoli", "lazio", "bologna", "como", "torino", "parma", "cagliari", "frosinone", "inter",
        "monza", "fiorentina", "udinese", "genoa", "lecce", "sassuolo", "verona", "pisa", "cremonese", "venezia"]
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
        return items.sorted { $0.published > $1.published }.filter {
            links.insert($0.link).inserted && titles.insert($0.title).inserted
        }
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                qualifiedName: String?, attributes: [String: String] = [:]) {
        if name == "item" { entry = [:]; publisherHost = nil }
        guard entry != nil, ["title", "link", "pubDate", "source", "News:Source"].contains(name) else { return }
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
        guard let rawLink = URL(string: (values["link"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)),
              let published = dateFormatter.date(from: (values["pubDate"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
        else { return }
        let link: URL
        let publisher: String
        switch source {
        case .google:
            guard LeagueNewsFeed.isPublisher(publisherHost), rawLink.host == "news.google.com" else { return }
            publisher = (values["source"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            link = rawLink
        case .bingTaiwan, .bingEngland:
            guard let parts = URLComponents(url: rawLink, resolvingAgainstBaseURL: false),
                  ["http", "https"].contains(parts.scheme ?? ""), parts.host == "www.bing.com",
                  parts.user == nil, parts.password == nil, parts.port == nil, parts.path == "/news/apiclick.aspx",
                  let address = parts.queryItems?.first(where: { $0.name == "url" })?.value,
                  let article = URL(string: address), LeagueNewsFeed.isPublisher(article.host) else { return }
            publisher = (values["News:Source"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            link = article
        default:
            guard let outlet = source.publisher, LeagueNewsFeed.matches(rawLink.host, domain: outlet.domain) else { return }
            publisher = outlet.name
            link = rawLink
        }
        guard LeagueNewsFeed.isArticleURL(link) else { return }
        var title = (values["title"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if source == .google {
            let suffix = " - " + publisher
            if title.hasSuffix(suffix) { title.removeLast(suffix.count) }
        }
        if [.chinaNews, .libertyTimes, .bingTaiwan].contains(source) {
            let compact = title.replacingOccurrences(of: " ", with: "")
            guard Self.chineseLeagueTerms.contains(where: compact.contains) else { return }
        }
        if source == .getItalianFootballNews || source == .bingEngland {
            let words = title.lowercased().components(separatedBy: CharacterSet.letters.inverted).filter { !$0.isEmpty }
            let spaced = " " + words.joined(separator: " ") + " "
            guard Self.englishLeagueTerms.contains(where: { spaced.contains(" " + $0 + " ") }) else { return }
        }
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
    @MainActor private var visits: [Language: UUID] = [:]
    @MainActor private(set) var failedEditions: Set<Language> = []
    let changes = PassthroughSubject<Language, Never>()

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

    @MainActor func refreshOnOpen(for edition: Language, visit: UUID) async {
        guard visits[edition] != visit else { return }
        visits[edition] = visit
        do {
            _ = try await headlines(for: edition, force: true)
        } catch {
            // Allow a cancelled visit to resume when SwiftUI reinstates the same task.
            if Task.isCancelled, visits[edition] == visit { visits[edition] = nil }
        }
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
        do {
            return try await withTaskCancellationHandler {
                let fresh = try await task.value
                try Task.checkCancellation()
                guard !fresh.isEmpty else { throw URLError(.resourceUnavailable) }
                let now = Date()
                let retained = cached(for: edition).filter { LeagueNewsFeed.isRecent($0, asOf: now) }
                let articles = LeagueNewsFeed.selection(from: fresh + retained)
                defaults.set(try JSONEncoder().encode(articles), forKey: key)
                defaults.set(now, forKey: key + "-updated")
                failedEditions.remove(edition)
                changes.send(edition)
                return articles
            } onCancel: {
                Task { @MainActor in self.release(reader, edition: edition) }
            }
        } catch {
            if !Task.isCancelled {
                failedEditions.insert(edition)
                changes.send(edition)
            }
            throw error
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

private enum NewsLifecycleKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var leagueNewsStore: LeagueNewsStore {
        get { self[LeagueNewsStoreKey.self] }
        set { self[LeagueNewsStoreKey.self] = newValue }
    }
    fileprivate var hasLeagueNewsLifecycle: Bool {
        get { self[NewsLifecycleKey.self] }
        set { self[NewsLifecycleKey.self] = newValue }
    }
}

struct LeagueNewsLifecycle: ViewModifier {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.leagueNewsStore) private var news
    @Environment(\.scenePhase) private var phase
    @AppStorage("showMatchdayNews") private var enabled = true
    @State private var visit: UUID?

    func body(content: Content) -> some View {
        let edition = league.language.resolved
        content
            .environment(\.hasLeagueNewsLifecycle, true)
            .onChange(of: phase, initial: true) { _, phase in
                if phase == .background { visit = nil }
                if phase == .active, visit == nil { visit = UUID() }
            }
            .onChange(of: enabled) { _, enabled in
                if enabled, phase == .active { visit = UUID() }
            }
            .task(id: enabled ? visit.map { $0.uuidString + edition.rawValue } : nil) {
                guard enabled, let visit else { return }
                await news.refreshOnOpen(for: edition, visit: visit)
            }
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
    @Environment(\.hasLeagueNewsLifecycle) private var appRefreshesNews
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var textSize
    let edition: Language
    let preview: Bool
    @State private var headlines: [LeagueHeadline] = []
    @State private var failed = false
    @State private var retry = 0
    @State private var lastRetry = 0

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
                NavigationLink {
                    NewsArticleDetail(article: item)
                } label: {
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
        .onReceive(news.changes) { changed in
            guard changed == edition else { return }
            headlines = news.cached(for: edition)
            failed = news.failedEditions.contains(edition)
        }
        .task(id: "\(phase == .active)-\(retry)") {
            headlines = news.cached(for: edition)
            guard phase == .active else { return }
            let force = retry != lastRetry
            lastRetry = retry
            if appRefreshesNews, !force {
                failed = news.failedEditions.contains(edition)
                return
            }
            failed = false
            do {
                headlines = try await news.headlines(for: edition, force: force)
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}
