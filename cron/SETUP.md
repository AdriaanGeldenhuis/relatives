# Relatives release and scheduled jobs

## Release sequence

1. On staging, verify the deployed revision, PHP 8.2 or newer, the web and CLI PHP extensions, the Firebase project and signing package, and the active crontab. Match the Play credentials to the APK under test.
2. Rehearse the database upgrade on a backup clone. Apply the privacy, notification, calendar sync, Holiday, and tracking migrations required by the installed schema. Convert a legacy tracking schema with a preserved copy and reconcile history and places by family and capture time. Apply `tracking/migrations/003_tracking_reliability.sql`, `tracking/migrations/004_tracking_evidence.sql`, and `migrations/app-reliability-v1.sql` with the MariaDB or MySQL CLI. The latter contains chat revision triggers and widens the message attachment column.
3. Configure `OPENWEATHER_API_KEY` in the site environment using a rotated key. The Weather page's hourly forecast, UV and air quality come from Open-Meteo: set `OPEN_METEO_API_KEY` to use its commercial customer API, because its free endpoints are for non-commercial use only. Without it the free endpoints are used, and if Open-Meteo fails the page falls back to OpenWeather's 3-hour forecast. Configure the protected Firebase HTTP v1 service account and Mapbox as described by the hosting setup. Generate a VAPID key pair with the installed PHP Web Push library and set `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT`. Enable browser registration with `WEB_PUSH_ENABLED=1` after testing opt-in and display. Run `php maintenance/release-check.php /path/to/relatives` on the host.
4. Deploy PHP, then send the Android build to the Play internal track. Test Wake with both phones, including a locked recipient and account revocation. Run the accuracy, quiet Wake, geofence and battery checks in the Android release guide. The website deploy applies migration 004 before syncing the application files. Test browser push on Chromium, Firefox, Safari, and an iPhone or iPad Home Screen install. Widen rollout when the device, latency, and battery checks pass. The site workflow checks schema and dependencies before syncing the website.
5. To pause new Web Push registrations and sends, set `WEB_PUSH_ENABLED=0`. If `PUSH_OUTBOX_ENABLED=0`, location notices are retained in the inbox and other supported categories fall back to legacy Android delivery. To pause only location alert delivery, set `TRACKING_GEOFENCE_DELIVERY=0`. Keep the compatible database additions during rollback.

## Cron

Push retries, calendar reminders, the daily weather update and the tracking watchdog must run within a minute of their time. Everything else runs every two hours or nightly. Three things can drive the minute jobs, and they never overlap (each job holds its own lock, and a tick runs at most once every 55 seconds):

1. **The tick URL (use this on xneelo).** xneelo's Cronjob Manager allows at most 10 jobs and none more often than once every two hours. Add a key to the site's `.env` (at least 32 random characters, for example from `php -r 'echo bin2hex(random_bytes(32)), PHP_EOL;'`):

   ```
   CRON_TICK_KEY=<the key>
   ```

   Then have an external scheduler (for example cron-job.org, free) call this URL once a minute. It answers `204 No Content`; a wrong key answers `404`:

   ```
   https://www.relatives.co.za/cron/tick.php?key=<the key>
   ```

2. **Site traffic.** Where PHP runs under PHP-FPM or LiteSpeed, any page or API request starts a due tick after its response has been sent, so nobody waits. This alone is not enough for an early-morning weather update when nobody is using the site. Set `CRON_TICK_TRAFFIC=0` to switch it off.

3. **An every-minute crontab line**, on hosts that allow one: `* * * * * /usr/bin/php /path/to/relatives/cron/minute-jobs.php`. The single-job scripts (`push-deliveries.php`, `notification-reminders.php`, `weather-notifications.php`) still work on their own.

xneelo Cronjob Manager entries (8 of the 10 allowed). Use the command format `/usr/bin/php-wrapper /usr/www/users/<ftp user>/<site folder>/<script>`, with the same site folder the deploy uses (the `DEPLOY_PATH` repository secret):

| When | Script |
| --- | --- |
| Every 2 hours, minute 5 | `cron/minute-jobs.php` (backstop if the tick URL stops) |
| Every 2 hours, minute 25 | `cron/reconcile-google-play.php` (Play Store subscriptions) |
| Every 2 hours, minute 35 | `cron/reconcile-app-store.php` (App Store subscriptions) |
| Daily 03:00 | `cron/notification-cleanup.php` |
| Daily 03:05 | `maintenance/cleanup.php` |
| Daily 03:10 | `tracking/jobs/prune_reliability.php` |
| Daily 03:15 | `tracking/jobs/prune_events.php` |
| Daily 03:20 | `tracking/jobs/prune_history.php` |

The same schedule as a crontab, for a host with a normal crontab and every-minute jobs (server clock Africa/Johannesburg):

