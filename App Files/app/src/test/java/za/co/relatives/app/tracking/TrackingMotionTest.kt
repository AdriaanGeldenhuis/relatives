package za.co.relatives.app.tracking

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackingMotionTest {
    @Test
    fun stationaryLocationDriftDoesNotCountAsMovement() {
        assertFalse(TrackingMotion.isMovement(60f, 45f, 40f, 1.5f, 0.8f))
        assertFalse(TrackingMotion.isMovement(20f, 5f, 5f, null, null))
    }

    @Test
    fun accurateDisplacementCanDetectMotionWithoutSpeed() {
        assertTrue(TrackingMotion.isMovement(42f, 12f, 14f, null, null))
    }

    @Test
    fun speedMustBeConfidentAndFromAnAccurateFix() {
        assertTrue(TrackingMotion.isMovement(null, null, 20f, 2.5f, 0.5f))
        assertFalse(TrackingMotion.isMovement(null, null, 150f, 8f, 0.2f))
        assertFalse(TrackingMotion.isMovement(null, null, 20f, 3f, null))
    }

    private fun precisePulse(
        good: Boolean = false, agrees: Boolean = false, live: Boolean = false, precise: Boolean = true,
        critical: Boolean = false, since: Long = TrackingMotion.PRECISE_PULSE_SPACING_MS, failed: Boolean = false,
    ) = TrackingMotion.wantsPrecisePulse(good, agrees, live, precise, critical, since, failed)

    @Test
    fun roughPulseThatDisagreesWithTheLastGoodPositionGetsOneGpsAttempt() {
        assertTrue(precisePulse())
        // A good fix, or a rough one whose circle covers the last good position, needs no GPS.
        assertFalse(precisePulse(good = true))
        assertFalse(precisePulse(agrees = true))
        // A live phone already runs GPS; approximate permission and a nearly empty battery rule it out.
        assertFalse(precisePulse(live = true))
        assertFalse(precisePulse(precise = false))
        assertFalse(precisePulse(critical = true))
    }

    @Test
    fun gpsAttemptsForPulsesAreSpacedAndBackOffWhenGpsFindsNothing() {
        assertFalse(precisePulse(since = TrackingMotion.PRECISE_PULSE_SPACING_MS - 1))
        assertFalse(precisePulse(since = TrackingMotion.PRECISE_PULSE_SPACING_MS, failed = true))
        assertFalse(precisePulse(since = TrackingMotion.PRECISE_PULSE_RETRY_MS - 1, failed = true))
        assertTrue(precisePulse(since = TrackingMotion.PRECISE_PULSE_RETRY_MS, failed = true))
    }

    @Test
    fun drivingCadenceRequiresConfidentVehicleSpeed() {
        assertTrue(TrackingMotion.isDriving(14f, 0.5f, 15f))
        assertFalse(TrackingMotion.isDriving(14f, 0.5f, 700f))
        assertFalse(TrackingMotion.isDriving(6f, 4f, 15f))
        assertFalse(TrackingMotion.isDriving(2f, 0.4f, 15f))
    }
}
