<?php
declare(strict_types=1);

// Rumblejack score API checks: php tests/rumblejack-api.php
//
// The run checks need no database. To also exercise the leaderboard writes,
// point RELATIVES_RUMBLEJACK_TEST_DSN at an empty, disposable MariaDB/MySQL
// database named relatives_rumblejack_test (its tables are dropped and rebuilt):
//   RELATIVES_RUMBLEJACK_TEST_DSN='mysql:host=127.0.0.1;port=3307;dbname=relatives_rumblejack_test;charset=utf8mb4'
//   RELATIVES_RUMBLEJACK_TEST_USER=root RELATIVES_RUMBLEJACK_TEST_PASSWORD=...
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../games/rumblejack/api/scoring.php';
require_once __DIR__ . '/../games/rumblejack/api/store.php';

date_default_timezone_set('Africa/Johannesburg');

$checks = 0;
function check(bool $passed, string $description): void
{
    global $checks;
    $checks++;
    if (!$passed) {
        throw new RuntimeException("Failed: $description");
    }
}

function throws(callable $action, string $description): void
{
    try {
        $action();
    } catch (Throwable) {
        check(true, $description);
        return;
    }
    check(false, $description);
}

// Runs default to $playedAt: a fixed moment for the run checks, now for the database checks.
$playedAt = 1764590400000; // 2025-12-01 12:00:00 UTC, 14:00 in Johannesburg.
function run(array $changes = []): array
{
    global $playedAt;
    return array_merge([
        'run_uuid' => '3b241101-e2bb-4255-8caf-4136c566a962',
        'expected_user_id' => 7,
        'stage_id' => 'fernfall-1',
        'seeds' => 52,
        'gems' => 2,
        'time_ms' => 52000,
        'played_at' => $playedAt,
        'mode' => 'big',
    ], $changes);
}

function uuid(int $index): string
{
    return sprintf('%08x-0000-4000-8000-%012x', 0x5eed0000 + $index, $index);
}

$stages = rumblejack_stages();
$now = $playedAt;

// Stage table.
check(array_keys($stages) === ['fernfall-1', 'emberglass-1', 'cloudcap-1', 'fernfall-2', 'emberglass-2', 'cloudcap-2'], 'stage IDs load in order from stages.json');
check($stages['fernfall-1'] === ['world' => 1, 'act' => 1, 'maxSeeds' => 510, 'gems' => 3, 'parMs' => 64500, 'minMs' => 26900], 'Fernfall stage entry');
check($stages['cloudcap-1']['maxSeeds'] === 658 && $stages['emberglass-1']['maxSeeds'] === 648, 'seed counts');
check($stages['fernfall-2'] === ['world' => 1, 'act' => 2, 'maxSeeds' => 613, 'gems' => 3, 'parMs' => 79000, 'minMs' => 32300], 'Fernfall Act 2 stage entry');
$scratch = tempnam(sys_get_temp_dir(), 'rumblejack-stages');
try {
    $broken = [
        'version 2' => ['version' => 2, 'stages' => [['id' => 'a-1', 'world' => 1, 'act' => 1, 'maxSeeds' => 1, 'gems' => 1, 'parMs' => 2, 'minMs' => 1]]],
        'no stages' => ['version' => 1, 'stages' => []],
        'repeated ID' => ['version' => 1, 'stages' => array_fill(0, 2, ['id' => 'a-1', 'world' => 1, 'act' => 1, 'maxSeeds' => 1, 'gems' => 1, 'parMs' => 2, 'minMs' => 1])],
        'minimum over par' => ['version' => 1, 'stages' => [['id' => 'a-1', 'world' => 1, 'act' => 1, 'maxSeeds' => 1, 'gems' => 1, 'parMs' => 2, 'minMs' => 3]]],
        'zero seeds' => ['version' => 1, 'stages' => [['id' => 'a-1', 'world' => 1, 'act' => 1, 'maxSeeds' => 0, 'gems' => 1, 'parMs' => 2, 'minMs' => 1]]],
        'text count' => ['version' => 1, 'stages' => [['id' => 'a-1', 'world' => 1, 'act' => 1, 'maxSeeds' => '9', 'gems' => 1, 'parMs' => 2, 'minMs' => 1]]],
        'long ID' => ['version' => 1, 'stages' => [['id' => str_repeat('a', 33), 'world' => 1, 'act' => 1, 'maxSeeds' => 1, 'gems' => 1, 'parMs' => 2, 'minMs' => 1]]],
    ];
    foreach ($broken as $name => $data) {
        $file = "$scratch-" . md5($name) . '.json';
        file_put_contents($file, json_encode($data));
        throws(static fn() => rumblejack_stages($file), "stages.json with $name is refused");
        unlink($file);
    }
    throws(static fn() => rumblejack_stages("$scratch-missing.json"), 'a missing stages.json is refused');
} finally {
    @unlink($scratch);
}

