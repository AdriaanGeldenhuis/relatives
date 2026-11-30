import BackgroundTasks
import CoreLocation
import UIKit
import UserNotifications

/// The sharing states the map understands (`getTrackingMode()` in the Android bridge).
enum TrackingMode: String {
    case loading
    case signedOut = "signed_out"
    case accountOff = "account_off"
    case familyOff = "family_off"
    case noPermission = "no_permission"
    case notificationsDisabled = "notifications_disabled"
    case providersDisabled = "providers_disabled"
    case paused
    case approximate
    case batterySaver = "battery_saver"
    case enabled
    case disabled
}

/// Family location sharing. Port of `TrackingService.kt`.
///
/// The engine keeps a position stream per state (idle, moving, driving, near a zone), thins it with
/// the `TrackingMotion` gates, queues fixes and uploads them, checks in while still, follows the
/// server's policy, and answers **Refresh** from the map. In the background the stream keeps the
/// app running; Core Motion, the idle anchor, family zones (`CLMonitor`), significant changes and
/// visits report movement; iOS relaunches the app for those after it was closed (with Always), and
/// a background refresh drains the queue. A family member's **Wake** gets one fresh fix; while
/// someone watches the map, the phone joins the family live session and sends a fix every few
/// seconds. Call from the main thread.
final class TrackingEngine {
    enum Mode: Equatable { case idle, moving }

    private static let nearZoneM = 300.0
    private static let zoneProbeSpacingMs: Int64 = 5 * 60_000
    private static let coarseProbeSpacingMs: Int64 = 2 * 60_000
    private static let offlineSpacingMs: Int64 = 30_000
    private static let checkInRefusalMs: Int64 = 24 * 60 * 60_000
    private static let wakeCooldownMs: Int64 = 18_000
    private static let boundaryWindowMs: Int64 = 40_000
    private static let regionSyncMs: Int64 = 3 * 60_000
    static let pausedNoticeId = "sharing-paused"
    static let liveNoticeId = "live-join"
    private static let liveBatch = 30
    private static let liveEmptyPulseMs: Int64 = 15_000
    private static let liveBacklogEveryMs: Int64 = 10_000

    private let sessionStore: SessionStore
    private let permissions: PermissionGate
    private let preferences: Preferences
    private let clock: TrackingClock
    private let queue: LocationQueue
    private let transport: TrackingTransport
    private let reachability: Reachability
    private let provider = LocationProvider()
    private let battery = BatteryMonitor()
    private let motion = MotionActivityMonitor()
    private let zones: FamilyBoundaryMonitor.SystemMonitor

    /// The sender, looked up when needed: it holds this engine as its reply handler.
    var uploader: () -> LocationUploader? = { nil }
    /// The push registration should be sent again (policy or capability changed).
    var onRegistrationChanged: (() -> Void)?
    /// The sharing state changed on its own (stopped by the server, permission withdrawn).
    var onStateChanged: (() -> Void)?

    private var started = false
    private var sampling = false
    private var requireFirstFix = false
    private var currentMode = Mode.idle
    private var driving = false
    private var policy = TrackingPolicy()
    private var boundaryUntil: Int64 = 0
    private var lastBoundaryProbe: Int64 = -30_000
    private var boundaryProbeRunning = false
    private var lastZoneProbe = Int64.min / 2
    private var lastCoarseProbe = Int64.min / 2
    private var idleSince = Int64.min / 2
    private var lastMovementMs: Int64 = 0
    private var movementAnchor: CLLocation?
    private var lastLocation: CLLocation?
    /// Monotonic capture times (Android `lastFixNanos`, `lastQueuedFixNanos`).
    private var lastFixMs: Int64?
    private var lastQueuedFixMs: Int64?
    private var lastCheckInMs: Int64?
    /// When the last fix or check-in was queued (Android `lastQueuedMs`).
    private var lastQueuedMs: Int64?
    private var lastQueuedEventId: String?
    private var lastGood: TrackingMotion.GoodFix?
    private var lastGoodSaved = Int64.min / 2
    private var serverAcceptsCheckIn = false
    private var checkInRefusedAt: Int64 = 0
    private var checkInRunning = false
    private var regions: [FamilyBoundaryMonitor.Region] = []
    /// True once the server has listed the family's zones in this process. Until then the zones
    /// registered with the system by an earlier launch are left alone: at a relaunch for a
    /// crossing, the list in memory is still empty.
    private var regionsKnown = false
    private var nextRegionSync: Int64 = 0
    /// Where the system's zones were last chosen, and how far the farthest chosen edge was.
    private var zonesChosenAt: CLLocation?
    private var zonesReach = 0.0
    /// Triggers that arrived before sampling began (Android `pendingTrigger`).
    private var pendingTrigger = PendingTrigger.empty
    private var pendingHint: CLLocation?
    private var lastWakeMs: Int64?
    private var wakeRunning = false
    private var idleWork: DispatchWorkItem?
    private var retryWork: DispatchWorkItem?
    private var retryAttempt = 0
    private var checkInTimer: Timer?
    private var regionTimer: Timer?
    private var uploadTask: Task<Void, Never>?
    private var uploadPending = false
    private var observers: [NSObjectProtocol] = []
    // Wake and family live
    private lazy var lease = LiveLease { Self.now() }
    private var liveLoop: Task<Void, Never>?
    private var liveWaiter: CheckedContinuation<Void, Never>?
    private var liveSignalPending = false
    private var liveSampleApplied: Int64 = 0
    private var liveStatusRunning = false
    private var lastLiveStatusCheck = Int64.min / 2
    private var refusedSession: String?
    private var joinPromptCleared = false
    private var lastFamilyWakeId: String?

    init(sessionStore: SessionStore, permissions: PermissionGate, preferences: Preferences, clock: TrackingClock,
         queue: LocationQueue, transport: TrackingTransport, reachability: Reachability) {
        self.sessionStore = sessionStore
        self.permissions = permissions
        self.preferences = preferences
        self.clock = clock
        self.queue = queue
        self.transport = transport
        self.reachability = reachability
        zones = FamilyBoundaryMonitor.SystemMonitor(preferences: preferences)
        clock.restore(preferences.clockAnchor(currentBootAtMs: Self.bootAtMs()))
        provider.onLocation = { [weak self] location in self?.onLocationReceived(location) }
        provider.onAuthorizationChange = { [weak self] in self?.authorizationChanged() }
        provider.onSignificantChange = { [weak self] location in self?.significantChange(location) }
        provider.onDeparture = { [weak self] in self?.trigger(PendingTrigger(movement: true)) }
        battery.onChange = { [weak self] _ in self?.batteryChanged() }
        motion.onSignal = { [weak self] signal in self?.motionSignal(signal) }
        zones.onEvent = { [weak self] event in self?.zoneEvent(event) }
    }

    // MARK: State the bridge reads

    /// Android `getTrackingMode`.
    var mode: TrackingMode {
        Self.mode(signedIn: sessionStore.sessionToken != nil, policy: storedPolicy,
                  locationAllowed: permissions.hasForegroundLocation, consented: consent != nil,
                  servicesEnabled: permissions.servicesEnabled, running: started && sampling,
                  precise: permissions.hasPreciseLocation, batterySaving: battery.saving)
    }

    /// The map's sharing state, in Android's order. iOS has no tracking notification, so
    /// `notifications_disabled` never applies.
    static func mode(signedIn: Bool, policy: TrackingPolicy, locationAllowed: Bool, consented: Bool,
                     servicesEnabled: Bool, running: Bool, precise: Bool, batterySaving: Bool) -> TrackingMode {
        if !signedIn { return .signedOut }
        if !policy.accountAllowsSharing { return .accountOff }
        if policy.mode == 0 { return .familyOff }
        if !locationAllowed { return .noPermission }
        guard consented else { return .disabled }
        if !servicesEnabled { return .providersDisabled }
        if !running { return .paused }
        if !precise { return .approximate }
        if batterySaving { return .batterySaver }
        return .enabled
    }

