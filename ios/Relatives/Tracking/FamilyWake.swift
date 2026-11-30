import Foundation

/// A family member's request for a fresh position from this phone (**Wake**). Port of
/// `FamilyWake.kt`.
///
/// The phone learns of a request from a `wake_tracking` silent push, from `pending_wake` in the
/// reply to its own upload, or from `wake_pending.php` when it reconnects. It acknowledges the
/// request (`wake_ack.php`), captures one fresh fix inside the server's window, and uploads it with
/// `wake_request_id`. When it cannot, it reports why (`paused`, `permission`, `open_required`,
/// `no_fix`). iOS never reports `notifications`.
struct FamilyWake: Equatable {
    let id: String
    /// The consent the request was accepted under.
    let scope: String
    let expiresAtMs: Int64

    /// A request or session id (Android accepts either case for Wake ids).
    static func isId(_ value: String) -> Bool {
        value.range(of: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$", options: .regularExpression) != nil
    }

    /// The request in a `wake_tracking` push addressed to this installation (Android `receive`).
    static func request(inPush userInfo: [AnyHashable: Any], installationId: String) -> (id: String, expiresAtMs: Int64)? {
        guard let id = userInfo["request_id"] as? String, isId(id),
              (userInfo["installation_id"] as? String) == installationId,
              let expiry = (userInfo["expires_at_ms"] as? String).flatMap({ Int64($0) }) else { return nil }
        return (id, expiry)
    }

    /// The request in `pending_wake` (Android `pending`).
    static func request(inPending json: [String: Any]?) -> (id: String, expiresAtMs: Int64)? {
        guard let json, let id = json.text("request_id"), isId(id), let expiry = json.number("expires_at_ms") else { return nil }
        return (id, expiry)
    }

    /// The session in a `family_live_start` push addressed to this installation
    /// (`RelativesFirebaseService.handleFamilyLive`).
    static func liveSession(inPush userInfo: [AnyHashable: Any], installationId: String) -> (id: String, expiresAtMs: Int64)? {
        guard let id = userInfo["session_id"] as? String, LeaseInfo.isSessionId(id),
              (userInfo["installation_id"] as? String) == installationId,
              let expiry = (userInfo["expires_at_ms"] as? String).flatMap({ Int64($0) }) else { return nil }
        return (id, expiry)
    }

    /// The capture deadline on the monotonic clock: the server's remaining time, at most a minute
    /// (Android `deadline`).
    static func deadline(remainingMs: Int64, now: Int64) -> Int64 {
        now + clamp(remainingMs, 0, 60_000)
    }
}
