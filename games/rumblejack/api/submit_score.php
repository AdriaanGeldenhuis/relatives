<?php
declare(strict_types=1);

// POST {"runs": [...]}: records up to 20 cleared stage runs queued by the game.
// Accepted and rejected runs leave the game's queue; on 409, 429 or 503 it
// keeps them and tries again later.
require_once __DIR__ . '/common.php';

['db' => $db, 'user' => $user] = rumblejack_request('POST');

$body = file_get_contents('php://input', false, null, 0, RUMBLEJACK_MAX_BODY_BYTES + 1);
if ($body === false || $body === '' || strlen($body) > RUMBLEJACK_MAX_BODY_BYTES) {
    rumblejack_reply(['ok' => false, 'error' => 'invalid_request'], 400);
}
try {
    $input = json_decode($body, true, 8, JSON_THROW_ON_ERROR);
} catch (JsonException) {
    rumblejack_reply(['ok' => false, 'error' => 'invalid_request'], 400);
}

try {
    $stages = rumblejack_stages();
} catch (Throwable $error) {
    rumblejack_unavailable($error);
}

$batch = rumblejack_parse_submission($input, (int) $user['id'], $stages, (int) floor(microtime(true) * 1000));
if ($batch['error'] === 'account_changed') {
    rumblejack_reply(['ok' => false, 'error' => 'account_changed'], 409);
}
if ($batch['error'] !== null) {
    rumblejack_reply(['ok' => false, 'error' => 'invalid_request'], 400);
}

try {
    $result = rumblejack_record_runs($db, $user, $batch['runs']);
} catch (Throwable $error) {
    rumblejack_unavailable($error);
}
if ($result['status'] === 'rate_limited') {
    header('Retry-After: ' . RUMBLEJACK_RETRY_AFTER_SECONDS);
    rumblejack_reply(['ok' => false, 'error' => 'rate_limited'], 429);
}
if ($result['status'] !== 'ok') {
    rumblejack_reply(['ok' => false, 'error' => 'signed_out'], 401);
}

rumblejack_reply([
    'ok' => true,
    'accepted' => $batch['accepted'],
    'rejected' => $batch['rejected'],
    'total' => $result['total'],
]);