    /// What a silent Wake push can do on this phone, sent with the push registration
    /// (Android `TrackingService.wakeCapability`): `paused` without consent or when the family
    /// policy stops collection, `permission` without location access, otherwise `silent_ready`.
    /// iOS has no `notifications` state.
    var wakeCapability: String {
        guard consent != nil, storedPolicy.canCollect else { return "paused" }
        guard permissions.hasForegroundLocation, permissions.servicesEnabled else { return "permission" }
        return "silent_ready"
    }

    /// This phone takes part in family live sessions (`device_info.family_live`).
    let familyLiveAvailable = true

    /// Whether the phone is in the family live session now.
    var liveActive: Bool { lease.active }

    /// Whether the phone can notice zone crossings and movement while the app is closed
    /// (Android `FamilyBoundaryMonitor.eligible`): Always access with Precise Location, and
    /// Background App Refresh on.
    var backgroundDetectionAvailable: Bool {
        permissions.hasAlwaysLocation && permissions.hasPreciseLocation && BackgroundWork.refreshAvailable
    }

    /// The consent in force for the current sign-in.
    var consent: Preferences.TrackingConsent? {
        preferences.trackingConsent(cookie: sessionStore.sessionToken)
    }

    private var storedPolicy: TrackingPolicy {
        preferences.trackingPolicy(cookie: sessionStore.sessionToken)
    }

    // MARK: Start and stop

    /// The map's **Enable live location** (Android `startTrackingWithPermissions`): the disclosure,
    /// the permissions, then sharing. `stillAllowed` is asked again after the prompts (the map must
    /// still be on screen).
    func start(from presenter: UIViewController?, stillAllowed: @escaping () -> Bool, _ completion: @escaping () -> Void) {
        guard let cookie = sessionStore.sessionToken, let presenter else { return completion() }
        permissions.requestTracking(from: presenter) { [weak self] granted in
            guard let self else { return completion() }
            if granted && self.sessionStore.sessionToken == cookie && stillAllowed() {
                self.preferences.enableTracking(cookie: cookie)
                self.startEngine()
            }
            completion()
        }
    }

    /// Resumes sharing that is switched on (launch, return to the app, permission granted again).
    /// With While Using access iOS delivers no positions to an app it started in the background,
    /// so sharing then waits until the app is opened: the phone reads as paused, and a Wake or a
    /// live start is answered `open_required` instead of joining without a position.
    func restoreIfEnabled() {
        guard !started, consent != nil, permissions.hasForegroundLocation,
              permissions.hasAlwaysLocation || UIApplication.shared.applicationState != .background else { return }
        startEngine()
    }

    /// The phone was unlocked. After a restart this is the first moment the session and the
    /// settings can be read, when iOS launched the app in the background before that.
    func phoneUnlocked() {
        guard storedPolicy.canCollect else { return }
        restoreIfEnabled()
    }

    /// The app came to the foreground (Android `MainActivity.onResume`): sharing that is switched
    /// on but not running starts again, and a running engine re-checks the family live session.
    func appOpened() {
        if started {
            joinFamilyLive()
        } else {
            restoreIfEnabled()
        }
    }

    /// Withdraws consent and discards the fixes queued under it (Android `stop`).
    func stop() {
        // Read without the cookie: at sign-out the session is already gone.
        let previous = preferences.storedTrackingScope
        preferences.disableTracking()
        preferences.clearTrackingState()
        if let previous { queue.deleteScope(previous) }
        shutdown()
        // Also when this process never started them: iOS keeps them from an earlier launch.
        provider.stopRelaunchServices()
        zones.removeAll()
        BackgroundWork.cancelRefresh()
        clearPausedNotice()
        regions = []
        regionsKnown = false
        zonesChosenAt = nil
        lastGood = nil
        serverAcceptsCheckIn = false
        onRegistrationChanged?()
    }

