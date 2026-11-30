import UIKit
import WebKit

/// Builds the one web view. Settings follow the Android `configureWebView`.
enum WebViewFactory {
    /// - Parameters:
    ///   - userScripts: added to every page (the bridge scripts).
    ///   - messageHandlers: `window.webkit.messageHandlers.<name>` for those scripts. The web view
    ///     keeps them; they hold the web view only weakly.
    static func makeWebView(userScripts: [WKUserScript],
                            messageHandlers: [String: WKScriptMessageHandler]) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // The default store keeps the 30-day login cookie between launches.
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = AppEnvironment.userAgentSuffix
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        // `WKAppBoundDomains` in Info.plist turns on service workers (offline Home and games) for
        // the site. With that key present, script injection, message handlers and cookie access
        // work only on app-bound pages, so the web view must also refuse to navigate to any other
        // site, which matches the trusted-host rule (`NavigationPolicy`). It is set here, before
        // the web view exists; set later, it does not apply.
        configuration.limitsNavigationsToAppBoundDomains = true
        let contentController = configuration.userContentController
        userScripts.forEach { contentController.addUserScript($0) }
        for (name, handler) in messageHandlers {
            contentController.add(handler, name: name)
        }

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsBackForwardNavigationGestures = true
        // Long-press previews would open pages outside the app's navigation rules.
        webView.allowsLinkPreview = false
        // The site's page colour shows before the first paint and when a page bounces, instead
        // of white, or black in dark mode.
        let pageColor = UIColor(rgb: SystemBarColor.pageBackground)
        webView.backgroundColor = pageColor
        webView.scrollView.backgroundColor = pageColor
        #if DEBUG
        // Lets Safari's Web Inspector attach to debug builds.
        webView.isInspectable = true
        #endif
        return webView
    }
}
