import SafariServices
import SwiftUI
import UIKit
import WebKit

/// The app's one screen: the site in a web view, and the native offline screen.
/// Port of the web view parts of the Android `MainActivity`.
final class WebViewController: UIViewController {
    private let services: AppServices
    private var webView: WKWebView!
    private let offlineView = OfflineHomeView()
    private var sessionSync: SessionCookieSync!
    private var nativeBridge: NativeBridge!
    private var geolocation: GeolocationBridge!
    private lazy var downloads = DownloadCoordinator(sessionStore: services.sessionStore)

    /// Counts page loads. Work started for one page checks it before it acts, so it never lands
    /// on the next page.
    private(set) var pageLoad = 0
    private var statusBarStyle: UIStatusBarStyle = SystemBarColor.statusBarStyle(for: SystemBarColor.pageBackground)
    /// The page to retry from the offline screen.
    private var failedURL: URL?
    /// Set when the web content process ended while the app was in the background.
    private var pendingRecoveryURL: URL?
    private var lastCrashAt: Date?
    private var crashCount = 0
    /// A notification link that arrived before the screen was built.
    private var pendingActionURL: String?
    /// The subscription screen while it is presented.
    private weak var subscriptionScreen: UIViewController?
    /// `relatives://subscription` arrived before the screen was on screen.
    private var pendingSubscription = false
    /// The page that is loaded, as opposed to `webView.url`, which already names the next page
    /// while that one is still loading.
    private var committedURL: URL?
    private var policyRefreshRunning = false

    /// Network failures that show the offline screen.
    private static let networkErrors: Set<Int> = [
        NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost,
        NSURLErrorCannotConnectToHost, NSURLErrorTimedOut, NSURLErrorDNSLookupFailed,
        NSURLErrorDataNotAllowed, NSURLErrorInternationalRoamingOff,
    ]

    init(services: AppServices) {
        self.services = services
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        offlineView.isHidden ? statusBarStyle : .lightContent
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

    // MARK: Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(rgb: SystemBarColor.pageBackground)

        // The page bridge (`window.RelativesNative`, `window.TrackingBridge`) and page location.
        let geolocation = GeolocationBridge(permissions: services.permissionGate)
        let nativeBridge = NativeBridge(services: services, geolocation: geolocation)
        webView = WebViewFactory.makeWebView(userScripts: BridgeScripts.userScripts(),
                                             messageHandlers: [NativeBridge.handlerName: nativeBridge,
                                                               GeolocationBridge.handlerName: geolocation])
        geolocation.host = self
        geolocation.webView = webView
        nativeBridge.host = self
        nativeBridge.webView = webView
        self.geolocation = geolocation
        self.nativeBridge = nativeBridge
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)

        offlineView.translatesAutoresizingMaskIntoConstraints = false
        offlineView.isHidden = true
        offlineView.onRetry = { [weak self] in self?.retryAfterOffline() }
        // Not `loadHome()`, which stays here without a network: the game's service worker answers
        // from its saved copy, and a failure comes back here with the save hint.
        offlineView.onPlayOffline = { [weak self] in self?.load(AppEnvironment.rumblejack) }
        view.addSubview(offlineView)

        // The page sits between the status bar and the home indicator. The colour behind both
        // follows the page footer (see `applyBarColor`), as on Android.
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            offlineView.topAnchor.constraint(equalTo: view.topAnchor),
            offlineView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            offlineView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            offlineView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        sessionSync = SessionCookieSync(cookieStore: webView.configuration.websiteDataStore.httpCookieStore,
                                        sessionStore: services.sessionStore,
                                        preferences: services.preferences)
        sessionSync.currentPage = { [weak self] in self?.currentTrustedPage }
        sessionSync.onSessionCleared = { [weak self] hadSession in self?.nativeSessionCleared(hadSession: hadSession) }
        sessionSync.onSessionStarted = { [weak self] in
            self?.services.push.sessionStarted()
            self?.services.store.sessionStarted()
        }

