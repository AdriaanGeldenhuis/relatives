import Foundation

/// The family's sharing settings as the server sends them (`tracking_policy` in
/// `session_status.php`, `server_settings` in upload replies). Port of `TrackingPolicy.kt`.
struct TrackingPolicy: Equatable, Codable {
    var mode: Int = 1
    var accountAllowsSharing = true
    var movingSeconds = 30
    var idleSeconds = 600
    var targetAccuracyM = 100
    var drivingAccuracy = false
    /// Seconds between fixes while driving, from the server; nil keeps the built-in 8 s.
    var drivingSeconds: Int?

    var canCollect: Bool { mode != 0 && accountAllowsSharing }

    func intervalMs(moving: Bool, motionAvailable: Bool, lowPower: Bool, critical: Bool) -> Int64 {
        let base = moving ? movingSeconds : (motionAvailable ? idleSeconds : min(120, idleSeconds))
        let floor = critical ? 300 : (lowPower ? 180 : 0)
        return 1000 * Int64(max(base, floor))
    }

    /// Low battery never makes driving faster than the family's own setting, and not faster than 15 s.
    func drivingIntervalMs(lowPower: Bool) -> Int64 {
        let chosen = 1000 * Int64(drivingSeconds ?? 8)
        return lowPower ? max(15_000, chosen) : chosen
    }

    static func from(_ json: [String: Any]) -> TrackingPolicy {
        TrackingPolicy(
            mode: json.number("mode").map { Int(clamp($0, 0, 2)) } ?? 1,
            accountAllowsSharing: json.flag("location_sharing") ?? true,
            movingSeconds: json.number("moving_interval").map { Int(clamp($0, 15, 600)) } ?? 30,
            idleSeconds: json.number("idle_interval").map { Int(clamp($0, 300, 3600)) } ?? 600,
            targetAccuracyM: json.number("min_accuracy_m").map { Int(clamp($0, 10, 500)) } ?? 100,
            drivingAccuracy: json.flag("driving_accuracy") == true,
            drivingSeconds: json.number("driving_interval").map { Int(clamp($0, 3, 30)) })
    }
}

/// Kotlin `coerceIn`.
func clamp<T: Comparable>(_ value: T, _ low: T, _ high: T) -> T {
    min(max(value, low), high)
}
