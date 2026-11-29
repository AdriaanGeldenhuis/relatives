import Foundation

/// The sharing states the map understands (`getTrackingMode()` in the Android bridge).
enum TrackingMode: String {
    case loading
    case signedOut = "signed_out"
    case accountOff = "account_off"
    case familyOff = "family_off"
    case noPermission = "no_permission"
    case notificationsDisabled = "notifications_disabled"
    case providersDisabled = "providers_disabled"
    case paused
    case approximate
    case batterySaver = "battery_saver"
    case enabled
    case disabled
}

/// Family location sharing. Port of `TrackingService.kt`.
///
/// Phase 5b: the server's answers are applied (policy, clock, sign-in and sharing switched off),
/// but nothing collects locations yet, so the map is told `disabled` (or `signed_out`).
/// Phase 5c adds collection; the bridge already calls these methods.
final class TrackingEngine {
    private let sessionStore: SessionStore
    private let permissions: PermissionGate
    private let preferences: Preferences
    private let clock: TrackingClock
    private let queue: LocationQueue

    /// Called when the registration for push should be sent again (policy or capability changed).
    var onRegistrationChanged: (() -> Void)?

    init(sessionStore: SessionStore, permissions: PermissionGate, preferences: Preferences,
         clock: TrackingClock, queue: LocationQueue) {
        self.sessionStore = sessionStore
        self.permissions = permissions
        self.preferences = preferences
        self.clock = clock
        self.queue = queue
        clock.restore(preferences.clockAnchor(currentBootAtMs: Self.bootAtMs()))
    }

    /// False until Phase 5c.
    let sharingAvailable = false

    var mode: TrackingMode {
        sessionStore.sessionToken == nil ? .signedOut : .disabled
    }

    /// What a silent Wake push can do on this phone, sent with the push registration
    /// (Android `TrackingService.wakeCapability`): `paused`, `permission` or `silent_ready`.
    /// iOS has no `notifications` state. Always `paused` until Phase 5c, because nothing is shared.
    var wakeCapability: String { "paused" }

    /// Whether this phone can join a family live session from a push. False until Phase 6, so
    /// the server sends this phone no live-start pushes.
    let familyLiveAvailable = false

    /// Whether the phone can notice zone crossings and movement while the app is closed
    /// (Android `FamilyBoundaryMonitor.eligible`): Always access with Precise Location.
    var backgroundDetectionAvailable: Bool {
        permissions.authorizationStatus == .authorizedAlways && permissions.hasPreciseLocation
    }

    /// The consent in force for the current sign-in.
    var consent: Preferences.TrackingConsent? {
        preferences.trackingConsent(cookie: sessionStore.sessionToken)
    }

    /// Phase 5c: the disclosure, the permissions, then sharing.
    func start(_ completion: @escaping () -> Void) {
        completion()
    }

    /// Withdraws consent and discards the fixes queued under it (Android `stop`).
    func stop() {
        let previous = consent
        preferences.disableTracking()
        if let previous { queue.deleteScope(previous.scope) }
    }

    /// Re-reads the server policy (`session_status.php`). Phase 5c; answers at once for now.
    func refreshPolicy(_ completion: @escaping () -> Void) {
        completion()
    }

    /// The moment this boot started on the wall clock; a saved clock anchor is only valid within
    /// the same boot.
    static func bootAtMs() -> Int64 {
        TrackingClock.wallMs() - TrackingClock.monotonicMs()
    }
}

extension TrackingEngine: UploadReplyHandler {
    /// Android `signInRequired`: sharing stops and the native session is forgotten. The web view
    /// shows the sign-in page on its next load.
    func signInRequired() {
        stop()
        sessionStore.sessionToken = nil
        preferences.clearSession()
    }

    /// Android `accountSharingDisabled`.
    func accountSharingDisabled(cookie: String) {
        guard sessionStore.sessionToken == cookie else { return }
        preferences.saveTrackingPolicy(cookie: cookie, json: ["location_sharing": false])
        stop()
    }

    /// Android `applyServerPolicy`: moves the clock, saves a changed policy, and stops when the
    /// account no longer shares.
    func applyServerPolicy(cookie: String, json: [String: Any], reply: TrackingTransport.Reply?) {
        guard sessionStore.sessionToken == cookie else { return }
        if let serverMs = json.number("server_time_ms") {
            let moved: Bool
            if let reply, reply.receivedAt > 0 {
                moved = clock.observe(serverMs: serverMs, sentMonotonic: reply.sentAt, receivedMonotonic: reply.receivedAt)
            } else {
                clock.sync(epochMs: serverMs)
                moved = true
            }
            if moved, let anchor = clock.anchor {
                preferences.saveClockAnchor(anchor, bootAtMs: Self.bootAtMs())
            }
        }
        let previous = preferences.trackingPolicy(cookie: cookie)
        if TrackingPolicy.from(json) != previous {
            preferences.saveTrackingPolicy(cookie: cookie, json: json)
        }
        let current = preferences.trackingPolicy(cookie: cookie)
        if !current.accountAllowsSharing {
            accountSharingDisabled(cookie: cookie)
            return
        }
        if previous != current {
            onRegistrationChanged?()
        }
    }

    /// Phase 6 answers a pending Wake.
    func pendingWake(_ json: [String: Any]?, consent: Preferences.TrackingConsent) {}

    /// Phase 6 follows the family live session.
    func uploadReplied(cookie: String, live: LiveReply) {}
}
