# Server and web changes for iOS

The iOS app uses the same PHP server as Android. Today the server assumes the only native app is
Android in a number of places. This file lists every one of them, with the file and line, what to
change and why.

**A1–A4 are done (Phase 1). Nothing else in this file has been changed yet.** Line numbers refer to
commit `54ba652` on `main`.
Every change is additive: Android and browser behaviour stay as they are.

Apple and Firebase facts were checked against their documentation on 29 November 2026.

## Groups and when each is needed

| Group | What | Needed before |
|---|---|---|
| A | Recognise the iOS app, platform-neutral wording | First TestFlight build (A1–A4, **done in Phase 1**); App Review (wording) |
| B | Push: register iPhones, send APNs-shaped payloads | Phase 4 (push); **done in Phase 4**, deploy before installing that build |
| C | Tracking: treat `ios` like `android` | Phase 5–6 (sharing, Wake, live); C1–C4 **done in Phase 5a** |
| D | Subscriptions: verify App Store purchases | Phase 7 (subscriptions) |
| E | Universal Links and password AutoFill file | Phase 8 (polish) |
| F | Privacy policy and help text | App Review |

Each group can be deployed on its own. Deploy the server change before the app build that needs it,
the same order the Android release notes use.

---

## Group A — Recognise the iOS app

The iOS app adds `RelativesIOS/1` to its user agent (Android adds `RelativesAndroid/1`).

### A1. One helper instead of five string tests

New file `core/native_app.php`:

```php
<?php
declare(strict_types=1);

/** Which Relatives app sent this request: 'android', 'ios', or null for a browser. */
function relatives_native_app(): ?string
{
    $agent = $_SERVER['HTTP_USER_AGENT'] ?? '';
    return match (true) {
        str_contains($agent, 'RelativesAndroid/') => 'android',
        str_contains($agent, 'RelativesIOS/') => 'ios',
        default => null,
    };
}
```

It has no dependencies, so it can be required at the very top of a page, before the session starts,
where the current tests sit.

### A2. Keep web checkout out of both apps

| File | Line | Now | Change |
|---|---|---|---|
| `upgrade/index.php` | 4 | `str_contains(UA, 'RelativesAndroid/')` → 303 to `/profile/subscription.php` | Use `relatives_native_app() !== null` |
| `upgrade/billing.php` | 4 | same | same |
| `upgrade/create-checkout.php` | 4–9 | same test → 403 "Use Google Play to manage subscriptions." | Same helper; message "Manage your subscription in the store where you subscribed." |
| `admin/plans-public.php` | 24–25 | `$isAndroidApp` picks `/upgrade/` (which the app turns into the native purchase screen) or `relatives://subscription` | `$inApp = relatives_native_app() !== null` |

Why: Apple requires in-app purchase for subscriptions bought in the app. The iOS app intercepts
`/upgrade` exactly as Android does, and these redirects are the second line of defence.

### A3. Scripts that test the user agent

On both apps `window.TrackingBridge` exists on every trusted page, so most checks already pass on
iOS. Update the pattern anyway so a page that loads before the bridge still knows where it is.

| File | Line | Change |
|---|---|---|
| `tracking/app/index.php` | 1452 | `/\bRelatives(?:Android\|IOS)(?:\/\|App\b)/` |
| `shared/js/weather-hero.js` | 10 | same pattern |
| `home/js/home.js` | 5 | same pattern |
| `profile/privacy.php` | 522 | same pattern |
| `shared/js/push-settings.js` | 6 | `/Relatives(?:Android\|IOS)\//` — without this the page tries browser push inside the app and shows "open Relatives from your Home Screen" |

### A4. The map must not call an iPhone out of date

`tracking/app/index.php` lines 729–738 (`needsAppUpdate`) label any phone whose `app_version` is
below 1.9.6 "Update the app for real-time". The iOS app starts at 1.0.0.

- `tracking/api/current.php` line 46: also return `'platform' => $hasLocation ? ($row['platform'] ?? null) : null`
  (the column is already selected in `LocationRepo::getFamilyCurrentLocations`).
