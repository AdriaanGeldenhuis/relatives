# Android → iOS parity map

This is the contract for the iOS app. Every row is a behaviour of the shipped Android app
(version 1.9.6, version code 16, package `za.co.relatives.app`) with the file it lives in, and what
the iOS app does for the same job.

All Android paths are under `App Files/app/src/main/java/za/co/relatives/app/`.

How to read the "iOS" column:

- **Same** means port the logic line for line (it is plain arithmetic or state, not Android API).
- **Different** means iOS reaches the same result another way.
- **Not possible** means iOS has no equivalent. Section 8 collects these.

---

## 1. App shell (`MainActivity.kt`)

| # | Android behaviour | iOS |
|---|---|---|
| 1.1 | One screen: a `WebView` that loads `https://www.relatives.co.za/home/`. | **Same.** One `WKWebView` in `WebViewController`. |
| 1.2 | Trusted hosts are `www.relatives.co.za` and `relatives.co.za`, HTTPS only, no user-info, port 443 or default (`isTrustedUrl`). Untrusted main-frame loads are stopped. | **Same.** Decide in `decidePolicyFor navigationAction`. |
| 1.3 | Links to other hosts open outside the app, and only when they are main-frame, started by a tap, and `https`, `mailto` or `tel`. | **Same**, with `UIApplication.shared.open`. This also covers the Google Calendar sign-in used by Holiday planning, which Google does not allow inside a web view. |
| 1.4 | User agent is the system one plus ` RelativesAndroid/1`. The server and several pages test for `RelativesAndroid/`. | **Different.** `applicationNameForUserAgent = "Mobile/15E148 RelativesIOS/1"` (the property replaces the default last token `Mobile/15E148`, so keep it). The server and pages must learn the `RelativesIOS/` token ([03-SERVER-CHANGES.md](03-SERVER-CHANGES.md), group A). |
| 1.5 | Any `/upgrade` or `/upgrade/...` URL opens the native purchase screen instead of the page. | **Same.** Opens the StoreKit screen. Also handle the `relatives://subscription` link that `admin/plans-public.php` already emits. |
| 1.6 | Navigating to `/logout.php` clears the native session (stops sharing, clears the cookie copy, chat alerts, family cache, push registration state). | **Same.** |
| 1.7 | After every page load, and on resume, the `RELATIVES_SESSION` cookie is copied from the WebView into native storage, accepted only if it matches `[A-Za-z0-9,-]{16,256}`. A changed cookie clears the old native session first. | **Same**, read from `WKHTTPCookieStore`. Stored in the Keychain instead of preferences (section 3). |
| 1.8 | Home page fails to load with a network error → native offline screen with date, clock, message and **Try again**. | **Same**, as a small native view, and for any page: the iOS web view has no error page of its own, so a failed page would stay blank. **Try again** retries the page that failed, and the app retries by itself when the network returns. |
| 1.9 | WebView renderer crash → rebuild the WebView and reload. Three crashes inside 60 seconds → go to Home instead of the crashing page. A crash while in the background is repaired on the next resume. | **Same**, from `webViewWebContentProcessDidTerminate`. |
| 1.10 | The area behind the status and navigation bars takes the colour of the page footer (a small script composites `#globalFooter` over `#f3f2e9`). Icons switch between light and dark by luminance. | **Same** script; set the root view background and status bar style. |
| 1.11 | The WebView is laid out inside the system bars and above the keyboard. | **Different.** Pin the `WKWebView` to the safe area. iOS moves the visual viewport for the keyboard; the chat page already listens to `visualViewport`. Test on a device (see test checklist). |
| 1.12 | Back button goes back in WebView history, then leaves the app. | **Different.** No back button on iPhone. Turn on `allowsBackForwardNavigationGestures` (edge swipe). Pages already carry their own back links. |
| 1.13 | Portrait only. | **Same.** iPhone only, portrait only. |
| 1.14 | File inputs open the Android chooser (multiple files supported). Used by chat attachments, Notes photos and the profile picture. | **Different.** `WKWebView` shows the iOS picker by itself. Needs camera and microphone purpose strings in `Info.plist`. |
| 1.15 | Chat attachment downloads (`/messages/api/media.php?...&download=1`) are only allowed from the chat page. The app asks where to save, then fetches the file itself with the session cookie, and refuses if the signed-in account changed meanwhile. File name comes from `filename*=UTF-8''…`, cleaned of `/`, `\` and control characters, 240 characters at most. | **Different.** `WKDownloadDelegate` saves to a temporary file, then the Files export sheet. Keep the same page rule, name cleaning and account check. |
| 1.16 | Microphone requests from the page are granted only for the trusted site, after the Android permission. Used by Notes voice recording, games and the voice assistant. | **Same**, in `requestMediaCapturePermissionFor`. The voice assistant and two games use the web speech-recognition API; the iOS web view offers it only when the app declares the speech purpose string and the phone has Siri or Dictation on. Test on a device. |
| 1.17 | Page geolocation is granted only on the Tracking map or the Home/Weather pages, only within 5 seconds of the page calling `prepareNavigation()` / `prepareWeatherLocation()`, and only if the page has not changed since. | **Same rules, different mechanism.** The app supplies `navigator.geolocation` itself, answered from Core Location, on every iOS version. The web view's own geolocation (with its extra per-site prompt) is never used ([02-ARCHITECTURE.md](02-ARCHITECTURE.md), section 5.3). |
| 1.18 | On resume: tell the page (`relativesappresume`; on the map also `relativestrackingresume`), re-sync the session, re-register the push token if needed, restart sharing if it should be running, or re-check the family live session. | **Same**, from `sceneDidBecomeActive`. |
| 1.19 | On pause: stop the family poller, pause WebView timers, turn off keep-screen-on. | **Same** where it applies. iOS suspends page timers by itself. |
| 1.20 | Notification tap carries `action_url`; a path is resolved against the site, an untrusted URL falls back to Home. If the chat is already open and the link has `?message=<id>`, the page's `window.openChatAlert(id)` is tried before reloading. | **Same.** |
| 1.21 | While the map holds a live session it can ask the screen to stay on (`keep_screen_on`). Cleared on every page change and on pause. | **Same**, with `isIdleTimerDisabled`. |
| 1.22 | Third-party cookies off, mixed content blocked, file access off, no pop-up windows, media can play without a tap. | **Same** intent. iOS blocks mixed content by default; `window.open` is ignored unless handled. |
| 1.23 | Service workers run in the Android WebView (`/sw.js`, `/home/sw.js`, the map and five games register one), which gives the offline Home page and offline games. | **Different.** Service workers are off in an app's web view unless the app declares App-Bound Domains. Every page already checks before registering, so nothing breaks without them. Turning them on is a Phase 8 step. |
| 1.24 | Page dialogs (`alert`, `confirm`, `prompt`) are shown by the WebView. 24 site files use them, for example "Delete this item?" in Shopping. | **Different.** The iOS web view shows none of them unless the app does, and `confirm()` would always answer no. The app shows them as system alerts, for site pages only. |
| 1.25 | Print buttons (`window.open('')` then `print()`) and in-page exports (`<a download>` of a generated file) are not handled; only chat attachments download. | **Same**: refused. A native print and export bridge could come later. |

---

## 2. Web bridge (`tracking/TrackingBridge.kt`, `assets/tracking-bridge.js`)

The pages never call Android APIs directly. They use two globals:

- `window.RelativesNative` — a message port. Pages call `postMessage('<command>')`; the app answers
  with JSON delivered to `onmessage`.
- `window.TrackingBridge` — a frozen object built by `tracking-bridge.js` on top of that port.

iOS provides the same two globals, so the pages need no bridge changes. The Android script is
embedded in the iOS app unchanged (`Bridge/BridgeScripts.swift`); a small iOS script supplies
`window.RelativesNative`.

### 2.1 Commands the page sends

| Command | Allowed on page | What the app does | Reply |
|---|---|---|---|
| `notifications` | `/profile/notifications.php` | Ask for notification permission, or open settings if already decided | – |
| `notification_settings` | `/profile/notifications.php` | Open the app's notification settings | – |
| `notification_status` | `/profile/notifications.php` | – | `{type, supported, enabled}` |
| `messages_visible` / `messages_hidden` | chat pages | Remember whether the newest messages are on screen | – |
| `messages_read:<id,id,…>` | chat pages | Remove the alerts for those messages. At most 100 ids, each `[1-9][0-9]{0,18}`, whole command ≤ 2014 characters | – |
| `stop` | `/profile/privacy.php`, `/legal/delete-account.php` | Stop sharing | – |
| `weather_location` | any trusted page; succeeds only on Home/Weather paths | Open the 5-second location window | `{type, allowed}` |
| `tracking_health` | `/tracking/app/settings.php` | – | `{type, location, background, geofenceAlerts}` |
| `state` | map pages | – | `{type:"state", mode, remoteWake, cacheAge, family}` |
| `start` | map pages | Disclosure → permissions → start sharing | state |
| `stop` | map pages | Stop sharing | state |
| `refresh_device` | map pages | One fresh fix from this phone now (18-second cool-down) | – |
| `join_live_tracking` | map pages | Join or re-check the family live session | – |
| `keep_screen_on` / `keep_screen_off` | map pages | See 1.21 | – |
| `web_family_polling` | map pages | The page fetches family positions itself; the native poller stands down | – |
| `refresh_tracking_policy` | map pages | Re-read `session_status.php` | later `relativestrackingstate` event |
| `map_visible` / `map_hidden` | map pages | Visibility for the poller | state (visible only) |
| `navigation` | map pages | Open the 5-second location window | `{type, allowed}` |

Map pages are `/tracking/app`, `/tracking/app/` and `/tracking/app/index.php`. Chat pages are
`/messages`, `/messages/` and `/messages/index.php`. A command is ignored unless it comes from the
main frame of a trusted page that is still the page on screen.

### 2.2 `mode` values the page understands

`loading`, `signed_out`, `account_off`, `family_off`, `no_permission`, `notifications_disabled`,
`providers_disabled`, `paused`, `approximate`, `battery_saver`, `enabled`, `disabled`.

iOS mapping:

| Mode | iOS condition |
|---|---|
| `signed_out` | No session cookie copy |
| `account_off` | Policy says `location_sharing` is false |
| `family_off` | Policy `mode` is 0 |
| `no_permission` | Location authorization is not determined, denied or restricted |
| `providers_disabled` | Location Services are switched off for the whole phone |
| `notifications_disabled` | Never sent. iOS needs no notification to share in the background |
| `paused` | Sharing is switched on but the engine is not running in this process |
| `approximate` | Precise Location is off for the app |
| `battery_saver` | Battery below 20% |
| `enabled` | Sharing and running |
| `disabled` | Sharing is off |

### 2.3 Events the app sends to the page

| Event | When |
|---|---|
| `relativesappresume` | App returns to the foreground on a trusted page |
| `relativestrackingresume` | Same, when the page is the map |
| `relativestrackingstate` (detail = mode) | After a policy refresh on the map, and with every `state` reply |
| `relativestrackinghealth` (detail = reply) | Answer to `tracking_health` |
| `relativesnotificationstatus` (detail = reply) | Answer to `notification_status` |
| `relativesnotification` | A push arrived while the app is on screen |
| `relativesfamilyclear` | The native session was cleared while the map is open |

All **Same** on iOS.

---

## 3. Session and local settings (`utils/PreferencesManager.kt`, `network/NetworkClient.kt`)

| # | Android behaviour | iOS |
|---|---|---|
| 3.1 | The cookie value is kept in app preferences so background work can authenticate. | **Different.** Keychain item, readable after first unlock, this device only. Background uploads run while the phone is locked. |
| 3.2 | Native requests never use a cookie jar and never follow redirects; they send `Cookie: RELATIVES_SESSION=<value>` explicitly (`pinnedSessionHttp`). The WebView stays the only owner of the cookie. | **Same.** An ephemeral `URLSession` with cookies off and a delegate that refuses redirects. |
| 3.3 | A stable installation id (random UUID) is created once (`deviceUuid`). The server binds push tokens, Wake targets and live phones to it. | **Same.** Generate once, **lowercase**, and keep it in the Keychain. |
| 3.4 | Consent to share is stored as: enabled flag + a fingerprint of the cookie it was given under + a fresh `consent_scope` UUID. Consent given under one sign-in never applies to another. | **Same.** |
| 3.5 | Fingerprint = Base64 of SHA-256 of the UTF-8 string. | **Same**, with CryptoKit. |
| 3.6 | The last server policy is cached per sign-in. | **Same.** |
| 3.7 | Push registration is remembered for 24 hours as a fingerprint of `cookie:token:capability:family-live`, so an unchanged registration is not re-sent. | **Same.** |
| 3.8 | The push recipient (user id) is bound to the sign-in; pushes for another user are dropped. | **Same** for pushes the app sees. For alerts shown by iOS while the app is not running, the server-side session binding does this job (group B in the server changes). |

---

## 4. Location sharing (`tracking/*.kt`, `data/*.kt`)

### 4.1 Rules that are plain logic — port line for line

| Android file | What it holds | iOS file |
|---|---|---|
| `TrackingMotion.kt` | Movement, driving, interval and live gates | `TrackingMotion.swift` |
| `TrackingPolicy.kt` | Server policy parsing, intervals, battery floors | `TrackingPolicy.swift` |
| `LiveLease.kt` | Family live session lease decisions | `LiveLease.swift` |
| `PendingTrigger.kt` | Merging triggers that arrive before sampling starts | `PendingTrigger.swift` |
| `TrackingFix.kt` → `TrackingClock` | Server-anchored clock | `TrackingClock.swift` |
| `LocationUploadWorker.kt` → `UploadReceipts`, payload, result handling | Upload protocol | `LocationUploader.swift` |
| `FamilyBoundaryMonitor.kt` → region parsing, polygon distance, signature | Zone geometry | `FamilyBoundaryMonitor.swift` |
| `FamilyWake.kt` | Wake request parsing and acknowledgement | `FamilyWake.swift` |
| `QueuedLocationEntity.kt`, `QueuedLocationDao.kt` | Queue table and its nine queries | `LocationQueue.swift` (SQLite) |

The five Android unit-test files (`LiveLeaseTest`, `StillPhoneRulesTest`, `TrackingClockTest`,
`TrackingMotionTest`, `TrackingReliabilityTest`) are ported one for one. If the Swift port passes
them, the rules match.

### 4.2 Behaviour that depends on the operating system

| # | Android behaviour | iOS |
|---|---|---|
| 4.2.1 | A foreground service with a permanent "Sharing your location with family" notification and a **Stop sharing** button keeps tracking alive. | **Different.** No service and no notification. The `location` background mode keeps the app running while a location session is active. Stop sharing stays on the map button and Privacy page. |
| 4.2.2 | Prominent disclosure dialog before any permission prompt, then location, then the tracking notification, then an optional "Allow all the time". | **Different order, same idea.** Disclosure → *While Using the App* → explanation → *Always*. No notification step. Motion & Fitness is asked afterwards. |
| 4.2.3 | "Share while tracking is active" (no background permission) keeps sharing as long as the service lives. | **Similar.** With *While Using* only, iOS keeps sharing in the background if it was started on screen, and shows a blue indicator. It ends when iOS or the user closes the app and cannot restart by itself. |
| 4.2.4 | Two modes, `IDLE` and `MOVING`, plus a driving flag. Movement is detected by Play services activity recognition, an idle geofence of 200 m, the significant-motion sensor, and by speed/distance on each fix. | **Different sensors, same state machine.** Core Motion activity updates, a 200 m region around the resting position, significant-location-change events, and the same speed/distance rule. |
| 4.2.5 | Still phone: a Doze-allowed alarm about every 10 minutes takes one balanced fix. If the fix is coarse and agrees with the last good one, it sends a position-less `check_in` instead. | **Different.** No alarms on iOS. While the app is alive the same check runs on each low-power location update and on a timer. How often iOS really lets a still phone run must be measured in Phase 5; if it is less than every 10–15 minutes, the map's "offline" rule needs an iPhone allowance (server change C5). When iOS has suspended or ended the app, check-ins stop until movement or a background refresh wakes it (section 8). |
| 4.2.6 | Moving: a fix every 30 s (policy). Driving: every 5 s (policy `driving_interval`) with precise GPS. Battery below 20% → at least 15 s driving / 180 s floor; below 10% → 300 s floor, 30 s live, no GPS. | **Same numbers.** iOS cannot set a fix interval, so it picks an accuracy level per mode and thins the fixes with the same gates. |
| 4.2.7 | Family live session: join from a start push, from `family_live` in any upload reply, or from `session_status.php`. While live take a fix every `sample_ms`, upload each at once with `live_pulse`, check in every 15 s, back off 1-2-4-8 s on failure, leave when told or 2 minutes past the lease with no answer. A wake lock keeps the timers running. | **Same protocol.** No wake lock needed while the location session runs. The start push is a silent push, which Apple limits to a few per hour, so on iPhone the usual way in is `family_live` in the next upload reply: within seconds for a moving phone, at the next check-in for a still one (section 8). |
| 4.2.8 | Wake: a `wake_tracking` push asks for one fresh fix inside a 60-second window. The phone acknowledges (`wake_ack.php`), captures (precise for three quarters of the time left, then balanced), uploads with `wake_request_id`. If it cannot start, it reports `open_required`, `paused`, `permission`, `notifications` or `no_fix`. | **Same protocol**, inside the roughly 30 seconds iOS gives a silent push, or picked up from `pending_wake` in an upload reply. `notifications` is never reported. Expect fewer answered Wakes than on Android (section 8). |
| 4.2.9 | Up to 90 family zones are registered as native geofences (enter and exit), never expiring, re-registered only when the list changes or after a reboot. A crossing opens a 40-second precise-GPS window. The server decides whether a crossing happened. | **Different limit.** iOS watches 20 conditions per app (`CLMonitor`). Use 1 for the idle anchor and the 19 nearest zones, re-chosen as the phone moves. Same 40-second window. With Precise Location off, iOS watches no zones at all. |
| 4.2.10 | Near a zone edge (within `max(45, min(120, 1.5 × accuracy))` metres) a moving phone opens the same window without waiting for the OS. | **Same.** |
| 4.2.11 | Fixes are queued in a local database (300 rows at most, 7 days at most) and sent in batches of up to 100, urgent rows first. A row leaves the queue only when the server acknowledges it by index and id. | **Same.** |
| 4.2.12 | WorkManager retries uploads when the network returns, with back-off. | **Different.** A network-path monitor plus retry timers while the app is alive; a background refresh task when it is not. |
| 4.2.13 | After reboot or app update a boot receiver restarts sharing, or the check-in alarm shows "Location sharing paused · Tap to resume". | **Different.** Nothing runs at boot. With *Always*, iOS relaunches the app on the next significant movement or zone crossing after the phone has been unlocked once. A local "Location sharing paused" notice is scheduled when the app is being closed. |
| 4.2.14 | Without Play services (Huawei) the platform location manager is used. | Not applicable. |
| 4.2.15 | The upload reply or `session_status.php` can switch sharing off (`401` → signed out, `403 location_sharing_disabled`, `tracking_disabled`, policy `mode` 0). | **Same.** |
| 4.2.16 | Server time is tracked from replies so capture times do not depend on the phone's clock. | **Same idea.** iOS location timestamps are wall-clock dates, so the capture time is "server now minus the age of the fix". |

---

## 5. Push (`services/*.kt`, `utils/NotificationHelper.kt`)

| # | Android behaviour | iOS |
|---|---|---|
| 5.1 | All pushes are FCM data messages. The app builds every notification itself. | **Different.** Visible alerts must carry an APNs alert so iOS can show them when the app is not running. Silent pushes must be marked as background pushes. Both are server changes (group B). |
| 5.2 | The FCM token is registered at `/api/fcm/register.php` with `device_type`, `installation_id`, `wake_capability` and `device_info.family_live`. Retried with back-off; skipped while an identical registration is under 24 hours old. | **Same**, with `device_type: "ios"`. |
| 5.3 | `wake_capability` is `paused`, `permission`, `notifications` or `silent_ready`, re-sent whenever it changes. | **Same**, without `notifications`. |
| 5.4 | Push types: `wake_tracking`, `family_live_start`, and visible types `message`, `shopping`, `calendar`, `schedule`, `tracking`, `weather`, `note`, `system`. A `tracking` push without `location_alert=1` is dropped. | **Same types.** The server already never sends the dropped kind (the outbox always sets `location_alert`; the legacy path skips tracking), so nothing extra is needed. |
| 5.5 | Three notification channel families (alerts, location alerts, chat), each with normal / sound-only / vibrate-only / silent variants chosen by the push's `silent` and `vibrate` flags. | **Different.** iOS has no channels. Sound follows the push (`silent=1` → no sound). Vibrate-only is a phone setting and cannot be chosen per alert. |
| 5.6 | Chat alerts and location alerts hide their text on the lock screen. | **Different.** The server already sends neutral text ("New message", category names), and iOS has its own Show Previews setting. |
| 5.7 | Chat alerts group under "Family Chat" and carry a **Mark as read** button that works without opening the app (`/api/push/receipt.php` with `action: mark_read`). | **Same**, with a notification category and `thread-id`. |
| 5.8 | A new-message push is not shown while the newest messages are on screen; the page is told to refresh instead. | **Same**, in `willPresent`. |
| 5.9 | When the page reports messages as read, their alerts are removed. | **Same**, while the app is running. |
| 5.10 | A delivery receipt is posted for every shown alert (`/api/push/receipt.php`). | **Partly.** Sent when the alert arrives while the app is on screen, and when it is tapped. iOS shows an alert without running the app when it is in the background or closed, so no receipt then, unless the optional notification service extension is built. |
| 5.11 | Alerts with a `notification_id` replace an earlier alert with the same id. | **Same**, with `apns-collapse-id`. |
| 5.12 | A live-start push that cannot start sharing shows "Family tracking is live · Open Relatives to join" for up to 5 minutes and reports `open_required`. | **Same**, as a local notification. |
| 5.13 | Signing out removes chat alerts and the push binding. | **Same.** |

---

## 6. Subscriptions (`billing/BillingManager.kt`, `ui/SubscriptionActivity.kt`, `network/ApiClient.kt`)

| # | Android behaviour | iOS |
|---|---|---|
| 6.1 | Native screen with the three monthly plans `relatives.starter.monthly`, `relatives.family.monthly`, `relatives.big.monthly`, prices from the store. | **Same**, with StoreKit 2. Same product ids are created in App Store Connect. |
| 6.2 | `GET /api/subscription/details.php` gives the family status, whether this user may manage it (owner only), the server-issued account id and the product ids on sale. | **Same endpoint**, extended with an `apple_app_store` block (group C). |
| 6.3 | The purchase is tagged with the server-issued account id, so a purchase can only activate the family it was made for. | **Same**, with StoreKit's `appAccountToken` (must be a UUID). |
| 6.4 | After purchase: `POST /api/subscription/start-from-native.php` with platform, family, product and purchase token. The server verifies with the store, activates, and the purchase is acknowledged only after that. | **Same flow.** The server verifies with the App Store Server API; the app finishes the transaction only after the server says yes. |
| 6.5 | Restore Purchases, a link to manage subscriptions in the store, and a link to the privacy policy. | **Same**, plus a Terms link, which Apple requires. |
| 6.6 | When the family is already active, the screen offers **Set up family tracking**. | **Same.** |
| 6.7 | A scheduled job (`cron/reconcile-google-play.php`) re-checks renewals and expiry hourly. | **Different.** Apple pushes changes to a server URL; a similar hourly job is the safety net (group C). |

---

## 7. Constants to copy exactly

| Constant | Value | Android source |
|---|---|---|
| Site | `https://www.relatives.co.za` | `MainActivity` |
| Session cookie | `RELATIVES_SESSION`, value `[A-Za-z0-9,-]{16,256}` | `MainActivity` |
| Page location window | 5 000 ms | `MainActivity` |
| Renderer crash loop | 3 crashes in 60 s | `MainActivity` |
| Idle anchor radius | 200 m | `TrackingService` |
| Wake cool-down | 18 s | `TrackingService` |
| Wake capture budget | 25 s, precise target `min(40, min_accuracy_m)` m | `TrackingService` |
| "Good" fix accuracy | `min(60, min_accuracy_m)` m | `TrackingService` |
| Boundary window / probe spacing / capture budget | 40 s / 25 s / 20 s, 4 s fixes | `TrackingService` |
| Near-zone distance, probe spacing | 300 m; 5 min (precise), 2 min (coarse) | `TrackingService` |
| Idle after no movement | `max(120 s, 2 × moving interval)`; still debounce 30 s | `TrackingService`, `TrackingMotion` |
| Offline fix spacing | 30 s | `TrackingService` |
| Live: batch, empty pulse, backlog | 30 rows, 15 s, every 10 s | `TrackingService` |
| Live: request timeouts | 12 s pulse, 15 s backlog | `TrackingService` |
| Live lease | provisional 45 s; give up 120 s past lease (30 s if unconfirmed); `remaining_ms` ≤ 75 s; `sample_ms` 2–30 s | `LiveLease` |
| Stale fix | older than 120 s is ignored | `TrackingMotion` |
| Upload accuracy limit | 2 000 m | `TrackingMotion` |
| Interval gate / live gate | 90% of the interval / half a sample | `TrackingMotion` |
| Driving | speed − uncertainty ≥ 4 m/s, accuracy ≤ 60 m | `TrackingMotion` |
| Movement | speed − uncertainty ≥ 1 m/s, or moved ≥ `max(35, sum of accuracies)` m, accuracy ≤ 100 m | `TrackingMotion` |
| Policy defaults | moving 30 s (15–600), idle 600 s (300–3600), accuracy 100 m (10–500), driving 8 s when the server sends none (3–30) | `TrackingPolicy` |
| Battery floors | below 20%: 180 s, driving ≥ 15 s; below 10%: 300 s, live 30 s | `TrackingPolicy`, `TrackingService` |
| Zone edge window | `max(45, min(120, 1.5 × accuracy))` m | `FamilyBoundaryMonitor` |
| Zone list refresh | 3 min after success, 30 s after failure | `FamilyBoundaryMonitor` |
| Queue | 300 rows, 7 days, batches of 100 | `QueuedLocationDao`, `LocationUploadWorker` |
| Check-in refused by an old server | not asked again for 24 h | `TrackingService` |
| Push registration memory | 24 h | `PreferencesManager` |
| Family poll (only when the page does not poll; the current map polls itself, so iOS has no poller) | 15 s | `FamilyPoller` |

---

## 8. What iOS cannot match, and what the user will notice

Say these plainly in the help pages, so nobody expects Android behaviour from an iPhone. The Apple
rules behind them were checked against Apple's documentation on 29 November 2026.

1. **No scheduled wake-ups.** Android's 10-minute alarm has no iOS twin. Background refresh runs
   when iOS chooses, sometimes never. The app keeps itself alive with a low-power location session
   and checks in from there. If iOS ends the app, a still iPhone stays quiet until it moves about
   500 m, crosses a watched zone, or is opened.
2. **Silent pushes are rationed.** Apple's guidance is no more than two or three background pushes
   an hour to a device, delivery is not guaranteed, only the newest is kept, and they stop when
   Background App Refresh is off, which Low Power Mode does automatically. So Wake and live-start
   cannot depend on the push. A moving iPhone uploads every few seconds and learns of a Wake or a
   live session from the reply. A still iPhone learns of it at its next check-in, or sooner if a
   push gets through. Its last position is still right, because it has not moved.
3. **Swiping the app away stops silent pushes** until the app is opened again or the phone
   restarts. With *Always* access iOS still relaunches the app for a significant move, a visit or a
   zone crossing, but Apple does not document this exception and has changed it before.
4. **20 zones, not 90.** Families with more zones get the 19 nearest watched by the phone. The
   server still checks every uploaded fix against all zones, so crossings are still detected, only
   later when the phone was not already sampling.
5. **Precise Location off means no zone watching** and only a handful of positions an hour.
6. **iOS asks the user, now and then, whether Relatives may keep using location in the
   background.** Choosing anything but *Always Allow* ends background sharing.
7. **No vibrate-only alerts and no per-category sound switches** in the phone's settings. The
   in-app notification preferences still control sound.
8. **No delivery receipt for an alert shown while the app is in the background or closed**, unless
   the optional extension is added. The "Received on this device" line on the notification settings
   page will then read "Accepted by provider" more often than on Android.
9. **The first fix after a reboot waits for the first unlock.**

Two things can close most of gap 2 later: Apple's location push extension, built for apps where
people share their location with others they approve (Phase 10), and tuning from the numbers
measured in Phase 6.

One thing iOS does better: it needs no permanent notification to share in the background.
