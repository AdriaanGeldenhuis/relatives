# Family Tracking V2

Real-time family location tracking with geofences, alerts, and events.

## Features

- **Live Location Tracking** - Real-time family member locations
- **Family live sessions** - Opening Tracking starts a shared session. Android 1.9.6 phones send a GPS fix every 5 seconds while a viewer stays on the map; older apps check in every 30 seconds.
- **Android tracking policy** with Off, Normal and Active. Normal and Active use movement-based tracking with low-power stationary check-ins.
- **Geofences** - Define zones with enter/exit alerts
- **Places** - Mark important locations (home, work, school)
- **Events Feed** - Timeline of all location events
- **Directions** - Person-to-person and person-to-place routing

## Directory Structure

```
/tracking/
  /app/          - Web UI (Mapbox fullscreen)
  /api/          - REST endpoints
  /core/         - Bootstrap, repos, services
  /jobs/         - Scheduled maintenance tasks
  /migrations/   - Database schema
```

## Documentation

- `STACK_INTEGRATION.md` - Auth/session/DB integration patterns
- `DESIGN.md` - Architecture and design decisions
- `MEMCACHE.md` - Cache keys and TTLs

## Requirements

- PHP 8.0+
- MySQL 5.7+ / MariaDB 10.3+
- Memcached (recommended)
- Mapbox API key

## API Endpoints

### Sessions
- `POST /api/live_session.php` - Start, renew, or leave a family session from a visible Tracking map
- `POST /api/keepalive` - Keep live session active
- `GET /api/session_status.php` - Read the Android tracking policy and legacy session state
- `POST /api/wake_devices.php` - Request one fresh fix from eligible family installations
- `POST /api/wake_ack.php` - Authenticate and acknowledge the receiving installation
- `GET /api/wake_pending.php?device_id=…` - Recover an active refresh for this installation
- `GET /api/monitor_regions.php` - Read boundary geometry for a sharing phone
- `GET /api/wake_status.php?request_id=…` - Read refresh progress for the signed-in family
- `POST /api/phone_receipt.php` - A phone acknowledges a start or revive push and says what it could do
- `GET /api/phone_health.php` - Each family phone's ability to start by itself and its last contact; `POST` sends one test push

### Location
- `POST /api/location` - Submit single location
- `POST /api/batch` - Submit multiple locations
- `GET /api/current` - Get family current locations
- `GET /api/history` - Get location history

### Settings
- `GET /api/settings_get` - Get family tracking settings
- `POST /api/settings_save` - Save settings

### Places
- `GET /api/places_list` - List family places
- `POST /api/places_add` - Add place
- `DELETE /api/places_delete` - Remove place

### Geofences
- `GET /api/geofences_list` - List family geofences
- `POST /api/geofences_add` - Create geofence
- `PUT /api/geofences_update` - Update geofence
- `DELETE /api/geofences_delete` - Delete geofence

### Events & Alerts
- `GET /api/events_list` - Get events feed
- `GET /api/alerts_rules_get` - Get alert rules
- `POST /api/alerts_rules_save` - Save alert rules

### Navigation
- `GET /api/directions` - Get route between points

## Privacy

- Respects `users.location_sharing` setting
- Family isolation enforced on all queries
- Session-based auth (no custom tokens)

---

## Native App Contract

This section documents the requirements for native iOS/Android apps to integrate with the tracking API.

### Authentication

Native apps use the same session-based authentication as the web app:

1. User logs in via web or app (creates PHP session)
2. Session cookie (`RELATIVES_SESSION`) is stored and sent with all requests
3. No separate API tokens for tracking
4. A sign-in ends after 30 days without use. Every tracking request counts as use: when fewer than 23 days are left the server extends the sign-in to 30 days, so a phone that only shares in the background stays signed in. The browser cookie lasts a year and is sent again on page loads. For the tracking endpoints and other requests that check the `sessions` row, that row decides when a sign-in ends, not the cookie; older endpoints that read only the PHP session rely on its 30-day lifetime and do not see a revoked row.

### Location Payload

