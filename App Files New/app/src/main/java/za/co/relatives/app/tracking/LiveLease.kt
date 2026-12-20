package za.co.relatives.app.tracking

import com.google.gson.JsonObject

/** A family live session lease as the server describes it. */
internal data class LeaseInfo(val id: String, val remainingMs: Long, val sampleMs: Long, val joinable: Boolean) {
    companion object {
        const val DEFAULT_SAMPLE_MS = 5_000L
        private val ID = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")

        fun from(json: JsonObject?): LeaseInfo? {
            val id = json?.text("id")?.takeIf(ID::matches) ?: return null
            return LeaseInfo(
                id = id,
                remainingMs = (json.number("remaining_ms") ?: 0L).coerceIn(0L, 75_000L),
                // A server that sends no sample_ms cannot store fixes every few seconds sensibly.
                sampleMs = (json.number("sample_ms") ?: json.number("pulse_ms") ?: 30_000L).coerceIn(2_000L, 30_000L),
                joinable = json.flag("joinable") ?: true,
            )
        }
    }
}

/**
 * What one successful upload reply says about the family session.
 * [hasFamilyKey] is false for servers that do not report `family_live` (or sent something unreadable).
 */
internal data class LiveReply(
    val sentAt: Long,
    val hasFamilyKey: Boolean,
    val family: LeaseInfo?,
    val pulsedId: String?,
    val pulseLease: LeaseInfo?,
)

/**
 * The phone's view of the family live session. Plain Kotlin with an injected clock (elapsed
 * realtime), so the rules can be unit-tested. The service acts on the returned [Decision].
 */
internal class LiveLease(private val clock: () -> Long) {
    enum class Decision { NONE, JOIN, RENEW, SWITCH, END, REFUSED, CHECK_STATUS }

    companion object {
        /** A start push opens a short lease until the server confirms it. */
        const val PROVISIONAL_MS = 45_000L
        /** Without any successful server answer, the phone keeps sampling this long past its lease. */
        const val GIVE_UP_MS = 120_000L
        /** The same for a lease no server answer has confirmed yet (a start push), so an offline phone stops sooner. */
        const val UNCONFIRMED_GIVE_UP_MS = 30_000L
    }

    var id: String? = null
        private set
    var sampleMs = LeaseInfo.DEFAULT_SAMPLE_MS
        private set
    var confirmed = false
        private set
    var giveUpAt = 0L
        private set
    private var adoptedAt = Long.MIN_VALUE
    /** When the phone last left a session; older answers cannot bring it back. */
    private var endedAt = Long.MIN_VALUE

    val active: Boolean get() = id != null

    fun clear() {
        if (id != null) endedAt = clock()
        id = null
        sampleMs = LeaseInfo.DEFAULT_SAMPLE_MS
        confirmed = false
        giveUpAt = 0L
        adoptedAt = Long.MIN_VALUE
    }

    fun givenUp(now: Long = clock()): Boolean = active && now >= giveUpAt

    /** A start push may open a lease, but never extends or replaces one. */
    fun fromPush(sessionId: String): Decision = when {
        id == sessionId -> Decision.NONE
        active -> Decision.CHECK_STATUS
        else -> {
            adopt(LeaseInfo(sessionId, PROVISIONAL_MS, LeaseInfo.DEFAULT_SAMPLE_MS, true), confirmed = false, at = clock())
            Decision.JOIN
        }
    }

    fun fromReply(reply: LiveReply): Decision {
        val current = id
        // An answer to a request sent before the current lease was adopted cannot end or replace it.
        val stale = current != null && reply.sentAt < adoptedAt
        if (reply.hasFamilyKey) {
            val family = reply.family
            if (current == null) {
                return if (family != null && family.joinable && reply.sentAt >= endedAt) {
                    adopt(family, confirmed = true, at = reply.sentAt)
                    Decision.JOIN
                } else Decision.NONE
            }
            if (family == null) return if (stale) Decision.NONE else Decision.END
            if (family.id == current) {
                if (!stale) renew(family)
                return if (reply.pulsedId == current && reply.pulseLease == null) Decision.REFUSED else Decision.RENEW
            }
            if (stale) return Decision.NONE
            return if (family.joinable) {
                adopt(family, confirmed = true, at = reply.sentAt)
                Decision.SWITCH
            } else Decision.END
        }
        // A server without family_live: only a check-in reply about the current session counts.
        if (current == null || reply.pulsedId != current || stale) return Decision.NONE
        val pulse = reply.pulseLease
        return if (pulse != null && pulse.id == current) {
            renew(pulse)
            Decision.RENEW
        } else Decision.CHECK_STATUS
    }

    /** `session_status.php` reports the session (or null when there is none). */
    fun fromStatus(sentAt: Long, lease: LeaseInfo?): Decision {
        val current = id
        val stale = current != null && sentAt < adoptedAt
        return when {
            lease == null -> if (current == null || stale) Decision.NONE else Decision.END
            current == null -> if (lease.joinable && sentAt >= endedAt) {
                adopt(lease, confirmed = true, at = sentAt)
                Decision.JOIN
            } else Decision.NONE
            lease.id == current -> {
                if (!stale) renew(lease)
                Decision.RENEW
            }
            stale -> Decision.NONE
            lease.joinable -> {
                adopt(lease, confirmed = true, at = sentAt)
                Decision.SWITCH
            }
            else -> Decision.END
        }
    }

    /** [at] is when the answer that started this lease was requested (or now, for a push). */
    private fun adopt(lease: LeaseInfo, confirmed: Boolean, at: Long) {
        id = lease.id
        adoptedAt = at
        renew(lease, confirmed)
    }

    private fun renew(lease: LeaseInfo, confirmed: Boolean = true) {
        sampleMs = lease.sampleMs
        giveUpAt = clock() + lease.remainingMs + if (confirmed) GIVE_UP_MS else UNCONFIRMED_GIVE_UP_MS
        this.confirmed = confirmed
    }
}
