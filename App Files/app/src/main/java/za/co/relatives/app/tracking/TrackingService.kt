package za.co.relatives.app.tracking

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.location.LocationManagerCompat
import androidx.work.WorkManager
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.DetectedActivity
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingClient
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.channels.Channel
import com.google.gson.JsonObject
import kotlinx.coroutines.launch
import java.util.Calendar
import kotlin.math.abs
import za.co.relatives.app.BuildConfig
import za.co.relatives.app.MainActivity
import za.co.relatives.app.R
import za.co.relatives.app.data.TrackingStore
import za.co.relatives.app.network.NetworkClient
import za.co.relatives.app.services.FcmRegistrationWorker
import za.co.relatives.app.utils.PreferencesManager

/**
 * Foreground location service.
 *
 * Contract rules this class must never break:
 *  1. Every path through [onStartCommand] reaches [promoteToForeground] first,
 *     because any caller may have used startForegroundService(). Skipping
 *     startForeground() kills the whole app with
 *     ForegroundServiceDidNotStartInTimeException.
 *  2. On Android 14+ a location-type foreground service may only be promoted
 *     while location permission is granted; otherwise startForeground throws
 *     SecurityException. We detect that case and shut down cleanly.
 *  3. Callers (receivers, FCM, workers) may be in the background where
 *     starting a foreground service throws on Android 12+. The companion
 *     helpers swallow those exceptions — a missed wake beats a dead app.
 *
 * Battery model: outside a family live session no wake lock is held. The
 * fused location provider wakes us via callbacks; between fixes the CPU is
 * allowed to sleep. IDLE mode uses a geofence + activity recognition to detect
 * movement instead of tight GPS polling. While someone watches the family map
 * (a live session) the phone samples GPS every few seconds and holds a wake
 * lock bounded by the lease, so every fix is uploaded at once.
 */
class TrackingService : Service() {

    companion object {
        private const val TAG = "TrackingService"

        const val ACTION_START = "za.co.relatives.app.tracking.START"
        const val ACTION_STOP = "za.co.relatives.app.tracking.STOP"
        const val ACTION_MOTION_STARTED = "za.co.relatives.app.tracking.MOTION_STARTED"
        const val ACTION_MOTION_STOPPED = "za.co.relatives.app.tracking.MOTION_STOPPED"
        private const val ACTION_WAKE = "za.co.relatives.app.tracking.WAKE"
        private const val ACTION_FAMILY_WAKE = "za.co.relatives.app.tracking.FAMILY_WAKE"
        private const val ACTION_FAMILY_LIVE = "za.co.relatives.app.tracking.FAMILY_LIVE"
        private const val ACTION_BOUNDARY = "za.co.relatives.app.tracking.BOUNDARY"
        private const val ACTION_DRIVING = "za.co.relatives.app.tracking.DRIVING"
        private const val ACTION_MOTION_PERMISSION = "za.co.relatives.app.tracking.MOTION_PERMISSION"
        const val ACTION_REVIVE = "za.co.relatives.app.tracking.REVIVE"

        private const val CHANNEL_ID = "tracking_channel"
        private const val NOTIFICATION_ID = 9001
        internal const val LIVE_JOIN_NOTIFICATION_ID = 9002
        /** The join prompt is tagged, so the start-up clean-up of old untagged 9002 alerts leaves it alone. */
        internal const val LIVE_JOIN_TAG = "live_join"
        private const val REQUEST_CHANNEL_ID = "relatives_sharing_requests"
        private const val PAUSED_NOTIFICATION_ID = 9004

        private const val GEOFENCE_RADIUS_M = 200f
        private const val GEOFENCE_ID = "idle_geofence"

        private const val WAKE_COOLDOWN_MS = 18_000L
        private const val EXTRA_LIVE_SESSION = "family_live_session"
        private val LIVE_SESSION_ID = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
        /** Rows sent together with a live check-in; more than this and the newest goes alone first. */
        private const val LIVE_BATCH = 30
        /** A live phone with nothing new to send still checks in this often. */
        private const val LIVE_EMPTY_PULSE_MS = 15_000L
        private const val LIVE_BACKLOG_EVERY_MS = 10_000L
        private const val EXTRA_BOUNDARY_LOCATION = "boundary_location"
        private const val EXTRA_ON_FOOT = "on_foot"
        private const val STATE_PREFS = "relatives_tracking_state"
        /** Movement starting inside or this close to a saved zone opens a short GPS window. */
        private const val NEAR_ZONE_M = 300f
        private const val ZONE_PROBE_SPACING_MS = 5 * 60_000L
        private const val COARSE_PROBE_SPACING_MS = 2 * 60_000L
        /** Without a network, routine fixes are queued at most this often. */
        private const val OFFLINE_SPACING_MS = 30_000L
        private const val CHECK_IN_REFUSAL_MS = 24 * 60 * 60_000L
        /** When the "sharing stopped" notice was last shown; kept across restarts to space its sound. */
        private const val KEY_PAUSED_NOTICE_MS = "paused_notice_ms"
        /** True once the current stop has been shown; cleared when sharing runs again. */
        private const val KEY_PAUSED_NOTICE_SHOWN = "paused_notice"
        @Volatile
        private var activeService: TrackingService? = null

        /** True while an instance is alive. Lets callers avoid start churn. */
        @Volatile
        var isRunning = false
            private set

        @Volatile internal var appVisible = false

        /** True while this phone is in a family live session (the upload worker stands aside). */
        @Volatile
        var liveActive = false
            private set

        fun start(context: Context) {
            if (!hasLocationPermission(context) || !canShowTrackingNotification(context)) return
            if (PreferencesManager(context).enableTracking()) safeStart(context, ACTION_START)
        }

        fun requestWakeFix(context: Context) {
            if (wakeCapability(context) != "silent_ready") return
            val service = activeService
            if (isRunning && service != null) {
                service.handler.post {
                    if (activeService === service && isRunning) service.captureWakeFix()
                }
            } else if (appVisible) {
                safeStart(context, ACTION_WAKE)
            }
        }

        internal fun startFamilyWake(context: Context, wake: FamilyWake, highPriorityPush: Boolean = false): Boolean {
            if (PreferencesManager(context).trackingConsent()?.scope != wake.scope) return false
            val service = activeService
            if (isRunning && service != null) {
                return service.handler.post {
                    if (activeService === service && isRunning) service.captureFamilyWake(wake)
                }
            }
            return (appVisible || backgroundStartAllowed(context, highPriorityPush)) &&
                safeStart(context, ACTION_FAMILY_WAKE, wake)
        }

        /**
         * Whether Android lets a push or alarm start the location service while Relatives is not on
         * screen. Android 10+ needs location "Allow all the time"; Android 12+ also needs the start to
         * come from a high-priority push, or battery use set to Unrestricted for Relatives.
         */
        internal fun backgroundStartAllowed(context: Context, highPriorityPush: Boolean): Boolean =
            hasBackgroundLocation(context) &&
                (highPriorityPush || Build.VERSION.SDK_INT < Build.VERSION_CODES.S || ignoresBatteryOptimizations(context))

        fun ignoresBatteryOptimizations(context: Context): Boolean =
            context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true

        /**
         * Join or re-check the family live session. With [sessionId] (from a start push) the phone
         * enters live at once on a short provisional lease that the first upload reply confirms;
         * without it the session is read from session_status.php.
         */
        internal fun joinFamilyLive(context: Context, highPriorityPush: Boolean = false, sessionId: String? = null): Boolean {
            val consent = PreferencesManager(context).trackingConsent() ?: return false
            if (wakeCapability(context) != "silent_ready") return false
            val id = sessionId?.takeIf(LIVE_SESSION_ID::matches)
            val service = activeService
            if (isRunning && service != null && service.started) {
                return service.handler.post {
                    if (service !== activeService) return@post
                    if (id != null) service.liveFromPush(id)
                    else service.serviceScope.launch { refreshServerPolicy(service, consent.sessionCookie) }
                }
            }
            return (appVisible || backgroundStartAllowed(context, highPriorityPush)) &&
                safeStart(context, ACTION_FAMILY_LIVE, liveSessionId = id)
        }

        /** Every successful upload reply reports the family session; the running service acts on it. */
        internal fun onUploadReply(context: Context, cookie: String, reply: LiveReply) {
            if (PreferencesManager(context).sessionToken != cookie) return
            activeService?.let { service ->
                service.handler.post { if (service === activeService) service.applyLiveReply(cookie, reply) }
            }
        }

        fun wakeCapability(context: Context): String = when {
            !isTrackingEnabled(context) || !PreferencesManager(context).trackingPolicy().canCollect -> "paused"
            !hasLocationPermission(context) || !providersEnabled(context) -> "permission"
            !canShowTrackingNotification(context) -> "notifications"
            else -> "silent_ready"
        }

        /**
         * Whether Android lets this phone start sharing while Relatives is closed, and if not the one
         * setting that stops it: off | location_off | notifications | background_location | battery |
         * ready. Sent to the server with the push registration and every push receipt, so the family
         * map names the setting instead of waiting for a phone that cannot answer.
         */
        fun autoStartState(context: Context): String = PhoneRevival.autoStart(
            sharing = isTrackingEnabled(context) && PreferencesManager(context).trackingPolicy().canCollect,
            locationPermission = hasLocationPermission(context),
            locationOn = providersEnabled(context),
            notifications = canShowTrackingNotification(context),
            allTheTime = hasBackgroundLocation(context),
            batteryRuleApplies = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S,
            batteryUnrestricted = ignoresBatteryOptimizations(context),
        )

        /** Everything a push registration says about this phone; a change in it registers again. */
        internal fun registrationState(context: Context): String =
            "${wakeCapability(context)}|${autoStartState(context)}|${BuildConfig.VERSION_NAME}"

        /** device_info of the push registration (api/fcm/register.php): what this app can do and how the phone is set. */
        internal fun deviceInfo(context: Context): JsonObject = JsonObject().apply {
            addProperty("family_live", true)
            // This app acts on a tracking_revive push; an older one would show it as an empty alert.
            addProperty("revive", true)
            addProperty("auto_start", autoStartState(context))
            addProperty("app", BuildConfig.VERSION_NAME)
            addProperty("os", "Android ${Build.VERSION.RELEASE}")
            addProperty("maker", "${Build.MANUFACTURER} ${Build.MODEL}".take(40))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                context.getSystemService(UsageStatsManager::class.java)?.let { usage ->
                    runCatching { addProperty("standby", PhoneRevival.standbyName(usage.appStandbyBucket)) }
                }
            }
        }

        fun providersEnabled(context: Context): Boolean =
            context.getSystemService(LocationManager::class.java)?.let(LocationManagerCompat::isLocationEnabled) == true