    /// iOS is about to end the app (Android's "Location sharing paused" notice). With Always, the
    /// next significant movement relaunches it and the notice is removed.
    func appWillTerminate() {
        guard consent != nil else { return }
        let content = UNMutableNotificationContent()
        content.title = String(localized: "Location sharing paused")
        content.body = String(localized: "Tap to resume sharing with your family.")
        content.userInfo = ["action_url": "/tracking/app/"]
        let request = UNNotificationRequest(identifier: Self.pausedNoticeId, content: content,
                                            trigger: UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false))
        UNUserNotificationCenter.current().add(request)
    }

    /// A background refresh (Android's upload and restart workers): resume, drain the queue, check
    /// in when due, drain again.
    func backgroundRefresh(_ task: BGAppRefreshTask) {
        BackgroundWork.scheduleRefresh()
        restoreIfEnabled()
        let work = Task { @MainActor [weak self] in
            guard let self, let consent = self.consent, self.canCapture(consent) else { return }
            await self.drain()
            await self.checkInIfDue(consent)
            await self.drain()
        }
        // iOS allows a refresh about 30 seconds. At expiry the task is reported finished at once;
        // the work is cancelled and whatever is still waiting (a fix, a reply) ends by itself.
        let finish = RunOnce<Bool> { success in task.setTaskCompleted(success: success) }
        task.expirationHandler = {
            work.cancel()
            finish(false)
        }
        Task { @MainActor in
            await work.value
            finish(true)
        }
    }

    /// Re-reads the server policy (`session_status.php`), then calls back. When the family's
    /// tracking was switched back on meanwhile, sharing that is on resumes (Android
    /// `refreshVisibleTrackingPolicy`).
    func refreshPolicy(_ completion: @escaping () -> Void) {
        guard let cookie = sessionStore.sessionToken else { return completion() }
        Task { @MainActor [weak self] in
            await self?.refreshServerPolicy(cookie: cookie)
            if let self, self.sessionStore.sessionToken == cookie, self.storedPolicy.canCollect,
               UIApplication.shared.applicationState == .active {
                self.restoreIfEnabled()
            }
            completion()
        }
    }

    /// The map's **Refresh** for this phone (Android `captureWakeFix`): one fresh fix, sent at
    /// once, at most every 18 seconds.
    func requestWakeFix() {
        guard !wakeRunning, wakeCapability == "silent_ready", let consent else { return }
        let now = Self.now()
        if let last = lastWakeMs, now - last < Self.wakeCooldownMs { return }
        lastWakeMs = now
        wakeRunning = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            if self.reachability.isOnline { await self.refreshServerPolicy(cookie: consent.sessionCookie) }
            guard self.canCapture(consent) else {
                self.wakeRunning = false
                return
            }
            self.captureFreshFix(timeout: 25) { fix in
                self.wakeRunning = false
                guard let fix, self.canCapture(consent) else { return }
                var row = Self.row(from: fix, clock: self.clock, moving: self.currentMode == .moving, battery: self.battery.level)
                row.priority = 1
                guard self.queue.enqueue(row, scope: consent.scope, currentScope: { self.consent?.scope }) else { return }
                self.noteGood(fix, scope: consent.scope)
                self.sendUrgent(consent, id: row.clientEventId)
            }
        }
    }

    /// Android `doStart`.
    private func startEngine() {
        guard !started, let consent else { return }
        started = true
        policy = preferences.trackingPolicy(cookie: consent.sessionCookie)
        lastGood = preferences.goodFix(scope: consent.scope)
        let support = preferences.checkInSupport(scope: consent.scope)
        serverAcceptsCheckIn = support.accepts
        checkInRefusedAt = support.refusedAtMs
        onRegistrationChanged?()
        battery.start()
        observeApp()
        clearPausedNotice()
        provider.startRelaunchServices(always: permissions.hasAlwaysLocation)
        // The first start asks for Motion & Fitness (after the location prompts, as on Android).
        motion.start()
        zones.start()
        // Sample at once from the saved policy; the server's answer can still stop it.
        if policy.canCollect { beginSampling() }
        Task { @MainActor [weak self] in
            guard let self else { return }
            if self.reachability.isOnline { await self.refreshServerPolicy(cookie: consent.sessionCookie) }
            guard self.started, self.consent?.scope == consent.scope else { return }
            self.policy = self.preferences.trackingPolicy(cookie: consent.sessionCookie)
            guard self.policy.canCollect else { return self.shutdown() }
            self.beginSampling()
            await self.checkPendingWake(consent)
            await self.refreshRegions(consent)
        }
        regionTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            guard let self, self.sampling, self.reachability.isOnline, let consent = self.consent else { return }
            Task { @MainActor in await self.refreshRegions(consent) }
        }
        signalUpload()
        onStateChanged?()
    }

    /// Sampling and the check-in timer (Android `beginSampling`).
    private func beginSampling() {
        guard !sampling, started else { return }
        sampling = true
        requireFirstFix = true
        applyMode(currentMode, force: true)
        checkInTimer?.invalidate()
        checkInTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.checkInTick() }
        let pending = pendingTrigger
        let hint = pendingHint
        pendingTrigger = .empty
        pendingHint = nil
        runTrigger(pending, hint: hint)
        onStateChanged?()
    }

    /// Stops collecting; consent and the queue stay (Android `shutdown`).
    private func shutdown() {
        guard started || sampling else { return }
        leaveLive()
        started = false
        sampling = false
        requireFirstFix = false
        provider.stop()
        provider.stopRelaunchServices()
        motion.stop()
        zones.removeAnchor()
        battery.stop()
        idleWork?.cancel()
        retryWork?.cancel()
        checkInTimer?.invalidate()
        regionTimer?.invalidate()
        checkInTimer = nil
        regionTimer = nil
        uploadTask?.cancel()
        uploadTask = nil
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        currentMode = .idle
        driving = false
        boundaryUntil = 0
        onStateChanged?()
    }

    private func observeApp() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil,
                                            queue: .main) { [weak self] _ in self?.appBecameActive() })
        observers.append(center.addObserver(forName: Reachability.changed, object: nil, queue: .main) { [weak self] _ in
            self?.networkChanged()
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil,
                                            queue: .main) { [weak self] _ in
            if self?.consent != nil { BackgroundWork.scheduleRefresh() }
        })
    }

    /// Back on screen: a fresh fix and the queue.
    private func appBecameActive() {
        guard sampling else { return }
        requireFirstFix = true
        applyMode(currentMode, force: true)
        signalUpload()
    }

    /// Android's network callback: refresh the policy, then a fresh fix or the queue.
    private func networkChanged() {
        guard reachability.isOnline, sampling, let consent else { return }
        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.refreshServerPolicy(cookie: consent.sessionCookie)
            guard self.started, self.storedPolicy.canCollect else { return }
            await self.checkPendingWake(consent)
            let interval = self.intervalFor(self.currentMode)
            if let last = self.lastLocation, Self.ageMs(last) <= interval {
                self.signalUpload()
            } else {
                self.requireFirstFix = true
                self.applyMode(self.currentMode, force: true)
            }
            self.retryAttempt = 0
            self.signalUpload()
        }
    }

    private func authorizationChanged() {
        onStateChanged?()
        onRegistrationChanged?()
        if !permissions.hasForegroundLocation {
            if started { shutdown() }
            return
        }
        if sampling {
            provider.startRelaunchServices(always: permissions.hasAlwaysLocation)
            applyMode(currentMode, force: true)
            updateSystemZones()
        } else {
            restoreIfEnabled()
        }
    }

    // MARK: Triggers

    /// A zone, driving or movement trigger: run now, or merge until sampling begins (Android `trigger`).
    private func trigger(_ event: PendingTrigger, hint: CLLocation? = nil) {
        guard started else { return }
        if sampling { return runTrigger(event, hint: hint) }
        pendingTrigger = pendingTrigger.merge(event)
        if let hint, hint.timestamp > (pendingHint?.timestamp ?? .distantPast) { pendingHint = hint }
    }

    private func runTrigger(_ event: PendingTrigger, hint: CLLocation?) {
        let now = Self.now()
        for action in event.actions() {
            switch action {
            case .boundary: captureBoundary(hint: hint)
            case .driving: movementStarted(now, driving: true)
            case .movement: movementStarted(now, driving: false)
            }
        }
    }

    /// A discrete start of movement (Android `movementStarted`).
    private func movementStarted(_ now: Int64, driving: Bool) {
        let wasIdle = currentMode == .idle
        if driving {
            recordDriving(now)
        } else {
            recordMovement(now)
        }
        if wasIdle { probeNearZone(now, coarse: false) }
    }

    /// Core Motion (Android `ActivityTransitionsReceiver`).
    private func motionSignal(_ signal: MotionActivityMonitor.Signal) {
        guard started else { return }
        switch signal {
        case .driving:
            trigger(PendingTrigger(driving: true))
        case .onFoot:
            // Walking, running or cycling: the drive is over.
            if driving {
                driving = false
                applyMode(currentMode, force: true)
            }
            trigger(PendingTrigger(movement: true))
        case .still:
            if Self.now() - lastMovementMs >= TrackingMotion.stillDebounceMs { switchToIdle() }
        }
    }

    private func significantChange(_ location: CLLocation) {
        guard started else { return }
        trigger(PendingTrigger(movement: true), hint: location)
        updateSystemZones(near: location)
    }

    private func zoneEvent(_ event: FamilyBoundaryMonitor.SystemMonitor.Event) {
        switch event {
        case .anchorExit: trigger(PendingTrigger(movement: true))
        case .zone: trigger(PendingTrigger(boundary: true))
        }
    }

    private func batteryChanged() {
        if sampling { applyMode(currentMode, force: true) }
    }

    // MARK: Modes

    private func providerState() -> LocationProvider.State {
        LocationProvider.State(moving: currentMode == .moving, driving: driving, drivingAccuracy: policy.drivingAccuracy,
                               boundaryWindow: Self.now() < boundaryUntil, live: lease.active, battery: battery.bucket,
                               precise: permissions.hasPreciseLocation)
    }

    /// Android `applyMode`.
    private func applyMode(_ mode: Mode, force: Bool = false) {
        guard sampling, currentMode != mode || force else { return }
        let changed = currentMode != mode
        if lease.active { liveSampleApplied = lease.sampleMs }
        if changed && mode == .idle { idleSince = Self.now() }
        currentMode = mode
        provider.apply(LocationProvider.settings(for: providerState()), force: force || changed)
        if mode == .idle, let last = lastLocation, LocationProvider.isFresh(last) { setIdleAnchor(last) }
        if changed && mode == .moving { zones.removeAnchor() }
    }

    /// Android `addIdleGeofence`: once per rest, with Always and a fix within 100 m.
    private func setIdleAnchor(_ location: CLLocation) {
        guard !zones.anchorSet, permissions.hasAlwaysLocation, permissions.hasPreciseLocation,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= 100 else { return }
        zones.setAnchor(lat: location.coordinate.latitude, lng: location.coordinate.longitude)
    }

    /// Android `intervalFor`. A still phone starting to move is noticed by the stream's distance
    /// filter on iOS, so the slower idle interval applies (Android needs activity recognition for it).
    private func intervalFor(_ mode: Mode) -> Int64 {
        let bucket = battery.bucket
        if lease.active { return bucket == .critical ? 30_000 : lease.sampleMs }
        if bucket != .critical {
            if Self.now() < boundaryUntil { return 4_000 }
            if mode == .moving && driving && policy.drivingAccuracy {
                return policy.drivingIntervalMs(lowPower: bucket == .low)
            }
        }
        return policy.intervalMs(moving: mode == .moving, motionAvailable: true,
                                 lowPower: bucket == .low, critical: bucket == .critical)
    }

    private func idleDelayMs() -> Int64 {
        max(TrackingMotion.idleAfterMs, 2 * intervalFor(.moving))
    }

    private func recordDriving(_ now: Int64) {
        let newTrip = !driving
        driving = true
        if newTrip && currentMode == .moving { applyMode(.moving, force: true) }
        recordMovement(now)
    }

    private func recordMovement(_ now: Int64) {
        lastMovementMs = now
        if currentMode != .moving { requireFirstFix = true }
        applyMode(.moving)
        idleWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.started else { return }
            self.switchToIdle()
        }
        idleWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(idleDelayMs())), execute: work)
    }

    private func switchToIdle() {
        idleWork?.cancel()
        driving = false
        applyMode(.idle)
    }

    // MARK: Fixes

    private func canCapture(_ consent: Preferences.TrackingConsent) -> Bool {
        self.consent?.scope == consent.scope && storedPolicy.canCollect && permissions.hasForegroundLocation
            && permissions.servicesEnabled
    }

    private func acceptsFix(_ location: CLLocation) -> Bool {
        guard sampling else { return false }
        guard consent != nil, permissions.hasForegroundLocation else {
            shutdown()
            return false
        }
        return LocationProvider.isFresh(location)
    }

    /// Android `onLocationReceived`.
    private func onLocationReceived(_ location: CLLocation) {
        guard acceptsFix(location),
              // A cached fix from before the stream (re)started is not a new position.
              location.timestamp >= provider.startedAt.addingTimeInterval(-5) else { return }
        let fixMs = fixMonotonicMs(location)
        if let last = lastFixMs, fixMs <= last { return }
        lastFixMs = fixMs
        let now = Self.now()
        if lease.givenUp(now: now) { leaveLive() }
        if currentMode == .moving && now - lastMovementMs >= idleDelayMs() { switchToIdle() }

        let accuracy = location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil
        let speed = location.speed >= 0 ? location.speed : nil
        let speedAccuracy = location.speedAccuracy >= 0 ? location.speedAccuracy : nil
        let anchor = movementAnchor
        let moved = TrackingMotion.isMovement(distanceM: anchor.map { location.distance(from: $0) },
                                              previousAccuracyM: anchor.map(\.horizontalAccuracy), accuracyM: accuracy,
                                              speedMps: speed, speedAccuracyMps: speedAccuracy)
        let vehicle = TrackingMotion.isDriving(speedMps: speed, speedAccuracyMps: speedAccuracy, accuracyM: accuracy)
        if let accuracy, accuracy <= 100, anchor == nil || moved { movementAnchor = location }
        lastLocation = location
        let consent = self.consent
        let good = accuracy.map { $0 <= goodAccuracyM } ?? false
        let previousGood = usableGood()
        if let consent { noteGood(location, scope: consent.scope) }
        if vehicle {
            recordDriving(now)
        } else if moved {
            recordMovement(now)
        }
        if !good && currentMode == .moving { probeNearZone(now, coarse: true) }
        if currentMode == .idle { setIdleAnchor(location) }
        if currentMode == .moving { rechooseZonesIfFar(location) }
        if moved && battery.bucket != .critical && nearBoundary(location) {
            captureBoundary(hint: location)
        } else if boundaryUntil != 0 && now >= boundaryUntil {
            boundaryUntil = 0
            applyMode(currentMode, force: true)
        }

        let interval = currentMode == .moving || now < boundaryUntil ? intervalFor(currentMode) : Int64(policy.idleSeconds) * 1000
        let due: Bool
        if lease.active {
            due = TrackingMotion.liveSampleGate(lastQueuedMs: lastQueuedFixMs, fixMs: fixMs, sampleMs: lease.sampleMs)
        } else if !reachability.isOnline, let lastQueued = lastQueuedFixMs, fixMs - lastQueued < Self.offlineSpacingMs {
            due = false
        } else {
            due = TrackingMotion.intervalGate(lastReportedMs: lastReportedMs, fixMs: fixMs, intervalMs: interval)
        }
        if !requireFirstFix && lastQueuedMs != nil && !due { return }
        let urgent = requireFirstFix || lastQueuedMs == nil
        requireFirstFix = false
        // A still phone's coarse fix that agrees with its last good position adds nothing: keep the
        // good pin and check in instead. Moving phones always send their fixes.
        let coarse = accuracy.map { $0 > Double(policy.targetAccuracyM) } ?? true
        let agrees = !lease.active && currentMode == .idle && now >= boundaryUntil && coarse && previousGood.map { saved in
            TrackingMotion.coarseAgrees(
                distanceM: FamilyBoundaryMonitor.distance(saved.lat, saved.lng, location.coordinate.latitude, location.coordinate.longitude),
                goodAccuracyM: saved.accuracyM, fixAccuracyM: accuracy ?? TrackingMotion.maxUploadAccuracyM)
        } == true
        if agrees, let consent, serverAcceptsCheckIn {
            lastCheckInMs = fixMs
            lastQueuedMs = now
            Task { @MainActor [weak self] in
                guard let self else { return }
                // Contact without moving the pin; when the server cannot record it, the fix goes instead.
                let recorded = await self.sendCheckIn(consent)
                // Only under the consent the fix was taken with: sharing may have been stopped
                // and switched on again while the check-in was on its way.
                if !recorded, self.consent?.scope == consent.scope {
                    self.enqueue(location, now: Self.now(), urgent: urgent)
                }
            }
        } else {
            enqueue(location, now: now, urgent: urgent)
        }
    }

    /// Android `enqueue`.
    private func enqueue(_ location: CLLocation, now: Int64, urgent: Bool = false) {
        guard let consent else { return }
        let fixMs = fixMonotonicMs(location)
        if let lastQueued = lastQueuedFixMs, fixMs <= lastQueued {
            if lease.active {
                signalLive()
            } else if urgent && fixMs == lastQueued, let id = lastQueuedEventId {
                // The same fix is already queued (a boundary hint): send that row now.
                sendUrgent(consent, id: id)
            } else if urgent {
                signalUpload()
            }
            return
        }
        lastQueuedFixMs = fixMs
        lastQueuedMs = now
        noteGood(location, scope: consent.scope)
        var row = Self.row(from: location, clock: clock, moving: currentMode == .moving, battery: battery.level)
        row.priority = urgent ? 1 : 0
        lastQueuedEventId = row.clientEventId
        if queue.enqueue(row, scope: consent.scope, currentScope: { self.consent?.scope }) {
            if lease.active {
                // The live loop sends every new fix at once.
                signalLive()
            } else if urgent && reachability.isOnline {
                sendUrgent(consent, id: row.clientEventId)
            } else {
                signalUpload()
            }
        } else if lastQueuedFixMs == fixMs {
            lastQueuedMs = nil
        }
    }

    /// A Core Location fix as a queue row (Android `TrackingFix.asQueueEntry`).
    static func row(from location: CLLocation, clock: TrackingClock, moving: Bool, battery: Int?) -> QueuedLocation {
        let wallMs = Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded())
        return QueuedLocation(
            lat: location.coordinate.latitude,
            lng: location.coordinate.longitude,
            accuracy: location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil,
            altitude: location.verticalAccuracy > 0 ? location.altitude : nil,
            bearing: location.course >= 0 ? location.course : nil,
            speed: location.speed >= 0 ? location.speed : nil,
            speedKmh: location.speed >= 0 ? location.speed * 3.6 : nil,
            isMoving: moving,
            batteryLevel: battery,
            timestamp: clock.capture(fixWallMs: wallMs))
    }

    // MARK: Zones

    private func nearBoundary(_ location: CLLocation) -> Bool {
        FamilyBoundaryMonitor.nearBoundary(regions, lat: location.coordinate.latitude, lng: location.coordinate.longitude,
                                           accuracyM: max(0, location.horizontalAccuracy))
    }

    /// Leaving or arriving near a saved zone: open the 40-second precise window when the last good
    /// position is inside or within 300 m of a zone (Android `probeNearZone`).
    private func probeNearZone(_ now: Int64, coarse: Bool) {
        guard sampling, battery.bucket != .critical else { return }
        if coarse && now - lastCoarseProbe < Self.coarseProbeSpacingMs { return }
        if !coarse && now - lastZoneProbe < Self.zoneProbeSpacingMs { return }
        guard let good = usableGood(),
              FamilyBoundaryMonitor.within(regions, lat: good.lat, lng: good.lng, metres: Self.nearZoneM + good.accuracyM) else { return }
        if coarse { lastCoarseProbe = now } else { lastZoneProbe = now }
        captureBoundary(hint: nil)
    }

    /// Android `captureBoundary`: precise fixes for 40 seconds, the first good one sent urgently.
    private func captureBoundary(hint: CLLocation?) {
        guard let consent, canCapture(consent) else { return }
        let now = Self.now()
        let wasActive = now < boundaryUntil
        boundaryUntil = now + Self.boundaryWindowMs
        guard sampling, now - lastBoundaryProbe >= 25_000, !boundaryProbeRunning else { return }
        lastBoundaryProbe = now
        if let hint, LocationProvider.isFresh(hint), Self.ageMs(hint) < 10_000, hint.horizontalAccuracy <= preciseTarget {
            enqueue(hint, now: now, urgent: true)
        }
        if !wasActive { applyMode(currentMode, force: true) }
        boundaryProbeRunning = true
        captureFreshFix(timeout: 20) { [weak self] fix in
            guard let self else { return }
            self.boundaryProbeRunning = false
            if let fix, self.canCapture(consent) { self.enqueue(fix, now: Self.now(), urgent: true) }
        }
    }

    /// The family's zones from `monitor_regions.php`, for the distance checks (Android
    /// `FamilyBoundaryMonitor.refresh`). Phase 5d registers the nearest with the system.
    @MainActor
    private func refreshRegions(_ consent: Preferences.TrackingConsent) async {
        let now = Self.now()
        guard now >= nextRegionSync else { return }
        nextRegionSync = now + 30_000
        let reply = await transport.monitorRegions(cookie: consent.sessionCookie)
        guard self.consent?.scope == consent.scope, let reply else { return }
        if reply.code == 401 || reply.code == 403 {
            regions = []
            return
        }
        guard reply.success, let rows = reply.data?["regions"] as? [Any] else { return }
        regions = FamilyBoundaryMonitor.parseRegions(rows)
        regionsKnown = true
        nextRegionSync = now + Self.regionSyncMs
        updateSystemZones()
    }

    /// Registers the 19 zones nearest to `location` (or the last position) with the system, when
    /// Always and Precise Location allow zone monitoring; otherwise removes them.
    private func updateSystemZones(near location: CLLocation? = nil) {
        guard let consent else { return }
        guard permissions.hasAlwaysLocation, permissions.hasPreciseLocation else {
            if preferences.zoneSignature != nil || zones.anchorSet { zones.removeAll() }
            return
        }
        guard regionsKnown else { return }
        let at = location ?? lastLocation
        let chosen = FamilyBoundaryMonitor.systemZones(regions, lat: at?.coordinate.latitude, lng: at?.coordinate.longitude)
        zones.setZones(chosen, scope: consent.scope,
                       position: at.map { (lat: $0.coordinate.latitude, lng: $0.coordinate.longitude) })
        zonesChosenAt = at
        zonesReach = at.map { place in
            chosen.map { $0.boundaryDistance(lat: place.coordinate.latitude, lng: place.coordinate.longitude) }.max() ?? 0
        } ?? 0
    }

    /// With more zones than the system watches, choose again once the phone has travelled half way
    /// to the farthest chosen edge.
    private func rechooseZonesIfFar(_ location: CLLocation) {
        guard regions.count > FamilyBoundaryMonitor.systemZoneLimit else { return }
        guard let chosenAt = zonesChosenAt else { return updateSystemZones(near: location) }
        if location.distance(from: chosenAt) > max(500, zonesReach / 2) { updateSystemZones(near: location) }
    }

    // MARK: Check-ins

    private var lastReportedMs: Int64? {
        [lastQueuedFixMs, lastCheckInMs].compactMap { $0 }.max()
    }

    /// Every minute while sampling (Android's check-in alarm): close an ended zone window, go idle
    /// after a still spell, and when the idle interval is due, one balanced fix or a check-in.
    private func checkInTick() {
        guard sampling, let consent, canCapture(consent) else { return signalUpload() }
        let now = Self.now()
        if boundaryUntil != 0 && now >= boundaryUntil {
            boundaryUntil = 0
            applyMode(currentMode, force: true)
        }
        if currentMode == .moving && now - lastMovementMs >= idleDelayMs() { switchToIdle() }
        guard !lease.active, !checkInRunning,
              TrackingMotion.intervalGate(lastReportedMs: lastReportedMs, fixMs: now, intervalMs: Int64(policy.idleSeconds) * 1000) else {
            return signalUpload()
        }
        Task { @MainActor [weak self] in await self?.checkInIfDue(consent) }
    }

    /// One balanced fix when the idle interval is due, or a position-less check-in when none comes.
    @MainActor
    private func checkInIfDue(_ consent: Preferences.TrackingConsent) async {
        guard sampling, !checkInRunning,
              TrackingMotion.intervalGate(lastReportedMs: lastReportedMs, fixMs: Self.now(),
                                          intervalMs: Int64(policy.idleSeconds) * 1000) else { return }
        checkInRunning = true
        let background = BackgroundWork.begin("relatives-check-in")
        defer {
            checkInRunning = false
            BackgroundWork.end(background)
        }
        let fix: CLLocation? = await withCheckedContinuation { continuation in
            provider.freshFix(since: Date(), timeout: 15, precise: false, target: nil) { continuation.resume(returning: $0) }
        }
        guard canCapture(consent) else { return }
        if let fix {
            onLocationReceived(fix)
        } else {
            _ = await sendCheckIn(consent)
        }
    }

    /// Position-less check-in, one retry; false when the server cannot record it.
    @MainActor
    private func sendCheckIn(_ consent: Preferences.TrackingConsent) async -> Bool {
        guard serverAcceptsCheckIn, reachability.isOnline, let uploader = uploader() else { return false }
        for timeout in [8.0, 15.0] {
            switch await uploader.checkIn(consent, timeout: timeout) {
            case .done:
                lastCheckInMs = Self.now()
                lastQueuedMs = Self.now()
                return true
            case .unsupported:
                checkInRefused()
                return false
            case .notOwner, .blocked:
                return false
            case .failed:
                if !reachability.isOnline { return false }
            }
        }
        return false
    }

    private func checkInAccepted() {
        guard !serverAcceptsCheckIn else { return }
        // A server that refused check-ins is not asked again for a day.
        if checkInRefusedAt != 0 && abs(TrackingClock.wallMs() - checkInRefusedAt) < Self.checkInRefusalMs { return }
        guard let scope = consent?.scope else { return }
        serverAcceptsCheckIn = true
        checkInRefusedAt = 0
        preferences.saveCheckInSupport(scope: scope, accepts: true, refusedAtMs: 0)
    }

    private func checkInRefused() {
        serverAcceptsCheckIn = false
        checkInRefusedAt = TrackingClock.wallMs()
        guard let scope = consent?.scope else { return }
        preferences.saveCheckInSupport(scope: scope, accepts: false, refusedAtMs: checkInRefusedAt)
    }

    // MARK: Good position

    private var goodAccuracyM: Double { Double(min(60, policy.targetAccuracyM)) }
    private var preciseTarget: Double { Double(min(40, policy.targetAccuracyM)) }

    /// The last good position, when it can still speak for this phone (Android `usableGood`).
    private func usableGood() -> TrackingMotion.GoodFix? {
        guard let good = lastGood, permissions.hasPreciseLocation,
              abs(clock.now() - good.capturedAtMs) <= 2 * Int64(policy.idleSeconds) * 1000 else { return nil }
        return good
    }

    private func noteGood(_ location: CLLocation, scope: String) {
        guard location.horizontalAccuracy >= 0, location.horizontalAccuracy <= goodAccuracyM else { return }
        let captured = clock.capture(fixWallMs: Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded()))
        // A saved time ahead of the clock (taken before the clock was synced) does not block newer fixes.
        if let previous = lastGood?.capturedAtMs, previous <= clock.now(), captured <= previous { return }
        let good = TrackingMotion.GoodFix(lat: location.coordinate.latitude, lng: location.coordinate.longitude,
                                          accuracyM: location.horizontalAccuracy, capturedAtMs: captured)
        lastGood = good
        // Saved for restarts at most once a minute.
        let now = Self.now()
        guard now - lastGoodSaved >= 60_000 else { return }
        lastGoodSaved = now
        preferences.saveGoodFix(good, scope: scope)
    }

    // MARK: Uploads

    /// One fresh fix: precise towards `preciseTarget` when allowed, otherwise balanced
    /// (Android `captureFreshFix`).
    private func captureFreshFix(timeout: TimeInterval, _ completion: @escaping (CLLocation?) -> Void) {
        let precise = battery.bucket != .critical && permissions.hasPreciseLocation
        provider.freshFix(since: Date(), timeout: timeout, precise: precise, target: precise ? preciseTarget : nil,
                          completion: completion)
    }

    /// One immediate send, one retry with a longer limit, then the routine drain.
    private func sendUrgent(_ consent: Preferences.TrackingConsent, id: String) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            let background = BackgroundWork.begin("relatives-upload")
            defer { BackgroundWork.end(background) }
            if self.reachability.isOnline, let uploader = self.uploader() {
                let first = await uploader.upload(consent, mode: .byId(id))
                if first.result == .retry && self.reachability.isOnline {
                    _ = await uploader.upload(consent, mode: .byId(id), timeout: 15)
                }
            }
            self.signalUpload()
        }
    }

    /// The routine drain, two seconds after the latest signal (Android's upload channel).
    private func signalUpload() {
        guard uploadTask == nil else {
            uploadPending = true
            return
        }
        uploadTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard let self, !Task.isCancelled else { return }
            await self.drain()
            self.uploadTask = nil
            if self.uploadPending {
                self.uploadPending = false
                self.signalUpload()
            }
        }
    }

    /// Android `LocationUploadWorker.doWork`: up to three batches, then a retry with back-off when
    /// rows are left. Offline, the network's return signals again.
    @MainActor
    private func drain() async {
        // While live, the live loop sends every row itself, newest first.
        guard !lease.active, let consent, reachability.isOnline, let uploader = uploader() else { return }
        let background = BackgroundWork.begin("relatives-upload")
        defer { BackgroundWork.end(background) }
        queue.deleteOlderThan(clock.now() - LocationQueue.maxAgeMs)
        for _ in 0..<3 {
            switch await uploader.upload(consent).result {
            case .empty, .blocked:
                retryAttempt = 0
                return
            case .retry:
                return scheduleRetry()
            case .sent:
                retryAttempt = 0
                if queue.unsentCount(scope: consent.scope) == 0 { return }
            }
        }
        if queue.unsentCount(scope: consent.scope) > 0 { scheduleRetry() }
    }

    /// WorkManager's back-off: 30 seconds, doubling, at most 15 minutes, while the app runs.
    /// Phase 5d adds a background task for the queue.
    private func scheduleRetry() {
        retryWork?.cancel()
        let delay = min(30 * pow(2, Double(retryAttempt)), 900)
        retryAttempt += 1
        let work = DispatchWorkItem { [weak self] in self?.signalUpload() }
        retryWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    // MARK: Server policy

    /// Android `refreshServerPolicy`.
    @MainActor
    private func refreshServerPolicy(cookie: String) async {
        guard let reply = await transport.policy(cookie: cookie), sessionStore.sessionToken == cookie else { return }
        if reply.code == 401 { return signInRequired() }
        guard reply.success, let data = reply.data else { return }
        applyServerPolicy(cookie: cookie, json: data.object("tracking_policy") ?? data, reply: reply)
        if data.keys.contains("live_session"), liveConsent(cookie: cookie) != nil {
            actOnLive(lease.fromStatus(sentAt: reply.sentAt, lease: LeaseInfo.from(data.object("live_session"))))
        }
    }

    /// Android `policyChanged`.
    private func policyChanged(_ current: TrackingPolicy) {
        policy = current
        if !current.canCollect && started {
            if let consent { queue.deleteScope(consent.scope) }
            regions = []
            regionsKnown = false
            zones.removeAll()
            shutdown()
        } else if sampling {
            applyMode(currentMode, force: true)
        }
    }

    // MARK: Helpers

    private func clearPausedNotice() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.pausedNoticeId])
        center.removeDeliveredNotifications(withIdentifiers: [Self.pausedNoticeId])
    }

    static func now() -> Int64 { TrackingClock.monotonicMs() }

    static func ageMs(_ location: CLLocation) -> Int64 {
        Int64((Date().timeIntervalSince(location.timestamp) * 1000).rounded())
    }

    private func fixMonotonicMs(_ location: CLLocation) -> Int64 {
        clock.monotonicTime(ofFixAt: Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded()))
    }

    /// The moment this boot started on the wall clock; a saved clock anchor is only valid within
    /// the same boot.
    static func bootAtMs() -> Int64 {
        TrackingClock.wallMs() - TrackingClock.monotonicMs()
    }
}

