import XCTest
@testable import Relatives

/// The upload queue (`QueuedLocationDao.kt` rules), the request body and reply parsing of
/// `LocationUploader`, and tracking consent in `Preferences`.
final class LocationQueueTests: XCTestCase {
    private let scope = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private let otherScope = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

    private func fix(_ id: String, at timestamp: Int64, priority: Int = 0, scope: String? = nil) -> QueuedLocation {
        QueuedLocation(clientEventId: id, lat: -26.2, lng: 28.0, accuracy: 12, timestamp: timestamp,
                       priority: priority, consentScope: scope ?? self.scope)
    }

    // MARK: Queue

    func testUnsentRowsComeUrgentFirstThenOldest() {
        let queue = LocationQueue(path: ":memory:")
        queue.insert(fix("late", at: 3_000))
        queue.insert(fix("early", at: 1_000))
        queue.insert(fix("urgent", at: 5_000, priority: 1))
        queue.insert(fix("foreign", at: 500, scope: otherScope))
        XCTAssertEqual(queue.unsent(scope: scope).map(\.clientEventId), ["urgent", "early", "late"])
        XCTAssertEqual(queue.unsent(scope: scope, limit: 2).count, 2)
        XCTAssertEqual(queue.newestUnsent(scope: scope)?.clientEventId, "urgent")
        XCTAssertEqual(queue.unsent(scope: scope, id: "early")?.timestamp, 1_000)
        XCTAssertNil(queue.unsent(scope: scope, id: "foreign"))
        XCTAssertEqual(queue.unsentCount(scope: scope), 3)
    }

    func testValuesSurviveTheRoundTrip() {
        let queue = LocationQueue(path: ":memory:")
        var row = fix("full", at: 1_700_000_000_123)
        row.altitude = 1_500.5
        row.bearing = 90
        row.speed = 4.2
        row.speedKmh = 15.12
        row.isMoving = true
        row.batteryLevel = 64
        row.wakeRequestId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
        row.wakeDeadlineMs = 1_700_000_060_000
        queue.insert(row)
        XCTAssertEqual(queue.unsent(scope: scope).first, row)
        let bare = QueuedLocation(clientEventId: "bare", lat: 1, lng: 2, timestamp: 3, consentScope: scope)
        queue.insert(bare)
        XCTAssertEqual(queue.unsent(scope: scope, id: "bare"), bare)
    }

    func testSentRowsAreRemovedAndASecondInsertReplaces() {
        let queue = LocationQueue(path: ":memory:")
        queue.insert(fix("one", at: 1))
        queue.markSent("one")
        XCTAssertEqual(queue.unsentCount(scope: scope), 0)
        queue.deleteSent()
        // The same row queued again is unsent again (the duplicate check in step 5b).
        queue.insert(fix("one", at: 1))
        XCTAssertEqual(queue.unsentCount(scope: scope), 1)
        queue.insert(fix("one", at: 2))
        XCTAssertEqual(queue.unsent(scope: scope).map(\.timestamp), [2])
    }

    func testExpiryOnlyByAgeAndWakeDeadline() {
        let queue = LocationQueue(path: ":memory:")
        var wake = fix("wake", at: 10_000)
        wake.wakeDeadlineMs = 20_000
        queue.insert(wake)
        queue.insert(fix("old", at: 1_000))
        queue.insert(fix("new", at: 30_000))
        queue.deleteExpiredWake(now: 19_999)
        XCTAssertEqual(queue.unsentCount(scope: scope), 3)
        queue.deleteExpiredWake(now: 20_000)
        queue.deleteOlderThan(5_000)
        XCTAssertEqual(queue.unsent(scope: scope).map(\.clientEventId), ["new"])
        queue.incrementRetry("new")
        XCTAssertEqual(queue.unsent(scope: scope).first?.retryCount, 1)
    }

    func testTrimDropsSentThenLeastUrgentOldest() {
        let queue = LocationQueue(path: ":memory:")
        queue.insert(fix("sent", at: 9_000))
        queue.markSent("sent")
        queue.insert(fix("oldest", at: 1_000))
        queue.insert(fix("urgent-old", at: 500, priority: 1))
        queue.insert(fix("newest", at: 8_000))
        queue.trim(to: 2)
        XCTAssertEqual(Set(queue.unsent(scope: scope).map(\.clientEventId)), ["urgent-old", "newest"])
    }

    func testEnqueueNeedsTheConsentToStand() {
        let queue = LocationQueue(path: ":memory:")
        XCTAssertTrue(queue.enqueue(fix("kept", at: 1, scope: "ignored"), scope: scope) { self.scope })
        XCTAssertEqual(queue.unsent(scope: scope).first?.consentScope, scope)
        XCTAssertFalse(queue.enqueue(fix("refused", at: 2), scope: scope) { nil })
        // Consent withdrawn while writing: the scope's rows go.
        var calls = 0
        XCTAssertFalse(queue.enqueue(fix("raced", at: 3), scope: scope) {
            calls += 1
            return calls == 1 ? self.scope : nil
        })
        XCTAssertEqual(queue.unsentCount(scope: scope), 0)
        queue.deleteScope(scope)
    }

    // MARK: Upload body and reply

