import Foundation

/// The objects shared by the whole app, created once at launch.
final class AppServices {
    static let shared = AppServices()

    let preferences = Preferences()
    let sessionStore = SessionStore()
    let reachability = Reachability()
    let trackingStore = TrackingStore()
    let clock = TrackingClock()
    private(set) lazy var client = PinnedSessionClient(sessionStore: sessionStore)
    private(set) lazy var permissionGate = PermissionGate()
    private(set) lazy var locationQueue = LocationQueue()
    private(set) lazy var transport = TrackingTransport(client: client)
    private(set) lazy var tracking: TrackingEngine = {
        let engine = TrackingEngine(sessionStore: sessionStore, permissions: permissionGate, preferences: preferences,
                                    clock: clock, queue: locationQueue, transport: transport, reachability: reachability)
        engine.onRegistrationChanged = { [unowned self] in self.push.registrationChanged() }
        engine.uploader = { [unowned self] in self.uploader }
        return engine
    }()
    private(set) lazy var uploader: LocationUploader = {
        let uploader = LocationUploader(queue: locationQueue, transport: transport, preferences: preferences,
                                        sessionStore: sessionStore, clock: clock,
                                        hasLocationPermission: { [unowned self] in self.permissionGate.hasForegroundLocation })
        uploader.handler = tracking
        return uploader
    }()
    private(set) lazy var receipts = PushReceipts(client: client, sessionStore: sessionStore)
    private(set) lazy var push = PushManager(preferences: preferences, sessionStore: sessionStore,
                                             client: client, tracking: tracking)
    private(set) lazy var subscriptions = SubscriptionAPI(client: client)
    private(set) lazy var store = StoreManager(api: subscriptions, sessionStore: sessionStore)
    private(set) lazy var notifications = NotificationPresenter(
        preferences: preferences, sessionStore: sessionStore, receipts: receipts,
        viewingLatestMessages: { [unowned self] in self.viewingLatestMessages })

    /// The newest chat messages are on screen, so a new-message alert would only repeat them
    /// (Android `viewingLatestMessages`).
    var viewingLatestMessages = false

    private init() {
        // The Keychain outlives the app. After a reinstall the web view has no login, so a
        // session copied by the earlier installation must not be used. Before the first unlock
        // after a restart neither the Keychain nor the settings can be read: that is not a first
        // launch, and nothing is cleared or written.
        if !sessionStore.isLocked && !preferences.hasLaunchedBefore {
            sessionStore.sessionToken = nil
            preferences.hasLaunchedBefore = true
        }
        reachability.start()
    }
}
