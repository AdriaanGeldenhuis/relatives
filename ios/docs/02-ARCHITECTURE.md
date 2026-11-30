# iOS architecture

How the iOS app is put together: project settings, the exact file tree, and the design of each part.
Read [01-ANDROID-PARITY.md](01-ANDROID-PARITY.md) first; this file says *how*, that one says *what*.

Apple and Firebase facts in this file were checked against their documentation on 29 November 2026.
Points that could not be confirmed there are marked "to confirm" and have a test in
[05-TEST-CHECKLIST.md](05-TEST-CHECKLIST.md).

---

## 1. Project settings

| Setting | Value | Why |
|---|---|---|
| Xcode | Current release (27.2 at the time of writing) | Xcode 27 runs only on Apple-silicon Macs with macOS 26.6 or later. Uploads must be built with Xcode 26 or later today, and with the iOS 27 SDK from April 2027 |
| Product name | Relatives | Same as Android `app_name` |
| Bundle identifier | `za.co.relatives.app` | Same as the Android package. The two stores do not share a namespace |
| Version | 1.0.0, build 1 | The map's version check is made platform-aware in server change A4 |
| Minimum iOS | 17.0 | Gives `CLMonitor`, the StoreKit views and the current web view APIs. Only iPhone 8, 8 Plus and X stop at iOS 16 |
| Devices | iPhone only | Matches the phone-only Android app. iPad would need its own screenshots and layout checks |
| Orientation | Portrait | Same as Android |
| Language | Swift, Swift 5 language mode | Swift 6 mode turns many concurrency warnings into errors; move once the app is stable |
| App lifecycle | UIKit with scenes (`AppDelegate` + `SceneDelegate`) | Apps built with the iOS 27 SDK must use the scene-based life cycle or they do not launch. iOS also relaunches the app in the background for location and push; that work starts in `AppDelegate` |
| UI | Code only, no storyboards; SwiftUI for the purchase screen | One web view, one offline view, one purchase screen |
| Dependencies | Swift Package Manager: Firebase 13 (products `FirebaseCore` and `FirebaseMessaging`, from 13.2.0). Nothing else | Firebase 13 needs iOS 15 and Xcode 26.2 or later and is no longer published for CocoaPods. Analytics is not required for messaging |
| Signing | Automatic, one team | |

### Capabilities (Signing & Capabilities tab)

| Capability | Options | Phase |
|---|---|---|
| Background Modes | Location updates, Remote notifications, Background fetch | 4–5 |
| Push Notifications | – | 4 |
| In-App Purchase | – | 7 |
| Associated Domains | `applinks:www.relatives.co.za`, `webcredentials:www.relatives.co.za` | 8 |

Push Notifications and Associated Domains must also be enabled on the App ID. In-App Purchase is on
by default there. Background Modes only writes `UIBackgroundModes` into `Info.plist`.

### `Info.plist` keys

