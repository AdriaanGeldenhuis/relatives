import Foundation

/// Location uncertainty and a monotonic clock govern movement, independently of uploads.
/// Port of `TrackingMotion.kt`.
///
/// Times are milliseconds on the monotonic clock (`TrackingClock.monotonicMs`), where Android
/// uses `elapsedRealtimeNanos`. Distances and accuracies are metres, speeds metres per second.
/// nil stands for Android's "none yet" (`Long.MIN_VALUE`) and for "not measured".
enum TrackingMotion {
    static let idleAfterMs: Int64 = 120_000
    static let stillDebounceMs: Int64 = 30_000
    static let staleFixMs: Int64 = 120_000
    static let maxUploadAccuracyM = 2_000.0

    /// While live, keep fixes at least half a sample apart by capture time. Android's rule: there
    /// the system delivers one fix per sample, and this only drops the stragglers.
    static func liveGate(lastQueuedMs: Int64?, fixMs: Int64, sampleMs: Int64) -> Bool {
        guard let lastQueuedMs else { return true }
        return fixMs - lastQueuedMs >= sampleMs / 2
    }

    /// The live gate on iPhone. Core Location cannot be asked for a fix per sample; at best
    /// accuracy it delivers about one a second. So the engine itself keeps live fixes a sample
    /// apart (90% of it, as `intervalGate` does), or the phone would upload about twice as often
    /// as the server asked.
    static func liveSampleGate(lastQueuedMs: Int64?, fixMs: Int64, sampleMs: Int64) -> Bool {
        guard let lastQueuedMs else { return true }
        return fixMs - lastQueuedMs >= sampleMs * 9 / 10
    }

    /// Outside live, report a fix once 90% of the interval has passed since the last report,
    /// measured on capture times, so a fix delivered a little early or processed late is not
    /// thrown away.
    static func intervalGate(lastReportedMs: Int64?, fixMs: Int64, intervalMs: Int64) -> Bool {
        guard let lastReportedMs else { return true }
        return fixMs - lastReportedMs >= intervalMs * 9 / 10
    }

    /// A coarse fix whose uncertainty circle overlaps the last good position adds nothing to it.
    static func coarseAgrees(distanceM: Double, goodAccuracyM: Double, fixAccuracyM: Double) -> Bool {
        distanceM <= goodAccuracyM + fixAccuracyM
    }

    /// The last fix accurate enough to show as a position, kept across restarts.
    struct GoodFix: Equatable, Codable {
        let lat: Double
        let lng: Double
        let accuracyM: Double
        let capturedAtMs: Int64
    }

    static func isDriving(speedMps: Double?, speedAccuracyMps: Double?, accuracyM: Double?) -> Bool {
        guard let speedMps, let accuracyM, (0...60).contains(accuracyM) else { return false }
        return speedMps - (speedAccuracyMps ?? 1) >= 4
    }

    static func isMovement(distanceM: Double?, previousAccuracyM: Double?, accuracyM: Double?,
                           speedMps: Double?, speedAccuracyMps: Double?) -> Bool {
        guard let accuracyM, (0...100).contains(accuracyM) else { return false }
        if let speedMps, let speedAccuracyMps, speedMps - speedAccuracyMps >= 1 {
            return true
        }
        guard let distanceM, let previousAccuracyM, (0...100).contains(previousAccuracyM) else { return false }
        return distanceM >= max(35, previousAccuracyM + accuracyM)
    }
}
