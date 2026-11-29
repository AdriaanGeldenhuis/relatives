import Foundation

/// What one upload did. Port of `UploadResult`.
enum UploadResult: Equatable { case empty, sent, blocked, retry }

/// Which queued rows one upload carries. Port of `UploadMode`.
enum UploadMode: Equatable {
    /// Urgent rows first, then oldest first.
    case all(limit: Int)
    case byId(String)
    /// The most recently queued row alone.
    case newest

    static let standard = UploadMode.all(limit: 100)
}

/// `live` is present only when the server answered successfully. `acknowledged` maps each
/// settled fix to its final status (`stored`, `duplicate`, `skipped`, `error`).
struct UploadOutcome {
    let result: UploadResult
    var live: LiveReply?
    var acknowledged: [String: String] = [:]
}

/// Outcome of a position-less check-in. Port of `CheckInResult`.
enum CheckInResult: Equatable {
    /// The server recorded contact for this phone.
    case done
    /// Another installation of this member holds the pin; upload the fix instead.
    case notOwner
    /// An older server without check-ins (HTTP 422).
    case unsupported
    case blocked
    case failed
}

/// What the uploader hands to the sharing engine. Port of the `TrackingService` calls in
/// `LocationUploadWorker.kt`.
protocol UploadReplyHandler: AnyObject {
    /// The server no longer knows this sign-in (HTTP 401).
    func signInRequired()
    /// The member switched location sharing off on the website (HTTP 403).
    func accountSharingDisabled(cookie: String)
    /// `server_settings` from a reply, or `["mode": 0]` for `tracking_disabled`.
    func applyServerPolicy(cookie: String, json: [String: Any], reply: TrackingTransport.Reply?)
    /// `pending_wake` from a reply (Phase 6).
    func pendingWake(_ json: [String: Any]?, consent: Preferences.TrackingConsent)
    /// The family session report, after the receipts were stored (Phase 6).
    func uploadReplied(cookie: String, live: LiveReply)
}

/// One sender for every upload: the engine's fast path and the background drain. Port of
/// `LocationUploader` in `LocationUploadWorker.kt`. Uploads never overlap.
final class LocationUploader {
    static let path = "batch.php"

    weak var handler: UploadReplyHandler?

    private let queue: LocationQueue
    private let transport: TrackingTransport
    private let preferences: Preferences
    private let sessionStore: SessionStore
    private let clock: TrackingClock
    private let hasLocationPermission: () -> Bool
    private let gate = AsyncGate()

    init(queue: LocationQueue, transport: TrackingTransport, preferences: Preferences, sessionStore: SessionStore,
         clock: TrackingClock, hasLocationPermission: @escaping () -> Bool) {
        self.queue = queue
        self.transport = transport
        self.preferences = preferences
        self.sessionStore = sessionStore
        self.clock = clock
        self.hasLocationPermission = hasLocationPermission
    }

    /// Sends queued fixes, and the live check-in when `liveSessionId` is set.
    @MainActor
    func upload(_ consent: Preferences.TrackingConsent, mode: UploadMode = .standard, liveSessionId: String? = nil,
                timeout: TimeInterval = 8) async -> UploadOutcome {
        await gate.acquire()
        defer { gate.release() }
        guard mayUpload(consent) else { return UploadOutcome(result: .blocked) }

        queue.deleteExpiredWake(now: clock.now())
        let fixes: [QueuedLocation]
        switch mode {
        case .all(let limit): fixes = queue.unsent(scope: consent.scope, limit: limit)
        case .byId(let id): fixes = queue.unsent(scope: consent.scope, id: id).map { [$0] } ?? []
        case .newest: fixes = queue.newestUnsent(scope: consent.scope).map { [$0] } ?? []
        }
        if fixes.isEmpty && liveSessionId == nil { return UploadOutcome(result: .empty) }
        guard consentStands(consent) else { return UploadOutcome(result: .blocked) }

        let deviceId = sessionStore.installationId
        var body = Self.payload(fixes, deviceId: deviceId, appVersion: AppEnvironment.appVersion)
        if let liveSessionId {
            body["live_pulse"] = ["session_id": liveSessionId, "device_id": deviceId]
        }
        let reply: TrackingTransport.Reply
        do {
            reply = try await transport.call(Self.path, cookie: consent.sessionCookie, body: body, timeout: timeout)
        } catch {
            return UploadOutcome(result: .retry)
        }
        guard consentStands(consent) else { return UploadOutcome(result: .blocked) }
        if let blocked = handleRefusal(reply, cookie: consent.sessionCookie) { return UploadOutcome(result: blocked) }
        guard reply.success else { return UploadOutcome(result: .retry) }

        if let settings = reply.data?.object("server_settings") {
            handler?.applyServerPolicy(cookie: consent.sessionCookie, json: settings, reply: reply)
        }
        handler?.pendingWake(reply.data?.object("pending_wake"), consent: consent)
        let acknowledged = UploadReceipts.acknowledged(ids: fixes.map(\.clientEventId), results: reply.data?["results"] as? [Any])
        for id in acknowledged.keys {
            queue.markSent(id)
        }
        queue.deleteSent()
        // Receipts are stored before the engine acts on the session report.
        let live = Self.liveReply(reply, pulsedId: liveSessionId)
        handler?.uploadReplied(cookie: consent.sessionCookie, live: live)
        return UploadOutcome(result: acknowledged.count == fixes.count ? .sent : .retry, live: live, acknowledged: acknowledged)
    }

