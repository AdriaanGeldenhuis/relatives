<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$today = gmdate('Y-m-d');
$boardQuery = 'SELECT board, meta FROM blockforge_family_boards WHERE date = ? AND family_id = ?';

function visibleGrid(mixed $grid): array
{
    if (is_array($grid) && array_is_list($grid) && count($grid) === 20) {
        foreach ($grid as $row) {
            if (!is_array($row) || !array_is_list($row) || count($row) !== 10) {
                return array_fill(0, 20, array_fill(0, 10, null));
            }
        }
        return array_map(fn(array $row) => array_map(fn($cell) => $cell ?: null, $row), $grid);
    }
    return array_fill(0, 20, array_fill(0, 10, null));
}

function replayPlacements(array $visible, array $actions): array
{
    $empty = array_fill(0, 10, null);
    $grid = array_merge(array_fill(0, 4, $empty), $visible);
    $shapes = json_decode(file_get_contents(__DIR__ . '/../../../games/blockforge/assets/shapes.json'), true, 512, JSON_THROW_ON_ERROR);
    $lines = 0;
    $blocked = false;
    foreach ($actions as $action) {
        if ($blocked || !is_array($action)) throw new DomainException('This placement is unavailable.');
        $piece = $action['piece'] ?? null;
        $rotation = $action['rotation'] ?? null;
        $x = $action['x'] ?? null;
        $y = $action['y'] ?? null;
        if (!is_string($piece) || !is_int($rotation) || !isset($shapes[$piece][$rotation]) || !is_int($x) || !is_int($y)
            || $x < -3 || $x > 9 || $y < -3 || $y > 23) throw new DomainException('Invalid piece placement.');

        $cells = [];
        $supported = false;
        foreach ($shapes[$piece][$rotation] as $row => $columns) {
            foreach ($columns as $col => $filled) {
                if (!$filled) continue;
                $r = $y + $row;
                $c = $x + $col;
                if ($r < 0 || $r >= 24 || $c < 0 || $c >= 10 || $grid[$r][$c]) {
                    throw new DomainException('This piece does not fit on the shared stack.');
                }
                $cells[] = [$r, $c];
                if ($r === 23 || !empty($grid[$r + 1][$c])) $supported = true;
            }
        }
        if (!$supported) throw new DomainException('The piece must land before it can be saved.');
        foreach ($cells as [$row, $col]) $grid[$row][$col] = $piece;

        $kept = array_filter($grid, fn(array $row, int $index) => $index < 4 || in_array(null, $row, true), ARRAY_FILTER_USE_BOTH);
        $cleared = 24 - count($kept);
        $lines += $cleared;
        $grid = array_merge(array_fill(0, $cleared, $empty), array_values($kept));
        $blocked = count(array_filter(array_slice($grid, 0, 4), fn($row) => array_filter($row))) > 0;
    }
    return [array_slice($grid, 4), $lines, $blocked];
}

