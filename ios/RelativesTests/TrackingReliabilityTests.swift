import XCTest
@testable import Relatives

/// Port of `TrackingReliabilityTest.kt`.
final class TrackingReliabilityTests: XCTestCase {
    func testAcknowledgesOnlyMatchedTerminalResults() throws {
        let results = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data("""
            [
              {"index":0,"client_event_id":"wake","status":"stored"},
              {"index":1,"client_event_id":"another-fix","status":"stored"},
              {"index":2,"status":"skipped"},
              {"index":3,"client_event_id":"retry","status":"retry"},
              {"index":9,"status":"stored"},
              null
            ]
            """.utf8)) as? [Any])
        XCTAssertEqual(UploadReceipts.acknowledged(ids: ["wake", "other", "old-client-id", "retry"], results: results),
                       ["wake": "stored", "old-client-id": "skipped"])
    }

    func testUsesConfiguredCadenceAndBatteryFloors() {
        let config = TrackingPolicy(movingSeconds: 15, idleSeconds: 300)
        XCTAssertEqual(config.intervalMs(moving: true, motionAvailable: true, lowPower: false, critical: false), 15_000)
        XCTAssertEqual(config.intervalMs(moving: false, motionAvailable: true, lowPower: false, critical: false), 300_000)
        XCTAssertEqual(config.intervalMs(moving: false, motionAvailable: false, lowPower: false, critical: false), 120_000)
        XCTAssertEqual(config.intervalMs(moving: true, motionAvailable: true, lowPower: true, critical: false), 180_000)
        XCTAssertEqual(config.intervalMs(moving: true, motionAvailable: true, lowPower: false, critical: true), 300_000)
        var paused = config
        paused.mode = 0
        XCTAssertFalse(paused.canCollect)
        var accountOff = config
        accountOff.accountAllowsSharing = false
        XCTAssertFalse(accountOff.canCollect)
    }

    func testPolicyValuesFromTheServerAreClamped() {
        let policy = TrackingPolicy.from(JSONValues.object(from: Data(#"""
            {"mode":5,"location_sharing":false,"moving_interval":"2","idle_interval":99999,
             "min_accuracy_m":1,"driving_accuracy":true}
            """#.utf8))!)
        XCTAssertEqual(policy.mode, 2)
        XCTAssertFalse(policy.accountAllowsSharing)
        XCTAssertEqual(policy.movingSeconds, 15)
        XCTAssertEqual(policy.idleSeconds, 3_600)
        XCTAssertEqual(policy.targetAccuracyM, 10)
        XCTAssertTrue(policy.drivingAccuracy)
        // Android reads only whole numbers and strict booleans.
        let loose = TrackingPolicy.from(JSONValues.object(from: Data(#"{"moving_interval":30.5,"location_sharing":1}"#.utf8))!)
        XCTAssertEqual(loose.movingSeconds, 30)
        XCTAssertTrue(loose.accountAllowsSharing)
    }
}
