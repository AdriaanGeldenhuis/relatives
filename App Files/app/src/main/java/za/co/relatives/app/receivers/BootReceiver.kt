package za.co.relatives.app.receivers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import za.co.relatives.app.tracking.FamilyBoundaryMonitor
import za.co.relatives.app.tracking.TrackingHeartbeatReceiver
import za.co.relatives.app.tracking.TrackingService
import za.co.relatives.app.tracking.WatchdogAlarmReceiver
import za.co.relatives.app.utils.PreferencesManager

/**
 * Restarts [TrackingService] after device boot or app update,
 * but only if the user had tracking enabled before.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "BootReceiver"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val validActions = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            "android.intent.action.QUICKBOOT_POWERON",
            "com.htc.intent.action.QUICKBOOT_POWERON",
            Intent.ACTION_MY_PACKAGE_REPLACED,
        )
        if (intent.action !in validActions) return

        WatchdogAlarmReceiver.cancel(context)
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            // Phone geofences and alarms do not survive a restart: the next registration adds the
            // fences again, and the check-in alarm revives sharing or says that it is paused.
            FamilyBoundaryMonitor.forgetRegistration(context)
            if (TrackingService.isTrackingEnabled(context)) {
                TrackingHeartbeatReceiver.schedule(context, PreferencesManager(context).trackingPolicy().idleSeconds * 1000L)
            }
        }
        if (TrackingService.isTrackingEnabled(context) &&
            TrackingService.hasLocationPermission(context) &&
            TrackingService.canReviveFromBackground(context)
        ) {
            // Android may defer or refuse a background restart. In that case
            // the app resumes sharing when the user next opens it.
            Log.i(TAG, "Tracking was enabled, restarting service after boot")
            TrackingService.revive(context)
        }
    }
}
