import CoreLocation
import UIKit

/// Location permission requests. Port of `PermissionGate.kt`.
///
/// Permission to use location is kept separate from consent to share it with the family:
/// granting location for directions or weather never turns sharing on. Sharing goes through the
/// disclosure first (Apple 5.1.5, Google's prominent disclosure), then *While Using the App*, then
/// an explanation and *Always*. Motion & Fitness is asked in Phase 5d.
final class PermissionGate: NSObject {
    private let manager = CLLocationManager()
    private var waiting: [(Bool) -> Void] = []
    private var trackingResult: ((Bool) -> Void)?
    private var alwaysWait: AlwaysWait?
    /// Location Services for the whole phone. Read off the main thread, because Core Location may
    /// block while answering.
    private(set) var servicesEnabled = true

    private struct AlwaysWait {
        var resigned = false
        let observers: [NSObjectProtocol]
    }

    override init() {
        super.init()
        manager.delegate = self
        refreshServicesEnabled()
    }

    var authorizationStatus: CLAuthorizationStatus { manager.authorizationStatus }

    var hasForegroundLocation: Bool {
        authorizationStatus == .authorizedWhenInUse || authorizationStatus == .authorizedAlways
    }

    var hasAlwaysLocation: Bool { authorizationStatus == .authorizedAlways }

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

    /// The sharing flow (Android `requestTracking`). True when sharing may start: at least While
    /// Using access. Declining Always still shares while the app is in use.
    func requestTracking(from presenter: UIViewController, _ completion: @escaping (Bool) -> Void) {
        guard trackingResult == nil else { return completion(false) }
        trackingResult = completion
        let disclosure = UIAlertController(
            title: String(localized: "Location Sharing"),
            message: String(localized: "Relatives collects your location to show your position and available history to members of your family group, even when the app is closed or not in use. While sharing is active, your family can request a fresh position. You can stop sharing at any time on the family map."),
            preferredStyle: .alert)
        disclosure.addAction(UIAlertAction(title: String(localized: "Not Now"), style: .cancel) { [weak self] _ in
            self?.finishTracking(false)
        })
        disclosure.addAction(UIAlertAction(title: String(localized: "Allow location sharing"), style: .default) { [weak self] _ in
            self?.requestForegroundLocation { granted in
                guard let self else { return }
                guard granted else { return self.finishTracking(false) }
                self.offerAlways(from: presenter)
            }
        })
        presenter.present(disclosure, animated: true)
    }

    /// Android `offerBackgroundLocation`: explain, then ask the system for Always.
    private func offerAlways(from presenter: UIViewController) {
        guard !hasAlwaysLocation, presenter.viewIfLoaded?.window != nil else { return finishTracking(true) }
        let explanation = UIAlertController(
            title: String(localized: "Keep family location sharing available"),
            message: String(localized: "If you choose Always Allow, Relatives can keep sharing and answer a family member’s refresh request after the app has been closed. Without it, sharing stops when the app is closed and starts again when you open it."),
            preferredStyle: .alert)
        explanation.addAction(UIAlertAction(title: String(localized: "Share while using the app"), style: .cancel) { [weak self] _ in
            self?.finishTracking(true)
        })
        explanation.addAction(UIAlertAction(title: String(localized: "Continue"), style: .default) { [weak self] _ in
            self?.requestAlways()
        })
        presenter.present(explanation, animated: true)
    }

    /// iOS answers the Always prompt with a change of authorization, or not at all when the person
    /// keeps While Using; the app becoming active again ends the wait either way. When iOS shows
    /// no prompt (asked before), nothing resigns and the wait ends after a moment.
    private func requestAlways() {
        let center = NotificationCenter.default
        let resign = center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.alwaysWait?.resigned = true
        }
        let active = center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            if self?.alwaysWait?.resigned == true { self?.endAlwaysWait() }
        }
        alwaysWait = AlwaysWait(observers: [resign, active])
        manager.requestAlwaysAuthorization()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            if self?.alwaysWait?.resigned == false { self?.endAlwaysWait() }
        }
    }

    private func endAlwaysWait() {
        guard let wait = alwaysWait else { return }
        alwaysWait = nil
        wait.observers.forEach { NotificationCenter.default.removeObserver($0) }
        finishTracking(hasForegroundLocation)
    }

    private func finishTracking(_ allowed: Bool) {
        let callback = trackingResult
        trackingResult = nil
        callback?(allowed)
    }

    private func refreshServicesEnabled() {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let enabled = CLLocationManager.locationServicesEnabled()
            DispatchQueue.main.async { self?.servicesEnabled = enabled }
        }
    }
}

extension PermissionGate: CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        refreshServicesEnabled()
        if alwaysWait != nil && manager.authorizationStatus == .authorizedAlways {
            DispatchQueue.main.async { [weak self] in self?.endAlwaysWait() }
        }
        guard manager.authorizationStatus != .notDetermined, !waiting.isEmpty else { return }
        let granted = hasForegroundLocation
        let callbacks = waiting
        waiting.removeAll()
        callbacks.forEach { $0(granted) }
    }
}