        downloads.presenter = self
        downloads.onResult = { [weak self] saved in
            self?.showToast(saved ? String(localized: "Attachment saved") : String(localized: "Could not save the attachment"))
        }

        services.reachability.onChange = { [weak self] status in
            guard let self, status == .online, !self.offlineView.isHidden else { return }
            self.retryAfterOffline()
        }

        services.notifications.screen = self
        // The map hears when sharing stops or starts on its own (server, permissions).
        services.tracking.onStateChanged = { [weak self] in self?.nativeBridge.dispatchTrackingState() }
        if let action = pendingActionURL ?? services.notifications.takePendingActionURL() {
            pendingActionURL = nil
            open(actionURL: action)
        } else {
            loadHome()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if pendingSubscription {
            pendingSubscription = false
            presentSubscription()
        }
    }

    /// The app came to the foreground (Android `onResume`).
    func sceneDidBecomeActive() {
        guard isViewLoaded else { return }
        services.notifications.clearBadge()
        services.push.appBecameActive()
        geolocation.resume()
        // Android `onResume`: sharing that is on but stopped starts again when the app returns.
        services.tracking.appOpened()
        if let url = pendingRecoveryURL {
            pendingRecoveryURL = nil
            recoverFromCrash(lastURL: url)
            return
        }
        guard let page = currentTrustedPage else { return }
        sessionSync.sync(pageURL: page)
        dispatchEvent("relativesnotification")
        dispatchEvent("relativesappresume")
        if WebRoutes.isTrackingMap(page) {
            refreshVisibleTrackingPolicy()
            dispatchEvent("relativestrackingresume")
        }
    }

    /// The app is leaving the foreground (Android `onPause`).
    func sceneWillResignActive() {
        guard isViewLoaded else { return }
        setKeepScreenOn(false)
        setChatVisible(false)
        geolocation.pause()
    }

    // MARK: Loading

    /// The page on screen, when it is a trusted site page and the offline screen is not showing.
    private var currentTrustedPage: URL? {
        guard isViewLoaded, offlineView.isHidden, let url = webView.url, WebRoutes.isTrusted(url) else { return nil }
        return url
    }

    private func load(_ url: URL) {
        webView.load(URLRequest(url: url))
    }

    /// Android `refreshVisibleTrackingPolicy`: while the map is on screen, the family's tracking
    /// policy is read again, the page is told, and sharing that was switched back on resumes.
    private func refreshVisibleTrackingPolicy() {
        guard !policyRefreshRunning, WebRoutes.isTrackingMap(currentTrustedPage),
              services.reachability.status != .offline else { return }
        policyRefreshRunning = true
        let page = pageLoad
        services.tracking.refreshPolicy { [weak self] in
            guard let self else { return }
            self.policyRefreshRunning = false
            guard page == self.pageLoad, WebRoutes.isTrackingMap(self.currentTrustedPage) else { return }
            self.nativeBridge.dispatchTrackingState()
        }
    }

    private func loadHome() {
        if services.reachability.status == .offline {
            showOffline(retrying: AppEnvironment.home)
        } else {
            load(AppEnvironment.home)
        }
    }

    /// Opens a notification's `action_url` (Android `loadDeepLink`). A chat link to a message on
    /// the chat page already open scrolls to it without reloading the page.
    func open(actionURL: String) {
        guard isViewLoaded else {
            pendingActionURL = actionURL
            return
        }
        let target = WebRoutes.resolveActionURL(actionURL)
        if WebRoutes.isWebCheckout(target) {
            presentSubscription()
            return
        }
        if pendingRecoveryURL != nil {
            pendingRecoveryURL = target
            return
        }
        let current = currentTrustedPage
        guard WebRoutes.isMessagesPage(target), WebRoutes.isMessagesPage(current),
              target.host() == current?.host() else {
            load(target)
            return
        }
        guard let message = WebRoutes.chatMessageId(in: target) else {
            load(target)
            return
        }
        let page = pageLoad
        // `message` is digits only (checked by `chatMessageId`).
        webView.evaluateJavaScript("window.openChatAlert?.('\(message)') === true") { [weak self] result, _ in
            guard let self, page == self.pageLoad else { return }
            if (result as? Bool) != true { self.load(target) }
        }
    }

