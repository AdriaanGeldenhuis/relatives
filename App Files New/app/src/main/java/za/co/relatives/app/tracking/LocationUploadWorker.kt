package za.co.relatives.app.tracking

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import za.co.relatives.app.BuildConfig
import za.co.relatives.app.data.QueuedLocationEntity
import za.co.relatives.app.data.TrackingStore
import za.co.relatives.app.utils.PreferencesManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

class LocationUploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        const val WORK_NAME = "location_upload"

        /** [replace] lets an urgent follow-up replace a job that is waiting in back-off. */
        fun enqueue(context: Context, delaySeconds: Long = 0) {
            val request = OneTimeWorkRequestBuilder<LocationUploadWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(delaySeconds, TimeUnit.SECONDS)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                WORK_NAME, ExistingWorkPolicy.KEEP, request,
            )
        }
    }

    override suspend fun doWork(): Result {
        val prefs = PreferencesManager(applicationContext)
        val consent = prefs.trackingConsent() ?: return Result.success()
        // While live, the service sends every row itself, newest first.
        if (TrackingService.liveActive) return Result.success()
        val store = TrackingStore(applicationContext)
        store.expireOlderThan(TrackingClock.now() - 7L * 24 * 60 * 60 * 1000)
        repeat(3) {
            if (TrackingService.liveActive) return Result.success()
            when (LocationUploader.send(applicationContext, consent)) {
                UploadResult.EMPTY, UploadResult.BLOCKED -> return Result.success()
                UploadResult.RETRY -> return Result.retry()
                UploadResult.SENT -> Unit
            }
        }
        return if (store.unsentCount(consent.scope) == 0) Result.success() else Result.retry()
    }
}

internal enum class UploadResult { EMPTY, SENT, BLOCKED, RETRY }

/** Which queued rows one upload carries. */
internal sealed class UploadMode {
    /** Urgent rows first, then oldest first. */
    data class All(val limit: Int = 100) : UploadMode()
    data class ById(val id: String) : UploadMode()
    /** The most recently queued row alone. */
    object Newest : UploadMode()
}

/** [live] is present only when the server answered successfully. */
internal data class UploadOutcome(val result: UploadResult, val live: LiveReply? = null)

/** Outcome of a position-less check-in. */
internal enum class CheckInResult {
    /** The server recorded contact for this phone. */
    DONE,
    /** Another installation of this member holds the pin; upload the fix instead. */
    NOT_OWNER,
    /** An older server without check-ins (HTTP 422). */
    UNSUPPORTED,
    BLOCKED,
    FAILED,
}

/** One sender for the foreground fast path and WorkManager's durable drain. */
internal object LocationUploader {
    private val gate = Mutex()
    private val gson = Gson()

    suspend fun send(context: Context, consent: PreferencesManager.TrackingConsent, urgentId: String? = null): UploadResult =
        upload(context, consent, if (urgentId == null) UploadMode.All() else UploadMode.ById(urgentId)).result

