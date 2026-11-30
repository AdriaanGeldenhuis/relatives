<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') forgeReply(['error' => 'Method not allowed.'], 405);

$today = gmdate('Y-m-d');
$seed = substr(hash('sha256', 'blockforge_daily_' . $today . '_v1'), 0, 16);
$rules = ['time_limit_ms' => 120000, 'pieces_limit' => 200];
$played = false;
try {
    $stmt = $db->prepare('INSERT IGNORE INTO blockforge_daily (date, seed, rules) VALUES (?, ?, ?)');
    $stmt->execute([$today, $seed, json_encode($rules)]);
    $stmt = $db->prepare('SELECT seed, rules FROM blockforge_daily WHERE date = ?');
    $stmt->execute([$today]);
    if ($daily = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $seed = $daily['seed'];
        $rules = array_replace($rules, json_decode($daily['rules'] ?? '{}', true) ?: []);
    }
    $stmt = $db->prepare("SELECT 1 FROM blockforge_scores WHERE user_id = ? AND mode = 'daily' AND seed = ? LIMIT 1");
    $stmt->execute([$userId, $seed]);
    $played = (bool) $stmt->fetchColumn();
} catch (PDOException $error) {
    error_log('BlockForge daily: ' . $error->getMessage());
}
forgeReply(['date' => $today, 'seed' => $seed, 'mode_rules' => $rules, 'played' => $played]);
