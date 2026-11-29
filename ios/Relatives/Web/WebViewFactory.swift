import UIKit
import WebKit

/// Builds the one web view. Settings follow the Android `configureWebView`.
enum WebViewFactory {
    static func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // The default store keeps the 30-day login cookie between launches.
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = AppEnvironment.userAgentSuffix
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        // Later phases add the bridge scripts and message handlers here.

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
