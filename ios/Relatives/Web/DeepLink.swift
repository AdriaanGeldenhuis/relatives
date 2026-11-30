import Foundation

/// Links in the app's own `relatives://` scheme. The only one answered is
/// `relatives://subscription`, which opens the plans screen. Any other link just brings the app
/// forward, so a link from another app or a web page can do nothing more.
enum DeepLink {
    static let scheme = "relatives"

    static func isSubscription(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == scheme, url.host()?.lowercased() == "subscription" else { return false }
        let path = url.path()
        return path.isEmpty || path == "/"
    }
}
