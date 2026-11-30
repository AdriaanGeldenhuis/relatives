<?php
declare(strict_types=1);

/**
 * ============================================
 * APP STORE SERVER NOTIFICATIONS (VERSION 2)
 * POST /api/subscription/app-store-notifications.php
 * ============================================
 *
 * Apple calls this URL when an iPhone subscription renews, lapses, is refunded or changes plan.
 * The body is treated as a hint, not as truth: the original transaction id is read from it, and
 * the subscription's current state is then asked of Apple and applied, as the hourly job does. A
 * forged request can at most trigger a re-check of a subscription the server already holds.
 *
 * No session and no CSRF token: the caller is Apple. Because anyone can post here, a request does
 * no work unless it names a subscription this server holds, and a subscription checked in the
 * last 30 seconds is not checked again: such a call is answered 503, which makes Apple send it
 * again later. 200 means the notification needs nothing more; 5xx means "send it again".
 */

require_once __DIR__ . '/../../core/bootstrap.php';

// The caller holds no session: drop the empty one bootstrap opened, so calls leave no session files.
if (session_status() === PHP_SESSION_ACTIVE && empty($_SESSION)) {
    session_destroy();
    header_remove('Set-Cookie');
}

header('Content-Type: application/json');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Response::error('method_not_allowed', 405);
}
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
    Response::error('json_required', 415);
}
$body = file_get_contents('php://input', false, null, 0, 65537);
if (!is_string($body) || strlen($body) > 65536) {
    Response::error('payload_too_large', 413);
}
$input = json_decode($body, true);
$notification = AppleAppStoreVerifier::payload(is_array($input) ? ($input['signedPayload'] ?? null) : null);
$uuid = $notification['notificationUUID'] ?? null;
$type = $notification['notificationType'] ?? null;
if (!is_string($uuid) || !preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $uuid)
    || !is_string($type) || !preg_match('/^[A-Z_]{1,40}$/D', $type)) {
    Response::error('invalid_notification', 400);
}
$uuid = strtolower($uuid);
$subtype = $notification['subtype'] ?? null;
$subtype = is_string($subtype) && preg_match('/^[A-Z_]{1,40}$/D', $subtype) ? $subtype : null;
$data = is_array($notification['data'] ?? null) ? $notification['data'] : [];
if (($data['bundleId'] ?? 'za.co.relatives.app') !== 'za.co.relatives.app') {
    Response::error('invalid_notification', 400);
}
$environment = ($data['environment'] ?? '') === 'Sandbox' ? 'Sandbox' : 'Production';
$transaction = AppleAppStoreVerifier::payload($data['signedTransactionInfo'] ?? null) ?? [];
$original = $transaction['originalTransactionId'] ?? null;
$original = is_scalar($original) && preg_match('/^[0-9]{1,32}$/D', (string) $original) ? (string) $original : null;
if ($original === null) {
    // A test notification, or one about something other than a subscription.
    Response::json(['ok' => true, 'known' => false]);
}

try {
    // Only subscriptions this server already holds are re-checked; nothing is stored for others.
    $find = $db->prepare("SELECT id, family_id, last_verified_at > DATE_SUB(NOW(), INTERVAL 30 SECOND) AS fresh
        FROM subscriptions WHERE provider = 'apple_app_store' AND BINARY store_purchase_token = ? LIMIT 1");
    $find->execute([$original]);
    $subscription = $find->fetch();
    if (!$subscription) {
        Response::json(['ok' => true, 'known' => false]);
    }
    $done = $db->prepare('SELECT processed_at FROM app_store_notifications WHERE notification_uuid = ?');
    $done->execute([$uuid]);
    if ($done->fetchColumn()) {
        // Apple sent it again although it was handled.
        Response::json(['ok' => true, 'repeat' => true]);
    }

    // A subscription is checked with Apple at most once in 30 seconds from here, whatever is
    // posted: it was either just verified (a purchase, the hourly job, another notification) or
    // a check is under way. Apple sends this notification again in an hour.
    $holdKey = 'appstore:notification:' . (int) $subscription['id'];
    if ((int) $subscription['fresh'] === 1 || $cache->get($holdKey)) {
        header('Retry-After: 30');
        Response::error('checked_moments_ago', 503);
    }
    $cache->set($holdKey, 1, 30);

    // One row per notification, so a repeat is answered without asking Apple again.
    $db->prepare('INSERT IGNORE INTO app_store_notifications
        (notification_uuid, notification_type, subtype, original_transaction_id, environment)
        VALUES (?, ?, ?, ?, ?)')->execute([$uuid, $type, $subtype, $original, $environment]);
} catch (Throwable $error) {
    error_log('App Store notification could not be recorded (' . get_class($error) . ')');
    Response::error('notifications_unavailable', 503);
}

$familyId = (int) $subscription['family_id'];
$subscriptionId = (int) $subscription['id'];
$result = (new AppleAppStoreVerifier())->subscriptionStatus($original);
if (($result['ok'] ?? false) !== true) {
    // Apple could not be asked, or does not know the subscription right now. Nothing is changed
    // and the notification stays unprocessed, so Apple's next attempt is handled in full.
    Response::error('store_verification_unavailable', 503);
}
try {
    $manager = new SubscriptionManager($db);
    if ($result['status'] === 'active' && AppleAppStoreVerifier::allowedFor($familyId, $result)) {
        $manager->activateSubscription($familyId, 'apple_app_store', $result['product_id'], $original, $result);
    } else {
        // Lapsed, refunded, or a sandbox subscription of a family no longer on the test list.
        $manager->expireStoreSubscription($subscriptionId, 'apple_app_store',
            $result['status'] === 'active' ? date('Y-m-d H:i:s') : $result['expiry_time']);
    }
    $outcome = ['ok' => true];
} catch (DomainException $error) {
    // The newest purchase was made for another family. Apple retrying cannot change that; the
    // plan here simply is not extended, and it moves when that family's owner opens the app.
    error_log('App Store notification conflict for subscription ' . $subscriptionId);
    $outcome = ['ok' => true, 'conflict' => true];
} catch (Throwable $error) {
    error_log('App Store notification failed (' . get_class($error) . ')');
    Response::error('subscription_temporarily_unavailable', 503);
}
$db->prepare('UPDATE app_store_notifications SET processed_at = NOW() WHERE notification_uuid = ?')
    ->execute([$uuid]);
Response::json($outcome);
