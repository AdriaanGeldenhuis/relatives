package za.co.relatives.app.tracking

/** Location uncertainty and a monotonic clock govern movement, independently of uploads. */
internal object TrackingMotion {
    const val IDLE_AFTER_MS = 120_000L
    const val STILL_DEBOUNCE_MS = 30_000L
    const val STALE_FIX_MS = 120_000L
    const val MAX_UPLOAD_ACCURACY_M = 2_000f

    /** While live, keep fixes at least half a sample apart by capture time. */
    fun liveGate(lastQueuedNanos: Long, fixNanos: Long, sampleMs: Long): Boolean =
        lastQueuedNanos == Long.MIN_VALUE || (fixNanos - lastQueuedNanos) / 1_000_000 >= sampleMs / 2

    /**
     * Outside live, report a fix once 90% of the interval has passed since the last report, measured
     * on capture times, so a fix delivered a little early or processed late is not thrown away.
     */
    fun intervalGate(lastReportedNanos: Long, fixNanos: Long, intervalMs: Long): Boolean =
        lastReportedNanos == Long.MIN_VALUE || (fixNanos - lastReportedNanos) / 1_000_000 >= intervalMs * 9 / 10

    /** A coarse fix whose uncertainty circle overlaps the last good position adds nothing to it. */
    fun coarseAgrees(distanceM: Float, goodAccuracyM: Float, fixAccuracyM: Float): Boolean =
        distanceM <= goodAccuracyM + fixAccuracyM

    /** A pulse that could not be confirmed gets one GPS attempt of this length. */
    const val PRECISE_PULSE_BUDGET_MS = 25_000L
    /** GPS attempts for unconfirmed pulses are at least this far apart, */
    const val PRECISE_PULSE_SPACING_MS = 8 * 60_000L
    /** and this far apart after an attempt that found no good fix (indoors, GPS off). */
    const val PRECISE_PULSE_RETRY_MS = 30 * 60_000L

    /**
     * A phone nobody is watching is about to report a rough fix (cell tower, Wi-Fi) that does not agree
     * with its last good position, or it has no good position at all. It may have moved, or the network
     * position may simply be wrong. One short GPS attempt settles which. A rough fix that agrees with the
     * last good position never costs a GPS attempt, and neither does a nearly empty battery.
     */
    fun wantsPrecisePulse(
        good: Boolean, agreesWithLastGood: Boolean, live: Boolean, preciseAllowed: Boolean, batteryCritical: Boolean,
        sinceLastAttemptMs: Long, lastAttemptFailed: Boolean,
    ): Boolean = !good && !agreesWithLastGood && !live && preciseAllowed && !batteryCritical &&
        sinceLastAttemptMs >= (if (lastAttemptFailed) PRECISE_PULSE_RETRY_MS else PRECISE_PULSE_SPACING_MS)

    /** The last fix accurate enough to show as a position, kept across service restarts. */
    data class GoodFix(val lat: Double, val lng: Double, val accuracyM: Float, val capturedAtMs: Long)

    fun isDriving(speedMps: Float?, speedAccuracyMps: Float?, accuracyM: Float?): Boolean =
        speedMps != null && accuracyM != null && accuracyM in 0f..60f &&
            speedMps - (speedAccuracyMps ?: 1f) >= 4f

    fun isMovement(
        distanceM: Float?,
        previousAccuracyM: Float?,
        accuracyM: Float?,
        speedMps: Float?,
        speedAccuracyMps: Float?,
    ): Boolean {
        if (accuracyM == null || accuracyM !in 0f..100f) return false
        if (speedMps != null && speedAccuracyMps != null && speedMps - speedAccuracyMps >= 1f) {
            return true
        }
        return distanceM != null && previousAccuracyM != null && previousAccuracyM in 0f..100f &&
            distanceM >= maxOf(35f, previousAccuracyM + accuracyM)
    }
}