| Key | Value / text | Phase |
|---|---|---|
| `NSLocationWhenInUseUsageDescription` | "Relatives uses your location to show your position to your family, and for directions and local weather." | 2 |
| `NSLocationAlwaysAndWhenInUseUsageDescription` | "Allow Always so your family can see your location, and receive a fresh position when they ask, while Relatives is closed. You can stop sharing at any time." | 5 |
| `NSMotionUsageDescription` | "Relatives uses motion activity to tell walking, driving and standing still apart, so it can save battery while you are not moving." | 5 |
| `NSMicrophoneUsageDescription` | "Relatives uses the microphone to record voice messages and notes, and for voice input." | 1, 8 |
| `NSSpeechRecognitionUsageDescription` | "Relatives turns what you say into text for the voice assistant and voice games." | 1 |
| `NSCameraUsageDescription` | "Relatives uses the camera when you take a photo or video to share with your family." | 1, 8 |
| `NSPhotoLibraryAddUsageDescription` | "Relatives saves an image to your photo library only when you choose to save one, such as a game score card." (the share sheet's Save Image needs it) | 8 |
| `UIBackgroundModes` | `location`, `remote-notification`, `fetch` | 4–5 |
| `BGTaskSchedulerPermittedIdentifiers` | `za.co.relatives.app.refresh` | 5 |
| `CFBundleURLTypes` | scheme `relatives` | 7 |
| `FirebaseAppDelegateProxyEnabled` | `NO` | 4 |
| `WKAppBoundDomains` | `www.relatives.co.za`, `relatives.co.za` | 8 |
| `ITSAppUsesNonExemptEncryption` | `NO` (HTTPS only) | 1 |
| `UISupportedInterfaceOrientations` | Portrait | 1 |
| `UILaunchScreen` | colour `LaunchBackground` (`#F3F2E9`); no storyboard | 1 |

A missing purpose string crashes the app the moment the matching API is touched (camera, motion,
microphone). Apple's licence asks for a clear reason and user benefit shown at the time of the
*Always* location request; the disclosure screen and these strings are that reason. Keep them
specific.

---

## 2. Folder and file tree

Everything lives in `/ios`. Xcode creates the project in Phase 1; the Swift files are then added
phase by phase. The right-hand note names the Android file each one is ported from.

```
ios/
├── README.md
├── PLAN.md
├── docs/
├── .gitignore
├── .htaccess                              deny web access (this folder is deployed with the site)
├── Relatives.xcodeproj/                   created by Xcode
├── Products.storekit                      StoreKit test configuration (Phase 7)
├── Relatives/
│   ├── App/
│   │   ├── AppDelegate.swift              launch, background relaunch, APNs callbacks      RelativesApplication.kt, BootReceiver.kt
│   │   ├── SceneDelegate.swift            window, foreground/background, URL opens
│   │   ├── AppEnvironment.swift           site URL, trusted hosts, page paths, limits       MainActivity companion
│   │   └── AppServices.swift              builds and holds the shared objects
│   ├── Web/
│   │   ├── WebViewController.swift        the one screen                                    MainActivity.kt
│   │   ├── WebViewFactory.swift           configuration, user agent, injected scripts
│   │   ├── NavigationPolicy.swift         trusted hosts, /upgrade, /logout.php, external links
│   │   ├── WebRoutes.swift                isTrackingMap, isMessagesPage, isHomeUrl, …
│   │   ├── SessionCookieSync.swift        cookie → Keychain
│   │   ├── DownloadCoordinator.swift      chat attachments
│   │   ├── SystemBarColor.swift           footer colour behind the status bar
│   │   └── OfflineHomeView.swift          offline screen                                    layout/offline_home.xml
│   ├── Bridge/
│   │   ├── NativeBridge.swift             command router and page rules (BridgeRoute)       TrackingBridge.kt
│   │   ├── BridgeReply.swift              JSON replies, page events, page host contract
│   │   ├── BridgeScripts.swift            the page scripts as string literals               assets/tracking-bridge.js
│   │   └── GeolocationBridge.swift        page geolocation rules
│   ├── Tracking/
│   │   ├── TrackingEngine.swift           state machine                                     TrackingService.kt
│   │   ├── LocationProvider.swift         Core Location: modes, service session, relaunch services
│   │   ├── MotionActivityMonitor.swift    Core Motion                                       ActivityTransitionsReceiver.kt
│   │   ├── PermissionGate.swift           disclosure and permission flow                    PermissionGate.kt
│   │   ├── TrackingPolicy.swift                                                             TrackingPolicy.kt
│   │   ├── TrackingMotion.swift                                                             TrackingMotion.kt
│   │   ├── TrackingClock.swift                                                              TrackingFix.kt (TrackingClock)
│   │   ├── LiveLease.swift                                                                  LiveLease.kt
│   │   ├── UploadReceipts.swift           which fixes a reply settled                       LocationUploadWorker.kt (UploadReceipts)
│   │   ├── JSONValues.swift               server JSON read like Android's text/number/flag  TrackingTransport.kt (helpers)
│   │   ├── PendingTrigger.swift                                                             PendingTrigger.kt
│   │   ├── FamilyWake.swift                                                                 FamilyWake.kt
│   │   ├── FamilyBoundaryMonitor.swift    zones, 20-condition budget (CLMonitor)            FamilyBoundaryMonitor.kt, GeofenceReceiver.kt
│   │   ├── LocationQueue.swift            SQLite queue                                      data/*.kt
│   │   ├── TrackingDebugMenu.swift        shake menu for the 5b upload check (debug only; removed in 5c)
│   │   ├── LocationUploader.swift         batch.php, receipts, check-in                     LocationUploadWorker.kt
│   │   ├── TrackingTransport.swift        tracking API calls                                TrackingTransport.kt
│   │   ├── TrackingStore.swift            family cache for the bridge                       TrackingStore.kt
│   │   ├── BatteryMonitor.swift           normal / low / critical
│   │   └── BackgroundWork.swift           background-task wrappers, refresh task            WorkManager workers
│   ├── Push/
│   │   ├── NotificationPermission.swift   ask, report, open Settings (Phase 2)
│   │   ├── PushManager.swift              APNs + FCM tokens, registration                   FcmRegistrationWorker.kt
│   │   ├── PushRouter.swift               what to do with each push type                    RelativesFirebaseService.kt
│   │   ├── NotificationPresenter.swift    foreground presentation, taps, actions, clearing  NotificationHelper.kt
│   │   └── PushReceipts.swift             receipt.php                                       PushReceiptWorker.kt, ChatNotificationReceiver.kt
│   ├── Billing/
│   │   ├── SubscriptionScreen.swift       SwiftUI purchase screen in a hosting controller   SubscriptionActivity.kt
│   │   ├── StoreManager.swift             StoreKit 2                                        BillingManager.kt
│   │   └── SubscriptionAPI.swift          details.php, start-from-native.php                ApiClient.kt
│   ├── Network/
│   │   ├── PinnedSessionClient.swift      no cookie jar, no redirects                       NetworkClient.kt, ApiClient.kt
│   │   └── Reachability.swift             network path monitor
│   ├── Storage/
│   │   ├── SessionStore.swift             Keychain: session cookie, installation id
│   │   ├── Preferences.swift              everything else                                   PreferencesManager.kt
│   │   └── Fingerprint.swift              Base64(SHA-256)
│   ├── Resources/
│   │   ├── Assets.xcassets                app icon, AccentColor, LaunchBackground
│   │   ├── Localizable.xcstrings          the strings from res/values/strings.xml
│   │   └── PrivacyInfo.xcprivacy
│   ├── Info.plist
│   ├── Relatives.entitlements
│   └── GoogleService-Info.plist           from the Firebase console (Phase 4)
└── RelativesTests/
    ├── LiveLeaseTests.swift               LiveLeaseTest.kt
    ├── StillPhoneRulesTests.swift         StillPhoneRulesTest.kt
    ├── TrackingClockTests.swift           TrackingClockTest.kt
    ├── TrackingMotionTests.swift          TrackingMotionTest.kt
    ├── TrackingReliabilityTests.swift     TrackingReliabilityTest.kt
    ├── NavigationPolicyTests.swift        trusted-URL and route rules
    ├── BridgeRulesTests.swift             which command is allowed on which page
    └── BoundaryGeometryTests.swift        region parsing, polygon distance, 20-condition choice
```

New projects use folders that Xcode keeps in step with the disk, so a Swift file added to
`ios/Relatives/…` by a pull shows up in the target without editing the project file. New targets,
packages, capabilities and build settings still go through Xcode.

The page scripts are Swift string literals in `BridgeScripts.swift`, not `.js` files: Xcode can
treat `.js` files as sources and then never copies them into the app. The tracking bridge script
exists twice in the repo (the Android asset and the literal); `ios/tools/check-bridge-script.py`
checks that they are identical. The scripts were tested under Node before being embedded.

---

## 3. How the parts connect

```
                 ┌────────────────────────── WebViewController ───────────────────────────┐
 page  ⇄  WKWebView  ⇄  NativeBridge ──────────────┐                                       │
                 │        GeolocationBridge        │                                       │
                 │        SessionCookieSync ──► SessionStore (Keychain)                    │
                 └─────────────────────────────────┼───────────────────────────────────────┘
                                                   ▼
 AppDelegate ──► PushManager ──► PushRouter ──► TrackingEngine ──► LocationProvider (Core Location)
   (APNs, relaunch)                 │              │   │   │
                                    │              │   │   └──► MotionActivityMonitor (Core Motion)
                                    ▼              │   └──────► FamilyBoundaryMonitor (zones)
                           NotificationPresenter   └──────────► LocationQueue (SQLite) ──► LocationUploader
                                                                                             │
                              StoreManager ──► SubscriptionAPI ──┐                           ▼
                                                                 └──────────────► PinnedSessionClient ──► server
```

Rules that keep it simple:

- `TrackingEngine` owns all tracking state and runs on the main actor, as the Android service runs
  on its main looper. Network and database work is `async` and comes back to the main actor.
- Nothing but `SessionCookieSync` writes the session. Nothing but `PinnedSessionClient` sends it.
- The web page is the user interface for everything except permissions, the offline screen and the
  purchase screen.

---

## 4. Web view shell

`WebViewFactory` builds one configuration:

- `applicationNameForUserAgent = "Mobile/15E148 RelativesIOS/1"`. This property *replaces* the
  default last token of the user agent (`Mobile/15E148`), so that token is repeated in front.
- Default persistent website data store. The login cookie has a 30-day lifetime, so it is kept
  across restarts (cookies without an expiry are not).
- `allowsInlineMediaPlayback = true`, no media types requiring a tap (Android:
  `mediaPlaybackRequiresUserGesture = false`).
- User scripts at document start, from `BridgeScripts`: the port and the tracking bridge in the
  main frame only, the geolocation shim in every frame (the app answers only the main frame).
- Message handlers `relatives` (bridge) and `relativesGeo` (geolocation shim). Handlers are
  reachable from every frame, so each message is checked for main frame and origin.
- `allowsBackForwardNavigationGestures = true`.
- `isInspectable = true` in debug builds only, so Safari's Web Inspector can attach.

`NavigationPolicy` is a pure function from (URL, main frame?, user tap?, current page) to one of
`allow`, `cancel`, `openExternally`, `openSubscription`, with a side note `clearSession` for
`/logout.php`. It is unit-tested with the same cases as `isTrustedUrl`, `isWebCheckout` and
`shouldOverrideUrlLoading`.

`WebViewController` keeps the per-page counter `pageLoad` (Android `webPageLoad`). Every reply,
permission grant and colour sample captures the counter when it starts and is dropped if the page
changed meanwhile.

Session copy (`SessionCookieSync`): after each finished navigation on a trusted page and on every
return to the foreground, read `RELATIVES_SESSION` for the page's host from the web view's cookie
store. Accept only `[A-Za-z0-9,-]{16,256}`. If it differs from the stored value: clear the native
session, then store the new value. The cookie-store observer is used as an extra trigger only; its
callbacks have a history of being unreliable.

Downloads: in the response policy, a chat attachment (`/messages/api/media.php` with `download=1`)
requested from a chat page becomes a download; every other attachment response is cancelled.
`DownloadCoordinator` saves to a temporary file and presents the Files export sheet.

Service workers: off by default in an app's web view. Phase 8 turns them on with App-Bound Domains
(`WKAppBoundDomains` in `Info.plist` and `limitsNavigationsToAppBoundDomains = true` on the
configuration). That setting also makes the web view refuse top-level navigation to any other
domain, which matches the trusted-host rule. It must be set on the configuration, or script
injection and message handlers stop working once the `Info.plist` key exists.

---

## 5. Bridge

### 5.1 The port (`BridgeScripts.nativePort`)

```js
(function () {
    'use strict';
    if (window.top !== window || window.RelativesNative) return;
    var handlers = window.webkit && window.webkit.messageHandlers;
    var handler = handlers && handlers.relatives;
    if (!handler) return;

    var port = {
        onmessage: null,
        postMessage: function (command) { handler.postMessage(String(command)); }
    };
    Object.defineProperty(window, 'RelativesNative', { value: port });
    // The app answers by calling this with one JSON string, like Android's reply proxy.
    Object.defineProperty(window, '__relativesNativeReply', {
        value: function (json) {
            if (typeof port.onmessage === 'function') port.onmessage({ data: json });
        }
    });
}());
```

The shipped version also returns early on any origin other than the site, as Android installs
its bridge for the site's origins only. Checked under Node with a fake message handler: the
unmodified Android `tracking-bridge.js` builds `window.TrackingBridge` on top of the port, sends
its commands, and receives state, navigation and weather replies; another origin gets no bridge.
It still has to be confirmed inside `WKWebView` on a device.

### 5.2 Receiving a command (`NativeBridge`)

1. Accept only `message.frameInfo.isMainFrame`, an `https` origin on a trusted host, and a web view
   whose current URL is trusted and on the same host (Android `isCurrentTrustedPage`).
2. The body must be a string. Look up the page path and apply the table in
   [01-ANDROID-PARITY.md](01-ANDROID-PARITY.md) section 2.1, in that order.
3. Replies go through `callAsyncJavaScript("window.__relativesNativeReply(payload)", arguments:
   ["payload": json])`, so no JavaScript is built by string concatenation.
4. A reply is dropped when `pageLoad` changed since the command arrived.

### 5.3 Page geolocation (`GeolocationBridge`)

The rules are Android's:

- main frame of the current trusted page only;
- the page is a map page or a Home/Weather page;
- a request may **start** only inside the 5-second window opened by `navigation` or
  `weather_location`; a running watch continues until it is cleared or the page changes;
- needs *While Using the App* location access, asked for at that moment if undecided. This is
  separate from consent to share with the family and does not switch sharing on.

One mechanism on every iOS version. Before iOS 27 the web view offers no way for the app to
decide a page's location request, and it shows its own per-site prompt on top of the system one.
So the geolocation shim replaces `getCurrentPosition`, `watchPosition` and `clearWatch` on
`navigator.geolocation` with versions that post to the `relativesGeo` handler, and the app answers
from Core Location. The web view's own geolocation is never used, so no website prompt appears.
(iOS 27 added a permission method to `WKUIDelegate`; the shim makes it unnecessary.)

Position objects follow the web API: `coords.latitude`, `longitude`, `accuracy`, `altitude`,
`altitudeAccuracy`, `heading`, `speed`, and `timestamp`. Errors use codes 1 (denied), 2
(unavailable) and 3 (timeout), which the pages already handle. A timeout counts from the moment
the app has permission, as the standard says, not from the request. Replies go to the frame that
asked.

---

## 6. Storage

| What | Where | Notes |
|---|---|---|
| Session cookie value | Keychain, accessible after first unlock, this device only | Background uploads run while the phone is locked |
| Installation id (`device_id`) | Keychain, same class | Lowercase UUID, created once |
| Consent: enabled, cookie fingerprint, `consent_scope` | `UserDefaults` | Android keys `tracking_enabled`, `tracking_cookie_hash`, `tracking_scope` |
| Server policy + fingerprint | `UserDefaults` | `tracking_policy`, `tracking_policy_cookie` |
| Push: FCM token, registration fingerprint + time, recipient + fingerprint | `UserDefaults` | `fcm_token`, `fcm_registration`, `fcm_registered_at`, `push_recipient`, `push_cookie_hash` |
| Engine state: last good fix, check-in support, paused notice | `UserDefaults` suite `tracking_state` | Android `relatives_tracking_state` |
| Zones and their registration signature | `UserDefaults` suite `boundaries` | Android `relatives_boundaries` |
| Location queue | SQLite file in Application Support, protection "until first user authentication" | Same columns as the Android `queued_locations` table |
| Family positions cache | Memory only | As on Android |

Keep the Android key names. It makes the two code bases easy to compare.

IDs sent to the server (`device_id`, `consent_scope`, `client_event_id`) are lowercase UUIDs.
`UUID().uuidString` is uppercase in Swift; lowercase it once at creation. The server compares
installation ids as exact bytes.

---

## 7. Networking

One client, `PinnedSessionClient`:

- ephemeral `URLSession`, cookie storage off, redirects refused;
- every request carries `Cookie: RELATIVES_SESSION=<value>` and `Accept: application/json`;
- JSON bodies are `application/json; charset=utf-8`;
- per-call timeout (8 s default; 12 s live pulse; 15 s backlog and urgent retry).

| Call | Request | Reply used |
|---|---|---|
| Policy and live session | `GET /tracking/api/session_status.php` | `data.tracking_policy`, `data.live_session` |
| Upload, live pulse, check-in | `POST /tracking/api/batch.php` `{locations:[…], live_pulse?, check_in?}` | `data.results[]`, `server_settings`, `pending_wake`, `family_live`, `live_session`, `checked_in` |
| Zones | `GET /tracking/api/monitor_regions.php` | `data.regions[]` |
| Pending Wake | `GET /tracking/api/wake_pending.php?device_id=` | `data.request_id`, `expires_at_ms` |
| Wake receipt | `POST /tracking/api/wake_ack.php` `{request_id, device_id, state}` | `data.acquire`, `issued_at_ms`, `server_time_ms`, `remaining_ms` |
| Live "open required" | `POST /tracking/api/live_session.php` `{action:"open_required", session_id, device_id}` | – |
| Push registration | `POST /api/fcm/register.php` `{token, device_type:"ios", installation_id, wake_capability, device_info:{family_live:true}}` | `recipient_user_id` |
| Push receipt / mark read | `POST /api/push/receipt.php` `{receipt, action?}` | status 204 or 404 |
| Subscription details | `GET /api/subscription/details.php` | `status`, `can_manage`, `apple_app_store` |
| Verify purchase | `POST /api/subscription/start-from-native.php` `{platform:"apple_app_store", family_id, product_id, purchase_token}` | `ok`, `status`, `expiry` |
| Chat attachment | `GET /messages/api/media.php?…&download=1` | file |

One location row in `locations[]`:

```json
{
  "client_event_id": "<uuid>", "lat": -26.2041, "lng": 28.0473,
  "accuracy_m": 12.0, "altitude_m": 1500.0, "bearing_deg": 180.0, "speed_mps": 5.2,
  "recorded_at": "2026-11-29 14:30:00", "recorded_at_ms": 1796135400000,
  "wake_request_id": null, "consent_scope": "<uuid>",
  "device_id": "<installation uuid>", "platform": "ios", "app_version": "1.0.0"
}
```

Reply handling is the Android table, unchanged:

| Reply | Action |
|---|---|
| 401 | Signed out: stop sharing, clear the session copy |
| 403 with `error: "location_sharing_disabled"` | Account switched sharing off: store that, stop |
| 200 with `message: "tracking_disabled"` | Family mode off: store `mode: 0`, stop |
| 200 | Apply `server_settings`; handle `pending_wake`; mark each row sent that has a result of `stored`, `duplicate`, `skipped` or `error` matched by index and id; then act on `family_live` |
| 422 to a check-in | Old server: send the fix instead; do not ask again for 24 h |
| anything else, or no connection | Keep the rows, retry |

Core Location reports "unknown" as a negative number (`speed`, `course`, `horizontalAccuracy`).
Send those fields as `null`, never as `-1`.

---

## 8. Tracking engine

### 8.1 Which Core Location APIs

| Job | API | Note |
|---|---|---|
| Position stream in every mode | `CLLocationManager` standard updates (delegate) | Not deprecated. Gives direct control of accuracy and distance filter per mode, which the newer stream API does not |
| Relaunch after iOS ends the app | Significant-location-change and visit monitoring | Not deprecated. Fire after about 500 m, at most every 5 minutes |
| Zones and the idle anchor | `CLMonitor` (iOS 17) | The older `startMonitoring(for:)` region calls are marked deprecated in the iOS 27.3 SDK. The limit is 20 conditions per app either way |
| Keeping *Always* effective | `CLServiceSession` with always-authorization, held while sharing is on (iOS 18 and later) | Apple requires it for *Always* with the newer APIs; whether the delegate API needs it is not documented, so the app holds one regardless |
| Motion | `CMMotionActivityManager` | Updates only arrive while the app is running. It cannot wake the app |

Considered and not chosen for the position stream: `CLLocationUpdate.liveUpdates`. It pauses by
itself when the phone is still, which is kind to the battery, but it offers no accuracy control and
the paused app is suspended, so nothing can check in. Revisit it if Phase 5 measurements show the
delegate stream is the less reliable of the two.

### 8.2 Modes and settings

iOS cannot ask for "a fix every N seconds". The engine picks an accuracy and distance filter per
mode and thins the stream with the gates from `TrackingMotion`.

| Engine state | Desired accuracy | Distance filter | Activity type | Upload gate |
|---|---|---|---|---|
| Idle (still) | 100 m–1 km class (cell/Wi-Fi) | 100 m | other | `idle_interval` (600 s) |
| Moving, on foot | 100 m class | 20 m | fitness | `moving_interval` (30 s) |
| Driving (`driving_accuracy` on, battery normal) | best | none | automotive | `driving_interval` (5 s) |
| Boundary window (40 s) | best | none | – | 4 s |
| Live session | best | none | – | `sample_ms` (5 s); 30 s when battery is critical |
| Battery below 10% | 1 km class | 200 m | – | 300 s floor, no GPS |

For every running state: `allowsBackgroundLocationUpdates = true` (needs the `location` background
mode, or the app crashes) and `pausesLocationUpdatesAutomatically = false`. Both are set from 5d,
which adds the background mode.

As built (5c): a still phone's distance filter means no updates at all, so a one-minute timer
asks for one balanced fix whenever the idle interval is due (the role of Android's check-in alarm),
and the stream counts as the movement detector Android gets from activity recognition (the idle
interval is not shortened to 2 minutes).

`showsBackgroundLocationIndicator` stays off: with *Always* access no blue indicator is shown, as
in other family-location apps. If App Review asks for a visible sign that sharing is active, turn it
on; it is one line.

With Precise Location off, iOS delivers only a handful of positions an hour and monitors no zones.
The engine reports `approximate` and keeps sharing what it gets.

### 8.3 What keeps it running

| App state | What works |
|---|---|
| On screen | Everything |
| In the background, location session active | Uploads, live loop, motion, the check-in rule. This is the normal state while sharing is on. *To confirm in Phase 5:* how often a still phone actually gets to run |
| Suspended or ended by iOS, *Always* granted | iOS relaunches the app in the background for a significant location change, a visit, or a monitored zone. The engine restarts its session from there. A silent push may also wake it, within Apple's ration |
| Ended, *While Using* only | Nothing until the user opens the app. Starting location from the background fails with this access level |
| Swiped away by the user | No silent pushes until the app is opened or the phone restarts. Location relaunch has so far still applied with *Always*, but Apple does not document it |
| After a restart | Nothing before the first unlock. iOS can still launch the app then (a location event): the Keychain, the settings and the queue file cannot be read, so the app clears, writes and concludes nothing, and tries again when the phone is unlocked (`applicationProtectedDataDidBecomeAvailable`) |
| Background App Refresh off, or Low Power Mode | No silent pushes and no refresh tasks. Location relaunch may also stop. `tracking_health` reports this so the settings page can say so |

At every launch, on screen or not, `AppDelegate` creates `LocationProvider` first, which re-creates
the manager, the service session and the monitor at once. Core Location holds a relaunched app's
earlier sessions for only a few seconds. The launch-options location key is deprecated, so the app
does not look at why it was launched; it always restores.

### 8.4 Triggers

| Trigger | Source | Effect (same as Android) |
|---|---|---|
| Movement started | Core Motion activity, idle-anchor exit, significant change, speed/distance on a fix | Idle → moving; near a zone, open the boundary window |
| Driving | Core Motion `automotive`, or speed rule | Driving cadence |
| Still | Core Motion `stationary` held 30 s, or no movement for `max(120 s, 2 × moving interval)` | → idle, set a new idle anchor |
| Zone crossing | `CLMonitor` event | Boundary window: precise fixes for 40 s, first good one sent urgently |
| Check-in due | Each idle location update and a timer while alive; a background refresh task otherwise | One balanced fix, or a position-less `check_in` |
| Wake | `pending_wake` in an upload reply, `wake_pending.php` on reconnect, or a silent push | Acknowledge, capture one fresh fix, upload with `wake_request_id` |
| Live start | `family_live` in any reply, `session_status.php`, or a silent push | Join; live loop |
| Network back | Path monitor | Refresh policy, check pending Wake, drain the queue |

### 8.5 Family zones in a 20-condition budget

`FamilyBoundaryMonitor` keeps the whole zone list from `monitor_regions.php` and uses it for the
distance checks (`nearBoundary`, `within`). For the operating system it registers, in one
`CLMonitor`:

- 1 condition: the idle anchor (200 m around the resting position);
- up to 19 conditions: the zones whose edge is nearest to the last position. A polygon is
  registered as its enclosing circle. Radius is at least 100 m.

The choice is recomputed when the zone list changes, on each significant location change, and
whenever the phone has moved more than half the distance to the farthest registered zone. The
Android "signature" idea is kept: if the chosen set is unchanged, nothing is re-registered.

### 8.6 The clock

`TrackingClock` keeps a pair (server time, monotonic time) from every reply that carries
`server_time_ms`. The monotonic side is `CLOCK_MONOTONIC` (the clock behind `ContinuousClock`),
which keeps counting while the phone sleeps, like Android's `elapsedRealtime`. A fix's capture time
is `server now − (Date() − location.timestamp)`: Core Location stamps fixes with the wall clock
only, so the age is measured on it and placed on the monotonic line. The server rejects capture times more than 10 seconds
in the future and discards fixes older than 7 days.

### 8.7 Battery

`BatteryMonitor` turns battery level into `normal` (20% and above), `low` (below 20%) and
`critical` (below 10%) and re-applies the mode on change. Low Power Mode alone does not slow
tracking, matching Android 1.9.6.

### 8.8 When iOS is about to end the app

`applicationWillTerminate` with sharing switched on schedules the local notification "Location
sharing paused · Tap to resume sharing with your family." It is removed as soon as the engine runs
again. This replaces Android's notice from the check-in alarm.

---

## 9. Push

### 9.1 Registration

1. `registerForRemoteNotifications()` at every launch. It needs no user permission.
2. APNs token → `Messaging.messaging().apnsToken` (method swizzling is off, so this is explicit).
   Firebase cannot produce its own token before it has this one.
3. FCM token → `Preferences.fcmToken` → `POST /api/fcm/register.php` when signed in, unless an
   identical registration is under 24 hours old. Retry with back-off (30 s base, 6 attempts).
4. Re-register whenever `wake_capability` changes: `paused`, `permission` or `silent_ready`.

Firebase has marked registration tokens as deprecated in favour of Firebase installation ids, on
both platforms and in the send API, with no removal date. Android and the server use tokens today,
so the iOS app uses the token calls too (leave `FirebaseMessagingInstallationIdEnabled` unset) and
fits the existing `fcm_tokens` table. Moving all three to installation ids is one later task. Since
Firebase 12.18 the token calls (`token(completion:)`, `messaging(_:didReceiveRegistrationToken:)`)
carry deprecation warnings; those two warnings are expected.

As built: Phase 4 sent `wake_capability: "paused"` and `device_info.family_live: false`; from
Phase 6 the phone sends its real capability and `family_live: true`. The 24-hour fingerprint has
Android's input when `family_live` is true. Without
`GoogleService-Info.plist` in the app, Firebase is not started and push stays off; nothing else
changes.

The alert permission prompt is separate: asked once, while the app is on screen, after the first
sign-in has been registered for push, and from the **Enable** button on
`/profile/notifications.php` (`notifications` command).

### 9.2 What happens to each push

| Push | App on screen | App in the background | App not running |
|---|---|---|---|
| `wake_tracking` (silent) | Capture and upload | Same, if iOS delivers it | Rarely delivered; the request shows "no reply" on the map |
| `family_live_start` (silent) | Join live | Same, if iOS delivers it | Rarely delivered. If it arrives and sharing cannot start: post "Family tracking is live · Open Relatives to join" and report `open_required` |
| New chat message | No banner if the newest messages are on screen; tell the page (`relativesnotification`); post receipt | Banner by iOS | Banner by iOS |
| Other visible alerts | Banner + `relativesnotification` + receipt | Banner | Banner |

iOS draws visible alerts itself; app code runs only when the app is on screen or the alert is
tapped. Every push the app does see is checked against the bound recipient (`recipient_user_id`)
before it acts.

Tap: read `action_url`, resolve it like Android `loadDeepLink`, load it, post the receipt. **Mark as
read** on chat alerts is a notification action without the foreground option: iOS starts the app in
the background, it posts `{receipt, action: "mark_read"}` and removes the alert on 204.

Alerts carry `apns-collapse-id` `relatives-<notification id>`, so a resent alert replaces the
earlier one. When the page reports messages as read, the app looks through the delivered alerts and
removes those whose `message_id` matches (as Android reads its notification extras), so it does not
depend on how iOS names the alert. Chat alerts share the thread id `message`, which groups them like
Android's "Family Chat" summary.

Silent pushes are a bonus, not the mechanism: Apple advises at most two or three an hour per
device. The server therefore rations them (server change B5) and the engine relies on upload
replies first (8.4).

---

## 10. Subscriptions

```
page link /upgrade/…  ──►  NavigationPolicy.openSubscription  ──►  SubscriptionScreen
                                                                        │
            GET details.php  ◄──────────────────────────────────────────┤
            { can_manage, status, apple_app_store: { account_token, product_ids } }
                                                                        │
            StoreKit: products for product_ids  ──►  purchase(options: appAccountToken)
                                                                        │ verified transaction
            POST start-from-native.php { platform, family_id, product_id, purchase_token: transaction id }
                                                                        │ ok
                                          transaction.finish()  ──►  "Subscription active" + Set up family tracking
```

- Not the owner → "The family owner manages this subscription." (as Android).
- Already active → the active state, however it was bought.
- A transaction is finished only after the server answers `ok`. Unfinished transactions are
  retried at launch through `Transaction.updates`, which also covers purchases approved later
  (Ask to Buy).
- **Restore Purchases** re-sends current entitlements to the same endpoint.
- **Manage subscription** opens the system sheet.
- Apple requires the purchase screen to show each plan's name, its duration, the full renewal
  price, a way to restore, and links to the Terms of Use and the Privacy Policy. StoreKit's
  SwiftUI subscription view supplies most of that; a hand-built list works the same way.

`Products.storekit` lets the whole flow run in the simulator without App Store Connect.

---

## 11. Diagnostics

- `os.Logger` with one subsystem (`za.co.relatives.app`) and categories `web`, `bridge`,
  `tracking`, `upload`, `push`, `billing`. Never log the session cookie, tokens or coordinates.
- No analytics or crash SDK. Crash logs come from Xcode Organizer and TestFlight.
- No hidden or debug-only screens in release builds; Apple's guidelines now forbid undocumented
  features. `tracking_health` already reports the engine state to `/tracking/app/settings.php`.

---

## 12. Tests

Ported from Android one for one (plain logic, no device needed):

| Test file | Proves |
|---|---|
| `LiveLeaseTests` | A start push opens a short lease and never extends one; replies join, renew, switch and end; stale answers are ignored; give-up timing; clamping |
| `StillPhoneRulesTests` | Check-in due at 90% of the interval; a coarse fix that overlaps the good position "agrees"; early triggers merge; unchanged zones keep their signature; the server sets the driving pace |
| `TrackingClockTests` | A slow reply does not move a clock that agrees; a clock ahead is pulled back; live fixes stay half a sample apart |
| `TrackingMotionTests` | Drift is not movement; displacement without speed is; driving needs confident speed |
| `TrackingReliabilityTests` | Only matched terminal results acknowledge a row; cadence and battery floors |

New for iOS: `NavigationPolicyTests`, `BridgeRulesTests`, `BoundaryGeometryTests`.

Everything that touches Core Location, push or StoreKit is tested on devices with the checklist in
[05-TEST-CHECKLIST.md](05-TEST-CHECKLIST.md).
