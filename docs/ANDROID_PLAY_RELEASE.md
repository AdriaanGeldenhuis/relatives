# Relatives Android release checks

The Android project lives in `App Files`. This release uses package `za.co.relatives.app`, target SDK 36, version 1.9.10, version code 20, and Google Play Billing 8.3.0. Compare the version code against the highest code already uploaded in Play Console before signing.

## Build and deploy

- From the Android project, use Java 21 and Android SDK 36 and run `./gradlew --max-workers=1 :app:testDebugUnitTest :app:lintRelease :app:assembleDebug :app:bundleRelease`.
- The Family Tracking map runs in the WebView (Mapbox GL JS). The Android build contains no native Mapbox SDK and needs no Mapbox token.
- Deploy the compatible PHP changes before distributing the Android update. Follow the tracking rollout below. Apply `migrations/privacy-requests-v1.sql` before exposing the privacy controls or deletion-request form. Serve the web app over HTTPS, and verify Apache honors the access rules for the SQL dumps and native source directory.
- Upgrading from Room schema 2 preserves the existing account-bound queue and sharing consent. An upgrade from schema 1 still requires sharing opt-in and clears fixes without a verifiable account binding.
- Configure the production Play Publisher service account, the matching package name, and the active monthly products in Play Console and the server's plan table. Then schedule `cron/reconcile-google-play.php` for renewal and entitlement checks. It uses the existing production service account configuration. Open the guarded deletion-request queue at `/admin/account-deletion.php` and assign a privacy operator to process requests and retained data.

## Play Console

- Use `https://www.relatives.co.za/legal/privacy.php` for the privacy-policy URL and `https://www.relatives.co.za/legal/delete-account.php` for the external account-deletion URL once those pages are deployed. The in-app entry is **Profile → Delete account**. Requests require account authentication and a password confirmation. The Relatives privacy team fulfills the request through the production data systems.
- Declare the location foreground service and background location. Describe the core feature as opt-in family location sharing. Show the disclosure, an explicit opt-in, the persistent notification, a device with the app closed, and **Stop sharing** in the review video. For the background permission, show the separate choice to grant Android's **Allow all the time** or share during an active tracking session.
- Complete Data safety using the deployed app and enabled integrations. Check precise and approximate location, account and device identifiers, user content and media, push messaging, payment verification, the map and weather providers, and optional AI features. Declare target audience and provide reviewer credentials for an active test family with the relevant screens unlocked.
- Sign the release bundle with the Play upload key. Use an internal testing track before submitting for review. Confirm the publisher account, licensing test accounts, store products, and subscription management links there.

Official references

