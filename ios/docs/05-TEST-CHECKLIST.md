# iOS test checklist

Tick these off phase by phase. The device checks follow the same pattern as the Android release
checks in `docs/ANDROID_PLAY_RELEASE.md`, so results can be compared between the two apps.

## What can be tested where

| Area | Simulator | One iPhone | Two phones, one family |
|---|---|---|---|
| Web shell, navigation rules, offline screen | Yes | Yes | – |
| Bridge commands and page events | Yes | Yes | – |
| Unit tests | Yes | – | – |
| Location while the app is open (simulated route) | Yes | Yes | – |
| Background location, relaunch, motion activity, battery | No | Yes | Yes |
| Visible push | Limited | Yes | Yes |
| Silent push (Wake, live start) | No | Yes | Yes |
| Purchases with the `.storekit` file | Yes | Yes | – |
| Purchases against Apple's sandbox, server verification | No | Yes | – |

Test kit: two iPhones signed in as two members of one test family, one Android phone on 1.9.6 in the
same family, and a browser signed in as a third member. One iPhone should run iOS 27 or later and
one an older version (17–26): page location and some background rules differ between them.

Useful tools:

- Xcode → Debug → Simulate Location (a GPX file) to "drive" a phone on a desk.
- Simulator → Features → Location → City Run / Freeway Drive.
- Safari → Develop → *your phone* → the page, for the web console inside the app (debug builds).
- Apple's Push Notifications Console (developer.apple.com) to send one push straight to a device.
- Console.app filtered by subsystem `za.co.relatives.app` for the app's log.

---

## Phase 1 — Shell

- [ ] First launch shows the login page; after sign-in the Home page loads
- [ ] Close and reopen the app: still signed in
- [ ] Restart the phone, open the app: still signed in
- [ ] Every area opens: Home, Messages, Notes, Shopping, Calendar, Schedule, Weather, Tracking, Holiday, Games, Profile, Help, Legal
- [ ] Swipe from the left edge goes back one page
- [ ] A link to another site opens in Safari, not in the app
- [ ] A link to another site that was not tapped (script redirect, iframe) does nothing
- [ ] `tel:` and `mailto:` links open Phone and Mail
- [ ] Shopping → delete an item: the "Delete …?" question appears; Cancel keeps the item, OK deletes it
- [ ] Shopping → share to WhatsApp: WhatsApp (or Safari) opens; the app stays on its page
- [ ] A link that opens in a new tab on the site (a linked note in Calendar) opens in the app
- [ ] Aeroplane mode, then launch: the offline screen appears with date and clock; **Try again** recovers when the network is back, and so does switching aeroplane mode off without tapping
- [ ] Aeroplane mode, then tap a link to another page: the offline screen appears (not a blank page); **Try again** opens that page
- [ ] Status bar area takes the page's footer colour on Home, on the map and on a dark page; status bar text stays readable
- [ ] No content hides under the notch, Dynamic Island or home indicator
- [ ] Chat: tapping the message box brings up the keyboard and the input stays visible; sending keeps the newest message in view
- [ ] Chat: attach a photo from the library; attach several at once; take a new photo
- [ ] Notes: add photos (including HEIC); record a voice note; play it back
- [ ] Profile: change the picture
- [ ] Chat: download a photo and a document; the Files sheet shows the right name; the saved file opens
- [ ] A download link on any page other than chat is ignored
- [ ] Microphone prompt appears once; denying it shows the page's own error and does not crash
- [ ] Voice assistant: speaking produces text (needs Siri or Dictation switched on). With both off, the page reports that voice input is unavailable and nothing crashes
- [ ] Sign out: the login page shows; reopening the app does not sign back in
- [ ] Sign in as a different member: no data from the first member is visible
- [ ] Leave the app on the map for 10 minutes in the background, return: the page still works (or reloads cleanly)
- [ ] Open the map, the games and a long chat in turn until memory is tight: the app recovers instead of showing a blank page
- [ ] User agent seen by the server contains `Mobile/15E148` and ends with `RelativesIOS/1`
- [ ] `/upgrade/` never shows the web checkout