extension TrackingEngine: UploadReplyHandler {
    /// Android `signInRequired`: sharing stops and the native session is forgotten. The web view
    /// shows the sign-in page on its next load.
    func signInRequired() {
        stop()
        sessionStore.sessionToken = nil
        preferences.clearSession()
    }

    /// Android `accountSharingDisabled`.
    func accountSharingDisabled(cookie: String) {
        guard sessionStore.sessionToken == cookie else { return }
        preferences.saveTrackingPolicy(cookie: cookie, json: ["location_sharing": false])
        stop()
    }

    /// Android `applyServerPolicy`: moves the clock, saves a changed policy, and stops when the
    /// account no longer shares.
    func applyServerPolicy(cookie: String, json: [String: Any], reply: TrackingTransport.Reply?) {
        guard sessionStore.sessionToken == cookie else { return }
        if let serverMs = json.number("server_time_ms") {
            let moved: Bool
            if let reply, reply.receivedAt > 0 {
                moved = clock.observe(serverMs: serverMs, sentMonotonic: reply.sentAt, receivedMonotonic: reply.receivedAt)
            } else {
                clock.sync(epochMs: serverMs)
                moved = true
            }
            if moved, let anchor = clock.anchor {
                preferences.saveClockAnchor(anchor, bootAtMs: Self.bootAtMs())
            }
        }
        let previous = preferences.trackingPolicy(cookie: cookie)
        if TrackingPolicy.from(json) != previous {
            preferences.saveTrackingPolicy(cookie: cookie, json: json)
        }
        let current = preferences.trackingPolicy(cookie: cookie)
        if !current.accountAllowsSharing {
            accountSharingDisabled(cookie: cookie)
            return
        }
        if previous != current {
            onRegistrationChanged?()
            policyChanged(current)
            onStateChanged?()
        }
    }

