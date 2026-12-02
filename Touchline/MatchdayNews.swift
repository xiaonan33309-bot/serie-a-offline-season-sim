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

struct MatchdayNewsView: View {
    @EnvironmentObject private var league: LeagueStore
    @Environment(\.scenePhase) private var phase
    @AppStorage("showMatchdayNews") private var enabled = true
    @State private var headlines: [LeagueHeadline] = []
    @State private var loading = false
    @State private var failed = false
    @State private var retry = 0
    @State private var selectedArticle: LeagueHeadline?

    private var edition: Language { league.language.resolved }
    private var refreshKey: String { "\(edition.rawValue)-\(phase == .active)-\(enabled)-\(retry)" }

    var body: some View {
        Group {
            if enabled {
                VStack(alignment: .leading, spacing: 10) {
                    Text(league.tr("意甲新闻","Serie A news","セリエAニュース")).font(.headline)
                    ForEach(headlines) { item in
                        Button {
                            selectedArticle = item
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(verbatim: item.title).font(.subheadline.weight(.semibold)).foregroundStyle(Ink.black)
                                HStack {
                                    Text(verbatim: item.publisher)
                                    Text(item.published, format: .dateTime.month().day())
                                    Image(systemName: "chevron.forward").accessibilityHidden(true)
                                }.font(.caption).foregroundStyle(Ink.quiet)
                            }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(league.tr("在应用内阅读新闻","Read article in the app","アプリ内で記事を開きます"))
                    }
                    if failed || (headlines.isEmpty && !loading) {
                        Text(failed && !headlines.isEmpty
                             ? league.tr("上次保存的新闻","Showing saved headlines","保存済みのニュース")
                             : league.tr("暂时没有可用新闻","No headlines available right now","現在取得できるニュースはありません"))
                            .font(.caption).foregroundStyle(.secondary)
                        Button(league.tr("刷新新闻","Refresh news","ニュースを更新")) { retry += 1 }.font(.footnote)
                    } else if loading && headlines.isEmpty { ProgressView() }
                }.padding().background(.white, in: RoundedRectangle(cornerRadius: 15))
            }
        }.fullScreenCover(item: $selectedArticle) { article in
            MatchdayArticleReader(url: article.link) { selectedArticle = nil }
                .ignoresSafeArea()
        }.task(id: refreshKey) {
            guard enabled, phase == .active else { return }
            let language = edition
            let key = "league-news-v1-" + language.rawValue
            let saved = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([LeagueHeadline].self, from: $0) } ?? []
            headlines = saved.filter { LeagueNewsFeed.isArticleURL($0.link) }
            loading = true
            failed = false
            do {
                let fresh = try await LeagueNewsFeed.load(for: language)
                try Task.checkCancellation()
                guard !fresh.isEmpty else { throw URLError(.resourceUnavailable) }
                headlines = fresh
                UserDefaults.standard.set(try JSONEncoder().encode(fresh), forKey: key)
            } catch {
                guard !Task.isCancelled else { return }
                failed = true
            }
            loading = false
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
