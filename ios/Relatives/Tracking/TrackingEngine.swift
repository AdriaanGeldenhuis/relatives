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
/// Phase 2 stub: sharing is not available yet, so the map is told `disabled` (or `signed_out`).
/// Phase 5 replaces the body with the real engine; the bridge already calls these methods.
final class TrackingEngine {
    private let sessionStore: SessionStore
    private let permissions: PermissionGate

    init(sessionStore: SessionStore, permissions: PermissionGate) {
        self.sessionStore = sessionStore
        self.permissions = permissions
    }

    /// False until Phase 5.
    let sharingAvailable = false

    var mode: TrackingMode {
        sessionStore.sessionToken == nil ? .signedOut : .disabled
    }

    /// What a silent Wake push can do on this phone, sent with the push registration
    /// (Android `TrackingService.wakeCapability`): `paused`, `permission` or `silent_ready`.
    /// iOS has no `notifications` state. Always `paused` until Phase 5, because nothing is shared.
    var wakeCapability: String { "paused" }

    /// Whether this phone can join a family live session from a push. False until Phase 6, so
    /// the server sends this phone no live-start pushes.
    let familyLiveAvailable = false

    /// Whether the phone can notice zone crossings and movement while the app is closed
    /// (Android `FamilyBoundaryMonitor.eligible`): Always access with Precise Location.
    var backgroundDetectionAvailable: Bool {
        permissions.authorizationStatus == .authorizedAlways && permissions.hasPreciseLocation
    }

    /// Phase 5: the disclosure, the permissions, then sharing.
    func start(_ completion: @escaping () -> Void) {
        completion()
    }

    /// Withdraws consent and stops sharing. Nothing runs yet in Phase 2.
    func stop() {}

    /// Re-reads the server policy (`session_status.php`). Phase 5; answers at once for now.
    func refreshPolicy(_ completion: @escaping () -> Void) {
        completion()
    }
}
