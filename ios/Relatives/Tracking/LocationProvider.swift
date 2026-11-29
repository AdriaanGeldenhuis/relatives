import CoreLocation

/// Core Location for sharing: the position stream, set per engine state, and one-off fresh fixes.
/// Port of the location request parts of `TrackingService.kt` and `TrackingFix.kt`.
///
/// iOS cannot ask for "a fix every N seconds". Each state picks an accuracy and a distance filter;
/// the engine thins the stream with the `TrackingMotion` gates and asks for one fix when a
/// check-in is due. The stream keeps running in the background (the `location` background mode);
/// significant-change and visit monitoring let iOS relaunch the app after it was closed.
/// Call from the main thread.
final class LocationProvider: NSObject {
    /// What the stream is asked for.
    struct Settings: Equatable {
        let accuracy: CLLocationAccuracy
        let distanceFilter: CLLocationDistance
        let activity: CLActivityType
    }

    /// The engine state that decides the settings (architecture, section 8.2).
    struct State: Equatable {
        var moving = false
        var driving = false
        var drivingAccuracy = false
        var boundaryWindow = false
        var live = false
        var battery = BatteryMonitor.Bucket.normal
        var precise = true
    }

    /// The table in section 8.2: precise sampling only for driving (with `driving_accuracy`, battery
    /// normal), the boundary window and live; a critical battery stays coarse.
    static func settings(for state: State) -> Settings {
        if state.battery == .critical {
            return Settings(accuracy: kCLLocationAccuracyKilometer, distanceFilter: 200, activity: .other)
        }
        let precise = state.precise && (state.live || state.boundaryWindow
            || (state.battery == .normal && state.moving && state.driving && state.drivingAccuracy))
        if precise {
            return Settings(accuracy: kCLLocationAccuracyBest, distanceFilter: kCLDistanceFilterNone,
                            activity: state.driving ? .automotiveNavigation : .other)
        }
        if state.moving {
            return Settings(accuracy: kCLLocationAccuracyHundredMeters, distanceFilter: 20,
                            activity: state.driving ? .automotiveNavigation : .fitness)
        }
        return Settings(accuracy: kCLLocationAccuracyHundredMeters, distanceFilter: 100, activity: .other)
    }

    /// A fix the engine may use: no older than two minutes, a real coordinate, and an accuracy the
    /// server accepts (Android `TrackingFix.isFresh`).
    static func isFresh(_ location: CLLocation, now: Date = Date()) -> Bool {
        let age = now.timeIntervalSince(location.timestamp) * 1000
        return age >= 0 && age <= Double(TrackingMotion.staleFixMs)
            && CLLocationCoordinate2DIsValid(location.coordinate)
            && (-90...90).contains(location.coordinate.latitude) && (-180...180).contains(location.coordinate.longitude)
            && location.horizontalAccuracy >= 0 && location.horizontalAccuracy <= TrackingMotion.maxUploadAccuracyM
    }

    /// Every fix from the stream.
    var onLocation: ((CLLocation) -> Void)?
    /// Location access or Location Services changed.
    var onAuthorizationChange: (() -> Void)?
    /// A significant location change (about 500 m), also after iOS relaunched the app for it.
    var onSignificantChange: ((CLLocation) -> Void)?
    /// A visit ended: the phone left a place where it stayed.
    var onDeparture: (() -> Void)?

    private let stream = CLLocationManager()
    private let oneOff = CLLocationManager()
    /// Significant changes and visits: the services that relaunch an ended app.
    private let relaunch = CLLocationManager()
    private(set) var relaunchServicesRunning = false
    /// `CLServiceSession` (iOS 18), held while sharing is on.
    private var serviceSession: AnyObject?
    private(set) var running = false
    /// When the stream last (re)started. Fixes from before it are cached ones (Android only takes a
    /// first fix up to 5 seconds old).
    private(set) var startedAt = Date.distantPast
    private var applied: Settings?
    private var freshRequest: FreshRequest?

    private struct FreshRequest {
        let since: Date
        let target: CLLocationAccuracy?
        let completion: (CLLocation?) -> Void
        let generation: Int
        var best: CLLocation?
    }
    private var freshGeneration = 0

