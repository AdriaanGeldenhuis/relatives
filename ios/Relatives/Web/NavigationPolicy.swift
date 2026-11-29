import Foundation

/// One navigation the web view asks about.
struct NavigationRequest {
    let url: URL?
    /// False for iframes.
    let isMainFrame: Bool
    /// The person tapped a link (or a page opened a window, which WebKit only allows after a tap).
    let isUserAction: Bool
}

enum NavigationDecision: Equatable {
    case allow
    /// Allow, and forget the native copy of the session first (`/logout.php`).
    case allowAndClearSession
    case cancel
    case openExternally(URL)
    /// Show the store purchase screen instead of the web checkout.
    case openSubscription
}

/// Which navigations stay in the app. Port of `shouldOverrideUrlLoading` and `onPageStarted`
/// in the Android `MainActivity`.
enum NavigationPolicy {
    /// Links to other sites leave the app only with these schemes, and only after a tap.
    static let externalSchemes: Set<String> = ["https", "mailto", "tel"]
    /// What an iframe on a trusted page may load. Iframes never reach the app bridge.
    static let subframeSchemes: Set<String> = ["https", "about", "data", "blob"]

    static func decide(_ request: NavigationRequest) -> NavigationDecision {
        guard let url = request.url else { return .cancel }
        if WebRoutes.isTrusted(url) {
            if WebRoutes.isWebCheckout(url) { return request.isMainFrame ? .openSubscription : .cancel }
            if WebRoutes.isLogout(url) { return .allowAndClearSession }
            return .allow
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if !request.isMainFrame {
            return subframeSchemes.contains(scheme) ? .allow : .cancel
        }
        if request.isUserAction && externalSchemes.contains(scheme) {
            return .openExternally(url)
        }
        return .cancel
    }
}
