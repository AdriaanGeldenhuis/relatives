package za.co.relatives.app.tracking

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.location.Location
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import za.co.relatives.app.utils.PreferencesManager
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot

/**
 * OS transitions request a better fix. The server confirms the crossing.
 *
 * Fences never expire. A saved signature (consent scope, zones with their geometry, boot count) says
 * what Play services already holds: when nothing changed, nothing is touched, so Play services keeps
 * its inside/outside memory across service restarts. Fences are lost on reboot, app data clear and a
 * GEOFENCE_NOT_AVAILABLE alert; the boot count (boot time where there is none) and the receiver's
 * error path cover those.
 */
internal class FamilyBoundaryMonitor(private val context: Context) {
    companion object {
        const val ACTION = "za.co.relatives.app.tracking.FAMILY_BOUNDARY"
        private const val REQUEST = 4
        private const val PREFIX = "boundary:"
        private const val MAX_NATIVE_REGIONS = 90
        private const val CONFIG_MS = 3 * 60_000L
        private const val PREFS = "relatives_boundaries"

        private fun pendingIntent(context: Context, flags: Int): PendingIntent? =
            PendingIntent.getBroadcast(context, REQUEST, Intent(context, GeofenceReceiver::class.java).setAction(ACTION),
                flags or PendingIntent.FLAG_MUTABLE)

        fun owns(scope: String, id: String): Boolean = id.startsWith("$PREFIX$scope:")

        fun eligible(context: Context): Boolean = GmsSupport.available(context) &&
            TrackingService.hasPreciseLocation(context) && TrackingService.hasBackgroundLocation(context)

        /**
         * Play services dropped the fences (a geofence error alert). Forgetting the signature makes the
         * next registration add them again, even when the alert arrived while the service was stopped.
         */
        fun forgetRegistration(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("signature").apply()
        }

        /** Removes the fences and forgets the saved zones and signature (stop, sign-out, consent change). */
        fun removeRegistrations(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
            val pending = pendingIntent(context, PendingIntent.FLAG_NO_CREATE) ?: return
            runCatching { LocationServices.getGeofencingClient(context).removeGeofences(pending) }
            pending.cancel()
        }

        /** What a registration covers; equal signatures mean Play services already holds these fences. */
        internal fun signature(scope: String, regions: List<Region>, bootCount: Int): String =
            buildString {
                append(scope).append('|').append(bootCount)
                for (region in regions.sortedBy { it.id }) {
                    append('|').append(region.id).append(':').append(region.lat).append(',').append(region.lng)
                        .append(',').append(region.radius)
                    for ((x, y) in region.vertices) append(';').append(x).append(',').append(y)
                }
            }

        private fun relativeLongitude(value: Double, reference: Double): Double =
            (value - reference + 540.0) % 360.0 - 180.0

        fun distance(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Float {
            val result = FloatArray(1)
            Location.distanceBetween(lat1, lng1, lat2, lng2, result)
            return result[0]
        }

        /** Parses one region from the server; null when it is malformed. */
        internal fun parseRegion(row: JsonObject): Region? {
            val id = row.text("id")?.takeIf { it.matches(Regex("[fp][1-9][0-9]{0,19}")) } ?: return null
            val lat = row.text("lat")?.toDoubleOrNull()
            val lng = row.text("lng")?.toDoubleOrNull()
            val radius = row.text("radius_m")?.toFloatOrNull()
            if (lat != null && lng != null && radius != null) {
                return if (lat in -90.0..90.0 && lng in -180.0..180.0 && radius in 1f..50_000f) Region(id, lat, lng, radius) else null
            }
            val ring = row.get("vertices")?.takeIf { it.isJsonArray }?.asJsonArray ?: return null
            val points = ring.mapNotNull { vertex ->
                if (!vertex.isJsonArray || vertex.asJsonArray.size() != 2) return@mapNotNull null
                val point = vertex.asJsonArray
                val x = runCatching { point[0].asDouble }.getOrNull() ?: return@mapNotNull null
                val y = runCatching { point[1].asDouble }.getOrNull() ?: return@mapNotNull null
                if (x !in -90.0..90.0 || y !in -180.0..180.0) return@mapNotNull null
                x to y
            }
            if (points.size != ring.size() || points.size < 3) return null
            val centerLat = points.map { it.first }.average()
            val reference = points.first().second
            val centerLng = relativeLongitude(reference + points.map { relativeLongitude(it.second, reference) }.average(), 0.0)
            val extent = points.maxOf { (x, y) -> distance(centerLat, centerLng, x, y) }
            // The circle is a native wake hint. The full polygon is used for distance checks.
            return Region(id, centerLat, centerLng, extent.coerceAtMost(50_000f), points)
        }
    }

    internal data class Region(
        val id: String, val lat: Double, val lng: Double, val radius: Float,
        val vertices: List<Pair<Double, Double>> = emptyList(),
    ) {
        fun centerDistance(location: Location): Float = distance(location.latitude, location.longitude, lat, lng)

        /** Inside the zone (for a polygon, inside the circle that encloses it). */
        fun contains(location: Location): Boolean = centerDistance(location) < radius

        fun boundaryDistance(location: Location): Float {
            if (vertices.isEmpty()) return abs(centerDistance(location) - radius)
            val scale = cos(Math.toRadians(location.latitude)) * 111_195
            val reference = vertices.first().second
            val from = relativeLongitude(location.longitude, reference)
            val points = vertices.map { (lat, lng) ->
                (relativeLongitude(lng, reference) - from) * scale to (lat - location.latitude) * 111_195
            }
            var minimum = Double.POSITIVE_INFINITY
            var (ax, ay) = points.last()
            for ((bx, by) in points) {
                val dx = bx - ax
                val dy = by - ay
                val length = dx * dx + dy * dy
                val fraction = if (length > 0) (-(ax * dx + ay * dy) / length).coerceIn(0.0, 1.0) else 0.0
                minimum = minOf(minimum, hypot(ax + fraction * dx, ay + fraction * dy))
                ax = bx
                ay = by
            }
            return minimum.toFloat()
        }
    }

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private var regions: List<Region> = savedRegions()
    private var nextSync = 0L
    private var generation = 0
    private var registering = false
    private var removedIneligible = false

    fun nearBoundary(location: Location): Boolean = regions.any {
        it.boundaryDistance(location) <= maxOf(45f, minOf(120f, location.accuracy * 1.5f))
    }

    /** Inside any zone or within [metres] of its edge. */
    fun within(location: Location, metres: Float): Boolean = regions.any {
        it.contains(location) || it.boundaryDistance(location) <= metres
    }

    fun invalidate() {
        generation++
        nextSync = 0
        registering = false
        regions = emptyList()
        removeRegistrations(context)
    }

    /** The fences were dropped by Play services; the saved zones stay and the next refresh adds them again. */
    fun registrationLost() {
        generation++
        registering = false
        forgetRegistration(context)
    }

    suspend fun refresh(consent: PreferencesManager.TrackingConsent, getLocation: () -> Location?) {
        val now = SystemClock.elapsedRealtime()
        if (now >= nextSync) {
            nextSync = now + 30_000L
            val reply = TrackingTransport(context).monitorRegions(consent.sessionCookie)
            if (PreferencesManager(context).trackingConsent()?.scope != consent.scope) return
            when {
                reply == null || (!reply.success && reply.code != 401 && reply.code != 403) -> Unit
                reply.code == 401 || reply.code == 403 -> {
                    invalidate()
                    return
                }
                else -> {
                    val data = reply.data?.get("regions")?.takeIf { it.isJsonArray }?.asJsonArray
                    if (data != null) {
                        regions = data.mapNotNull { item -> if (item.isJsonObject) parseRegion(item.asJsonObject) else null }
                        prefs.edit().putString("regions", data.toString()).putString("regions_scope", consent.scope).apply()
                        nextSync = now + CONFIG_MS
                    }
                }
            }
        }
        // Registration also works from the saved zones when the download failed.
        register(consent.scope, getLocation())
    }

    private fun savedRegions(): List<Region> {
        val scope = PreferencesManager(context).trackingConsent()?.scope ?: return emptyList()
        if (prefs.getString("regions_scope", null) != scope) return emptyList()
        val json = prefs.getString("regions", null) ?: return emptyList()
        return runCatching {
            JsonParser.parseString(json).takeIf { it.isJsonArray }?.asJsonArray
                ?.mapNotNull { item -> if (item.isJsonObject) parseRegion(item.asJsonObject) else null }
        }.getOrNull() ?: emptyList()
    }

    private fun bootCount(): Int = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    /** Wall-clock time of this boot; used where the phone keeps no boot count. */
    private fun bootTime(): Long = System.currentTimeMillis() - SystemClock.elapsedRealtime()

    /**
     * True when the saved registration was made in this boot. Without a boot count, a boot time more
     * than two minutes away from the saved one means the phone restarted (fences are lost on reboot).
     */
    private fun sameBoot(): Boolean =
        bootCount() >= 0 || abs(prefs.getLong("boot_at", Long.MIN_VALUE / 2) - bootTime()) < 120_000

    private fun saveSignature(signature: String) {
        prefs.edit().putString("signature", signature).putLong("boot_at", bootTime()).apply()
    }

    @SuppressLint("MissingPermission")
    private fun register(scope: String, location: Location?) {
        if (!eligible(context) || !TrackingService.providersEnabled(context)) {
            if (!removedIneligible) {
                removedIneligible = true
                generation++
                registering = false
                val pending = pendingIntent(context, PendingIntent.FLAG_NO_CREATE)
                if (pending != null) runCatching { LocationServices.getGeofencingClient(context).removeGeofences(pending) }
                prefs.edit().remove("signature").apply()
            }
            return
        }
        removedIneligible = false
        val selected = if (location != null && regions.size > MAX_NATIVE_REGIONS) {
            regions.sortedBy { it.boundaryDistance(location) }.take(MAX_NATIVE_REGIONS)
        } else {
            regions.take(MAX_NATIVE_REGIONS)
        }
        val signature = signature(scope, selected, bootCount())
        if (registering || (sameBoot() && signature == prefs.getString("signature", null))) return

        val attempt = ++generation
        registering = true
        val pending = pendingIntent(context, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
        val client = LocationServices.getGeofencingClient(context)
        prefs.edit().remove("signature").apply()
        client.removeGeofences(pending).addOnCompleteListener {
            if (generation != attempt) return@addOnCompleteListener
            if (PreferencesManager(context).trackingConsent()?.scope != scope || !eligible(context)) {
                registering = false
                return@addOnCompleteListener
            }
            if (selected.isEmpty()) {
                registering = false
                saveSignature(signature)
                return@addOnCompleteListener
            }
            val fences = selected.map { region ->
                Geofence.Builder().setRequestId("$PREFIX$scope:${region.id}")
                    .setCircularRegion(region.lat, region.lng, maxOf(100f, region.radius))
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER or Geofence.GEOFENCE_TRANSITION_EXIT)
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .build()
            }
            val request = GeofencingRequest.Builder().setInitialTrigger(0).addGeofences(fences).build()
            try {
                client.addGeofences(request, pending).addOnCompleteListener { task ->
                    if (generation == attempt) {
                        registering = false
                        if (task.isSuccessful) {
                            saveSignature(signature)
                        } else {
                            Log.w("FamilyBoundaryMonitor", "Android geofence registration unavailable")
                        }
                    } else if (PreferencesManager(context).trackingConsent()?.scope != scope) {
                        client.removeGeofences(fences.map { it.requestId })
                    }
                }
            } catch (_: SecurityException) {
                registering = false
            }
        }
    }
}