## Phase 2 — Bridge

- [ ] In Web Inspector on any signed-in page: `typeof window.TrackingBridge` is `"object"` and `window.RelativesNative.postMessage` exists
- [ ] Inside an iframe on a test page neither global exists
- [ ] Map: the **Enable live location** button appears; the status line is sensible while signed in
- [ ] Map: tapping **Enable live location** says sharing from iPhone comes in a later test version (until Phase 5)
- [ ] `window.TrackingBridge.getTrackingMode()` goes `loading` → a real mode within a second
- [ ] A map command typed in the console on the Home page (`window.RelativesNative.postMessage('start')`) does nothing
- [ ] Tracking settings: the **This phone** card fills in
- [ ] Notification settings: the status line fills in; **Enable** shows the system prompt the first time and opens Settings afterwards
- [ ] Weather: **Use my location** asks for location once, then shows local weather
- [ ] Map: starting directions asks for location (if not yet granted) and the route follows a simulated drive
- [ ] Both of the above on the iOS 27 phone and on the older phone: only the system location prompt appears, never a second website prompt
- [ ] Weather location with a very slow answer to the system prompt (wait 20 seconds before tapping Allow): weather still loads
- [ ] `navigator.geolocation.getCurrentPosition` typed in the console on the Notes page fails with code 1
- [ ] Granting location for directions leaves family sharing **off**
- [ ] Returning to the app refreshes the map (`relativestrackingresume`) and the chat (`relativesappresume`)
- [ ] Map open with directions running, switch to another app for a minute: the location indicator goes away; returning resumes the route
- [ ] Unit tests `BridgeRulesTests` pass; `python3 ios/tools/check-bridge-script.py` passes
- [ ] Unit tests `NavigationPolicyTests` and `BridgeRulesTests` pass

## Phase 4 — Push

Before: server group B deployed, `GoogleService-Info.plist` in `ios/Relatives/`, the APNs key in
Firebase.

- [ ] After sign-in a row appears in `fcm_tokens` with `device_type = 'ios'`, an `installation_id`, a `wake_capability` and a `wake_session_hash`
- [ ] Notification settings → **Test**: the alert arrives with the app open, in the background, and swiped away
- [ ] The settings page reads "Received on this device" after a test with the app open, and "Accepted by provider" after one with the app closed (expected: no receipt without the app running)
- [ ] Message from another member with the phone locked: alert shows the sender and "New message", no message text
- [ ] Several messages: alerts stack in one group
- [ ] **Mark as read** on a locked phone: the alert goes, the unread count drops, the app does not open
- [ ] Tap a message alert: the app opens that message in its conversation
- [ ] Tap an alert while the chat is already open: the page jumps to the message without reloading
- [ ] Chat open at the newest message: a new message makes no banner and appears in the chat
- [ ] Chat open but scrolled up: the banner shows
- [ ] Read messages in the app's chat: their alerts leave the lock screen
- [ ] Sound off in notification preferences: alert arrives silently
- [ ] Quiet hours: nothing arrives, urgent alerts still do
- [ ] Geofence alert arrives and opens the event
- [ ] Sign out: no further alerts; old chat alerts are removed
- [ ] Sign in as another member on the same phone: only that member's alerts arrive
- [ ] App badge clears when the app opens
- [ ] First sign-in on a fresh install: the app asks once for notification permission
- [ ] Deny notification permission: the app works; the settings page says alerts are off and offers Settings
- [ ] The settings page on iPhone never says "Android" (button reads **Open Settings**)
- [ ] A build without `GoogleService-Info.plist` runs normally; the settings page says notifications are not available
- [ ] Android phone in the same family: all of the above still behave as before

## Phase 5 — Location sharing

