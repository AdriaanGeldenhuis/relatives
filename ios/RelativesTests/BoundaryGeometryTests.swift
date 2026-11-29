import XCTest
@testable import Relatives

/// Zone parsing, distance to a zone's edge and the choice of zones the system watches
/// (the geometry in `FamilyBoundaryMonitor.kt`, and the iOS 19-zone budget).
final class BoundaryGeometryTests: XCTestCase {
    private typealias Monitor = FamilyBoundaryMonitor

    private func row(_ text: String) -> [String: Any] {
        JSONValues.object(from: Data(text.utf8))!
    }

    private let square = #"{"id":"p7","vertices":[[-26.0,28.0],[-26.0,28.01],[-26.01,28.01],[-26.01,28.0]]}"#

    // MARK: Parsing

    func testACircleIsParsed() throws {
        let region = try XCTUnwrap(Monitor.parseRegion(row(#"{"id":"f12","lat":-26.2,"lng":28.0,"radius_m":200}"#)))
        XCTAssertEqual(region, Monitor.Region(id: "f12", lat: -26.2, lng: 28.0, radius: 200))
        // Numbers sent as text are read too, as on Android.
        XCTAssertNotNil(Monitor.parseRegion(row(#"{"id":"f12","lat":"-26.2","lng":"28.0","radius_m":"200"}"#)))
    }

    func testMalformedZonesAreSkipped() {
        for text in [
            #"{"id":"x1","lat":-26.2,"lng":28.0,"radius_m":200}"#,
            #"{"id":"f0","lat":-26.2,"lng":28.0,"radius_m":200}"#,
            #"{"id":"f1","lat":-26.2,"lng":28.0,"radius_m":0}"#,
            #"{"id":"f1","lat":91,"lng":28.0,"radius_m":200}"#,
            #"{"id":"f1","lat":-26.2,"lng":181,"radius_m":200}"#,
            #"{"id":"f1","lat":-26.2,"lng":28.0,"radius_m":50001}"#,
            #"{"id":"p1","vertices":[[-26.0,28.0],[-26.0,28.01]]}"#,
            #"{"id":"p1","vertices":[[-26.0,28.0],[-26.0,28.01,1],[-26.01,28.01]]}"#,
            #"{"id":"p1","vertices":[[-26.0,28.0],[-26.0,true],[-26.01,28.01]]}"#,
            #"{"id":"p1"}"#,
        ] {
            XCTAssertNil(Monitor.parseRegion(row(text)), text)
        }
        XCTAssertEqual(Monitor.parseRegions([row(square), "not a zone", NSNull()]).map(\.id), ["p7"])
    }

    func testAPolygonGetsTheCircleAroundIt() throws {
        let region = try XCTUnwrap(Monitor.parseRegion(row(square)))
        XCTAssertEqual(region.vertices.count, 4)
        XCTAssertEqual(region.lat, -26.005, accuracy: 1e-9)
        XCTAssertEqual(region.lng, 28.005, accuracy: 1e-9)
        for vertex in region.vertices {
            XCTAssertLessThanOrEqual(Monitor.distance(region.lat, region.lng, vertex.lat, vertex.lng), region.radius + 0.001)
        }
    }

    func testAPolygonAcrossTheDateLineIsCentredOnIt() throws {
        let region = try XCTUnwrap(Monitor.parseRegion(row(
            #"{"id":"p2","vertices":[[-16.0,179.99],[-16.0,-179.99],[-16.01,-179.99],[-16.01,179.99]]}"#)))
        XCTAssertEqual(abs(region.lng), 180, accuracy: 1e-9)
        XCTAssertLessThan(region.radius, 2_000)
    }

    // MARK: Distance to the edge

    func testCircleBoundaryDistance() {
        let home = Monitor.Region(id: "f1", lat: -26.2, lng: 28.0, radius: 200)
        let lat = -26.2 + 0.00216
        XCTAssertEqual(home.boundaryDistance(lat: lat, lng: 28.0),
                       abs(home.centerDistance(lat: lat, lng: 28.0) - 200), accuracy: 1e-9)
        XCTAssertTrue(home.contains(lat: -26.2005, lng: 28.0))
        XCTAssertFalse(home.contains(lat: lat, lng: 28.0))
    }

    func testPolygonBoundaryDistance() throws {
        let region = try XCTUnwrap(Monitor.parseRegion(row(square)))
        // From the middle, the nearest edges are the east and west sides.
        XCTAssertEqual(region.boundaryDistance(lat: -26.005, lng: 28.005), 499.686, accuracy: 0.01)
        XCTAssertEqual(region.boundaryDistance(lat: -26.0, lng: 28.005), 0, accuracy: 0.001)
    }

    func testNearABoundaryDependsOnAccuracy() {
        let zones = [Monitor.Region(id: "f1", lat: -26.2, lng: 28.0, radius: 200)]
        // About 40 m and 61 m outside the edge.
        XCTAssertTrue(Monitor.nearBoundary(zones, lat: -26.2 + 0.00216, lng: 28.0, accuracyM: 10))
        XCTAssertFalse(Monitor.nearBoundary(zones, lat: -26.2 + 0.00235, lng: 28.0, accuracyM: 10))
        XCTAssertTrue(Monitor.nearBoundary(zones, lat: -26.2 + 0.00235, lng: 28.0, accuracyM: 50))
        XCTAssertTrue(Monitor.within(zones, lat: -26.2, lng: 28.0, metres: 0))
        XCTAssertFalse(Monitor.within(zones, lat: -26.2 + 0.00235, lng: 28.0, metres: 50))
        XCTAssertTrue(Monitor.within(zones, lat: -26.2 + 0.00235, lng: 28.0, metres: 70))
    }

    // MARK: The zones the system watches

    func testTheNineteenNearestZonesAreWatched() {
        // 25 zones, each about 1.1 km further north than the last.
        let zones = (0..<25).map { index in
            Monitor.Region(id: "f\(index + 1)", lat: -26.0 + Double(index) * 0.01, lng: 28.0, radius: 100)
        }
        let nearSouth = Monitor.systemZones(zones, lat: -26.0, lng: 28.0)
        XCTAssertEqual(nearSouth.map(\.id), (1...19).map { "f\($0)" })
        let nearNorth = Monitor.systemZones(zones, lat: -25.76, lng: 28.0)
        XCTAssertEqual(Set(nearNorth.map(\.id)), Set((7...25).map { "f\($0)" }))
        XCTAssertEqual(Monitor.systemZones(zones, lat: nil, lng: nil).count, 19)
        XCTAssertEqual(Monitor.systemZones(Array(zones.prefix(5)), lat: -26.0, lng: 28.0).count, 5)
    }

    func testSmallZonesAreWatchedAsHundredMetreCircles() {
        XCTAssertEqual(Monitor.systemRadius(Monitor.Region(id: "f1", lat: 0, lng: 0, radius: 30)), 100)
        XCTAssertEqual(Monitor.systemRadius(Monitor.Region(id: "f1", lat: 0, lng: 0, radius: 450)), 450)
    }

    func testLongitudeWraps() {
        XCTAssertEqual(Monitor.relativeLongitude(-179.99, 179.99), 0.02, accuracy: 1e-9)
        XCTAssertEqual(Monitor.relativeLongitude(179.99, -179.99), -0.02, accuracy: 1e-9)
        XCTAssertEqual(Monitor.relativeLongitude(28.0, 28.0), 0, accuracy: 1e-12)
    }
}
