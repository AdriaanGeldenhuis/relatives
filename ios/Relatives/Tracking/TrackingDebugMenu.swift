#if DEBUG
import CoreLocation
import UIKit

/// The step 5b check, in debug builds only (an Xcode Run, never TestFlight). Shake the phone on
/// any page (simulator: Device → Shake):
///
/// - **Queue my location and send it** turns on test consent, takes one position from this phone,
///   queues it and uploads it. It shows on the family map.
/// - **Send the same fix again** queues the same row again; the server must answer `duplicate`.
/// - **Stop test sharing** withdraws the test consent and empties the queue.
///
/// The website's location sharing must be on for the account, or the server refuses (403).
/// Phase 5c replaces this with real sharing and removes the file.
final class TrackingDebugMenu: NSObject {
    private let services: AppServices
    private weak var presenter: UIViewController?
    private let manager = CLLocationManager()
    private var waiting: ((CLLocation?) -> Void)?
    private var lastFix: QueuedLocation?

    init(services: AppServices, presenter: UIViewController) {
        self.services = services
        self.presenter = presenter
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    func show() {
        guard let presenter, presenter.presentedViewController == nil else { return }
        let queued = services.tracking.consent.map { services.locationQueue.unsentCount(scope: $0.scope) } ?? 0
        let sheet = UIAlertController(title: "Location upload test (debug build)",
                                      message: "Test consent: \(services.tracking.consent == nil ? "off" : "on"). Queued: \(queued).",
                                      preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Queue my location and send it", style: .default) { [weak self] _ in
            self?.queueAndSend()
        })
        if lastFix != nil {
            sheet.addAction(UIAlertAction(title: "Send the same fix again", style: .default) { [weak self] _ in
                self?.sendAgain()
            })
        }
        sheet.addAction(UIAlertAction(title: "Stop test sharing", style: .destructive) { [weak self] _ in
            self?.services.tracking.stop()
            self?.lastFix = nil
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = presenter.view
        presenter.present(sheet, animated: true)
    }

    private func queueAndSend() {
        let preferences = services.preferences
        guard let cookie = services.sessionStore.sessionToken else { return report("Sign in first.") }
        services.permissionGate.requestForegroundLocation { [weak self] granted in
            guard let self else { return }
            guard granted else { return self.report("Allow location for Relatives in Settings first.") }
            preferences.enableTracking(cookie: cookie)
            self.currentLocation { location in
                guard let location, let consent = self.services.tracking.consent else {
                    return self.report("No position from this phone. Try again outside or with Wi-Fi on.")
                }
                let fix = Self.fix(from: location, clock: self.services.clock)
                let queued = self.services.locationQueue.enqueue(fix, scope: consent.scope) {
                    preferences.trackingConsent(cookie: self.services.sessionStore.sessionToken)?.scope
                }
                guard queued else { return self.report("The fix could not be queued.") }
                self.lastFix = fix
                // Everything queued, so rows left over from a failed attempt go too.
                self.upload(consent, mode: .standard)
            }
        }
    }

    private func sendAgain() {
        guard var fix = lastFix, let consent = services.tracking.consent else {
            return report("Queue a fix first.")
        }
        fix.sent = false
        fix.consentScope = consent.scope
        services.locationQueue.insert(fix)
        upload(consent, mode: .byId(fix.clientEventId))
    }

    private func upload(_ consent: Preferences.TrackingConsent, mode: UploadMode) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            let outcome = await self.services.uploader.upload(consent, mode: mode)
            let statuses = outcome.acknowledged.values.sorted().joined(separator: ", ")
            switch outcome.result {
            case .sent, .retry:
                self.report("Upload: \(outcome.result). Server answered: \(statuses.isEmpty ? "nothing for this fix" : statuses).")
            case .blocked:
                self.report("Blocked. Check that you are signed in and that location sharing is on in Profile → Privacy.")
            case .empty:
                self.report("Nothing was queued.")
            }
        }
    }

    private func report(_ message: String) {
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.presenter, presenter.presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Location upload test", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            presenter.present(alert, animated: true)
        }
    }

    private func currentLocation(_ completion: @escaping (CLLocation?) -> Void) {
        waiting = completion
        manager.requestLocation()
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.finish(nil) }
    }

    private func finish(_ location: CLLocation?) {
        guard let completion = waiting else { return }
        waiting = nil
        completion(location)
    }

    /// A Core Location fix as a queue row (what `TrackingFix.asQueueEntry` does on Android).
    static func fix(from location: CLLocation, clock: TrackingClock) -> QueuedLocation {
        let wallMs = Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded())
        return QueuedLocation(
            lat: location.coordinate.latitude,
            lng: location.coordinate.longitude,
            accuracy: location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil,
            altitude: location.verticalAccuracy > 0 ? location.altitude : nil,
            bearing: location.course >= 0 ? location.course : nil,
            speed: location.speed >= 0 ? location.speed : nil,
            speedKmh: location.speed >= 0 ? location.speed * 3.6 : nil,
            timestamp: clock.capture(fixWallMs: wallMs))
    }
}

extension TrackingDebugMenu: CLLocationManagerDelegate {
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        DispatchQueue.main.async { [weak self] in self?.finish(locations.last) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        DispatchQueue.main.async { [weak self] in self?.finish(nil) }
    }
}
#endif
