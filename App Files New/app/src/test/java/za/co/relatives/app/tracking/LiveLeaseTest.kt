package za.co.relatives.app.tracking

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import za.co.relatives.app.tracking.LiveLease.Decision

class LiveLeaseTest {
    private var now = 1_000_000L
    private val lease = LiveLease { now }
    private val first = "11111111-1111-4111-8111-111111111111"
    private val second = "22222222-2222-4222-8222-222222222222"

    private fun info(id: String, remaining: Long = 60_000, joinable: Boolean = true, sample: Long = 5_000) =
        LeaseInfo(id, remaining, sample, joinable)

    private fun reply(family: LeaseInfo?, pulsed: String? = null, pulse: LeaseInfo? = null, sentAt: Long = now, key: Boolean = true) =
        LiveReply(sentAt, key, family, pulsed, pulse)

    @Test
    fun aStartPushOpensAShortLeaseAndNeverExtendsIt() {
        assertEquals(Decision.JOIN, lease.fromPush(first))
        assertFalse(lease.confirmed)
        // An offline phone that got the push stops 30 s after the provisional lease, not two minutes.
        assertEquals(now + LiveLease.PROVISIONAL_MS + LiveLease.UNCONFIRMED_GIVE_UP_MS, lease.giveUpAt)
        val giveUp = lease.giveUpAt
        now += 10_000
        assertEquals(Decision.NONE, lease.fromPush(first))
        assertEquals(giveUp, lease.giveUpAt)
        assertEquals(Decision.CHECK_STATUS, lease.fromPush(second))
        assertEquals(first, lease.id)
        // The first server answer confirms it and grants the full allowance.
        assertEquals(Decision.RENEW, lease.fromReply(reply(info(first, remaining = 40_000))))
        assertTrue(lease.confirmed)
        assertEquals(now + 40_000 + LiveLease.GIVE_UP_MS, lease.giveUpAt)
    }

    @Test
    fun theFamilySessionInAnyReplyJoinsRenewsAndEnds() {
        assertEquals(Decision.NONE, lease.fromReply(reply(info(first, joinable = false))))
        assertEquals(Decision.JOIN, lease.fromReply(reply(info(first, sample = 3_000))))
        assertTrue(lease.confirmed)
        assertEquals(3_000, lease.sampleMs)
        now += 5_000
        assertEquals(Decision.RENEW, lease.fromReply(reply(info(first, remaining = 20_000), pulsed = first, pulse = info(first))))
        assertEquals(now + 20_000 + LiveLease.GIVE_UP_MS, lease.giveUpAt)
        assertEquals(Decision.END, lease.fromReply(reply(null)))
    }

    @Test
    fun aDifferentSessionIsFollowedOnlyWhileSomeoneIsWatching() {
        lease.fromReply(reply(info(first)))
        now += 1
        assertEquals(Decision.SWITCH, lease.fromReply(reply(info(second))))
        assertEquals(second, lease.id)
        now += 1
        assertEquals(Decision.END, lease.fromReply(reply(info(first, joinable = false))))
    }

    @Test
    fun aRefusedCheckInKeepsThePhoneInTheSession() {
        lease.fromReply(reply(info(first)))
        now += 5_000
        assertEquals(Decision.REFUSED, lease.fromReply(reply(info(first), pulsed = first, pulse = null)))
        assertEquals(first, lease.id)
        assertFalse(lease.givenUp())
    }

    @Test
    fun anAnswerSentBeforeTheLeaseWasAdoptedCannotEndOrReplaceIt() {
        val sentEarlier = now
        now += 100
        lease.fromPush(first)
        assertEquals(Decision.NONE, lease.fromReply(reply(null, sentAt = sentEarlier)))
        assertEquals(Decision.NONE, lease.fromReply(reply(info(second), sentAt = sentEarlier)))
        assertEquals(Decision.NONE, lease.fromStatus(sentEarlier, null))
        assertEquals(first, lease.id)
        assertEquals(Decision.END, lease.fromStatus(now, null))
    }

    @Test
    fun anOlderServerEndsTheSessionOnlyAfterAStatusCheck() {
        lease.fromPush(first)
        assertEquals(Decision.NONE, lease.fromReply(reply(null, key = false)))
        assertEquals(Decision.RENEW, lease.fromReply(reply(null, pulsed = first, pulse = info(first), key = false)))
        assertTrue(lease.confirmed)
        assertEquals(Decision.CHECK_STATUS, lease.fromReply(reply(null, pulsed = first, pulse = null, key = false)))
        assertEquals(first, lease.id)
        assertEquals(Decision.END, lease.fromStatus(now, null))
    }

    @Test
    fun sessionStatusJoinsAndFollowsANewSession() {
        assertEquals(Decision.JOIN, lease.fromStatus(now, info(first)))
        now += 1
        assertEquals(Decision.RENEW, lease.fromStatus(now, info(first)))
        assertEquals(Decision.SWITCH, lease.fromStatus(now, info(second)))
        assertEquals(second, lease.id)
    }

    @Test
    fun anAnswerSentBeforeTheSessionEndedCannotBringItBack() {
        val statusSent = now
        lease.fromReply(reply(info(first)))
        now += 1_000
        assertEquals(Decision.END, lease.fromReply(reply(null)))
        lease.clear()
        now += 1_000
        assertEquals(Decision.NONE, lease.fromStatus(statusSent, info(first)))
        assertEquals(Decision.NONE, lease.fromReply(reply(info(first), sentAt = statusSent)))
        assertNull(lease.id)
        assertEquals(Decision.JOIN, lease.fromStatus(now, info(first)))
    }

    @Test
    fun sessionStatusDoesNotJoinASessionNobodyIsWatching() {
        assertEquals(Decision.NONE, lease.fromStatus(now, info(first, joinable = false)))
        assertEquals(Decision.JOIN, lease.fromStatus(now, info(first)))
        now += 1
        assertEquals(Decision.END, lease.fromStatus(now, info(second, joinable = false)))
    }

    @Test
    fun withoutAnyServerAnswerThePhoneGivesUpAfterTheGrace() {
        lease.fromReply(reply(info(first, remaining = 30_000)))
        now += 30_000 + LiveLease.GIVE_UP_MS - 1
        assertFalse(lease.givenUp())
        now += 1
        assertTrue(lease.givenUp())
        lease.clear()
        assertNull(lease.id)
        assertFalse(lease.givenUp())
    }

    @Test
    fun leaseValuesFromTheServerAreClamped() {
        val parsed = LeaseInfo.from(com.google.gson.JsonParser.parseString(
            """{"id":"$first","remaining_ms":999999,"sample_ms":100,"joinable":false}""").asJsonObject)!!
        assertEquals(75_000, parsed.remainingMs)
        assertEquals(2_000, parsed.sampleMs)
        assertFalse(parsed.joinable)
        assertNull(LeaseInfo.from(com.google.gson.JsonParser.parseString("""{"id":"not-a-session"}""").asJsonObject))
        // An older server sends pulse_ms and no sample_ms.
        assertEquals(30_000,
            LeaseInfo.from(com.google.gson.JsonParser.parseString("""{"id":"$first","remaining_ms":5000,"pulse_ms":30000}""").asJsonObject)!!.sampleMs)
    }
}