try {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $stmt = $db->prepare($boardQuery);
        $stmt->execute([$today, $familyId]);
        $board = $stmt->fetch(PDO::FETCH_ASSOC) ?: [];
        $meta = json_decode($board['meta'] ?? '{}', true) ?: [];
        $stmt = $db->prepare('SELECT COUNT(*) AS played, COALESCE(SUM(lines_cleared), 0) AS total_lines,
            COALESCE(MAX(user_id = ?), 0) AS used FROM blockforge_family_turns WHERE date = ? AND family_id = ?');
        $stmt->execute([$userId, $today, $familyId]);
        $turns = $stmt->fetch(PDO::FETCH_ASSOC);
        $stmt = $db->prepare("SELECT COUNT(*) FROM users WHERE family_id = ? AND status = 'active'");
        $stmt->execute([$familyId]);
        forgeReply([
            'date' => $today,
            'grid' => visibleGrid(json_decode($board['board'] ?? 'null', true)),
            'revision' => (int) ($meta['turns_used'] ?? 0),
            'blocked' => !empty($meta['blocked']),
            'your_turn_used' => (bool) $turns['used'],
            'members_played' => (int) $turns['played'],
            'total_members' => (int) $stmt->fetchColumn(),
            'family_lines' => (int) $turns['total_lines']
        ]);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') forgeReply(['error' => 'Method not allowed.'], 405);

    $input = forgeInput($userId, $familyId);
    $date = $input['date'] ?? $today;
    $actions = $input['actions'] ?? null;
    $revision = $input['revision'] ?? null;
    $turnId = $input['turn_id'] ?? null;
    $result = $input['result'] ?? [];
    if ($date !== $today) forgeReply(['error' => 'This family board has rolled over.', 'code' => 'expired'], 409);
    if (!is_array($actions) || !array_is_list($actions) || count($actions) < 1 || count($actions) > 3 || !is_array($result)
        || ($revision !== null && (!is_int($revision) || $revision < 0))
        || ($turnId !== null && (!is_string($turnId) || !preg_match('/^[a-z0-9_-]{1,64}$/iD', $turnId)))) {
        forgeReply(['error' => 'A family turn requires one to three legal placements.'], 400);
    }
    $score = $result['score_delta'] ?? 0;
    $duration = $result['duration_ms'] ?? 0;
    if (!is_int($score) || $score < 0 || $score > 20000 || !is_int($duration) || $duration < 0 || $duration > 30000) {
        forgeReply(['error' => 'Invalid family turn result.'], 400);
    }

    $db->beginTransaction();
    $stmt = $db->prepare("INSERT INTO blockforge_family_boards (date, family_id, board, meta)
        VALUES (?, ?, '[]', '{}') ON DUPLICATE KEY UPDATE date = VALUES(date)");
    $stmt->execute([$date, $familyId]);
    $stmt = $db->prepare($boardQuery . ' FOR UPDATE');
    $stmt->execute([$date, $familyId]);
    $board = $stmt->fetch(PDO::FETCH_ASSOC);
    $meta = json_decode($board['meta'], true) ?: [];
    $version = (int) ($meta['turns_used'] ?? 0);

    $stmt = $db->prepare('SELECT actions FROM blockforge_family_turns WHERE date = ? AND family_id = ? AND user_id = ?');
    $stmt->execute([$date, $familyId, $userId]);
    $existing = $stmt->fetchColumn();
    if ($existing !== false) {
        $previous = json_decode($existing, true) ?: [];
        $db->rollBack();
        if ($turnId && ($previous['turn_id'] ?? null) === $turnId) forgeReply(['ok' => true, 'synced' => true, 'turns_used' => $version]);
        forgeReply(['error' => 'You already used your turn on this board.', 'code' => 'turn_used'], 409);
    }
    if (!empty($meta['blocked']) || ($revision !== null && $version !== $revision)) {
        $db->rollBack();
        forgeReply(['error' => 'The family stack changed. Refresh the board to play.', 'code' => 'stale_board'], 409);
    }
    try {
        [$grid, $lines, $blocked] = replayPlacements(visibleGrid(json_decode($board['board'], true)), $actions);
    } catch (DomainException $error) {
        $db->rollBack();
        forgeReply(['error' => $error->getMessage(), 'code' => 'invalid_placement'], 422);
    }
    $stmt = $db->prepare('INSERT INTO blockforge_family_turns
        (date, family_id, user_id, actions, score_delta, lines_cleared, created_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())');
    $stmt->execute([$date, $familyId, $userId, json_encode(['turn_id' => $turnId, 'placements' => $actions]), $score, $lines]);
    $stmt = $db->prepare('UPDATE blockforge_family_boards SET board = ?, meta = ? WHERE date = ? AND family_id = ?');
    $stmt->execute([json_encode($grid), json_encode(['turns_used' => $version + 1, 'blocked' => $blocked]), $date, $familyId]);
    $stmt = $db->prepare("INSERT INTO blockforge_scores
        (user_id, family_id, mode, score, lines_cleared, level_reached, duration_ms, created_at)
        VALUES (?, ?, 'family', ?, ?, ?, ?, UTC_TIMESTAMP())");
    $stmt->execute([$userId, $familyId, $score, $lines, intdiv($lines, 10) + 1, $duration]);
    $db->commit();
    forgeReply(['ok' => true, 'synced' => true, 'turns_used' => $version + 1]);
} catch (Throwable $error) {
    if ($db->inTransaction()) $db->rollBack();
    error_log('BlockForge family board: ' . $error->getMessage());
    forgeReply(['error' => 'The family board is temporarily unavailable.'], 500);
}
