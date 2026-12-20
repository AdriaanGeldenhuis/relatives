package za.co.relatives.app.services

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import za.co.relatives.app.R
import za.co.relatives.app.MainActivity
import za.co.relatives.app.RelativesApplication
import za.co.relatives.app.tracking.FamilyWake
import za.co.relatives.app.tracking.PhoneRevival
import za.co.relatives.app.tracking.TrackingClock
import za.co.relatives.app.tracking.TrackingService
import za.co.relatives.app.tracking.TrackingTransport
import za.co.relatives.app.tracking.WakeReceiptWorker
import za.co.relatives.app.utils.NotificationHelper
import za.co.relatives.app.utils.PreferencesManager

/**
 * Firebase Cloud Messaging service for the Relatives app.
 *
 * Handles incoming push notifications of various types and manages FCM token
 * registration with the backend.
 *
 * Supported notification types:
 * - `message`, `shopping`, `calendar`, `schedule`, `tracking`, `weather`,
 *   `note`, `system` -- displayed as a visible notification with optional deep link.
 * - `wake_tracking` -- requests one fix if sharing is active.
 * - `family_live_start` -- someone opened the family map: join the live session.
 * - `tracking_revive` -- the server has not heard from this phone: check in, or start sharing again.
 *
 * The last two are answered with a receipt while the push is still being handled, so the family map
 * can tell "the push never arrived" from "it arrived, but Android would not let the phone start".
 */
class RelativesFirebaseService : FirebaseMessagingService() {

    companion object {
        private const val TAG = "RelativesFCM"
        private val LIVE_ID = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
        private const val JOIN_PROMPTS = "family_live_prompts"
        private const val KEY_JOIN_PROMPT_SESSION = "last_session_id"
        private const val PUSH_LIVE_START = "family_live_start"
        private const val PUSH_REVIVE = "tracking_revive"
        private val TRACKING_PUSHES = setOf("wake_tracking", PUSH_LIVE_START, PUSH_REVIVE)
        /** A push keeps the phone awake for about 20 seconds; the receipt takes at most this much of it. */
        private const val RECEIPT_TIMEOUT_MS = 6_000L
    }

    // ------------------------------------------------------------------ //
    //  Token management
    // ------------------------------------------------------------------ //

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.d(TAG, "New FCM token received")

        // Persist via PreferencesManager (safe cast to avoid crash if Application init failed).
        val prefs = (application as? RelativesApplication)?.preferencesManager
            ?: za.co.relatives.app.utils.PreferencesManager(applicationContext)
        prefs.fcmToken = token

