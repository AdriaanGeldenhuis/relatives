import Foundation

/// Calls to `/tracking/api/…` with an explicit session cookie, no cookie jar and no redirects.
/// Port of `TrackingTransport.kt`.
final class TrackingTransport {
    /// One answer. `sentAt` and `receivedAt` are monotonic marks around the request, for the clock.
    struct Reply {
        let code: Int
        let body: [String: Any]?
        var sentAt: Int64 = 0
        var receivedAt: Int64 = 0

        var data: [String: Any]? { body?.object("data") }
        var error: String? { body?.text("error") }
        var success: Bool { (200...299).contains(code) && body?.flag("success") == true }
    }

    private let client: PinnedSessionClient

    init(client: PinnedSessionClient) {
        self.client = client
    }

    /// One request. Throws when the server could not be reached.
    func call(_ path: String, cookie: String, body: [String: Any]? = nil, timeout: TimeInterval = 8) async throws -> Reply {
        let sentAt = TrackingClock.monotonicMs()
        let reply = try await client.send(path: "/tracking/api/" + path, json: body, cookie: cookie, timeout: timeout)
        let receivedAt = TrackingClock.monotonicMs()
        return Reply(code: reply.status, body: reply.json, sentAt: sentAt, receivedAt: receivedAt)
    }

    func policy(cookie: String) async -> Reply? {
        await read("session_status.php", cookie: cookie)
    }

    func monitorRegions(cookie: String) async -> Reply? {
        await read("monitor_regions.php", cookie: cookie)
    }

    func pendingWake(cookie: String, deviceId: String) async -> Reply? {
        guard let id = deviceId.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(["-"])) else { return nil }
        return await read("wake_pending.php?device_id=" + id, cookie: cookie)
    }

    private func read(_ path: String, cookie: String) async -> Reply? {
        try? await call(path, cookie: cookie)
    }
}