// Run score (tests/rumblejack-scoring.test.cjs compares many more with scoring.js).
check(rumblejack_run_score('fernfall-1', 0, 0, 129000) === 600, 'a bare slow clear scores 600');
check(rumblejack_run_score('fernfall-1', 510, 3, 64500) === 2000, 'a perfect clear at par scores 2000');
check(rumblejack_run_score('fernfall-1', 255, 1, 96750) === 1225, 'halfway on every part');
check(rumblejack_run_score($stages['fernfall-1'], 999, 9, 1) === 2000, 'over-cap counts are clamped');
check(rumblejack_run_score('fernfall-1', 1, 0, 129000) === 601, 'seed points round like Math.round');
check(rumblejack_run_score('nowhere-1', 114, 3, 1) === 0, 'an unknown stage scores nothing');

// Flag rules.
$fernfall = $stages['fernfall-1'];
check(!rumblejack_is_flagged($fernfall, 510, 3, 26900), 'a full clear at the minimum time is not flagged');
check(rumblejack_is_flagged($fernfall, 511, 3, 52000), 'more seeds than the stage holds is flagged');
check(rumblejack_is_flagged($fernfall, 10, 4, 52000), 'more gems than the stage holds is flagged');
check(rumblejack_is_flagged($fernfall, 10, 1, 26899), 'a clear under the minimum time is flagged');

// One run.
$normalized = rumblejack_normalize_run(run(), $stages, $now)['run'] ?? null;
check($normalized === [
    'uuid' => '3b241101-e2bb-4255-8caf-4136c566a962',
    'reply_uuid' => '3b241101-e2bb-4255-8caf-4136c566a962',
    'expected_user_id' => 7,
    'stage_id' => 'fernfall-1',
    'seeds' => 52,
    'gems' => 2,
    'time_ms' => 52000,
    'mode' => 'big',
    'played_at' => '2025-12-01 14:00:00',
    'run_score' => rumblejack_run_score('fernfall-1', 52, 2, 52000),
    'flagged' => 0,
], 'a valid run is normalized, with played_at in local time');
$upper = rumblejack_normalize_run(run(['run_uuid' => '3B241101-E2BB-4255-8CAF-4136C566A962', 'expected_user_id' => '7']), $stages, $now)['run'] ?? [];
check(($upper['uuid'] ?? '') === '3b241101-e2bb-4255-8caf-4136c566a962'
    && $upper['reply_uuid'] === '3B241101-E2BB-4255-8CAF-4136C566A962'
    && $upper['expected_user_id'] === 7, 'an upper-case UUID is stored lower-case and echoed as sent');
$over = rumblejack_normalize_run(run(['seeds' => 900, 'gems' => 7]), $stages, $now)['run'] ?? [];
check(($over['seeds'] ?? null) === 510 && $over['gems'] === 3 && $over['flagged'] === 1
    && $over['run_score'] === rumblejack_run_score('fernfall-1', 510, 3, 52000), 'over-cap seeds and gems are clamped and flagged');