- [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878)
- [Background location policy](https://support.google.com/googleplay/android-developer/answer/9799150)
- [Foreground service requirements](https://support.google.com/googleplay/android-developer/answer/13392821)
- [Account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)
- [Play Billing version requirements](https://developer.android.com/google/play/billing/deprecation-faq)
- [16 KB page-size support](https://developer.android.com/guide/practices/page-sizes)

## Physical-phone rollout checks

Use two accounts and at least two Android phones. Include a Huawei or Honor device if the rollout depends on a device without Google Play services.

1. Grant location for directions and confirm it leaves family sharing off. Deny the tracking disclosure, Android location, or the notification permission on separate runs, and verify the app still opens the map without uploading fixes.
2. Enable live location and confirm the ongoing notification and an updated position on the second phone. Test walking and driving with the screen off. Compare an overnight stationary run with the same phone and network on the old build. Record battery use, fix age, and whether the process remained active.
3. Test Battery Saver, loss of network and recovery, the settings round-trip, reboot, force-stop, and return to the app. Android can defer background work or refuse a restart. Record these separately from a failure while the active tracking notification is present.
4. Tap **Wake** from the second account. Verify a fresh location on the map without a toast, recipient notice, or new inbox entry on either phone. Open the map and verify that stale locations also refresh automatically. Verify that revoking consent prevents refreshes. Repeat with the location toggle disabled and with a different account signed in on the same device.
5. Clear sharing from Privacy & Security and verify that family members lose access to the last location and location history. Test the deletion request using a synthetic account and verify the privacy team can complete it under the production retention policy.
6. Use Play license testing to verify purchase, pending purchase, restore, cancellation, renewal, and expiry from Android through to the family entitlement.
7. Enable device alerts on two phones signed into the same family. Send several messages while the recipient's screen is locked. Use **Mark as read** on one alert and confirm the unread count updates without opening the app. Tap another alert and confirm it opens that message with the surrounding conversation. In chat, download a photo and a document and verify the Android file picker preserves their names. Repeat with Family Chat muted and after switching accounts.

## Tracking and Wake rollout

1. On staging, verify the deployed revision, the APK version, the Firebase project and package, and the installed schema. Apply migration 003 and the shared push outbox migration, followed by `tracking/migrations/004_tracking_evidence.sql`. The normal website deployment applies the additive 004 migration during its database preflight. Rehearse upgrades against a backup clone and preserve locations and places through cutover.
2. Set `TRACKING_DIAGNOSTICS=1` for aggregate dispatch, device, capture, and upload timings. Run the updated geofence engine with `TRACKING_GEOFENCE_DELIVERY=0` to verify recorded crossings before sending alerts to the staging family. The automatic map refresh and each current snapshot are scoped to active family members. An older APK keeps its regular location updates and must upgrade to receive silent remote refreshes.
3. On Play's internal track, test on Samsung and a second Android brand. Include screen-off walking and driving, overnight idle, Doze, both coarse and precise grants, Battery Saver, offline recovery, reboot, force-stop and reopen, account switch, and two phones signed into one account. Test manual refresh and the platform provider on a device without Google Play services. Log blocked or unreachable phones separately from connected phones actively tracking.
4. Try at least 100 refreshes with connected phones actively sharing. Require at least 95% of fixes visible on the viewer's map within 30 seconds, with zero new refresh notices or badges. On a same-car route with three or four phones, compare samples captured within one second and require at least 95% of precise open-road samples to be within 50 m of one another. Record actual on-screen pin distances and capture-age spread independently.
5. Replay at least 100 known circle and polygon crossings and repeat representative routes with phones locked. For supported, well-observed crossings require 99% detection and zero duplicates. For phones online and actively tracking, aim for 95% of alerts within 45 seconds. Record OS-only delays separately. Verify quick re-entry, boundary jitter, small zones, edits, delayed uploads and muted preferences. Tap a notification to open the exact event.
6. Run three matched battery tests per phone against sharing off and the previous build. Use a median budget of one additional percentage point over eight stationary hours and two points per moving hour. Record GPS active time and retries. Widen the Android rollout once these phone checks pass.
7. To pause specific changes, set `TRACKING_SILENT_WAKE=0`, `TRACKING_LOCATION_QUALITY=0`, `TRACKING_DRIVING_ACCURACY=0`, or `TRACKING_GEOFENCE_DELIVERY=0` independently. The silent Wake switch pauses remote refreshes. Leave the additive columns in place.

## Phones that start by themselves (1.9.9)

Why: a phone whose tracking service Android had stopped stayed silent until someone opened Relatives on it. The family map showed it as "Starting" or "Waiting for phone" for hours, and place alerts for that person only arrived after the app was opened, because the server works out a crossing from an uploaded position.

### Deploy order

1. Deploy the website first (a push to `main`). The deploy applies `tracking/migrations/007_phone_health.sql` through `maintenance/release-check.php`. Phones on 1.9.8 keep working unchanged against the new server; in Tracking → Settings → Family phones they read "Not reported".
2. Set up the one-minute scheduler from [cron/SETUP.md](../cron/SETUP.md) if it is not running yet. The watchdog runs with the minute jobs: site traffic also drives them, but at night nobody is browsing. Check with `SELECT job_name, last_success_at FROM scheduled_job_status WHERE job_name IN ('minute-tick-url', 'tracking-watchdog');`.
3. Build and release 1.9.9. Ask each family member to open the app once after updating, and to tap **Finish setup** on the map if it shows.

### What changes on phones

- **The phone says whether it can start by itself.** With every push registration it reports `ready`, or the one setting that stops it: Location not "Allow all the time", battery use not unrestricted (Android 12+), notifications blocked, Location switched off, or sharing paused. It registers again when that changes (checked when the app opens, when sharing starts and at every 10-minute check-in).
- **Every tracking push is answered at once**, from the push itself (up to 6 seconds): how it was delivered (high or normal priority) and whether the phone joined, was already running, was restarted, or needs opening and why. The map and Tracking → Settings → Family phones show that answer.
- **New push `tracking_revive`.** The server sends it when it has not heard from a sharing phone for 15 minutes, and when someone taps **Test this phone**. A running phone checks in; a stopped one restarts sharing where Android allows; otherwise the phone shows "Location sharing stopped" with the setting to change.
- **"Location sharing stopped" is heard.** It moved from the silent tracking channel to "Family map requests". Each stop is shown once and again every 6 hours while sharing stays stopped; it makes a sound at most once an hour and never between 21:00 and 07:00. Tapping it resumes sharing.
- **Restart attempts.** The half-hourly background job and the 10-minute check-in alarm both try to restart a stopped service, and show the notice when Android refuses. A restart that Android refuses after it killed the service now shows the notice too, instead of ending in silence.
- **Setup.** The "Allow all the time" step now says plainly what does not work without it; its second button reads "Skip for now". The battery step opens Android's own "Allow background use" dialog (one tap) instead of the app's settings page. A phone that is sharing but cannot start by itself shows a yellow **Finish setup** button on the map, which opens the missing Android screen.
- **Signing in again keeps sharing** when it is the same person on the same phone (signed out by the server, or signed out and in again). The phone knows it is the same person from the server's reply to its push registration. Turning sharing off, or anyone else signing in, starts with sharing off as before.
- **A push for a sign-in the phone no longer holds** is still not shown, but a tracking push that names this installation now makes the phone register again, so the next one is acted on.

### Play Console

- The manifest adds `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. Google allows it only where the app's core function needs it; see section 3.10 of [PLAY_CONSOLE_SUBMISSION.md](PLAY_CONSOLE_SUBMISSION.md) for the text to give a reviewer. If a review rejects it, delete that `<uses-permission>` from `AndroidManifest.xml` and the first entry of `screens` in `PermissionGate.requestBatteryExemption()`; the battery step then opens Android's battery optimisation list instead, and everything else works as before.
- Data safety is unchanged: app version, device model and Android version were already declared under Diagnostics, and the app standby bucket is a device state, not personal data.
- The review video (section 4 of the submission kit) still matches, except that the second button of the "Keep family location sharing available" dialog now reads **Skip for now**.

### Server switches

- `TRACKING_WATCHDOG` (default on, `0` turns it off): revive pushes to quiet phones and the daily family notice.
- `TRACKING_LIVE_REINVITE` (unchanged): repeat invitations while a viewer stays on the map, now at 30 seconds, 60 seconds and then about every 3 minutes.

### Phone checklist

Use two phones on 1.9.9 in one family (a Samsung if the family has one) and one viewer. `adb logcat -s RelativesFCM` on the tested phone shows each push with its priority.

1. Both settings right (Location "Allow all the time", battery Unrestricted), app swiped away, phone locked for 30 minutes. Open Tracking on the viewer: the phone is Live within 15 seconds. Tracking → Settings → Family phones shows "Starts by itself" and "Last push answered … It joined the live map." without "delivered late".
2. Set Location to "Only while using the app", lock the phone, open Tracking on the viewer: within 45 seconds the map says "Open Relatives on this phone · set Location to Allow all the time", and the phone sounds its prompt. Open the map on that phone: the yellow **Finish setup · Allow all the time** button shows; tap it, choose Allow all the time, and it disappears.
3. Set battery use to Optimized: the map on that phone shows **Finish setup · Allow background use**; tapping it shows Android's dialog, and after Allow the button disappears.
4. Tap **Test this phone** for each family member: each answers within 20 seconds, with the answer shown under the name.
5. Stop the service without the app knowing: set battery use to Restricted for a minute, then back to Unrestricted, and leave the phone locked. Within about 30 minutes the phone is sharing again by itself (check-in alarm, background job or the server's revive push). Repeat with battery left Optimized and Location "Only while using the app": the phone sounds "Location sharing stopped", and tapping it resumes.
6. Nobody opens the app on a locked phone; carry it out of and into a saved place. Both alerts arrive on the other phones.
7. Leave a phone switched off for two hours: the rest of the family gets one "Location sharing stopped" notice (after the third unanswered revive, about 2.5 hours in), and no second one that day.
8. Sign out and in as the same person: the tracking notification returns within a few seconds without tapping Enable. Sign in as a different family member: sharing stays off.
9. Restart the phone and do not open the app: sharing resumes, or the phone sounds "Location sharing stopped".
10. A phone still on 1.9.8 keeps joining as before, is never sent a revive push, and reads "Not reported" in Family phones.
11. Switch a phone with both settings right off (or put it in flight mode) for an hour: Family phones shows it as "Not reachable right now" with the number of restart requests, not as "Starts by itself". Switch it on again: it returns to "Starts by itself" once it has uploaded.

## Play launch release (1.9.8)

The answers and texts for every Play Console form are in [PLAY_CONSOLE_SUBMISSION.md](PLAY_CONSOLE_SUBMISSION.md). This is the release to upload to the closed testing track.

Deploy the website first (a push to `main`; the deploy creates `user_consents` and `content_reports`), then build and release 1.9.8.

- **Sign-up** now asks for a date of birth (13 or older, checked on the server and not stored) and acceptance of the Terms and Privacy Policy. Each new account gets two rows in `user_consents`.
- **Subscription screen** has a Relatives Terms of Service button under the Privacy Policy button.
- **Advertising ID**: the manifest removes `com.google.android.gms.permission.AD_ID`. Answer "No" to the advertising ID question in Play Console.
- **Mapbox SDK**: the unused native dependency and its download token are gone from the build.

Checks for 1.9.8:

1. `./gradlew --max-workers=1 :app:testDebugUnitTest :app:lintRelease :app:bundleRelease` passes.
2. The merged manifest has no `AD_ID` permission: open `app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml` and search for `AD_ID`, or in Android Studio open `AndroidManifest.xml` and use the Merged Manifest tab.
3. The bundle contains no Mapbox library: `unzip -l app/build/outputs/bundle/release/app-release.aab | grep -i mapbox` prints nothing.
4. On a phone with the release build: create a family with a date of birth under 13 (blocked), then as an adult without ticking the box (blocked), then normally (works). Open Subscription and tap Relatives Terms of Service and Relatives Privacy Policy; both open in the app.
5. In Messages, open the menu on another person's message, choose Report, and confirm it appears at `/admin/content-reports.php` (platform administrators only).

## Crash reports and joining while closed (1.9.7)

Deploy the website first (a push to `main`; the deploy creates `app_crash_reports`), then build and release 1.9.7.

- **Crash reports.** The app records every crash with its stack trace, and on Android 11+ the freezes (ANRs) and native crashes Android kept, including those from the two weeks before the update. It sends them to `api/app/crash-report.php` the next time it runs while signed in. Each row names the version that crashed: `older` with code 0 means a version before 1.9.7 (Android keeps no stack trace for those Java crashes; Play Console's Android vitals has them). Read them in phpMyAdmin: `SELECT created_at, app_version, version_code, sdk_int, device, kind, description, LEFT(trace, 2000) FROM app_crash_reports ORDER BY id DESC LIMIT 50;`. Declare "Crash logs" (App info and performance, collected, not shared, for app functionality and analytics) in Play's Data safety form.
- **Joining while closed.** A phone whose location is set to "Allow all the time" now starts sharing from a start push whenever Android allows it: a high-priority push, Android 11 or older, or battery use set to Unrestricted. The Wake button now sends at high priority. Turning sharing on offers to open the phone's settings to set battery use to Unrestricted, and Tracking > Settings shows "Joins when family open the map" with a button to fix it.
- **When a phone cannot join**, it no longer drops the start push in silence. Location off, blocked tracking notifications or missing "Allow all the time" are reported to the map ("Open the app on this phone to join"), and the phone shows a heads-up prompt on the new "Family map requests" channel saying what to fix. Only the first prompt of a map session makes a sound; the server's repeat about every 5 minutes updates it quietly. That prompt is no longer cleared when the app process restarts.
- **Signed out on the server**: the phone now says "Location sharing stopped. Sign in…" instead of stopping silently.

Phone checks for 1.9.7, on a Samsung and one other brand:

1. Location "Allow all the time", battery Optimized, app swiped away, screen off for 10 minutes: open Tracking on another phone. The phone joins within about 15 seconds, or shows the join prompt with sound and the map says why.
2. Same with battery Unrestricted: the phone joins every time.
3. Location set to "Only while using the app": the prompt asks for Allow all the time; Tracking > Settings shows "Only while Relatives is open".
4. Location switched off in Quick Settings: the prompt says to turn Location on, and the map shows the phone as needing to be opened.
5. A day later, `app_crash_reports` holds no new rows with `version_code` 17 (rows marked `older` are crashes from before the update).

## Family live tracking (1.9.6)

### Deploy order

1. Deploy the website first. A push to `main` runs the deploy workflow. It tests the tracking server, applies `tracking/migrations/006_live_invites.sql` through `maintenance/release-check.php`, and deploys. Wait for the run to pass.
2. Then build the signed 1.9.6 bundle from `main` with the Play upload key and release it on the internal track. Phones on 1.9.5 keep working against the new server, but they check in every 30 seconds and the map labels them "Update the app for real-time".
3. Ask each family member to open the app once after updating. This registers the phone for live invitations even where Android refuses to restart tracking in the background.

### What changes on phones

- While anyone has the Tracking map open, every sharing phone joins the family session by itself and sends a GPS fix every 5 seconds. The map refreshes every 2 seconds and keeps the viewer's screen on. A map left untouched for 30 minutes pauses live mode.
- With nobody watching, a still phone checks in about every 10 minutes, also in deep sleep. A driving phone reports about every 5 seconds and a walking phone about every 30 seconds.
- Phone geofences no longer expire. Movement near a zone opens a short GPS window, so arrivals and departures are noticed quickly. Crossings uploaded up to 10 minutes late still notify.
- Battery Saver alone no longer slows tracking. Below 20% and below 10% battery tracking slows down as before.
- If Android stops sharing and does not allow it to restart, the phone shows "Location sharing paused · Tap to resume".

### Server switches

All are optional environment variables. Leave them unset for the defaults.

- `TRACKING_LIVE_SAMPLE_MS` (default 5000, range 2000-30000): fix interval while anyone watches.
- `TRACKING_LIVE_REINVITE` (default on, `0` turns it off): invite phones that have not joined again while a viewer stays on the map.
- `TRACKING_FAMILY_LIVE_REPLY` (default on, `0` turns it off): report the live session in every upload reply, which also lets phones send position-less check-ins.
- `TRACKING_DRIVING_INTERVAL` (default 5, range 3-30 seconds): fix interval while driving with nobody watching.

### Play Console

After the internal track has run for a few days, check Android vitals for excessive partial wake locks. The app holds two named wake locks: `Relatives:FamilyLive` while a family member watches the map, and `Relatives:Upload` for at most 45 seconds while a trigger or position is handled.

### Phone checklist

Use at least three phones on 1.9.6 in one family, plus one phone on 1.9.5. Include a phone without Google Play services if the family uses one.

1. Open Tracking. Every phone shows Live within 12 seconds. A moving phone's position stays under 10 seconds old for 5 minutes with its screen off. A still phone shows checked in under 20 seconds ago. The viewer's screen stays on.
2. Use aeroplane mode for 20 seconds while Tracking opens, and for 40 seconds mid-session. The phone rejoins by itself.
3. The viewer switches to another app for 10 seconds: no phone leaves Live. The viewer closes Tracking: phones return to normal within about 40 seconds. Leave the map untouched for 30 minutes: it pauses with a banner, and a tap resumes.
4. The 1.9.5 phone still appears, labelled "Update the app for real-time".
5. Swipe the app away from recent apps, with and without "Allow all the time" location, and leave it for 30 minutes. Restart a phone without opening the app: sharing resumes, or "Location sharing paused" appears. Android's **Force stop** in app settings halts every alarm and geofence until the app is opened again; record it separately.
6. Nobody watching: leave a phone untouched for 2 hours, and run `adb shell dumpsys deviceidle force-idle`. Check-ins arrive every 10-15 minutes and the phone never shows offline.
7. Tracking closed: drive out of a 200 m zone after resting; pick the phone up, wait 4 minutes, then drive out; walk into a 100 m zone. Repeat with the app swiped away for 15 minutes, and after switching Location off and on. Record the seconds to each notification.
8. Driving with nobody watching: about one position every 5 seconds. Walking: about one every 30 seconds.
9. Battery Saver alone (no slow-down), below 20%, below 10%; Location off and on mid-session; sign in again mid-session.
10. After a day: compare battery drop and `adb shell dumpsys batterystats` wake-lock time with 1.9.5. Check server row counts and the prune jobs.
