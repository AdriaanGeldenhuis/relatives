package za.co.relatives.app.tracking

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StillPhoneRulesTest {
    private val second = 1_000_000_000L

    @Test
    fun aCheckInIsDueAtNinetyPercentOfTheIntervalByCaptureTime() {
        assertTrue(TrackingMotion.intervalGate(Long.MIN_VALUE, 5 * second, 600_000))
        assertTrue(TrackingMotion.intervalGate(0, 540 * second, 600_000))
        assertFalse(TrackingMotion.intervalGate(0, 539 * second, 600_000))
        assertFalse(TrackingMotion.intervalGate(10 * second, 5 * second, 30_000))
    }

    @Test
    fun aCoarseFixThatOverlapsTheGoodPositionAgrees() {
        assertTrue(TrackingMotion.coarseAgrees(distanceM = 300f, goodAccuracyM = 15f, fixAccuracyM = 400f))
        assertTrue(TrackingMotion.coarseAgrees(distanceM = 415f, goodAccuracyM = 15f, fixAccuracyM = 400f))
        assertFalse(TrackingMotion.coarseAgrees(distanceM = 900f, goodAccuracyM = 15f, fixAccuracyM = 400f))
    }

    @Test
    fun earlyTriggersMergeAndRunBoundaryFirstThenDriving() {
        assertEquals(emptyList<PendingTrigger.Action>(), PendingTrigger.NONE.actions())
        val merged = PendingTrigger(movement = true)
            .merge(PendingTrigger(boundary = true))
            .merge(PendingTrigger(driving = true))
        assertEquals(listOf(PendingTrigger.Action.BOUNDARY, PendingTrigger.Action.DRIVING), merged.actions())
        assertEquals(listOf(PendingTrigger.Action.MOVEMENT), PendingTrigger(movement = true).actions())
        assertEquals(listOf(PendingTrigger.Action.BOUNDARY, PendingTrigger.Action.MOVEMENT),
            PendingTrigger(boundary = true).merge(PendingTrigger(movement = true)).actions())
    }

    @Test
    fun unchangedZonesKeepTheSameRegistrationSignature() {
        val home = FamilyBoundaryMonitor.Region("f1", -26.2, 28.0, 200f)
        val school = FamilyBoundaryMonitor.Region("f2", -26.1, 28.1, 150f)
        val scope = "11111111-1111-4111-8111-111111111111"
        val signature = FamilyBoundaryMonitor.signature(scope, listOf(home, school), 7)
        assertEquals(signature, FamilyBoundaryMonitor.signature(scope, listOf(school, home), 7))
        assertNotEquals(signature, FamilyBoundaryMonitor.signature(scope, listOf(home, school.copy(radius = 160f)), 7))
        assertNotEquals(signature, FamilyBoundaryMonitor.signature(scope, listOf(home, school), 8))
        assertNotEquals(signature, FamilyBoundaryMonitor.signature("22222222-2222-4222-8222-222222222222", listOf(home, school), 7))
        assertNotEquals(signature, FamilyBoundaryMonitor.signature(scope, listOf(home), 7))
    }

    @Test
    fun theServerSetsTheDrivingPace() {
        fun policy(json: String) = TrackingPolicy.from(JsonParser.parseString(json).asJsonObject)
        assertEquals(5_000L, policy("""{"driving_interval":5}""").drivingIntervalMs(lowPower = false))
        assertEquals(3_000L, policy("""{"driving_interval":1}""").drivingIntervalMs(lowPower = false))
        assertEquals(30_000L, policy("""{"driving_interval":90}""").drivingIntervalMs(lowPower = false))
        assertNull(policy("""{}""").drivingSeconds)
        assertEquals(8_000L, policy("""{}""").drivingIntervalMs(lowPower = false))
        assertEquals(15_000L, policy("""{"driving_interval":5}""").drivingIntervalMs(lowPower = true))
        assertEquals(15_000L, policy("""{}""").drivingIntervalMs(lowPower = true))
        // A slower family setting stays in force on low battery.
        assertEquals(25_000L, policy("""{"driving_interval":25}""").drivingIntervalMs(lowPower = true))
    }
}
