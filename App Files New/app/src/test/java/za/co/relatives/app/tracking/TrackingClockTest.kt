package za.co.relatives.app.tracking

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class TrackingClockTest {
    @Before
    fun reset() = TrackingClock.reset()

    @Test
    fun aSlowReplyDoesNotMoveAClockThatAgreesWithIt() {
        TrackingClock.observe(serverMs = 1_000_000, sentElapsed = 500, receivedElapsed = 600)
        val before = TrackingClock.epochAt(10_000)
        // Sent at 9.3 s, answered after 2.7 s; the server's time falls inside that window.
        TrackingClock.observe(serverMs = 1_009_000, sentElapsed = 9_300, receivedElapsed = 12_000)
        assertEquals(before, TrackingClock.epochAt(10_000))
    }

    @Test
    fun aClockAheadOfTheServerIsPulledBackAndNeverLeadsIt() {
        TrackingClock.observe(1_000_000, 500, 600)
        TrackingClock.observe(serverMs = 1_005_000, sentElapsed = 10_000, receivedElapsed = 10_100)
        assertEquals(1_005_000L, TrackingClock.epochAt(10_100))
        assertTrue(TrackingClock.epochAt(10_000)!! <= 1_005_000L)
    }

    @Test
    fun aClockBehindTheServerIsMovedForward() {
        TrackingClock.observe(1_000_000, 500, 600)
        TrackingClock.observe(serverMs = 1_020_000, sentElapsed = 10_000, receivedElapsed = 10_100)
        assertEquals(1_020_000L, TrackingClock.epochAt(10_100))
    }

    @Test
    fun anAnswerWithoutASendTimeReanchors() {
        TrackingClock.observe(1_000_000, 500, 600)
        TrackingClock.observe(serverMs = 1_002_000, sentElapsed = 0, receivedElapsed = 1_700)
        assertEquals(1_002_000L, TrackingClock.epochAt(1_700))
    }

    @Test
    fun liveFixesAreKeptAboutHalfASampleApart() {
        val second = 1_000_000_000L
        assertTrue(TrackingMotion.liveGate(Long.MIN_VALUE, 5 * second, 5_000))
        assertTrue(TrackingMotion.liveGate(5 * second, 7 * second + second / 2, 5_000))
        assertFalse(TrackingMotion.liveGate(5 * second, 7 * second, 5_000))
        assertFalse(TrackingMotion.liveGate(5 * second, 4 * second, 5_000))
    }
}