        // Register with backend through WorkManager so the attempt survives
        // this short-lived service and retries with backoff — a plain
        // fire-and-forget call here left rotated tokens unregistered (and the
        // device unreachable) until the next app open.
        FcmRegistrationWorker.enqueue(applicationContext)
    }

    // ------------------------------------------------------------------ //
    //  Message handling
    // ------------------------------------------------------------------ //

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        val prefs = PreferencesManager(this)
        val type = data["type"] ?: "system"
        if (!prefs.isPushRecipient(data["recipient_user_id"])) {
            // Never shown: it is for a sign-in this phone does not hold. A tracking push that names this
            // installation means the server's record of the phone is out of date, so the phone registers
            // again and the next push is acted on instead of being dropped in silence.
            if (type in TRACKING_PUSHES && data["installation_id"] == prefs.deviceUuid) {
                prefs.forgetPushRegistration()
                FcmRegistrationWorker.enqueue(this)
            }
            return
        }

        Log.d(TAG, "Message received: type=$type")

        when (type) {
            "wake_tracking" -> FamilyWake.receive(this, data, message.priority == RemoteMessage.PRIORITY_HIGH)
            PUSH_LIVE_START -> handleFamilyLive(message, data)
            PUSH_REVIVE -> handleRevive(message, data)
            else -> handleVisibleNotification(type, data, message.notification)
        }
    }

    private fun handleFamilyLive(message: RemoteMessage, data: Map<String, String>) {
        val prefs = PreferencesManager(this)
        val id = data["session_id"]?.takeIf(LIVE_ID::matches) ?: return
        val expiry = data["expires_at_ms"]?.toLongOrNull() ?: return
        if (data["installation_id"] != prefs.deviceUuid) return
        // A lowered priority means Android will not let this push start the service in the background.
        val high = message.priority == RemoteMessage.PRIORITY_HIGH
        Log.i(TAG, "Live start push priority=${message.priority} original=${message.originalPriority}")
        val autoStart = TrackingService.autoStartState(this)
        // Sharing paused on this phone on purpose: nothing starts and nothing is shown, but the map is told.
        if (autoStart == "off") {
            sendReceipt(PUSH_LIVE_START, id, high, "open_required", autoStart)
            return
        }
        // The session id is enough: the first upload reply confirms or ends the short provisional lease,
        // so a phone whose clock disagrees with the server's expiry still joins.
        val running = TrackingService.isRunning
        val starting = TrackingService.joinFamilyLive(this, high, id)
        val answer = PhoneRevival.answer(running && starting, starting && !running, live = true)
        val reason = PhoneRevival.reason(autoStart, answer)

        if (!starting) {
            val text = when (autoStart) {
                "location_off" -> R.string.tracking_live_join_location_off
                "background_location" -> R.string.tracking_live_join_background
                "battery" -> R.string.tracking_live_join_battery
                else -> R.string.tracking_live_join
            }
            // Heard and shown (the tracking channel is silent), so the person opens Relatives while the family still watches.
            // The server asks again while the map stays open: only the first ask of a session makes a sound.
            val prompts = getSharedPreferences(JOIN_PROMPTS, Context.MODE_PRIVATE)
            val repeat = prompts.getString(KEY_JOIN_PROMPT_SESSION, null) == id
            val posted = TrackingService.postSharingRequest(this, TrackingService.LIVE_JOIN_NOTIFICATION_ID,
                getString(R.string.tracking_live_notification), getString(text), "https://www.relatives.co.za/tracking/app/",
                TrackingService.LIVE_JOIN_TAG, silent = repeat)
            if (posted && !repeat) prompts.edit().putString(KEY_JOIN_PROMPT_SESSION, id).apply()
            // The map says "open Relatives on this phone" and names the setting. If the receipt cannot be
            // sent right now, WorkManager delivers the plain "needs opening" answer when it can.
            if (!sendReceipt(PUSH_LIVE_START, id, high, answer, reason)) {
                WakeReceiptWorker.enqueue(this, id, "open_required", maxOf(expiry, TrackingClock.now() + 60_000), live = true, urgent = true)
            }
            return
        }
        // A cold start is under way: a quiet note that the service cancels once the server confirms the phone.
        if (!running) showJoiningNote()
        sendReceipt(PUSH_LIVE_START, id, high, answer, reason)
    }

    private fun showJoiningNote() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("action_url", "https://www.relatives.co.za/tracking/app/")
        }
        val action = PendingIntent.getActivity(this, TrackingService.LIVE_JOIN_NOTIFICATION_ID, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val channel = TrackingService.ensureTrackingChannel(this)
        val notification = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.tracking_live_notification))
            .setContentText(getString(R.string.tracking_live_join))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(action)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setTimeoutAfter(5 * 60_000L)
            .build()
        runCatching { NotificationManagerCompat.from(this).notify(TrackingService.LIVE_JOIN_TAG, TrackingService.LIVE_JOIN_NOTIFICATION_ID, notification) }
    }

    /**
     * The server has not heard from this phone for a while, or someone pressed "Test this phone".
     * A running service checks in, a stopped one is started again where Android allows it, and
     * otherwise the person is told with sound what to change. The server gets the answer each time.
     */
    private fun handleRevive(message: RemoteMessage, data: Map<String, String>) {
        if (data["installation_id"] != PreferencesManager(this).deviceUuid) return
        val high = message.priority == RemoteMessage.PRIORITY_HIGH
        Log.i(TAG, "Revive push priority=${message.priority} original=${message.originalPriority}")
        val autoStart = TrackingService.autoStartState(this)
        val answer = TrackingService.answerRevive(this, high)
        sendReceipt(PUSH_REVIVE, null, high, answer, PhoneRevival.reason(autoStart, answer))
    }

    /**
     * Answer a tracking push while it is being handled: the push keeps the phone awake for these few
     * seconds, which WorkManager does not get on a sleeping phone. Returns whether the server took it.
     */
    private fun sendReceipt(type: String, sessionId: String?, highPriority: Boolean, result: String, reason: String?): Boolean {
        val prefs = PreferencesManager(this)
        val cookie = prefs.sessionToken ?: return false
        val reply = runCatching {
            runBlocking {
                withTimeoutOrNull(RECEIPT_TIMEOUT_MS) {
                    TrackingTransport(this@RelativesFirebaseService, timeoutSeconds = 5)
                        .receipt(cookie, prefs.deviceUuid, type, sessionId, highPriority, result, reason)
                }
            }
        }.getOrNull()
        return reply != null && reply.code in 200..299
    }

    // ------------------------------------------------------------------ //
    //  Visible notifications
    // ------------------------------------------------------------------ //

    /**
     * Show a user-visible notification for all types except `wake_tracking`.
     */
    private fun handleVisibleNotification(
        type: String,
        data: Map<String, String>,
        remoteNotification: RemoteMessage.Notification?,
    ) {
        val title = data["title"]
            ?: remoteNotification?.title
            ?: getNotificationTitle(type)
        val body = data["body"]
            ?: remoteNotification?.body
            ?: ""
        val actionUrl = data["action_url"]
        val locationAlert = type == "tracking" && data["location_alert"] == "1"
        if (type == "tracking" && !locationAlert) return
        val messageId = data["message_id"]?.takeIf {
            type == "message" && it.length in 1..19 && it.all { char -> char in '0'..'9' }
        }
        val newMessage = messageId != null && data["new_message"] == "1"
        val app = application as? RelativesApplication
        if (newMessage && app?.viewingLatestMessages == true && app.notificationEvents.tryEmit(Unit)) {
            data["receipt"]?.let { PushReceiptWorker.enqueue(this, it) }
            return
        }

        // Use the centralised alert notification helper
        val posted = NotificationHelper.showAlertNotification(
            context = this,
            title = title,
            body = body,
            actionUrl = actionUrl,
            stableId = data["notification_id"]?.takeIf { it.length <= 20 && it.all(Char::isDigit) },
            silent = data["silent"] == "1",
            vibrate = data["vibrate"] != "0",
            locationAlert = locationAlert,
            messageId = messageId,
            newMessage = newMessage,
            recipientId = data["recipient_user_id"],
            receipt = data["receipt"],
            type = type,
        )
        if (posted) data["receipt"]?.let { PushReceiptWorker.enqueue(this, it) }
        app?.notificationEvents?.tryEmit(Unit)
    }

    // ------------------------------------------------------------------ //
    //  Helpers
    // ------------------------------------------------------------------ //

    private fun getNotificationTitle(type: String): String = when (type) {
        "message"  -> getString(R.string.notif_title_message)
        "shopping" -> getString(R.string.notif_title_shopping)
        "calendar" -> getString(R.string.notif_title_calendar)
        "schedule" -> getString(R.string.notif_title_schedule)
        "tracking" -> getString(R.string.notif_title_tracking)
        "weather"  -> getString(R.string.notif_title_weather)
        "note"     -> getString(R.string.notif_title_note)
        "system"   -> getString(R.string.notif_title_system)
        else       -> getString(R.string.notif_title_system)
    }
}