    /// `pending_wake` in an upload reply (Android `FamilyWake.pending`).
    func pendingWake(_ json: [String: Any]?, consent: Preferences.TrackingConsent) {
        guard let request = FamilyWake.request(inPending: json) else { return }
        _ = startFamilyWake(FamilyWake(id: request.id, scope: consent.scope, expiresAtMs: request.expiresAtMs))
    }

    /// Every successful upload reply reports the family session (Android `applyLiveReply`). A
    /// server that reports `family_live` also takes position-less check-ins.
    func uploadReplied(cookie: String, live: LiveReply) {
        guard sessionStore.sessionToken == cookie else { return }
        if live.hasFamilyKey { checkInAccepted() }
        guard liveConsent(cookie: cookie) != nil else { return }
        actOnLive(lease.fromReply(live))
    }
}

// MARK: - Family live

extension TrackingEngine {
    /// The consent live sessions run under: sharing running and allowed (Android `liveConsent`).
    private func liveConsent(cookie: String? = nil) -> Preferences.TrackingConsent? {
        guard let consent, cookie == nil || consent.sessionCookie == cookie, started, canCapture(consent) else { return nil }
        return consent
    }

    /// Join or re-check the family live session (Android `joinFamilyLive`). With `sessionId` (a
    /// start push) the phone enters live at once on a short provisional lease that the first upload
    /// reply confirms; without it the session is read from `session_status.php`. False when sharing
    /// cannot run now.
    @discardableResult
    func joinFamilyLive(sessionId: String? = nil) -> Bool {
        guard let consent, wakeCapability == "silent_ready" else { return false }
        if !started && (UIApplication.shared.applicationState == .active || permissions.hasAlwaysLocation) {
            restoreIfEnabled()
        }
        guard started else { return false }
        if let sessionId, LeaseInfo.isSessionId(sessionId) {
            if liveConsent() != nil { actOnLive(lease.fromPush(sessionId)) }
        } else {
            Task { @MainActor [weak self] in await self?.refreshServerPolicy(cookie: consent.sessionCookie) }
        }
        return true
    }

