<?php
declare(strict_types=1);

/**
 * Rumblejack leaderboard reads and writes. Each function takes the PDO
 * connection and the player from Auth::getCurrentUser(), so the score API and
 * tests/rumblejack-api.php share the same queries. The rumblejack_scores table
 * comes from migrations/rumblejack-scores-v1.sql; nothing here creates it.
 */

require_once __DIR__ . '/scoring.php';

const RUMBLEJACK_RATE_WINDOW_MINUTES = 10;
const RUMBLEJACK_RATE_LIMIT = 200;
const RUMBLEJACK_RETRY_AFTER_SECONDS = 120;
const RUMBLEJACK_BOARD_SIZE = 5;

/** The player's adventure total: the best non-flagged run of each stage, summed. */
function rumblejack_adventure_total(PDO $db, int $userId): int
{
    $stmt = $db->prepare('
        SELECT COALESCE(SUM(best), 0) FROM (
            SELECT MAX(run_score) AS best FROM rumblejack_scores
            WHERE user_id = ? AND flagged = 0
            GROUP BY stage_id
        ) AS stage_bests');
    $stmt->execute([$userId]);
    return (int) $stmt->fetchColumn();
}

/**
 * Records runs normalized by rumblejack_parse_submission() in one transaction.
 *
 * The player's row is locked so submissions from several tabs or devices run
 * one at a time. A run_uuid the player already recorded is left unchanged and
 * still counts as accepted. Each new row's score column is set to the
 * adventure total after the write, so the highest score per player is their
 * total and never goes down.
 *
 * status is 'rate_limited' when the runs not yet recorded would take the
 * player past RUMBLEJACK_RATE_LIMIT rows in RUMBLEJACK_RATE_WINDOW_MINUTES
 * (a batch of repeats alone is never limited), and 'signed_out' when the
 * account no longer exists; nothing is written then.
 *
 * @param array{id: int|string, family_id: int|string} $user
 * @param list<array{uuid: string, stage_id: string, seeds: int, gems: int, time_ms: int, mode: string, played_at: string, run_score: int, flagged: int}> $runs
 * @return array{status: string, total: int, inserted: int}
 * @throws Throwable on a database error, after rolling back
 */
function rumblejack_record_runs(PDO $db, array $user, array $runs): array
{
    $userId = (int) $user['id'];
    $familyId = (int) $user['family_id'];
    if ($runs === []) {
        return ['status' => 'ok', 'total' => rumblejack_adventure_total($db, $userId), 'inserted' => 0];
    }

    $db->beginTransaction();
    try {
        $account = $db->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE');
        $account->execute([$userId]);
        if ($account->fetchColumn() === false) {
            $db->rollBack();
            return ['status' => 'signed_out', 'total' => 0, 'inserted' => 0];
        }

        // A resend of runs already recorded (say, after a lost reply) must still
        // be accepted, so only runs new to the player count towards the limit.
        $placeholders = implode(', ', array_fill(0, count($runs), '?'));
        $known = $db->prepare("SELECT run_uuid FROM rumblejack_scores WHERE user_id = ? AND run_uuid IN ($placeholders)");
        $known->execute([$userId, ...array_column($runs, 'uuid')]);
        $recorded = array_fill_keys($known->fetchAll(PDO::FETCH_COLUMN), true);
        $newRuns = array_values(array_filter($runs, static fn(array $run): bool => !isset($recorded[$run['uuid']])));

        if ($newRuns !== []) {
            $recent = $db->prepare('SELECT COUNT(*) FROM rumblejack_scores
                WHERE user_id = ? AND created_at > NOW() - INTERVAL ' . RUMBLEJACK_RATE_WINDOW_MINUTES . ' MINUTE');
            $recent->execute([$userId]);
            if ((int) $recent->fetchColumn() + count($newRuns) > RUMBLEJACK_RATE_LIMIT) {
                $db->rollBack();
                return ['status' => 'rate_limited', 'total' => 0, 'inserted' => 0];
            }
        }

        $insert = $db->prepare('INSERT INTO rumblejack_scores
                (user_id, family_id, stage_id, run_score, score, time_ms, seeds, gems, mode, run_uuid, played_at, flagged)
            VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE id = id');
        $inserted = [];
        foreach ($newRuns as $run) {
            $insert->execute([
                $userId, $familyId, $run['stage_id'], $run['run_score'], $run['time_ms'], $run['seeds'],
                $run['gems'], $run['mode'], $run['uuid'], $run['played_at'], $run['flagged'],
            ]);
            // One affected row is a new run; zero is a run_uuid already recorded.
            if ($insert->rowCount() === 1) {
                $inserted[] = $run['uuid'];
            }
        }

        $total = rumblejack_adventure_total($db, $userId);
        if ($inserted !== []) {
            $placeholders = implode(', ', array_fill(0, count($inserted), '?'));
            $db->prepare("UPDATE rumblejack_scores SET score = ? WHERE user_id = ? AND run_uuid IN ($placeholders)")
                ->execute([$total, $userId, ...$inserted]);
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    return ['status' => 'ok', 'total' => $total, 'inserted' => count($inserted)];
}

/**
 * The stage board for the player's family: their best and total, and the top
 * family members by best non-flagged run on the stage.
 *
 * @param array{id: int|string, family_id: int|string} $user
 * @return array{personal_best: ?int, total: int, family: list<array{name: string, score: int, is_you: bool}>}
 */
function rumblejack_stage_board(PDO $db, array $user, string $stageId): array
{
    $userId = (int) $user['id'];
    $familyId = (int) $user['family_id'];

    $best = $db->prepare('SELECT MAX(run_score) FROM rumblejack_scores WHERE user_id = ? AND stage_id = ? AND flagged = 0');
    $best->execute([$userId, $stageId]);
    $personalBest = $best->fetchColumn();

    $family = $db->prepare('
        SELECT u.id, u.full_name AS name, MAX(s.run_score) AS best
        FROM rumblejack_scores s
        JOIN users u ON u.id = s.user_id AND u.family_id = s.family_id
        WHERE s.family_id = ? AND s.stage_id = ? AND s.flagged = 0
        GROUP BY u.id, u.full_name
        ORDER BY best DESC, u.full_name, u.id
        LIMIT ' . RUMBLEJACK_BOARD_SIZE);
    $family->execute([$familyId, $stageId]);

    return [
        'personal_best' => $personalBest === null || $personalBest === false ? null : (int) $personalBest,
        'total' => rumblejack_adventure_total($db, $userId),
        'family' => array_map(static fn(array $row): array => [
            'name' => (string) $row['name'],
            'score' => (int) $row['best'],
            'is_you' => (int) $row['id'] === $userId,
        ], $family->fetchAll(PDO::FETCH_ASSOC)),
    ];
}