```json
{
    "lat": -26.2041,
    "lng": 28.0473,
    "accuracy_m": 10.5,
    "speed_mps": 5.2,
    "bearing_deg": 180.0,
    "altitude_m": 1500.0,
    "recorded_at": "2024-01-15T14:30:00Z",
    "device_id": "abc123-device-uuid",
    "platform": "ios",
    "app_version": "2.1.0"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `lat` | float | Yes | Latitude (-90 to 90) |
| `lng` | float | Yes | Longitude (-180 to 180) |
| `accuracy_m` | float | No | Horizontal accuracy in meters |
| `speed_mps` | float | No | Speed in meters per second |
| `bearing_deg` | float | No | Bearing/heading (0-360) |
| `altitude_m` | float | No | Altitude in meters |
| `recorded_at` | string | No | ISO 8601 timestamp (defaults to now) |
| `device_id` | string | No | Unique device identifier |
| `consent_scope` | UUID | No | A new ID each time this installation explicitly starts sharing |
| `platform` | string | No | "ios" or "android". Both count as native phones: they can pick up a pending Wake from an upload, take the map pin over from a browser tab, and take it over from a member's other phone that stands still |
| `app_version` | string | No | App version string |

The iPhone app registers its push token with `device_type: "ios"` and the same `installation_id`, `wake_capability` and `device_info.family_live` fields as Android, so Wake and family live sessions treat both platforms alike. Silent pushes to iPhones are rationed (see Location and Wake acknowledgements).

### Android schedule

Fetch `data.tracking_policy` from `session_status.php` on activation and reconnect. Upload acknowledgements include the same policy as `data.server_settings`. The policy provides `allowed`, `mode`, `moving_interval`, `idle_interval`, `min_accuracy_m`, and server time in milliseconds. Mode 0 suspends collection. Normal and Active use a single quiet ongoing foreground service notification and low-power stationary tracking. Normal (mode 1) is real time only while a family live session runs: with the map closed its `moving_interval` equals `idle_interval` (600 seconds) and `driving_accuracy` is false, so a phone sends one position per ten minutes whether it moves or not. Active (mode 2) also follows movement with the map closed: 30 seconds while moving and `driving_interval` with GPS while driving. Both sample faster when observing a nearby boundary.

Android 1.9.10 makes one GPS attempt (25 seconds at most) when a pulse's own fix is rough and does not agree with the phone's last good position, and reports the better of the two. Attempts are at least 8 minutes apart, 30 minutes after one that found nothing, and never below 10% battery. While live it uses GPS at every battery level; below 10% it only slows to one fix per 30 seconds.

### Family live sessions

Apply migrations 005, 006 and 007 before enabling the map and phone protocol. The deploy workflow applies them through `maintenance/release-check.php`.

A visible map renews its viewer lease every 30 seconds. Each viewer lease lasts 75 seconds. The first viewer starts one session for the family and sends one start push to each eligible Android or iPhone installation. When the last viewer leaves, the session stays joinable for a 30-second grace, so a quick app switch does not end it. While a viewer stays, the server invites phones that have not checked in again: 30 and 60 seconds after an unanswered first invitation, then every 90 seconds for a phone that was live in the last 5 minutes, every 3 minutes otherwise, and every 5 minutes for a phone that must be opened first. When Firebase accepted none of a dispatch (sign-in or time budget failed), the whole dispatch is retried once at the next renewal. A map that gets no input for 5 minutes (touch, key, wheel or mouse movement) releases its viewer lease and shows "Live view paused"; any tap or key resumes it. Positions keep refreshing at the normal rate meanwhile.

Every lease carries `id`, `remaining_ms`, `pulse_ms` (30000) and `sample_ms` (5000 by default, `TRACKING_LIVE_SAMPLE_MS`). Every accepted `batch.php` reply carries `family_live`: the family's active lease plus `joinable` and `server_time_ms`, or null when no session is running. `joinable` is false during the leave grace. Set `TRACKING_FAMILY_LIVE_REPLY=0` to leave it out.

Android 1.9.6 joins from a start push, from `family_live` in any upload reply, or from `session_status.php`. While live it takes a fix every `sample_ms` and sends each one at once with `live_pulse` (`session_id`, `device_id`). It checks in at least every 15 seconds and leaves only when the server says the session is over, or two minutes after its lease without any successful answer. Android 1.9.5 sends `live_pulse` every 30 seconds and sleeps until its lease ends, so a pulse reply always grants at least 45 seconds.

With nobody watching, a still phone sends `check_in: {device_id}` with an empty `locations` array about every 10 minutes when its new fix adds nothing to its last good position. The reply's `checked_in` is true when the contact was recorded. Older servers answer 422, and the phone sends the fix instead. The policy's `driving_interval` (5 seconds by default, `TRACKING_DRIVING_INTERVAL`, 3-30) sets the fix interval while driving.

**Rough fixes and good pins.** A fix is good when its accuracy is 60 m or better (or the family's Min Accuracy, if that is smaller). A rough fix from the phone that owns a good pin never replaces it at once (`LocationQuality::selection`). When its uncertainty circle reaches the pin it only confirms it (`selection: confirm`): the pin keeps its coordinate and capture time, `seen_ms` records the contact, and a pin that was moving a minute or more earlier comes to rest. When it disagrees it is kept aside in `pending_fix_json`: for a moving pin until 20 seconds after the pin's capture; for a pin standing still for 15 minutes when nothing repeats it, or 3 minutes from the first report once a later rough fix in the same area repeats it. A rough fix back at the pin drops the one kept aside, so a single stray cell-tower or Wi-Fi position is never shown.

`current.php` returns `seen_at_ms` (latest contact, including check-ins) and `app_version` for each member. The map keeps a phone's last contact and a fix's capture time separately, polls every 2 seconds while it holds a live lease, and labels phones below 1.9.6 "Update the app for real-time". Phones using the website participate while their Tracking tab is visible and location sharing is enabled. Locked-screen iPhone participation requires a native iOS client.

### Phone health, push receipts and the watchdog

Migration 007 adds `tracking_phone_health` (one row per installation) and `received_ms`/`reason` on `tracking_live_phones`.

**Health.** App 1.9.9 and newer add to `device_info` in `POST /api/fcm/register.php`: `auto_start` (`ready`, `background_location`, `battery`, `notifications`, `location_off` or `off`: whether Android lets this phone start sharing while Relatives is closed), `revive: true`, `app`, `os`, `maker` and `standby`. It registers again whenever `auto_start` changes. `wake_capability` keeps its meaning for older apps.

**Receipts.** The phone answers every tracking push at once with `POST /tracking/api/phone_receipt.php` (JSON, session cookie): `type` (`family_live_start` or `tracking_revive`), `device_id`, `session_id` (live start only), `priority` (`high` or `normal`, as Android delivered it), `result` (`joining`, `revived`, `alive` or `open_required`) and `reason` (an `auto_start` value or null). Only the sign-in that registered the installation may answer for it. `open_required` marks the phone as needing to be opened, as the older `live_session.php` action `open_required` still does.

**Map.** `current.php` adds to each member `live_phone.answered` (the phone acknowledged its latest start push), `live_phone.reason` and `phone_health` (`auto_start`, `heard_ms`, `reports`). The map shows "Waking phone…", then "No answer · …" with the setting to change when the phone reported one, "Phone answered · getting position", or "Open Relatives on this phone · …".

**Settings.** `GET /tracking/api/phone_health.php` lists every family member's phone for Tracking settings. `POST` with `{"action":"test","user_id":N}` and the page's CSRF token sends that member's phone one revive push (once a minute per phone); the phone has answered when its `push_ms` is newer than the returned `test_ms`. A phone that reports `ready` but has not been heard from for the watchdog's quiet time is shown as "No recent check-in", "Not reachable right now" (restart pushes since then went unanswered) or "Answers, needs opening", never as "Starts by itself".

**Watchdog.** `TimedJobs::tick()` runs `PhoneWatchdog::run()` once a minute as job `tracking-watchdog`. A sharing, signed-in Android phone that advertises `revive` and whose member has not been heard from for 15 minutes is sent one high-priority `tracking_revive` data push (`recipient_user_id`, `installation_id`, `sent_at_ms`). The app checks in if it is running, restarts sharing if Android allows it, and otherwise shows "Location sharing stopped" on the phone. Unanswered attempts back off: 30 minutes, 2 hours, 6 hours, then every 12 hours; the count starts again once the phone is heard from. After three unanswered attempts the rest of the family gets one "Location sharing stopped" notice a day, under the family's alert switch and quiet hours. `TRACKING_WATCHDOG=0` switches it off. Phones on 1.9.8 and older are never sent this push.

The Firebase access token is kept for its hour in the shared cache, encrypted with a key derived from the service account key, so a request that sends pushes does not first sign in to Google.

### Location and Wake acknowledgements

Send up to 100 fixes in `POST /tracking/api/batch.php`. Assign an installation `device_id` and a stable `client_event_id` to every queued fix. Capture time can be sent as UTC `recorded_at_ms` or in the supported `recorded_at` format. Read each result by its index and event ID. `stored` and `duplicate` acknowledge a persisted fix. `skipped` and `error` are permanent point outcomes with a reason. Retain points whose acknowledgement is missing or whose transport failed. A 401 requires sign-in. A 403 with `location_sharing_disabled` requires renewed consent. A `tracking_disabled` result suspends collection.

The signed-in viewer sends `client_request_id`, `mode` (`manual` or `automatic`), and the page's CSRF token. A family refresh is coalesced for up to 60 seconds. Android uploads or reconnects can pick up a pending request if the data message was delayed. The installation acknowledges with `request_id`, `device_id`, and its state. After `acquire`, attach `wake_request_id` to the fresh fix. Dispatch and receipts are internal. Only a committed observation selected as the current map position confirms a refresh.

Silent pushes (`wake_tracking`, `family_live_start`) carry an APNs background block for iPhone tokens. iOS allows an app only a few background pushes an hour, so the server sends at most one silent push per iPhone installation every `TRACKING_IOS_SILENT_GAP` seconds (default 1200, range 300-3600). A Wake a person tapped (`mode: "manual"`) is always sent. A held iPhone stays a target and picks the request up from `pending_wake` or `family_live` in its next upload reply. Android is not rationed.

Migration 004 adds evidence timestamps and boundary versions. An upload near an uncertain edge holds the last confirmed side, and the repair job only seeds unknown state. An ordered delayed crossing may appear in Events after the push delivery window has elapsed. Confirmed live alerts persist their event and outbox entries in the location transaction.

Saving a zone or place takes each sharing member's side from their current pin, so their first crossing afterwards alerts. A pin is used when its phone made contact in the last 30 minutes, the position was at most 10 minutes old when it arrived, and it is clear of the edge. Renaming a zone keeps its definition and every confirmed side; moving, resizing or switching it off and on starts a new one. A fix decides a side when its accuracy is 100 m or better (or the family's Min Accuracy, if that is larger); the family setting cannot switch alerts off. A crossing captured up to 30 minutes before it reaches the server notifies, and its push is kept for 15 minutes for a phone that cannot be reached. The push is sent right after the upload that caused the crossing. A send that failed is tried again by the minute jobs (`cron/tick.php` or cron, see `cron/SETUP.md`) and, under PHP-FPM or LiteSpeed, also after later uploads to `batch.php`, whichever comes first.

### Verification

Run `node --test tracking/tests/wake-ui.test.cjs` for silent map refreshes, automatic Wake and a compile check of the map page's scripts. Run `php tracking/tests/reliability.php` with `RELATIVES_TRACKING_TEST_DSN` pointed at an empty, disposable MariaDB/MySQL database named `relatives_tracking_test`. Set `RELATIVES_TRACKING_TEST_USER` and `RELATIVES_TRACKING_TEST_PASSWORD` for that fixture database if needed. `tests/reliability-smoke.sh` runs the authenticated live start, pulse, presence, leave and check-in checks over HTTP. From `App Files`, `./gradlew :app:testDebugUnitTest` runs the Android live-lease, clock and still-phone rules. See the Android release checks for rollout switches, migration order, and physical-device acceptance.
