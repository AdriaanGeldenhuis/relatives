<?php
declare(strict_types=1);

/**
 * Rumblejack stage table, run score and submitted-run checks.
 *
 * Pure functions with no session or database access, shared by the score API
 * and tests/rumblejack-api.php. games/rumblejack/js/scoring.js computes the
 * same run score in the browser; tests/rumblejack-scoring.test.cjs checks
 * that both agree.
 */

const RUMBLEJACK_MAX_RUN_SCORE = 2000;
const RUMBLEJACK_MAX_BATCH = 20;
const RUMBLEJACK_MAX_BODY_BYTES = 32768;
const RUMBLEJACK_PLAYED_AT_WINDOW_MS = 90 * 86400 * 1000;
const RUMBLEJACK_MAX_TIME_MS = 86400 * 1000;
const RUMBLEJACK_MAX_EPOCH_MS = 9999999999999;
const RUMBLEJACK_UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iD';
const RUMBLEJACK_MODES = ['big', 'little'];

/**
 * Reads games/rumblejack/stages.json, keyed by stage ID.
 *
 * @return array<string, array{world: int, act: int, maxSeeds: int, gems: int, parMs: int, minMs: int}>
 * @throws RuntimeException|JsonException when the file is missing or malformed
 */
function rumblejack_stages(?string $path = null): array
{
    static $loaded = [];
    $path ??= dirname(__DIR__) . '/stages.json';
    if (isset($loaded[$path])) {
        return $loaded[$path];
    }

    $json = @file_get_contents($path);
    if ($json === false) {
        throw new RuntimeException("Rumblejack stages are missing at $path.");
    }
    $data = json_decode($json, true, 8, JSON_THROW_ON_ERROR);
    if (!is_array($data) || ($data['version'] ?? null) !== 1 || !is_array($data['stages'] ?? null)
        || $data['stages'] === [] || !array_is_list($data['stages'])) {
        throw new RuntimeException('Rumblejack stages.json has an unexpected shape.');
    }

    $limits = ['world' => 255, 'act' => 255, 'maxSeeds' => 65535, 'gems' => 255, 'parMs' => RUMBLEJACK_MAX_TIME_MS, 'minMs' => RUMBLEJACK_MAX_TIME_MS];
    $stages = [];
    foreach ($data['stages'] as $stage) {
        $id = is_array($stage) ? ($stage['id'] ?? null) : null;
        if (!is_string($id) || !preg_match('/^[a-z][a-z0-9-]{0,31}$/D', $id) || isset($stages[$id])) {
            throw new RuntimeException('Rumblejack stages.json has a missing, invalid or repeated stage ID.');
        }
        $entry = [];
        foreach ($limits as $key => $max) {
            $value = $stage[$key] ?? null;
            if (!is_int($value) || $value < 0 || $value > $max) {
                throw new RuntimeException("Rumblejack stage $id has an invalid $key.");
            }
            $entry[$key] = $value;
        }
        if ($entry['maxSeeds'] < 1 || $entry['parMs'] < 1 || $entry['minMs'] > $entry['parMs']) {
            throw new RuntimeException("Rumblejack stage $id needs seeds, a par time and a minimum time below par.");
        }
        $stages[$id] = $entry;
    }
    return $loaded[$path] = $stages;
}

/** Math.round() for the non-negative values the score uses. */
function rumblejack_round(int|float $value): int
{
    return (int) floor($value + 0.5);
}

function rumblejack_clamp(int|float $value, int|float $low, int|float $high): int|float
{
    return min(max($value, $low), $high);
}

/**
 * Points for one cleared stage, the same as Rumblejack.scoring.runScore():
 * 600 for the clear, up to 500 for seeds, up to 450 for gems and up to 450 for
 * time (full at or under par, nothing at twice par), capped at 2000.
 *
 * @param array{maxSeeds: int, gems: int, parMs: int}|string $stage a stage entry or stage ID
 */
function rumblejack_run_score(array|string $stage, int $seeds, int $gems, int $timeMs): int
{
    if (is_string($stage)) {
        $stage = rumblejack_stages()[$stage] ?? null;
        if ($stage === null) {
            return 0;
        }
    }
    $seedPoints = rumblejack_round(500 * rumblejack_clamp($seeds, 0, $stage['maxSeeds']) / $stage['maxSeeds']);
    $gemPoints = $stage['gems'] > 0 ? rumblejack_round(450 * rumblejack_clamp($gems, 0, $stage['gems']) / $stage['gems']) : 0;
    $timePoints = rumblejack_round(450 * rumblejack_clamp((2 * $stage['parMs'] - $timeMs) / $stage['parMs'], 0, 1));
    return min(RUMBLEJACK_MAX_RUN_SCORE, 600 + $seedPoints + $gemPoints + $timePoints);
}

/** A JSON whole number within [$min, $max], or null. */
function rumblejack_whole(mixed $value, int $min, int $max): ?int
{
    if (is_float($value) && is_finite($value) && floor($value) === $value && $value >= $min && $value <= $max) {
        return (int) $value;
    }
    return is_int($value) && $value >= $min && $value <= $max ? $value : null;
}

/** A positive account ID sent as a JSON integer or a digit string, or null. */
function rumblejack_account_id(mixed $value): ?int
{
    if (is_string($value) && preg_match('/^[1-9][0-9]{0,17}$/D', $value)) {
        return (int) $value;
    }
    return is_int($value) && $value > 0 ? $value : null;
}

/** The run_uuid to name in the reply's rejected list, when it is safe to echo. */
function rumblejack_reply_uuid(mixed $run): ?string
{
    $uuid = is_array($run) ? ($run['run_uuid'] ?? null) : null;
    return is_string($uuid) && preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $uuid) ? $uuid : null;
}

