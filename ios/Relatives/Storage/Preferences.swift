import Foundation

/// Settings that are not secret. Key names match the Android `PreferencesManager`, so the two
/// code bases are easy to compare. Later phases add their values here.
final class Preferences {
    private enum Key {
        static let hasLaunched = "has_launched"
        static let fcmToken = "fcm_token"
        static let pushRecipient = "push_recipient"
        static let pushCookieHash = "push_cookie_hash"
        static let trackingPolicy = "tracking_policy"
        static let policyCookie = "tracking_policy_cookie"
        static let fcmRegistration = "fcm_registration"
        static let fcmRegisteredAt = "fcm_registered_at"
        static let notificationPrompted = "notification_prompted"
    }

    /// An identical registration younger than this is not sent again (Android: 24 hours).
    static let registrationLifetime: TimeInterval = 86_400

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

    // MARK: Push

    /// The Firebase registration token of this installation. Not bound to a sign-in.
    var fcmToken: String? {
        get { defaults.string(forKey: Key.fcmToken) }
        set { defaults.set(newValue, forKey: Key.fcmToken) }
    }

    /// True once the app has asked for notification permission after a sign-in.
    var notificationPrompted: Bool {
        get { defaults.bool(forKey: Key.notificationPrompted) }
        set { defaults.set(newValue, forKey: Key.notificationPrompted) }
    }

    /// Whether this exact registration was sent for this sign-in in the last 24 hours
    /// (Android `registrationMatches`).
    func registrationMatches(cookie: String, token: String, capability: String, familyLive: Bool,
                             now: Date = Date()) -> Bool {
        guard defaults.string(forKey: Key.fcmRegistration) == Self.registrationFingerprint(
            cookie: cookie, token: token, capability: capability, familyLive: familyLive) else { return false }
        let age = now.timeIntervalSince1970 - defaults.double(forKey: Key.fcmRegisteredAt)
        return age >= 0 && age <= Self.registrationLifetime
    }

    /// Records a registration the server accepted (Android `recordRegistration`).
    func recordRegistration(cookie: String, token: String, capability: String, familyLive: Bool,
                            now: Date = Date()) {
        defaults.set(Self.registrationFingerprint(cookie: cookie, token: token, capability: capability,
                                                  familyLive: familyLive),
                     forKey: Key.fcmRegistration)
        defaults.set(now.timeIntervalSince1970, forKey: Key.fcmRegisteredAt)
    }

    /// Makes the next attempt send the registration again (Android `forgetPushRegistration`).
    func forgetPushRegistration() {
        defaults.removeObject(forKey: Key.fcmRegistration)
        defaults.removeObject(forKey: Key.fcmRegisteredAt)
    }

    /// Remembers which account the server sends this installation's pushes for
    /// (Android `bindPushRecipient`).
    func bindPushRecipient(cookie: String, recipient: String) {
        guard !recipient.isEmpty, recipient.allSatisfy({ "0123456789".contains($0) }) else { return }
        defaults.set(Fingerprint.of(cookie), forKey: Key.pushCookieHash)
        defaults.set(recipient, forKey: Key.pushRecipient)
    }

    /// Whether a push addressed to `recipient` belongs to the current sign-in
    /// (Android `isPushRecipient`).
    func isPushRecipient(_ recipient: String?, cookie: String?) -> Bool {
        guard let recipient, let cookie else { return false }
        return defaults.string(forKey: Key.pushRecipient) == recipient
            && defaults.string(forKey: Key.pushCookieHash) == Fingerprint.of(cookie)
    }

    /// Same input as Android: `fingerprint("$cookie:$token:$capability:family-live")`. The last
    /// part says whether this phone can join family live sessions.
    static func registrationFingerprint(cookie: String, token: String, capability: String, familyLive: Bool) -> String {
        Fingerprint.of("\(cookie):\(token):\(capability):\(familyLive ? "family-live" : "no-family-live")")
    }

    /// Everything bound to one sign-in. The session cookie itself lives in `SessionStore`.
    func clearSession() {
        for key in [Key.pushRecipient, Key.pushCookieHash, Key.trackingPolicy, Key.policyCookie,
                    Key.fcmRegistration, Key.fcmRegisteredAt] {
            defaults.removeObject(forKey: key)
        }
    }
}
