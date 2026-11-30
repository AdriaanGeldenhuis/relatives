import BackgroundTasks
import UIKit

/// Work while the app is not on screen. Stands in for Android's WorkManager workers and the
/// restart worker: a background refresh task (iOS picks the time, about every 15 minutes at best)
/// drains the queue and checks in, and short background tasks let an upload that started finish
/// before iOS suspends the app.
enum BackgroundWork {
    /// Listed under `BGTaskSchedulerPermittedIdentifiers` in Info.plist.
    static let refreshId = "za.co.relatives.app.refresh"
    /// The earliest start of the next refresh.
    static let refreshInterval: TimeInterval = 15 * 60

    /// Registers the refresh handler. Must run before launch finishes.
    static func register(_ handler: @escaping (BGAppRefreshTask) -> Void) {
        _ = BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshId, using: nil) { task in
            guard let refresh = task as? BGAppRefreshTask else { return task.setTaskCompleted(success: false) }
            DispatchQueue.main.async { handler(refresh) }
        }
    }

    /// Asks iOS for a refresh after `refreshInterval`. Background App Refresh off or Low Power
    /// Mode means it never comes.
    static func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshId)
        request.earliestBeginDate = Date(timeIntervalSinceNow: refreshInterval)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func cancelRefresh() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: refreshId)
    }

    /// Keeps the app running while `name` finishes, within the time iOS grants. Pair with `end`.
    static func begin(_ name: String) -> UIBackgroundTaskIdentifier {
        let task = TaskBox()
        task.id = UIApplication.shared.beginBackgroundTask(withName: name) {
            // Time is up: iOS requires the task to end now.
            UIApplication.shared.endBackgroundTask(task.id)
        }
        return task.id
    }

    /// Lets the expiration handler see the identifier it ends.
    private final class TaskBox {
        var id = UIBackgroundTaskIdentifier.invalid
    }

    static func end(_ id: UIBackgroundTaskIdentifier) {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
    }

    /// Whether Background App Refresh is available to the app (Settings, Low Power Mode).
    static var refreshAvailable: Bool {
        UIApplication.shared.backgroundRefreshStatus == .available
    }
}

/// Runs its action at most once, from any thread: for completion handlers iOS requires exactly
/// once (a background push, a refresh task) when both the work and a deadline can reach them.
final class RunOnce<Value> {
    private let lock = NSLock()
    private var action: ((Value) -> Void)?

    init(_ action: @escaping (Value) -> Void) {
        self.action = action
    }

    func callAsFunction(_ value: Value) {
        lock.lock()
        let pending = action
        action = nil
        lock.unlock()
        pending?(value)
    }
}