    // MARK: Offline screen

    /// - Parameter rumblejackNotSaved: Rumblejack could not open without a network; the screen
    ///   says how to save it instead of the offline message.
    private func showOffline(retrying url: URL, rumblejackNotSaved: Bool = false) {
        failedURL = url
        offlineView.showNotSavedHint(rumblejackNotSaved)
        setKeepScreenOn(false)
        offlineView.isHidden = false
        webView.isHidden = true
        setNeedsStatusBarAppearanceUpdate()
        // VoiceOver moves to the offline screen instead of staying on the hidden page.
        UIAccessibility.post(notification: .screenChanged, argument: offlineView.voiceOverStart)
    }

    private func hideOffline() {
        guard !offlineView.isHidden else { return }
        offlineView.isHidden = true
        webView.isHidden = false
        setNeedsStatusBarAppearanceUpdate()
    }

    private func retryAfterOffline() {
        load(failedURL ?? AppEnvironment.home)
    }

    private func handleLoadFailure(_ error: Error) {
        let nsError = error as NSError
        guard nsError.domain == NSURLErrorDomain, nsError.code != NSURLErrorCancelled,
              Self.networkErrors.contains(nsError.code) || services.reachability.status == .offline else { return }
        // WebKit on iOS has no error page of its own; the failed page would stay blank.
        let failed = (nsError.userInfo[NSURLErrorFailingURLErrorKey] as? URL).flatMap { WebRoutes.isTrusted($0) ? $0 : nil }
        if Self.isRumblejackPage(failed) {
            // The game is not saved on this phone yet. Try again, and coming back online, go Home
            // instead of into a game that cannot open.
            showOffline(retrying: AppEnvironment.home, rumblejackNotSaved: true)
        } else {
            showOffline(retrying: failed ?? AppEnvironment.home)
        }
    }

    /// The Rumblejack page, which the game's service worker can open without a network.
    nonisolated static func isRumblejackPage(_ url: URL?) -> Bool {
        guard let url, WebRoutes.isTrusted(url) else { return false }
        return AppEnvironment.rumblejackPaths.contains(WebRoutes.path(of: url))
    }

    // MARK: Web content crashes

    /// Reloads after the web content process ended. The same page crashing three times within a
    /// minute goes to Home instead (Android `recreateWebView`).
    private func recoverFromCrash(lastURL: URL?) {
        let now = Date()
        if let lastCrashAt, now.timeIntervalSince(lastCrashAt) < AppEnvironment.crashLoopWindow {
            crashCount += 1
        } else {
            crashCount = 1
        }
        lastCrashAt = now
        if let lastURL, crashCount < AppEnvironment.crashLoopLimit,
           WebRoutes.isTrusted(lastURL), !WebRoutes.isHome(lastURL) {
            load(lastURL)
        } else {
            loadHome()
        }
    }

    // MARK: Session

    /// Android `clearNativeSession`: the map forgets the family it showed, chat alerts go, and
    /// push registration for the old sign-in stops.
    private func nativeSessionCleared(hadSession: Bool) {
        if hadSession && WebRoutes.isTrackingMap(webView.url) {
            dispatchEvent("relativesfamilyclear")
        }
        setChatVisible(false)
        if hadSession { services.tracking.stop() }
        services.push.sessionCleared()
        if hadSession { services.notifications.clearChatAlerts() }
        services.trackingStore.clearFamily()
    }

    // MARK: Helpers

    /// Keeps the screen on while the family map holds a live session. Phase 2 lets the map ask
    /// for it; every page change and leaving the app turn it off.
    func setKeepScreenOn(_ on: Bool) {
        UIApplication.shared.isIdleTimerDisabled = on && WebRoutes.isTrackingMap(currentTrustedPage)
    }