    suspend fun upload(
        context: Context, consent: PreferencesManager.TrackingConsent, mode: UploadMode = UploadMode.All(),
        liveSessionId: String? = null, timeoutSeconds: Long = 8,
    ): UploadOutcome =
        gate.withLock {
            val prefs = PreferencesManager(context)
            if (prefs.trackingConsent()?.scope != consent.scope || !prefs.trackingPolicy().canCollect ||
                !TrackingService.hasLocationPermission(context) || !TrackingService.canShowTrackingNotification(context)
            ) return@withLock UploadOutcome(UploadResult.BLOCKED)

            val store = TrackingStore(context)
            // A full or damaged database must not reach the service's coroutine scope, which would kill the app.
            val fixes = try {
                store.expireWake(TrackingClock.now())
                when (mode) {
                    is UploadMode.All -> store.getUnsentLocations(consent.scope, mode.limit)
                    is UploadMode.ById -> listOfNotNull(store.getUnsentLocation(consent.scope, mode.id))
                    UploadMode.Newest -> listOfNotNull(store.newestUnsent(consent.scope))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Log.w("LocationUploader", "Could not read the location queue", error)
                return@withLock UploadOutcome(UploadResult.RETRY)
            }
            if (fixes.isEmpty() && liveSessionId == null) return@withLock UploadOutcome(UploadResult.EMPTY)
            if (prefs.trackingConsent()?.scope != consent.scope) return@withLock UploadOutcome(UploadResult.BLOCKED)

            try {
                val body = payload(fixes, prefs.deviceUuid)
                if (liveSessionId != null) body.add("live_pulse", JsonObject().apply {
                    addProperty("session_id", liveSessionId)
                    addProperty("device_id", prefs.deviceUuid)
                })
                val reply = TrackingTransport(context, timeoutSeconds).call("batch.php", consent.sessionCookie, body)
                if (prefs.trackingConsent()?.scope != consent.scope) return@withLock UploadOutcome(UploadResult.BLOCKED)
                when {
                    reply.code == 401 -> {
                        TrackingService.signInRequired(context)
                        UploadOutcome(UploadResult.BLOCKED)
                    }
                    reply.code == 403 && reply.error == "location_sharing_disabled" -> {
                        TrackingService.accountSharingDisabled(context, consent.sessionCookie)
                        UploadOutcome(UploadResult.BLOCKED)
                    }
                    reply.success && reply.body?.text("message") == "tracking_disabled" -> {
                        TrackingService.applyServerPolicy(context, consent.sessionCookie, JsonObject().apply {
                            addProperty("mode", 0)
                        })
                        UploadOutcome(UploadResult.BLOCKED)
                    }
                    reply.success -> {
                        val settings = reply.data?.getAsJsonObject("server_settings")
                        if (settings != null) TrackingService.applyServerPolicy(context, consent.sessionCookie, settings, reply)
                        FamilyWake.pending(context, consent, reply.data?.get("pending_wake")
                            ?.takeIf { it.isJsonObject }?.asJsonObject)
                        val results = reply.data?.getAsJsonArray("results")
                        val acknowledged = UploadReceipts.acknowledged(fixes.map { it.clientEventId }, results)
                        for ((id, status) in acknowledged) {
                            if (status == "skipped" || status == "error") {
                                Log.i("TrackingUpload", "Location dropped with server result $status")
                            }
                            store.markSent(id)
                        }
                        store.cleanupSent()
                        // Receipts are stored before the service acts on the session report.
                        val live = liveReply(reply, liveSessionId)
                        TrackingService.onUploadReply(context, consent.sessionCookie, live)
                        UploadOutcome(if (acknowledged.size == fixes.size) UploadResult.SENT else UploadResult.RETRY, live)
                    }
                    else -> {
                        Log.w("TrackingUpload", "Location upload HTTP ${reply.code}")
                        UploadOutcome(UploadResult.RETRY)
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                Log.w("TrackingUpload", "Location transport unavailable")
                UploadOutcome(UploadResult.RETRY)
            }
        }

    /**
     * A still phone with no useful new position reports that it is reachable. The server stamps contact
     * only for the installation that owns the member's pin.
     */
    suspend fun checkIn(context: Context, consent: PreferencesManager.TrackingConsent, timeoutSeconds: Long = 8): CheckInResult =
        gate.withLock {
            val prefs = PreferencesManager(context)
            if (prefs.trackingConsent()?.scope != consent.scope || !prefs.trackingPolicy().canCollect ||
                !TrackingService.hasLocationPermission(context) || !TrackingService.canShowTrackingNotification(context)
            ) return@withLock CheckInResult.BLOCKED
            try {
                val body = JsonObject().apply {
                    add("locations", JsonArray())
                    add("check_in", JsonObject().apply { addProperty("device_id", prefs.deviceUuid) })
                }
                val reply = TrackingTransport(context, timeoutSeconds).call("batch.php", consent.sessionCookie, body)
                if (prefs.trackingConsent()?.scope != consent.scope) return@withLock CheckInResult.BLOCKED
                when {
                    reply.code == 401 -> {
                        TrackingService.signInRequired(context)
                        CheckInResult.BLOCKED
                    }
                    reply.code == 403 && reply.error == "location_sharing_disabled" -> {
                        TrackingService.accountSharingDisabled(context, consent.sessionCookie)
                        CheckInResult.BLOCKED
                    }
                    reply.code == 422 -> CheckInResult.UNSUPPORTED
                    reply.success && reply.body?.text("message") == "tracking_disabled" -> {
                        TrackingService.applyServerPolicy(context, consent.sessionCookie, JsonObject().apply {
                            addProperty("mode", 0)
                        })
                        CheckInResult.BLOCKED
                    }
                    reply.success -> {
                        val settings = reply.data?.getAsJsonObject("server_settings")
                        if (settings != null) TrackingService.applyServerPolicy(context, consent.sessionCookie, settings, reply)
                        TrackingService.onUploadReply(context, consent.sessionCookie, liveReply(reply, null))
                        when (reply.data?.flag("checked_in")) {
                            true -> CheckInResult.DONE
                            false -> CheckInResult.NOT_OWNER
                            null -> CheckInResult.UNSUPPORTED
                        }
                    }
                    else -> CheckInResult.FAILED
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                CheckInResult.FAILED
            }
        }

    /** A family_live that is present but unreadable counts as not reported, never as "no session". */
    private fun liveReply(reply: TrackingTransport.Reply, pulsedId: String?): LiveReply {
        val data = reply.data
        val element = data?.get("family_live")
        val family = element?.takeIf { it.isJsonObject }?.asJsonObject?.let(LeaseInfo::from)
        val reported = element != null && (element.isJsonNull || family != null)
        val pulse = data?.get("live_session")?.takeIf { it.isJsonObject }?.asJsonObject?.let(LeaseInfo::from)
        return LiveReply(reply.sentAt, reported, family, pulsedId, pulse)
    }

    private fun payload(fixes: List<QueuedLocationEntity>, deviceId: String): JsonObject {
        val utc = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val locations = fixes.map { fix ->
            mapOf(
                "client_event_id" to fix.clientEventId,
                "lat" to fix.lat,
                "lng" to fix.lng,
                "accuracy_m" to fix.accuracy,
                "altitude_m" to fix.altitude,
                "bearing_deg" to fix.bearing,
                "speed_mps" to fix.speed,
                "recorded_at" to utc.format(Date(fix.timestamp)),
                "recorded_at_ms" to fix.timestamp,
                "wake_request_id" to fix.wakeRequestId,
                "consent_scope" to fix.consentScope,
                "device_id" to deviceId,
                "platform" to "android",
                "app_version" to BuildConfig.VERSION_NAME,
            )
        }
        return gson.toJsonTree(mapOf("locations" to locations)).asJsonObject
    }
}

internal object UploadReceipts {
    fun acknowledged(ids: List<String>, results: JsonArray?): Map<String, String> {
        val accepted = mutableMapOf<String, String>()
        for (element in results ?: return accepted) {
            if (!element.isJsonObject) continue
            val result = element.asJsonObject
            val index = result.number("index")?.toInt() ?: continue
            val id = ids.getOrNull(index) ?: continue
            val returned = result.text("client_event_id")
            if (returned != null && returned != id) continue
            when (val status = result.text("status")) {
                "stored", "duplicate", "skipped", "error" -> accepted[id] = status
            }
        }
        return accepted
    }
}
