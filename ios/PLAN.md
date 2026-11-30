# Relatives for iPhone — build plan

This is the step-by-step plan to build the iOS app in Xcode and get it onto the App Store. It is
based on a full read of the Android app (`App Files`, version 1.9.6) and of the PHP server it talks
to. Apple's and Firebase's current rules were checked against their own pages on 29 November 2026.

Detail lives in five reference files. This file is the order of work.

| File | Use it for |
|---|---|
| [docs/01-ANDROID-PARITY.md](docs/01-ANDROID-PARITY.md) | What the Android app does, feature by feature, and the iOS answer to each |
| [docs/02-ARCHITECTURE.md](docs/02-ARCHITECTURE.md) | Xcode settings, the exact file tree, and how each part is designed |
| [docs/03-SERVER-CHANGES.md](docs/03-SERVER-CHANGES.md) | Every PHP, SQL and page change the iOS app needs, with file and line |
| [docs/04-APP-STORE.md](docs/04-APP-STORE.md) | Apple accounts, keys, store listing, privacy answers, review |
| [docs/05-TEST-CHECKLIST.md](docs/05-TEST-CHECKLIST.md) | What to test in each phase |
| [docs/06-TESTFLIGHT.md](docs/06-TESTFLIGHT.md) | Archiving, uploading and installing a TestFlight build |

---

## 1. What we are building

The same kind of app as Android: a native shell around `https://www.relatives.co.za`, plus the
native parts a web page cannot do.

| Part | Android today | iOS |
|---|---|---|
| Screen | `WebView` | `WKWebView` |
| Page ↔ app bridge | `window.RelativesNative` + `window.TrackingBridge` | The same two globals, so the pages work unchanged |
| Background location sharing | Foreground service | Core Location background session |
| Push | Firebase data messages | Firebase over Apple Push (APNs) |
| Subscriptions | Google Play Billing | StoreKit 2 (App Store in-app purchase) |

Three facts shape the plan:

1. **The pages need almost no changes.** They talk to the app through one small JavaScript
   contract. iOS reproduces that contract. The Android bridge script was run unchanged on top of a
   small iOS shim to confirm this (under Node; to be confirmed in the real web view in Phase 2).
2. **The server needs changes.** It checks for the literal word `android` in about twenty places:
   device registration, Wake, live sessions, location quality, push payloads, the upgrade pages.
   Until those change, an iPhone can browse the site but cannot be woken, invited to a live session
   or sent a correct push. All of it is listed in the server-changes file.
3. **iOS will not behave exactly like Android in the background.** There are no scheduled
   wake-ups, Apple rations silent pushes to a few an hour, and the phone watches 20 zones, not 90.
   The app keeps itself alive with a low-power location session and learns of Wake requests and
   live sessions from its own upload replies. A moving iPhone will feel like Android. A still one
   will answer more slowly. Section 8 of the parity file lists what a user may notice.

---

## 2. Decisions

Made in this plan. Say so if you want any of them changed before Phase 1.

| # | Decision | Chosen | Alternative |
|---|---|---|---|
| 1 | Bundle identifier | `za.co.relatives.app` (same as Android) | – |
| 2 | Minimum iOS | 17.0 | 16: more old phones (iPhone 8, X), but older location and purchase APIs and more code |
| 3 | Devices | iPhone only, portrait | Add iPad later |
| 4 | Plans sold | The three monthly plans Android sells | Add the yearly plans that already exist in the `plans` table |
| 5 | First version | 1.0.0 | – |
| 6 | Third-party code | Firebase Messaging only | – |
| 7 | Sign in with Apple | Not needed: the site has email and password sign-in only | – |
| 8 | Wake and live-start on iPhone | Upload replies first, rationed silent pushes second; measure in Phase 6 | Add Apple's location push extension straight away (Phase 10) |

Needed from you (none of these block Phase 1):

- **Which Mac.** Xcode 27 needs an Apple-silicon Mac on macOS 26.6 or later. On an older Mac,
  check which Xcode it can run: Apple accepts builds from Xcode 26 until April 2027, then requires
  the iOS 27 SDK.
- **Apple Developer account type:** personal, or in the company's name. The company route needs a
  D-U-N-S number and takes longer, but suits an app that handles family location (App Store file,
  section 1).
