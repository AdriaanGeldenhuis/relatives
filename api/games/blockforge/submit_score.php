<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') forgeReply(['error' => 'Method not allowed.'], 405);
$input = forgeInput($userId);
$mode = $input['mode'] ?? '';
$score = $input['score'] ?? null;
$lines = $input['lines_cleared'] ?? null;
$level = $input['level_reached'] ?? null;
$duration = $input['duration_ms'] ?? null;
$seed = $input['seed'] ?? '';
$device = $input['device_id'] ?? '';
$submission = $input['submission_id'] ?? null;
$date = $input['date'] ?? null;
if (!in_array($mode, ['solo', 'daily', 'family'], true) || !is_int($score) || $score < 0 || $score > 50000000
    || !is_int($lines) || $lines < 0 || $lines > 100000 || !is_int($level) || $level < 1 || $level > 10001
    || !is_int($duration) || $duration < 0 || $duration > 86400000 || !is_string($seed) || strlen($seed) > 32
    || !is_string($device) || strlen($device) > 64 || ($submission !== null &&
        (!is_string($submission) || !preg_match('/^[a-z0-9_-]{1,64}$/iD', $submission)))) {
    forgeReply(['error' => 'This score could not be recorded.'], 400);
}
$created = gmdate('Y-m-d H:i:s');

try {
    if ($mode === 'daily' && $date !== null) {
        $parsed = is_string($date) ? DateTimeImmutable::createFromFormat('!Y-m-d', $date, new DateTimeZone('UTC')) : false;
        if (!$parsed || $parsed->format('Y-m-d') !== $date || $date > gmdate('Y-m-d') || forgeDaySeed($db, $date) !== $seed) {
            forgeReply(['error' => 'This run does not match the daily puzzle.'], 422);
        }
        $created = $date . ' ' . gmdate('H:i:s');
    }

    // Encode the retry key in the existing device reference so older score rows still work.
    $uploadDevice = $submission ? substr($device, 0, 22) . ':' . substr(hash('sha256', $submission), 0, 40) : $device;
    $db->beginTransaction();
    $lock = $db->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE');
    $lock->execute([$userId]);
    $lock->closeCursor();
    $existing = false;
    if ($submission) {
        $stmt = $db->prepare('SELECT 1 FROM blockforge_scores WHERE user_id = ? AND device_id = ? AND mode = ? LIMIT 1');
        $stmt->execute([$userId, $uploadDevice, $mode]);
        $existing = (bool) $stmt->fetchColumn();
    }
    if (!$existing && $submission && str_starts_with($submission, 'legacy_')) {
        $stmt = $db->prepare('SELECT 1 FROM blockforge_scores WHERE user_id = ? AND mode = ? AND device_id = ? AND seed = ?
            AND score = ? AND lines_cleared = ? AND level_reached = ? AND duration_ms = ? LIMIT 1');
        $stmt->execute([$userId, $mode, $device, $seed, $score, $lines, $level, $duration]);
        $existing = (bool) $stmt->fetchColumn();
    }
    if (!$existing && $mode === 'daily' && $date !== null) {
        $stmt = $db->prepare("SELECT 1 FROM blockforge_scores WHERE user_id = ? AND mode = 'daily' AND seed = ? LIMIT 1");
        $stmt->execute([$userId, $seed]);
        if ($stmt->fetchColumn()) {
            $db->rollBack();
            forgeReply(['error' => 'Today’s challenge is already recorded for your account.', 'code' => 'daily_played'], 409);
        }
    }
    if (!$existing) {
        $stmt = $db->prepare('INSERT INTO blockforge_scores (user_id, family_id, mode, score, lines_cleared, level_reached, duration_ms, seed, device_id, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?)');
        $stmt->execute([$userId, $familyId, $mode, $score, $lines, $level, $duration, $seed, $uploadDevice, $created]);
    }
    $db->commit();

    $stmt = $db->prepare("SELECT COUNT(DISTINCT user_id) + 1 FROM blockforge_scores
        WHERE mode = ? AND user_id <> ? AND score > ? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)");
    $boardDay = substr($created, 0, 10);
    $stmt->execute([$mode, $userId, $score, $boardDay, $boardDay]);
    $rank = (int) $stmt->fetchColumn();
    forgeReply(['ok' => true, 'synced' => true, 'ranks' => ['solo' => $rank]]);
} catch (Throwable $error) {
    if ($db->inTransaction()) $db->rollBack();
    error_log('BlockForge score: ' . $error->getMessage());
    forgeReply(['error' => 'Score sync is temporarily unavailable.'], 500);
}
