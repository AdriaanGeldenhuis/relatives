import XCTest
@testable import Relatives

/// Port of `StillPhoneRulesTest.kt`. Android measures capture times in nanoseconds; the iOS rules
/// take milliseconds.
final class StillPhoneRulesTests: XCTestCase {
    private let second: Int64 = 1_000

    func testACheckInIsDueAtNinetyPercentOfTheIntervalByCaptureTime() {
        XCTAssertTrue(TrackingMotion.intervalGate(lastReportedMs: nil, fixMs: 5 * second, intervalMs: 600_000))
        XCTAssertTrue(TrackingMotion.intervalGate(lastReportedMs: 0, fixMs: 540 * second, intervalMs: 600_000))
        XCTAssertFalse(TrackingMotion.intervalGate(lastReportedMs: 0, fixMs: 539 * second, intervalMs: 600_000))
        XCTAssertFalse(TrackingMotion.intervalGate(lastReportedMs: 10 * second, fixMs: 5 * second, intervalMs: 30_000))
    }

    func testACoarseFixThatOverlapsTheGoodPositionAgrees() {
        XCTAssertTrue(TrackingMotion.coarseAgrees(distanceM: 300, goodAccuracyM: 15, fixAccuracyM: 400))
        XCTAssertTrue(TrackingMotion.coarseAgrees(distanceM: 415, goodAccuracyM: 15, fixAccuracyM: 400))
        XCTAssertFalse(TrackingMotion.coarseAgrees(distanceM: 900, goodAccuracyM: 15, fixAccuracyM: 400))
    }

    func testEarlyTriggersMergeAndRunBoundaryFirstThenDriving() {
        XCTAssertEqual(PendingTrigger.empty.actions(), [])
        let merged = PendingTrigger(movement: true)
            .merge(PendingTrigger(boundary: true))
            .merge(PendingTrigger(driving: true))
        XCTAssertEqual(merged.actions(), [.boundary, .driving])
        XCTAssertEqual(PendingTrigger(movement: true).actions(), [.movement])
        XCTAssertEqual(PendingTrigger(boundary: true).merge(PendingTrigger(movement: true)).actions(), [.boundary, .movement])
    }

    func testUnchangedZonesKeepTheSameRegistrationSignature() {
        let home = FamilyBoundaryMonitor.Region(id: "f1", lat: -26.2, lng: 28.0, radius: 200)
        let school = FamilyBoundaryMonitor.Region(id: "f2", lat: -26.1, lng: 28.1, radius: 150)
        let wider = FamilyBoundaryMonitor.Region(id: "f2", lat: -26.1, lng: 28.1, radius: 160)
        let scope = "11111111-1111-4111-8111-111111111111"
        let signature = FamilyBoundaryMonitor.signature(scope: scope, regions: [home, school], boot: 7)
        XCTAssertEqual(signature, FamilyBoundaryMonitor.signature(scope: scope, regions: [school, home], boot: 7))
        XCTAssertNotEqual(signature, FamilyBoundaryMonitor.signature(scope: scope, regions: [home, wider], boot: 7))
        XCTAssertNotEqual(signature, FamilyBoundaryMonitor.signature(scope: scope, regions: [home, school], boot: 8))
        XCTAssertNotEqual(signature, FamilyBoundaryMonitor.signature(scope: "22222222-2222-4222-8222-222222222222",
                                                                     regions: [home, school], boot: 7))
        XCTAssertNotEqual(signature, FamilyBoundaryMonitor.signature(scope: scope, regions: [home], boot: 7))
    }

    func testTheServerSetsTheDrivingPace() {
        func policy(_ text: String) -> TrackingPolicy {
            TrackingPolicy.from(JSONValues.object(from: Data(text.utf8))!)
        }
        XCTAssertEqual(policy(#"{"driving_interval":5}"#).drivingIntervalMs(lowPower: false), 5_000)
        XCTAssertEqual(policy(#"{"driving_interval":1}"#).drivingIntervalMs(lowPower: false), 3_000)
        XCTAssertEqual(policy(#"{"driving_interval":90}"#).drivingIntervalMs(lowPower: false), 30_000)
        XCTAssertNil(policy("{}").drivingSeconds)
        XCTAssertEqual(policy("{}").drivingIntervalMs(lowPower: false), 8_000)
        XCTAssertEqual(policy(#"{"driving_interval":5}"#).drivingIntervalMs(lowPower: true), 15_000)
        XCTAssertEqual(policy("{}").drivingIntervalMs(lowPower: true), 15_000)
        // A slower family setting stays in force on low battery.
        XCTAssertEqual(policy(#"{"driving_interval":25}"#).drivingIntervalMs(lowPower: true), 25_000)
    }
}
