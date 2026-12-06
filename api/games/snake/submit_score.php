<?php
/**
 * API Endpoint: /api/games/snake/submit_score.php
 * Accepts score submissions with basic anti-cheat validation.
 */

// Start session first
require_once __DIR__ . '/../../../core/session_boot.php';

// Set JSON response headers
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
header('CDN-Cache-Control: no-store');

// Only allow POST requests
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// Check authentication
if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Not authenticated']);
    exit;
}

// Load bootstrap for database connection
require_once __DIR__ . '/../../../core/bootstrap.php';

// Get user with Auth
$auth = new Auth($db);
$user = $auth->getCurrentUser();

if (!$user) {
    http_response_code(401);
    echo json_encode(['error' => 'Not authenticated']);
    exit;
}

$userId = (int) $user['id'];
$familyId = isset($user['family_id']) ? (int) $user['family_id'] : null;
session_write_close();

// Parse JSON body
$input = file_get_contents('php://input');
$data = json_decode($input, true);

if (!is_array($data) || json_last_error() !== JSON_ERROR_NONE) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid JSON']);
    exit;
}

$expectedUserId = $data['expected_user_id'] ?? null;
if ($expectedUserId !== null && $expectedUserId !== $userId && $expectedUserId !== (string) $userId) {
    http_response_code(409);
    echo json_encode(['error' => 'Sign in as the player who recorded this score']);
    exit;
}

// Validate required fields
$requiredFields = ['score', 'mode', 'run_started_at', 'run_ended_at', 'device_id'];
foreach ($requiredFields as $field) {
    if (!isset($data[$field])) {
        http_response_code(400);
        echo json_encode(['error' => "Missing required field: {$field}"]);
        exit;
    }
}

// Extract and validate score
$score = filter_var($data['score'], FILTER_VALIDATE_INT);
if ($score === false || $score < 0 || $score > 100000) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid score value']);
    exit;
}

// Extract mode
$mode = $data['mode'];
if ($mode !== 'classic') {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid game mode']);
    exit;
}

// Parse and validate timestamps
$runStartedAt = strtotime($data['run_started_at']);
$runEndedAt = strtotime($data['run_ended_at']);

if ($runStartedAt === false || $runEndedAt === false) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid timestamp format']);
    exit;
}

// Calculate duration
$durationSeconds = $runEndedAt - $runStartedAt;

// Anti-cheat validation
$flagReason = null;

// Check 1: Duration must be positive and reasonable
if ($durationSeconds < 1) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid run duration']);
    exit;
}

// Check 2: Score vs duration sanity check
// Fruit gives 10 points and is spaced at least 7 moves from the head, so even at
// top speed it takes about 0.45 seconds. Golden fruit (50 points) appears after
// every 6 to 9 fruit, so 10-point units can arrive up to about twice as fast.
$foodsEaten = $score / 10;
$maxFoodsPerSecond = 3.5;

if ($foodsEaten > 0 && $durationSeconds > 0) {
    $foodsPerSecond = $foodsEaten / $durationSeconds;

    if ($foodsPerSecond > $maxFoodsPerSecond) {
        $flagReason = 'Score rate exceeds maximum possible';
    }
}

// Check 3: Minimum duration for score
// First few foods are slower, need at least 3 seconds to reasonably get 10 points
$minDurationForScore = max(3, ($foodsEaten - 1) * 0.2);
if ($score > 0 && $durationSeconds < $minDurationForScore) {
    $flagReason = 'Duration too short for score';
}

// Check 4: Future timestamps
$now = time();
if ($runStartedAt > $now + 60 || $runEndedAt > $now + 60) {
    $flagReason = 'Future timestamps detected';
}

// Check 5: Very old timestamps (more than 7 days)
$maxAge = 7 * 24 * 60 * 60;
if ($now - $runEndedAt > $maxAge) {
    $flagReason = 'Score too old';
}

// Validate device_id
$deviceId = substr(preg_replace('/[^a-zA-Z0-9]/', '', $data['device_id']), 0, 64);
if (strlen($deviceId) < 8) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid device ID']);
    exit;
}

// Extract optional seed
$seed = isset($data['seed']) ? substr(preg_replace('/[^a-zA-Z0-9\-]/', '', $data['seed']), 0, 16) : null;

// Insert score using $db from bootstrap
try {
    // First, check if table exists, if not create it
    $db->exec("
        CREATE TABLE IF NOT EXISTS snake_scores (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            family_id INT UNSIGNED NULL,
            score INT UNSIGNED NOT NULL DEFAULT 0,
            mode VARCHAR(20) NOT NULL DEFAULT 'classic',
            run_started_at DATETIME NOT NULL,
            run_ended_at DATETIME NOT NULL,
            duration_seconds INT UNSIGNED NOT NULL,
            device_id VARCHAR(64) NOT NULL,
            seed VARCHAR(16) NULL,
            flagged TINYINT(1) NOT NULL DEFAULT 0,
            flag_reason VARCHAR(255) NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_user_id (user_id),
            INDEX idx_family_id (family_id),
            INDEX idx_created_at (created_at),
            INDEX idx_family_created (family_id, created_at),
            INDEX idx_score (score DESC)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $startedAt = date('Y-m-d H:i:s', $runStartedAt);
    $endedAt = date('Y-m-d H:i:s', $runEndedAt);

    // Serialize submissions for this player so retrying a timed-out POST cannot add another play.
    $db->beginTransaction();
    $lockPlayer = $db->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE');
    $lockPlayer->execute([$userId]);
    $lockPlayer->closeCursor();
    $existing = $db->prepare("
        SELECT id, flagged FROM snake_scores
        WHERE user_id = :user_id AND device_id = :device_id AND mode = :mode
          AND run_started_at = :run_started_at AND run_ended_at = :run_ended_at AND score = :score
        LIMIT 1
    ");
    $runKey = [
        'user_id' => $userId,
        'device_id' => $deviceId,
        'mode' => $mode,
        'run_started_at' => $startedAt,
        'run_ended_at' => $endedAt,
        'score' => $score
    ];
    $existing->execute($runKey);
    $previous = $existing->fetch(PDO::FETCH_ASSOC);
    if ($previous) {
        $db->commit();
        echo json_encode([
            'ok' => true,
            'synced' => true,
            'score_id' => (int) $previous['id'],
            'flagged' => (bool) $previous['flagged']
        ]);
        exit;
    }

    $stmt = $db->prepare("
        INSERT INTO snake_scores
            (user_id, family_id, score, mode, run_started_at, run_ended_at, duration_seconds, device_id, seed, flagged, flag_reason, created_at)
        VALUES
            (:user_id, :family_id, :score, :mode, :run_started_at, :run_ended_at, :duration_seconds, :device_id, :seed, :flagged, :flag_reason, NOW())
    ");

    $stmt->execute($runKey + [
        'family_id' => $familyId,
        'duration_seconds' => $durationSeconds,
        'seed' => $seed,
        'flagged' => $flagReason !== null ? 1 : 0,
        'flag_reason' => $flagReason
    ]);

    $scoreId = $db->lastInsertId();
    $db->commit();

    // Return success
    echo json_encode([
        'ok' => true,
        'synced' => true,
        'score_id' => (int) $scoreId,
        'flagged' => $flagReason !== null
    ]);

} catch (PDOException $e) {
    if ($db->inTransaction()) $db->rollBack();
    error_log('Snake score submission error: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['error' => 'Database error']);
    exit;
}
