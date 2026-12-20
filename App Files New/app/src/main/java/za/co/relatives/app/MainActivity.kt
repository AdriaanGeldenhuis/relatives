package za.co.relatives.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.graphics.Bitmap
import android.view.View
import android.util.Log
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.collect
import androidx.lifecycle.withResumed
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import za.co.relatives.app.data.TrackingStore
import za.co.relatives.app.network.ApiClient
import za.co.relatives.app.network.NetworkClient
import za.co.relatives.app.services.FcmRegistrationWorker
import za.co.relatives.app.tracking.FamilyPoller
import za.co.relatives.app.tracking.GmsSupport
import za.co.relatives.app.tracking.PermissionGate
import za.co.relatives.app.tracking.TrackingBridge
import za.co.relatives.app.tracking.TrackingService
import za.co.relatives.app.utils.NotificationHelper
import za.co.relatives.app.utils.PreferencesManager
import za.co.relatives.app.ui.SubscriptionActivity

/**
 * Single-activity host for the Relatives hybrid WebView app.
 *
 * Wires together:
 *   - TrackingStore (cache, single source of truth)
 *   - PermissionGate (prominent disclosure → permission flow)
 *   - TrackingService (foreground location service, started only on user action)
 *   - FamilyPoller (fetches family locations into cache)
 *   - TrackingBridge (WebView JS interface, reads from cache)
 *   - Mapbox (renders in WebView from cached data, no permission needed)
 */
class MainActivity : ComponentActivity() {

