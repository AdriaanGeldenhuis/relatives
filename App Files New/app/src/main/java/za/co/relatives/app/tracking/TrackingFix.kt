package za.co.relatives.app.tracking

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import za.co.relatives.app.data.QueuedLocationEntity

internal object TrackingFix {
    fun captureElapsedMs(location: Location) = location.elapsedRealtimeNanos / 1_000_000
    fun ageMs(location: Location) = SystemClock.elapsedRealtime() - captureElapsedMs(location)

    fun isFresh(location: Location): Boolean =
        ageMs(location) in 0L..TrackingMotion.STALE_FIX_MS && location.time > 0 &&
            location.latitude in -90.0..90.0 && location.longitude in -180.0..180.0 &&
            (!location.hasAccuracy() || location.accuracy in 0f..TrackingMotion.MAX_UPLOAD_ACCURACY_M)

    @SuppressLint("MissingPermission")
    suspend fun current(
        context: Context, highAccuracy: Boolean, platformOnly: Boolean = false,
        timeoutMs: Long = 25_000L, captureAfterMs: Long? = null, allowGps: Boolean = true,
        targetAccuracyM: Float? = null,
    ): Location? {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        fun qualifying(location: Location?) = location?.takeIf {
            isFresh(it) && (captureAfterMs == null || captureElapsedMs(it) >= captureAfterMs)
        }
        return withTimeoutOrNull(timeoutMs) {
            try {
                if (!platformOnly && GmsSupport.available(context)) {
                    val fusedBudget = if (timeoutMs > 5000) timeoutMs - 2000 else timeoutMs
                    var best: Location? = null
                    val fused = withTimeoutOrNull(fusedBudget) {
                        suspendCancellableCoroutine<Location?> { continuation ->
                            val client = LocationServices.getFusedLocationProviderClient(context)
                            if (highAccuracy && targetAccuracyM != null) {
                                val callback = object : LocationCallback() {
                                    override fun onLocationResult(result: LocationResult) {
                                        val candidate = result.locations.mapNotNull(::qualifying)
                                            .filter(Location::hasAccuracy).minByOrNull { it.accuracy } ?: return
                                        if (candidate.accuracy < (best?.accuracy ?: Float.MAX_VALUE)) best = candidate
                                        if (candidate.accuracy <= targetAccuracyM && continuation.isActive) {
                                            client.removeLocationUpdates(this)
                                            continuation.resume(candidate)
                                        }
                                    }
                                }
                                continuation.invokeOnCancellation { client.removeLocationUpdates(callback) }
                                val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000)
                                    .setMaxUpdateAgeMillis(0).setDurationMillis(fusedBudget).setWaitForAccurateLocation(true).build()
                                client.requestLocationUpdates(request, callback, Looper.getMainLooper()).addOnFailureListener {
                                    if (continuation.isActive) continuation.resume(null)
                                }
                                return@suspendCancellableCoroutine
                            }
                            val source = CancellationTokenSource()
                            continuation.invokeOnCancellation { source.cancel() }
                            val request = CurrentLocationRequest.Builder()
                                .setPriority(if (highAccuracy) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY)
                                .setMaxUpdateAgeMillis(if (captureAfterMs == null) 3000 else 0)
                                .setDurationMillis((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(1))
                                .build()
                            client.getCurrentLocation(request, source.token)
                                .addOnCompleteListener { task ->
                                    if (continuation.isActive) continuation.resume(if (task.isSuccessful) task.result else null)
                                }
                        }
                    }
                    qualifying(fused ?: best)?.let { return@withTimeoutOrNull it }
                }
                val manager = context.getSystemService(LocationManager::class.java) ?: return@withTimeoutOrNull null
                val precise = ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) ==
                    android.content.pm.PackageManager.PERMISSION_GRANTED
                val enabled = if (highAccuracy && precise && allowGps) {
                    listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                } else {
                    listOf(LocationManager.NETWORK_PROVIDER) + if (precise && allowGps) listOf(LocationManager.GPS_PROVIDER) else emptyList()
                }.filter { manager.isProviderEnabled(it) }
                for ((index, provider) in enabled.withIndex()) {
                    val remaining = deadline - SystemClock.elapsedRealtime()
                    if (remaining <= 0) break
                    val limit = if (index + 1 < enabled.size) remaining * 2 / 3 else remaining
                    val location = withTimeoutOrNull(limit) {
                        suspendCancellableCoroutine<Location?> { continuation ->
                            val signal = CancellationSignal()
                            continuation.invokeOnCancellation { signal.cancel() }
                            if (captureAfterMs == null) {
                                LocationManagerCompat.getCurrentLocation(
                                    manager, provider, signal, ContextCompat.getMainExecutor(context),
                                ) { if (continuation.isActive) continuation.resume(it) }
                            } else {
                                val listener = object : LocationListener {
                                    override fun onLocationChanged(location: Location) {
                                        if (qualifying(location) != null && continuation.isActive) {
                                            manager.removeUpdates(this)
                                            continuation.resume(location)
                                        }
                                    }
                                    override fun onProviderEnabled(provider: String) = Unit
                                    override fun onProviderDisabled(provider: String) = Unit
                                    @Deprecated("Location providers no longer send status callbacks.")
                                    override fun onStatusChanged(provider: String, status: Int, extras: Bundle?) = Unit
                                }
                                manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
                                continuation.invokeOnCancellation { manager.removeUpdates(listener) }
                            }
                        }
                    }
                    qualifying(location)?.let { return@withTimeoutOrNull it }
                }
                null
            } catch (_: SecurityException) {
                null
            } catch (_: IllegalArgumentException) {
                null
            }
        }
    }

    fun asQueueEntry(location: Location, moving: Boolean, batteryLevel: Int? = null) =
        QueuedLocationEntity(
            lat = location.latitude,
            lng = location.longitude,
            accuracy = location.takeIf(Location::hasAccuracy)?.accuracy,
            altitude = location.takeIf(Location::hasAltitude)?.altitude,
            bearing = location.takeIf(Location::hasBearing)?.bearing,
            speed = location.takeIf(Location::hasSpeed)?.speed,
            speedKmh = location.takeIf(Location::hasSpeed)?.speed?.times(3.6f),
            isMoving = moving,
            batteryLevel = batteryLevel,
            timestamp = TrackingClock.capture(location),
        )
}

