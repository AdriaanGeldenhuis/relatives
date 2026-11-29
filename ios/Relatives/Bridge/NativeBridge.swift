import WebKit

/// One command a page may send, after the page rules have been applied.
enum BridgeAction: Equatable {
    case requestNotificationPermission
    case openNotificationSettings
    case notificationStatus
    case chatVisible(Bool)
    case chatRead(Set<String>)
    case stopSharing
    case weatherLocation
    case trackingHealth
    case tracking(TrackingCommand)
}

/// Commands from the family map.
enum TrackingCommand: String {
    case state, start, stop, navigation
    case refreshDevice = "refresh_device"
    case joinLiveTracking = "join_live_tracking"
    case keepScreenOn = "keep_screen_on"
    case keepScreenOff = "keep_screen_off"
    case webFamilyPolling = "web_family_polling"
    case refreshTrackingPolicy = "refresh_tracking_policy"
    case mapVisible = "map_visible"
    case mapHidden = "map_hidden"
}

/// Which command is allowed on which page. Same order and rules as `TrackingBridge.install` in
/// the Android app. Foundation only, so it is unit-tested.
enum BridgeRoute {
    static let notificationsPage = "/profile/notifications.php"
    static let trackingSettingsPage = "/tracking/app/settings.php"
    static let stopPages: Set<String> = ["/profile/privacy.php", "/legal/delete-account.php"]

    static func action(for command: String, on page: URL) -> BridgeAction? {
        let path = WebRoutes.path(of: page)
        if path == notificationsPage {
            switch command {
            case "notifications": return .requestNotificationPermission
            case "notification_settings": return .openNotificationSettings
            case "notification_status": return .notificationStatus
            default: break
            }
        }
        if WebRoutes.isMessagesPage(page) {
            // Any other command from the chat page is ignored, as on Android.
            switch command {
            case "messages_visible": return .chatVisible(true)
            case "messages_hidden": return .chatVisible(false)
            default: return readMessages(command).map(BridgeAction.chatRead)
            }
        }
        if command == "stop" && stopPages.contains(path) { return .stopSharing }
        if command == "weather_location" { return .weatherLocation }
        if path == trackingSettingsPage && command == "tracking_health" { return .trackingHealth }
        if WebRoutes.isTrackingMap(page), let tracking = TrackingCommand(rawValue: command) {
            return .tracking(tracking)
        }
        return nil
    }

    /// `messages_read:<id,id,…>`: at most 100 ids, each a positive number, 2014 characters in all.
    static func readMessages(_ command: String) -> Set<String>? {
        let prefix = "messages_read:"
        guard command.hasPrefix(prefix), command.count <= 2014 else { return nil }
        let ids = command.dropFirst(prefix.count).split(separator: ",", omittingEmptySubsequences: false).map(String.init)
        guard ids.count <= 100, ids.allSatisfy({ $0.range(of: "^[1-9][0-9]{0,18}$", options: .regularExpression) != nil }) else {
            return nil
        }
        return Set(ids)
    }
}

/// Receives `window.RelativesNative.postMessage` commands. Port of `TrackingBridge.kt`.
///
/// A command counts only when it comes from the main frame of the site page that is still on
/// screen. Replies for a page that has since changed are dropped.
final class NativeBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "relatives"

    weak var host: WebPageHost?
    weak var webView: WKWebView?
    private let services: AppServices
    private let geolocation: GeolocationBridge

    init(services: AppServices, geolocation: GeolocationBridge) {
        self.services = services
        self.geolocation = geolocation
        super.init()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let host, let page = host.trustedPage,
              message.frameInfo.securityOrigin.isSameSite(as: page),
              let command = message.body as? String,
              let action = BridgeRoute.action(for: command, on: page) else { return }
        run(action, pageLoad: host.pageLoad)
    }

    /// Tells the map the sharing state changed (`relativestrackingstate`).
    func dispatchTrackingState() {
        guard let webView, WebRoutes.isTrackingMap(host?.trustedPage) else { return }
        BridgeReply.dispatch("relativestrackingstate", detail: services.tracking.mode.rawValue, in: webView)
    }

    private func run(_ action: BridgeAction, pageLoad: Int) {
        switch action {
        case .requestNotificationPermission:
            NotificationPermission.requestOrOpenSettings()
        case .openNotificationSettings:
            NotificationPermission.openSettings()
        case .notificationStatus:
            // `supported`: this build can receive pushes (Android: Google Play services present).
            let supported = services.push.configured
            NotificationPermission.isEnabled { [weak self] enabled in
                self?.reply(["type": "notification_status", "supported": supported, "enabled": enabled],
                            pageLoad: pageLoad)
            }
        case .chatVisible(let visible):
            host?.setChatVisible(visible)
        case .chatRead(let ids):
            services.notifications.markMessagesRead(ids)
        case .stopSharing:
            services.tracking.stop()
        case .weatherLocation:
            reply(["type": "weather_location", "allowed": geolocation.prepare(.weather)], pageLoad: pageLoad)
        case .trackingHealth:
            NotificationPermission.isEnabled { [weak self] enabled in
                guard let self else { return }
                self.reply(["type": "tracking_health",
                            "location": self.services.tracking.mode.rawValue,
                            "background": self.services.tracking.backgroundDetectionAvailable,
                            "geofenceAlerts": enabled], pageLoad: pageLoad)
            }
        case .tracking(let command):
            runTracking(command, pageLoad: pageLoad)
        }
    }

    private func runTracking(_ command: TrackingCommand, pageLoad: Int) {
        let tracking = services.tracking
        switch command {
        case .state, .mapVisible:
            sendState(pageLoad: pageLoad)
        case .start:
            if tracking.sharingAvailable {
                tracking.start { [weak self] in self?.sendState(pageLoad: pageLoad) }
            } else {
                host?.showMessage(title: String(localized: "Location sharing"),
                                  message: String(localized: "Sharing your location from this iPhone comes in a later test version."))
                sendState(pageLoad: pageLoad)
            }
        case .stop:
            tracking.stop()
            sendState(pageLoad: pageLoad)
        case .refreshDevice, .joinLiveTracking:
            // Phase 6: a fresh fix from this phone, and joining the family live session.
            break
        case .keepScreenOn:
            host?.setKeepScreenOn(true)
        case .keepScreenOff:
            host?.setKeepScreenOn(false)
        case .webFamilyPolling, .mapHidden:
            // The map fetches family positions itself, so the app runs no poller to start or stop.
            break
        case .refreshTrackingPolicy:
            tracking.refreshPolicy { [weak self] in self?.dispatchTrackingState() }
        case .navigation:
            reply(["type": "navigation", "allowed": geolocation.prepare(.navigation)], pageLoad: pageLoad)
        }
    }

    /// Android `sendState`: the sharing mode and the family cache the map can read.
    private func sendState(pageLoad: Int) {
        let store = services.trackingStore
        reply(["type": "state",
               "mode": services.tracking.mode.rawValue,
               "remoteWake": true,
               "cacheAge": store.familyCacheAgeMillis,
               "family": store.familyJSON], pageLoad: pageLoad)
    }

    private func reply(_ payload: [String: Any], pageLoad: Int) {
        guard let webView, host?.pageLoad == pageLoad, host?.trustedPage != nil else { return }
        BridgeReply.send(payload, to: webView)
    }
}
