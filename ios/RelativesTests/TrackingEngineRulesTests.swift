import CoreLocation
import CoreMotion
import XCTest
@testable import Relatives

/// The plain rules of the sharing engine: the stream settings per state (architecture 8.2), the
/// map's sharing state (Android `getTrackingMode`), battery buckets, fresh fixes and queue rows.
final class TrackingEngineRulesTests: XCTestCase {
    // MARK: Stream settings

    func testIdleIsCoarseAndWaitsForAHundredMetres() {
        let settings = LocationProvider.settings(for: LocationProvider.State())
        XCTAssertEqual(settings.accuracy, kCLLocationAccuracyHundredMeters)
        XCTAssertEqual(settings.distanceFilter, 100)
        XCTAssertEqual(settings.activity, .other)
    }

    func testWalkingSamplesEveryTwentyMetres() {
        let settings = LocationProvider.settings(for: LocationProvider.State(moving: true))
        XCTAssertEqual(settings.accuracy, kCLLocationAccuracyHundredMeters)
        XCTAssertEqual(settings.distanceFilter, 20)
        XCTAssertEqual(settings.activity, .fitness)
    }

    func testDrivingIsPreciseOnlyWithTheFamilySettingAndANormalBattery() {
        let driving = LocationProvider.State(moving: true, driving: true, drivingAccuracy: true)
        XCTAssertEqual(LocationProvider.settings(for: driving).accuracy, kCLLocationAccuracyBest)
        XCTAssertEqual(LocationProvider.settings(for: driving).distanceFilter, kCLDistanceFilterNone)
        XCTAssertEqual(LocationProvider.settings(for: driving).activity, .automotiveNavigation)

        var plain = driving
        plain.drivingAccuracy = false
        XCTAssertEqual(LocationProvider.settings(for: plain).accuracy, kCLLocationAccuracyHundredMeters)
        XCTAssertEqual(LocationProvider.settings(for: plain).activity, .automotiveNavigation)

        var low = driving
        low.battery = .low
        XCTAssertEqual(LocationProvider.settings(for: low).accuracy, kCLLocationAccuracyHundredMeters)

        var approximate = driving
        approximate.precise = false
        XCTAssertEqual(LocationProvider.settings(for: approximate).accuracy, kCLLocationAccuracyHundredMeters)
    }

    func testTheBoundaryWindowAndLiveArePrecise() {
        XCTAssertEqual(LocationProvider.settings(for: LocationProvider.State(boundaryWindow: true)).accuracy, kCLLocationAccuracyBest)
        XCTAssertEqual(LocationProvider.settings(for: LocationProvider.State(live: true)).accuracy, kCLLocationAccuracyBest)
        // A low battery still allows the boundary window, as on Android.
        XCTAssertEqual(LocationProvider.settings(for: LocationProvider.State(boundaryWindow: true, battery: .low)).accuracy,
                       kCLLocationAccuracyBest)
    }

    func testACriticalBatteryStaysCoarse() {
        let critical = LocationProvider.State(moving: true, driving: true, drivingAccuracy: true, boundaryWindow: true,
                                              live: true, battery: .critical)
        let settings = LocationProvider.settings(for: critical)
        XCTAssertEqual(settings.accuracy, kCLLocationAccuracyKilometer)
        XCTAssertEqual(settings.distanceFilter, 200)
    }

    // MARK: The map's sharing state

    private func mode(signedIn: Bool = true, policy: TrackingPolicy = TrackingPolicy(), locationAllowed: Bool = true,
                      consented: Bool = true, servicesEnabled: Bool = true, running: Bool = true, precise: Bool = true,
                      batterySaving: Bool = false) -> TrackingMode {
        TrackingEngine.mode(signedIn: signedIn, policy: policy, locationAllowed: locationAllowed, consented: consented,
                            servicesEnabled: servicesEnabled, running: running, precise: precise, batterySaving: batterySaving)
    }

    func testTheSharingStateFollowsAndroidsOrder() {
        XCTAssertEqual(mode(), .enabled)
        XCTAssertEqual(mode(signedIn: false, locationAllowed: false), .signedOut)
        var accountOff = TrackingPolicy()
        accountOff.accountAllowsSharing = false
        accountOff.mode = 0
        XCTAssertEqual(mode(policy: accountOff), .accountOff)
        var familyOff = TrackingPolicy()
        familyOff.mode = 0
        XCTAssertEqual(mode(policy: familyOff, locationAllowed: false), .familyOff)
        XCTAssertEqual(mode(locationAllowed: false, consented: false), .noPermission)
        XCTAssertEqual(mode(consented: false, servicesEnabled: false), .disabled)
        XCTAssertEqual(mode(servicesEnabled: false, running: false), .providersDisabled)
        XCTAssertEqual(mode(running: false, precise: false), .paused)
        XCTAssertEqual(mode(precise: false, batterySaving: true), .approximate)
        XCTAssertEqual(mode(batterySaving: true), .batterySaver)
    }