    /// Android `actOnLive`.
    private func actOnLive(_ decision: LiveLease.Decision) {
        switch decision {
        case .join, .switchSession:
            enterLive()
        case .renew:
            if sampling && lease.sampleMs != liveSampleApplied { applyMode(currentMode, force: true) }
        case .refused:
            if sampling && lease.sampleMs != liveSampleApplied { applyMode(currentMode, force: true) }
            // The server bound this installation to another sign-in; register the push token again
            // once so the next invitation rebinds it to the current one.
            if let id = lease.id, refusedSession != id {
                refusedSession = id
                preferences.forgetPushRegistration()
                onRegistrationChanged?()
            }
        case .end:
            leaveLive()
        case .checkStatus:
            requestLiveStatus(rateLimited: true)
        case .noChange:
            break
        }
    }

    /// Reads `session_status.php` once; its answer joins, renews or ends the session.
    private func requestLiveStatus(rateLimited: Bool) {
        guard !liveStatusRunning, reachability.isOnline, let consent = liveConsent() else { return }
        let now = Self.now()
        if rateLimited && now - lastLiveStatusCheck < 30_000 { return }
        lastLiveStatusCheck = now
        liveStatusRunning = true
        Task { @MainActor [weak self] in
            await self?.refreshServerPolicy(cookie: consent.sessionCookie)
            self?.liveStatusRunning = false
        }
    }

