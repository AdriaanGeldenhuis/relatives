import CoreLocation
import Foundation

/// Family zones (geofences `f…` and places `p…`) from `monitor_regions.php`. Port of the
/// geometry in `FamilyBoundaryMonitor.kt`: parsing, distance to a zone's edge, "near a boundary",
/// the registration signature, and the iOS choice of which zones the system watches.
///
/// iOS watches at most 20 conditions per app (`CLMonitor`). One is the idle anchor; the other 19
/// are the zones whose edge is nearest. The full list stays here for the distance checks.
/// `SystemMonitor` (below) registers the anchor and the chosen zones with `CLMonitor`.
enum FamilyBoundaryMonitor {
    /// Zones the system watches: 20 conditions minus the idle anchor.
    static let systemZoneLimit = 19
    /// iOS does not reliably report crossings of smaller circles.
    static let minimumSystemRadius = 100.0

    struct Point: Equatable {
        let lat: Double
        let lng: Double
    }

    struct Region: Equatable {
        let id: String
        let lat: Double
        let lng: Double
        let radius: Double
        /// A polygon's corners; empty for a circle. The circle then encloses the polygon.
        var vertices: [Point] = []

        func centerDistance(lat: Double, lng: Double) -> Double {
            FamilyBoundaryMonitor.distance(lat, lng, self.lat, self.lng)
        }

        /// Inside the zone (for a polygon, inside the circle that encloses it).
        func contains(lat: Double, lng: Double) -> Bool {
            centerDistance(lat: lat, lng: lng) < radius
        }

        /// Metres from the point to the zone's edge (Android `boundaryDistance`).
        func boundaryDistance(lat: Double, lng: Double) -> Double {
            guard let reference = vertices.first?.lng else {
                return abs(centerDistance(lat: lat, lng: lng) - radius)
            }
            let scale = cos(lat * .pi / 180) * 111_195
            let from = FamilyBoundaryMonitor.relativeLongitude(lng, reference)
            let points = vertices.map { vertex in
                ((FamilyBoundaryMonitor.relativeLongitude(vertex.lng, reference) - from) * scale,
                 (vertex.lat - lat) * 111_195)
            }
            var minimum = Double.infinity
            var (ax, ay) = points[points.count - 1]
            for (bx, by) in points {
                let dx = bx - ax
                let dy = by - ay
                let length = dx * dx + dy * dy
                let fraction = length > 0 ? clamp(-(ax * dx + ay * dy) / length, 0, 1) : 0
                minimum = min(minimum, hypot(ax + fraction * dx, ay + fraction * dy))
                ax = bx
                ay = by
            }
            return minimum
        }
    }

    /// Metres between two points on the WGS 84 ellipsoid (Android `Location.distanceBetween`).
    static func distance(_ lat1: Double, _ lng1: Double, _ lat2: Double, _ lng2: Double) -> Double {
        CLLocation(latitude: lat1, longitude: lng1).distance(from: CLLocation(latitude: lat2, longitude: lng2))
    }

    /// `value − reference`, wrapped into −180…180 degrees.
    static func relativeLongitude(_ value: Double, _ reference: Double) -> Double {
        (value - reference + 540).truncatingRemainder(dividingBy: 360) - 180
    }

    /// One zone from the server; nil when it is malformed (Android `parseRegion`).
    static func parseRegion(_ row: [String: Any]) -> Region? {
        guard let id = row.text("id"), id.range(of: "^[fp][1-9][0-9]{0,19}$", options: .regularExpression) != nil else {
            return nil
        }
        if let lat = row.decimal("lat"), let lng = row.decimal("lng"), let radius = row.decimal("radius_m") {
            guard (-90...90).contains(lat), (-180...180).contains(lng), (1...50_000).contains(radius) else { return nil }
            return Region(id: id, lat: lat, lng: lng, radius: radius)
        }
        guard let ring = row["vertices"] as? [Any] else { return nil }
        let points: [Point] = ring.compactMap { vertex in
            guard let pair = vertex as? [Any], pair.count == 2,
                  let x = JSONValues.double(pair[0]), let y = JSONValues.double(pair[1]),
                  (-90...90).contains(x), (-180...180).contains(y) else { return nil }
            return Point(lat: x, lng: y)
        }
        guard points.count == ring.count, points.count >= 3 else { return nil }
        let centerLat = points.map(\.lat).reduce(0, +) / Double(points.count)
        let reference = points[0].lng
        let offsets = points.map { relativeLongitude($0.lng, reference) }
        let centerLng = relativeLongitude(reference + offsets.reduce(0, +) / Double(points.count), 0)
        let extent = points.map { distance(centerLat, centerLng, $0.lat, $0.lng) }.max() ?? 0
        // The circle is the system's wake hint. The full polygon is used for distance checks.
        return Region(id: id, lat: centerLat, lng: centerLng, radius: min(extent, 50_000), vertices: points)
    }

