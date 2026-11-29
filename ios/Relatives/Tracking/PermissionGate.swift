import CoreLocation

/// Location permission requests. Port of `PermissionGate.kt`. Phase 2 has the foreground
/// request only; Phase 5 adds the sharing disclosure, Always access and Motion & Fitness.
///
/// Permission to use location is kept separate from consent to share it with the family:
/// granting location for directions or weather never turns sharing on.
final class PermissionGate: NSObject {
    private let manager = CLLocationManager()
    private var waiting: [(Bool) -> Void] = []

    override init() {
        super.init()
        manager.delegate = self
    }

    var authorizationStatus: CLAuthorizationStatus { manager.authorizationStatus }

    var hasForegroundLocation: Bool {
        authorizationStatus == .authorizedWhenInUse || authorizationStatus == .authorizedAlways
    }

    var hasPreciseLocation: Bool { manager.accuracyAuthorization == .fullAccuracy }

    /// While Using access: answers at once when already decided, otherwise asks the system.
    func requestForegroundLocation(_ completion: @escaping (Bool) -> Void) {
        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            completion(true)
        case .notDetermined:
            waiting.append(completion)
            if waiting.count == 1 { manager.requestWhenInUseAuthorization() }
        default:
            completion(false)
        }
    }
}

extension PermissionGate: CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager.authorizationStatus != .notDetermined, !waiting.isEmpty else { return }
        let granted = hasForegroundLocation
        let callbacks = waiting
        waiting.removeAll()
        callbacks.forEach { $0(granted) }
    }
}
