package za.co.relatives.app.tracking

/**
 * The rules for a phone that should share by itself: what stops it, how it answers a push, and when
 * the person is told that sharing stopped. Plain values in and out, so every rule is unit tested.
 */
internal object PhoneRevival {
    /** While sharing stays stopped, the notice returns this often. */
    const val NOTICE_EVERY_MS = 6 * 60 * 60_000L
    /** A phone that Android stops again and again still makes a sound at most this often. */
    const val SOUND_EVERY_MS = 60 * 60_000L

    /**
     * Whether Android lets this phone start sharing while Relatives is closed, and if not the one
     * setting that stops it. The values are the server's (PhoneHealth::AUTO_START).
     *
     * [batteryRuleApplies] is true on Android 12 and newer, where a start that does not come from a
     * high-priority push (the check-in alarm, a push Android lowered) needs unrestricted battery use.
     */
    fun autoStart(
        sharing: Boolean, locationPermission: Boolean, locationOn: Boolean, notifications: Boolean,
        allTheTime: Boolean, batteryRuleApplies: Boolean, batteryUnrestricted: Boolean,
    ): String = when {
        !sharing -> "off"
        !locationPermission -> "background_location"
        !locationOn -> "location_off"
        !notifications -> "notifications"
        !allTheTime -> "background_location"
        batteryRuleApplies && !batteryUnrestricted -> "battery"
        else -> "ready"
    }

    /** How a push is answered: the service already runs, was started by the push, or could not be. */
    fun answer(running: Boolean, started: Boolean, live: Boolean): String = when {
        live && (running || started) -> "joining"
        running -> "alive"
        started -> "revived"
        else -> "open_required"
    }

    /** The setting to report with a receipt; "ready" explains nothing when the start was refused anyway. */
    fun reason(autoStart: String, answer: String): String? =
        autoStart.takeUnless { it == "ready" && answer == "open_required" }

    /**
     * The "sharing stopped" notice is due when this stop has not been shown yet, or the last notice
     * is six hours old and sharing is still stopped.
     */
    fun noticeDue(shownForThisStop: Boolean, lastShownMs: Long, nowMs: Long): Boolean =
        !shownForThisStop || lastShownMs <= 0 || nowMs < lastShownMs || nowMs - lastShownMs >= NOTICE_EVERY_MS

    /** Shown without sound between 21:00 and 07:00, and within an hour of the last notice. */
    fun noticeSilent(lastShownMs: Long, nowMs: Long, hourOfDay: Int): Boolean =
        quietHour(hourOfDay) || (lastShownMs > 0 && nowMs >= lastShownMs && nowMs - lastShownMs < SOUND_EVERY_MS)

    fun quietHour(hourOfDay: Int): Boolean = hourOfDay >= 21 || hourOfDay < 7

    /** Android's app standby bucket by name; from "active" to "restricted" Android holds pushes and alarms back more. */
    fun standbyName(bucket: Int): String = when {
        bucket <= 5 -> "exempt"
        bucket <= 10 -> "active"
        bucket <= 20 -> "working"
        bucket <= 30 -> "frequent"
        bucket <= 40 -> "rare"
        else -> "restricted"
    }
}