        /** Below 20% battery tracking slows down; Battery Saver alone no longer does. */
        fun batterySaver(context: Context): Boolean =
            context.getSystemService(BatteryManager::class.java)
                ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)?.let { it in 0..19 } == true

        internal fun signInRequired(context: Context) {
            val wasSharing = isTrackingEnabled(context)
            val prefs = PreferencesManager(context)
            val sharer = prefs.currentSharer()
            stop(context)
            prefs.clearSession()
            // The same person signing in again on this phone keeps sharing.
            prefs.rememberSharer(sharer)
            NetworkClient.clearCookies()
            // Without this the phone stops sharing in silence and the family only sees it go stale.
            if (wasSharing && !appVisible) postSharingRequest(context, PAUSED_NOTIFICATION_ID,
                context.getString(R.string.tracking_signed_out_title), context.getString(R.string.tracking_signed_out_body), null)
        }

        /** Channel for prompts that need the person to act: heard and shown, unlike the quiet tracking channel. */
        internal fun ensureSharingRequestChannel(context: Context): String {
            val channel = NotificationChannel(
                REQUEST_CHANNEL_ID, context.getString(R.string.channel_sharing_requests_name), NotificationManager.IMPORTANCE_HIGH,
            ).apply { description = context.getString(R.string.channel_sharing_requests_desc) }
            context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
            return REQUEST_CHANNEL_ID
        }

        /**
         * Post a prompt that opens Relatives (the family map when [url] is given). A [silent] prompt is
         * put back in the shade without sound, for a repeat the person has already been alerted to; any
         * other prompt sounds even when it replaces one still showing. Returns whether it was posted.
         */
        internal fun postSharingRequest(
            context: Context, id: Int, title: String, text: String, url: String?, tag: String? = null, silent: Boolean = false,
        ): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) return false
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (url != null) putExtra("action_url", url)
            }
            val open = PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notification = NotificationCompat.Builder(context, ensureSharingRequestChannel(context))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(open)
                .setOnlyAlertOnce(silent)
                .setSilent(silent)
                .setAutoCancel(true)
                // Outlives the server's 5-minute re-invite, so a repeat updates the prompt still showing.
                .apply { if (url != null) setTimeoutAfter(10 * 60_000L) }
                .build()
            return runCatching { NotificationManagerCompat.from(context).notify(tag, id, notification) }.isSuccess
        }

        internal fun accountSharingDisabled(context: Context, cookie: String) {
            val prefs = PreferencesManager(context)
            if (prefs.sessionToken != cookie) return
            prefs.saveTrackingPolicy(cookie, JsonObject().apply { addProperty("location_sharing", false) })
            stop(context)
        }

        internal fun applyServerPolicy(
            context: Context, cookie: String, json: JsonObject, reply: TrackingTransport.Reply? = null,
        ) {
            val prefs = PreferencesManager(context)
            if (prefs.sessionToken != cookie) return
            json.number("server_time_ms")?.let { serverMs ->
                val moved = if (reply != null && reply.receivedAt > 0) TrackingClock.observe(serverMs, reply.sentAt, reply.receivedAt)
                else true.also { TrackingClock.sync(serverMs) }
                if (moved) TrackingClock.save(context)
            }
            val previous = prefs.trackingPolicy()
            if (TrackingPolicy.from(json) != previous) prefs.saveTrackingPolicy(cookie, json)
            val current = prefs.trackingPolicy()
            if (!current.accountAllowsSharing) {
                accountSharingDisabled(context, cookie)
                return
            }
            if (previous != current) {
                FcmRegistrationWorker.enqueue(context)
                activeService?.let { service ->
                    service.handler.post { service.policyChanged(current) }
                }
            }
        }

        internal suspend fun refreshServerPolicy(context: Context, cookie: String) {
            val reply = TrackingTransport(context).policy(cookie) ?: return
            val prefs = PreferencesManager(context)
            if (prefs.sessionToken != cookie) return
            when {
                reply.code == 401 -> signInRequired(context)
                reply.success -> {
                    val data = reply.data ?: return
                    val policy = data.getAsJsonObject("tracking_policy") ?: data
                    applyServerPolicy(context, cookie, policy, reply)
                    if (data.has("live_session")) {
                        val lease = LeaseInfo.from(data.get("live_session")?.takeIf { it.isJsonObject }?.asJsonObject)
                        activeService?.let { service ->
                            service.handler.post {
                                if (service === activeService) service.applyLiveStatus(cookie, reply.sentAt, lease)
                            }
                        }
                    }
                }
            }
        }

        fun onMotionPermissionGranted(context: Context) {
            if (isRunning) safeStart(context, ACTION_MOTION_PERMISSION)
        }

        internal fun ensureTrackingChannel(context: Context): String {
            val channel = NotificationChannel(
                CHANNEL_ID, context.getString(R.string.channel_tracking_name), NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = context.getString(R.string.channel_tracking_desc)
                setShowBadge(false)
                setSound(null, null)
            }
            context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
            return CHANNEL_ID
        }

        /**
         * Revive tracking WITHOUT re-persisting the enabled flag — for the
         * watchdog and FCM keepalive. Unlike [start] (a user action that
         * asserts "on"), a revive must never win a race against the user
         * tapping disable: onStartCommand re-checks the persisted flag and
         * shuts down if the user turned tracking off in the meantime.
         */
        fun revive(context: Context) {
            safeStart(context, ACTION_REVIVE)
        }

        /**
         * The same person signed in again on this phone (the server named them in the push
         * registration): sharing continues under the new sign-in, as it was before the old one ended.
         */
        internal fun resumeAfterSignIn(context: Context) {
            if (!hasLocationPermission(context) || !canShowTrackingNotification(context)) return
            val prefs = PreferencesManager(context)
            if (!prefs.enableTracking()) return
            // The alarm brings sharing back, or says that it stopped, should this start be refused.
            TrackingHeartbeatReceiver.schedule(context, prefs.trackingPolicy().idleSeconds * 1000L)
            if (!isRunning && !safeStart(context, ACTION_START)) showSharingPaused(context)
        }

        /**
         * A tracking_revive push: the server has not heard from this phone for a while, or someone
         * pressed "Test this phone". A running service checks in at once; a stopped one is started
         * again when Android allows it; otherwise the person is told, with sound, what to change.
         * Returns the answer for the receipt: alive | revived | open_required.
         */
        internal fun answerRevive(context: Context, highPriorityPush: Boolean): String {
            // Sharing switched off on this phone is the person's choice: nothing starts, nothing is shown.
            if (!isTrackingEnabled(context)) return PhoneRevival.answer(running = false, started = false, live = false)
            val service = activeService?.takeIf { isRunning && it.started }
            val running = service != null
            // Pushes arrive on their own thread; service state belongs to the main thread.
            service?.handler?.post {
                if (service !== activeService) return@post
                service.holdUploadLock()
                service.updateTrackingNotification()
                service.onCheckInAlarm()
            }
            val started = !running && (appVisible || backgroundStartAllowed(context, highPriorityPush)) &&
                safeStart(context, ACTION_REVIVE)
            if (!running && !started) showSharingPaused(context)
            return PhoneRevival.answer(running, started, live = false)
        }

        /**
         * Stop tracking. Persists the disabled flag first so that even if the
         * service is already stopped, subsequent events respect the disabled flag.
         */
        fun stop(context: Context) {
            disableTracking(context)
            if (activeService == null) {
                // The pending intents can outlive an OS-killed service.
                listOf(1 to ActivityTransitionsReceiver::class.java, 2 to GeofenceReceiver::class.java).forEach { (code, receiver) ->
                    PendingIntent.getBroadcast(context, code, Intent(context, receiver),
                        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_MUTABLE)?.cancel()
                }
            }
            val service = activeService ?: return
            // Never stopService(): if a startForegroundService() call is still waiting for onStartCommand,
            // stopping the service kills the app. A service that is not yet in the foreground has a start
            // on its way, which promotes it, sees that sharing is off and shuts it down.
            service.handler.post { if (activeService === service && service.isForeground) service.doStop() }
        }

        private fun disableTracking(context: Context) {
            val prefs = PreferencesManager(context)
            val previous = prefs.trackingConsent()
            prefs.disableTracking()
            prefs.forgetSharer()
            context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE).edit().clear().apply()
            if (previous != null) TrackingRestartWorker.discard(context, previous.scope)
            TrackingRestartWorker.cancel(context)
            WatchdogAlarmReceiver.cancel(context)
            TrackingHeartbeatReceiver.cancel(context)
            FamilyBoundaryMonitor.removeRegistrations(context)
            FcmRegistrationWorker.enqueue(context)
            WorkManager.getInstance(context).cancelUniqueWork(LocationUploadWorker.WORK_NAME)
        }

        /** [onFoot] comes from activity recognition (walking, running, cycling) and ends a drive. */
        fun motionStarted(context: Context, driving: Boolean = false, onFoot: Boolean = false) {
            safeStart(context, if (driving) ACTION_DRIVING else ACTION_MOTION_STARTED, onFoot = onFoot)
        }

        internal fun boundaryTriggered(context: Context, location: Location?) {
            val service = activeService
            if (isRunning && service != null && service.started) {
                // Receivers run on the main thread, like all service state.
                service.holdUploadLock()
                service.handler.post { if (service === activeService) service.trigger(PendingTrigger(boundary = true), location) }
            } else if (hasBackgroundLocation(context)) {
                safeStart(context, ACTION_BOUNDARY, boundaryLocation = location)
            }
        }

        internal fun boundaryUnavailable() {
            activeService?.let { service -> service.handler.post { service.boundaries.registrationLost() } }
        }

        internal fun idleFenceUnavailable() {
            activeService?.let { service -> service.handler.post { service.geofencePi = null } }
        }

        /**
         * The check-in alarm fired. A running service checks in; otherwise it tries a revive, which
         * Android allows from an alarm only when the app's battery use is unrestricted.
         */
        internal fun checkInAlarm(context: Context): Boolean {
            val service = activeService
            if (isRunning && service != null && service.started) {
                service.holdUploadLock()
                service.handler.post { if (service === activeService) service.onCheckInAlarm() }
                return true
            }
            return hasBackgroundLocation(context) && safeStart(context, ACTION_REVIVE)
        }

        /**
         * Bring a stopped service back from background work (the half-hourly worker). False when it
         * is not running and Android refuses the start, so the caller can tell the person.
         */
        internal fun reviveFromBackground(context: Context): Boolean =
            isRunning || (hasBackgroundLocation(context) && safeStart(context, ACTION_REVIVE))

        /**
         * Shown when Android stopped sharing and would not let it restart by itself. The family cannot
         * see this phone until its person acts, so the notice is heard and shown and names the setting
         * that lets the phone restart by itself. Each stop is shown once and again every six hours while
         * sharing stays stopped; it makes a sound at most once an hour and never between 21:00 and
         * 07:00. The notice is removed when sharing runs again.
         */
        internal fun showSharingPaused(context: Context) {
            if (!isTrackingEnabled(context)) return
            val state = context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val last = state.getLong(KEY_PAUSED_NOTICE_MS, 0L)
            if (!PhoneRevival.noticeDue(state.getBoolean(KEY_PAUSED_NOTICE_SHOWN, false), last, now)) return
            val body = when (autoStartState(context)) {
                "background_location" -> R.string.tracking_paused_background
                "battery" -> R.string.tracking_paused_battery
                "location_off" -> R.string.tracking_paused_location_off
                else -> R.string.tracking_paused_body
            }
            val quiet = PhoneRevival.noticeSilent(last, now, Calendar.getInstance().get(Calendar.HOUR_OF_DAY))
            if (postSharingRequest(context, PAUSED_NOTIFICATION_ID, context.getString(R.string.tracking_paused_title),
                    context.getString(body), null, silent = quiet)
            ) state.edit().putLong(KEY_PAUSED_NOTICE_MS, now).putBoolean(KEY_PAUSED_NOTICE_SHOWN, true).apply()
        }

        fun motionStopped(context: Context) {
            // Only meaningful if the service is already running; never worth
            // spinning up a foreground service just to say "go idle".
            if (isRunning) safeStart(context, ACTION_MOTION_STOPPED)
        }

        /**
         * Start the service, tolerating every framework refusal:
         * ForegroundServiceStartNotAllowedException (Android 12+ background
         * start), IllegalStateException (pre-12 background start) and
         * SecurityException. Tracking resumes the next time an allowed
         * trigger fires (app open, geofence/AR transition, FCM wake).
         */
        private fun safeStart(
            context: Context, action: String, wake: FamilyWake? = null, liveSessionId: String? = null,
            boundaryLocation: Location? = null, onFoot: Boolean = false,
        ): Boolean {
            if (!isTrackingEnabled(context) || !hasLocationPermission(context) ||
                !canShowTrackingNotification(context)
            ) return false
            val intent = Intent(context, TrackingService::class.java).apply { this.action = action }
            if (wake != null) wake.putInto(intent)
            if (liveSessionId != null) intent.putExtra(EXTRA_LIVE_SESSION, liveSessionId)
            if (boundaryLocation != null) intent.putExtra(EXTRA_BOUNDARY_LOCATION, boundaryLocation)
            if (onFoot) intent.putExtra(EXTRA_ON_FOOT, true)
            return try {
                // null: the system refused without throwing, so callers report the phone as needing to be opened.
                context.startForegroundService(intent) != null
            } catch (e: Exception) {
                Log.w(TAG, "Unable to start service for $action", e)
                false
            }
        }

        fun isTrackingEnabled(context: Context): Boolean =
            PreferencesManager(context).trackingConsent() != null

        fun canShowTrackingNotification(context: Context): Boolean {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
            val manager = context.getSystemService(NotificationManager::class.java)
            return manager?.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        fun hasLocationPermission(context: Context): Boolean =
            ContextCompat.checkSelfPermission(
                context, Manifest.permission.ACCESS_FINE_LOCATION,
            ) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(
                    context, Manifest.permission.ACCESS_COARSE_LOCATION,
                ) == PackageManager.PERMISSION_GRANTED

        fun hasPreciseLocation(context: Context): Boolean =
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

        fun hasBackgroundLocation(context: Context): Boolean =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContextCompat.checkSelfPermission(
                    context, Manifest.permission.ACCESS_BACKGROUND_LOCATION,
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }

        /**
         * Whether a broadcast receiver (running with the app in background)
         * should revive the service. If the service is already running its
         * while-in-use location grant stays valid, but a service *started*
         * from the background without ACCESS_BACKGROUND_LOCATION never
         * receives fixes — starting it would burn battery for nothing.
         */
        fun canReviveFromBackground(context: Context): Boolean =
            isRunning || hasBackgroundLocation(context)

    }

    private enum class BatteryBucket { NORMAL, LOW, CRITICAL }
    enum class Mode { IDLE, MOVING }

    private lateinit var fusedClient: FusedLocationProviderClient
    private lateinit var geofencingClient: GeofencingClient
    private lateinit var store: TrackingStore

    /**
     * False on devices without Google Play services (HMS-only Huawei etc.).
     * There every fused/geofence/activity-recognition call fails, so location
     * comes from the plain [LocationManager] instead and motion detection
     * relies solely on the speed/distance fallback in [onLocationReceived].
     */
    private var hasGms = true
    private var platformLocationManager: LocationManager? = null
    private var providersChangedRegistered = false

    private var started = false
    private var sampling = false
    private var requireFirstFix = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var networkRecovery: Job? = null
    private val lease = LiveLease { SystemClock.elapsedRealtime() }
    private var liveLoop: Job? = null
    private var liveStatusCheck: Job? = null
    private var refusedSession: String? = null
    private var joinPromptCleared = false
    private var liveSampleApplied = 0L
    private var lastLiveStatusCheck = Long.MIN_VALUE / 2
    private val liveSignals = Channel<Unit>(Channel.CONFLATED)
    private var liveWakeLock: PowerManager.WakeLock? = null
    private var platformLiveRegistered = false
    private val uploadSignals = Channel<Unit>(Channel.CONFLATED)
    /** A signal the routine consumer has not yet picked up; the upload lock stays while one waits. */
    private var uploadPending = false
    /** Held from a trigger or a queued fix until its upload is done (45 s at most); not while live. */
    private var uploadWakeLock: PowerManager.WakeLock? = null
    /** Jobs started under the upload lock and still running; the consumer releases the lock at zero. */
    private var lockedJobs = 0
    private var pendingTrigger = PendingTrigger.NONE
    private var pendingHint: Location? = null
    private var lastGood: TrackingMotion.GoodFix? = null
    private var lastCheckInNanos = Long.MIN_VALUE
    private var lastQueuedEventId: String? = null
    private var lastInsertJob: Job? = null
    /** Set once a reply shows the server reports family_live, which also means it accepts check-ins. */
    private var serverAcceptsCheckIn = false
    /** Wall time of the server's last "check-in not supported" answer; it stands for a day. */
    private var checkInRefusedAt = 0L
    private var lastZoneProbe = Long.MIN_VALUE / 2
    private var lastCoarseProbe = Long.MIN_VALUE / 2
    /** When the phone last went idle; unknown at start, which counts as a long rest. */
    private var idleSince = Long.MIN_VALUE / 2
    private var lastMotionSensed = Long.MIN_VALUE / 2
    private var lastGoodSaved = Long.MIN_VALUE / 2
    private var firstFixHold: Job? = null
    private var policy = TrackingPolicy()
    private var captureSequence = 0
    private var isForeground = false
    private var initFailed = false
    private var currentMode = Mode.IDLE
    private var lastLocation: Location? = null
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val handler = Handler(android.os.Looper.getMainLooper())
    private val idleTimeout = Runnable { if (started) switchToIdle() }
    private var lastMovementMs = 0L
    private var lastQueuedMs: Long? = null
    private var movementAnchor: Location? = null
    private var lastFixNanos = Long.MIN_VALUE
    private var lastQueuedFixNanos = Long.MIN_VALUE
    private var wakeFix: Job? = null
    private var lastFamilyWakeId: String? = null
    private val boundaries by lazy { FamilyBoundaryMonitor(this) }
    private var driving = false
    private var boundaryUntil = 0L
    private var lastBoundaryProbe = -30_000L
    private var boundaryProbe: Job? = null
    /** The GPS attempt for a pulse that its own rough fix could not confirm. */
    private var precisePulse: Job? = null
    private var lastPrecisePulse = -TrackingMotion.PRECISE_PULSE_RETRY_MS
    private var precisePulseFailed = false
    private var monitoredRegions: Job? = null
    private var lastWakeMs: Long? = null
    private var platformIdleFixes: Job? = null
    private var platformMotionSensor: Sensor? = null
    private var platformMotionArmed = false
    private val platformMotionListener = object : TriggerEventListener() {
        override fun onTrigger(event: TriggerEvent) {
            handler.post {
                platformMotionArmed = false
                if (sampling && isTrackingEnabled(this@TrackingService)) motionSensed(SystemClock.elapsedRealtime())
            }
        }
    }
    private var locationRequestGeneration = 0
    private var firstFixFallback: Runnable? = null
    private var activityTransitionsRegistered = false
    private var lastBatteryBucket: BatteryBucket? = null
    private var batteryReceiverRegistered = false
    private var activityTransitionPi: PendingIntent? = null
    internal var geofencePi: PendingIntent? = null

    // Continuous platform updates while live on phones without Google Play services.
    private val platformLiveListener = object : LocationListener {
        override fun onLocationChanged(location: Location) = onLocationReceived(location)
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
        @Deprecated("Location providers no longer send status callbacks.")
        override fun onStatusChanged(provider: String, status: Int, extras: Bundle?) = Unit
    }

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            result.locations.sortedBy { it.elapsedRealtimeNanos }.forEach(::onLocationReceived)
        }
    }

    private val batteryReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            val newBucket = getBatteryBucket()
            if (newBucket != lastBatteryBucket) {
                Log.d(TAG, "Battery bucket changed from $lastBatteryBucket to $newBucket, re-applying mode.")
                lastBatteryBucket = newBucket
                applyMode(currentMode, force = true)
            }
        }
    }

    // Non-GMS devices have no geofence/AR to re-arm updates, and the plain
    // LocationManager registration silently no-ops when GPS/network are both
    // off. Without this, toggling Location off then on left the user's dot
    // frozen until they reopened the app. Re-apply the mode whenever the
    // provider set changes so updates re-register once a provider returns.
    private val providersChangedReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            FcmRegistrationWorker.enqueue(this@TrackingService)
            if (sampling) applyMode(currentMode, force = true)
            if (sampling && providersEnabled(this@TrackingService)) requestLiveStatus()
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeService = this
        try {
            // Channel first: foreground promotion depends on it.
            ensureTrackingChannel(this)
            hasGms = GmsSupport.available(this)
            if (hasGms) {
                fusedClient = LocationServices.getFusedLocationProviderClient(this)
                geofencingClient = LocationServices.getGeofencingClient(this)
            }
            platformLocationManager = getSystemService(LOCATION_SERVICE) as? LocationManager
            platformMotionSensor = getSystemService(SensorManager::class.java)?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
            store = TrackingStore(this)
            TrackingClock.restore(this)
            lastGood = loadGoodFix()
            loadCheckInSupport()
        } catch (e: Exception) {
            // Play Services / Room can fail on broken devices — shut down
            // cleanly on the next command instead of crashing the app.
            Log.e(TAG, "Service init failed", e)
            initFailed = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val enabled = isTrackingEnabled(this)
        val hasPermission = hasLocationPermission(this)

        // Stop requests arrive via plain startService (companion stop() and
        // the notification action), which carries no foreground obligation —
        // handle them before promotion so a stop on a dead service doesn't
        // flash the tracking notification.
        if (intent?.action == ACTION_STOP) {
            doStop()
            return START_NOT_STICKY
        }

        // Rule 1: promote to foreground before anything else, on every path.
        if (!promoteToForeground(hasPermission)) {
            Log.w(TAG, "Cannot run as foreground service; shutting down.")
            shutdown()
            // Android restarted the service after stopping it but will not let it share from the
            // background: without this the phone goes quiet and nobody is told.
            if (enabled && !appVisible) showSharingPaused(this)
            return START_NOT_STICKY
        }

        if (initFailed) {
            Log.e(TAG, "onCreate init failed; shutting down.")
            shutdown()
            return START_NOT_STICKY
        }

        if (!enabled || !hasPermission || !canShowTrackingNotification(this)) {
            shutdown()
            return START_NOT_STICKY
        }
        isRunning = true
        getSystemService(NotificationManager::class.java)?.cancel(PAUSED_NOTIFICATION_ID)
        getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE).edit().remove(KEY_PAUSED_NOTICE_SHOWN).apply()
        val wake = FamilyWake.from(intent)
        if (intent?.action == ACTION_FAMILY_WAKE && wake != null) {
            captureFamilyWake(wake)
            return if (started) START_STICKY else START_NOT_STICKY
        }
        if (intent?.action == ACTION_WAKE && !started) {
            captureWakeFix()
            return START_NOT_STICKY
        }
        val alreadyStarted = started
        doStart()
        when (intent?.action) {
            ACTION_FAMILY_LIVE -> {
                val sessionId = intent.getStringExtra(EXTRA_LIVE_SESSION)?.takeIf(LIVE_SESSION_ID::matches)
                if (sessionId != null) liveFromPush(sessionId) else if (alreadyStarted) joinFamilyLive(this)
            }
            ACTION_MOTION_STARTED -> {
                if (intent.getBooleanExtra(EXTRA_ON_FOOT, false) && driving) {
                    // Activity recognition says walking, running or cycling: the drive is over.
                    driving = false
                    applyMode(currentMode, force = true)
                }
                trigger(PendingTrigger(movement = true), null)
            }
            ACTION_DRIVING -> trigger(PendingTrigger(driving = true), null)
            ACTION_BOUNDARY -> trigger(PendingTrigger(boundary = true),
                IntentCompat.getParcelableExtra(intent, EXTRA_BOUNDARY_LOCATION, Location::class.java))
            ACTION_MOTION_STOPPED -> {
                if (SystemClock.elapsedRealtime() - lastMovementMs >= TrackingMotion.STILL_DEBOUNCE_MS) {
                    switchToIdle()
                }
            }
            ACTION_WAKE -> captureWakeFix()
            ACTION_MOTION_PERMISSION -> registerActivityTransitions()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        val enabled = isTrackingEnabled(this)

        handler.removeCallbacks(idleTimeout)
        serviceScope.cancel()
        lease.clear()
        liveActive = false
        releaseLiveWakeLock()
        releaseUploadLock()
        stopLocationUpdates()
        unregisterBatteryReceiver()
        unregisterProvidersChangedReceiver()
        unregisterConnectivity()
        if (activeService === this) activeService = null

        // Only remove passive triggers when the user intentionally disabled
        // tracking. If the system killed us, geofence + activity recognition
        // stay registered and will restart the service on the next movement
        // (an allowed background-start exemption on Android 12+).
        if (!enabled) {
            unregisterActivityTransitions()
            removeGeofence()
        } else {
            Log.w(TAG, "Service destroyed but tracking still enabled; keeping AR/geofence registered.")
        }

        started = false
        isForeground = false
        isRunning = false
        super.onDestroy()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (isTrackingEnabled(this)) {
            Log.i(TAG, "Task removed with tracking on; flushing queue and scheduling restart check.")
            LocationUploadWorker.enqueue(this)
        }
        super.onTaskRemoved(rootIntent)
    }

    // ────────────────────────────────────────────────────────────────────
    //  Foreground promotion
    // ────────────────────────────────────────────────────────────────────

    private fun promoteToForeground(hasPermission: Boolean): Boolean {
        if (!hasPermission) return false
        // Android can demote the service on its own (battery set to Restricted); the type then reads 0
        // and startForeground must be called again, or the next start kills the app.
        if (isForeground && (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
                foregroundServiceType != 0)) return true
        return try {
            val notification = buildNotification()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            isForeground = true
            true
        } catch (error: RuntimeException) {
            Log.w(TAG, "Location foreground service was not allowed", error)
            false
        }
    }

    /** The join prompt, tagged since this release, and the untagged one older releases posted. */
    private fun cancelJoinPrompt() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.cancel(LIVE_JOIN_TAG, LIVE_JOIN_NOTIFICATION_ID)
        manager.cancel(LIVE_JOIN_NOTIFICATION_ID)
    }

    /** Stop cleanly without touching the persisted enabled flag. */
    private fun shutdown() {
        started = false
        captureSequence++
        handler.removeCallbacks(idleTimeout)
        wakeFix?.cancel()
        wakeFix = null
        liveLoop?.cancel()
        liveLoop = null
        lease.clear()
        liveActive = false
        releaseLiveWakeLock()
        releaseUploadLock()
        pendingTrigger = PendingTrigger.NONE
        pendingHint = null
        boundaryProbe?.cancel()
        precisePulse?.cancel()
        monitoredRegions?.cancel()
        stopLocationUpdates()
        unregisterBatteryReceiver()
        unregisterProvidersChangedReceiver()
        unregisterConnectivity()
        sampling = false
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
        isForeground = false
        started = false
        stopSelf()
    }

    // ────────────────────────────────────────────────────────────────────
    //  Actions
    // ────────────────────────────────────────────────────────────────────

    private fun doStart() {
        if (started) return
        val prefs = PreferencesManager(this)
        val consent = prefs.trackingConsent() ?: return
        started = true
        policy = prefs.trackingPolicy()
        FcmRegistrationWorker.enqueue(this)
        lastBatteryBucket = getBatteryBucket()
        registerBatteryReceiver()
        registerProvidersChangedReceiver()
        registerConnectivity()
        TrackingRestartWorker.enqueuePeriodic(this)
        WatchdogAlarmReceiver.cancel(this)

        // Start sampling at once from the saved policy; the server's answer can still stop it.
        if (policy.canCollect) beginSampling()
        serviceScope.launch {
            if (connected()) {
                refreshServerPolicy(this@TrackingService, consent.sessionCookie)
            }
            if (!started || prefs.trackingConsent()?.scope != consent.scope) return@launch
            policy = prefs.trackingPolicy()
            if (!policy.canCollect) {
                shutdown()
                return@launch
            }
            beginSampling()
            checkPendingWake(consent)
            boundaries.refresh(consent) { lastLocation }
        }
        monitoredRegions = serviceScope.launch {
            while (isActive && started && prefs.trackingConsent()?.scope == consent.scope) {
                delay(60_000)
                if (sampling && connected()) boundaries.refresh(consent) { lastLocation }
            }
        }
        serviceScope.launch {
            for (signal in uploadSignals) {
                uploadPending = false
                delay(2000)
                if (lease.active) continue
                val activeConsent = prefs.trackingConsent()
                if (activeConsent == null) {
                    releaseUploadLock()
                    continue
                }
                if (!connected()) {
                    // Handed to WorkManager, which runs when a network returns.
                    LocationUploadWorker.enqueue(this@TrackingService)
                    releaseUploadLockIfIdle()
                    continue
                }
                when (LocationUploader.send(this@TrackingService, activeConsent)) {
                    UploadResult.RETRY -> LocationUploadWorker.enqueue(this@TrackingService)
                    // WorkManager holds its own wake lock for rows left over.
                    UploadResult.SENT -> if ((runCatching { store.unsentCount(activeConsent.scope) }.getOrNull() ?: 1) > 0) {
                        LocationUploadWorker.enqueue(this@TrackingService)
                    }
                    else -> Unit
                }
                releaseUploadLockIfIdle()
            }
        }
    }

    /** Sampling, activity recognition, the check-in alarm, and any trigger that arrived first. */
    private fun beginSampling() {
        if (sampling || !started) return
        sampling = true
        requireFirstFix = true
        applyMode(currentMode, force = true)
        registerActivityTransitions()
        TrackingHeartbeatReceiver.schedule(this, policy.idleSeconds * 1000L)
        val pending = pendingTrigger
        val hint = pendingHint
        pendingTrigger = PendingTrigger.NONE
        pendingHint = null
        runTrigger(pending, hint)
    }

    /** A geofence, driving or movement trigger: run now, or merge until sampling begins. */
    private fun trigger(event: PendingTrigger, hint: Location?) {
        holdUploadLock()
        if (sampling) {
            runTrigger(event, hint)
            return
        }
        pendingTrigger = pendingTrigger.merge(event)
        if (hint != null && hint.elapsedRealtimeNanos > (pendingHint?.elapsedRealtimeNanos ?: Long.MIN_VALUE)) pendingHint = hint
    }

    private fun runTrigger(event: PendingTrigger, hint: Location?) {
        val now = SystemClock.elapsedRealtime()
        for (action in event.actions()) when (action) {
            PendingTrigger.Action.BOUNDARY -> captureBoundary(hint)
            PendingTrigger.Action.DRIVING -> movementStarted(now, driving = true)
            PendingTrigger.Action.MOVEMENT -> movementStarted(now, driving = false)
        }
    }

    /** A discrete start of movement (activity event, idle-fence exit, motion sensor without Play services). */
    private fun movementStarted(now: Long, driving: Boolean) {
        val wasIdle = currentMode == Mode.IDLE
        if (driving) recordDriving(now) else recordMovement(now)
        if (wasIdle) {
            holdForFirstFix()
            probeNearZone(now, coarse = false)
        }
    }

    /** Keeps the phone awake (20 s at most) until the first fix after a movement trigger is queued. */
    private fun holdForFirstFix() {
        if (firstFixHold?.isActive == true || lease.active) return
        val until = SystemClock.elapsedRealtime() + 20_000
        firstFixHold = launchLocked {
            while (requireFirstFix && sampling && SystemClock.elapsedRealtime() < until) delay(1000)
        }
    }

    /**
     * The significant-motion sensor fired. It is the movement signal only where activity recognition
     * is missing. Otherwise activity recognition decides whether the phone is moving, and the sensor
     * opens a GPS window near a zone only when the phone is picked up after five minutes or more at rest.
     */
    private fun motionSensed(now: Long) {
        if (!hasGms || !activityTransitionsRegistered) {
            movementStarted(now, driving = false)
            return
        }
        val rested = now - maxOf(idleSince, lastMotionSensed) >= ZONE_PROBE_SPACING_MS
        lastMotionSensed = now
        if (currentMode != Mode.IDLE) return
        if (rested) probeNearZone(now, coarse = false)
        // Re-armed at once so that every movement counts towards the next rest.
        if (sampling && !lease.active) armMotionSensor()
    }

    /**
     * Leaving or arriving near a saved zone: open the 40 s GPS boundary window when the last good
     * position is inside or within 300 m of a zone, so the crossing is seen without waiting for Play services.
     */
    private fun probeNearZone(now: Long, coarse: Boolean) {
        if (!sampling || getBatteryBucket() == BatteryBucket.CRITICAL) return
        if (coarse && now - lastCoarseProbe < COARSE_PROBE_SPACING_MS) return
        if (!coarse && now - lastZoneProbe < ZONE_PROBE_SPACING_MS) return
        val good = usableGood() ?: return
        val at = Location("last_good").apply {
            latitude = good.lat
            longitude = good.lng
            accuracy = good.accuracyM
        }
        if (!boundaries.within(at, NEAR_ZONE_M + good.accuracyM)) return
        if (coarse) lastCoarseProbe = now else lastZoneProbe = now
        captureBoundary(null)
    }

    internal fun holdUploadLock() {
        if (lease.active) return
        val lock = uploadWakeLock ?: getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Relatives:Upload")
            ?.apply { setReferenceCounted(false) }
            ?.also { uploadWakeLock = it }
        lock?.acquire(45_000)
    }

    private fun releaseUploadLock() {
        uploadWakeLock?.takeIf { it.isHeld }?.release()
    }

    /** Released only when no job started under the lock is still running and no signal waits. */
    private fun releaseUploadLockIfIdle() {
        if (lockedJobs <= 0 && !uploadPending) releaseUploadLock()
    }

    private fun signalUpload() {
        uploadPending = true
        uploadSignals.trySend(Unit)
    }

    /**
     * Runs [block] under the upload lock. When it ends, the routine consumer is signalled; it releases
     * the lock once no such job is left and nothing waits to be sent.
     */
    private fun launchLocked(block: suspend CoroutineScope.() -> Unit): Job {
        holdUploadLock()
        lockedJobs++
        return serviceScope.launch {
            try {
                block()
            } finally {
                lockedJobs--
                signalUpload()
            }
        }
    }

    /**
     * The check-in alarm: one bounded balanced fix, uploaded when it is good or disagrees with the last
     * good position; otherwise a position-less check-in. Also housekeeping a sleeping phone may have missed.
     * The receiver has already set the next alarm.
     */
    private fun onCheckInAlarm() {
        val consent = PreferencesManager(this).trackingConsent()
        if (!sampling || consent == null || !canCapture(consent)) {
            // The consumer releases the lock unless other work still needs it.
            signalUpload()
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (boundaryUntil != 0L && now >= boundaryUntil) {
            boundaryUntil = 0
            applyMode(currentMode, force = true)
        }
        if (currentMode == Mode.MOVING && now - lastMovementMs >= idleDelayMs()) switchToIdle()
        serviceScope.launch { boundaries.refresh(consent) { lastLocation } }
        val nowNanos = SystemClock.elapsedRealtimeNanos()
        if (lease.active || !TrackingMotion.intervalGate(lastReportedNanos(), nowNanos, policy.idleSeconds * 1000L)) {
            signalUpload()
            return
        }
        launchLocked {
            val fix = TrackingFix.current(this@TrackingService, highAccuracy = false, timeoutMs = 15_000,
                captureAfterMs = now, allowGps = getBatteryBucket() != BatteryBucket.CRITICAL)
            if (fix != null && canCapture(consent)) onLocationReceived(fix)
            else if (canCapture(consent) && !sendCheckIn(consent)) Log.d(TAG, "Check-in without a position was not recorded")
        }
    }

    private fun lastReportedNanos(): Long = maxOf(lastQueuedFixNanos, lastCheckInNanos)

    /** Position-less check-in, one retry; false when the server cannot record it. */
    private suspend fun sendCheckIn(consent: PreferencesManager.TrackingConsent): Boolean {
        if (!serverAcceptsCheckIn || !connected()) return false
        for (timeout in longArrayOf(8, 15)) {
            when (LocationUploader.checkIn(this, consent, timeout)) {
                CheckInResult.DONE -> {
                    lastCheckInNanos = SystemClock.elapsedRealtimeNanos()
                    lastQueuedMs = SystemClock.elapsedRealtime()
                    return true
                }
                CheckInResult.UNSUPPORTED -> {
                    checkInRefused()
                    return false
                }
                CheckInResult.NOT_OWNER, CheckInResult.BLOCKED -> return false
                CheckInResult.FAILED -> if (!connected()) return false
            }
        }
        return false
    }

    /** Whether the server takes position-less check-ins, kept per sign-in across restarts. */
    private fun loadCheckInSupport() {
        val state = getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
        val scope = PreferencesManager(this).trackingConsent()?.scope
        if (scope == null || state.getString("checkin_scope", null) != scope) return
        serverAcceptsCheckIn = state.getBoolean("checkin", false)
        checkInRefusedAt = state.getLong("checkin_refused_at", 0L)
    }

    private fun checkInAccepted() {
        if (serverAcceptsCheckIn) return
        // A server that refused check-ins is not asked again for a day, even if it reports family_live.
        if (checkInRefusedAt != 0L && abs(System.currentTimeMillis() - checkInRefusedAt) < CHECK_IN_REFUSAL_MS) return
        val scope = PreferencesManager(this).trackingConsent()?.scope ?: return
        serverAcceptsCheckIn = true
        checkInRefusedAt = 0L
        getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE).edit()
            .putString("checkin_scope", scope).putBoolean("checkin", true).remove("checkin_refused_at").apply()
    }

    private fun checkInRefused() {
        serverAcceptsCheckIn = false
        checkInRefusedAt = System.currentTimeMillis()
        val scope = PreferencesManager(this).trackingConsent()?.scope ?: return
        getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE).edit()
            .putString("checkin_scope", scope).putBoolean("checkin", false)
            .putLong("checkin_refused_at", checkInRefusedAt).apply()
    }

    private fun goodAccuracyM(): Float = minOf(60, policy.targetAccuracyM).toFloat()

    /**
     * The last good position, when it can still speak for this phone: precise location is allowed and
     * it is no older than two idle intervals.
     */
    private fun usableGood(): TrackingMotion.GoodFix? = lastGood?.takeIf {
        hasPreciseLocation(this) && abs(TrackingClock.now() - it.capturedAtMs) <= 2 * policy.idleSeconds * 1000L
    }

    /** Keeps [location] as the last good position when it is accurate enough and newer. */
    private fun noteGood(location: Location, scope: String) {
        if (!location.hasAccuracy() || location.accuracy > goodAccuracyM()) return
        val previous = lastGood?.capturedAtMs
        // A saved time ahead of the clock (taken before the clock was synced) does not block newer fixes.
        if (previous != null && previous <= TrackingClock.now() && TrackingClock.capture(location) <= previous) return
        rememberGood(location, scope)
    }

    private fun rememberGood(location: Location, scope: String) {
        val good = TrackingMotion.GoodFix(location.latitude, location.longitude, location.accuracy, TrackingClock.capture(location))
        lastGood = good
        // Saved for restarts at most once a minute; live and driving phones produce one every few seconds.
        val now = SystemClock.elapsedRealtime()
        if (now - lastGoodSaved < 60_000) return
        lastGoodSaved = now
        getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE).edit()
            .putString("good_scope", scope)
            .putLong("good_lat", java.lang.Double.doubleToRawLongBits(good.lat))
            .putLong("good_lng", java.lang.Double.doubleToRawLongBits(good.lng))
            .putFloat("good_accuracy", good.accuracyM)
            .putLong("good_at", good.capturedAtMs)
            .apply()
    }

    private fun loadGoodFix(): TrackingMotion.GoodFix? {
        val state = getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE)
        val scope = PreferencesManager(this).trackingConsent()?.scope ?: return null
        if (state.getString("good_scope", null) != scope || !state.contains("good_lat")) return null
        return TrackingMotion.GoodFix(
            java.lang.Double.longBitsToDouble(state.getLong("good_lat", 0L)),
            java.lang.Double.longBitsToDouble(state.getLong("good_lng", 0L)),
            state.getFloat("good_accuracy", 0f),
            state.getLong("good_at", 0L),
        )
    }

    private fun policyChanged(current: TrackingPolicy) {
        policy = current
        if (!current.canCollect && started) {
            PreferencesManager(this).trackingConsent()?.let { TrackingRestartWorker.discard(this, it.scope) }
            unregisterActivityTransitions()
            removeGeofence()
            boundaries.invalidate()
            shutdown()
        } else if (sampling) {
            applyMode(currentMode, force = true)
        }
    }

    private fun liveConsent(cookie: String? = null): PreferencesManager.TrackingConsent? {
        val consent = PreferencesManager(this).trackingConsent() ?: return null
        if (cookie != null && consent.sessionCookie != cookie) return null
        return consent.takeIf { started && canCapture(it) }
    }

    private fun liveFromPush(sessionId: String) {
        if (liveConsent() == null) return
        actOnLive(lease.fromPush(sessionId))
    }

    private fun applyLiveReply(cookie: String, reply: LiveReply) {
        if (reply.hasFamilyKey) checkInAccepted()
        if (liveConsent(cookie) == null) return
        actOnLive(lease.fromReply(reply))
    }

    private fun applyLiveStatus(cookie: String, sentAt: Long, info: LeaseInfo?) {
        if (liveConsent(cookie) == null) return
        actOnLive(lease.fromStatus(sentAt, info))
    }

    private fun actOnLive(decision: LiveLease.Decision) {
        when (decision) {
            LiveLease.Decision.JOIN, LiveLease.Decision.SWITCH -> enterLive()
            LiveLease.Decision.RENEW -> {
                holdLiveWakeLock()
                if (sampling && lease.sampleMs != liveSampleApplied) applyMode(currentMode, force = true)
            }
            LiveLease.Decision.REFUSED -> {
                holdLiveWakeLock()
                if (sampling && lease.sampleMs != liveSampleApplied) applyMode(currentMode, force = true)
                // The server bound this installation to another sign-in; register the push token again
                // once so the next invitation rebinds it to the current one.
                val id = lease.id
                if (id != null && refusedSession != id) {
                    refusedSession = id
                    PreferencesManager(this).forgetPushRegistration()
                    FcmRegistrationWorker.enqueue(this)
                }
            }
            LiveLease.Decision.END -> leaveLive()
            LiveLease.Decision.CHECK_STATUS -> requestLiveStatus(rateLimited = true)
            LiveLease.Decision.NONE -> Unit
        }
    }

    /** Read session_status.php once; its answer joins, renews or ends the session. */
    private fun requestLiveStatus(rateLimited: Boolean = false) {
        if (liveStatusCheck?.isActive == true || !connected()) return
        val now = SystemClock.elapsedRealtime()
        if (rateLimited && now - lastLiveStatusCheck < 30_000) return
        lastLiveStatusCheck = now
        val consent = liveConsent() ?: return
        liveStatusCheck = serviceScope.launch { refreshServerPolicy(this@TrackingService, consent.sessionCookie) }
    }

    private fun enterLive() {
        if (!started || !lease.active) return
        liveActive = true
        joinPromptCleared = false
        holdLiveWakeLock()
        // The live lock covers uploads from here on.
        releaseUploadLock()
        cancelJoinPrompt()
        updateTrackingNotification()
        if (sampling) {
            requireFirstFix = true
            applyMode(currentMode, force = true)
        }
        if (liveLoop?.isActive != true) liveLoop = serviceScope.launch { runLiveLoop() }
        liveSignals.trySend(Unit)
    }

    /** The one way out of live: session ended, gave up, capture no longer allowed. */
    private fun leaveLive() {
        val wasLive = lease.active || liveLoop != null
        lease.clear()
        liveActive = false
        val loop = liveLoop
        liveLoop = null
        loop?.cancel()
        // Jobs started while live ran under the live lock; they keep the phone awake until they finish.
        if (lockedJobs > 0) holdUploadLock()
        releaseLiveWakeLock()
        if (!wasLive) return
        updateTrackingNotification()
        if (sampling) applyMode(currentMode, force = true)
        signalUpload()
    }

    /**
     * While live: send each new fix at once with the check-in (newest first when a backlog exists),
     * check in at least every 15 s, retry after 1, 2, 4 and 8 s, and give up only after the lease
     * plus two minutes without any successful server answer. The live wake lock keeps these timers running.
     */
    private suspend fun CoroutineScope.runLiveLoop() {
        val prefs = PreferencesManager(this@TrackingService)
        var failures = 0
        var lastAccepted = Long.MIN_VALUE / 2
        var lastBacklog = Long.MIN_VALUE / 2
        while (isActive) {
            val now = SystemClock.elapsedRealtime()
            val id = lease.id ?: return
            if (lease.givenUp(now)) {
                leaveLive()
                return
            }
            val consent = prefs.trackingConsent()
            if (consent == null || !canCapture(consent)) {
                leaveLive()
                return
            }
            var backoffMs = 0L
            try {
                if (connected()) {
                    val unsent = store.unsentCount(consent.scope)
                    if (unsent > 0 || now - lastAccepted >= LIVE_EMPTY_PULSE_MS) {
                        val mode = if (unsent <= LIVE_BATCH) UploadMode.All(LIVE_BATCH) else UploadMode.Newest
                        val outcome = LocationUploader.upload(this@TrackingService, consent, mode, id, timeoutSeconds = 12)
                        if (outcome.live != null) {
                            failures = 0
                            lastAccepted = SystemClock.elapsedRealtime()
                            if (!joinPromptCleared) {
                                // The server confirmed this phone: any "open to join" prompt is stale.
                                cancelJoinPrompt()
                                joinPromptCleared = true
                            }
                            val current = lease.id
                            if (unsent > LIVE_BATCH && current != null && lastAccepted - lastBacklog >= LIVE_BACKLOG_EVERY_MS) {
                                lastBacklog = lastAccepted
                                LocationUploader.upload(this@TrackingService, consent, UploadMode.All(LIVE_BATCH), current, timeoutSeconds = 15)
                            }
                        } else if (outcome.result != UploadResult.BLOCKED) {
                            backoffMs = 1_000L shl failures.coerceAtMost(3)
                            failures++
                        }
                    }
                }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Log.w(TAG, "Live upload pass failed", error)
                backoffMs = 1_000L shl failures.coerceAtMost(3)
                failures++
            }
            // After a failure wait out the back-off even if new fixes arrive; otherwise wake on a new fix.
            if (backoffMs > 0) delay(backoffMs) else withTimeoutOrNull(5_000) { liveSignals.receive() }
        }
    }

    /** Held while live, bounded by the give-up deadline, re-armed on every renewal. */
    private fun holdLiveWakeLock() {
        if (!lease.active) return
        val timeout = (lease.giveUpAt - SystemClock.elapsedRealtime() + 30_000).coerceIn(5_000, 10 * 60_000)
        val lock = liveWakeLock ?: getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Relatives:FamilyLive")
            ?.apply { setReferenceCounted(false) }
            ?.also { liveWakeLock = it }
        lock?.acquire(timeout)
    }

    private fun releaseLiveWakeLock() {
        liveWakeLock?.takeIf { it.isHeld }?.release()
    }

    private fun connected(): Boolean {
        val network = getSystemService(ConnectivityManager::class.java) ?: return false
        val capabilities = network.getNetworkCapabilities(network.activeNetwork) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerConnectivity() {
        val manager = getSystemService(ConnectivityManager::class.java) ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.post {
                    if (!sampling || networkRecovery?.isActive == true) return@post
                    val consent = PreferencesManager(this@TrackingService).trackingConsent() ?: return@post
                    networkRecovery = serviceScope.launch {
                        refreshServerPolicy(this@TrackingService, consent.sessionCookie)
                        if (!started || !PreferencesManager(this@TrackingService).trackingPolicy().canCollect) return@launch
                        checkPendingWake(consent)
                        val last = lastLocation
                        if (last == null || TrackingFix.ageMs(last) > intervalFor(currentMode)) {
                            requireFirstFix = true
                            applyMode(currentMode, force = true)
                        } else {
                            signalUpload()
                        }
                        LocationUploadWorker.enqueue(this@TrackingService)
                    }
                }
            }
        }
        runCatching { manager.registerDefaultNetworkCallback(callback) }.onSuccess { networkCallback = callback }
    }

    private fun unregisterConnectivity() {
        networkCallback?.let { callback ->
            runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(callback) }
        }
        networkCallback = null
    }

    private fun doStop() {
        disableTracking(this)
        shutdown()
    }

    private suspend fun checkPendingWake(consent: PreferencesManager.TrackingConsent) {
        if (!canCapture(consent) || !connected()) return
        val reply = TrackingTransport(this).pendingWake(consent.sessionCookie, PreferencesManager(this).deviceUuid)
        if (reply?.success == true && canCapture(consent)) FamilyWake.pending(this, consent, reply.data)
    }

    private fun recordDriving(now: Long) {
        val newTrip = !driving
        driving = true
        if (newTrip && currentMode == Mode.MOVING) applyMode(Mode.MOVING, force = true)
        recordMovement(now)
    }

    private fun recordMovement(now: Long) {
        lastMovementMs = now
        if (currentMode != Mode.MOVING) requireFirstFix = true
        applyMode(Mode.MOVING)
        handler.removeCallbacks(idleTimeout)
        handler.postDelayed(idleTimeout, idleDelayMs())
    }

    private fun idleDelayMs(): Long = maxOf(TrackingMotion.IDLE_AFTER_MS, 2 * intervalFor(Mode.MOVING))

    private fun switchToIdle() {
        handler.removeCallbacks(idleTimeout)
        driving = false
        applyMode(Mode.IDLE)
    }

    private fun captureBoundary(hint: Location?) {
        val consent = PreferencesManager(this).trackingConsent() ?: return
        if (!canCapture(consent)) return
        val now = SystemClock.elapsedRealtime()
        val wasActive = now < boundaryUntil
        boundaryUntil = now + 40_000
        if (!sampling || now - lastBoundaryProbe < 25_000 || boundaryProbe?.isActive == true) return
        lastBoundaryProbe = now
        if (hint != null && TrackingFix.isFresh(hint) && TrackingFix.ageMs(hint) < 10_000 &&
            hint.hasAccuracy() && hint.accuracy <= preciseTarget()) {
            enqueue(hint, now, urgent = true)
        }
        if (!wasActive) applyMode(currentMode, force = true)
        boundaryProbe = launchLocked {
            val fix = captureFreshFix(now, now + 20_000)
            if (fix != null && canCapture(consent)) enqueue(fix, SystemClock.elapsedRealtime(), urgent = true)
        }
    }

    private fun captureWakeFix() {
        if (wakeFix?.isActive == true) return
        val now = SystemClock.elapsedRealtime()
        if (lastWakeMs?.let { now - it < WAKE_COOLDOWN_MS } == true) return
        lastWakeMs = now
        val consent = PreferencesManager(this).trackingConsent() ?: return
        val sequence = ++captureSequence
        wakeFix = serviceScope.launch {
            try {
                if (connected()) refreshServerPolicy(this@TrackingService, consent.sessionCookie)
                if (!canCapture(consent)) return@launch
                val fix = captureFreshFix(now, now + 25_000)
                if (fix != null && canCapture(consent)) {
                    persistWakeFix(fix, consent, recordedMs = TrackingClock.capture(fix))
                }
            } finally {
                restoreSamplingAfterWake(sequence)
            }
        }
    }

    private fun captureFamilyWake(wake: FamilyWake) {
        val prefs = PreferencesManager(this)
        val consent = prefs.trackingConsent()?.takeIf { it.scope == wake.scope }
        if (consent == null || lastFamilyWakeId == wake.id) {
            if (!started && wakeFix?.isActive != true) shutdown()
            return
        }
        lastFamilyWakeId = wake.id
        val sequence = ++captureSequence
        wakeFix?.cancel()
        lastWakeMs = SystemClock.elapsedRealtime()
        wakeFix = serviceScope.launch {
            try {
                if (!canCapture(consent)) {
                    val capability = wakeCapability(this@TrackingService)
                    FamilyWake.acknowledge(this@TrackingService, consent.sessionCookie, wake.id,
                        if (capability == "silent_ready") "paused" else capability)
                    return@launch
                }
                var acknowledgement = FamilyWake.acknowledge(this@TrackingService, consent.sessionCookie, wake.id, "received")
                if ((acknowledgement == null || acknowledgement.code >= 500) && canCapture(consent)) {
                    delay(500)
                    acknowledgement = FamilyWake.acknowledge(this@TrackingService, consent.sessionCookie, wake.id, "received")
                }
                val data = acknowledgement?.data
                if (data == null) {
                    if (acknowledgement == null || acknowledgement.code >= 500) lastFamilyWakeId = null
                    return@launch
                }
                if (data.flag("acquire") != true || !canCapture(consent)) return@launch
                val remaining = data.number("remaining_ms") ?: return@launch
                val serverNow = data.number("server_time_ms") ?: (wake.expiresAtMs - remaining)
                val issued = data.number("issued_at_ms") ?: return@launch
                val receivedElapsed = SystemClock.elapsedRealtime()
                TrackingClock.sync(serverNow, receivedElapsed)
                val deadline = FamilyWake.deadline(remaining)
                val issueElapsed = receivedElapsed - (serverNow - issued).coerceIn(0, 60_000)
                val ready = lastLocation?.takeIf { TrackingFix.captureElapsedMs(it) >= issueElapsed &&
                    TrackingFix.isFresh(it) && it.hasAccuracy() && it.accuracy <= preciseTarget() }
                val fix = ready ?: captureFreshFix(issueElapsed, minOf(deadline, receivedElapsed + 25_000))
                if (fix == null || !canCapture(consent)) {
                    FamilyWake.acknowledge(this@TrackingService, consent.sessionCookie, wake.id, if (fix == null) "no_fix" else "paused")
                    return@launch
                }
                val captureMs = serverNow + TrackingFix.captureElapsedMs(fix) - receivedElapsed
                val timeLeft = deadline - SystemClock.elapsedRealtime()
                if (timeLeft > 0) {
                    withTimeoutOrNull(timeLeft) {
                        persistWakeFix(fix, consent, captureMs, wake.id, serverNow + (deadline - receivedElapsed))
                    }
                }
            } finally {
                restoreSamplingAfterWake(sequence)
            }
        }
    }

    private fun canCapture(consent: PreferencesManager.TrackingConsent): Boolean {
        val prefs = PreferencesManager(this)
        return prefs.trackingConsent()?.scope == consent.scope && prefs.trackingPolicy().canCollect &&
            hasLocationPermission(this) && canShowTrackingNotification(this) && providersEnabled(this)
    }

    private suspend fun captureFreshFix(since: Long, deadline: Long): Location? {
        val remaining = deadline - SystemClock.elapsedRealtime()
        if (remaining <= 0) return null
        val authorizeGps = getBatteryBucket() != BatteryBucket.CRITICAL && hasPreciseLocation(this)
        val precise = if (authorizeGps) TrackingFix.current(
            this, highAccuracy = true, timeoutMs = (remaining * 3 / 4).coerceAtLeast(1),
            captureAfterMs = since, targetAccuracyM = preciseTarget(),
        ) else null
        if (precise?.let { it.hasAccuracy() && it.accuracy <= preciseTarget() } == true) return precise
        val timeLeft = deadline - SystemClock.elapsedRealtime()
        if (timeLeft <= 0) return precise
        val balanced = TrackingFix.current(
            this, highAccuracy = false, timeoutMs = timeLeft, captureAfterMs = since, allowGps = authorizeGps,
        )
        return listOfNotNull(precise, balanced).minByOrNull { if (it.hasAccuracy()) it.accuracy else Float.MAX_VALUE }
    }

    private fun preciseTarget(): Float = minOf(40, policy.targetAccuracyM).toFloat()

    private suspend fun persistWakeFix(
        fix: Location, consent: PreferencesManager.TrackingConsent, recordedMs: Long,
        wakeId: String? = null, expiresMs: Long? = null,
    ) {
        val entity = TrackingFix.asQueueEntry(fix, currentMode == Mode.MOVING, getBatteryLevel()).copy(
            timestamp = recordedMs, priority = 1, wakeRequestId = wakeId, wakeDeadlineMs = expiresMs,
        )
        if (store.enqueueLocation(entity, consent.scope)) {
            noteGood(fix, consent.scope)
            LocationUploadWorker.enqueue(this, 10)
            val result = LocationUploader.send(this, consent, entity.clientEventId)
            Log.d(TAG, "Refresh upload result=$result")
        }
    }

    private fun restoreSamplingAfterWake(sequence: Int) {
        if (sequence != captureSequence) return
        wakeFix = null
        if (sampling) applyMode(currentMode, force = true)
        else if (!started) shutdown()
    }

    // ────────────────────────────────────────────────────────────────────
    //  Motion triggers (activity recognition + geofence)
    // ────────────────────────────────────────────────────────────────────

    @SuppressLint("MissingPermission")
    private fun registerActivityTransitions() {
        if (activityTransitionPi != null) return
        if (!hasGms) {
            Log.i(TAG, "No Play services; skipping activity recognition (interval fallback active).")
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACTIVITY_RECOGNITION)
            != PackageManager.PERMISSION_GRANTED && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        ) {
            Log.w(TAG, "ACTIVITY_RECOGNITION not granted; relying on geofence + location fallback.")
            return
        }
        val activities = listOf(
            DetectedActivity.IN_VEHICLE,
            DetectedActivity.ON_BICYCLE,
            DetectedActivity.ON_FOOT,
            DetectedActivity.RUNNING,
            DetectedActivity.STILL,
            DetectedActivity.WALKING,
        )
        val transitions = activities.map { activity ->
            ActivityTransition.Builder()
                .setActivityType(activity)
                .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_ENTER)
                .build()
        }
        val request = ActivityTransitionRequest(transitions)
        val intent = Intent(this, ActivityTransitionsReceiver::class.java)
        activityTransitionPi = PendingIntent.getBroadcast(
            this, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        ActivityRecognition.getClient(this).requestActivityTransitionUpdates(request, activityTransitionPi!!)
            .addOnSuccessListener {
                if (started && currentMode == Mode.IDLE) {
                    activityTransitionsRegistered = true
                    applyMode(Mode.IDLE, force = true)
                } else if (started) {
                    activityTransitionsRegistered = true
                }
            }
            .addOnFailureListener { e ->
                activityTransitionPi = null
                Log.w(TAG, "Failed to register activity transitions", e)
            }
    }

    private fun unregisterActivityTransitions() {
        if (!hasGms) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED
        ) {
            activityTransitionPi?.cancel()
            activityTransitionPi = null
            return
        }
        // After a process restart the field is null but the OLD registration
        // is still live in Play services. Rebuild the identical PendingIntent
        // (same request code + intent + flags → equal PI) so disabling
        // tracking actually removes it instead of leaking it forever.
        val pi = activityTransitionPi ?: PendingIntent.getBroadcast(
            this, 1, Intent(this, ActivityTransitionsReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        try {
            ActivityRecognition.getClient(this).removeActivityTransitionUpdates(pi)
                .addOnFailureListener { e -> Log.e(TAG, "Failed to unregister activity transitions", e) }
        } catch (error: SecurityException) {
            Log.w(TAG, "Activity recognition permission was revoked", error)
        } finally {
            pi.cancel()
            activityTransitionPi = null
        }
    }

    @SuppressLint("MissingPermission")
    private fun addIdleGeofence(location: Location) {
        if (!hasGms || geofencePi != null || !hasBackgroundLocation(this) ||
            !location.hasAccuracy() || location.accuracy > 100f ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val geofence = Geofence.Builder()
            .setRequestId(GEOFENCE_ID)
            .setCircularRegion(location.latitude, location.longitude, GEOFENCE_RADIUS_M)
            .setExpirationDuration(Geofence.NEVER_EXPIRE)
            .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
            .build()
        val request = GeofencingRequest.Builder()
            .setInitialTrigger(0)
            .addGeofence(geofence)
            .build()
        val intent = Intent(this, GeofenceReceiver::class.java)
        geofencePi = PendingIntent.getBroadcast(
            this, 2, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        try {
            geofencingClient.addGeofences(request, geofencePi!!)
                .addOnFailureListener { e ->
                    Log.w(TAG, "Failed to add idle geofence", e)
                    // Interval updates remain the fallback; the next idle fix adds it again.
                    geofencePi = null
                }
        } catch (e: SecurityException) {
            Log.e(TAG, "Geofence add rejected: permission missing", e)
        }
    }

    private fun removeGeofence() {
        if (!hasGms) return
        // Rebuild the PendingIntent when the field is null (process restart)
        // so the previous incarnation's geofence is actually cleared rather
        // than left registered in Play services indefinitely.
        val pi = geofencePi ?: PendingIntent.getBroadcast(
            this, 2, Intent(this, GeofenceReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        try {
            geofencingClient.removeGeofences(pi)
                .addOnFailureListener { e -> Log.e(TAG, "Failed to remove geofence", e) }
        } catch (e: Exception) {
            Log.e(TAG, "Error removing geofence", e)
        }
        geofencePi = null
    }

    // ────────────────────────────────────────────────────────────────────
    //  Location modes
    // ────────────────────────────────────────────────────────────────────

    @SuppressLint("MissingPermission")
    private fun applyMode(mode: Mode, force: Boolean = false) {
        if (!sampling || (currentMode == mode && !force)) return
        val modeChanged = currentMode != mode
        if (lease.active) liveSampleApplied = lease.sampleMs
        if (modeChanged) Log.d(TAG, "Mode=$mode interval_ms=${intervalFor(mode)}")
        if (modeChanged && mode == Mode.IDLE) idleSince = SystemClock.elapsedRealtime()
        currentMode = mode
        stopLocationUpdates()
        // The phone's own motion sensor notices a still phone being picked up within seconds.
        if (mode == Mode.IDLE && !lease.active) armMotionSensor()
        val generation = locationRequestGeneration

        try {
            if (hasGms && ::fusedClient.isInitialized) {
                fusedClient.requestLocationUpdates(buildLocationRequest(mode), locationCallback, mainLooper)
                    .addOnFailureListener { error ->
                        if (sampling && generation == locationRequestGeneration) {
                            Log.w(TAG, "Fused location unavailable; using platform location", error)
                            stopLocationUpdates()
                            requestPlatformLocationUpdates(mode)
                        }
                    }
                // While live the platform fallback registers continuous updates, not one-shot requests.
                if (requireFirstFix) {
                    firstFixFallback = Runnable {
                        if (sampling && requireFirstFix && generation == locationRequestGeneration) {
                            Log.d(TAG, "Fused provider gave no initial fix; trying platform location")
                            stopLocationUpdates()
                            requestPlatformLocationUpdates(mode)
                        }
                    }.also { handler.postDelayed(it, 12_000) }
                }
            } else {
                requestPlatformLocationUpdates(mode)
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "Location permission missing", e)
            shutdown()
            return
        }

        if (mode == Mode.IDLE) lastLocation?.takeIf(TrackingFix::isFresh)?.let(::addIdleGeofence)
        if (modeChanged && mode == Mode.MOVING) removeGeofence()
    }

    @SuppressLint("MissingPermission")
    private fun requestPlatformLocationUpdates(mode: Mode) {
        val manager = platformLocationManager ?: return
        val network = manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        val gps = manager.isProviderEnabled(LocationManager.GPS_PROVIDER)
        if (lease.active) {
            // Continuous updates at the live interval from one provider, so precise and coarse fixes do not alternate.
            val provider = when {
                gps && hasPreciseLocation(this) && (shouldSamplePrecisely() || !network) -> LocationManager.GPS_PROVIDER
                network -> LocationManager.NETWORK_PROVIDER
                else -> return
            }
            try {
                manager.requestLocationUpdates(provider, intervalFor(mode), 0f, platformLiveListener, mainLooper)
                platformLiveRegistered = true
            } catch (e: SecurityException) {
                Log.w(TAG, "Location permission missing", e)
                shutdown()
            }
            return
        }
        if (mode == Mode.IDLE) armMotionSensor()
        if (!network && !gps) return

        // A bounded request avoids keeping GPS running between samples on a GPS-only phone.
        val interval = intervalFor(mode)
        platformIdleFixes = serviceScope.launch {
            while (isActive && sampling && isTrackingEnabled(this@TrackingService)) {
                val startedAt = SystemClock.elapsedRealtime()
                val balanced = TrackingFix.current(
                    this@TrackingService, highAccuracy = false, platformOnly = true, timeoutMs = 10_000,
                    allowGps = getBatteryBucket() == BatteryBucket.NORMAL || !network,
                )
                val useGps = gps && network && shouldSamplePrecisely() &&
                    (balanced == null || !balanced.hasAccuracy() || balanced.accuracy > preciseTarget())
                val precise = if (useGps) TrackingFix.current(
                    this@TrackingService, highAccuracy = true, platformOnly = true, timeoutMs = 8_000,
                ) else null
                (precise ?: balanced)?.let(::onLocationReceived)
                delay(maxOf(1000, interval - (SystemClock.elapsedRealtime() - startedAt)))
            }
        }
    }

    private fun armMotionSensor() {
        if (platformMotionArmed) return
        platformMotionSensor?.let { sensor ->
            platformMotionArmed = runCatching {
                getSystemService(SensorManager::class.java)?.requestTriggerSensor(platformMotionListener, sensor) == true
            }.getOrDefault(false)
        }
    }

    private fun intervalFor(mode: Mode): Long {
        val battery = getBatteryBucket()
        if (lease.active) return if (battery == BatteryBucket.CRITICAL) 30_000 else lease.sampleMs
        if (battery != BatteryBucket.CRITICAL) {
            if (SystemClock.elapsedRealtime() < boundaryUntil) return 4_000
            if (mode == Mode.MOVING && driving && policy.drivingAccuracy) {
                return policy.drivingIntervalMs(battery == BatteryBucket.LOW)
            }
        }
        return policy.intervalMs(
            moving = mode == Mode.MOVING,
            // A still phone starting to move is noticed by activity recognition or, where that is missing, the motion sensor.
            motionAvailable = activityTransitionsRegistered || platformMotionArmed,
            lowPower = battery == BatteryBucket.LOW,
            critical = battery == BatteryBucket.CRITICAL,
        )
    }

    private fun buildLocationRequest(mode: Mode): LocationRequest {
        val interval = intervalFor(mode)
        val live = lease.active
        val priority = when {
            live -> if (shouldSamplePrecisely()) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY
            shouldSamplePrecisely() -> Priority.PRIORITY_HIGH_ACCURACY
            getBatteryBucket() == BatteryBucket.CRITICAL -> Priority.PRIORITY_LOW_POWER
            // A check-in must be a usable position: low-power fixes are often too coarse to count.
            mode == Mode.IDLE -> Priority.PRIORITY_BALANCED_POWER_ACCURACY
            getBatteryBucket() == BatteryBucket.LOW -> Priority.PRIORITY_LOW_POWER
            else -> Priority.PRIORITY_BALANCED_POWER_ACCURACY
        }

        return LocationRequest.Builder(priority, interval)
            .setMinUpdateIntervalMillis(interval)
            .setMaxUpdateAgeMillis(if (requireFirstFix) 5_000L else 0)
            .setMaxUpdateDelayMillis(interval)
            .setWaitForAccurateLocation(priority == Priority.PRIORITY_HIGH_ACCURACY && !live)
            .build()
    }

    // Someone is looking at the map while the phone is live, so it uses GPS whatever the battery level:
    // a nearly empty battery only slows the live fixes to one every 30 seconds.
    private fun shouldSamplePrecisely(): Boolean = hasPreciseLocation(this) &&
        (lease.active ||
            getBatteryBucket() != BatteryBucket.CRITICAL && SystemClock.elapsedRealtime() < boundaryUntil ||
            getBatteryBucket() == BatteryBucket.NORMAL && currentMode == Mode.MOVING && driving && policy.drivingAccuracy)

    private fun stopLocationUpdates() {
        locationRequestGeneration++
        firstFixFallback?.let(handler::removeCallbacks)
        firstFixFallback = null
        platformIdleFixes?.cancel()
        platformIdleFixes = null
        if (platformLiveRegistered) {
            runCatching { platformLocationManager?.removeUpdates(platformLiveListener) }
            platformLiveRegistered = false
        }
        if (::fusedClient.isInitialized) fusedClient.removeLocationUpdates(locationCallback)
        if (platformMotionArmed) {
            platformMotionSensor?.let { sensor ->
                runCatching { getSystemService(SensorManager::class.java)?.cancelTriggerSensor(platformMotionListener, sensor) }
            }
            platformMotionArmed = false
        }
    }

    private fun acceptsFix(location: Location): Boolean {
        if (!sampling) return false
        if (!isTrackingEnabled(this) || !canShowTrackingNotification(this) || !hasLocationPermission(this)) {
            shutdown()
            return false
        }
        return TrackingFix.isFresh(location)
    }

    private fun onLocationReceived(location: Location) {
        if (!acceptsFix(location) || location.elapsedRealtimeNanos <= lastFixNanos) return
        lastFixNanos = location.elapsedRealtimeNanos
        firstFixFallback?.let(handler::removeCallbacks)
        firstFixFallback = null
        val now = SystemClock.elapsedRealtime()
        if (lease.givenUp(now)) leaveLive()
        if (currentMode == Mode.MOVING && now - lastMovementMs >= idleDelayMs()) {
            switchToIdle()
        }
        val anchor = movementAnchor
        val accuracy = location.takeIf(Location::hasAccuracy)?.accuracy
        val moved = TrackingMotion.isMovement(
            anchor?.distanceTo(location),
            anchor?.accuracy,
            accuracy,
            location.takeIf(Location::hasSpeed)?.speed,
            location.takeIf(Location::hasSpeedAccuracy)?.speedAccuracyMetersPerSecond,
        )
        val vehicle = TrackingMotion.isDriving(location.takeIf(Location::hasSpeed)?.speed,
            location.takeIf(Location::hasSpeedAccuracy)?.speedAccuracyMetersPerSecond, accuracy)
        if (accuracy != null && accuracy <= 100f && (anchor == null || moved)) {
            movementAnchor = location
        }
        lastLocation = location
        val consent = PreferencesManager(this).trackingConsent()
        val good = accuracy != null && accuracy <= goodAccuracyM()
        val previousGood = usableGood()
        if (consent != null) noteGood(location, consent.scope)
        if (vehicle) recordDriving(now)
        else if (moved) recordMovement(now)
        if (!good && currentMode == Mode.MOVING) probeNearZone(now, coarse = true)
        if (currentMode == Mode.IDLE) addIdleGeofence(location)
        if (moved && getBatteryBucket() != BatteryBucket.CRITICAL && boundaries.nearBoundary(location)) {
            captureBoundary(location)
        } else if (boundaryUntil != 0L && now >= boundaryUntil) {
            boundaryUntil = 0
            applyMode(currentMode, force = true)
        }

        val lastQueued = lastQueuedMs
        val interval = if (currentMode == Mode.MOVING || now < boundaryUntil) intervalFor(currentMode) else policy.idleSeconds * 1000L
        val nanos = location.elapsedRealtimeNanos
        val due = when {
            lease.active -> TrackingMotion.liveGate(lastQueuedFixNanos, nanos, lease.sampleMs)
            !connected() && lastQueuedFixNanos != Long.MIN_VALUE &&
                (nanos - lastQueuedFixNanos) / 1_000_000 < OFFLINE_SPACING_MS -> false
            else -> TrackingMotion.intervalGate(lastReportedNanos(), nanos, interval)
        }
        if (!requireFirstFix && lastQueued != null && !due) return
        // A GPS attempt for this pulse is under way and reports the best fix it gets.
        if (!good && precisePulse?.isActive == true) return
        if (requireFirstFix) Log.d(TAG, "First fix age_ms=${TrackingFix.ageMs(location)}")
        val urgent = requireFirstFix || lastQueued == null
        requireFirstFix = false
        // A still phone's coarse fix that agrees with its last good position adds nothing: keep the good
        // pin and check in instead. Only fixes the server would not show as a position anyway (worse than
        // the family's accuracy limit) qualify; moving and live phones always send their fixes.
        val agrees = !lease.active && currentMode == Mode.IDLE && now >= boundaryUntil &&
            (accuracy == null || accuracy > policy.targetAccuracyM) && previousGood != null &&
            TrackingMotion.coarseAgrees(
                FamilyBoundaryMonitor.distance(previousGood.lat, previousGood.lng, location.latitude, location.longitude),
                previousGood.accuracyM, accuracy ?: TrackingMotion.MAX_UPLOAD_ACCURACY_M,
            )
        if (agrees && consent != null && serverAcceptsCheckIn) {
            lastCheckInNanos = nanos
            lastQueuedMs = now
            launchLocked {
                // Contact without moving the pin; when the server cannot record it, the fix goes instead.
                if (!sendCheckIn(consent)) enqueue(location, SystemClock.elapsedRealtime(), urgent)
            }
        } else if (consent != null && wantsPrecisePulse(location, good, now)) {
            capturePrecisePulse(location, consent, now, urgent)
        } else {
            enqueue(location, now, urgent)
        }
    }

    /** See [TrackingMotion.wantsPrecisePulse]. The last good position counts however old it is. */
    private fun wantsPrecisePulse(location: Location, good: Boolean, now: Long): Boolean {
        if (good || now < boundaryUntil) return false
        val known = lastGood
        val agrees = known != null && TrackingMotion.coarseAgrees(
            FamilyBoundaryMonitor.distance(known.lat, known.lng, location.latitude, location.longitude),
            known.accuracyM, if (location.hasAccuracy()) location.accuracy else 0f,
        )
        return TrackingMotion.wantsPrecisePulse(
            good = false, agreesWithLastGood = agrees, live = lease.active,
            preciseAllowed = hasPreciseLocation(this), batteryCritical = getBatteryBucket() == BatteryBucket.CRITICAL,
            sinceLastAttemptMs = now - lastPrecisePulse, lastAttemptFailed = precisePulseFailed,
        )
    }

    /**
     * Tries GPS briefly and reports the better of that and the pulse's own rough fix, so a phone that
     * moved shows where it is and a wrong network position does not replace a good one. The rough fix
     * still goes when GPS finds nothing.
     */
    private fun capturePrecisePulse(
        rough: Location, consent: PreferencesManager.TrackingConsent, now: Long, urgent: Boolean,
    ) {
        lastPrecisePulse = now
        precisePulse = launchLocked {
            val fix = captureFreshFix(now, now + TrackingMotion.PRECISE_PULSE_BUDGET_MS)
            val found = fix != null && fix.hasAccuracy() && fix.accuracy <= goodAccuracyM()
            precisePulseFailed = !found
            Log.d(TAG, "Precise pulse found=$found")
            if (!sampling || !canCapture(consent)) return@launchLocked
            val better = fix != null && fix.hasAccuracy() && (!rough.hasAccuracy() || fix.accuracy < rough.accuracy)
            enqueue(if (better) fix!! else rough, SystemClock.elapsedRealtime(), urgent)
        }
    }

    private fun enqueue(location: Location, now: Long, urgent: Boolean = false) {
        val consent = PreferencesManager(this).trackingConsent() ?: return
        if (location.elapsedRealtimeNanos <= lastQueuedFixNanos) {
            when {
                lease.active -> liveSignals.trySend(Unit)
                // The same fix is already queued (for example a boundary hint): send that row now.
                urgent && location.elapsedRealtimeNanos == lastQueuedFixNanos -> {
                    val id = lastQueuedEventId
                    val insert = lastInsertJob
                    if (id != null) {
                        launchLocked {
                            insert?.join()
                            sendUrgent(consent, id)
                        }
                    }
                }
                urgent -> signalUpload()
            }
            return
        }
        lastQueuedFixNanos = location.elapsedRealtimeNanos
        lastQueuedMs = now
        noteGood(location, consent.scope)
        val entity = TrackingFix.asQueueEntry(location, currentMode == Mode.MOVING, getBatteryLevel()).copy(
            priority = if (urgent) 1 else 0,
        )
        lastQueuedEventId = entity.clientEventId
        // The consumer is signalled when the job ends and releases the upload lock once nothing is left.
        lastInsertJob = launchLocked {
            if (store.enqueueLocation(entity, consent.scope)) {
                when {
                    lease.active -> liveSignals.trySend(Unit)
                    urgent && connected() -> sendUrgent(consent, entity.clientEventId)
                }
            } else if (lastQueuedFixNanos == location.elapsedRealtimeNanos) {
                lastQueuedMs = null
            }
        }
    }

    /** One immediate retry with a longer limit; the routine consumer then decides on the wake lock. */
    private suspend fun sendUrgent(consent: PreferencesManager.TrackingConsent, id: String) {
        if (connected()) {
            // A routine drain shortly after, in case this send fails; a worker already waiting is kept.
            LocationUploadWorker.enqueue(this, 10)
            val first = LocationUploader.send(this, consent, id)
            if (first == UploadResult.RETRY && connected()) {
                LocationUploader.upload(this, consent, UploadMode.ById(id), timeoutSeconds = 15)
            }
        }
        signalUpload()
    }

    // ────────────────────────────────────────────────────────────────────
    //  Battery
    // ────────────────────────────────────────────────────────────────────

    private fun registerBatteryReceiver() {
        if (batteryReceiverRegistered) return
        try {
            ContextCompat.registerReceiver(
                this, batteryReceiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED).apply {
                    addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
                },
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            batteryReceiverRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "Could not register battery receiver", e)
        }
    }

    private fun unregisterBatteryReceiver() {
        if (!batteryReceiverRegistered) return
        try {
            unregisterReceiver(batteryReceiver)
        } catch (_: Exception) {
        }
        batteryReceiverRegistered = false
    }

    private fun registerProvidersChangedReceiver() {
        if (providersChangedRegistered) return
        try {
            ContextCompat.registerReceiver(
                this, providersChangedReceiver,
                IntentFilter(LocationManager.PROVIDERS_CHANGED_ACTION),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            providersChangedRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "Could not register providers-changed receiver", e)
        }
    }

    private fun unregisterProvidersChangedReceiver() {
        if (!providersChangedRegistered) return
        try {
            unregisterReceiver(providersChangedReceiver)
        } catch (_: Exception) {
        }
        providersChangedRegistered = false
    }

    private fun getBatteryBucket(): BatteryBucket {
        // Battery Saver alone no longer slows tracking; the battery level does.
        val level = getBatteryLevel() ?: 100
        return when {
            level < 10 -> BatteryBucket.CRITICAL
            level < 20 -> BatteryBucket.LOW
            else -> BatteryBucket.NORMAL
        }
    }

    private fun getBatteryLevel(): Int? {
        return (getSystemService(BATTERY_SERVICE) as? BatteryManager)
            ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            ?.takeIf { it in 0..100 }
    }

    // ────────────────────────────────────────────────────────────────────
    //  Notification
    // ────────────────────────────────────────────────────────────────────

    private fun buildNotification(): Notification {
        val stopIntent = Intent(this, TrackingService::class.java).apply { action = ACTION_STOP }
        val stopPending = PendingIntent.getService(
            this, 0, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(if (lease.active) R.string.tracking_live_notification else R.string.tracking_notif_idle))
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, getString(R.string.tracking_notif_stop), stopPending)
            .build()
    }

    private fun updateTrackingNotification() {
        if (!isForeground) return
        runCatching { getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, buildNotification()) }
    }

}
