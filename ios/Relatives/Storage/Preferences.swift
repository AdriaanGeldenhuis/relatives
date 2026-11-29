import Foundation

/// Settings that are not secret. Key names match the Android `PreferencesManager`, so the two
/// code bases are easy to compare. Later phases add their values here.
final class Preferences {
    private enum Key {
        static let hasLaunched = "has_launched"
        static let pushRecipient = "push_recipient"
        static let pushCookieHash = "push_cookie_hash"
        static let trackingPolicy = "tracking_policy"
        static let policyCookie = "tracking_policy_cookie"
        static let fcmRegistration = "fcm_registration"
        static let fcmRegisteredAt = "fcm_registered_at"
    }

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// False only on the first launch after installing. The Keychain survives deleting the
    /// app; user defaults do not.
    var hasLaunchedBefore: Bool {
        get { defaults.bool(forKey: Key.hasLaunched) }
        set { defaults.set(newValue, forKey: Key.hasLaunched) }
    }

    /// Everything bound to one sign-in. The session cookie itself lives in `SessionStore`.
    func clearSession() {
        for key in [Key.pushRecipient, Key.pushCookieHash, Key.trackingPolicy, Key.policyCookie,
                    Key.fcmRegistration, Key.fcmRegisteredAt] {
            defaults.removeObject(forKey: key)
        }
    }
}
