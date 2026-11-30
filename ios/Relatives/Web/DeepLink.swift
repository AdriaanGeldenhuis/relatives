import Foundation

/// Links that open the app from outside it.
///
/// In the app's own `relatives://` scheme, the only link answered is `relatives://subscription`,
/// which opens the plans screen. Any other scheme link just brings the app forward, so a link from
/// another app or a web page can do nothing more. Universal Links open trusted site pages.
enum DeepLink {
    static let scheme = "relatives"

    static func isSubscription(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == scheme, url.host()?.lowercased() == "subscription" else { return false }
        let path = url.path()
        return path.isEmpty || path == "/"
    }

    /// The site page a Universal Link opens: a tapped `https://www.relatives.co.za/...` link that
    /// iOS handed to the app (`apple-app-site-association`). Only trusted site pages are opened.
    static func webPage(activityType: String, url: URL?) -> URL? {
        guard activityType == NSUserActivityTypeBrowsingWeb, let url, WebRoutes.isTrusted(url) else { return nil }
        return url
    }
}