    private func dispatchEvent(_ name: String) {
        BridgeReply.dispatch(name, in: webView)
    }

    private func applyBarColor(_ rgb: Int) {
        view.backgroundColor = UIColor(rgb: rgb)
        statusBarStyle = SystemBarColor.statusBarStyle(for: rgb)
        setNeedsStatusBarAppearanceUpdate()
    }

    /// The App Store plans screen, for `/upgrade` and `relatives://subscription`
    /// (Android `openSubscriptionScreen`).
    func presentSubscription() {
        guard isViewLoaded, view.window != nil else {
            pendingSubscription = true
            return
        }
        guard subscriptionScreen == nil else { return }
        let model = SubscriptionModel(store: services.store)
        let controller = UIHostingController(rootView: SubscriptionScreen(model: model))
        controller.modalPresentationStyle = .pageSheet
        model.windowScene = { [weak controller] in controller?.view.window?.windowScene }
        model.onBusyChanged = { [weak controller] busy in controller?.isModalInPresentation = busy }
        model.onClose = { [weak controller] in controller?.dismiss(animated: true) }
        model.onOpenLink = { [weak controller] url in
            controller?.present(SFSafariViewController(url: url), animated: true)
        }
        model.onSetUpTracking = { [weak self, weak controller] in
            controller?.dismiss(animated: true) { self?.open(actionURL: "/tracking/app/?setup=1") }
        }
        // Over whatever is already on screen, such as a page dialog.
        var host: UIViewController = self
        while let next = host.presentedViewController, !next.isBeingDismissed { host = next }
        host.present(controller, animated: true)
        subscriptionScreen = controller
    }

    /// This screen, when it is on screen and nothing else is presented over it.
    private var alertPresenter: UIViewController? {
        guard viewIfLoaded?.window != nil, presentedViewController == nil else { return nil }
        return self
    }

    /// A short message near the bottom of the screen, like an Android toast.
    private func showToast(_ text: String) {
        let label = UILabel()
        label.text = text
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .subheadline)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false

        let toast = UIView()
        toast.backgroundColor = UIColor.black.withAlphaComponent(0.82)
        toast.layer.cornerRadius = 18
        toast.isUserInteractionEnabled = false
        toast.translatesAutoresizingMaskIntoConstraints = false
        toast.addSubview(label)
        view.addSubview(toast)
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: toast.topAnchor, constant: 10),
            label.bottomAnchor.constraint(equalTo: toast.bottomAnchor, constant: -10),
            label.leadingAnchor.constraint(equalTo: toast.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: toast.trailingAnchor, constant: -16),
            toast.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toast.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -96),
            toast.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -48),
        ])
        UIAccessibility.post(notification: .announcement, argument: text)
        toast.alpha = 0
        UIView.animate(withDuration: 0.2, animations: { toast.alpha = 1 }, completion: { _ in
            UIView.animate(withDuration: 0.3, delay: 2.2, options: [], animations: { toast.alpha = 0 },
                           completion: { _ in toast.removeFromSuperview() })
        })
    }

    /// Carries out a navigation decision. A link meant for a new window opens in this one, as
    /// on Android.
    private func carryOut(_ decision: NavigationDecision, request: URLRequest, newWindow: Bool) -> WKNavigationActionPolicy {
        switch decision {
        case .allow, .allowAndClearSession:
            if decision == .allowAndClearSession { sessionSync.clearNativeSession() }
            guard newWindow else { return .allow }
            DispatchQueue.main.async { [weak self] in _ = self?.webView.load(request) }
            return .cancel
        case .cancel:
            return .cancel
        case .openExternally(let url):
            UIApplication.shared.open(url)
            return .cancel
        case .openSubscription:
            presentSubscription()
            return .cancel
        }
    }

    /// The frame belongs to the site and the page on screen is still that site.
    private func isTrusted(_ origin: WKSecurityOrigin) -> Bool {
        guard let page = currentTrustedPage else { return false }
        return origin.isSameSite(as: page)
    }
}