    /// A still phone with no useful new position reports that it is reachable. The server stamps
    /// contact only for the installation that owns the member's pin.
    @MainActor
    func checkIn(_ consent: Preferences.TrackingConsent, timeout: TimeInterval = 8) async -> CheckInResult {
        await gate.acquire()
        defer { gate.release() }
        guard mayUpload(consent) else { return .blocked }
        let body: [String: Any] = ["locations": [Any](), "check_in": ["device_id": sessionStore.installationId]]
        let reply: TrackingTransport.Reply
        do {
            reply = try await transport.call(Self.path, cookie: consent.sessionCookie, body: body, timeout: timeout)
        } catch {
            return .failed
        }
        guard consentStands(consent) else { return .blocked }
        if reply.code == 422 { return .unsupported }
        if handleRefusal(reply, cookie: consent.sessionCookie) != nil { return .blocked }
        guard reply.success else { return .failed }
        if let settings = reply.data?.object("server_settings") {
            handler?.applyServerPolicy(cookie: consent.sessionCookie, json: settings, reply: reply)
        }
        handler?.uploadReplied(cookie: consent.sessionCookie, live: Self.liveReply(reply, pulsedId: nil))
        switch reply.data?.flag("checked_in") {
        case true?: return .done
        case false?: return .notOwner
        case nil: return .unsupported
        }
    }

    // MARK: Rules

    /// Consent still stands for this sign-in, the family policy allows collection, and location
    /// access is granted (Android also needs its tracking notification; iOS has none).
    private func mayUpload(_ consent: Preferences.TrackingConsent) -> Bool {
        consentStands(consent) && preferences.trackingPolicy(cookie: consent.sessionCookie).canCollect && hasLocationPermission()
    }

    private func consentStands(_ consent: Preferences.TrackingConsent) -> Bool {
        preferences.trackingConsent(cookie: sessionStore.sessionToken)?.scope == consent.scope
    }

    /// Sign-in gone, sharing switched off on the website, or the family paused tracking.
    private func handleRefusal(_ reply: TrackingTransport.Reply, cookie: String) -> UploadResult? {
        if reply.code == 401 {
            handler?.signInRequired()
            return .blocked
        }
        if reply.code == 403 && reply.error == "location_sharing_disabled" {
            handler?.accountSharingDisabled(cookie: cookie)
            return .blocked
        }
        if reply.success && reply.body?.text("message") == "tracking_disabled" {
            handler?.applyServerPolicy(cookie: cookie, json: ["mode": 0], reply: nil)
            return .blocked
        }
        return nil
    }

    /// A `family_live` that is present but unreadable counts as not reported, never as "no session".
    static func liveReply(_ reply: TrackingTransport.Reply, pulsedId: String?) -> LiveReply {
        let element = reply.data?["family_live"]
        let family = (element as? [String: Any]).flatMap { LeaseInfo.from($0) }
        let reported = element != nil && (element is NSNull || family != nil)
        let pulse = (reply.data?["live_session"] as? [String: Any]).flatMap { LeaseInfo.from($0) }
        return LiveReply(sentAt: reply.sentAt, hasFamilyKey: reported, family: family, pulsedId: pulsedId, pulseLease: pulse)
    }

    private static let utc: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter
    }()

    /// The request body (Android `payload`). Unknown values are left out, as Gson leaves out nulls.
    static func payload(_ fixes: [QueuedLocation], deviceId: String, appVersion: String) -> [String: Any] {
        let locations: [[String: Any]] = fixes.map { fix in
            var row: [String: Any] = [
                "client_event_id": fix.clientEventId,
                "lat": fix.lat,
                "lng": fix.lng,
                "recorded_at": utc.string(from: Date(timeIntervalSince1970: Double(fix.timestamp) / 1000)),
                "recorded_at_ms": fix.timestamp,
                "device_id": deviceId,
                "platform": "ios",
                "app_version": appVersion,
            ]
            let optional: [(String, Double?)] = [("accuracy_m", fix.accuracy), ("altitude_m", fix.altitude),
                                                 ("bearing_deg", fix.bearing), ("speed_mps", fix.speed)]
            for (key, value) in optional {
                if let value, value.isFinite { row[key] = value }
            }
            if let wake = fix.wakeRequestId { row["wake_request_id"] = wake }
            if let scope = fix.consentScope { row["consent_scope"] = scope }
            return row
        }
        return ["locations": locations]
    }
}

/// Lets one async task in at a time, in arrival order (Android: a coroutine `Mutex`).
/// Used from the main actor only.
final class AsyncGate {
    private var busy = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    @MainActor
    func acquire() async {
        guard busy else {
            busy = true
            return
        }
        // `release` hands the gate straight to the next waiter.
        await withCheckedContinuation { waiting.append($0) }
    }

    @MainActor
    func release() {
        if waiting.isEmpty {
            busy = false
        } else {
            waiting.removeFirst().resume()
        }
    }
}
