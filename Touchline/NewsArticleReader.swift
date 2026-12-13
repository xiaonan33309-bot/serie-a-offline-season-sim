import SwiftUI
import WebKit

struct NewsArticleDetail: View {
    @EnvironmentObject private var league: LeagueStore
    let article: LeagueHeadline

    var body: some View {
        InAppWebPage(url: article.link, title: league.tr("新闻详情", "Article", "記事"),
                     fallbackHost: article.publisher, failureDetail: article.title)
            .toolbar(.hidden, for: .tabBar)
    }
}

/// A web page shown inside the app. Links, pop-ups and publisher redirects stay in
/// this reader, and app or store links are refused, so nothing leaves the app.
struct InAppWebPage: View {
    @EnvironmentObject private var league: LeagueStore
    @StateObject private var reader = NewsArticleReader()
    let url: URL
    let title: String
    var fallbackHost: String? = nil
    var failureDetail: String? = nil

    var body: some View {
        ZStack(alignment: .top) {
            ArticleWebContent(webView: reader.webView)
            if reader.loading {
                ProgressView().padding(8).background(.regularMaterial, in: Capsule())
                    .accessibilityLabel(league.tr("正在载入网页", "Loading page", "ページを読み込み中"))
            }
            if reader.failed {
                ContentUnavailableView {
                    Label(league.tr("暂时无法载入网页", "Page couldn’t load", "ページを読み込めません"), systemImage: "doc.text")
                } description: {
                    Text(verbatim: failureDetail ?? url.host ?? url.absoluteString)
                } actions: {
                    Button(league.tr("重新载入", "Try again", "再読み込み")) { reader.retry() }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(uiColor: .systemBackground))
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(verbatim: title).font(.headline)
                    Text(verbatim: reader.host ?? fallbackHost ?? url.host ?? "")
                        .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }.accessibilityElement(children: .combine)
            }
            if reader.canGoBack {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { reader.webView.goBack() } label: {
                        Label(league.tr("上一网页", "Previous web page", "前のウェブページ"), systemImage: "arrow.uturn.backward")
                    }
                }
            }
        }
        .onAppear { reader.start(url) }
    }
}

/// Opens every SwiftUI `Link` and `openURL` call below it in an in-app web sheet
/// instead of Safari. Apply it at each presentation root (the tabs and each sheet
/// that shows links), so the sheet is presented from the screen the user is on.
struct InAppLinks: ViewModifier {
    @EnvironmentObject private var league: LeagueStore
    private struct Page: Identifiable { let id = UUID(); let url: URL }
    @State private var page: Page?

    func body(content: Content) -> some View {
        content
            .environment(\.openURL, OpenURLAction { url in
                guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
                      url.host?.isEmpty == false else { return .discarded }
                page = Page(url: url)
                return .handled
            })
            .sheet(item: $page) { page in
                NavigationStack {
                    InAppWebPage(url: page.url, title: league.tr("网页", "Web page", "ウェブページ"))
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button(league.tr("完成", "Done", "完了")) { self.page = nil }
                            }
                        }
                }.environmentObject(league)
            }
    }
}

extension View {
    func inAppLinks() -> some View { modifier(InAppLinks()) }
}

private struct ArticleWebContent: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: ()) { view.stopLoading() }
}

@MainActor final class NewsArticleReader: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    @Published private(set) var loading = false
    @Published private(set) var failed = false
    @Published private(set) var host: String?
    @Published private(set) var canGoBack = false
    private var articleURL: URL?
    private var lastURL: URL?
    private var nativeRequestURL: URL?
    private var currentNavigation: WKNavigation?

    override convenience init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        self.init(webView: WKWebView(frame: .zero, configuration: configuration))
    }

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsLinkPreview = false
    }

    func start(_ url: URL) {
        guard articleURL != url else { return }
        articleURL = url
        loadInReader(URLRequest(url: url))
    }

    func retry() {
        if let url = lastURL ?? articleURL { loadInReader(URLRequest(url: url)) }
    }

    private func isWebURL(_ url: URL?) -> Bool {
        guard let url, let scheme = url.scheme?.lowercased(), let host = url.host, !host.isEmpty else { return false }
        return (scheme == "https" || scheme == "http") && url.user == nil && url.password == nil
    }

    private func loadInReader(_ request: URLRequest) {
        guard isWebURL(request.url) else {
            failed = true
            loading = false
            return
        }
        lastURL = request.url
        nativeRequestURL = request.url
        failed = false
        loading = true
        currentNavigation = webView.load(request)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if !action.shouldPerformDownload, action.targetFrame?.isMainFrame == false, url?.absoluteString == "about:blank" {
            decisionHandler(.allow)
            return
        }
        guard isWebURL(url), !action.shouldPerformDownload else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == false {
            decisionHandler(.allow)
            return
        }
        // A native load is allowed once. Letting WebKit follow an activated universal
        // link directly can hand the reader over to the publisher's installed app.
        if action.targetFrame != nil, action.navigationType == .other, url == nativeRequestURL {
            nativeRequestURL = nil
            decisionHandler(.allow)
            return
        }
        let source = action.sourceFrame.request.url?.host ?? webView.url?.host
        let crossHostRedirect = action.navigationType == .other
            && action.request.httpMethod == "GET" && source?.lowercased() != url?.host?.lowercased()
        if action.targetFrame == nil || action.navigationType == .linkActivated || crossHostRedirect {
            decisionHandler(.cancel)
            loadInReader(action.request)
        } else {
            lastURL = url
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, !action.shouldPerformDownload, isWebURL(action.request.url) {
            loadInReader(action.request)
        }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let status = (response.response as? HTTPURLResponse)?.statusCode ?? 200
        if response.isForMainFrame && (!response.canShowMIMEType || status >= 400) {
            failed = true
            loading = false
            decisionHandler(.cancel)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
                 completionHandler: @escaping (UIContextMenuConfiguration?) -> Void) { completionHandler(nil) }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        currentNavigation = navigation
        failed = false
        loading = true
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        host = webView.url?.host
        canGoBack = webView.canGoBack
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        host = webView.url?.host
        canGoBack = webView.canGoBack
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleFailure(error, for: navigation)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(error, for: navigation)
    }

    private func handleFailure(_ error: Error, for navigation: WKNavigation?) {
        let failure = error as NSError
        guard navigation === currentNavigation else { return }
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        failed = true
        loading = false
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failed = true
        loading = false
    }
}