/**
 * Whether a run would be kept off the leaderboards: more seeds or gems than
 * the stage holds, or a clear faster than the stage's minimum time.
 *
 * @param array{maxSeeds: int, gems: int, minMs: int} $stage
 */
function rumblejack_is_flagged(array $stage, int $seeds, int $gems, int $timeMs): bool
{
    return $seeds > $stage['maxSeeds'] || $gems > $stage['gems'] || $timeMs < $stage['minMs'];
}

/**
 * Checks one submitted run and returns ['run' => normalized run] or
 * ['error' => field name]. Seeds and gems over the stage's count are clamped
 * and the run is flagged; played_at is held to the last 90 days and stored as
 * a local DATETIME in PHP's default time zone.
 *
 * @param array<string, array{maxSeeds: int, gems: int, parMs: int, minMs: int}> $stages
 * @return array{run?: array{uuid: string, reply_uuid: string, expected_user_id: int, stage_id: string, seeds: int, gems: int, time_ms: int, mode: string, played_at: string, run_score: int, flagged: int}, error?: string}
 */
function rumblejack_normalize_run(mixed $run, array $stages, int $nowMs): array
{
    if (!is_array($run)) {
        return ['error' => 'run'];
    }
    $uuid = $run['run_uuid'] ?? null;
    if (!is_string($uuid) || !preg_match(RUMBLEJACK_UUID_PATTERN, $uuid)) {
        return ['error' => 'run_uuid'];
    }
    $expectedUserId = rumblejack_account_id($run['expected_user_id'] ?? null);
    if ($expectedUserId === null) {
        return ['error' => 'expected_user_id'];
    }
    $stageId = $run['stage_id'] ?? null;
    if (!is_string($stageId) || !isset($stages[$stageId])) {
        return ['error' => 'stage_id'];
    }
    $fields = [
        'seeds' => rumblejack_whole($run['seeds'] ?? null, 0, 65535),
        'gems' => rumblejack_whole($run['gems'] ?? null, 0, 255),
        'time_ms' => rumblejack_whole($run['time_ms'] ?? null, 0, RUMBLEJACK_MAX_TIME_MS),
        'played_at' => rumblejack_whole($run['played_at'] ?? null, 0, RUMBLEJACK_MAX_EPOCH_MS),
    ];
    foreach ($fields as $name => $value) {
        if ($value === null) {
            return ['error' => $name];
        }
    }
    $mode = $run['mode'] ?? null;
    if (!is_string($mode) || !in_array($mode, RUMBLEJACK_MODES, true)) {
        return ['error' => 'mode'];
    }

    $stage = $stages[$stageId];
    $flagged = rumblejack_is_flagged($stage, $fields['seeds'], $fields['gems'], $fields['time_ms']);
    $seeds = min($fields['seeds'], $stage['maxSeeds']);
    $gems = min($fields['gems'], $stage['gems']);
    $playedMs = rumblejack_clamp($fields['played_at'], $nowMs - RUMBLEJACK_PLAYED_AT_WINDOW_MS, $nowMs);

    return ['run' => [
        'uuid' => strtolower($uuid),
        'reply_uuid' => $uuid,
        'expected_user_id' => $expectedUserId,
        'stage_id' => $stageId,
        'seeds' => $seeds,
        'gems' => $gems,
        'time_ms' => $fields['time_ms'],
        'mode' => $mode,
        'played_at' => date('Y-m-d H:i:s', intdiv((int) $playedMs, 1000)),
        'run_score' => rumblejack_run_score($stage, $seeds, $gems, $fields['time_ms']),
        'flagged' => $flagged ? 1 : 0,
    ]];
}

/**
 * Checks a decoded submit_score.php body for the signed-in player.
 *
 * error is 'invalid_request' (400) when the body is not {"runs": [1..20 runs]},
 * or 'account_changed' (409) when any run names a different expected_user_id.
 * Otherwise runs holds the valid runs once each, accepted names every valid
 * run_uuid as sent (repeats included) and rejected names the malformed runs.
 *
 * @param array<string, array{maxSeeds: int, gems: int, parMs: int, minMs: int}> $stages
 * @return array{error: ?string, runs: list<array>, accepted: list<string>, rejected: list<string>}
 */
function rumblejack_parse_submission(mixed $body, int $userId, array $stages, int $nowMs): array
{
    $result = ['error' => null, 'runs' => [], 'accepted' => [], 'rejected' => []];
    $runs = is_array($body) ? ($body['runs'] ?? null) : null;
    if (!is_array($runs) || $runs === [] || !array_is_list($runs) || count($runs) > RUMBLEJACK_MAX_BATCH) {
        return ['error' => 'invalid_request'] + $result;
    }
    foreach ($runs as $run) {
        $owner = is_array($run) ? rumblejack_account_id($run['expected_user_id'] ?? null) : null;
        if ($owner !== null && $owner !== $userId) {
            return ['error' => 'account_changed'] + $result;
        }
    }

    $seen = [];
    foreach ($runs as $run) {
        $checked = rumblejack_normalize_run($run, $stages, $nowMs);
        if (!isset($checked['run'])) {
            $uuid = rumblejack_reply_uuid($run);
            if ($uuid !== null) {
                $result['rejected'][] = $uuid;
            }
            continue;
        }
        $normalized = $checked['run'];
        if (!isset($seen[$normalized['uuid']])) {
            $seen[$normalized['uuid']] = true;
            $result['runs'][] = $normalized;
        }
        $result['accepted'][] = $normalized['reply_uuid'];
    }
    $result['accepted'] = array_values(array_unique($result['accepted']));
    $result['rejected'] = array_values(array_diff(array_unique($result['rejected']), $result['accepted']));
    return $result;
}
