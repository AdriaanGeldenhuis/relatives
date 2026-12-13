<?php
/**
 * BlockForge API: Leaderboard
 * GET /api/games/blockforge/leaderboard.php?mode=solo|daily|family&range=today|week|all
 */

declare(strict_types=1);

require_once __DIR__ . '/common.php';
require_once __DIR__ . '/../../../core/public_name.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') forgeReply(['error' => 'Method not allowed.'], 405);

$mode = $_GET['mode'] ?? 'solo';
$range = $_GET['range'] ?? 'today';

$validModes = ['solo', 'daily', 'family'];
$validRanges = ['today', 'week', 'all'];

if (!in_array($mode, $validModes, true)) $mode = 'solo';
if (!in_array($range, $validRanges, true)) $range = 'today';

// Build date filter
$dateFilter = '';
$params = [$mode];

switch ($range) {
    case 'today':
        $dateFilter = 'AND s.created_at >= UTC_DATE() AND s.created_at < DATE_ADD(UTC_DATE(), INTERVAL 1 DAY)';
        break;
    case 'week':
        $dateFilter = 'AND s.created_at >= DATE_SUB(UTC_DATE(), INTERVAL 6 DAY)';
        break;
    case 'all':
        $dateFilter = '';
        break;
}

try {
    $entries = [];

    if ($mode === 'family') {
        // Family leaderboard: top scores from family members
        $sql = "
            SELECT u.full_name as display_name, MAX(s.score) as score,
                   MAX(s.lines_cleared) as lines_cleared, MAX(s.level_reached) as level_reached
            FROM blockforge_scores s
            JOIN users u ON s.user_id = u.id
            WHERE s.mode = ? AND s.family_id = ? {$dateFilter}
            GROUP BY s.user_id, u.full_name
            ORDER BY score DESC
            LIMIT 10
        ";
        $stmt = $db->prepare($sql);
        $stmt->execute(array_merge($params, [$familyId]));
    } else {
        // Solo/Daily global leaderboard. Players from other families are shown by
        // first name and last initial only.
        $sql = "
            SELECT u.full_name as display_name, u.family_id as owner_family, MAX(s.score) as score,
                   MAX(s.lines_cleared) as lines_cleared, MAX(s.level_reached) as level_reached
            FROM blockforge_scores s
            JOIN users u ON s.user_id = u.id
            WHERE s.mode = ? {$dateFilter}
            GROUP BY s.user_id, u.full_name, u.family_id
            ORDER BY score DESC
            LIMIT 10
        ";
        $stmt = $db->prepare($sql);
        $stmt->execute($params);
    }

    $entries = $stmt->fetchAll(PDO::FETCH_ASSOC);

    // Convert types
    foreach ($entries as &$entry) {
        if (array_key_exists('owner_family', $entry)) {
            $entry['display_name'] = relatives_board_name($entry['display_name'], $entry['owner_family'], $familyId);
            unset($entry['owner_family']);
        }
        $entry['score'] = (int) $entry['score'];
        $entry['lines_cleared'] = (int) $entry['lines_cleared'];
        $entry['level_reached'] = (int) $entry['level_reached'];
    }
    unset($entry);

    echo json_encode([
        'mode' => $mode,
        'range' => $range,
        'entries' => $entries
    ]);

} catch (Exception $e) {
    error_log('BlockForge leaderboard error: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['error' => 'Server error']);
}
