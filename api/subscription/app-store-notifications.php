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
 * No session and no CSRF token: the caller is Apple. 200 once the notification is recorded (a
 * repeat is answered without work); 5xx only when Apple could not be reached, so Apple retries.
 */

require_once __DIR__ . '/../../core/bootstrap.php';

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
$notification = AppleAppStoreVerifier::payload($input['signedPayload'] ?? null);
$uuid = $notification['notificationUUID'] ?? null;
$type = $notification['notificationType'] ?? null;
if (!is_string($uuid) || !preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $uuid)
    || !is_string($type) || !preg_match('/^[A-Z_]{1,40}$/D', $type)) {
    Response::error('invalid_notification', 400);
}
$subtype = $notification['subtype'] ?? null;
$subtype = is_string($subtype) && preg_match('/^[A-Z_]{1,40}$/D', $subtype) ? $subtype : null;
$data = is_array($notification['data'] ?? null) ? $notification['data'] : [];
$environment = ($data['environment'] ?? '') === 'Sandbox' ? 'Sandbox' : 'Production';
$transaction = AppleAppStoreVerifier::payload($data['signedTransactionInfo'] ?? null) ?? [];
$original = (string) ($transaction['originalTransactionId'] ?? '');
$original = preg_match('/^[0-9]{1,32}$/D', $original) ? $original : null;
if (($data['bundleId'] ?? 'za.co.relatives.app') !== 'za.co.relatives.app') {
    Response::error('invalid_notification', 400);
}

try {
    $record = $db->prepare('INSERT IGNORE INTO app_store_notifications
        (notification_uuid, notification_type, subtype, original_transaction_id, environment)
        VALUES (?, ?, ?, ?, ?)');
    $record->execute([strtolower($uuid), $type, $subtype, $original, $environment]);
    if ($record->rowCount() === 0) {
        $done = $db->prepare('SELECT processed_at FROM app_store_notifications WHERE notification_uuid = ?');
        $done->execute([strtolower($uuid)]);
        if ($done->fetchColumn() !== null) {
            Response::json(['ok' => true, 'repeat' => true]);
        }
    }
} catch (Throwable $error) {
    error_log('App Store notification could not be recorded (' . get_class($error) . ')');
    Response::error('notifications_unavailable', 503);
}

$markProcessed = static function () use ($db, $uuid): void {
    $db->prepare('UPDATE app_store_notifications SET processed_at = NOW() WHERE notification_uuid = ?')
        ->execute([strtolower($uuid)]);
};

// Only subscriptions this server already holds are re-checked.
$find = $db->prepare("SELECT id, family_id FROM subscriptions
    WHERE provider = 'apple_app_store' AND BINARY store_purchase_token = ? LIMIT 1");
$find->execute([$original ?? '']);
$subscription = $original === null ? false : $find->fetch();
if (!$subscription) {
    $markProcessed();
    Response::json(['ok' => true, 'known' => false]);
}

$verifier = new AppleAppStoreVerifier();
$result = $verifier->subscriptionStatus($original);
if (($result['status'] ?? null) === 'unavailable') {
    Response::error('store_verification_unavailable', 503);
}
try {
    $manager = new SubscriptionManager($db);
    if (($result['ok'] ?? false) === true && $result['status'] === 'active') {
        $manager->activateSubscription((int) $subscription['family_id'], 'apple_app_store', $result['product_id'],
            $original, $result);
    } elseif (($result['ok'] ?? false) === true) {
        $manager->expireStoreSubscription((int) $subscription['id'], 'apple_app_store', $result['expiry_time']);
    }
    $markProcessed();
    Response::json(['ok' => true]);
} catch (DomainException $error) {
    // A binding conflict cannot be fixed by Apple retrying; it is logged for review.
    error_log('App Store notification conflict for subscription ' . (int) $subscription['id']);
    $markProcessed();
    Response::json(['ok' => true, 'conflict' => true]);
} catch (Throwable $error) {
    error_log('App Store notification failed (' . get_class($error) . ')');
    Response::error('subscription_temporarily_unavailable', 503);
}
