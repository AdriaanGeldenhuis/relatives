import UIKit
import WebKit

/// What the bridges need from the screen that shows the web view.
protocol WebPageHost: AnyObject {
    /// The screen to present the sharing disclosure on, when nothing else is presented.
    var presenter: UIViewController? { get }
    /// The site page on screen, or nil when another page or the offline screen shows.
    var trustedPage: URL? { get }
    /// Changes with every page load; replies for an earlier page are dropped.
    var pageLoad: Int { get }
    /// The app is in the foreground.
    var isActive: Bool { get }
    func setKeepScreenOn(_ on: Bool)
    func setChatVisible(_ visible: Bool)
    func showMessage(title: String, message: String)
}

/// Sends answers and events to the page.
enum BridgeReply {
    /// One JSON reply to the page's `window.RelativesNative.onmessage`, as Android's reply proxy.
    static func send(_ payload: [String: Any], to webView: WKWebView) {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.callAsyncJavaScript("window.__relativesNativeReply(payload)", arguments: ["payload": json],
                                    in: nil, in: .page, completionHandler: nil)
    }

    /// `window.dispatchEvent(new CustomEvent(name, {detail}))`, or a plain `Event` without detail.
    static func dispatch(_ name: String, detail: String? = nil, in webView: WKWebView) {
        if let detail {
            webView.callAsyncJavaScript("window.dispatchEvent(new CustomEvent(name, { detail: detail }))",
                                        arguments: ["name": name, "detail": detail],
                                        in: nil, in: .page, completionHandler: nil)
        } else {
            webView.callAsyncJavaScript("window.dispatchEvent(new Event(name))", arguments: ["name": name],
                                        in: nil, in: .page, completionHandler: nil)
        }
    }
}

extension WKSecurityOrigin {
    /// HTTPS on a trusted host, default port, and the same host as `page`
    /// (Android `isCurrentTrustedPage`).
    func isSameSite(as page: URL) -> Bool {
        let host = self.host.lowercased()
        return self.protocol == "https"
            && AppEnvironment.trustedHosts.contains(host)
            && (port == 0 || port == 443)
            && page.host()?.lowercased() == host
    }
}