    // MARK: Battery

    func testBatteryBuckets() {
        XCTAssertEqual(BatteryMonitor.bucket(forLevel: nil), .normal)
        XCTAssertEqual(BatteryMonitor.bucket(forLevel: 20), .normal)
        XCTAssertEqual(BatteryMonitor.bucket(forLevel: 19), .low)
        XCTAssertEqual(BatteryMonitor.bucket(forLevel: 10), .low)
        XCTAssertEqual(BatteryMonitor.bucket(forLevel: 9), .critical)
    }

    // MARK: Fixes

    private func location(age: TimeInterval, accuracy: Double = 12, lat: Double = -26.2,
                          speed: Double = -1, course: Double = -1) -> CLLocation {
        CLLocation(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: 28.0), altitude: 1_500,
                   horizontalAccuracy: accuracy, verticalAccuracy: 5, course: course, speed: speed,
                   timestamp: Date(timeIntervalSinceNow: -age))
    }

    func testOnlyFreshUsableFixesCount() {
        XCTAssertTrue(LocationProvider.isFresh(location(age: 5)))
        XCTAssertTrue(LocationProvider.isFresh(location(age: 119)))
        XCTAssertFalse(LocationProvider.isFresh(location(age: 121)), "older than two minutes")
        XCTAssertFalse(LocationProvider.isFresh(location(age: 5, accuracy: -1)), "no accuracy: not a position")
        XCTAssertFalse(LocationProvider.isFresh(location(age: 5, accuracy: 2_500)), "coarser than the server takes")
        XCTAssertFalse(LocationProvider.isFresh(location(age: 5, lat: 91)))
        XCTAssertFalse(LocationProvider.isFresh(location(age: -30)), "stamped in the future")
    }

    func testAFixBecomesAQueueRow() {
        let clock = TrackingClock(monotonic: { 100_000 }, wall: { 1_764_400_000_000 })
        let row = TrackingEngine.row(from: location(age: 0, speed: 10, course: 270), clock: clock, moving: true, battery: 55)
        XCTAssertEqual(row.lat, -26.2)
        XCTAssertEqual(row.accuracy, 12)
        XCTAssertEqual(row.altitude, 1_500)
        XCTAssertEqual(row.bearing, 270)
        XCTAssertEqual(row.speed, 10)
        XCTAssertEqual(row.speedKmh ?? 0, 36, accuracy: 1e-9)
        XCTAssertTrue(row.isMoving)
        XCTAssertEqual(row.batteryLevel, 55)
        XCTAssertEqual(row.priority, 0)

        let unknown = TrackingEngine.row(from: location(age: 0), clock: clock, moving: false, battery: nil)
        XCTAssertNil(unknown.speed, "a negative speed means unknown")
        XCTAssertNil(unknown.bearing)
        XCTAssertNil(unknown.speedKmh)
    }
}

/// Core Motion activities as Android's activity transitions.
final class MotionSignalTests: XCTestCase {
    private func signal(automotive: Bool = false, walking: Bool = false, running: Bool = false, cycling: Bool = false,
                        stationary: Bool = false, confidence: CMMotionActivityConfidence = .high) -> MotionActivityMonitor.Signal? {
        MotionActivityMonitor.signal(automotive: automotive, walking: walking, running: running, cycling: cycling,
                                     stationary: stationary, confidence: confidence)
    }

    func testActivitiesMapToAndroidTransitions() {
        XCTAssertEqual(signal(automotive: true), .driving)
        XCTAssertEqual(signal(walking: true), .onFoot)
        XCTAssertEqual(signal(running: true), .onFoot)
        XCTAssertEqual(signal(cycling: true), .onFoot)
        XCTAssertEqual(signal(stationary: true), .still)
        XCTAssertNil(signal())
    }

    func testDrivingWinsAndLowConfidenceIsIgnored() {
        // Core Motion can report stationary and automotive together at traffic lights.
        XCTAssertEqual(signal(automotive: true, stationary: true), .driving)
        XCTAssertNil(signal(automotive: true, confidence: .low))
        XCTAssertEqual(signal(walking: true, confidence: .medium), .onFoot)
    }
}
