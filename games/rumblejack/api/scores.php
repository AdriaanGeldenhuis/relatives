<?php
declare(strict_types=1);

// GET ?stage=<stage ID>: the player's best and total, and the family's top runs on that stage.
require_once __DIR__ . '/common.php';

['db' => $db, 'user' => $user] = rumblejack_request('GET');

try {
    $stages = rumblejack_stages();
} catch (Throwable $error) {
    rumblejack_unavailable($error);
}
$stageId = $_GET['stage'] ?? null;
if (!is_string($stageId) || !isset($stages[$stageId])) {
    rumblejack_reply(['ok' => false, 'error' => 'invalid_request'], 400);
}

try {
    $board = rumblejack_stage_board($db, $user, $stageId);
} catch (Throwable $error) {
    rumblejack_unavailable($error);
}

rumblejack_reply(['ok' => true, 'stage' => $stageId] + $board);