```crontab
* * * * * /usr/bin/php /path/to/relatives/cron/minute-jobs.php
*/15 * * * * /usr/bin/php /path/to/relatives/tracking/jobs/recompute_geofence_states.php
7 * * * * /usr/bin/php /path/to/relatives/cron/reconcile-google-play.php
17 * * * * /usr/bin/php /path/to/relatives/cron/reconcile-app-store.php
0 3 * * * /usr/bin/php /path/to/relatives/cron/notification-cleanup.php
5 3 * * * /usr/bin/php /path/to/relatives/maintenance/cleanup.php
10 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_reliability.php
15 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_events.php
20 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_history.php
```

Remove the old duplicate reminder entries (`birthday-reminders.php`, `event-reminders.php`, now aliases) and the retired `tracking/jobs/wake_keepalive.php` entry. `reconcile-google-play.php` exits with an error until Google Play is configured; leave it out if the Android app sells no subscriptions.

Live tracking does not depend on cron. Family live sessions and Wake never use it. The tracking watchdog does: once a minute it asks sharing phones that have been silent for 15 minutes to start again (job `tracking-watchdog`, `TRACKING_WATCHDOG=0` switches it off), so a phone whose tracking Android stopped comes back without anyone opening the app. Site traffic alone runs it only while someone is using Relatives, so set up the tick URL above. A location alert is sent right after the upload that caused the crossing, and a send that failed is tried again by the minute jobs and, where PHP runs under PHP-FPM or LiteSpeed, also after later phone uploads (`PushOutbox::drainAfterResponse` in `tracking/api/batch.php`). Elsewhere a phone would have to wait for that retry, so it is skipped and the tick URL above is what retries alerts: set it up when this is deployed. `recompute_geofence_states.php` is optional: zone sides are recorded when a zone is saved and by every upload, and the job never sends an alert, so it is left out on xneelo.

Check `scheduled_job_status` for the push, weather, reminder, tracking watchdog, geofence, and maintenance jobs; `minute-tick-url` and `minute-tick-traffic` show when the URL and site traffic last ran the minute jobs. The push job logs the age of the oldest due delivery. Review failed delivery states and distinguish provider acceptance from a device receipt.

## Notifications: behaviour and diagnosis

- The daily weather update is sent once a day at the time saved in Notifications → Settings, on the first minute job after that time. If no minute job runs then, it is still sent up to 4 hours late, never later. A failed build (for example OpenWeather down) is logged with its reason in `logs/php_errors.log` and retried every 5 minutes.
- Quiet hours lower alerts instead of dropping them: during quiet hours a push arrives without sound or vibration. Notifications → Settings sets one quiet period for every kind (stored on each `notification_preferences` row). High and urgent alerts (reminders, tasks due, alarms, SOS) and tests the person asks for keep their sound.
- Alerts show what happened: the chat message itself, or the notification's title and text ("Shopping List Updated" / "Sam added "Milk" to Groceries"). A person who turns off Show previews in Notifications → Settings (`notification_settings.show_previews = 0`, applied by `migrations/notification-settings-v1.sql`) gets only the sender and kind, such as "Sam · New message". Weather updates and requested tests always show their text, location alerts always say who arrived where, and Who Did That? rounds never show the question.
- A phone receives push only while the signed-in session that registered it is live. Opening the app signed in registers it again.
- To find where one person's notifications stop, run on the host:

```bash
php /path/to/relatives/maintenance/notification-doctor.php <user id or email>
```

It checks Firebase sign-in, the OpenWeather key, the minute jobs and what drives them, the weather schedule and preferences, each registered phone and its session, and what happened to the last weather alerts, then lists findings. Add `--send-weather` to send the weather update immediately and print what the push service answered for each device.

## iPhone subscriptions (App Store)

1. Apply `migrations/ios-app-store-v1.sql` with the MySQL or MariaDB client (the deploy does not copy SQL files).
2. In App Store Connect create an In-App Purchase key (Users and Access → Integrations → In-App Purchase). Store the `.p8` above `public_html`, beside `firebase-service-account.json`, readable by PHP only.
3. Set in the site environment: `APPLE_BUNDLE_ID=za.co.relatives.app`, `APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY_PATH` (the `.p8` path) and `APPLE_SANDBOX_FAMILY_IDS` (comma-separated family ids that sandbox purchases may activate: the App Review account's family and test families). `APPLE_SHARED_SECRET` is no longer read; remove it.
4. App Store Connect → the app → App Information → App Store Server Notifications: Production and Sandbox URL `https://www.relatives.co.za/api/subscription/app-store-notifications.php`, Version 2.
5. Add the `reconcile-app-store.php` line above to the crontab. It runs hourly (every two hours on xneelo); a subscription is due again 50 minutes after its last check, and a lapsed one is followed for 65 days (Apple retries a failed payment for up to 60). Once the notification URL is live, add `'app_store_notifications' => ['notification_uuid']` to the required tables in `maintenance/release-check.php`, so a deploy without the migration fails early.

