import CoreMotion

/// Core Motion activity: walking, driving, standing still. Port of `ActivityTransitionsReceiver.kt`
/// (Play services activity recognition).
///
/// Updates arrive only while the app runs; they cannot wake it. The first start asks for Motion &
/// Fitness. Without it, sharing still works from speed and distance on each fix.
final class MotionActivityMonitor {
    enum Signal: Equatable {
        /// In a vehicle (Android `IN_VEHICLE`).
        case driving
        /// Walking, running or cycling (Android `ON_FOOT`, `WALKING`, `RUNNING`, `ON_BICYCLE`).
        case onFoot
        /// Still (Android `STILL`).
        case still
    }

    /// Called on the main thread.
    var onSignal: ((Signal) -> Void)?

    private let manager = CMMotionActivityManager()
    private(set) var running = false
    private var last: Signal?

    static var available: Bool { CMMotionActivityManager.isActivityAvailable() }

    /// Motion & Fitness was not refused.
    static var allowed: Bool {
        let status = CMMotionActivityManager.authorizationStatus()
        return status != .denied && status != .restricted
    }

    /// Android's transition types, from one Core Motion activity. Low-confidence activities are
    /// ignored. Core Motion reports live, so Android's check on late transitions is not needed.
    static func signal(automotive: Bool, walking: Bool, running: Bool, cycling: Bool, stationary: Bool,
                       confidence: CMMotionActivityConfidence) -> Signal? {
        guard confidence != .low else { return nil }
        if automotive { return .driving }
        if walking || running || cycling { return .onFoot }
        if stationary { return .still }
        return nil
    }

    func start() {
        guard !running, Self.available, Self.allowed else { return }
        running = true
        manager.startActivityUpdates(to: .main) { [weak self] activity in
            guard let self, let activity,
                  let signal = Self.signal(automotive: activity.automotive, walking: activity.walking,
                                           running: activity.running, cycling: activity.cycling,
                                           stationary: activity.stationary, confidence: activity.confidence) else { return }
            // Android reports transitions, not every sample.
            guard signal != self.last else { return }
            self.last = signal
            self.onSignal?(signal)
        }
    }

    func stop() {
        guard running else { return }
        manager.stopActivityUpdates()
        running = false
        last = nil
    }
}
