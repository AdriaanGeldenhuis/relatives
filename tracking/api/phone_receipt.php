<?php
declare(strict_types=1);

/**
 * A phone acknowledges a tracking push, so the server can tell "the push never arrived" from
 * "it arrived but Android would not let the phone start".
 *
 * POST /tracking/api/phone_receipt.php   (JSON, the app's session cookie, like batch.php)
 *   { "type": "family_live_start" | "tracking_revive",
 *     "device_id": "<installation uuid>",
 *     "session_id": "<live session uuid>",        family_live_start only
 *     "priority": "high" | "normal",              as Android delivered it
 *     "result": "joining" | "revived" | "alive" | "open_required",
 *     "reason": "<PhoneHealth::AUTO_START value>" | null }
 */
require_once __DIR__ . '/../core/bootstrap_tracking.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Response::error('method_not_allowed', 405);
}
$ctx = SiteContext::require($db);
session_write_close();
header('Cache-Control: private, no-store');
// JSON only: a page on another site cannot send this content type with the session cookie.
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
    Response::error('json_required', 415);
}
$ctx->requireLocationSharing();

$input = json_decode(file_get_contents('php://input', false, null, 0, 2048), true);
if (!is_array($input)) {
    Response::error('invalid_receipt', 422);
}
$type = $input['type'] ?? null;
$device = $input['device_id'] ?? null;
$session = $input['session_id'] ?? null;
$priority = $input['priority'] ?? null;
$result = $input['result'] ?? null;
$reason = $input['reason'] ?? null;
if (!in_array($type, PhoneHealth::PUSH_TYPES, true) || !TrackingWake::isId($device)
    || !in_array($priority, ['high', 'normal'], true) || !in_array($result, PhoneHealth::RESULTS, true)
    || ($reason !== null && !in_array($reason, PhoneHealth::AUTO_START, true))
    || ($type === 'family_live_start' && !TrackingWake::isId($session))) {
    Response::error('invalid_receipt', 422);
}
$device = strtolower($device);

// A phone answers a handful of pushes an hour; anything faster is not a phone.
$window = 'trk:receipt:' . $ctx->userId . ':' . intdiv(time(), 60);
$count = (int) $cache->get($window);
if ($count >= 30) {
    header('Retry-After: 60');
    Response::error('rate_limited', 429);
}
$cache->set($window, $count + 1, 120);

// Only the phone this sign-in registered may speak for it.
if (!TrackingPolicy::hasInstallationRegistry($db)) {
    Response::error('receipts_unavailable', 503);
}
$bound = $db->prepare('SELECT 1 FROM fcm_tokens WHERE user_id = ? AND installation_id = ? AND wake_session_hash = ? LIMIT 1');
$bound->execute([$ctx->userId, $device, $ctx->sessionHash()]);
if (!$bound->fetchColumn()) {
    Response::error('unknown_phone', 404);
}

$current = false;
if ($type === 'family_live_start' && FamilyLive::available($db)) {
    $current = (new FamilyLive($db))->received($ctx, strtolower($session), $device, $result === 'open_required', $reason);
}
PhoneHealth::receipt($db, $ctx->userId, $ctx->familyId, $device, $type, $priority, $result, $reason);
TrackingPolicy::metric('phone_receipt', ['type' => $type, 'priority' => $priority, 'result' => $result, 'reason' => $reason]);
Response::success(['current' => $current]);