    /// Parses the `regions` array, skipping malformed rows.
    static func parseRegions(_ rows: [Any]) -> [Region] {
        rows.compactMap { ($0 as? [String: Any]).flatMap(parseRegion) }
    }

    /// Near enough to a zone's edge to sample precisely (Android `nearBoundary`).
    static func nearBoundary(_ regions: [Region], lat: Double, lng: Double, accuracyM: Double) -> Bool {
        let threshold = max(45, min(120, accuracyM * 1.5))
        return regions.contains { $0.boundaryDistance(lat: lat, lng: lng) <= threshold }
    }

    /// Inside any zone or within `metres` of its edge (Android `within`).
    static func within(_ regions: [Region], lat: Double, lng: Double, metres: Double) -> Bool {
        regions.contains { $0.contains(lat: lat, lng: lng) || $0.boundaryDistance(lat: lat, lng: lng) <= metres }
    }

    /// The zones the system watches: the `limit` whose edge is nearest to the last position, or the
    /// first `limit` when no position is known. Ties keep the server's order.
    static func systemZones(_ regions: [Region], lat: Double?, lng: Double?, limit: Int = FamilyBoundaryMonitor.systemZoneLimit) -> [Region] {
        guard regions.count > limit else { return regions }
        guard let lat, let lng else { return Array(regions.prefix(limit)) }
        let ranked = regions.enumerated().sorted { left, right in
            let a = left.element.boundaryDistance(lat: lat, lng: lng)
            let b = right.element.boundaryDistance(lat: lat, lng: lng)
            return a == b ? left.offset < right.offset : a < b
        }
        return ranked.prefix(limit).map(\.element)
    }

    /// The circle the system watches for a zone: never smaller than 100 m.
    static func systemRadius(_ region: Region) -> Double {
        max(minimumSystemRadius, region.radius)
    }

    /// What a registration covers; equal signatures mean the system already watches these zones
    /// (Android `signature`). `boot` identifies the current boot of the phone.
    static func signature(scope: String, regions: [Region], boot: Int64) -> String {
        var text = "\(scope)|\(boot)"
        for region in regions.sorted(by: { $0.id < $1.id }) {
            text += "|\(region.id):\(region.lat),\(region.lng),\(region.radius)"
            for vertex in region.vertices {
                text += ";\(vertex.lat),\(vertex.lng)"
            }
        }
        return text
    }
}

extension FamilyBoundaryMonitor {
    /// What iOS watches for the engine, in one `CLMonitor` (iOS 17): the idle anchor, a 200 m
    /// circle around the resting position whose exit means the phone moved (Android's idle
    /// geofence), and the 19 nearest family zones, whose crossings open the precise window
    /// (Android's native geofences). The server decides whether a crossing happened.
    ///
    /// Conditions persist, and a crossing relaunches an ended app with Always access, so the monitor
    /// is created at every launch (`start`). A zone set that did not change is not registered
    /// again (Android's signature). Call from the main thread.
    final class SystemMonitor {
        enum Event: Equatable {
            /// The phone left its resting place.
            case anchorExit
            /// A family zone was entered or left.
            case zone(String)
        }

        static let name = "za.co.relatives.app.zones"
        static let anchorId = "anchor"
        static let anchorRadius = 200.0
        static let zonePrefix = "zone:"

        /// Called on the main thread.
        var onEvent: ((Event) -> Void)?

