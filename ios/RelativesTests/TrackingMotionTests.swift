import XCTest
@testable import Relatives

/// Port of `TrackingMotionTest.kt`.
final class TrackingMotionTests: XCTestCase {
    func testStationaryLocationDriftDoesNotCountAsMovement() {
        XCTAssertFalse(TrackingMotion.isMovement(distanceM: 60, previousAccuracyM: 45, accuracyM: 40,
                                                 speedMps: 1.5, speedAccuracyMps: 0.8))
        XCTAssertFalse(TrackingMotion.isMovement(distanceM: 20, previousAccuracyM: 5, accuracyM: 5,
                                                 speedMps: nil, speedAccuracyMps: nil))
    }

    func testAccurateDisplacementCanDetectMotionWithoutSpeed() {
        XCTAssertTrue(TrackingMotion.isMovement(distanceM: 42, previousAccuracyM: 12, accuracyM: 14,
                                                speedMps: nil, speedAccuracyMps: nil))
    }

    func testSpeedMustBeConfidentAndFromAnAccurateFix() {
        XCTAssertTrue(TrackingMotion.isMovement(distanceM: nil, previousAccuracyM: nil, accuracyM: 20,
                                                speedMps: 2.5, speedAccuracyMps: 0.5))
        XCTAssertFalse(TrackingMotion.isMovement(distanceM: nil, previousAccuracyM: nil, accuracyM: 150,
                                                 speedMps: 8, speedAccuracyMps: 0.2))
        XCTAssertFalse(TrackingMotion.isMovement(distanceM: nil, previousAccuracyM: nil, accuracyM: 20,
                                                 speedMps: 3, speedAccuracyMps: nil))
    }

    func testDrivingCadenceRequiresConfidentVehicleSpeed() {
        XCTAssertTrue(TrackingMotion.isDriving(speedMps: 14, speedAccuracyMps: 0.5, accuracyM: 15))
        XCTAssertFalse(TrackingMotion.isDriving(speedMps: 14, speedAccuracyMps: 0.5, accuracyM: 700))
        XCTAssertFalse(TrackingMotion.isDriving(speedMps: 6, speedAccuracyMps: 4, accuracyM: 15))
        XCTAssertFalse(TrackingMotion.isDriving(speedMps: 2, speedAccuracyMps: 0.4, accuracyM: 15))
    }
}
