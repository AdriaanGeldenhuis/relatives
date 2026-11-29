import Foundation

/// Which site page a URL is. Port of the URL checks in the Android `MainActivity`
/// (`isTrustedUrl`, `isHomeUrl`, `isTrackingMap`, `isMessagesPage`, `isChatAttachment`,
/// `isWeatherLocationPage`, `isWebCheckout`, `loadDeepLink`). Foundation only, so it is
/// unit-tested without a web view.
enum WebRoutes {
    /// HTTPS on www.relatives.co.za or relatives.co.za, default port, no user name or password.
    static func isTrusted(_ url: URL?) -> Bool {
        guard let url,
              url.scheme?.lowercased() == "https",
              let host = url.host()?.lowercased(),
              AppEnvironment.trustedHosts.contains(host),
              url.user() == nil, url.password() == nil else { return false }
        if let port = url.port, port != 443 { return false }
        return true
    }

    /// The decoded path, keeping a trailing slash. An empty path counts as "/".
    static func path(of url: URL) -> String {
        let path = url.path(percentEncoded: false)
        return path.isEmpty ? "/" : path
    }

    static func isHome(_ url: URL?) -> Bool { trustedPath(url, in: AppEnvironment.homePaths) }
    static func isTrackingMap(_ url: URL?) -> Bool { trustedPath(url, in: AppEnvironment.mapPaths) }
    static func isMessagesPage(_ url: URL?) -> Bool { trustedPath(url, in: AppEnvironment.chatPaths) }
    static func isWeatherLocationPage(_ url: URL?) -> Bool { trustedPath(url, in: AppEnvironment.weatherLocationPaths) }

    static func isLogout(_ url: URL?) -> Bool {
        guard let url, isTrusted(url) else { return false }
        return path(of: url) == AppEnvironment.logoutPath
    }

    /// `/upgrade` and everything below it: the web checkout, which the app replaces with
    /// the store purchase screen.
    static func isWebCheckout(_ url: URL?) -> Bool {
        guard let url, isTrusted(url) else { return false }
        let path = path(of: url)
        return path == "/upgrade" || path.hasPrefix("/upgrade/")
    }

    /// A chat attachment download: `/messages/api/media.php?…&download=1`.
    static func isChatAttachment(_ url: URL?) -> Bool {
        guard let url, isTrusted(url), path(of: url) == AppEnvironment.chatFilePath else { return false }
        return queryValue("download", in: url) == "1"
    }

    static func queryValue(_ name: String, in url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == name })?.value
    }

    /// Where a notification's `action_url` leads. A site path is resolved against the site;
    /// anything that is not a trusted URL becomes the site's front page.
    static func resolveActionURL(_ actionURL: String) -> URL {
        let candidate: URL?
        if actionURL.hasPrefix("/") && !actionURL.hasPrefix("//") {
            candidate = URL(string: AppEnvironment.site.absoluteString + actionURL)
        } else {
            candidate = URL(string: actionURL)
        }
        guard let candidate, isTrusted(candidate) else { return AppEnvironment.site }
        return candidate
    }

    /// The `message` id of a chat link, when it is a plain positive number.
    static func chatMessageId(in url: URL) -> String? {
        guard let value = queryValue("message", in: url),
              value.range(of: "^[1-9][0-9]{0,18}$", options: .regularExpression) != nil else { return nil }
        return value
    }

    private static func trustedPath(_ url: URL?, in paths: Set<String>) -> Bool {
        guard let url, isTrusted(url) else { return false }
        return paths.contains(path(of: url))
    }
}