Step 5b — queue and upload (debug build from Xcode, server group C deployed, location sharing on
for the account in Profile → Privacy)
- [ ] Shake the phone → **Queue my location and send it**: the answer reads "stored", and the pin appears on another member's map at this phone's position
- [ ] **Send the same fix again**: the answer reads "duplicate"; the map does not change
- [ ] Location sharing off for the account in Profile → Privacy, then the same test: "Blocked"; test consent is withdrawn
- [ ] **Stop test sharing**: the menu shows test consent off and nothing queued
- [ ] Aeroplane mode, queue a fix (the answer is a retry), aeroplane mode off, **Queue my location and send it** again: both rows reach the server

Step 5c — sharing with the app open (server group C deployed)
- [ ] Simulator: Features → Location → Freeway Drive with the map open on this phone: another member's map draws the drive, a point about every 5 seconds with driving accuracy on (8 s otherwise)
- [ ] Features → Location → City Run: points about every 30 seconds; the phone goes idle about 2 minutes after the run stops
- [ ] Still with the app open: one position or check-in about every idle interval (10 minutes by default)
- [ ] **Stop sharing** on the map: no further point reaches the server; the queue is empty
- [ ] **Refresh** this phone on the map: a fresh point within about 25 seconds; a second tap within 18 seconds does nothing
- [ ] Sign out while sharing, sign in again: sharing is off until enabled again
- [ ] Close the app (background) and reopen it: sharing resumes and sends a fresh point (background sharing comes in 5d)

Permissions
- [ ] **Enable live location** shows the disclosure before any system prompt
- [ ] **Not Now** on the disclosure: no prompt, sharing stays off
- [ ] Allow While Using, then decline Always: sharing starts; the map shows this phone; blue location indicator appears when the app is in the background
- [ ] Allow Always: no blue indicator; sharing continues with the app in the background
- [ ] Precise Location off: status reads "Approximate location…"; the pin is marked approximate; expect only a few positions an hour and no zone alerts from the phone
- [ ] Background App Refresh switched off for Relatives: the tracking settings page says background detection is unavailable
- [ ] When iOS later asks whether to keep allowing background location: *Always Allow* keeps sharing; the other choice shows the right status on the map
- [ ] Location Services off for the phone: status reads "Turn on location on this phone"
- [ ] Location permission removed in Settings while sharing: sharing stops cleanly, `wake_capability` becomes `permission`
- [ ] First **Enable live location**: after the location prompts, iOS asks for Motion & Fitness
- [ ] Motion & Fitness declined: sharing still works (speed-based detection)

Behaviour (compare each with the Android phone beside it)
- [ ] Still on a desk, app in the background, one hour: write down the time of every check-in. Target: about every 10 minutes; the member never shows offline; the pin does not wander
- [ ] Still overnight on a charger and overnight on battery: write down the longest gap between check-ins. Over 25 minutes means server change C5 is needed
- [ ] Walk 10 minutes, screen off: a position about every 30 seconds
- [ ] Drive 15 minutes, screen off: a position about every 5 seconds; history draws the road
- [ ] Stop driving: the phone returns to idle within about 2–3 minutes
- [ ] Drive out of a 200 m zone after resting; walk into a 100 m zone: note the seconds to each alert
- [ ] A family with more than 19 zones: crossing a far zone after travelling to it is still detected
- [ ] Aeroplane mode for 5 minutes while moving, then off: the missed fixes upload, newest state first, none duplicated
- [ ] Battery below 20%: status reads "Saving battery"; updates slow down. Below 10%: slower again
- [ ] **Stop sharing** on the map: uploads stop at once; the server keeps no later fix
- [ ] Location Sharing switched off in Privacy & Security: the phone stops and says so
- [ ] Family mode set to Off by an admin: the phone stops within one upload
- [ ] Sign out while sharing: sharing stops; queued fixes for that sign-in are discarded
- [ ] Sign in as another member: sharing is off until that member enables it

