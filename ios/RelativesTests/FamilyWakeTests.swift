import XCTest
@testable import Relatives

/// Reading Wake requests and live-start pushes (`FamilyWake.kt`, `RelativesFirebaseService.kt`).
final class FamilyWakeTests: XCTestCase {
    private let device = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private let request = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    private let session = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

    func testAWakePushForThisPhoneIsRead() throws {
        let push: [AnyHashable: Any] = ["type": "wake_tracking", "request_id": request, "installation_id": device,
                                        "expires_at_ms": "1764400060000", "recipient_user_id": "4"]
        let found = try XCTUnwrap(FamilyWake.request(inPush: push, installationId: device))
        XCTAssertEqual(found.id, request)
        XCTAssertEqual(found.expiresAtMs, 1_764_400_060_000)
    }

    func testAWakePushForAnotherPhoneOrMalformedIsIgnored() {
        let base: [AnyHashable: Any] = ["request_id": request, "installation_id": device, "expires_at_ms": "1"]
        XCTAssertNil(FamilyWake.request(inPush: base, installationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd"))
        var badId = base
        badId["request_id"] = "not-an-id"
        XCTAssertNil(FamilyWake.request(inPush: badId, installationId: device))
        var badExpiry = base
        badExpiry["expires_at_ms"] = "soon"
        XCTAssertNil(FamilyWake.request(inPush: badExpiry, installationId: device))
        // Android accepts either case for a Wake id.
        var upper = base
        upper["request_id"] = request.uppercased()
        XCTAssertNotNil(FamilyWake.request(inPush: upper, installationId: device))
    }

    func testAPendingWakeFromAnUploadReply() throws {
        let json = try XCTUnwrap(JSONValues.object(from: Data(#"{"request_id":"\#(request)","expires_at_ms":1764400060000}"#.utf8)))
        XCTAssertEqual(FamilyWake.request(inPending: json)?.id, request)
        XCTAssertNil(FamilyWake.request(inPending: nil))
        XCTAssertNil(FamilyWake.request(inPending: ["request_id": request]))
    }

    func testALiveStartPushNeedsALowercaseSessionId() throws {
        let push: [AnyHashable: Any] = ["type": "family_live_start", "session_id": session, "installation_id": device,
                                        "expires_at_ms": "1764400075000"]
        XCTAssertEqual(try XCTUnwrap(FamilyWake.liveSession(inPush: push, installationId: device)).id, session)
        var upper = push
        upper["session_id"] = session.uppercased()
        XCTAssertNil(FamilyWake.liveSession(inPush: upper, installationId: device))
        XCTAssertNil(FamilyWake.liveSession(inPush: push, installationId: request))
    }

    func testTheCaptureWindowIsAtMostAMinute() {
        XCTAssertEqual(FamilyWake.deadline(remainingMs: 25_000, now: 1_000), 26_000)
        XCTAssertEqual(FamilyWake.deadline(remainingMs: 600_000, now: 1_000), 61_000)
        XCTAssertEqual(FamilyWake.deadline(remainingMs: -5, now: 1_000), 1_000)
    }
}