    private func enterLive() {
        guard started, lease.active else { return }
        joinPromptCleared = false
        clearLiveNotice()
        if sampling {
            requireFirstFix = true
            applyMode(currentMode, force: true)
        }
        if liveLoop == nil {
            liveLoop = Task { @MainActor [weak self] in await self?.runLiveLoop() }
        }
        signalLive()
        onStateChanged?()
    }

    /// The one way out of live: session ended, gave up, or capture no longer allowed.
    private func leaveLive() {
        let wasLive = lease.active || liveLoop != nil
        lease.clear()
        let loop = liveLoop
        liveLoop = nil
        loop?.cancel()
        signalLive()
        guard wasLive else { return }
        if sampling { applyMode(currentMode, force: true) }
        signalUpload()
        onStateChanged?()
    }

    /// Android `runLiveLoop`: send each new fix at once with the check-in (newest first when a
    /// backlog exists), check in at least every 15 s, back off 1, 2, 4 and 8 s after failures, and
    /// give up only after the lease plus two minutes without any successful answer. The location
    /// session keeps the app running in the background meanwhile.
    @MainActor
    private func runLiveLoop() async {
        var failures = 0
        var lastAccepted = Int64.min / 2
        var lastBacklog = Int64.min / 2
        let background = BackgroundWork.begin("relatives-live")
        defer { BackgroundWork.end(background) }
        while !Task.isCancelled {
            let now = Self.now()
            guard let id = lease.id else { return }
            if lease.givenUp(now: now) { return leaveLive() }
            guard let consent = self.consent, canCapture(consent) else { return leaveLive() }
            var backoffMs: Int64 = 0
            if reachability.isOnline, let uploader = uploader() {
                let unsent = queue.unsentCount(scope: consent.scope)
                if unsent > 0 || now - lastAccepted >= Self.liveEmptyPulseMs {
                    let mode: UploadMode = unsent <= Self.liveBatch ? .all(limit: Self.liveBatch) : .newest
                    let outcome = await uploader.upload(consent, mode: mode, liveSessionId: id, timeout: 12)
                    if Task.isCancelled { return }
                    if outcome.live != nil {
                        failures = 0
                        lastAccepted = Self.now()
                        if !joinPromptCleared {
                            // The server confirmed this phone: any "open to join" notice is stale.
                            clearLiveNotice()
                            joinPromptCleared = true
                        }
                        if unsent > Self.liveBatch, let current = lease.id, lastAccepted - lastBacklog >= Self.liveBacklogEveryMs {
                            lastBacklog = lastAccepted
                            _ = await uploader.upload(consent, mode: .all(limit: Self.liveBatch), liveSessionId: current, timeout: 15)
                            if Task.isCancelled { return }
                        }
                    } else if outcome.result != .blocked {
                        backoffMs = 1_000 << Int64(min(failures, 3))
                        failures += 1
                    }
                }
            }
            // After a failure wait out the back-off even if new fixes arrive; otherwise wake on a new fix.
            if backoffMs > 0 {
                try? await Task.sleep(nanoseconds: UInt64(backoffMs) * 1_000_000)
            } else {
                await waitForLiveSignal(timeoutMs: 5_000)
            }
        }
    }

    private func signalLive() {
        if let waiter = liveWaiter {
            liveWaiter = nil
            waiter.resume()
        } else {
            liveSignalPending = true
        }
    }

    @MainActor
    private func waitForLiveSignal(timeoutMs: Int) async {
        if liveSignalPending {
            liveSignalPending = false
            return
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            // A loop that was replaced must not strand another loop's waiter.
            liveWaiter?.resume()
            liveWaiter = continuation
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [weak self] in
                guard let self, let waiter = self.liveWaiter else { return }
                self.liveWaiter = nil
                waiter.resume()
            }
        }
    }

    /// "Family tracking is live · Open Relatives to join", for up to 5 minutes (Android's join prompt).
    private func showLiveNotice() {
        let content = UNMutableNotificationContent()
        content.title = String(localized: "Family tracking is live")
        content.body = String(localized: "Open Relatives to join")
        content.userInfo = ["action_url": "/tracking/app/"]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: Self.liveNoticeId, content: content, trigger: nil))
        DispatchQueue.main.asyncAfter(deadline: .now() + 5 * 60) { [weak self] in self?.clearLiveNotice() }
    }

    private func clearLiveNotice() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.liveNoticeId])
    }

    /// A `family_live_start` push (`RelativesFirebaseService.handleFamilyLive`). False when the
    /// push was not for this phone, so nothing was started.
    @discardableResult
    func receiveLivePush(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let session = FamilyWake.liveSession(inPush: userInfo, installationId: sessionStore.installationId),
              consent != nil, wakeCapability == "silent_ready" else { return false }
        let running = started
        let starting = joinFamilyLive(sessionId: session.id)
        if starting && running { return true }
        if !starting {
            sendWakeReceipt(id: session.id, state: "open_required",
                            expiresAtMs: max(session.expiresAtMs, clock.now() + 60_000), live: true)
        }
        // After a cold start the notice goes once the server confirms the phone.
        showLiveNotice()
        return true
    }
}

// MARK: - Wake