- `tracking/app/index.php` line 730: return `false` when `member.platform === 'ios'`. (Not "unless
  android": very old Android builds sent no platform and must still be told to update.)

### A5. Wording shown inside the iOS app

**Done in Phase 8** for every row below: each page checks the agent (`relatives_native_app()` in
PHP, `RelativesIOS/` in scripts) and the iPhone app gets its own wording; browsers and the Android
app are unchanged.

Apple rejects apps whose screens name other platforms (guideline 2.3.10). These strings are shown
inside the app and name Android or Google Play. Make each one depend on the platform, or neutral.

| File | Line | Text today |
|---|---|---|
| `shared/js/push-settings.js` | 14, 50, 53, 90 | "Android settings", "Android push needs Google Play services…", "…off in Android settings", "…in Android Settings" — **done in Phase 4**: iPhone wording when the agent has `RelativesIOS/` |
| `shared/js/weather-hero.js` | 22, 35 | "Update Relatives and Android System WebView…", "…in Android Settings…" |
| `tracking/app/index.php` | 1477, 1638 | "Update Android System WebView to enable live location sharing." |
| `tracking/app/index.php` | 1635 | Setup text: "Allow location and the Location Tracking notification… Choose Allow all the time…" |
| `tracking/app/settings.php` | 90, 91, 124 | "Android background detection available / Requires … Google Play services", "Blocked in Android settings", "Base Android intervals" |
| `tracking/app/geofences.php` | 90 | "…more reliable Android background alerts…" |
| `help/index.php` | 65 | "The Android app asks for location and the tracking notification…" |
| `help/js/help.js` | 22 | "In the Android app, select Enable live location…" |
| `admin/plans-public.php` | 90 | "Open Relatives on Android or iOS… Google Play or the App Store handles your payment." |
| `profile/subscription.php` | 345–349 | "Manage on Google Play" link when the family subscribed on Android |
| `legal/delete-account.php` | 75 | Links to Google Play and the App Store |
| `profile/privacy.php` | 605–625 | In-app permission help describes browser settings; add an app branch ("Open Settings → Relatives") |

Suggested iOS wording for the setup text (line 1635): "Allow location when asked. Choose Always
Allow so your family can see you while the app is closed. Precise Location improves your map pin."

For a family that subscribed on Android, the iOS app should say "Your family's subscription is
active. It is managed in the store where it was bought." with no store name and no link.

---

## Group B — Push

**Done in Phase 4** (B1–B5). Deploy it before the Phase 4 app build. Until group C, the Wake and
live-start queries still select Android devices only, so the B5 ration is in place before any
iPhone can receive a silent push.

### B1. Let an iPhone register as a native installation

`api/fcm/register.php` line 102:

```php
$native = $deviceType === 'android'
```

→ `in_array($deviceType, ['android', 'ios'], true)`.

Without it an iPhone lands in the legacy branch: no `installation_id`, no `wake_capability`, no
`wake_session_hash`. Then Wake, live invitations, delivery receipts and the session check in
`PushOutbox` all skip it.

No schema change: `fcm_tokens.device_type` already holds `ios`, and the unique key is
`(device_type, installation_id)` (`tracking/migrations/003_tracking_reliability.sql`).

### B2. Send the right APNs block per message

`core/FirebaseMessaging.php` lines 229–238 attach the same block to every message:

```php
'apns' => ['payload' => ['aps' => [
    'alert' => ['title' => $data['title'], 'body' => $data['body']],
    'sound' => $data['sound'],
    'badge' => 1,
]]],
```

On an iPhone that turns the two silent messages (`wake_tracking`, `family_live_start`) into visible
alerts titled "Relatives" with an empty body, and pins the app badge at 1.

Change `sendBatch()` so a job can carry its own `apns` block, the way it already carries `android`:

```php
'apns' => $job['apns'] ?? self::apnsAlert($data),
```

Add two small static builders:

```php
/** A visible alert. FCM ignores this block for Android tokens. */
public static function apnsAlert(array $data, array $options = []): array
{
    $aps = ['alert' => ['title' => $data['title'], 'body' => $data['body']]];
    if (($data['sound'] ?? '') !== '') {
        $aps['sound'] = $data['sound'];
    }
    foreach (['thread-id', 'category', 'content-available'] as $key) {
        if (isset($options[$key])) {
            $aps[$key] = $options[$key];
        }
    }
    $headers = ['apns-push-type' => 'alert', 'apns-priority' => '10'];
    foreach (['apns-expiration', 'apns-collapse-id'] as $key) {
        if (isset($options[$key])) {
            $headers[$key] = (string) $options[$key];
        }
    }
    return ['headers' => $headers, 'payload' => ['aps' => $aps]];
}

/** A background push: wakes the app, shows nothing. */
public static function apnsSilent(int $expiresUnix, string $collapseId): array
{
    return [
        'headers' => [
            'apns-push-type' => 'background',
            'apns-priority' => '5',
            'apns-expiration' => (string) $expiresUnix,
            'apns-collapse-id' => $collapseId,
        ],
        'payload' => ['aps' => ['content-available' => 1]],
    ];
}
```

Notes:

- No `badge` key. The app clears its badge when opened. A real unread count can come later.
- An empty `sound` is left out, so "sound off" in notification preferences is silent on iPhone.
  iOS plays a sound only when the push names one.
- Because FCM picks the `android` or `apns` block by the token's platform, the send path needs no
  `device_type` lookups.
- A background push must use priority 5. Apple treats priority 10 with only `content-available` as
  an error, and FCM rejects it.
- Firebase's reference does not list `apns-push-type` among the headers it documents. Before
  deploying, send one alert and one silent message with `"validate_only": true` in the request
  body (FCM checks the message without delivering it). If FCM objects to that header, drop it; FCM
  then sets the type itself.
- Firebase now prefers installation ids over registration tokens (`message.token` is marked
  deprecated, with no removal date, and still works). Nothing to do for iOS: it registers a token
  like Android. Plan the move for both apps and this class together, later.

### B3. Callers

| File | Line | Change |
|---|---|---|
| `tracking/api/wake_devices.php` | 62–71 | Add `'apns' => FirebaseMessaging::apnsSilent(intdiv($expires, 1000), 'wake_tracking')` to each job |
| `tracking/api/live_session.php` | 50–62 | Add `'apns' => FirebaseMessaging::apnsSilent(intdiv($lease['server_time_ms'] + $lease['remaining_ms'], 1000), 'family_live_start')` |
| `core/PushOutbox.php` | 184–189 | Add `'apns' => FirebaseMessaging::apnsAlert([...], [...])` with: `apns-expiration` = `expires_unix`; `apns-collapse-id` = `'relatives-' . notification_id`; `thread-id` = the type (`message`, `tracking`, …); `category` = `CHAT_MESSAGE` when the payload has `message_id` and `receipt` |

Do **not** add `content-available` to visible alerts. It would let the app post a delivery receipt
in the background, but every such wake-up is counted against the few background pushes Apple
allows per hour, and a busy family chat would use up the allowance that Wake and live-start need.

The legacy path in `core/NotificationManager.php` (`sendPushNotification`, lines 168–233) needs no edit: it gets the default
alert from B2.

### B4. Notification settings page

`api/push/devices.php` line 79 looks up this device with `device_type = 'android'`.
→ `device_type IN ('android', 'ios')`. Otherwise **Test** and the status line never find an iPhone.

### B5. Ration silent pushes to iPhones

Apple's guidance is at most two or three background pushes an hour per device; more are delayed or
dropped. Today the server can send far more than that: an automatic Wake every 60 seconds per
viewer, and live re-invitations after 30 seconds, then every 90 seconds to 5 minutes
(`FamilyLive::inviteDue`).

Rule for iPhones only: **one silent push per installation per 20 minutes**, except a Wake a person
tapped (`mode: "manual"`), which is always sent.

- New optional `.env` value `TRACKING_IOS_SILENT_GAP` (seconds; default 1200, clamp 300–3600).
- `tracking/core/services/TrackingCache.php`: add `getSilentPushHold(int $tokenId): bool` and
  `setSilentPushHold(int $tokenId, int $ttl): bool`, modelled on the alert cool-down pair at lines
  201–206.
- `TrackingWake::pendingDispatch()` (line 130) and `FamilyLive::eligiblePhones()` (line 49): also
  select the token's `device_type`.
- `tracking/api/wake_devices.php` lines 54–72 and `tracking/api/live_session.php` lines 48–63:
  when building the jobs, skip an `ios` device that is on hold (unless the Wake is manual); set the
  hold for every `ios` device whose send was accepted.

The skipped iPhone stays a target of the Wake or live session. It picks the request up from
`pending_wake` or `family_live` in its next upload reply, which is how iPhones mostly join anyway.
Android is untouched. Tune the gap with the numbers from Phase 6.

As built: a held iPhone in a live session keeps its invitation (it is not "uninvited" for a retry
at the next renewal), so the normal re-invitation cadence applies and the push goes out at the
first invitation after the hold ends. `tracking/README.md` documents `TRACKING_IOS_SILENT_GAP`.

### B6. Already correct — no change

- `logout.php` lines 28–29 delete the token row by `wake_session_hash`, whatever the platform.
- `PushOutbox::device()` requires a live session for tokens that have an `installation_id`, so a
  signed-out iPhone stops receiving alerts.
- Tracking pushes always carry `location_alert=1` (`PushOutbox`), and the legacy path never sends
  the tracking type (`NotificationManager` line 100).

---

## Group C — Tracking

**C1–C4 done in Phase 5a.** `tracking/tests/reliability.php` passes with the member's second phone
registered as an iPhone (checked locally on MariaDB 10.11). C5 waits for the Phase 5 measurements.

### C1. Treat `ios` like `android`

The server compares against the literal `'android'` in four classes. iOS must be treated the same.

| File | Line | Now | Change |
|---|---|---|---|
| `tracking/core/services/TrackingWake.php` | 31 | `ft.device_type = 'android'` (who can be woken) | `IN ('android', 'ios')` |
| `tracking/core/services/TrackingWake.php` | 138 | same, in `pendingDispatch()` | same |
| `tracking/core/services/TrackingWake.php` | 273–276 | `f.device_type = ?` bound to `'android'`, in `target()` | `IN ('android', 'ios')`, drop the bound value |
| `tracking/core/services/FamilyLive.php` | 55 | `f.device_type = 'android'` (who gets a live-start push) | `IN ('android', 'ios')` |
| `tracking/core/services/LocationIngest.php` | 66 | `$fix['platform'] === 'android'` (which upload may collect a pending Wake) | `LocationQuality::native($fix['platform'])` |
| `tracking/core/services/LocationQuality.php` | 75, 78, 122 | `$fix['platform'] === 'android'` (a native phone may take the pin over from a browser tab or from a phone left at home) | same helper; line 75 becomes "fix is native and current is not" |

Helper to add to `LocationQuality`:

```php
public static function native(?string $platform): bool
{
    return $platform === 'android' || $platform === 'ios';
}
```

### C2. Already platform-neutral — no change

`batch.php`, `session_status.php`, `monitor_regions.php`,
`wake_ack.php`, `wake_pending.php`, `live_session.php` (`open_required`), `TrackingValidator`
(accepts any `platform` string up to 20 characters), `SiteContext`.

### C3. Tests

`tracking/tests/reliability.php`: repeat the Android fixtures for iOS — a token row with
`device_type = 'ios'` (lines 74–75, 280–281) and fixes with `'platform' => 'ios'` (lines 244, 348,
391) — so CI proves both platforms pass the same rules.

### C4. Documentation

`tracking/README.md` "Native App Contract": note that iOS sends `platform: "ios"` and registers
with `device_type: "ios"`, and that silent pushes to iPhones are rationed (B5).

### C5. Only if Phase 5 shows it is needed: a longer "offline" allowance for a still iPhone

`tracking/app/index.php` `getStatusClass()` (line 740 onwards) shows a still phone as offline once
its last contact is older than `max(180, 2 × idle_interval + 300)` seconds, 25 minutes with the
default policy. Android's alarm guarantees a contact inside that. iOS gives no such guarantee. If
the measured gaps of a still iPhone are longer, use a longer limit when `member.platform === 'ios'`
(the field added in A4), and word it as resting, not offline. Decide the number from the Phase 5
overnight run; do not guess it now.

---

## Group D — Subscriptions

**After the Phase 9 review** (`07-REVIEW.md`): a subscription bought again for another family
moves to it; Apple's temporary answers are retried instead of ending a purchase; the notifications
URL does no work for requests that name no held subscription, and at most one Apple call per
subscription per 30 seconds; `start-from-native.php` allows 20 attempts per family per ten minutes;
the hourly job is due after 50 minutes and follows a lapsed subscription for 65 days.

**D1–D7 done in Phase 7**, except the `release-check.php` line, which is added once the migration
has been applied on the live database (see `cron/SETUP.md`, "iPhone subscriptions"). The App
Store flows were checked locally on MariaDB 10.11 with a throwaway signing key: ES256 tokens,
status mapping, activation, renewal, expiry, the family token check and repeat notifications.
Until the four `APPLE_*` settings are filled in, `details.php` returns `apple_app_store: null` and
the app shows "App Store plans are temporarily unavailable."

### What exists

- `api/subscription/start-from-native.php` already accepts `platform: "apple_app_store"` and calls
  `AppleAppStoreVerifier`.
- `core/AppleAppStoreVerifier.php` posts a receipt to Apple's `verifyReceipt` endpoint with
  `APPLE_SHARED_SECRET`. Apple has deprecated that endpoint, StoreKit 2 does not produce that kind
  of receipt, and the request is capped at 255 characters (line 31), which no receipt fits. It
  cannot work as written.
- `subscriptions.provider`, `families.billing_platform` and `payment_history.provider` already
  allow `apple_app_store`. The manage link `https://apps.apple.com/account/subscriptions` is already
  on `profile/subscription.php` and `admin/plans-public.php`.

### D1. Products

Create the same three monthly ids in App Store Connect that Google Play sells
(`SubscriptionManager::GOOGLE_PLAY_MONTHLY_PRODUCTS`): `relatives.starter.monthly`,
`relatives.family.monthly`, `relatives.big.monthly`. They already exist in the `plans` table
(ids 1–3), so no data change is needed.

`core/SubscriptionManager.php` after line 178: add `APP_STORE_MONTHLY_PRODUCTS` (same list) and
`appStoreProducts()` (same query as `googlePlayProducts()`).

### D2. Tell the app what it may sell

`api/subscription/details.php` lines 66–74 return a `google_play` block. Add beside it:

```php
'apple_app_store' => $canManage && $apple->isConfigured() ? [
    'account_token' => AppleAppStoreVerifier::familyAccountToken($familyId),
    'product_ids' => $subscriptionManager->appStoreProducts(),
] : null,
```

`familyAccountToken()` is the Apple twin of `GooglePlayVerifier::familyAccountId()`. StoreKit wants
a UUID, so shape the hash as one:

```php
public static function familyAccountToken(int $familyId): string
{
    $hex = hash('sha256', 'relatives:app-store:family:' . $familyId);
    return sprintf('%s-%s-4%s-8%s-%s', substr($hex, 0, 8), substr($hex, 8, 4),
        substr($hex, 13, 3), substr($hex, 17, 3), substr($hex, 20, 12));
}
```

### D3. Rewrite `core/AppleAppStoreVerifier.php` on the App Store Server API

Same public shape as `GooglePlayVerifier`, so the endpoint and the cron job stay symmetrical:

| Method | Does |
|---|---|
| `isConfigured(): bool` | True when the bundle id, issuer id, key id and private key are present |
| `familyAccountToken(int): string` | D2 |
| `verifySubscription(string $productId, string $transactionId): array` | Fetches the transaction from Apple, returns `ok`, `status` (`active` / `expired` / `invalid` / `unavailable`), `order_id` (transaction id), `original_transaction_id`, `expiry_time`, `start_time`, `account_token`, `environment` |
| `subscriptionStatus(string $originalTransactionId): array` | Latest state of a subscription, for the cron job and for notifications |

How it talks to Apple:

- Hosts: `https://api.storekit.apple.com` (production) and `https://api.storekit-sandbox.apple.com`
  (sandbox). The older `…itunes.apple.com` hosts still work.
- Calls: `GET /inApps/v1/transactions/{transactionId}` for one purchase, and
  `GET /inApps/v1/subscriptions/{transactionId}` for the current state of a subscription.
- Sign a short-lived ES256 token with the In-App Purchase key (`.p8`): header `alg` ES256, `kid`
  the key id, `typ` JWT; payload `iss` the issuer id, `iat`, `exp` at most 60 minutes later, `aud`
  `appstoreconnect-v1`, `bid` the bundle id. The repo already hand-signs RS256 tokens in
  `GooglePlayVerifier` and `FirebaseMessaging`; ES256 is the same code plus converting OpenSSL's
  DER signature to the raw 64-byte form.
- Ask production first. If Apple answers that the transaction is unknown, ask the sandbox. App
  Review and TestFlight purchases are sandbox purchases made by a production build.
- Read the signed transaction Apple returns (`originalTransactionId`, `productId`, `expiresDate`,
  `appAccountToken`, `revocationDate`, `environment`). Require: bundle id is ours, product id is
  the one claimed, not revoked. `active` when the expiry is in the future.

Apple publishes server libraries for Swift, Java, Python and Node, not PHP, so this class is
hand-written. Because the transaction is fetched from Apple over TLS, its signature does not have
to be checked again here. Apple's alternative, sending the app's signed transaction to the server
and verifying its certificate chain locally, is more code for the same answer.

New `.env` keys (names only; values never go in Git):

```env
APPLE_BUNDLE_ID=za.co.relatives.app
APPLE_ISSUER_ID=
APPLE_KEY_ID=
APPLE_PRIVATE_KEY_PATH=/path/outside/public_html/AuthKey_XXXXXXXXXX.p8
APPLE_SANDBOX_FAMILY_IDS=
```

Keep the `.p8` beside `firebase-service-account.json`, in the account folder above `public_html`.
`APPLE_SHARED_SECRET` is no longer read; remove it from `.env` afterwards.

`APPLE_SANDBOX_FAMILY_IDS` is a comma-separated list of family ids that may be activated by a
sandbox purchase (the review account's family and your test families). Without this rule anyone on
TestFlight could activate a real family for free.

### D4. `api/subscription/start-from-native.php`

- Line 37: add the Apple allow-list check next to the Google one.
- For Apple, `purchase_token` is the StoreKit transaction id: digits only. Validate with
  `/^[0-9]{1,32}$/D`.
- Line 52: for Apple, pass the **original** transaction id to `activateSubscription()`, not the
  transaction id. Renewals get new transaction ids but keep the original, so one subscription stays
  one row.
- Reject a sandbox result unless the family is listed in `APPLE_SANDBOX_FAMILY_IDS`.
- Line 54: the acknowledge step stays Google-only. On iOS the app finishes the transaction after
  this endpoint answers `ok`.

### D5. `core/SubscriptionManager.php`

- Lines 216–223 (`activateSubscription`): the family check is Google-only. Add the Apple twin:
  the transaction's `account_token` must equal `AppleAppStoreVerifier::familyAccountToken($familyId)`;
  a missing token is accepted only when the row already belongs to this family (restore), the same
  rule Google uses.
- Lines 273–323 (`expireGooglePlaySubscription`): the SQL names `google_play` twice (lines 279 and
  306). Turn it into `expireStoreSubscription(int $id, string $provider, string $verifiedExpiry)`
  and keep the old name as a one-line wrapper so the Google cron job is untouched.

### D6. Renewals and cancellations

Apple reports changes in two ways. Use both.

**New `api/subscription/app-store-notifications.php`** — the URL entered in App Store Connect
(App Store Server Notifications, version 2). Rules for this endpoint:

- `POST` only, JSON only, body capped at 64 KB. No session and no CSRF token: the caller is Apple.
- Treat the body as a hint, not as truth. Read the transaction's original id and the notification
  id from it, then ask Apple for the current state with `subscriptionStatus()` and act on that
  answer. A forged request can then do nothing except trigger a re-check of a subscription the
  server already knows. Ignore ids that match no `subscriptions` row. (The stricter option is to
  verify the payload's signature as Apple's libraries do: ES256, a chain of exactly three
  certificates up to a pinned Apple root, then the bundle id and environment.)
- Notification types to expect: `SUBSCRIBED`, `DID_RENEW`, `DID_FAIL_TO_RENEW`,
  `GRACE_PERIOD_EXPIRED`, `EXPIRED`, `DID_CHANGE_RENEWAL_STATUS`, `REFUND`, `REFUND_REVERSED`,
  `REVOKE`. The endpoint does not branch on them; the re-fetched state decides.
- Record the notification id (table below) so a repeat is answered without work.
- Answer 200 once recorded. Answer 5xx only when Apple could not be reached, so Apple retries.
- Then call `activateSubscription()` or `expireStoreSubscription()` exactly like the cron job.

**New `cron/reconcile-app-store.php`** — a copy of `cron/reconcile-google-play.php` with the Apple
verifier: hourly, same lock pattern, same batch of 50, same 30-day window. Add to the crontab in
`cron/SETUP.md`:

```crontab
17 * * * * /usr/bin/php /path/to/relatives/cron/reconcile-app-store.php
```

### D7. Migration `migrations/ios-app-store-v1.sql`

Additive and safe to run twice, in the style of `003_tracking_reliability.sql`.

```sql
-- Apply before pointing App Store Server Notifications at the site.
CREATE TABLE IF NOT EXISTS app_store_notifications (
    notification_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    notification_type VARCHAR(40) CHARACTER SET ascii NOT NULL,
    subtype VARCHAR(40) CHARACTER SET ascii NULL,
    original_transaction_id VARCHAR(64) CHARACTER SET ascii NULL,
    environment VARCHAR(16) CHARACTER SET ascii NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME NULL,
    INDEX idx_app_store_received (received_at),
    INDEX idx_app_store_original (original_transaction_id)
) ENGINE=InnoDB;

-- Purchases are looked up by store and token on every activation and renewal.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND INDEX_NAME = 'idx_sub_provider_token');
SET @sql := IF(@exists = 0,
    'ALTER TABLE subscriptions ADD INDEX idx_sub_provider_token (provider, store_purchase_token)', 'SELECT 1');
PREPARE relatives_ios_ddl FROM @sql;
EXECUTE relatives_ios_ddl;
DEALLOCATE PREPARE relatives_ios_ddl;
```

Also:

- `maintenance/cleanup.php`: delete `app_store_notifications` rows older than 90 days.
- `maintenance/release-check.php` line 46 onwards: add `'app_store_notifications' => ['notification_uuid']`
  once the endpoint is live, so a deploy without the migration fails early.
- The deploy excludes `*.sql`, so apply this migration by hand with the MySQL client, as
  `cron/SETUP.md` describes for the other root migrations.

No change to the `subscriptions` columns: the original transaction id fits
`store_purchase_token VARCHAR(255)` and the transaction id fits `store_order_id VARCHAR(100)`.

---

## Group E — Universal Links and password AutoFill

Optional, Phase 8. Lets links to the site open in the app, and lets iOS offer saved passwords on
the login page.

**Done in Phase 8**, with one change to the plan below: the file is produced by
`.well-known/apple-app-site-association.php` (internal rewrite in `.htaccess`, so no redirect)
and reads the Team ID from `APPLE_TEAM_ID` in `.env`, instead of a hard-coded `TEAMID`. Until
`APPLE_TEAM_ID` is set it answers 404. It also keeps `/saves/*`, `/.well-known/*` and
`/logout.php` in the browser.

- New file `.well-known/apple-app-site-association` (no extension), next to the existing
  `assetlinks.json`. `TEAMID` is the Apple Developer Team ID:

  ```json
  {
    "applinks": {
      "details": [{
        "appIDs": ["TEAMID.za.co.relatives.app"],
        "components": [
          { "/": "/api/*", "exclude": true },
          { "/": "/*/api/*", "exclude": true },
          { "/": "/uploads/*", "exclude": true },
          { "/": "/*" }
        ]
      }]
    },
    "webcredentials": { "apps": ["TEAMID.za.co.relatives.app"] }
  }
  ```

- `.htaccess`: serve it as JSON, beside the existing `manifest.json` block:

  ```apache
  <Files "apple-app-site-association">
      Header set Content-Type "application/json"
  </Files>
  ```

- Apple fetches the file without following redirects. Serve it on `www.relatives.co.za` and list
  only that host in the app's Associated Domains.

---

## Group F — Privacy policy and help

Apple reads the privacy policy during review, and it must describe what the iOS app collects.

**Done in Phase 8.** `privacy.php` and `location.php` describe the iPhone app (and the privacy
policy's date moved to 30 November 2026); the help page and its guide carry iPhone steps.

| File | Line | Change |
|---|---|---|
| `legal/tabs/privacy.php` | 7 | "applies to the Relatives Android app and website" → name the iOS app too, or say "mobile apps" |
| `legal/tabs/privacy.php` | 33, 40 | The background-location paragraphs describe Android only. Add the iOS description: no permanent notification, the system location indicator, *Always* access, how to stop |
| `legal/tabs/privacy.php` | 95 | "Google Play or the applicable store" → name both stores |
| `legal/tabs/location.php` | 29, 34 | Same additions for iOS |
| `legal/tabs/terms.php` | 108 | Already names both stores; no change |
| `help/index.php`, `help/js/help.js` | 65, 22 | Add iPhone setup steps |

---

## Test checklist for the server changes

Run after each group, before the matching app phase.

Group A
- [ ] `curl -A 'Mozilla/5.0 … RelativesIOS/1' -I https://www.relatives.co.za/upgrade/` → `303` to `/profile/subscription.php`
- [ ] Same request with a normal browser agent behaves as before
- [ ] With the iOS agent, no page in the list in A5 shows "Android" or "Google Play"
- [ ] Existing Android app: `/upgrade/` still redirects; map and notification settings read as before

Group B
- [ ] `POST /api/fcm/register.php` with `device_type: "ios"`, a UUID `installation_id` and `wake_capability: "silent_ready"` creates a row with all three columns filled
- [ ] Registering the same installation under a second account moves the row; it does not duplicate
- [ ] Notification settings **Test** on an iPhone: alert arrives with sound on; no sound when sound is off in preferences
- [ ] Both payload shapes pass FCM with `"validate_only": true` before the first real send
- [ ] The app badge does not stick at 1
- [ ] After group C (iPhones become Wake and live targets): Wake and live-start show nothing on the iPhone lock screen
- [ ] After group C: two automatic Wakes inside 20 minutes reach the iPhone once; a manual Wake is always sent; Android gets every push as before
- [ ] Android phone on the current build: every push type still arrives and looks the same

Group C
- [ ] `php tracking/tests/reliability.php` passes with the added iOS fixtures
- [ ] `bash tests/reliability-smoke.sh` passes
- [ ] Wake from a browser lists the iPhone as a target and reaches `refreshed`
- [ ] A browser tab and an iPhone on one account: the iPhone takes the pin over

Group D
- [ ] `GET /api/subscription/details.php` as owner returns `apple_app_store.account_token` (a UUID) and three product ids; as a non-owner returns `null`
- [ ] A sandbox purchase for a listed family activates it; for an unlisted family it is refused
- [ ] The same transaction posted for another family answers 409
- [ ] Posting the same transaction twice leaves one `subscriptions` row
- [ ] A renewal (sandbox renews every few minutes) moves `expires_at` forward on the same row
- [ ] Cancelling in sandbox and letting it lapse sets the row to `expired` and the family follows
- [ ] `POST` of garbage to `app-store-notifications.php` changes nothing and answers quickly
- [ ] Apple's **Request a Test Notification** in App Store Connect is answered 200 (a test names no subscription, so nothing is stored; see the access log)
- [ ] `bash` loop of 30 forged POSTs to `app-store-notifications.php` leaves `app_store_notifications` empty
- [ ] The same Apple Account buying again for another family moves the subscription row to that family
- [ ] Google Play purchase, restore and reconcile still work on Android

Group E
- [ ] `curl -I https://www.relatives.co.za/.well-known/apple-app-site-association` → `200`, `Content-Type: application/json`, no redirect
- [ ] A link to the site in Notes or Mail opens the app

CI
- [ ] `php -l` on every changed file; `node --check` on every changed script (the deploy workflow runs both)