Survival
- [ ] Always granted; restart the phone, unlock once, do not open the app, travel 1 km: sharing resumes by itself
- [ ] Always granted; swipe the app away, travel 1 km: sharing resumes by itself; the "Location sharing paused" notice was shown and then cleared
- [ ] While Using only; swipe the app away: the "Location sharing paused" notice appears; tapping it resumes sharing
- [ ] Low Power Mode on for an hour while moving: record what changes
- [ ] Xcode → Debug → Simulate Background Fetch with the app in the background and fixes queued: the queue drains
- [ ] Settings → Privacy & Security → Location Services → System Services → Significant Locations on: note whether relaunches happen more often (it is an Apple setting the app cannot change)
- [ ] All five ported unit-test files pass

## Phase 6 — Wake and family live

Apple rations silent pushes, so results differ between a moving and a still iPhone. Record numbers;
do not just tick.

Moving iPhone (walking or a simulated drive, app in the background)
- [ ] Browser member taps **Wake**: a fresh position within 30 seconds; nothing appears on the iPhone's screen
- [ ] Browser member opens the map: the iPhone shows **Live** within about 10 seconds and its position stays under 10 seconds old
- [ ] Close the map: the iPhone returns to normal cadence within about a minute

Still iPhone (on a desk, app in the background)
- [ ] Ten Wakes spread over three hours: count how many are answered within 30 seconds, and how long the others take
- [ ] Open the map and keep it open 15 minutes: note when, if at all, the iPhone shows Live; its pin stays where the phone is throughout
- [ ] Same two tests in Low Power Mode, and with the app swiped away (expected: no answer until the phone moves or the app is opened)

Both
- [ ] Wake with sharing off on the iPhone: the map reports it as paused, nothing is captured
- [ ] Two automatic Wakes inside 20 minutes produce one push to the iPhone (server log); a manual Wake always sends
- [ ] Aeroplane mode on the iPhone for 40 seconds mid-session: it rejoins by itself
- [ ] Viewer switches app for 10 seconds: the iPhone does not leave live
- [ ] iPhone that could not start (While Using only, app ended): if a live-start push arrives, "Family tracking is live · Open Relatives to join" appears and the map shows it as needing to be opened
- [ ] Open the map **on the iPhone**: the screen stays on while live; it dims again after leaving the map
- [ ] One hour in a live session while moving: note battery use
- [ ] Android and iPhone in the same live session: both stay live; Android behaves exactly as before

Decision after this phase: if a still iPhone answers too few Wakes for your families, plan the
location push extension (PLAN.md, Phase 10).

## Phase 7 — Subscriptions

With `Products.storekit` (simulator)
- [ ] The three plans list with prices
- [ ] Buy, cancel the sheet, buy again: no stuck "Processing…"
- [ ] Interrupted purchase and "Ask to Buy" approve/decline behave sensibly

With Apple's sandbox (device, test family listed in `APPLE_SANDBOX_FAMILY_IDS`)
- [ ] Owner sees the plans; another member sees "The family owner manages this subscription."
- [ ] Buy Family: the server row appears, the family unlocks, the app shows **Subscription active**
- [ ] Kill the app right after paying, before the server call: on next launch the purchase completes
- [ ] **Restore Purchases** on a second iPhone with the same Apple ID activates nothing new and reports active
- [ ] The same Apple ID purchase used on a second family is refused
- [ ] Upgrade Starter → Big and downgrade back: the family's plan follows
- [ ] Let it renew a few times: `expires_at` moves on the same row
- [ ] Cancel in Settings and let it lapse: the family becomes expired
- [ ] Refund from App Store Connect's sandbox tools: the family loses the plan
- [ ] A family already active through Google Play: the iOS screen shows it active, with no store named and nothing to buy
- [ ] **Manage subscription** opens the system sheet; Terms and Privacy links open
- [ ] No page inside the app offers a way to pay outside the App Store

## Phase 8 — Polish

