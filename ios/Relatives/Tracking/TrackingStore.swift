import Foundation

/// The family positions the map can read through the bridge (`getCachedFamily`). Port of the
/// family cache in `TrackingStore.kt`.
///
/// The current map fetches positions itself (it calls `claimFamilyPolling`), so the iOS app runs
/// no poller and this stays empty. It is kept so the bridge answers exactly as Android does.
final class TrackingStore {
    private(set) var familyJSON = "[]"
    private var fetchedAt: Date?

    /// Age of the last fetch; `Int64.max` when there has been none, as on Android.
    var familyCacheAgeMillis: Int64 {
        guard let fetchedAt else { return Int64.max }
        return Int64(max(0, Date().timeIntervalSince(fetchedAt)) * 1000)
    }

    func clearFamily() {
        familyJSON = "[]"
        fetchedAt = nil
    }
}