extension TrackingEngine {
    /// A `wake_tracking` push (Android `FamilyWake.receive`). `completion` runs when the capture
    /// ended, so iOS keeps the app running for it.
    func receiveWakePush(_ userInfo: [AnyHashable: Any], completion: @escaping () -> Void) {
        guard let request = FamilyWake.request(inPush: userInfo, installationId: sessionStore.installationId) else {
            return completion()
        }
        guard let consent, wakeCapability == "silent_ready" else {
            sendWakeReceipt(id: request.id, state: consent == nil ? "paused" : wakeCapability, expiresAtMs: request.expiresAtMs)
            return completion()
        }
        let wake = FamilyWake(id: request.id, scope: consent.scope, expiresAtMs: request.expiresAtMs)
        if !startFamilyWake(wake, completion: completion) {
            sendWakeReceipt(id: request.id, state: "open_required", expiresAtMs: request.expiresAtMs)
            completion()
        }
    }

    /// Android `startFamilyWake`: false when sharing cannot run now (While Using with the app in the
    /// background, or no consent for this scope).
    @discardableResult
    func startFamilyWake(_ wake: FamilyWake, completion: (() -> Void)? = nil) -> Bool {
        guard consent?.scope == wake.scope else { return false }
        if !started && (UIApplication.shared.applicationState == .active || permissions.hasAlwaysLocation) {
            restoreIfEnabled()
        }
        guard started else { return false }
        captureFamilyWake(wake, completion: completion)
        return true
    }

    /// Android `checkPendingWake`: a request that waited while the phone was offline or asleep.
    @MainActor
    func checkPendingWake(_ consent: Preferences.TrackingConsent) async {
        guard canCapture(consent), reachability.isOnline,
              let reply = await transport.pendingWake(cookie: consent.sessionCookie, deviceId: sessionStore.installationId),
              reply.success, canCapture(consent) else { return }
        pendingWake(reply.data, consent: consent)
    }

    /// Android `captureFamilyWake`: acknowledge, capture inside the server's window (a fresh fix
    /// taken after the request counts), upload with `wake_request_id`; or report why not.
    private func captureFamilyWake(_ wake: FamilyWake, completion: (() -> Void)?) {
        guard let consent, consent.scope == wake.scope, lastFamilyWakeId != wake.id else {
            completion?()
            return
        }
        lastFamilyWakeId = wake.id
        lastWakeMs = Self.now()
        Task { @MainActor [weak self] in
            defer { completion?() }
            guard let self else { return }
            let background = BackgroundWork.begin("relatives-wake")
            defer { BackgroundWork.end(background) }
            let cookie = consent.sessionCookie
            guard self.canCapture(consent) else {
                let capability = self.wakeCapability
                _ = await self.acknowledge(cookie: cookie, id: wake.id, state: capability == "silent_ready" ? "paused" : capability)
                return
            }
            var acknowledgement = await self.acknowledge(cookie: cookie, id: wake.id, state: "received")
            if (acknowledgement == nil || acknowledgement!.code >= 500) && self.canCapture(consent) {
                try? await Task.sleep(nanoseconds: 500_000_000)
                acknowledgement = await self.acknowledge(cookie: cookie, id: wake.id, state: "received")
            }
            guard let data = acknowledgement?.data else {
                if acknowledgement == nil || acknowledgement!.code >= 500 { self.lastFamilyWakeId = nil }
                return
            }
            guard data.flag("acquire") == true, self.canCapture(consent),
                  let remaining = data.number("remaining_ms"), let issued = data.number("issued_at_ms") else { return }
            let serverNow = data.number("server_time_ms") ?? (wake.expiresAtMs - remaining)
            let received = Self.now()
            self.clock.sync(epochMs: serverNow, monotonicMs: received)
            let deadline = FamilyWake.deadline(remainingMs: remaining, now: received)
            let issuedAt = received - clamp(serverNow - issued, 0, 60_000)
            let ready = self.lastLocation.flatMap { fix -> CLLocation? in
                self.fixMonotonicMs(fix) >= issuedAt && LocationProvider.isFresh(fix)
                    && fix.horizontalAccuracy <= self.preciseTarget ? fix : nil
            }
            var found = ready
            if found == nil {
                let budget = min(deadline, received + 25_000) - received
                found = await self.freshFix(since: Date(timeIntervalSinceNow: -Double(received - issuedAt) / 1000),
                                            timeoutMs: budget)
            }
            guard let fix = found, self.canCapture(consent) else {
                _ = await self.acknowledge(cookie: cookie, id: wake.id, state: found == nil ? "no_fix" : "paused")
                return
            }
            let captureMs = serverNow + self.fixMonotonicMs(fix) - received
            guard deadline - Self.now() > 0 else { return }
            await self.persistWakeFix(fix, consent: consent, recordedMs: captureMs, wakeId: wake.id,
                                      expiresMs: serverNow + (deadline - received))
        }
    }

    /// Queues the Wake fix as an urgent row and sends it at once (Android `persistWakeFix`).
    @MainActor
    private func persistWakeFix(_ fix: CLLocation, consent: Preferences.TrackingConsent, recordedMs: Int64,
                                wakeId: String, expiresMs: Int64) async {
        var row = Self.row(from: fix, clock: clock, moving: currentMode == .moving, battery: battery.level)
        row.timestamp = recordedMs
        row.priority = 1
        row.wakeRequestId = wakeId
        row.wakeDeadlineMs = expiresMs
        guard queue.enqueue(row, scope: consent.scope, currentScope: { self.consent?.scope }) else { return }
        noteGood(fix, scope: consent.scope)
        if lease.active {
            signalLive()
        } else if let uploader = uploader() {
            _ = await uploader.upload(consent, mode: .byId(row.clientEventId))
            signalUpload()
        }
    }

    /// One fresh fix taken after `since`, precise towards `preciseTarget` when allowed.
    @MainActor
    private func freshFix(since: Date, timeoutMs: Int64) async -> CLLocation? {
        guard timeoutMs > 0 else { return nil }
        let precise = battery.bucket != .critical && permissions.hasPreciseLocation
        return await withCheckedContinuation { continuation in
            provider.freshFix(since: since, timeout: Double(timeoutMs) / 1000, precise: precise,
                              target: precise ? preciseTarget : nil) { continuation.resume(returning: $0) }
        }
    }

    /// `wake_ack.php` (Android `FamilyWake.acknowledge`).
    @MainActor
    private func acknowledge(cookie: String, id: String, state: String) async -> TrackingTransport.Reply? {
        guard sessionStore.sessionToken == cookie else { return nil }
        return try? await transport.call("wake_ack.php", cookie: cookie,
                                         body: ["request_id": id, "device_id": sessionStore.installationId, "state": state])
    }

    /// Android `WakeReceiptWorker`: reports why a Wake (or, with `live`, a live start) could not
    /// be answered, retrying twice while the request lasts and the sign-in is the same.
    private func sendWakeReceipt(id: String, state: String, expiresAtMs: Int64, live: Bool = false) {
        guard let cookie = sessionStore.sessionToken else { return }
        let binding = sessionStore.sessionBinding
        Task { @MainActor [weak self] in
            let background = BackgroundWork.begin("relatives-wake-receipt")
            defer { BackgroundWork.end(background) }
            for attempt in 0..<3 {
                guard let self, self.sessionStore.sessionBinding == binding else { return }
                let reply: TrackingTransport.Reply?
                if live {
                    reply = try? await self.transport.call("live_session.php", cookie: cookie, body: [
                        "action": state, "session_id": id, "device_id": self.sessionStore.installationId,
                    ])
                } else {
                    reply = await self.acknowledge(cookie: cookie, id: id, state: state)
                }
                guard reply == nil || reply!.code >= 500, attempt < 2, self.clock.now() < expiresAtMs else { return }
                try? await Task.sleep(nanoseconds: UInt64(10 << attempt) * 1_000_000_000)
            }
        }
    }
}
