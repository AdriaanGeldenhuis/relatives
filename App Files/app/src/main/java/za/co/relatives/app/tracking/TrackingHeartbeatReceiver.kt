package za.co.relatives.app.tracking

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import za.co.relatives.app.services.FcmRegistrationWorker
import za.co.relatives.app.utils.PreferencesManager

/**
 * The still-phone check-in. A location request alone stops delivering once a still phone is in
 * deep sleep, so a Doze-allowed alarm wakes the service about once per idle interval (Android
 * allows such alarms roughly every 9-15 minutes in deep sleep). No exact-alarm permission is used.
 */
class TrackingHeartbeatReceiver : BroadcastReceiver() {

    companion object {
        private const val ACTION_CHECK_IN = "za.co.relatives.app.tracking.CHECK_IN"
        /** The repeating alarm of older versions; it is cancelled when it fires. */
        private const val ACTION_LEGACY_HEARTBEAT = "za.co.relatives.app.tracking.HEARTBEAT"
        private const val REQUEST_CODE = 101

        private fun pending(context: Context, flags: Int): PendingIntent? = PendingIntent.getBroadcast(
            context, REQUEST_CODE,
            Intent(context, TrackingHeartbeatReceiver::class.java).setAction(ACTION_CHECK_IN),
            flags or PendingIntent.FLAG_IMMUTABLE,
        )

        fun schedule(context: Context, delayMs: Long) {
            val alarm = context.getSystemService(AlarmManager::class.java) ?: return
            val pending = pending(context, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
            runCatching {
                alarm.setAndAllowWhileIdle(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(60_000), pending,
                )
            }
        }

        fun cancel(context: Context) {
            val pending = pending(context, PendingIntent.FLAG_NO_CREATE) ?: return
            context.getSystemService(AlarmManager::class.java)?.cancel(pending)
            pending.cancel()
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_LEGACY_HEARTBEAT) {
            PendingIntent.getBroadcast(
                context, REQUEST_CODE,
                Intent(context, TrackingHeartbeatReceiver::class.java).setAction(ACTION_LEGACY_HEARTBEAT),
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )?.let { legacy ->
                context.getSystemService(AlarmManager::class.java)?.cancel(legacy)
                legacy.cancel()
            }
            return
        }
        if (intent.action != ACTION_CHECK_IN) return
        val prefs = PreferencesManager(context)
        val policy = prefs.trackingPolicy()
        if (prefs.trackingConsent() == null || !policy.canCollect) {
            cancel(context)
            return
        }
        schedule(context, policy.idleSeconds * 1000L)
        // A setting changed since the last check-in (Location, battery use): the server is told, so
        // the family map can name it. Nothing is sent while the phone's state is as registered.
        FcmRegistrationWorker.enqueue(context)
        if (!TrackingService.checkInAlarm(context)) TrackingService.showSharingPaused(context)
    }
}