- [ ] After switching on App-Bound Domains: `window.TrackingBridge` still exists on every page (re-run Phases 1 and 2); Home and a game load with aeroplane mode on after one online visit
- [ ] A link to the site in Mail or Notes opens the app at that page
- [ ] The login page offers the saved password for relatives.co.za
- [ ] `relatives://subscription` opens the purchase screen
- [ ] VoiceOver can read the offline screen, permission dialogs and the purchase screen
- [ ] Largest text size: native screens stay usable
- [ ] Dark mode: native screens are readable
- [ ] With `APPLE_TEAM_ID` set: `curl -sI https://www.relatives.co.za/.well-known/apple-app-site-association` → `200`, `Content-Type: application/json`, no redirect; without it → `404`
- [ ] A link to `/logout.php` or an `/api/` URL in Notes opens Safari, not the app
- [ ] Pages in the app show no "Android" or "Google Play": family map setup, weather location errors, tracking settings ("This phone"), zones, Help, Your subscription and Subscription & Billing for a family on Google Play, account deletion, Privacy & Security permission help
- [ ] Share a game score card and choose Save Image: the photo permission prompt appears and the image is saved

## Phase 9 — After the review

Each line checks a change from the review (`07-REVIEW.md`). Use a TestFlight build.

Sharing
- [ ] Restart the phone and do not open Relatives. Unlock it, then drive or walk a few hundred metres: the family map shows the phone moving again (Always)
- [ ] While Using: start sharing, switch to another app: the blue indicator shows and positions keep arriving. Swipe the app away: positions stop. Open it: sharing resumes without a new disclosure
- [ ] While Using, app swiped away: a family member's **Wake** shows "Open the app on this phone" on their map, not "no position"
- [ ] An admin sets Family Tracking to Off, then back to Normal. On each iPhone, opening the app (any page) resumes sharing; the map never stays on "Family tracking is off"
- [ ] With zones set up: end the app, cross a zone edge: the arrival or departure alert still arrives
- [ ] Wake a still iPhone three times a minute apart: each is answered with a position
- [ ] During a live session with one iPhone, the server log shows about one upload per sample from it, not two

Subscriptions (sandbox)
- [ ] Buy a plan for family A. Let it lapse (or cancel and wait). Sign in as the owner of family B with the same Apple Account and buy: family B becomes active and family A does not
- [ ] Turn on aeroplane mode right after confirming a purchase, then reopen the app online: the plan activates and is not lost
- [ ] Tapping **Restore Purchases** 25 times in a row never ends a paid purchase; after "try again later" the plan still activates

Shell
- [ ] Sign in, force-quit, reopen: still signed in and sharing still on (the session copy works with App-Bound Domains)
- [ ] Save a chat photo and a document from the app; start a second download while the first export sheet is closing: the second still works
- [ ] A link ending in a line break (`/messages/?message=5%0A`) opens the chat page normally

## Battery (three matched runs per phone, as for Android)

- [ ] Eight still hours, sharing on vs off: at most about 1 percentage point more
- [ ] One moving hour: at most about 2 points more
- [ ] One hour in a live session: record the cost
- [ ] Settings → Battery shows no unusual background activity for Relatives after a day

## After every server change

- [ ] `php tracking/tests/reliability.php` and `bash tests/reliability-smoke.sh` pass
- [ ] Android 1.9.6: sharing, Wake, live, chat alerts, purchase and restore unchanged
- [ ] Browser: map, browser sharing and web push unchanged

## Before submitting for review

- [ ] The review account signs in, owns a family whose trial has ended, and that family has a second member with a visible position
- [ ] From that account the purchase screen opens and a sandbox purchase unlocks editing
- [ ] The review family id is in `APPLE_SANDBOX_FAMILY_IDS`
- [ ] With the iOS user agent, no screen names Android or Google Play
- [ ] Profile → Delete account works from inside the app
- [ ] Privacy Policy and Terms open from the purchase screen and from the app's pages
- [ ] Declining every permission leaves a usable app
- [ ] A fresh install on a clean phone, with a new account created in the app, reaches Home
- [ ] No debug buttons or hidden screens remain in the release build
- [ ] Archive validates in Xcode with no missing purpose strings or privacy-manifest warnings
