# Relatives release and scheduled jobs

## Release sequence

1. On staging, verify the deployed revision, PHP 8.2 or newer, the web and CLI PHP extensions, the Firebase project and signing package, and the active crontab. Match the Play credentials to the APK under test.
2. Rehearse the database upgrade on a backup clone. Apply the privacy, notification, calendar sync, Holiday, and tracking migrations required by the installed schema. Convert a legacy tracking schema with a preserved copy and reconcile history and places by family and capture time. Apply `tracking/migrations/003_tracking_reliability.sql`, `tracking/migrations/004_tracking_evidence.sql`, and `migrations/app-reliability-v1.sql` with the MariaDB or MySQL CLI. The latter contains chat revision triggers and widens the message attachment column.
3. Configure `OPENWEATHER_API_KEY` in the site environment using a rotated key. Configure the protected Firebase HTTP v1 service account and Mapbox as described by the hosting setup. Generate a VAPID key pair with the installed PHP Web Push library and set `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT`. Enable browser registration with `WEB_PUSH_ENABLED=1` after testing opt-in and display. Run `php maintenance/release-check.php /path/to/relatives` on the host.
4. Deploy PHP, then send the Android build to the Play internal track. Test Wake with both phones, including a locked recipient and account revocation. Run the accuracy, quiet Wake, geofence and battery checks in the Android release guide. The website deploy applies migration 004 before syncing the application files. Test browser push on Chromium, Firefox, Safari, and an iPhone or iPad Home Screen install. Widen rollout when the device, latency, and battery checks pass. The site workflow checks schema and dependencies before syncing the website.
5. To pause new Web Push registrations and sends, set `WEB_PUSH_ENABLED=0`. If `PUSH_OUTBOX_ENABLED=0`, location notices are retained in the inbox and other supported categories fall back to legacy Android delivery. To pause only location alert delivery, set `TRACKING_GEOFENCE_DELIVERY=0`. Keep the compatible database additions during rollback.

## Cron

Use the production PHP CLI binary with an absolute site path. Route output to a private rotating log outside the web root. This example uses a server clock set to Africa/Johannesburg.

```crontab
* * * * * /usr/bin/php /path/to/relatives/cron/push-deliveries.php
* * * * * /usr/bin/php /path/to/relatives/cron/notification-reminders.php
* * * * * /usr/bin/php /path/to/relatives/cron/weather-notifications.php
*/15 * * * * /usr/bin/php /path/to/relatives/tracking/jobs/recompute_geofence_states.php
7 * * * * /usr/bin/php /path/to/relatives/cron/reconcile-google-play.php
17 * * * * /usr/bin/php /path/to/relatives/cron/reconcile-app-store.php
0 3 * * * /usr/bin/php /path/to/relatives/cron/notification-cleanup.php
5 3 * * * /usr/bin/php /path/to/relatives/maintenance/cleanup.php
10 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_reliability.php
15 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_events.php
20 3 * * * /usr/bin/php /path/to/relatives/tracking/jobs/prune_history.php
```

Use the single Calendar and Schedule reminder entry. It includes birthdays, anniversaries, and calendar sync. Remove the old duplicate reminder entries during cutover. Remove the retired `tracking/jobs/wake_keepalive.php` cron entry. Sharing devices use Android tracking and its restart worker.

Some hosts limit cron: xneelo's Cronjob Manager allows at most 10 jobs and none more often than once every two hours, so the every-minute lines cannot run there. Tracking does not depend on them. Family live sessions and Wake never use cron. A location alert is sent right after the upload that caused the crossing, and a send that failed is tried again after later phone uploads (`PushOutbox::drainAfterResponse` in `tracking/api/batch.php`), so `push-deliveries.php` is a backstop there, at whatever interval the host allows. `recompute_geofence_states.php` is optional: zone sides are recorded when a zone is saved and by every upload, and the job never sends an alert. Leaving it out brings the list to 10 lines. The reminder and weather jobs are only as punctual as their own schedule.

Check `scheduled_job_status` for the push, weather, reminder, geofence, and maintenance jobs. The push job logs the age of the oldest due delivery. Review failed delivery states and distinguish provider acceptance from a device receipt.

## Notifications: behaviour and diagnosis

- The daily weather update is sent once a day at the time saved in Notifications → Settings. If the cron misses that minute it is still sent up to 4 hours late, never later. A failed build (for example OpenWeather down) is logged with its reason in `logs/php_errors.log` and retried every 5 minutes.
- Quiet hours lower alerts instead of dropping them: during a category's quiet hours a push arrives without sound or vibration. High and urgent alerts and tests the person asks for keep their sound.
- Weather updates and requested tests show their text on the lock screen. Chat, location and other family alerts still show only the sender and category.
- A phone receives push only while the signed-in session that registered it is live. Opening the app signed in registers it again.
- To find where one person's notifications stop, run on the host:

```bash
php /path/to/relatives/maintenance/notification-doctor.php <user id or email>
```

It checks Firebase sign-in, the OpenWeather key, both cron jobs, the weather schedule and preferences, each registered phone and its session, and what happened to the last weather alerts, then lists findings. Add `--send-weather` to send the weather update immediately and print what the push service answered for each device.

## iPhone subscriptions (App Store)

1. Apply `migrations/ios-app-store-v1.sql` with the MySQL or MariaDB client (the deploy does not copy SQL files).
2. In App Store Connect create an In-App Purchase key (Users and Access → Integrations → In-App Purchase). Store the `.p8` above `public_html`, beside `firebase-service-account.json`, readable by PHP only.
3. Set in the site environment: `APPLE_BUNDLE_ID=za.co.relatives.app`, `APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY_PATH` (the `.p8` path) and `APPLE_SANDBOX_FAMILY_IDS` (comma-separated family ids that sandbox purchases may activate: the App Review account's family and test families). `APPLE_SHARED_SECRET` is no longer read; remove it.
4. App Store Connect → the app → App Information → App Store Server Notifications: Production and Sandbox URL `https://www.relatives.co.za/api/subscription/app-store-notifications.php`, Version 2.
5. Add the `reconcile-app-store.php` line above to the crontab. It runs hourly; a subscription is due again 50 minutes after its last check, and a lapsed one is followed for 65 days (Apple retries a failed payment for up to 60). Once the notification URL is live, add `'app_store_notifications' => ['notification_uuid']` to the required tables in `maintenance/release-check.php`, so a deploy without the migration fails early.