$fast = rumblejack_normalize_run(run(['time_ms' => 26899]), $stages, $now)['run'] ?? [];
check(($fast['flagged'] ?? null) === 1 && $fast['run_score'] === rumblejack_run_score('fernfall-1', 52, 2, 26899), 'a too-fast clear is flagged');
check((rumblejack_normalize_run(run(['time_ms' => 26900, 'mode' => 'little']), $stages, $now)['run']['flagged'] ?? null) === 0, 'the minimum time itself is allowed');
check((rumblejack_normalize_run(run(['seeds' => 52.0, 'played_at' => 1764590400000.0]), $stages, $now)['run']['seeds'] ?? null) === 52, 'whole-number floats are accepted');
check((rumblejack_normalize_run(run(['played_at' => $now + 86400000]), $stages, $now)['run']['played_at'] ?? null) === '2025-12-01 14:00:00', 'a future played_at is held to now');
check((rumblejack_normalize_run(run(['played_at' => 0]), $stages, $now)['run']['played_at'] ?? null) === '2025-09-02 14:00:00', 'an old played_at is held to 90 days ago');
foreach ([
    'run_uuid' => [['run_uuid' => '3b241101-e2bb-1255-8caf-4136c566a962'], ['run_uuid' => 'not-a-uuid'], ['run_uuid' => null], ['run_uuid' => '3b241101-e2bb-4255-8caf-4136c566a962 ']],
    'expected_user_id' => [['expected_user_id' => null], ['expected_user_id' => 0], ['expected_user_id' => '07'], ['expected_user_id' => 7.0]],
    'stage_id' => [['stage_id' => 'fernfall'], ['stage_id' => 'FERNFALL-1'], ['stage_id' => 3]],
    'seeds' => [['seeds' => -1], ['seeds' => '52'], ['seeds' => 52.5], ['seeds' => 65536], ['seeds' => true]],
    'gems' => [['gems' => -1], ['gems' => 256], ['gems' => null]],
    'time_ms' => [['time_ms' => -1], ['time_ms' => 86400001], ['time_ms' => '12170'], ['time_ms' => INF]],
    'played_at' => [['played_at' => -1], ['played_at' => '1764590400000'], ['played_at' => null]],
    'mode' => [['mode' => 'medium'], ['mode' => 'BIG'], ['mode' => null]],
] as $field => $variants) {
    foreach ($variants as $changes) {
        $result = rumblejack_normalize_run(run($changes), $stages, $now);
        check(($result['error'] ?? null) === $field, "a run with a bad $field is rejected: " . json_encode($changes));
    }
}
check((rumblejack_normalize_run('run', $stages, $now)['error'] ?? null) === 'run', 'a run that is not an object is rejected');
$missing = run();
unset($missing['mode']);
check((rumblejack_normalize_run($missing, $stages, $now)['error'] ?? null) === 'mode', 'a run without a mode is rejected');

// A whole submission.
foreach ([null, 'runs', [], ['runs' => []], ['runs' => 'x'], ['runs' => ['a' => run()]], ['runs' => array_fill(0, 21, run())], [run()]] as $body) {
    check(rumblejack_parse_submission($body, 7, $stages, $now)['error'] === 'invalid_request', 'a malformed body is refused: ' . json_encode($body));
}
check(rumblejack_parse_submission(['runs' => array_fill(0, 20, run())], 7, $stages, $now)['error'] === null, 'twenty runs are allowed');
check(rumblejack_parse_submission(['runs' => [run(), run(['run_uuid' => uuid(1), 'expected_user_id' => 8])]], 7, $stages, $now)['error'] === 'account_changed', 'a run for another account refuses the batch');
check(rumblejack_parse_submission(['runs' => [run(['expected_user_id' => '9', 'stage_id' => 'nowhere'])]], 7, $stages, $now)['error'] === 'account_changed', 'another account wins over a malformed run');
$batch = rumblejack_parse_submission(['runs' => [
    run(),
    run(['run_uuid' => '3B241101-E2BB-4255-8CAF-4136C566A962']),
    run(['run_uuid' => uuid(2), 'stage_id' => 'cloudcap-1', 'seeds' => 91, 'gems' => 0, 'time_ms' => 70000]),
    run(['run_uuid' => uuid(3), 'seeds' => -4]),
    run(['run_uuid' => 'legacy_id-1', 'mode' => 'big']),
    run(['run_uuid' => '<script>', 'mode' => 'big']),
    run(['run_uuid' => '3b241101-e2bb-4255-8caf-4136c566a962', 'mode' => 'huge']),
    42,
]], 7, $stages, $now);
check($batch['error'] === null, 'a mixed batch is processed');
check(array_column($batch['runs'], 'uuid') === ['3b241101-e2bb-4255-8caf-4136c566a962', uuid(2)], 'each valid run is recorded once');
check($batch['accepted'] === ['3b241101-e2bb-4255-8caf-4136c566a962', '3B241101-E2BB-4255-8CAF-4136C566A962', uuid(2)], 'accepted names every valid run as sent');
check($batch['rejected'] === [uuid(3), 'legacy_id-1'], 'rejected names malformed runs that can be echoed safely, and never an accepted one');

echo "Rumblejack run checks passed ($checks checks).\n";

