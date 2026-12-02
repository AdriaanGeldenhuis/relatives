<?php
declare(strict_types=1);

// GET: the signed-in player and the CSRF token the game sends with its scores.
require_once __DIR__ . '/common.php';

['user' => $user, 'csrf' => $csrf] = rumblejack_request('GET');

rumblejack_reply([
    'ok' => true,
    'user_id' => (int) $user['id'],
    'name' => (string) ($user['name'] ?? ''),
    'csrf' => $csrf,
]);
