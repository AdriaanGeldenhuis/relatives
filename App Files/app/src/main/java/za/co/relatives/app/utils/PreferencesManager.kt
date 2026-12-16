package za.co.relatives.app.utils

import android.content.Context
import android.content.SharedPreferences
import java.util.UUID
import za.co.relatives.app.tracking.TrackingPolicy

/**
 * Centralised SharedPreferences wrapper for all persistent app settings.
 *
 * Thread-safety note: every write uses [SharedPreferences.Editor.apply] which is
 * asynchronous but safe to call from any thread.
 */
class PreferencesManager(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    // ── Companion constants ────────────────────────────────────────────────

    companion object {
        private const val PREFS_NAME = "relatives_prefs"

        // Keys
        private const val KEY_DEVICE_UUID = "device_uuid"
        private const val KEY_TRACKING_ENABLED = "tracking_enabled"
        private const val KEY_SESSION_TOKEN = "session_token"
        private const val KEY_TRACKING_COOKIE_HASH = "tracking_cookie_hash"
        private const val KEY_TRACKING_SCOPE = "tracking_scope"
        private const val KEY_NOTIFICATION_COUNT = "notification_count"
        private const val KEY_LAST_UPLOAD_TIME = "last_upload_time"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_PUSH_RECIPIENT = "push_recipient"
        private const val KEY_TRACKING_POLICY = "tracking_policy"
        private const val KEY_POLICY_COOKIE = "tracking_policy_cookie"
        private const val KEY_FCM_REGISTRATION = "fcm_registration"
        private const val KEY_FCM_REGISTERED_AT = "fcm_registered_at"
        private const val KEY_PUSH_COOKIE_HASH = "push_cookie_hash"
        private const val KEY_RESUME_SHARER = "resume_sharer"

    }

    // ── Device identity ────────────────────────────────────────────────────

    /** Stable UUID generated once on first access and persisted forever. */
    val deviceUuid: String
        get() {
            val existing = prefs.getString(KEY_DEVICE_UUID, null)
            if (existing != null) return existing
            val generated = UUID.randomUUID().toString()
            prefs.edit().putString(KEY_DEVICE_UUID, generated).apply()
            return generated
        }

    // ── Tracking configuration ─────────────────────────────────────────────

    internal class TrackingConsent(val scope: String, val sessionCookie: String)

    internal fun trackingConsent(): TrackingConsent? {
        // Take one snapshot so a cookie change cannot combine two sessions.
        val values = prefs.all
        if (values[KEY_TRACKING_ENABLED] != true) return null
        val cookie = values[KEY_SESSION_TOKEN] as? String ?: return null
        val scope = values[KEY_TRACKING_SCOPE] as? String ?: return null
        if (values[KEY_TRACKING_COOKIE_HASH] != fingerprint(cookie)) return null
        return TrackingConsent(scope, cookie)
    }

    internal fun enableTracking(): Boolean {
        val cookie = sessionToken?.takeIf(String::isNotBlank) ?: return false
        if (trackingConsent() == null) {
            prefs.edit()
                .putBoolean(KEY_TRACKING_ENABLED, true)
                .putString(KEY_TRACKING_COOKIE_HASH, fingerprint(cookie))
                .putString(KEY_TRACKING_SCOPE, UUID.randomUUID().toString())
                .apply()
        }
        return true
    }

    internal fun disableTracking() {
        prefs.edit().putBoolean(KEY_TRACKING_ENABLED, false)
            .remove(KEY_TRACKING_COOKIE_HASH).remove(KEY_TRACKING_SCOPE).apply()
    }

    internal fun saveTrackingPolicy(cookie: String, policyJson: com.google.gson.JsonObject) {
        if (sessionToken != cookie) return
        prefs.edit().putString(KEY_TRACKING_POLICY, policyJson.toString())
            .putString(KEY_POLICY_COOKIE, fingerprint(cookie)).apply()
    }

    internal fun trackingPolicy(): TrackingPolicy {
        val values = prefs.all
        val cookie = values[KEY_SESSION_TOKEN] as? String ?: return TrackingPolicy()
        if (values[KEY_POLICY_COOKIE] != fingerprint(cookie)) return TrackingPolicy()
        val json = values[KEY_TRACKING_POLICY] as? String ?: return TrackingPolicy()
        return runCatching { TrackingPolicy.from(com.google.gson.JsonParser.parseString(json).asJsonObject) }
            .getOrDefault(TrackingPolicy())
    }

    internal fun sessionBinding(): String? = sessionToken?.let(::fingerprint)

    /**
     * [state] is everything the registration tells the server about this phone (sharing state, the
     * setting that stops it starting by itself, app version), so a change in any of it registers again.
     */
    internal fun registrationMatches(cookie: String, token: String, state: String): Boolean =
        prefs.getString(KEY_FCM_REGISTRATION, null) == fingerprint("$cookie:$token:$state:family-live") &&
            System.currentTimeMillis() - prefs.getLong(KEY_FCM_REGISTERED_AT, 0) in 0L..86_400_000L

    /** Make the next registration attempt send the push token again. */
    internal fun forgetPushRegistration() {
        prefs.edit().remove(KEY_FCM_REGISTRATION).remove(KEY_FCM_REGISTERED_AT).apply()
    }

    internal fun recordRegistration(cookie: String, token: String, state: String) {
        if (sessionToken == cookie && fcmToken == token) {
            prefs.edit().putString(KEY_FCM_REGISTRATION, fingerprint("$cookie:$token:$state:family-live"))
                .putLong(KEY_FCM_REGISTERED_AT, System.currentTimeMillis()).apply()
        }
    }

    private fun fingerprint(cookie: String): String = java.security.MessageDigest.getInstance("SHA-256")
        .digest(cookie.toByteArray(Charsets.UTF_8))
        .let { java.util.Base64.getEncoder().encodeToString(it) }

    // ── Session / auth ─────────────────────────────────────────────────────

    /** Session token extracted from WebView cookies, used for native API calls. */
    var sessionToken: String?
        get() = prefs.getString(KEY_SESSION_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_SESSION_TOKEN, value).apply()

    internal fun bindPushRecipient(cookie: String, recipient: String) {
        if (sessionToken != cookie || !recipient.all(Char::isDigit) || recipient.isEmpty()) return
        prefs.edit()
            .putString(KEY_PUSH_COOKIE_HASH, fingerprint(cookie))
            .putString(KEY_PUSH_RECIPIENT, recipient)
            .apply()
    }

    internal fun isPushRecipient(recipient: String?): Boolean {
        val values = prefs.all
        val cookie = values[KEY_SESSION_TOKEN] as? String ?: return false
        return recipient != null && values[KEY_PUSH_RECIPIENT] == recipient &&
            values[KEY_PUSH_COOKIE_HASH] == fingerprint(cookie)
    }

    // ── Sharing across a new sign-in ───────────────────────────────────────

    /** The signed-in person, when this phone is sharing their location right now. */
    internal fun currentSharer(): String? {
        if (trackingConsent() == null) return null
        return (prefs.all[KEY_PUSH_RECIPIENT] as? String)?.takeIf(::isPushRecipient)
    }

    /**
     * Called as a sign-in ends while [sharer] was sharing: the same person signing in again on this
     * phone keeps sharing. Turning sharing off, or anyone else signing in, forgets it.
     */
    internal fun rememberSharer(sharer: String?) {
        if (sharer != null) prefs.edit().putString(KEY_RESUME_SHARER, sharer).apply()
    }

    internal fun forgetSharer() {
        if (prefs.contains(KEY_RESUME_SHARER)) prefs.edit().remove(KEY_RESUME_SHARER).apply()
    }

    /** True once, when [recipient] is the person who was sharing before the last sign-in ended. */
    internal fun takeSharer(recipient: String): Boolean {
        val remembered = prefs.getString(KEY_RESUME_SHARER, null) ?: return false
        prefs.edit().remove(KEY_RESUME_SHARER).apply()
        return remembered == recipient
    }

    // ── Notification bookkeeping ───────────────────────────────────────────

    var notificationCount: Int
        get() = prefs.getInt(KEY_NOTIFICATION_COUNT, 0)
        set(value) = prefs.edit().putInt(KEY_NOTIFICATION_COUNT, value).apply()

    fun incrementNotificationCount() {
        notificationCount += 1
    }

    // ── Upload bookkeeping ─────────────────────────────────────────────────

    /** Epoch millis of the last successful location batch upload. */
    var lastUploadTime: Long
        get() = prefs.getLong(KEY_LAST_UPLOAD_TIME, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_UPLOAD_TIME, value).apply()

    // ── Firebase Cloud Messaging ───────────────────────────────────────────

    var fcmToken: String?
        get() = prefs.getString(KEY_FCM_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_FCM_TOKEN, value).apply()

    // ── Cleanup ────────────────────────────────────────────────────────────

    fun clearSession() {
        prefs.edit()
            .remove(KEY_SESSION_TOKEN)
            .remove(KEY_PUSH_RECIPIENT)
            .remove(KEY_PUSH_COOKIE_HASH)
            .remove(KEY_TRACKING_POLICY)
            .remove(KEY_POLICY_COOKIE)
            .remove(KEY_FCM_REGISTRATION)
            .remove(KEY_FCM_REGISTERED_AT)
            .apply()
    }
}
