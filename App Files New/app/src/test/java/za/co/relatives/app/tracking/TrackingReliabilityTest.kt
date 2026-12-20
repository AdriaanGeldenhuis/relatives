package za.co.relatives.app.tracking

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackingReliabilityTest {
    @Test
    fun acknowledgesOnlyMatchedTerminalResults() {
        val results = JsonParser.parseString("""
            [
              {"index":0,"client_event_id":"wake","status":"stored"},
              {"index":1,"client_event_id":"another-fix","status":"stored"},
              {"index":2,"status":"skipped"},
              {"index":3,"client_event_id":"retry","status":"retry"},
              {"index":9,"status":"stored"},
              null
            ]
        """.trimIndent()).asJsonArray
        assertEquals(
            mapOf("wake" to "stored", "old-client-id" to "skipped"),
            UploadReceipts.acknowledged(listOf("wake", "other", "old-client-id", "retry"), results),
        )
    }

    @Test
    fun usesConfiguredCadenceAndBatteryFloors() {
        val config = TrackingPolicy(movingSeconds = 15, idleSeconds = 300)
        assertEquals(15_000L, config.intervalMs(true, true, false, false))
        assertEquals(300_000L, config.intervalMs(false, true, false, false))
        assertEquals(120_000L, config.intervalMs(false, false, false, false))
        assertEquals(180_000L, config.intervalMs(true, true, true, false))
        assertEquals(300_000L, config.intervalMs(true, true, false, true))
        assertFalse(config.copy(mode = 0).canCollect)
        assertFalse(config.copy(accountAllowsSharing = false).canCollect)
    }

    private fun autoStart(
        sharing: Boolean = true, permission: Boolean = true, locationOn: Boolean = true, notifications: Boolean = true,
        allTheTime: Boolean = true, android12: Boolean = true, unrestricted: Boolean = true,
    ) = PhoneRevival.autoStart(sharing, permission, locationOn, notifications, allTheTime, android12, unrestricted)

    @Test
    fun aPhoneNamesTheOneSettingThatStopsItStartingByItself() {
        assertEquals("ready", autoStart())
        assertEquals("off", autoStart(sharing = false, permission = false, allTheTime = false))
        assertEquals("background_location", autoStart(permission = false, locationOn = false))
        assertEquals("location_off", autoStart(locationOn = false, notifications = false, allTheTime = false))
        assertEquals("notifications", autoStart(notifications = false, allTheTime = false, unrestricted = false))
        assertEquals("background_location", autoStart(allTheTime = false, unrestricted = false))
        assertEquals("battery", autoStart(unrestricted = false))
        // Before Android 12 an alarm may start the service without unrestricted battery use.
        assertEquals("ready", autoStart(android12 = false, unrestricted = false))
    }

    @Test
    fun everyTrackingPushGetsOneOfTheServersAnswers() {
        assertEquals("joining", PhoneRevival.answer(running = true, started = false, live = true))
        assertEquals("joining", PhoneRevival.answer(running = false, started = true, live = true))
        assertEquals("open_required", PhoneRevival.answer(running = false, started = false, live = true))
        assertEquals("alive", PhoneRevival.answer(running = true, started = false, live = false))
        assertEquals("revived", PhoneRevival.answer(running = false, started = true, live = false))
        assertEquals("open_required", PhoneRevival.answer(running = false, started = false, live = false))
    }

    @Test
    fun aReceiptCarriesTheSettingUnlessItExplainsNothing() {
        assertEquals("battery", PhoneRevival.reason("battery", "open_required"))
        assertEquals("battery", PhoneRevival.reason("battery", "joining"))
        assertEquals("ready", PhoneRevival.reason("ready", "revived"))
        assertEquals("off", PhoneRevival.reason("off", "open_required"))
        // Android refused although every setting is right: "ready" would send the family to no setting.
        assertNull(PhoneRevival.reason("ready", "open_required"))
    }

    @Test
    fun eachStopIsShownOnceAndAgainEverySixHours() {
        val hour = 60 * 60_000L
        val shown = 1_800_000_000_000L
        assertTrue(PhoneRevival.noticeDue(shownForThisStop = false, lastShownMs = 0, nowMs = shown))
        // Sharing ran again and stopped again ten minutes after the last notice: a new stop, shown at once.
        assertTrue(PhoneRevival.noticeDue(shownForThisStop = false, lastShownMs = shown, nowMs = shown + 10 * 60_000))
        assertFalse(PhoneRevival.noticeDue(shownForThisStop = true, lastShownMs = shown, nowMs = shown + 10 * 60_000))
        assertFalse(PhoneRevival.noticeDue(shownForThisStop = true, lastShownMs = shown, nowMs = shown + 6 * hour - 1))
        assertTrue(PhoneRevival.noticeDue(shownForThisStop = true, lastShownMs = shown, nowMs = shown + 6 * hour))
        // The phone's clock was set back: the notice is not held back until the old time returns.
        assertTrue(PhoneRevival.noticeDue(shownForThisStop = true, lastShownMs = shown, nowMs = shown - hour))
    }

    @Test
    fun theStoppedNoticeSoundsAtMostHourlyAndNeverAtNight() {
        val hour = 60 * 60_000L
        val shown = 1_800_000_000_000L
        assertFalse(PhoneRevival.noticeSilent(lastShownMs = 0, nowMs = shown, hourOfDay = 12))
        assertTrue(PhoneRevival.noticeSilent(lastShownMs = shown, nowMs = shown + 10 * 60_000, hourOfDay = 12))
        assertFalse(PhoneRevival.noticeSilent(lastShownMs = shown, nowMs = shown + hour, hourOfDay = 12))
        assertFalse(PhoneRevival.noticeSilent(lastShownMs = shown, nowMs = shown - hour, hourOfDay = 12))
        assertTrue(PhoneRevival.noticeSilent(lastShownMs = 0, nowMs = shown, hourOfDay = 23))
        assertEquals(setOf(21, 22, 23, 0, 1, 2, 3, 4, 5, 6), (0..23).filter(PhoneRevival::quietHour).toSet())
    }

    @Test
    fun standbyBucketsAreNamedForTheFamilyPhonesPanel() {
        assertEquals(
            listOf("exempt", "active", "working", "frequent", "rare", "restricted", "restricted"),
            listOf(5, 10, 20, 30, 40, 45, 50).map(PhoneRevival::standbyName),
        )
    }
}