- **App Store prices** for the three plans. The `plans` table says R109, R149 and R199 a month.
- **A second name** for the store listing in case "Relatives" is taken.

---

## 3. Phases at a glance

| Phase | What | Server work | Size | Needs |
|---|---|---|---|---|
| 0 | Accounts, keys, identifiers | – | Small, but calendar time | – |
| 1 | Xcode project and web shell | Group A (iOS user agent) | Medium | 0 |
| 2 | Page ↔ app bridge, page location | – | Small | 1 |
| 3 | First TestFlight build | – | Small | 2 |
| 4 | Push notifications | Group B | Medium | 2 |
| 5 | Location sharing | Group C | Large | 2 |
| 6 | Wake and family live | (Groups B and C deployed) | Medium | 4, 5 |
| 7 | Subscriptions | Group D | Medium | 2 |
| 8 | Polish: links, AutoFill, service workers, icon, accessibility, privacy manifest | Groups E, F | Small | 1 |
| 9 | Device testing, App Review, release | – | Medium, calendar time | all |
| 10 | Follow-ups | – | – | 9 |

Phases 4, 5 and 7 are independent of each other after Phase 2. Server groups can be built and
deployed ahead of the app phase that needs them; each is safe for Android and the website.

**How each phase is delivered.** Swift only compiles on a Mac, and this plan was written from a
Linux session. So each phase works like this: the complete Swift files for the phase are written
into `ios/Relatives/…` in this repository. Every push that touches `ios/` is built and unit-tested
on a GitHub macOS runner (`.github/workflows/ios.yml`, repository → Actions → "iOS build and
tests"), so compiler errors are found and fixed before you pull. You then pull, open the project in
Xcode (new files in the folder appear by themselves), run the app and the phase's checks, and
report anything that misbehaves. Commit after each green phase.

---

## Phase 0 — Before you open Xcode

Start now. Apple's steps take days, not hours.

Apple
- [ ] Enrol in the Apple Developer Program (developer.apple.com; 99 USD a year). Turn on two-factor authentication for the Apple ID first.
- [ ] In App Store Connect: sign the Paid Apps Agreement and complete the banking and tax forms. Products do not load, and purchases do not work in review, until it is active.
- [ ] Note the **Team ID** (Membership details).
- [ ] Identifiers → register App ID `za.co.relatives.app`; enable Push Notifications and Associated Domains (In-App Purchase is already on).
- [ ] Keys → create an **APNs key** (`.p8`) for both sandbox and production. Download it once; note the Key ID.
- [ ] App Store Connect → Users and Access → Integrations → In-App Purchase → create a key (`.p8`); note the Key ID and Issuer ID. This is for the server (Phase 7).
- [ ] App Store Connect → Apps → New App: iOS, name, primary language English, bundle id, SKU `relatives-ios`.
- [ ] App Store Connect → Users and Access → Sandbox → create two sandbox tester accounts.

Firebase
- [ ] Firebase console → project `relatives-6f029` (the one Android uses) → Add app → iOS, bundle id `za.co.relatives.app` (it cannot be changed later). Download `GoogleService-Info.plist`.
- [ ] Project settings → Cloud Messaging → APNs authentication key → upload the key with its Key ID and your Team ID.

Mac
- [ ] Install the current Xcode (27.2 at the time of writing) and open it once to install the iOS platform.
- [ ] Sign in to Xcode with the Apple ID (Settings → Accounts).
- [ ] Have at least one iPhone on iOS 17 or later with a cable. Two are needed from Phase 6.

Repository
- [x] `/ios` exists and is blocked from the web (`ios/.htaccess`, and the root `.htaccess` rule that already protects `App Files`).
- [ ] Recommended: add `--exclude='/ios/'` to the `rsync` in `.github/workflows/main.yml`, next to `--exclude='/docs/'`, so the iOS sources are never copied to the web server at all.
- [ ] Never commit `.p8` files. `ios/.gitignore` already ignores them. The server-side key goes above `public_html`, beside `firebase-service-account.json`.

Done when: you can sign a blank app onto your own iPhone from Xcode.

---

## Phase 1 — Xcode project and web shell

Goal: the app opens the site, keeps you signed in, and handles files, downloads, external links,
offline and crashes the way Android does. No bridge yet.

Server first: Group A1–A4 (recognise `RelativesIOS/`), so `/upgrade/` redirects from the start.

The project is in the repository (`ios/Relatives.xcodeproj`), generated with the settings from
the architecture file: bundle id `za.co.relatives.app`, iOS 17.0, iPhone only, portrait, scenes,
no storyboard (the launch screen is a plain `#F3F2E9` colour set in `Info.plist`), Swift 5 language
mode, and a shared scheme. Its folders are kept in step with the disk, so files added later by a
pull appear without editing the project.

Open and run (see `ios/README.md` for the details)
1. Pull, then open `ios/Relatives.xcodeproj` in Xcode.
2. Target **Relatives** → Signing & Capabilities → Team: yours (do the same for **RelativesTests**). Xcode writes your Team ID into the project; commit that change.
3. Pick an iPhone simulator and press Run. Then Product → Test.
4. Report any build error exactly as Xcode prints it.

The code (files from the tree in the architecture file)
- `App/`: `AppDelegate`, `SceneDelegate`, `AppEnvironment`, `AppServices`
- `Web/`: all eight files
- `Storage/`: `SessionStore`, `Preferences`, `Fingerprint`
- `Network/`: `PinnedSessionClient`, `Reachability`
- `Resources/`: app icon (from `App Files/app/src/main/ic_launcher-playstore.png`), launch screen with background `#F3F2E9`, `Localizable.xcstrings`
- `RelativesTests/NavigationPolicyTests`

Behaviour to port: rows 1.1–1.16, 1.20–1.22 and 1.24 of the parity file.

Also in Phase 1, because the first upload in Phase 3 needs them: `Resources/PrivacyInfo.xcprivacy`
and `ITSAppUsesNonExemptEncryption` in `Info.plist`.

Done when: every box under "Phase 1 — Shell" in the test checklist is ticked on a real iPhone.

---

## Phase 2 — Bridge and page location

Goal: the pages find `window.TrackingBridge` and `window.RelativesNative` and get correct answers.
Sharing itself is still a stub that answers `disabled`.

Added
- `Bridge/BridgeScripts.swift`: the page scripts as Swift string literals (the port, an exact copy of `App Files/app/src/main/assets/tracking-bridge.js`, the geolocation shim). `ios/tools/check-bridge-script.py` checks the copy
- `Bridge/`: `NativeBridge` (with the routing table `BridgeRoute`), `BridgeReply`, `GeolocationBridge`
- `Tracking/TrackingStore` (family cache) and a stub `TrackingEngine` with `mode`, `start`, `stop`
- `Tracking/PermissionGate` with the foreground-location request only
- `Push/NotificationPermission`: the notification permission for the settings page (asks, reports, opens Settings)
- `RelativesTests/BridgeRulesTests`

Page location uses one mechanism on every iOS version: the app supplies `navigator.geolocation` and
answers from Core Location (architecture 5.3). No family poller is needed: the map fetches family
positions itself because the bridge offers `claimFamilyPolling`.

While sharing is not built yet, **Enable live location** on the map says that sharing from iPhone
comes in a later test version.

Behaviour to port: rows 1.17–1.19 and all of section 2 of the parity file.

Done when: "Phase 2 — Bridge" in the test checklist is ticked. In particular, a command sent from
the wrong page does nothing, and granting location for directions leaves family sharing off.

---

## Phase 3 — First TestFlight build

Goal: prove the signing, upload and install path early, with a build that is only a shell.

Step by step, with troubleshooting and the "What to Test" text: [docs/06-TESTFLIGHT.md](docs/06-TESTFLIGHT.md).

1. The GitHub "iOS build and tests" run for the commit is green.
2. Target → General: Version 1.0.0, Build 1.
3. Destination **Any iOS Device (arm64)** → Product → Archive.
4. Organizer → Distribute App → **TestFlight Internal Only** → Upload. (`ITSAppUsesNonExemptEncryption` = `NO` is already in `Info.plist`, so there is no export compliance question.)
5. App Store Connect → TestFlight → internal group with yourself; install with the TestFlight app.

Done when: the build installs from TestFlight, signs in, and passes the Phase 1 and 2 checks. Raise the build number for every later upload.

---

## Phase 4 — Push notifications

Goal: every alert Android shows arrives on iPhone, taps open the right page, and the server can
register the phone.

**Status: code in place.** The Swift code, the project changes and server group B are in the
repository. What is left is on your side: the Firebase file, deploying the server, and the checks.

Server first: Group B, deployed and checked with its test list. Check both new payload shapes with
Firebase's `validate_only` before the first real send (server checklist, "Push").

Already done in the project (nothing to click)
- Swift package `https://github.com/firebase/firebase-ios-sdk`, version 13.2.0 up to the next major, products **FirebaseCore** and **FirebaseMessaging**.
- Push Notifications: `Relatives/Relatives.entitlements` (`aps-environment`), set as the target's entitlements file. Xcode switches it to production when it signs an upload.
- Background Modes → Remote notifications (`UIBackgroundModes` in `Info.plist`).
- `Info.plist`: `FirebaseAppDelegateProxyEnabled` = `NO`.

Your steps
1. Phase 0 Firebase items: the iOS app in project `relatives-6f029`, and the APNs key uploaded under Cloud Messaging.
2. Download `GoogleService-Info.plist` and put it in `ios/Relatives/` (Finder is enough: the folder is synchronised). Commit it, as `google-services.json` is for Android. Without it the app runs, but push stays off and the notification settings page says notifications are not available.
3. Open the project. Xcode fetches the Firebase package the first time (File → Packages → Resolve Package Versions if it does not). Commit the `Package.resolved` it writes under `Relatives.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/`, so every build uses the same versions.
4. Signing & Capabilities should now list Push Notifications and Background Modes. With automatic signing Xcode turns Push on for the App ID.
5. Deploy server group B (merge to `main`), then run "Phase 4 — Push" in the test checklist on a real iPhone. The simulator receives pushes too, but test on a phone.

Added
- `Push/`: `PushManager` (APNs and FCM tokens, registration with back-off), `PushRouter` (the rules for each push), `NotificationPresenter` (alerts on screen, taps, **Mark as read**, removing read chat alerts), `PushReceipts` (`receipt.php`)
- `AppDelegate`: APNs token and background-push callbacks
- Bridge: real answers for `notification_status` (`supported` is false without the Firebase file) and `messages_read:`; `notifications`, `notification_settings`, `messages_visible` and `messages_hidden` were already live
- After the first sign-in has registered the phone, the app asks once for notification permission
- `shared/js/push-settings.js`: iPhone wording on the settings page (part of A5)

Behaviour to port: section 5 of the parity file. In this phase `wake_tracking` and
`family_live_start` were received and logged only; Phase 6 acts on them, and the phone now
registers its real `wake_capability` and `family_live: true`.

Done when: "Phase 4 — Push" in the test checklist is ticked, including the Android regression line.

---

## Phase 5 — Location sharing

Goal: an iPhone shares its position with the family with the app in the background, at the same
cadence and under the same rules as Android.

This is the largest phase. Build it in four steps and test each before the next.

Server first: Group C1–C4 (**done**, in the repository with 5a; deploy before installing a 5c build).

Step 5a — rules (no device needed) — **done**
- `Tracking/`: `TrackingPolicy`, `TrackingMotion`, `TrackingClock`, `LiveLease`, `PendingTrigger`, geometry part of `FamilyBoundaryMonitor`; also `UploadReceipts` (the upload-reply rule the reliability test covers) and `JSONValues` (reads server JSON the way Android's `text`/`number`/`flag` do)
- All five ported test files and `BoundaryGeometryTests`
- Done when: Product → Test is green (the GitHub build runs the same tests).
- iOS differences: capture times are milliseconds on `CLOCK_MONOTONIC` instead of Android's nanoseconds, "none yet" is `nil` instead of `Long.MIN_VALUE`, and the zone signature takes a boot identifier instead of Android's boot count.

Step 5b — queue and upload — **code in place**
- `Tracking/`: `LocationQueue` (SQLite, the Android table and queries), `TrackingTransport`, `LocationUploader` (the one sender: receipts, policy, clock, 401/403/`tracking_disabled`, check-in)
- `Preferences`: tracking consent bound to the sign-in, the saved policy, the clock anchor; `TrackingEngine` applies the server's answers
- The "debug button" is a shake menu in debug builds (`Tracking/TrackingDebugMenu.swift`): shake the phone on any page (simulator: Device → Shake)
- Done when: a hand-made fix queued from the shake menu appears on the family map, and a second upload of the same row comes back `duplicate` (test checklist, "Step 5b").

Step 5c — sharing in the foreground — **code in place**
- `Tracking/`: `LocationProvider`, full `PermissionGate`, `BatteryMonitor`, the engine's idle/moving/driving modes
- Bridge: real `start`, `stop`, `state`, `refresh_device`, `tracking_health`, `refresh_tracking_policy`
- `Info.plist`: the two location strings and the motion string
- Done when: with the app open, a simulated drive draws on another member's map and **Stop sharing** stops it at once.
- As built: the engine (`TrackingEngine`) is the Android service's foreground logic: per-state stream settings, the movement, driving and interval gates, the first-fix rule, urgent sends, the routine drain with back-off, check-ins (a one-minute timer stands in for Android's alarm), the zone window near family zones (zones downloaded from `monitor_regions.php`), **Refresh** for this phone, policy changes and sign-out. Sharing that is on resumes at launch and on return to the app. The 5b shake menu is gone.
- The background came in 5d and Wake/live in Phase 6. Until Phase 6 the phone registered `wake_capability: "paused"`; it now registers its real capability.

Step 5d — the background — **code in place**
- Signing & Capabilities → Background Modes → **Location updates** and **Background fetch** (already in `Info.plist`, with the refresh task identifier `za.co.relatives.app.refresh`; nothing to click)
- `Tracking/`: `MotionActivityMonitor`, the `CLMonitor` part of `FamilyBoundaryMonitor`, `BackgroundWork`; the always-authorization service session; significant-change and visit monitoring; restore-at-launch in `AppDelegate`; the check-in rule; the "paused" notice
- Done when: "Phase 5 — Location sharing" in the test checklist is ticked, including the Survival block on a real phone carried for a day.
- As built: the stream keeps running in the background (`allowsBackgroundLocationUpdates`), so the one-minute check-in timer and uploads go on while the phone is in a pocket. Core Motion walking/driving/still feed the same triggers as Android's activity transitions; the idle anchor (200 m) and the 19 nearest zones are one `CLMonitor` (`FamilyBoundaryMonitor.SystemMonitor`), registered only with Always and Precise Location and only when the set changed; significant changes and visit departures count as movement and choose the zones again. Every launch restores sharing first, so a background relaunch is caught. A background refresh drains the queue and checks in; uploads and check-ins hold a short background task. Closing the app schedules "Location sharing paused · Tap to resume sharing with your family."; it is removed when sharing runs again.

**Measure and decide in 5d:** how often a still iPhone checks in over a night. If the gaps exceed
the map's 25-minute "offline" limit, make server change C5.

Behaviour to port: section 4 of the parity file; settings in section 8 of the architecture file.

---

## Phase 6 — Wake and family live

Goal: a family member's **Wake** gets a fresh position from the iPhone, and opening the map puts
the iPhone into the live session.

Needs: Phases 4 and 5 in the app; Groups B (with the ration in B5) and C on the server.

How it works on iPhone: the phone learns of a Wake (`pending_wake`) or a live session
(`family_live`) from the reply to its own uploads and check-ins. A silent push is the shortcut when
Apple lets one through.

Add
- `Tracking/FamilyWake`; engine: wake capture, live loop, lease handling, `pending_wake`
- `PushRouter`: act on `wake_tracking` and `family_live_start`
- Bridge: `join_live_tracking`, `keep_screen_on`, `keep_screen_off`
- The "Family tracking is live · Open Relatives to join" notice and the `open_required` reports

Done when: "Phase 6 — Wake and family live" in the test checklist is ticked with two iPhones and one
Android phone in one family.

**Status: code in place.**
- `Tracking/FamilyWake.swift`: reading a Wake request from a push, from `pending_wake` and from `wake_pending.php`, and a live-start push.
- Engine, Wake (Android `captureFamilyWake`): acknowledge (`wake_ack.php`, one retry), use a precise fix taken after the request or capture one inside the window (25 seconds at most), upload it urgently with `wake_request_id` and its deadline; otherwise report `paused`, `permission`, `open_required` or `no_fix` (`WakeReceiptWorker`: two retries while the request lasts). Waiting requests are read at start and when the network returns. **Refresh** for this phone needs `silent_ready`, as on Android.
- Engine, live (Android `LiveLease`, `actOnLive`, `runLiveLoop`): join from `family_live` in any upload reply, from `session_status.php` (`live_session`), from a start push or from the map's `join_live_tracking`; while live, best accuracy, a fix every `sample_ms` (30 s on a critical battery), each one sent at once with `live_pulse`, a check-in at least every 15 seconds, back-off 1-2-4-8 s, newest first when a backlog exists, give up two minutes past the lease without an answer. A refused check-in registers the push token again once. Routine uploads and check-ins pause while live.
- `PushManager`: `wake_tracking` waits for the capture before telling iOS it finished; `family_live_start` joins at once on a provisional lease. A phone that cannot start (While Using with the app in the background) reports `open_required` and shows "Family tracking is live · Open Relatives to join" for up to 5 minutes; the notice goes once the server confirms the phone.
- Registration: `wake_capability` is now `paused`, `permission` or `silent_ready` (re-sent when it changes), and `device_info.family_live` is true, so the server counts the iPhone for Wake and invites it to live sessions; group B rations its silent pushes.
- `keep_screen_on` / `keep_screen_off` were already live from Phase 2.

**Measure and decide:** the share of Wakes answered within 30 seconds, for a moving iPhone and for
a still one, and the seconds for each to show Live. These numbers are the honest answer to "how
does iPhone compare". If the still-phone numbers are not good enough, build the location push
extension (Phase 10).

---

## Phase 7 — Subscriptions

Goal: the family owner can subscribe, restore and manage a plan on iPhone, and the server grants
the family the plan only after checking with Apple.

Server first: Group D (verifier, endpoint changes, notification URL, cron job, migration).

App Store Connect
1. Subscriptions → create group **Relatives Plans**.
2. Add `relatives.starter.monthly`, `relatives.family.monthly`, `relatives.big.monthly`, each 1 month. Order the levels Big (highest), Family, Starter. An id can never be reused once created; type them carefully.
3. Set prices, display names and descriptions. Leave Family Sharing and the multiseat option off.
4. App Information → App Store Server Notifications → Production and Sandbox URL: `https://www.relatives.co.za/api/subscription/app-store-notifications.php`, Version 2.

In Xcode
1. Signing & Capabilities → add **In-App Purchase**.
2. File → New → File → StoreKit Configuration File → `Products.storekit`; add the three products; select it in the scheme's Run options for simulator testing.
3. `Info.plist`: URL type with scheme `relatives`.

Add
- `Billing/`: `StoreManager`, `SubscriptionAPI`, `SubscriptionScreen`
- `NavigationPolicy`: `/upgrade` opens the screen (already wired in Phase 1 as a stub); `SceneDelegate`: `relatives://subscription`

Done when: "Phase 7 — Subscriptions" in the test checklist is ticked against Apple's sandbox, and
Google Play purchases still work on Android.

**Status: code in place.** Server group D is in the same change.
- `Billing/SubscriptionAPI.swift`: `details.php` (owner, family, active plan and where it was bought, the family's `appAccountToken`, the products the server accepts) and `start-from-native.php` with the StoreKit transaction id.
- `Billing/StoreManager.swift` (Android `BillingManager`): StoreKit 2 purchases tagged with the family's token; a transaction is finished only once the server has accepted it or refused it for good (lapsed, refunded, another family's, a sandbox purchase for a real family). A server that cannot be reached, or a sign-in that is not the owner's, leaves it unfinished, and StoreKit offers it again. `Transaction.updates` is listened to from launch, and unfinished transactions are sent again at sign-in. Another family's purchase on the same Apple Account is never sent for this family. **Restore Purchases** syncs with the App Store and sends every current subscription.
- `Billing/SubscriptionScreen.swift` (Android `SubscriptionActivity`): a SwiftUI sheet with the plans the server accepts, cheapest first, priced by the App Store; the active App Store plan marked **Current plan** and the others offered as a change of plan; **Set up family tracking** once active; owner-only, as on Android. A plan bought outside the App Store shows as active with nothing to buy and no other store named. Footer: Restore Purchases, Manage App Store Subscriptions (the system sheet), the renewal terms, and Terms of Use, Licence Agreement and Privacy Policy (opened in Safari View).
- `/upgrade` (Phase 1 stub) and `relatives://subscription` (`Web/DeepLink.swift`, `SceneDelegate`, `CFBundleURLTypes`) open the sheet. Any other `relatives://` link only brings the app forward.
- `Relatives/Products.storekit`: the three plans at the prices in the `plans` table (R109, R149, R199 a month), levels Big, Family, Starter. It is in the project but not in the app. To use it: Product → Scheme → Edit Scheme → Run → Options → StoreKit Configuration → `Products.storekit`. Purchases made with it are signed by Xcode, not Apple, so the server refuses them (`purchase_not_verified`): use it for the screen, and Apple's sandbox on a device for activation.
- In-App Purchase needs no entitlement on iOS: add the capability in Signing & Capabilities (it is enabled on the App ID) and create the products in App Store Connect.
- Tests: `SubscriptionRulesTests` (details, when a transaction is finished, restore outcome, what the screen offers, the deep link).

---

## Phase 8 — Polish

- [ ] Universal Links and password AutoFill: server Group E; add **Associated Domains** in Xcode
- [ ] Service workers (offline Home, offline games): `WKAppBoundDomains` plus `limitsNavigationsToAppBoundDomains` (architecture section 4). Re-run the Phase 1 and 2 checklists afterwards; a mistake here silently disables the bridge
- [ ] `Resources/PrivacyInfo.xcprivacy` (contents in the App Store file)
- [ ] App icon in all sizes from one 1024 px image without transparency
- [ ] Final wording of every permission string
- [ ] VoiceOver labels, Dynamic Type and dark mode on the three native screens
- [ ] Server Group A5 (wording) and Group F (privacy policy and help)
- [ ] Remove the temporary debug button; `isInspectable` only in debug builds. Apple forbids hidden features

Done when: "Phase 8 — Polish" in the test checklist is ticked.

**Status: code in place.** Server groups A5, E and F are in the same change.
- Universal Links and password AutoFill: `/.well-known/apple-app-site-association` is answered by `.well-known/apple-app-site-association.php` (rewrite in the root `.htaccess`), with the Team ID from **`APPLE_TEAM_ID`** in the site's `.env`; until that is set it answers 404 and links keep opening in Safari. API paths, uploads, saved files and `/logout.php` stay in the browser. In the app: Associated Domains `applinks:` and `webcredentials:` for `www.relatives.co.za` (entitlements), and `SceneDelegate` opens a tapped site link through the same path as a notification link (`DeepLink.webPage`). The login form already carries `autocomplete="username"` and `current-password`.
- Service workers: `WKAppBoundDomains` (`www.relatives.co.za`, `relatives.co.za`) and `limitsNavigationsToAppBoundDomains = true` on the configuration. The site has no third-party frames, and every navigation to another site was already cancelled or sent to Safari. **Re-run the Phase 1 and Phase 2 checklists on a device**: if anything here were wrong, the bridge would stop without an error.
- Privacy manifest: `UserDefaults` (CA92.1) and system boot time (35F9.1, for the tracking clock's `CLOCK_MONOTONIC`), and the collected data types from `docs/04-APP-STORE.md` 3.2, all linked to the user, none for tracking, all for app functionality. **Confirm them against the App Privacy answers in App Store Connect; the two must match.**
- App icon: one 1024 px image without an alpha channel (checked); Xcode makes the other sizes.
- Purpose strings: camera now says photo or video (chat accepts video), microphone names voice messages, and `NSPhotoLibraryAddUsageDescription` is added: the share sheet for the games' score cards offers Save Image, which ends the app without it.
- Accessibility: the native screens use Dynamic Type; the offline screen keeps its fixed dark colours in both modes, its clock is marked as updating, and VoiceOver moves to it when it appears. Permission dialogs are system alerts. On the plans screen the **Current plan** badge is hidden from VoiceOver because the button says the same.
- Wording (group A5): pages opened in the iPhone app no longer name Android or Google Play: the family map setup and status, weather, tracking settings, zones, help, the subscription pages, account deletion, and the permission help in Privacy & Security. Browsers and the Android app keep their text.
- Privacy and location policies (group F) describe the iPhone app: Always Allow, the system location indicator instead of a notification, motion activity read on the phone and not stored, how to stop; both stores are named. The privacy policy date is 30 November 2026.
- Already done earlier: the temporary debug button went in Phase 5c, and `isInspectable` is set in debug builds only.

---

## Phase 9 — Testing, review, release

1. Run the whole test checklist on the release build from TestFlight, not from Xcode.
2. Invite the family testers (external TestFlight group; the first build sent to them is reviewed by Apple).
3. Run the battery block for three days.
4. Prepare the demo account: the owner of a family whose trial has ended, with a second member sharing location (App Store file, 4.2).
5. Fill in the store listing, privacy answers and review notes from the App Store file.
6. Submit the app and the three subscriptions together. Choose manual release.
7. After approval: release, then watch the first days in Xcode Organizer (crashes, battery, hangs) and the server logs for iOS push and upload errors.

Done when: the app is live and a family with both Android and iPhone members has used Tracking,
chat alerts and a purchase without help.

**Status: code review and automated tests done; the steps above are yours.** `docs/07-REVIEW.md`
records the review: four independent reviews, 32 findings checked against the code, the ones that
were real fixed and covered by tests where a test is possible, and the list of what only a real
iPhone can show. Run "Phase 9 — After the review" in the test checklist on the first TestFlight
build, before inviting the family testers.

---

## Phase 10 — Follow-ups, after release

| Follow-up | What it gives | Cost |
|---|---|---|
| **Location push extension** | Apple built this for apps where people share their location with others they approve. A special push wakes a small extension that reports a position even when the app is not running, about 360 times a day. It would make Wake dependable on a still iPhone | A second target that shares the session cookie through an app group; a second device token stored on the server; the server must send this push type straight to Apple over HTTP/2, not through Firebase; needs *Always* access. Apple's entitlement step for it is unclear at the moment (the request form still exists, the documentation no longer mentions it), so find out early |
| Notification service extension | Delivery receipts for alerts shown while the app is in the background or closed | A second target; the session cookie shared through an app group |
| Firebase installation ids | Firebase is replacing registration tokens with installation ids, on Android and iOS and in the send API. No removal date yet | One change across both apps, `fcm_tokens` and `FirebaseMessaging.php` |
| Yearly plans | – | Three more products; no code |
| iPad layout | – | Screenshots, layout checks, multitasking |
| Real badge count | Unread count on the app icon | Server sends the number with each alert |
| Native speech bridge | Only if the web speech API proves unreliable in the app's web view | Speech framework code |

---

## Risks

| Risk | Likelihood | What we do about it |
|---|---|---|
| App Review rejects it as "a website in a wrapper" (guideline 4.2) | Medium | The review notes list the native parts: background location sharing, push with actions, in-app purchase, offline screen. A short video shows them |
| App Review questions background location | Medium | Clear purpose strings, the in-app disclosure, a demo family with two members, and the same video |
| A screen names Android or Google Play, or links to a payment outside the App Store | High until fixed | Server Groups A2 and A5; checked with the iOS user agent before submitting |
| Wake and live-start are slow on a still iPhone | High | Expected. Upload replies carry the request; silent pushes are rationed; measured in Phase 6; the location push extension is the fix |
| A still iPhone shows "offline" on the map although its position is right | Medium | Measured in Phase 5; server change C5 |
| Battery complaints | Medium | Same cadence rules as Android; the battery test block; low-power accuracy when still |
| iOS ends the app overnight, or the user swipes it away | Medium | Significant-change, visits and zones relaunch it with *Always* access; the "paused" notice otherwise |
| Users pick "While Using" when iOS later asks about background location | Medium | The map and the tracking settings page say what is missing; help text explains *Always Allow* |
| Sandbox purchases unlock real families | Low once handled | `APPLE_SANDBOX_FAMILY_IDS` on the server |
| The session cookie expires after 30 days without opening the app | Low | Same as Android: sharing stops with a 401 until the next sign-in |
| Two copies of `tracking-bridge.js` drift apart | Low | `ios/tools/check-bridge-script.py` compares them; add it to CI |
| Apple raises the minimum SDK | Certain, yearly | April 2027: iOS 27 SDK. Build with the current Xcode from the start |