$dsn = getenv('RELATIVES_RUMBLEJACK_TEST_DSN');
if (!$dsn) {
    echo "Skipped the database checks: set RELATIVES_RUMBLEJACK_TEST_DSN to run them.\n";
    exit(0);
}
if (!preg_match('/(?:^|;)dbname=relatives_rumblejack_test(?:;|$)/', $dsn)) {
    throw new RuntimeException('RELATIVES_RUMBLEJACK_TEST_DSN must name the disposable relatives_rumblejack_test database.');
}
$db = new PDO($dsn, getenv('RELATIVES_RUMBLEJACK_TEST_USER') ?: 'root', getenv('RELATIVES_RUMBLEJACK_TEST_PASSWORD') ?: '', [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
    PDO::MYSQL_ATTR_INIT_COMMAND => "SET time_zone = '+02:00'",
]);
$checks = 0;
$playedAt = time() * 1000;
$db->exec('DROP TABLE IF EXISTS rumblejack_scores, users');
$db->exec("CREATE TABLE users (
    id BIGINT UNSIGNED PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, full_name VARCHAR(120) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
$db->exec("INSERT INTO users (id, family_id, full_name) VALUES
    (7, 1, 'Ada'), (8, 1, 'Ben'), (9, 2, 'Cy'), (10, 1, 'Dee'), (11, 1, 'Eve'), (12, 1, 'Fay'), (13, 1, 'Gus'), (14, 3, 'Moved')");

// The deploy applies the migration through PDO::query, like maintenance/release-check.php.
$migration = file_get_contents(__DIR__ . '/../migrations/rumblejack-scores-v1.sql');
$db->setAttribute(PDO::ATTR_EMULATE_PREPARES, true);
foreach ([1, 2] as $attempt) {
    $statement = $db->query($migration);
    while ($statement->nextRowset()) {
    }
    $statement->closeCursor();
}
$db->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);
$columns = $db->query("SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rumblejack_scores' ORDER BY ORDINAL_POSITION")->fetchAll(PDO::FETCH_KEY_PAIR);
check(array_keys($columns) === ['id', 'user_id', 'family_id', 'stage_id', 'run_score', 'score', 'time_ms', 'seeds', 'gems', 'mode',
    'run_uuid', 'played_at', 'created_at', 'flagged'], 'the migration applies twice and creates every column');
check(str_starts_with($columns['user_id'], 'bigint') && str_ends_with($columns['user_id'], 'unsigned'), 'user_id matches users.id');
$indexes = $db->query("SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rumblejack_scores' GROUP BY INDEX_NAME")->fetchAll(PDO::FETCH_KEY_PAIR);
check(($indexes['uniq_rumblejack_user_run'] ?? '') === 'user_id,run_uuid' && ($indexes['idx_rumblejack_family_stage'] ?? '') === 'family_id,stage_id,flagged,run_score'
    && count($indexes) === 6, 'the migration creates the unique run key and the board indexes');

$rows = static fn(int $userId): int => (int) $db->query("SELECT COUNT(*) FROM rumblejack_scores WHERE user_id = $userId")->fetchColumn();
$submit = static function (int $userId, array $runs) use ($db, $stages): array {
    $user = $db->query("SELECT id, family_id FROM users WHERE id = $userId")->fetch() ?: ['id' => $userId, 'family_id' => 1];
    $batch = rumblejack_parse_submission(['runs' => $runs], $userId, $stages, (int) floor(microtime(true) * 1000));
    if ($batch['error'] !== null) {
        throw new RuntimeException('Unexpected batch error ' . $batch['error']);
    }
    return rumblejack_record_runs($db, $user, $batch['runs']) + ['accepted' => $batch['accepted']];
};
$score = static fn(string $stage, int $seeds, int $gems, int $time): int => rumblejack_run_score($stage, $seeds, $gems, $time);

$first = $submit(7, [
    run(['run_uuid' => uuid(10), 'seeds' => 52, 'gems' => 2, 'time_ms' => 52000]),
    run(['run_uuid' => uuid(11), 'seeds' => 80, 'gems' => 1, 'time_ms' => 70000]),
]);
$fernfallBest = max($score('fernfall-1', 52, 2, 52000), $score('fernfall-1', 80, 1, 70000));
check($first['status'] === 'ok' && $first['inserted'] === 2 && $first['total'] === $fernfallBest, 'new runs are recorded and the total is the stage best');
check((int) $db->query('SELECT COUNT(*) FROM rumblejack_scores WHERE user_id = 7 AND score = ' . $fernfallBest)->fetchColumn() === 2, 'new rows carry the total');
$row = $db->query("SELECT family_id, mode, played_at, flagged FROM rumblejack_scores WHERE run_uuid = '" . uuid(10) . "'")->fetch();
check($row == ['family_id' => 1, 'mode' => 'big', 'played_at' => date('Y-m-d H:i:s', intdiv($playedAt, 1000)), 'flagged' => 0], 'the family, mode and local played_at are stored');

$again = $submit(7, [run(['run_uuid' => uuid(10), 'seeds' => 510, 'gems' => 3, 'time_ms' => 30000])]);
check($again['status'] === 'ok' && $again['inserted'] === 0 && $again['accepted'] === [uuid(10)] && $again['total'] === $fernfallBest && $rows(7) === 2,
    'a repeated run_uuid is accepted without a new row or a changed score');

$worse = $submit(7, [run(['run_uuid' => uuid(12), 'seeds' => 0, 'gems' => 0, 'time_ms' => 129000])]);
check($worse['inserted'] === 1 && $worse['total'] === $fernfallBest, 'a worse run leaves the total unchanged');
$cloudcap = $score('cloudcap-1', 91, 0, 70000);
$more = $submit(7, [run(['run_uuid' => uuid(13), 'stage_id' => 'cloudcap-1', 'seeds' => 91, 'gems' => 0, 'time_ms' => 70000])]);
check($more['total'] === $fernfallBest + $cloudcap, 'a new stage adds its best to the total');
$flagged = $submit(7, [
    run(['run_uuid' => uuid(14), 'stage_id' => 'emberglass-1', 'seeds' => 646, 'gems' => 3, 'time_ms' => 1000]),
    run(['run_uuid' => uuid(15), 'seeds' => 9999, 'gems' => 3, 'time_ms' => 9000]),
]);
check($flagged['inserted'] === 2 && $flagged['total'] === $fernfallBest + $cloudcap, 'flagged runs never count towards the total');
check((int) $db->query('SELECT COUNT(*) FROM rumblejack_scores WHERE user_id = 7 AND flagged = 1')->fetchColumn() === 2, 'flagged runs are kept for review');
check((int) $db->query('SELECT MAX(score) FROM rumblejack_scores WHERE user_id = 7 AND flagged = 0')->fetchColumn() === $more['total'], 'the highest score is the adventure total');
check(rumblejack_adventure_total($db, 7) === $more['total'], 'the total query agrees');

$adaBest = max($fernfallBest, $score('fernfall-1', 0, 0, 129000));
$monotonic = 0;
foreach ([[20, 30], [21, 120], [22, 10], [23, 510]] as [$index, $seeds]) {
    [$seeds, $gems, $time] = [min($seeds, 510), $seeds % 4, 30000 + $seeds * 50];
    $result = $submit(7, [run(['run_uuid' => uuid($index), 'seeds' => $seeds, 'gems' => $gems, 'time_ms' => $time])]);
    $adaBest = max($adaBest, $score('fernfall-1', $seeds, $gems, $time));
    check($result['total'] >= $monotonic && $result['total'] === $adaBest + $cloudcap, 'the total follows the stage bests and never goes down');
    $monotonic = $result['total'];
}

// Atomicity: a failing insert rolls back the runs before it in the batch.
$before = $rows(7);
$broken = rumblejack_normalize_run(run(['run_uuid' => uuid(30)]), $stages, time() * 1000)['run'];
$tooLong = ['stage_id' => str_repeat('x', 40)] + $broken;
throws(static fn() => rumblejack_record_runs($db, ['id' => 7, 'family_id' => 1], [$broken, $tooLong]), 'a database error is raised to the caller');
check(!$db->inTransaction() && $rows(7) === $before, 'a database error rolls back the whole batch');

// Rate limit: 200 rows per player in 10 minutes.
$fill = $db->prepare("INSERT INTO rumblejack_scores (user_id, family_id, stage_id, run_score, time_ms, seeds, gems, run_uuid, played_at)
    VALUES (8, 1, 'fernfall-1', 600, 30000, 0, 0, ?, NOW())");
for ($index = 0; $index < 195; $index++) {
    $fill->execute([uuid(1000 + $index)]);
}
$six = array_map(static fn(int $index): array => run(['run_uuid' => uuid(2000 + $index), 'expected_user_id' => 8]), range(0, 5));
$limited = $submit(8, $six);
check($limited['status'] === 'rate_limited' && $rows(8) === 195 && !$db->inTransaction(), 'a batch past the rate limit writes nothing');
$fits = $submit(8, array_slice($six, 0, 5));
check($fits['status'] === 'ok' && $fits['inserted'] === 5 && $rows(8) === 200, 'a batch up to the rate limit is recorded');
check($submit(8, [run(['run_uuid' => uuid(2010), 'expected_user_id' => 8])])['status'] === 'rate_limited', 'the limit holds once reached');
$resent = $submit(8, array_merge(array_slice($six, 0, 5), [run(['run_uuid' => uuid(1000), 'expected_user_id' => 8])]));
check($resent['status'] === 'ok' && $resent['inserted'] === 0 && count($resent['accepted']) === 6 && $rows(8) === 200,
    'a resend of recorded runs is accepted at the limit');
$mixed = $submit(8, array_merge(array_slice($six, 0, 5), [run(['run_uuid' => uuid(2010), 'expected_user_id' => 8])]));
check($mixed['status'] === 'rate_limited' && $rows(8) === 200 && !$db->inTransaction(), 'a resend with one new run still counts the new run');
$db->exec('UPDATE rumblejack_scores SET created_at = NOW() - INTERVAL 11 MINUTE WHERE user_id = 8');
check($submit(8, [run(['run_uuid' => uuid(2010), 'expected_user_id' => 8])])['status'] === 'ok', 'older rows leave the rate window');

check(rumblejack_record_runs($db, ['id' => 99, 'family_id' => 1], [$broken])['status'] === 'signed_out' && $rows(99) === 0, 'a removed account writes nothing');
check(rumblejack_record_runs($db, ['id' => 7, 'family_id' => 1], []) === ['status' => 'ok', 'total' => rumblejack_adventure_total($db, 7), 'inserted' => 0], 'an all-rejected batch still reports the total');

// Stage boards.
foreach ([[9, 2], [10, 1], [11, 1], [12, 1], [13, 1], [14, 3]] as [$userId, $familyId]) {
    $submit($userId, [run(['run_uuid' => uuid(3000 + $userId), 'expected_user_id' => $userId, 'seeds' => $userId * 5, 'gems' => 0, 'time_ms' => 70000])]);
}
$db->exec("INSERT INTO rumblejack_scores (user_id, family_id, stage_id, run_score, time_ms, seeds, gems, run_uuid, played_at)
    VALUES (14, 1, 'fernfall-1', 1999, 30000, 510, 3, '" . uuid(4000) . "', NOW())");
$board = rumblejack_stage_board($db, ['id' => 7, 'family_id' => 1], 'fernfall-1');
check(count($board['family']) === RUMBLEJACK_BOARD_SIZE, 'the family board shows the top five');
check(!in_array('Cy', array_column($board['family'], 'name'), true) && !in_array('Moved', array_column($board['family'], 'name'), true),
    'other families, and rows from a member’s earlier family, stay off the board');
$scores = array_column($board['family'], 'score');
$sorted = $scores;
rsort($sorted);
check($scores === $sorted && $board['family'][0] === ['name' => 'Ada', 'score' => $adaBest, 'is_you' => true], 'the board is ordered by best run and marks the player');
check(array_column($board['family'], 'name') === ['Ada', 'Ben', 'Gus', 'Fay', 'Eve'], 'the board keeps the five best members');
check($board['personal_best'] === $adaBest && $board['total'] === $adaBest + $cloudcap, 'the board carries the personal best and total');
check(count(array_filter($board['family'], static fn(array $row): bool => $row['is_you'])) === 1, 'only the player is marked');
$empty = rumblejack_stage_board($db, ['id' => 9, 'family_id' => 2], 'emberglass-1');
check($empty['personal_best'] === null && $empty['family'] === [], 'an unplayed stage has no best and an empty board');
check(rumblejack_stage_board($db, ['id' => 7, 'family_id' => 1], 'emberglass-1')['personal_best'] === null, 'flagged runs are not a personal best');

// The Family Arcade page reads the table through its generic score source.
$personal = $db->prepare('SELECT COUNT(*) AS plays, MAX(score) AS best,
        COUNT(CASE WHEN played_at >= ? AND played_at < ? THEN 1 END) AS today
    FROM rumblejack_scores WHERE user_id = ? AND flagged = 0');
$personal->execute([date('Y-m-d'), date('Y-m-d', strtotime('tomorrow')), 9]);
check($personal->fetch() == ['plays' => 1, 'best' => rumblejack_adventure_total($db, 9), 'today' => 1], 'the arcade page reads plays, best and today');

$db->exec('DROP TABLE IF EXISTS rumblejack_scores, users');
echo "Rumblejack database checks passed ($checks checks).\n";
