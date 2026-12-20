package za.co.relatives.app.tracking

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.gson.JsonObject
import kotlinx.coroutines.CancellationException
import za.co.relatives.app.utils.PreferencesManager
import java.util.concurrent.TimeUnit

internal data class FamilyWake(val id: String, val scope: String, val expiresAtMs: Long) {
    fun putInto(intent: Intent): Intent = intent.putExtra(ID, id).putExtra(SCOPE, scope).putExtra(EXPIRES, expiresAtMs)

    companion object {
        private const val ID = "family_wake_id"
        private const val SCOPE = "family_wake_scope"
        private const val EXPIRES = "family_wake_expires"
        private val idPattern = Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")

        fun from(intent: Intent?): FamilyWake? {
            val id = intent?.getStringExtra(ID)?.takeIf(idPattern::matches) ?: return null
            val scope = intent.getStringExtra(SCOPE) ?: return null
            return FamilyWake(id, scope, intent.getLongExtra(EXPIRES, 0))
        }

        fun receive(context: Context, data: Map<String, String>, highPriorityPush: Boolean = false) {
            val prefs = PreferencesManager(context)
            val id = data["request_id"]?.takeIf(idPattern::matches) ?: return
            if (data["installation_id"] != prefs.deviceUuid) return
            val expiry = data["expires_at_ms"]?.toLongOrNull() ?: return
            val consent = prefs.trackingConsent()
            val capability = TrackingService.wakeCapability(context)
            if (consent == null || capability != "silent_ready") {
                val state = if (consent == null) "paused" else capability
                WakeReceiptWorker.enqueue(context, id, state, expiry)
                return
            }
            if (!TrackingService.startFamilyWake(context, FamilyWake(id, consent.scope, expiry), highPriorityPush)) {
                WakeReceiptWorker.enqueue(context, id, "open_required", expiry)
            }
        }

        fun pending(context: Context, consent: PreferencesManager.TrackingConsent, data: JsonObject?) {
            if (data == null) return
            val id = data.text("request_id")?.takeIf(idPattern::matches) ?: return
            val expiry = data.number("expires_at_ms") ?: return
            TrackingService.startFamilyWake(context, FamilyWake(id, consent.scope, expiry))
        }

        suspend fun acknowledge(context: Context, cookie: String, id: String, state: String): TrackingTransport.Reply? {
            val prefs = PreferencesManager(context)
            if (prefs.sessionToken != cookie) return null
            return try {
                TrackingTransport(context).call("wake_ack.php", cookie, JsonObject().apply {
                    addProperty("request_id", id)
                    addProperty("device_id", prefs.deviceUuid)
                    addProperty("state", state)
                })
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        }

        fun deadline(remainingMs: Long): Long =
            SystemClock.elapsedRealtime() + remainingMs.coerceIn(0, 60_000)
    }
}

class WakeReceiptWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        /** [urgent]: sent from a push, so the viewer learns at once; expedited where JobScheduler supports it (12+). */
        internal fun enqueue(context: Context, id: String, state: String, expiresAtMs: Long, live: Boolean = false, urgent: Boolean = false) {
            val prefs = PreferencesManager(context)
            val binding = prefs.sessionBinding() ?: return
            val builder = OneTimeWorkRequestBuilder<WakeReceiptWorker>()
                .setInputData(workDataOf("id" to id, "state" to state, "expires" to expiresAtMs, "binding" to binding, "live" to live))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(androidx.work.BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            if (urgent && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            }
            WorkManager.getInstance(context).enqueueUniqueWork("wake_receipt_$id", ExistingWorkPolicy.KEEP, builder.build())
        }
    }

    override suspend fun doWork(): Result {
        val id = inputData.getString("id") ?: return Result.success()
        val state = inputData.getString("state") ?: return Result.success()
        val prefs = PreferencesManager(applicationContext)
        val cookie = prefs.sessionToken ?: return Result.success()
        if (prefs.sessionBinding() != inputData.getString("binding")) return Result.success()
        val reply = if (inputData.getBoolean("live", false)) {
            try {
                TrackingTransport(applicationContext).call("live_session.php", cookie, JsonObject().apply {
                    addProperty("action", state)
                    addProperty("session_id", id)
                    addProperty("device_id", prefs.deviceUuid)
                })
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        } else FamilyWake.acknowledge(applicationContext, cookie, id, state)
        if ((reply == null || reply.code >= 500) && runAttemptCount < 2 &&
            TrackingClock.now() < inputData.getLong("expires", 0L)
        ) return Result.retry()
        return Result.success()
    }
}
