import Foundation

/// Capture times on the server's clock. Port of `TrackingClock` in `TrackingFix.kt`.
///
/// The clock keeps one pair (server time, monotonic time) from replies that carry
/// `server_time_ms`, so a phone whose own clock is wrong still stamps fixes correctly. The
/// monotonic side keeps counting while the phone sleeps (`CLOCK_MONOTONIC` on Apple platforms,
/// the clock behind `ContinuousClock`), like Android's `elapsedRealtime`. It restarts at zero
/// when the phone restarts, so a saved anchor is only valid within one boot.
///
/// All values are milliseconds. Call from one thread (the engine's).
final class TrackingClock {
    struct Anchor: Equatable, Codable {
        let epochMs: Int64
        let monotonicMs: Int64
    }

    /// Milliseconds since an arbitrary point, counting through sleep.
    static func monotonicMs() -> Int64 {
        Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC) / 1_000_000)
    }

    static func wallMs() -> Int64 {
        Int64((Date().timeIntervalSince1970 * 1000).rounded())
    }

    private(set) var anchor: Anchor?
    private let monotonic: () -> Int64
    private let wall: () -> Int64

    init(monotonic: @escaping () -> Int64 = TrackingClock.monotonicMs,
         wall: @escaping () -> Int64 = TrackingClock.wallMs) {
        self.monotonic = monotonic
        self.wall = wall
    }

    func sync(epochMs: Int64, monotonicMs: Int64? = nil) {
        anchor = Anchor(epochMs: epochMs, monotonicMs: monotonicMs ?? monotonic())
    }

    /// The server stamped `serverMs` somewhere between sending and receiving. Keep the anchor
    /// while it agrees with that window, so a slow reply cannot make a later fix look older;
    /// otherwise re-anchor at the receive time, which can lag the server by one round trip but
    /// never runs ahead of it (the server rejects capture times in the future).
    ///
    /// `sentMonotonic` of 0 means the send time is unknown. Returns true when the anchor moved
    /// (and is worth saving).
    @discardableResult
    func observe(serverMs: Int64, sentMonotonic: Int64, receivedMonotonic: Int64) -> Bool {
        if let current = anchor, sentMonotonic >= 1, sentMonotonic <= receivedMonotonic {
            let earliest = current.epochMs + sentMonotonic - current.monotonicMs
            let latest = current.epochMs + receivedMonotonic - current.monotonicMs
            if serverMs >= earliest && serverMs <= latest { return false }
        }
        anchor = Anchor(epochMs: serverMs, monotonicMs: receivedMonotonic)
        return true
    }

    /// Restores a saved anchor, unless one is already set.
    func restore(_ saved: Anchor?) {
        guard anchor == nil else { return }
        anchor = saved
    }

    func reset() {
        anchor = nil
    }

    func epochAt(_ monotonicMs: Int64) -> Int64? {
        anchor.map { $0.epochMs + monotonicMs - $0.monotonicMs }
    }

    func now() -> Int64 {
        epochAt(monotonic()) ?? wall()
    }

    /// The monotonic time at which a fix stamped `fixWallMs` by the phone's clock was taken.
    /// Core Location stamps fixes with the wall clock only, so the age is measured on it.
    func monotonicTime(ofFixAt fixWallMs: Int64) -> Int64 {
        monotonic() - (wall() - fixWallMs)
    }

    /// A fix's capture time on the server's clock (Android `capture`). Without an anchor, the
    /// phone's own stamp.
    func capture(fixWallMs: Int64) -> Int64 {
        epochAt(monotonicTime(ofFixAt: fixWallMs)) ?? fixWallMs
    }
}
