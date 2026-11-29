import UIKit

/// Battery level as the engine uses it (Android `getBatteryBucket`). Low Power Mode alone does not
/// slow sharing, matching Android 1.9.6; only the level does.
final class BatteryMonitor {
    enum Bucket: Equatable { case normal, low, critical }

    /// Called on the main thread when the bucket changes.
    var onChange: ((Bucket) -> Void)?

    private var observer: NSObjectProtocol?
    private var lastBucket: Bucket?

    /// Below 20% is low, below 10% critical. An unknown level counts as full, as on Android.
    static func bucket(forLevel level: Int?) -> Bucket {
        let value = level ?? 100
        if value < 10 { return .critical }
        if value < 20 { return .low }
        return .normal
    }

    /// 0–100, or nil when iOS does not know (the simulator).
    var level: Int? {
        let raw = UIDevice.current.batteryLevel
        guard raw >= 0 else { return nil }
        return Int((raw * 100).rounded())
    }

    var bucket: Bucket { Self.bucket(forLevel: level) }

    /// Android `batterySaver`: the map's "Saving battery" status below 20%.
    var saving: Bool { (level ?? 100) < 20 }

    func start() {
        UIDevice.current.isBatteryMonitoringEnabled = true
        lastBucket = bucket
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: UIDevice.batteryLevelDidChangeNotification,
                                                          object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            let current = self.bucket
            guard current != self.lastBucket else { return }
            self.lastBucket = current
            self.onChange?(current)
        }
    }

    func stop() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
    }
}