        private let preferences: Preferences
        private var monitor: CLMonitor?
        private var opening: Task<CLMonitor, Never>?
        private var chain: Task<Void, Never>?
        /// Conditions added without a known starting state; their first event is that state, not a crossing.
        private var ignoreFirst: Set<String> = []
        private(set) var anchorSet = false

        init(preferences: Preferences) {
            self.preferences = preferences
        }

        /// Opens the monitor and listens for its events.
        func start() {
            guard monitor == nil, opening == nil else { return }
            let opening = Task { @MainActor () -> CLMonitor in await CLMonitor(Self.name) }
            self.opening = opening
            Task { @MainActor [weak self] in
                let monitor = await opening.value
                guard let self else { return }
                self.monitor = monitor
                self.listen(to: monitor)
            }
        }

        /// Registers `zones` (already chosen) unless this exact set is registered.
        /// `position` decides each zone's starting state, so registering is not itself a crossing.
        func setZones(_ zones: [Region], scope: String, position: (lat: Double, lng: Double)?) {
            let signature = FamilyBoundaryMonitor.signature(scope: scope, regions: zones, boot: 0)
            guard signature != preferences.zoneSignature else { return }
            preferences.zoneSignature = signature
            perform { monitor, owner in
                for id in await monitor.identifiers where id.hasPrefix(Self.zonePrefix) {
                    await monitor.remove(id)
                }
                for zone in zones {
                    let id = Self.zonePrefix + zone.id
                    let state: CLMonitor.Event.State
                    if let position {
                        state = zone.contains(lat: position.lat, lng: position.lng) ? .satisfied : .unsatisfied
                    } else {
                        state = .unknown
                        owner.ignoreFirst.insert(id)
                    }
                    let condition = CLMonitor.CircularGeographicCondition(
                        center: CLLocationCoordinate2D(latitude: zone.lat, longitude: zone.lng),
                        radius: FamilyBoundaryMonitor.systemRadius(zone))
                    await monitor.add(condition, identifier: id, assuming: state)
                }
            }
        }

        /// A 200 m circle around the resting position; leaving it means the phone moved.
        func setAnchor(lat: Double, lng: Double) {
            anchorSet = true
            perform { monitor, _ in
                await monitor.remove(Self.anchorId)
                let condition = CLMonitor.CircularGeographicCondition(
                    center: CLLocationCoordinate2D(latitude: lat, longitude: lng), radius: Self.anchorRadius)
                await monitor.add(condition, identifier: Self.anchorId, assuming: .satisfied)
            }
        }

        func removeAnchor() {
            guard anchorSet else { return }
            anchorSet = false
            perform { monitor, _ in await monitor.remove(Self.anchorId) }
        }

        /// Removes every condition (sharing stopped, or zones no longer allowed).
        func removeAll() {
            anchorSet = false
            preferences.zoneSignature = nil
            perform { monitor, _ in
                for id in await monitor.identifiers {
                    await monitor.remove(id)
                }
            }
        }

        /// Runs `work` on the monitor once it is open, one at a time, in order.
        private func perform(_ work: @escaping @MainActor (CLMonitor, SystemMonitor) async -> Void) {
            start()
            let previous = chain
            let opening = self.opening
            chain = Task { @MainActor [weak self] in
                await previous?.value
                guard let self, let monitor = await opening?.value else { return }
                await work(monitor, self)
            }
        }

        private func listen(to monitor: CLMonitor) {
            Task { @MainActor [weak self] in
                do {
                    for try await event in await monitor.events {
                        self?.handle(identifier: event.identifier, state: event.state)
                    }
                } catch {
                    // The sequence ended; the next launch opens the monitor again.
                }
            }
        }

        private func handle(identifier: String, state: CLMonitor.Event.State) {
            if ignoreFirst.remove(identifier) != nil { return }
            if identifier == Self.anchorId {
                if state == .unsatisfied { onEvent?(.anchorExit) }
            } else if identifier.hasPrefix(Self.zonePrefix), state == .satisfied || state == .unsatisfied {
                onEvent?(.zone(String(identifier.dropFirst(Self.zonePrefix.count))))
            }
        }
    }
}