internal object TrackingClock {
    private data class Anchor(val epoch: Long, val elapsed: Long)
    @Volatile private var anchor: Anchor? = null

    fun sync(epochMs: Long, elapsedMs: Long = SystemClock.elapsedRealtime()) {
        anchor = Anchor(epochMs, elapsedMs)
    }

    /**
     * The server stamped [serverMs] somewhere between sending and receiving. Keep the anchor while it
     * agrees with that window, so a slow reply cannot make a later fix look older; otherwise re-anchor
     * at the receive time, which can lag the server by one round trip but never runs ahead of it
     * (the server rejects capture times in the future).
     */
    /** Returns true when the anchor moved (and is worth saving). */
    fun observe(serverMs: Long, sentElapsed: Long, receivedElapsed: Long): Boolean {
        val current = anchor
        if (current != null && sentElapsed in 1..receivedElapsed) {
            val earliest = current.epoch + sentElapsed - current.elapsed
            val latest = current.epoch + receivedElapsed - current.elapsed
            if (serverMs in earliest..latest) return false
        }
        anchor = Anchor(serverMs, receivedElapsed)
        return true
    }

    /**
     * Elapsed realtime survives a process restart but not a reboot, so the anchor is saved with the
     * boot count. Fixes taken after a restart, before the first server reply, then still use server time.
     */
    fun save(context: Context) {
        val current = anchor ?: return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putLong("epoch", current.epoch).putLong("elapsed", current.elapsed).putInt("boot", bootCount(context))
            .apply()
    }

    fun restore(context: Context) {
        if (anchor != null) return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val boot = bootCount(context)
        if (boot < 0 || prefs.getInt("boot", -1) != boot || !prefs.contains("epoch")) return
        anchor = Anchor(prefs.getLong("epoch", 0L), prefs.getLong("elapsed", 0L))
    }

    private const val PREFS = "relatives_tracking_clock"

    private fun bootCount(context: Context): Int =
        Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    internal fun epochAt(elapsedMs: Long): Long? = anchor?.let { it.epoch + elapsedMs - it.elapsed }

    internal fun reset() {
        anchor = null
    }

    fun now(): Long = anchor?.let { it.epoch + SystemClock.elapsedRealtime() - it.elapsed } ?: System.currentTimeMillis()

    fun capture(location: Location): Long = anchor?.let {
        it.epoch + TrackingFix.captureElapsedMs(location) - it.elapsed
    } ?: location.time
}
