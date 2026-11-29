import Foundation

/// The objects shared by the whole app, created once at launch.
final class AppServices {
    static let shared = AppServices()

    let preferences = Preferences()
    let sessionStore = SessionStore()
    let reachability = Reachability()
    let trackingStore = TrackingStore()
    private(set) lazy var client = PinnedSessionClient(sessionStore: sessionStore)
    private(set) lazy var permissionGate = PermissionGate()
    private(set) lazy var tracking = TrackingEngine(sessionStore: sessionStore, permissions: permissionGate)
    private(set) lazy var receipts = PushReceipts(client: client, sessionStore: sessionStore)
    private(set) lazy var push = PushManager(preferences: preferences, sessionStore: sessionStore,
                                             client: client, tracking: tracking)
    private(set) lazy var notifications = NotificationPresenter(
        preferences: preferences, sessionStore: sessionStore, receipts: receipts,
        viewingLatestMessages: { [unowned self] in self.viewingLatestMessages })

    /// The newest chat messages are on screen, so a new-message alert would only repeat them
    /// (Android `viewingLatestMessages`).
    var viewingLatestMessages = false

    private init() {
        // The Keychain outlives the app. After a reinstall the web view has no login, so a
        // session copied by the earlier installation must not be used.
        if !preferences.hasLaunchedBefore {
            sessionStore.sessionToken = nil
            preferences.hasLaunchedBefore = true
        }
        reachability.start()
    }
}
