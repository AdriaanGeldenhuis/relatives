<?php
declare(strict_types=1);

/**
 * The family's phones, for Tracking settings: whether each can start sharing by itself, when it
 * was last heard from, and how it answered the last push.
 *
 * GET  /tracking/api/phone_health.php
 * POST /tracking/api/phone_health.php  { "action": "test", "user_id": <family member> }  (CSRF)
 *      Sends that member's phone one wake push. The page then polls GET: the phone has answered
 *      when its push_ms is newer than test_ms.
 */
require_once __DIR__ . '/../core/bootstrap_tracking.php';

$ctx = SiteContext::require($db);
header('Cache-Control: private, no-store');
$method = $_SERVER['REQUEST_METHOD'];
if (!in_array($method, ['GET', 'POST'], true)) {
    Response::error('method_not_allowed', 405);
}
if ($method === 'POST' && !CSRF::validate($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
    Response::error('invalid_csrf', 403);
}
session_write_close();

$trackingCache = new TrackingCache($cache);
$policy = TrackingPolicy::native((new SettingsRepo($db, $trackingCache))->get($ctx->familyId), $ctx->locationSharing);
$available = PhoneHealth::available($db);

if ($method === 'POST') {
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        Response::error('json_required', 415);
    }
    $input = json_decode(file_get_contents('php://input', false, null, 0, 1024), true);
    $target = is_array($input) ? ($input['user_id'] ?? null) : null;
    if (!is_array($input) || ($input['action'] ?? null) !== 'test' || !is_int($target) || $target <= 0) {
        Response::error('invalid_test', 422);
    }
    if (!$available || $policy['mode'] === 0) {
        Response::error('phone_test_unavailable', 503);
    }
    // family() lists this family's sharing members only, so another family's member is "not found".
    $phone = PhoneHealth::family($db, $ctx->familyId)[$target] ?? null;
    if ($phone === null || !$phone['can_test']) {
        Response::error('phone_cannot_be_tested', 409);
    }
    $now = Time::nowMs();
    // One test a minute per phone, claimed in the database so two taps cannot both send.
    $claim = $db->prepare('INSERT INTO tracking_phone_health (user_id, device_id, family_id, test_ms) VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE test_ms = IF(test_ms IS NULL OR test_ms <= ?, VALUES(test_ms), test_ms)');
    $claim->execute([$target, $phone['device_id'], $ctx->familyId, $now, $now - 60000]);
    $claimed = $db->prepare('SELECT test_ms FROM tracking_phone_health WHERE user_id = ? AND device_id = ?');
    $claimed->execute([$target, $phone['device_id']]);
    if ((int) $claimed->fetchColumn() !== $now) {
        header('Retry-After: 60');
        Response::error('rate_limited', 429);
    }
    $token = $db->prepare("SELECT id AS token_id, token, installation_id, user_id FROM fcm_tokens
        WHERE user_id = ? AND installation_id = ? AND device_type = 'android' LIMIT 1");
    $token->execute([$target, $phone['device_id']]);
    $row = $token->fetch();
    if (!$row) {
        Response::error('phone_cannot_be_tested', 409);
    }
    ignore_user_abort(true);
    $state = 'temporary';
    try {
        $state = PhoneWatchdog::push($db, [$row], 2700, 60)[0] ?? 'temporary';
    } catch (Throwable $error) {
        error_log('Tracking: phone test push failed');
    }
    TrackingPolicy::metric('phone_test', ['state' => $state]);
    Response::success(['sent' => $state === 'accepted', 'test_ms' => $now, 'server_time_ms' => Time::nowMs()]);
}

$members = $db->prepare("SELECT id, full_name, location_sharing FROM users
    WHERE family_id = ? AND status = 'active' ORDER BY full_name, id");
$members->execute([$ctx->familyId]);
$health = $available && $policy['mode'] !== 0 ? PhoneHealth::family($db, $ctx->familyId) : [];
$phones = [];
foreach ($members->fetchAll() as $member) {
    $id = (int) $member['id'];
    $phone = $health[$id] ?? null;
    unset($phone['device_id']);
    $phones[] = [
        'user_id' => $id,
        'name' => $member['full_name'],
        'location_sharing' => (bool) $member['location_sharing'],
        'phone' => $phone,
    ];
}
$watchdog = null;
if ($available) {
    $ticks = [];
    try {
        $ticks = $db->query("SELECT job_name, UNIX_TIMESTAMP(last_success_at) AS at FROM scheduled_job_status
            WHERE job_name = 'tracking-watchdog'")->fetchAll(PDO::FETCH_KEY_PAIR);
    } catch (Throwable) {
        // No job table on this installation: the panel shows no last run.
    }
    $watchdog = [
        'enabled' => PhoneWatchdog::enabled($db),
        'last_run_ms' => isset($ticks['tracking-watchdog']) ? (int) $ticks['tracking-watchdog'] * 1000 : null,
        'quiet_ms' => PhoneWatchdog::QUIET_MS,
    ];
}
Response::success(['available' => $available, 'tracking_on' => $policy['mode'] !== 0, 'phones' => $phones,
    'watchdog' => $watchdog, 'server_time_ms' => Time::nowMs()]);
