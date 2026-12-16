<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/bootstrap_tracking.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Response::error('method_not_allowed', 405);
}
$ctx = SiteContext::require($db);
header('Cache-Control: private, no-store');
if (!FamilyLive::available($db)) {
    Response::error('live_session_unavailable', 503);
}

$live = new FamilyLive($db);
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
    Response::error('json_required', 415);
}

$input = json_decode(file_get_contents('php://input'), true);
$action = $input['action'] ?? null;
if ($action === 'open_required') {
    session_write_close();
    $ctx->requireLocationSharing();
    $device = $input['device_id'] ?? null;
    $session = $input['session_id'] ?? null;
    if (!TrackingWake::isId($device) || !TrackingWake::isId($session)) {
        Response::error('invalid_live_session', 422);
    }
    $live->requireOpen($ctx, $session, $device);
    Response::success();
}
if (!CSRF::validate($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
    Response::error('invalid_csrf', 403);
}
session_write_close();
$viewer = $input['viewer_id'] ?? null;
if (!in_array($action, ['view', 'leave'], true) || !TrackingWake::isId($viewer)) {
    Response::error('invalid_live_viewer', 422);
}
$trackingCache = new TrackingCache($cache);
if ($action === 'view') {
    (new SettingsRepo($db, $trackingCache))->get($ctx->familyId);
}
ignore_user_abort(true);
$result = $live->view($ctx, $viewer, $action === 'view');
$lease = $result['session'];
if ($lease !== null && $result['targets']) {
    $jobs = [];
    $iphones = [];
    foreach ($result['targets'] as $index => $target) {
        if (($target['device_type'] ?? '') === 'ios') {
            // iOS allows an app few silent pushes an hour. A held iPhone stays invited and
            // joins from family_live in its next upload reply.
            if ($trackingCache->getSilentPushHold((int) $target['token_id'])) {
                continue;
            }
            $iphones[$index] = true;
        }
        $jobs[$index] = [
            'token' => $target['token'],
            'data' => [
                'type' => 'family_live_start',
                'session_id' => $lease['id'],
                'recipient_user_id' => (string) $target['user_id'],
                'installation_id' => $target['installation_id'],
                'expires_at_ms' => (string) ($lease['server_time_ms'] + $lease['remaining_ms']),
            ],
            // App 1.9.5 drops a start push after expires_at_ms, so the push lives as long as the lease.
            'android' => ['ttl' => (int) ceil($lease['remaining_ms'] / 1000) . 's',
                'collapse_key' => 'family_live_start', 'priority' => 'high'],
            'apns' => FirebaseMessaging::apnsSilent(
                intdiv($lease['server_time_ms'] + $lease['remaining_ms'], 1000), 'family_live_start'),
        ];
    }
    $dispatch = [];
    try {
        $dispatch = (new FirebaseMessaging())->sendBatch($jobs, 2700);
        TrackingPolicy::metric('family_live_start', ['targets' => count($jobs),
            'accepted' => count(array_filter($dispatch, static fn(array $result): bool => $result['state'] === 'accepted'))]);
    } catch (Throwable $error) {
        error_log('Tracking: family live start dispatch failed');
    }
    // When no send was accepted (Firebase unreachable, sign-in token unavailable, time budget spent),
    // the whole dispatch is tried once more at the next renewal, 30 seconds on. A second failure in
    // two minutes would only fail again: after it the normal invitation cadence applies.
    $anyAccepted = (bool) array_filter($dispatch, static fn(array $result): bool => ($result['state'] ?? '') === 'accepted');
    $retryAll = !$anyAccepted && !$trackingCache->getLiveRetryHold($ctx->familyId);
    $retried = false;
    try {
        foreach ($result['targets'] as $index => $target) {
            if (!isset($jobs[$index])) {
                continue;
            }
            $state = $dispatch[$index]['state'] ?? 'temporary';
            if ($state === 'accepted' && isset($iphones[$index])) {
                $trackingCache->setSilentPushHold((int) $target['token_id'], TrackingPolicy::iosSilentGap());
            }
            if ($state === 'invalid_token') {
                $db->prepare('DELETE FROM fcm_tokens WHERE id = ? AND BINARY token = BINARY ?')
                    ->execute([$target['token_id'], $target['token']]);
                $live->forgetUnreachable($ctx->familyId, (int) $target['user_id'], $target['installation_id']);
            } elseif (($anyAccepted || $retryAll) && $state === 'temporary'
                && (int) ($dispatch[$index]['retry_after'] ?? 0) === 0) {
                // Only a plain transient failure is retried at the next renewal. Throttling, rejection
                // and configuration errors keep the normal invitation cadence.
                $live->uninvite($ctx->familyId, (int) $target['user_id'], $target['installation_id']);
                $retried = true;
            }
        }
        if ($retryAll && $retried) {
            $trackingCache->setLiveRetryHold($ctx->familyId);
        }
    } catch (Throwable $error) {
        error_log('Tracking: family live invitation bookkeeping failed');
    }
}
Response::success(['session' => $lease]);