    func testThePayloadMatchesAndroid() throws {
        var row = fix("event-1", at: 1_764_400_000_123)
        row.speed = 3.5
        row.bearing = .nan
        row.wakeRequestId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
        let body = LocationUploader.payload([row], deviceId: "device-1", appVersion: "1.0.0")
        let location = try XCTUnwrap((body["locations"] as? [[String: Any]])?.first)
        XCTAssertEqual(location["client_event_id"] as? String, "event-1")
        XCTAssertEqual(location["recorded_at"] as? String, "2025-11-29 07:06:40")
        XCTAssertEqual(location["recorded_at_ms"] as? Int64, 1_764_400_000_123)
        XCTAssertEqual(location["platform"] as? String, "ios")
        XCTAssertEqual(location["device_id"] as? String, "device-1")
        XCTAssertEqual(location["app_version"] as? String, "1.0.0")
        XCTAssertEqual(location["accuracy_m"] as? Double, 12)
        XCTAssertEqual(location["speed_mps"] as? Double, 3.5)
        XCTAssertEqual(location["wake_request_id"] as? String, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")
        XCTAssertEqual(location["consent_scope"] as? String, scope)
        XCTAssertNil(location["bearing_deg"], "a value that is not a number is left out")
        XCTAssertNil(location["altitude_m"])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(body))
    }

    private func reply(_ data: String) -> TrackingTransport.Reply {
        TrackingTransport.Reply(code: 200, body: JSONValues.object(from: Data(#"{"success":true,"data":\#(data)}"#.utf8)),
                                sentAt: 42, receivedAt: 50)
    }

    func testTheFamilySessionReport() {
        let id = "11111111-1111-4111-8111-111111111111"
        let running = LocationUploader.liveReply(reply(#"{"family_live":{"id":"\#(id)","remaining_ms":60000}}"#), pulsedId: nil)
        XCTAssertTrue(running.hasFamilyKey)
        XCTAssertEqual(running.family?.id, id)
        XCTAssertEqual(running.sentAt, 42)

        let none = LocationUploader.liveReply(reply(#"{"family_live":null}"#), pulsedId: nil)
        XCTAssertTrue(none.hasFamilyKey)
        XCTAssertNil(none.family)

        // Present but unreadable counts as not reported, never as "no session".
        let unreadable = LocationUploader.liveReply(reply(#"{"family_live":{"id":"x"}}"#), pulsedId: nil)
        XCTAssertFalse(unreadable.hasFamilyKey)
        XCTAssertFalse(LocationUploader.liveReply(reply("{}"), pulsedId: nil).hasFamilyKey)

        let pulse = LocationUploader.liveReply(reply(#"{"live_session":{"id":"\#(id)","remaining_ms":45000}}"#), pulsedId: id)
        XCTAssertEqual(pulse.pulseLease?.id, id)
        XCTAssertEqual(pulse.pulsedId, id)
    }

    func testReplySuccessNeedsTheFlag() {
        XCTAssertTrue(reply("{}").success)
        XCTAssertFalse(TrackingTransport.Reply(code: 200, body: ["success": false]).success)
        XCTAssertFalse(TrackingTransport.Reply(code: 500, body: ["success": true]).success)
        XCTAssertEqual(TrackingTransport.Reply(code: 403, body: ["error": "location_sharing_disabled"]).error,
                       "location_sharing_disabled")
    }

    // MARK: Consent

    func testConsentIsBoundToTheSignIn() throws {
        let name = "LocationQueueTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defaults.removePersistentDomain(forName: name)
        let preferences = Preferences(defaults: defaults)
        XCTAssertFalse(preferences.enableTracking(cookie: nil))
        XCTAssertNil(preferences.trackingConsent(cookie: "cookie-one"))
        XCTAssertTrue(preferences.enableTracking(cookie: "cookie-one"))
        let consent = try XCTUnwrap(preferences.trackingConsent(cookie: "cookie-one"))
        XCTAssertNil(preferences.trackingConsent(cookie: "cookie-two"))
        // Switching on again keeps the scope.
        preferences.enableTracking(cookie: "cookie-one")
        XCTAssertEqual(preferences.trackingConsent(cookie: "cookie-one")?.scope, consent.scope)
        preferences.disableTracking()
        XCTAssertNil(preferences.trackingConsent(cookie: "cookie-one"))
        preferences.enableTracking(cookie: "cookie-one")
        XCTAssertNotEqual(preferences.trackingConsent(cookie: "cookie-one")?.scope, consent.scope)
    }

    func testPolicyAndClockAreSavedPerSignInAndBoot() throws {
        let name = "LocationQueueTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defaults.removePersistentDomain(forName: name)
        let preferences = Preferences(defaults: defaults)
        XCTAssertEqual(preferences.trackingPolicy(cookie: "c"), TrackingPolicy())
        preferences.saveTrackingPolicy(cookie: "c", json: ["idle_interval": 900, "location_sharing": false])
        XCTAssertEqual(preferences.trackingPolicy(cookie: "c").idleSeconds, 900)
        XCTAssertFalse(preferences.trackingPolicy(cookie: "c").accountAllowsSharing)
        XCTAssertEqual(preferences.trackingPolicy(cookie: "other"), TrackingPolicy())
        preferences.clearSession()
        XCTAssertEqual(preferences.trackingPolicy(cookie: "c"), TrackingPolicy())

        let anchor = TrackingClock.Anchor(epochMs: 1_764_400_000_000, monotonicMs: 123_456)
        preferences.saveClockAnchor(anchor, bootAtMs: 1_764_000_000_000)
        XCTAssertEqual(preferences.clockAnchor(currentBootAtMs: 1_764_000_060_000), anchor)
        XCTAssertNil(preferences.clockAnchor(currentBootAtMs: 1_764_000_200_000), "a restart in between")
    }
}