    companion object {
        private const val TAG = "MainActivity"
        private const val WEB_URL = "https://www.relatives.co.za"
        private val TRUSTED_HOSTS = setOf("www.relatives.co.za", "relatives.co.za")
        private const val HOME_URL = "$WEB_URL/home/"
        /** Saved for play without a network by the game's own service worker. */
        private const val RUMBLEJACK_URL = "$WEB_URL/games/rumblejack/"
        private const val STATE_OFFLINE_HOME = "offline_home"
        private const val STATE_OPENED_FROM_OFFLINE = "opened_from_offline"
        private val HOME_PATHS = setOf("/", "/home", "/home/", "/home/index.php")
        private val RUMBLEJACK_PATHS = setOf("/games/rumblejack", "/games/rumblejack/", "/games/rumblejack/index.php")
        private val WEATHER_LOCATION_PATHS = (HOME_PATHS - "/") + setOf("/weather", "/weather/", "/weather/index.php")
        private val NETWORK_ERRORS = setOf(
            WebViewClient.ERROR_HOST_LOOKUP,
            WebViewClient.ERROR_CONNECT,
            WebViewClient.ERROR_TIMEOUT,
            WebViewClient.ERROR_IO,
        )
        private val MAP_PATHS = setOf("/tracking/app", "/tracking/app/", "/tracking/app/index.php")
        private val CHAT_PATHS = setOf("/messages", "/messages/", "/messages/index.php")
        private val CHAT_ID = Regex("[1-9][0-9]{0,18}")
        private const val CHAT_FILE_PATH = "/messages/api/media.php"
        private const val STATE_CHAT_FILE = "chat_file"
        private const val STATE_CHAT_BINDING = "chat_binding"
        private val UTF8_FILENAME = Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE)
    }

    // ── Core modules ────────────────────────────────────────────────────

    lateinit var trackingStore: TrackingStore
        private set

    private lateinit var permissionGate: PermissionGate
    private lateinit var familyPoller: FamilyPoller
    private lateinit var prefs: PreferencesManager

    // ── UI ───────────────────────────────────────────────────────────────

    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private var offlineHome: View? = null
    /** Rumblejack was opened from the offline Home; Back returns there instead of closing the app. */
    private var openedFromOffline = false
    private var webLocationPermissionUntil = 0L
    private var webPageLoad = 0L
    /** [webPageLoad] of the last main-frame load that failed, which shows an error page. */
    private var failedPageLoad = -1L
    /** [webPageLoad] of a Rumblejack page that loaded completely, so Play can uncover it again. */
    private var rumblejackPageLoad = -1L
    private var webOwnsFamilyPolling = false
    private var visiblePolicyRefresh: Job? = null

    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMediaRequest: PermissionRequest? = null
    private data class ChatDownload(val url: String, val binding: String)
    private var chatDownload: ChatDownload? = null

    // ── Permission launchers (non-tracking, must be registered before onStart) ──

    private lateinit var microphoneLauncher: ActivityResultLauncher<String>
    private lateinit var fileChooserLauncher: ActivityResultLauncher<Intent>
    private lateinit var saveChatFileLauncher: ActivityResultLauncher<Intent>

    // ── Back press ──────────────────────────────────────────────────────

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (::webView.isInitialized && webView.canGoBack()) {
                webView.goBack()
            } else if (::webView.isInitialized && openedFromOffline && offlineHome?.visibility != View.VISIBLE &&
                isRumblejackUrl(webView.url?.let(Uri::parse))
            ) {
                showOfflineHome()
            } else {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
            }
        }
    }

    // ════════════════════════════════════════════════════════════════════
    //  LIFECYCLE
    // ════════════════════════════════════════════════════════════════════

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycleScope.launch {
            (application as RelativesApplication).notificationEvents.collect {
                refreshVisibleNotifications()
            }
        }

        prefs = (application as? RelativesApplication)?.preferencesManager
            ?: PreferencesManager(this)
        val savedBinding = savedInstanceState?.getString(STATE_CHAT_BINDING)
        val savedFile = savedInstanceState?.getString(STATE_CHAT_FILE)
        if (savedBinding != null && savedFile != null && savedBinding == prefs.sessionBinding()
            && isChatAttachment(Uri.parse(savedFile))
        ) {
            chatDownload = ChatDownload(savedFile, savedBinding)
        }
        trackingStore = TrackingStore(this)
        permissionGate = PermissionGate(this)
        familyPoller = FamilyPoller(this, trackingStore)

        // Register all permission launchers BEFORE onStart
        registerNonTrackingLaunchers()

        buildLayout()
        onBackPressedDispatcher.addCallback(this, backCallback)

        // Restore WebView state when recreated (e.g. after background location
        // permission opens Settings and the system destroys this Activity).
        // Only load the initial URL on a truly fresh start — but never leave
        // a blank WebView if restoration produced nothing.
        if (!intent?.getStringExtra("action_url").isNullOrBlank()) {
            loadInitialUrl(intent)
        } else if (savedInstanceState?.getBoolean(STATE_OFFLINE_HOME) == true) {
            loadHome()
        } else if (savedInstanceState != null) {
            openedFromOffline = savedInstanceState.getBoolean(STATE_OPENED_FROM_OFFLINE)
            webView.restoreState(savedInstanceState)
            if (webView.url.isNullOrBlank()) {
                loadInitialUrl(intent)
            }
        } else {
            loadInitialUrl(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLink(intent)
    }

    override fun onResume() {
        super.onResume()
        TrackingService.appVisible = true
        backCallback.isEnabled = true
        CookieManager.getInstance().flush()

        // Rebuild a WebView whose renderer died while we were backgrounded.
        pendingRecreateUrl?.let { url ->
            pendingRecreateUrl = null
            recreateWebView(url)
        }

        // Wake the WebView back up (timers/JS paused in onPause).
        if (::webView.isInitialized) {
            webView.onResume()
            webView.resumeTimers()
        }

        // Poll only while the app is actually in the foreground.
        syncNativeSession(webView.url)
        familyPoller.start()
        refreshVisibleNotifications()
        if (isTrustedUrl(webView.url?.let(Uri::parse))) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('relativesappresume'))", null)
        }
        syncFcmToken()
        FcmRegistrationWorker.enqueue(this)
        if (isTrackingMap(webView.url)) {
            refreshVisibleTrackingPolicy()
            webView.evaluateJavascript("window.dispatchEvent(new Event('relativestrackingresume'))", null)
        }

        if (TrackingService.isTrackingEnabled(this) &&
            permissionGate.hasForegroundLocation() &&
            TrackingService.canShowTrackingNotification(this) &&
            !TrackingService.isRunning
        ) {
            TrackingService.revive(this)
        } else if (TrackingService.isRunning) {
            // Opening the app on any page re-checks the family live session.
            TrackingService.joinFamilyLive(this)
        }
    }

    override fun onPause() {
        TrackingService.appVisible = false
        setChatVisible(false)
        setTrackingScreenOn(false)
        super.onPause()
        // Persist cookies NOW. Chromium commits cookies to disk lazily; if the
        // process dies while we're paused, a login cookie set since the last
        // flush would be lost and the user silently logged out.
        CookieManager.getInstance().flush()

        // Stop polling entirely in the background — the native cache keeps the
        // last known positions for instant render on return, and background
        // polling was pure battery/data drain.
        familyPoller.stop()

        // Freeze the WebView: without this its JS intervals and any page
        // geolocation keep running with the screen off. (TrackingService is a
        // separate process-level service and is unaffected.) Skip in
        // multi-window, where a paused activity can still be visible.
        if (::webView.isInitialized && !isInMultiWindowMode) {
            webView.onPause()
            webView.pauseTimers()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) showSystemBars()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean(STATE_OFFLINE_HOME, offlineHome?.visibility == View.VISIBLE)
        outState.putBoolean(STATE_OPENED_FROM_OFFLINE, openedFromOffline)
        chatDownload?.let {
            outState.putString(STATE_CHAT_FILE, it.url)
            outState.putString(STATE_CHAT_BINDING, it.binding)
        }
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onDestroy() {
        familyPoller.stop()
        finishFileSelection(null)
        if (::permissionGate.isInitialized) {
            permissionGate.dismissDialogs()
        }
        if (::webView.isInitialized) {
            try {
                webView.destroy()
            } catch (_: Exception) {
            }
        }
        super.onDestroy()
    }

    // ════════════════════════════════════════════════════════════════════
    //  TRACKING CONTROL (called by TrackingBridge)
    // ════════════════════════════════════════════════════════════════════

    fun startTrackingWithPermissions(onResult: () -> Unit) {
        syncNativeSession(webView.url)
        val session = prefs.sessionToken
        if (session.isNullOrBlank() || !isTrackingMap(webView.url)) {
            onResult()
            return
        }

        permissionGate.requestTracking { granted ->
            lifecycleScope.launch {
                lifecycle.withResumed {
                    if (granted && prefs.sessionToken == session && isTrackingMap(webView.url)) {
                        TrackingService.start(this@MainActivity)
                        permissionGate.requestMotionRecognition()
                    }
                    onResult()
                }
            }
        }
    }

    fun stopTrackingService() = TrackingService.stop(this)

    fun getTrackingMode(): String = when {
        prefs.sessionToken == null -> "signed_out"
        !prefs.trackingPolicy().accountAllowsSharing -> "account_off"
        prefs.trackingPolicy().mode == 0 -> "family_off"
        !permissionGate.hasForegroundLocation() -> "no_permission"
        !TrackingService.canShowTrackingNotification(this) -> "notifications_disabled"
        TrackingService.isTrackingEnabled(this) -> when {
            !TrackingService.providersEnabled(this) -> "providers_disabled"
            !TrackingService.isRunning -> "paused"
            !TrackingService.hasPreciseLocation(this) -> "approximate"
            TrackingService.batterySaver(this) -> "battery_saver"
            else -> "enabled"
        }
        else -> "disabled"
    }

    /** Whether this phone can join the family map by itself while Relatives is closed, or what stops it. */
    fun autoJoinState(): String = TrackingService.autoStartState(this)

    fun openAppSettings() = permissionGate.openAppSettings()

    /** Open the Android screen for the setting [reason] names (an autoJoinState value). */
    fun fixAutoStart(reason: String) = permissionGate.fixAutoStart(reason)

    fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionGate.requestNotifications()
        } else {
            openNotificationSettings()
        }
    }

    fun supportsMessageAlerts() = GmsSupport.available(this)

    fun canShowMessageAlerts() = NotificationHelper.canShowChatAlerts(this)

    fun setChatVisible(visible: Boolean) {
        (application as RelativesApplication).viewingLatestMessages =
            visible && TrackingService.appVisible && prefs.sessionToken != null && isMessagesPage(webView.url)
    }

    fun markChatMessagesRead(ids: Set<String>) {
        if (prefs.sessionToken != null) NotificationHelper.markMessagesRead(this, ids)
    }

    fun openNotificationSettings() {
        startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName))
    }

    private fun refreshVisibleNotifications() {
        if (!::webView.isInitialized || !TrackingService.appVisible || !isTrustedUrl(webView.url?.let(Uri::parse))) return
        webView.evaluateJavascript("window.dispatchEvent(new Event('relativesnotification'))", null)
    }

    fun wakeAllDevices() {
        if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
            TrackingService.requestWakeFix(this)
        }
    }

    fun supportsRemoteWake(): Boolean = GmsSupport.available(this)

    fun claimFamilyPolling() {
        webOwnsFamilyPolling = true
        familyPoller.setActive(false)
    }

    fun prepareWebNavigation(): Boolean = isTrackingMap(webView.url) && prepareWebLocation()

    fun prepareWeatherLocation(): Boolean = isWeatherLocationPage(webView.url) && prepareWebLocation()

    private fun prepareWebLocation(): Boolean {
        if (offlineHome?.visibility == View.VISIBLE ||
            !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
        ) {
            return false
        }
        webLocationPermissionUntil = SystemClock.elapsedRealtime() + 5_000L
        return true
    }

    fun onTrackingScreenVisible() {
        familyPoller.setActive(!webOwnsFamilyPolling)
    }

    fun refreshVisibleTrackingPolicy() {
        if (visiblePolicyRefresh?.isActive == true || !isTrackingMap(webView.url) || !hasActiveNetwork()) return
        val cookie = prefs.sessionToken ?: return
        val page = webPageLoad
        visiblePolicyRefresh = lifecycleScope.launch {
            TrackingService.refreshServerPolicy(this@MainActivity, cookie)
            if (page != webPageLoad || !isTrackingMap(webView.url)) return@launch
            val mode = org.json.JSONObject.quote(getTrackingMode())
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('relativestrackingstate',{detail:$mode}))", null)
            if (prefs.trackingConsent() != null && prefs.trackingPolicy().canCollect &&
                !TrackingService.isRunning && isResumedForSharing() && permissionGate.hasForegroundLocation()
            ) {
                TrackingService.revive(this@MainActivity)
            }
        }
    }

    private fun isResumedForSharing(): Boolean =
        lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)

    fun onTrackingScreenHidden() {
        familyPoller.setActive(false)
    }

    /** The Tracking map asks for this while it holds a family live session. */
    fun setTrackingScreenOn(on: Boolean) {
        if (on && isTrackingMap(webView.url)) {
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    // ════════════════════════════════════════════════════════════════════
    //  LAYOUT
    // ════════════════════════════════════════════════════════════════════

    private fun buildLayout() {
        val barColor = getColor(R.color.background)
        val barStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = barStyle, navigationBarStyle = barStyle)
        // The root supplies the bar background where Android draws transparent system bars.
        root = FrameLayout(this).apply { setBackgroundColor(barColor) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
            // The WebView receives a viewport that already accounts for the system bars and keyboard.
            WindowInsetsCompat.CONSUMED
        }
        attachNewWebView()
        setContentView(root)
        showSystemBars()
        ViewCompat.requestApplyInsets(root)
    }

    private fun showSystemBars() {
        WindowCompat.getInsetsController(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
            show(WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.navigationBars())
        }
    }

    private fun setSystemBarColor(color: Int) {
        root.setBackgroundColor(color)
        val darkIcons = ColorUtils.calculateLuminance(color) > 0.179
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = darkIcons
            isAppearanceLightNavigationBars = darkIcons
        }
    }

    private fun matchWebFooterColor(view: WebView) {
        val page = webPageLoad
        // Composite the footer over the page canvas, including transparent footers and CSS color-mix values.
        val script = """
            (() => {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d');
                if (!ctx || !document.body) return null;
                const footer = document.getElementById('globalFooter');
                const layers = [];
                for (let element = footer || document.body; element; element = element.parentElement) {
                    layers.unshift(element);
                }
                ctx.fillStyle = '#f3f2e9';
                ctx.fillRect(0, 0, 1, 1);
                for (const element of layers) {
                    ctx.fillStyle = getComputedStyle(element).backgroundColor;
                    ctx.fillRect(0, 0, 1, 1);
                }
                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                return (r << 16) | (g << 8) | b;
            })()
        """.trimIndent()
        view.evaluateJavascript(script) { value ->
            if (view != webView || page != webPageLoad || offlineHome?.visibility == View.VISIBLE) return@evaluateJavascript
            val rgb = value?.toIntOrNull()?.takeIf { it in 0..0xffffff } ?: return@evaluateJavascript
            setSystemBarColor(rgb or Color.BLACK)
        }
    }

    private fun attachNewWebView() {
        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
        }
        root.addView(webView, 0)
        configureWebView()
    }

    private var lastRendererCrashAt = 0L
    private var rendererCrashCount = 0
    private var pendingRecreateUrl: String? = null

    /**
     * Replace a WebView whose renderer process died. Without this the system
     * kills the entire app — the map page (Mapbox GL) is GPU/memory heavy and
     * renderer crashes there must not take the app down.
     *
     * If the same page keeps killing the renderer, reloading it would just
     * crash-loop (GPU OOM), so after repeated crashes in quick succession we
     * escape to the home page instead.
     */
    private fun recreateWebView(lastUrl: String?) {
        val now = System.currentTimeMillis()
        rendererCrashCount = if (now - lastRendererCrashAt < 60_000L) rendererCrashCount + 1 else 1
        lastRendererCrashAt = now

        try {
            root.removeView(webView)
            webView.destroy()
        } catch (_: Exception) {
        }
        webLocationPermissionUntil = 0L
        attachNewWebView()
        if (rendererCrashCount >= 3 || isHomeUrl(lastUrl?.let(Uri::parse)) || lastUrl.isNullOrBlank()) {
            loadHome()
        } else {
            webView.loadUrl(lastUrl)
        }
    }

    // ════════════════════════════════════════════════════════════════════
    //  WEBVIEW
    // ════════════════════════════════════════════════════════════════════

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, false)
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString RelativesAndroid/1"
        }

        TrackingBridge(this).install(webView)

        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (view != webView) return
                setChatVisible(false)
                setTrackingScreenOn(false)
                familyPoller.setActive(false)
                webOwnsFamilyPolling = false
                visiblePolicyRefresh?.cancel()
                webLocationPermissionUntil = 0L
                webPageLoad++
                val uri = url?.let(Uri::parse)
                if (uri != null && !isTrustedUrl(uri)) {
                    view?.stopLoading()
                    return
                }
                hideOfflineHome()
                if (uri?.path == "/logout.php") clearNativeSession()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                super.onReceivedError(view, request, error)
                if (view != webView || !request.isForMainFrame) return
                failedPageLoad = webPageLoad
                if (request.method != "GET" || (error.errorCode !in NETWORK_ERRORS && hasActiveNetwork())) return
                if (isHomeUrl(request.url)) {
                    showOfflineHome()
                } else if (isRumblejackUrl(request.url)) {
                    // The game has not been saved on this phone yet: say how to save it.
                    showOfflineHome(rumblejackNotSaved = true)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (view != webView || offlineHome?.visibility == View.VISIBLE ||
                    !isTrustedUrl(url?.let(Uri::parse))
                ) return
                if (url == webView.url) matchWebFooterColor(webView)
                if (isHomeUrl(Uri.parse(url))) openedFromOffline = false
                if (isRumblejackUrl(Uri.parse(url)) && failedPageLoad != webPageLoad) rumblejackPageLoad = webPageLoad
                syncNativeSession(url)
                CookieManager.getInstance().flush()
                if (Uri.parse(url).path !in setOf("/", "/login.php", "/logout.php")) syncFcmToken()
                val isMap = isTrackingMap(url)
                familyPoller.setActive(isMap && !webOwnsFamilyPolling)
                if (isMap) refreshVisibleTrackingPolicy()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val uri = request?.url ?: return true
                if (isTrustedUrl(uri)) {
                    if (uri.path == "/logout.php") clearNativeSession()
                    if (isWebCheckout(uri)) {
                        if (request.isForMainFrame) openSubscriptionScreen()
                        return true
                    }
                    return false
                }
                if (!request.isForMainFrame || !request.hasGesture() ||
                    uri.scheme !in setOf("https", "mailto", "tel")
                ) return true
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                return true
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?,
            ): Boolean {
                setChatVisible(false)
                Log.e(TAG, "WebView renderer gone (didCrash=${detail?.didCrash()}); rebuilding WebView")
                val lastUrl = view?.url
                runOnUiThread {
                    if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                        recreateWebView(lastUrl)
                    } else {
                        // Renderer reclaimed while backgrounded (didCrash=false
                        // is the common case): reloading now would just churn —
                        // the OS may kill it again. Leave the dead view in
                        // place and rebuild on next resume.
                        pendingRecreateUrl = lastUrl ?: WEB_URL
                    }
                }
                return true // handled — do NOT let the system kill the app
            }
        }

        val configuredView = webView
        configuredView.setDownloadListener { url, _, disposition, mimeType, _ ->
            if (configuredView == webView && isMessagesPage(webView.url)) {
                chooseChatAttachmentDestination(url, disposition, mimeType)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?,
            ): Boolean {
                if (callback == null) return false
                finishFileSelection(null)
                fileUploadCallback = callback
                val chooserIntent = params?.createIntent()
                    ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                if (params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    chooserIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                try {
                    fileChooserLauncher.launch(chooserIntent)
                } catch (error: ActivityNotFoundException) {
                    Log.w(TAG, "No file chooser is available", error)
                    finishFileSelection(null)
                }
                return true
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?,
            ) {
                if (origin == null || callback == null) return
                if (configuredView != webView) {
                    callback.invoke(origin, false, false)
                    return
                }
                val requestingOrigin = Uri.parse(origin)
                val requestingPage = configuredView.url
                if (!isCurrentTrustedPage(configuredView, requestingOrigin) ||
                    (!isTrackingMap(requestingPage) && !isWeatherLocationPage(requestingPage)) ||
                    SystemClock.elapsedRealtime() >= webLocationPermissionUntil
                ) {
                    callback.invoke(origin, false, false)
                    return
                }
                webLocationPermissionUntil = 0L
                val pageLoad = webPageLoad
                permissionGate.requestForegroundLocation { granted ->
                    val samePage = webPageLoad == pageLoad && isCurrentTrustedPage(configuredView, requestingOrigin) &&
                        configuredView.url == requestingPage
                    callback.invoke(origin, granted && samePage, false)
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                request ?: return
                if (isCurrentTrustedPage(webView, request.origin) &&
                    request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                ) {
                    pendingMediaRequest = request
                    handleMicrophonePermission()
                } else {
                    request.deny()
                }
            }
        }
    }

    // ── URL loading ─────────────────────────────────────────────────────

    private fun loadInitialUrl(intent: Intent?) {
        val deepLink = intent?.getStringExtra("action_url")
        if (!deepLink.isNullOrBlank()) {
            // Deep links (FCM notifications) load in the WebView like any
            // other page; logged-out users get the server's login redirect.
            handleDeepLink(intent)
        } else {
            loadHome()
        }
    }

    private fun hasActiveNetwork(): Boolean =
        getSystemService(ConnectivityManager::class.java)?.activeNetwork != null

    private fun loadHome() {
        if (hasActiveNetwork()) {
            hideOfflineHome()
            webView.loadUrl(HOME_URL)
        } else {
            showOfflineHome()
        }
    }

    /**
     * Shows the native offline Home. [rumblejackNotSaved] replaces the offline message with how to
     * save the game, after it failed to open without a network.
     */
    private fun showOfflineHome(rumblejackNotSaved: Boolean = false) {
        val fallback = offlineHome ?: layoutInflater.inflate(R.layout.offline_home, root, false).also { view ->
            view.findViewById<Button>(R.id.offline_retry).setOnClickListener { loadHome() }
            view.findViewById<Button>(R.id.offline_play_rumblejack).setOnClickListener {
                openedFromOffline = true
                hideOfflineHome()
                if (rumblejackPageLoad == webPageLoad && isRumblejackUrl(webView.url?.let(Uri::parse))) {
                    // Back left the game paused behind this screen: carry on with that run.
                    matchWebFooterColor(webView)
                } else {
                    // Not loadHome(), which refuses without a network: the game's service worker
                    // answers from its saved copy, and a failure returns here with the save hint.
                    webView.loadUrl(RUMBLEJACK_URL)
                }
            }
            root.addView(view)
            offlineHome = view
        }
        familyPoller.setActive(false)
        setSystemBarColor(getColor(R.color.background))
        webView.visibility = View.INVISIBLE
        fallback.visibility = View.VISIBLE
        // Set once visible, so TalkBack reads it out (the message is a polite live region).
        fallback.findViewById<TextView>(R.id.offline_message).setText(
            if (rumblejackNotSaved) R.string.offline_rumblejack_not_saved else R.string.offline_home_message,
        )
    }

    private fun hideOfflineHome() {
        offlineHome?.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }

    private fun handleDeepLink(intent: Intent?) {
        val actionUrl = intent?.getStringExtra("action_url") ?: return
        intent.removeExtra("action_url")
        loadDeepLink(actionUrl)
    }

    private fun loadDeepLink(actionUrl: String) {
        val uri = Uri.parse(if (actionUrl.startsWith("/") && !actionUrl.startsWith("//")) {
            "$WEB_URL$actionUrl"
        } else actionUrl)
        if (isTrustedUrl(uri) && isWebCheckout(uri)) {
            openSubscriptionScreen()
            return
        }

        val target = if (isTrustedUrl(uri)) uri.toString() else WEB_URL
        if (pendingRecreateUrl != null) {
            pendingRecreateUrl = target
        } else if (isMessagesPage(target) && isMessagesPage(webView.url) &&
            uri.host == webView.url?.let(Uri::parse)?.host
        ) {
            val message = uri.getQueryParameter("message")?.takeIf(CHAT_ID::matches)
            if (message == null) {
                webView.loadUrl(target)
                return
            }
            val view = webView
            val page = webPageLoad
            view.evaluateJavascript("window.openChatAlert?.('$message') === true") { result ->
                if (result != "true" && view == webView && page == webPageLoad) view.loadUrl(target)
            }
        } else {
            webView.loadUrl(target)
        }
    }

    private fun isTrustedUrl(uri: Uri?): Boolean =
        uri?.scheme == "https" && uri.host in TRUSTED_HOSTS &&
            uri.encodedUserInfo == null && uri.port in setOf(-1, 443)

    private fun isHomeUrl(uri: Uri?): Boolean =
        isTrustedUrl(uri) && uri?.path in HOME_PATHS

    private fun isRumblejackUrl(uri: Uri?): Boolean =
        isTrustedUrl(uri) && uri?.path in RUMBLEJACK_PATHS

    fun isCurrentTrustedPage(view: WebView, origin: Uri): Boolean {
        if (view != webView || offlineHome?.visibility == View.VISIBLE) return false
        val document = view.url?.let(Uri::parse)
        return isTrustedUrl(document) && isTrustedUrl(origin) && document?.host == origin.host
    }

    fun isTrackingMap(url: String?): Boolean =
        url?.let { Uri.parse(it).let { uri -> isTrustedUrl(uri) && uri.path in MAP_PATHS } } == true

    fun isMessagesPage(url: String?): Boolean =
        url?.let { Uri.parse(it).let { uri -> isTrustedUrl(uri) && uri.path in CHAT_PATHS } } == true

    private fun isChatAttachment(uri: Uri): Boolean =
        isTrustedUrl(uri) && uri.path == CHAT_FILE_PATH && uri.getQueryParameter("download") == "1"

    private fun isWeatherLocationPage(url: String?): Boolean =
        url?.let { Uri.parse(it).let { uri -> isTrustedUrl(uri) && uri.path in WEATHER_LOCATION_PATHS } } == true

    private fun isWebCheckout(uri: Uri): Boolean =
        uri.path == "/upgrade" || uri.path?.startsWith("/upgrade/") == true

    private fun openSubscriptionScreen() {
        startActivity(Intent(this, SubscriptionActivity::class.java))
    }

    // ════════════════════════════════════════════════════════════════════
    //  NON-TRACKING PERMISSION LAUNCHERS
    // ════════════════════════════════════════════════════════════════════

    private fun registerNonTrackingLaunchers() {
        microphoneLauncher = registerForActivityResult(
            ActivityResultContracts.RequestPermission(),
        ) { granted ->
            val request = pendingMediaRequest
            if (granted && request != null) {
                request.grant(request.resources)
            } else {
                request?.deny()
            }
            pendingMediaRequest = null
        }

        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            val data = result.data
            val uris = if (result.resultCode == RESULT_OK && data != null) {
                val photos = data.clipData?.let { clip ->
                    (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }.distinct()
                }.orEmpty()
                if (photos.isNotEmpty()) photos.toTypedArray()
                else WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
            } else {
                null
            }
            finishFileSelection(uris)
        }

        saveChatFileLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val download = chatDownload
            chatDownload = null
            val destination = result.data?.data
            if (result.resultCode != RESULT_OK || download == null || destination == null) return@registerForActivityResult
            val cookie = prefs.sessionToken
            if (cookie == null || prefs.sessionBinding() != download.binding) {
                Toast.makeText(this, R.string.chat_attachment_failed, Toast.LENGTH_SHORT).show()
                return@registerForActivityResult
            }
            lifecycleScope.launch {
                val feedback = try {
                    ApiClient(this@MainActivity).saveChatAttachment(download.url, destination, cookie)
                    R.string.chat_attachment_saved
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    R.string.chat_attachment_failed
                }
                Toast.makeText(this@MainActivity, feedback, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun chooseChatAttachmentDestination(url: String, disposition: String?, mimeType: String?) {
        if (chatDownload != null || !isChatAttachment(Uri.parse(url))) return
        val binding = prefs.sessionBinding() ?: return
        val type = mimeType?.substringBefore(';')?.takeIf { it.contains('/') } ?: "application/octet-stream"
        val encodedName = disposition?.let { UTF8_FILENAME.find(it)?.groupValues?.get(1) }
        val name = (encodedName?.let(Uri::decode) ?: URLUtil.guessFileName(url, disposition, type))
            .map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }
            .joinToString("").trim().take(240).ifBlank { "Attachment" }
        val picker = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            this.type = type
            putExtra(Intent.EXTRA_TITLE, name)
        }
        chatDownload = ChatDownload(url, binding)
        try {
            saveChatFileLauncher.launch(picker)
        } catch (_: ActivityNotFoundException) {
            chatDownload = null
            Toast.makeText(this, R.string.chat_attachment_failed, Toast.LENGTH_SHORT).show()
        }
    }

    private fun finishFileSelection(uris: Array<Uri>?) {
        val callback = fileUploadCallback
        fileUploadCallback = null
        callback?.onReceiveValue(uris)
    }

    private fun handleMicrophonePermission() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED
        ) {
            pendingMediaRequest?.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            pendingMediaRequest = null
        } else {
            microphoneLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    // ════════════════════════════════════════════════════════════════════
    //  COOKIE SYNC & SESSION TOKEN
    // ════════════════════════════════════════════════════════════════════

    private fun syncNativeSession(url: String?) {
        val uri = url?.let(Uri::parse) ?: return
        if (!isTrustedUrl(uri)) return
        val cookie = CookieManager.getInstance().getCookie("https://${uri.host}")
            ?.split(';')?.map(String::trim)?.firstOrNull { it.startsWith("RELATIVES_SESSION=") }
            ?.substringAfter('=')?.takeIf { it.matches(Regex("[A-Za-z0-9,-]{16,256}")) }
        if (prefs.sessionToken != cookie) {
            clearNativeSession()
            prefs.sessionToken = cookie
        }
        if (cookie != null) {
            NetworkClient.setSessionCookie("www.relatives.co.za", "RELATIVES_SESSION", cookie)
        }
    }

    private fun clearNativeSession() {
        if (::webView.isInitialized && isTrackingMap(webView.url) && prefs.sessionToken != null) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('relativesfamilyclear'))", null)
        }
        setChatVisible(false)
        val hadSession = prefs.sessionToken != null
        // Sharing stops with the sign-in. When the same person signs in again on this phone it resumes
        // (FcmRegistrationWorker); anyone else starts with sharing off.
        val sharer = prefs.currentSharer()
        if (hadSession) TrackingService.stop(this)
        prefs.clearSession()
        prefs.rememberSharer(sharer)
        if (hadSession) NotificationHelper.clearChatAlerts(this)
        FcmRegistrationWorker.cancel(this)
        trackingStore.clearFamilyLocations()
        NetworkClient.clearCookies()
        fcmTokenSynced = false
    }

    // ── FCM token registration ──────────────────────────────────────────

    private var fcmTokenSynced = false

    private fun syncFcmToken() {
        if (!GmsSupport.available(this)) return
        val session = prefs.sessionToken ?: return
        if (fcmTokenSynced) return
        fcmTokenSynced = true
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { token ->
                if (prefs.sessionToken == session && !token.isNullOrBlank()) {
                    prefs.fcmToken = token
                    FcmRegistrationWorker.enqueue(this)
                } else if (prefs.sessionToken == session) {
                    fcmTokenSynced = false
                }
            }
            .addOnFailureListener {
                if (prefs.sessionToken == session) fcmTokenSynced = false
            }
    }
}
