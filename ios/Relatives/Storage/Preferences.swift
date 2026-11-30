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
        static let trackingEnabled = "tracking_enabled"
        static let trackingCookieHash = "tracking_cookie_hash"
        static let trackingScope = "tracking_scope"
        static let trackingClock = "tracking_clock"
        static let goodFix = "tracking_good"
        static let goodScope = "tracking_good_scope"
        static let checkInScope = "tracking_checkin_scope"
        static let checkIn = "tracking_checkin"
        static let checkInRefusedAt = "tracking_checkin_refused_at"
        static let zoneSignature = "tracking_zone_signature"
    }

    /// Consent to share location, bound to one sign-in (Android `TrackingConsent`).
    struct TrackingConsent: Equatable {
        /// A new id each time sharing is switched on; every queued fix carries it.
        let scope: String
        /// The session the consent was given under.
        let sessionCookie: String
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

    // MARK: Location sharing

    /// The consent in force for `cookie`, or nil (Android `trackingConsent`). Consent given under
    /// another sign-in does not count.
    func trackingConsent(cookie: String?) -> TrackingConsent? {
        guard let cookie, defaults.bool(forKey: Key.trackingEnabled),
              let scope = defaults.string(forKey: Key.trackingScope),
              defaults.string(forKey: Key.trackingCookieHash) == Fingerprint.of(cookie) else { return nil }
        return TrackingConsent(scope: scope, sessionCookie: cookie)
    }

    /// Records consent for `cookie`, keeping the scope when consent already stands
    /// (Android `enableTracking`). False without a sign-in.
    @discardableResult
    func enableTracking(cookie: String?) -> Bool {
        guard let cookie, !cookie.isEmpty else { return false }
        if trackingConsent(cookie: cookie) == nil {
            defaults.set(true, forKey: Key.trackingEnabled)
            defaults.set(Fingerprint.of(cookie), forKey: Key.trackingCookieHash)
            defaults.set(UUID().uuidString.lowercased(), forKey: Key.trackingScope)
        }
        return true
    }

    /// The scope of the last consent, whichever sign-in gave it; used to discard its queue.
    var storedTrackingScope: String? { defaults.string(forKey: Key.trackingScope) }

    /// Withdraws consent (Android `disableTracking`).
    func disableTracking() {
        defaults.set(false, forKey: Key.trackingEnabled)
        defaults.removeObject(forKey: Key.trackingCookieHash)
        defaults.removeObject(forKey: Key.trackingScope)
    }

    /// Saves the server's policy for this sign-in (Android `saveTrackingPolicy`).
    func saveTrackingPolicy(cookie: String, json: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(json),
              let data = try? JSONSerialization.data(withJSONObject: json),
              let text = String(data: data, encoding: .utf8) else { return }
        defaults.set(text, forKey: Key.trackingPolicy)
        defaults.set(Fingerprint.of(cookie), forKey: Key.policyCookie)
    }

    /// The saved policy for `cookie`, or the defaults (Android `trackingPolicy`).
    func trackingPolicy(cookie: String?) -> TrackingPolicy {
        guard let cookie, defaults.string(forKey: Key.policyCookie) == Fingerprint.of(cookie),
              let text = defaults.string(forKey: Key.trackingPolicy),
              let json = JSONValues.object(from: Data(text.utf8)) else { return TrackingPolicy() }
        return TrackingPolicy.from(json)
    }

    /// The clock anchor with the boot it belongs to (`wall − monotonic` when it was saved).
    func saveClockAnchor(_ anchor: TrackingClock.Anchor, bootAtMs: Int64) {
        defaults.set([anchor.epochMs, anchor.monotonicMs, bootAtMs].map { NSNumber(value: $0) }, forKey: Key.trackingClock)
    }

    /// The saved anchor when it was saved in this boot: the boot moments agree within two minutes
    /// (Android compares boot counts; iOS has none, so the boot moment stands in for it).
    func clockAnchor(currentBootAtMs: Int64) -> TrackingClock.Anchor? {
        guard let values = defaults.array(forKey: Key.trackingClock) as? [NSNumber], values.count == 3,
              abs(values[2].int64Value - currentBootAtMs) < 120_000 else { return nil }
        return TrackingClock.Anchor(epochMs: values[0].int64Value, monotonicMs: values[1].int64Value)
    }

    /// The last good position for a consent scope, kept across restarts (Android `rememberGood`).
    func saveGoodFix(_ fix: TrackingMotion.GoodFix, scope: String) {
        defaults.set([fix.lat, fix.lng, fix.accuracyM, Double(fix.capturedAtMs)], forKey: Key.goodFix)
        defaults.set(scope, forKey: Key.goodScope)
    }

    func goodFix(scope: String) -> TrackingMotion.GoodFix? {
        guard defaults.string(forKey: Key.goodScope) == scope,
              let values = defaults.array(forKey: Key.goodFix) as? [Double], values.count == 4 else { return nil }
        return TrackingMotion.GoodFix(lat: values[0], lng: values[1], accuracyM: values[2], capturedAtMs: Int64(values[3]))
    }

    /// Whether the server takes position-less check-ins, per consent scope (Android `loadCheckInSupport`).
    func checkInSupport(scope: String) -> (accepts: Bool, refusedAtMs: Int64) {
        guard defaults.string(forKey: Key.checkInScope) == scope else { return (false, 0) }
        return (defaults.bool(forKey: Key.checkIn), Int64(defaults.double(forKey: Key.checkInRefusedAt)))
    }

    func saveCheckInSupport(scope: String, accepts: Bool, refusedAtMs: Int64) {
        defaults.set(scope, forKey: Key.checkInScope)
        defaults.set(accepts, forKey: Key.checkIn)
        defaults.set(Double(refusedAtMs), forKey: Key.checkInRefusedAt)
    }

    /// What the system watches for family zones (Android's geofence signature).
    var zoneSignature: String? {
        get { defaults.string(forKey: Key.zoneSignature) }
        set { defaults.set(newValue, forKey: Key.zoneSignature) }
    }

    /// The engine's saved state, cleared when sharing stops (Android clears `STATE_PREFS`).
    func clearTrackingState() {
        for key in [Key.goodFix, Key.goodScope, Key.checkInScope, Key.checkIn, Key.checkInRefusedAt, Key.zoneSignature] {
            defaults.removeObject(forKey: key)
        }
    }

    /// Everything bound to one sign-in. The session cookie itself lives in `SessionStore`.
    func clearSession() {
        for key in [Key.pushRecipient, Key.pushCookieHash, Key.trackingPolicy, Key.policyCookie,
                    Key.fcmRegistration, Key.fcmRegisteredAt] {
            defaults.removeObject(forKey: key)
        }
    }
}