// MARK: - Page host for the bridges

extension WebViewController: PushScreen {
    /// Android `refreshVisibleNotifications`: only a trusted page on screen hears about it.
    func notificationsChanged() {
        guard isViewLoaded, isActive, currentTrustedPage != nil else { return }
        dispatchEvent("relativesnotification")
    }
}

extension WebViewController: WebPageHost {
    var trustedPage: URL? { currentTrustedPage }

    var presenter: UIViewController? { alertPresenter }

    var isActive: Bool { UIApplication.shared.applicationState == .active }

    /// Android `setChatVisible`: true only while this signed-in app shows the newest messages.
    func setChatVisible(_ visible: Bool) {
        services.viewingLatestMessages = visible && isActive && services.sessionStore.sessionToken != nil
            && WebRoutes.isMessagesPage(currentTrustedPage)
    }

    func showMessage(title: String, message: String) {
        guard let presenter = alertPresenter else { return }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default))
        presenter.present(alert, animated: true)
    }
}

// MARK: - Navigation

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(downloads.mayDownload(navigationAction.request.url, from: webView.url) ? .download : .cancel)
            return
        }
        let request = NavigationRequest(url: navigationAction.request.url,
                                        isMainFrame: navigationAction.targetFrame?.isMainFrame ?? true,
                                        isUserAction: navigationAction.navigationType == .linkActivated)
        decisionHandler(carryOut(NavigationPolicy.decide(request), request: navigationAction.request,
                                 newWindow: navigationAction.targetFrame == nil))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let response = navigationResponse.response
        if !navigationResponse.canShowMIMEType || DownloadCoordinator.isAttachment(response) {
            // The page that asked is the loaded one; `webView.url` may already name the file.
            decisionHandler(downloads.mayDownload(response.url, from: committedURL ?? webView.url) ? .download : .cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        downloads.begin(download)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        downloads.begin(download)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageLoad += 1
        setKeepScreenOn(false)
        setChatVisible(false)
        geolocation.pageChanged()
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        committedURL = webView.url
        failedURL = nil
        hideOffline()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let page = currentTrustedPage else { return }
        let sampledPage = pageLoad
        SystemBarColor.sample(in: webView) { [weak self] rgb in
            guard let self, sampledPage == self.pageLoad, self.offlineView.isHidden else { return }
            self.applyBarColor(rgb)
        }
        sessionSync.sync(pageURL: page)
        if WebRoutes.isTrackingMap(page) { refreshVisibleTrackingPolicy() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleLoadFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let lastURL = webView.url
        if UIApplication.shared.applicationState == .active {
            recoverFromCrash(lastURL: lastURL)
        } else {
            // Reloading in the background would only be ended again; rebuild on return.
            pendingRecoveryURL = lastURL ?? AppEnvironment.site
        }
    }
}

// MARK: - Page dialogs and permissions

extension WebViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // Pages cannot open windows on their own, so WebKit asks only after a tap.
        let request = NavigationRequest(url: navigationAction.request.url, isMainFrame: true, isUserAction: true)
        _ = carryOut(NavigationPolicy.decide(request), request: navigationAction.request, newWindow: true)
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard isTrusted(frame.securityOrigin), let presenter = alertPresenter else {
            completionHandler()
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler() })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard isTrusted(frame.securityOrigin), let presenter = alertPresenter else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler(true) })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard isTrusted(frame.securityOrigin), let presenter = alertPresenter else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text ?? "")
        })
        presenter.present(alert, animated: true)
    }

    /// Microphone only, for the site page on screen (voice notes, voice input, games). iOS asks
    /// for the microphone permission itself the first time. Camera capture through the page is
    /// refused, as on Android; photo inputs use the system picker instead.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // The page itself, not a frame inside it: `origin` names the page, the frame is checked too.
        decisionHandler(type == .microphone && frame.isMainFrame && isTrusted(origin)
            && isTrusted(frame.securityOrigin) ? .grant : .deny)
    }
}