    override init() {
        super.init()
        stream.delegate = self
        stream.pausesLocationUpdatesAutomatically = false
        // Needs the `location` background mode in Info.plist, or the app crashes.
        stream.allowsBackgroundLocationUpdates = true
        // With Always no blue indicator is shown, as in other family-location apps; While Using
        // always shows it.
        stream.showsBackgroundLocationIndicator = false
        oneOff.delegate = self
        oneOff.pausesLocationUpdatesAutomatically = false
        oneOff.allowsBackgroundLocationUpdates = true
        relaunch.delegate = self
    }

    /// Starts the relaunch services and the service session while sharing is on. Call at every
    /// launch: iOS holds a relaunched app's earlier sessions for only a few seconds.
    func startRelaunchServices(always: Bool) {
        if #available(iOS 18.0, *) {
            serviceSession = CLServiceSession(authorization: always ? .always : .whenInUse)
        }
        guard !relaunchServicesRunning else { return }
        relaunchServicesRunning = true
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
            relaunch.startMonitoringSignificantLocationChanges()
        }
        relaunch.startMonitoringVisits()
    }

    func stopRelaunchServices() {
        serviceSession = nil
        guard relaunchServicesRunning else { return }
        relaunchServicesRunning = false
        relaunch.stopMonitoringSignificantLocationChanges()
        relaunch.stopMonitoringVisits()
    }

    /// Starts the stream with `settings`, or changes them; `force` restarts it so the next fix is
    /// fresh (Android `applyMode(force = true)`).
    func apply(_ settings: Settings, force: Bool = false) {
        if running && settings == applied && !force { return }
        applied = settings
        stream.desiredAccuracy = settings.accuracy
        stream.distanceFilter = settings.distanceFilter
        stream.activityType = settings.activity
        if running && force { stream.stopUpdatingLocation() }
        if !running || force { startedAt = Date() }
        stream.startUpdatingLocation()
        running = true
    }

    func stop() {
        stream.stopUpdatingLocation()
        running = false
        applied = nil
        cancelFresh()
    }

    /// One fix taken after `since`: stops early at `target` accuracy, otherwise returns the best one
    /// seen when `timeout` ends (Android `captureFreshFix`). Nil when none came.
    func freshFix(since: Date, timeout: TimeInterval, precise: Bool, target: CLLocationAccuracy?,
                  completion: @escaping (CLLocation?) -> Void) {
        cancelFresh()
        freshGeneration += 1
        let generation = freshGeneration
        freshRequest = FreshRequest(since: since, target: target, completion: completion, generation: generation)
        oneOff.desiredAccuracy = precise ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
        oneOff.distanceFilter = kCLDistanceFilterNone
        oneOff.startUpdatingLocation()
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in
            guard let self, self.freshRequest?.generation == generation else { return }
            self.finishFresh(with: self.freshRequest?.best)
        }
    }

    private func cancelFresh() {
        guard let request = freshRequest else { return }
        freshRequest = nil
        oneOff.stopUpdatingLocation()
        request.completion(nil)
    }

    private func finishFresh(with location: CLLocation?) {
        guard let request = freshRequest else { return }
        freshRequest = nil
        oneOff.stopUpdatingLocation()
        request.completion(location)
    }

    private func considerFresh(_ location: CLLocation) {
        guard var request = freshRequest, Self.isFresh(location), location.timestamp >= request.since else { return }
        if request.best == nil || location.horizontalAccuracy < request.best!.horizontalAccuracy {
            request.best = location
        }
        freshRequest = request
        if let target = request.target, location.horizontalAccuracy <= target {
            finishFresh(with: location)
        } else if request.target == nil {
            finishFresh(with: location)
        }
    }
}

extension LocationProvider: CLLocationManagerDelegate {
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if manager === self.oneOff {
                locations.forEach(self.considerFresh)
            } else if manager === self.relaunch {
                if let last = locations.last { self.onSignificantChange?(last) }
            } else if self.running {
                locations.forEach { self.onLocation?($0) }
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        // A visit with a departure date has ended; `distantFuture` means the phone is still there.
        guard visit.departureDate != .distantFuture else { return }
        DispatchQueue.main.async { [weak self] in self?.onDeparture?() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // `locationUnknown` is temporary: Core Location keeps trying. Anything else ends a one-off request.
        guard (error as? CLError)?.code != .locationUnknown else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, manager === self.oneOff else { return }
            self.finishFresh(with: self.freshRequest?.best)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager === stream else { return }
        DispatchQueue.main.async { [weak self] in self?.onAuthorizationChange?() }
    }
}
