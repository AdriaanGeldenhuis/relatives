<?php
declare(strict_types=1);

final class FlashRounds
{
    public const DURATION = 30000;
    private const NETWORK_GRACE = 1800;

    public function __construct(private PDO $db, private FlashHelper $helper)
    {
    }

    public static function clock(): int
    {
        return (int) floor(microtime(true) * 1000);
    }

    public function day(string $date, int $userId, int $familyId): array
    {
        $challenge = $this->helper->getDailyChallenge($date);
        if (!$challenge) {
            $challenge = $this->helper->generateDailyChallenge($date);
        }
        if (!$challenge) {
            return ['success' => false, 'error' => 'The daily question is unavailable. Try again soon.'];
        }
        $attempt = $this->helper->getUserAttempt($userId, $date);
        $round = $attempt ? null : $this->round($date, $userId);
        unset($challenge['id']);
        if (!$round && !$attempt) {
            unset($challenge['question'], $challenge['format_hint']);
        }
        $next = new DateTimeImmutable('tomorrow midnight', new DateTimeZone('Africa/Johannesburg'));
        $payload = [
            'success' => true,
            'challenge' => $challenge,
            'current_date' => $this->helper->getTodayDate(),
            'next_daily_ms' => $next->getTimestamp() * 1000,
            'user_status' => ['has_played_today' => (bool) $attempt, 'user_streak' => $this->helper->getUserStreak($userId)],
            'family_status' => $familyId ? $this->helper->getFamilyParticipation($familyId, $date) : null,
        ];
        if ($round) {
            $started = (int) $round['started_ms'];
            $payload['round'] = [
                'started_ms' => $started,
                'deadline_ms' => $started + self::DURATION,
                'locked' => $round['locked_ms'] !== null
            ];
        }
        if ($attempt) {
            $full = $this->helper->getFullChallenge($date);
            $best = $this->db->prepare('SELECT personal_best_date FROM flash_user_stats WHERE user_id = ?');
            $best->execute([$userId]);
            $payload['attempt'] = [
                'verdict' => $attempt['verdict'],
                'reason' => $attempt['reason'],
                'confidence' => (int) $attempt['confidence'],
                'score' => (int) $attempt['score'],
                'base_score' => (int) $attempt['base_score'],
                'speed_bonus' => (int) $attempt['speed_bonus'],
                'answer_text' => $attempt['answer_text'],
                'normalized_answer' => $attempt['normalized_answer'],
                'correct_answers' => $full['valid_answers'] ?? [],
                'answered_in_ms' => (int) $attempt['answered_in_ms'],
                'timed_out' => $attempt['answer_text'] === '' && (int) $attempt['answered_in_ms'] >= self::DURATION,
                'is_personal_best' => (int) $attempt['score'] > 0 && $best->fetchColumn() === $date,
            ];
            $payload['ranks'] = $this->helper->getUserRanks($userId, $familyId, $date);
        }
        $payload['server_now_ms'] = self::clock();
        return $payload;
    }

    public function begin(string $date, int $userId, int $familyId): array
    {
        if (!$this->helper->getDailyChallenge($date) && !$this->helper->generateDailyChallenge($date)) {
            return ['success' => false, 'error' => 'The daily question is unavailable. Try again soon.'];
        }
        // A published question and its round are kept in sync with admin edits.
        $this->db->beginTransaction();
        try {
            $challenge = $this->db->prepare('SELECT id FROM flash_daily_challenges WHERE challenge_date = ? FOR UPDATE');
            $challenge->execute([$date]);
            $challenge->fetchColumn();
            if (!$this->helper->getUserAttempt($userId, $date)) {
                $stmt = $this->db->prepare('INSERT INTO flash_ranked_rounds (challenge_date, user_id, started_ms)
                    VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE started_ms = started_ms');
                $stmt->execute([$date, $userId, self::clock()]);
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
        return $this->day($date, $userId, $familyId);
    }

    public function finish(string $date, int $userId, int $familyId, string $answer, int $received): array
    {
        if ($this->helper->getUserAttempt($userId, $date)) return $this->day($date, $userId, $familyId);

        $round = $this->round($date, $userId);
        if (!$round) return ['success' => false, 'code' => 'round_required', 'error' => 'Start the daily challenge before submitting.'];
        $deadline = (int) $round['started_ms'] + self::DURATION;
        if ($round['locked_ms'] === null) {
            if ($answer === '' && $received < $deadline) {
                return ['success' => false, 'code' => 'clock_running', 'error' => 'There’s still time to answer.'];
            }
            if ($received > $deadline + self::NETWORK_GRACE) $answer = '';
            $lock = $this->db->prepare('UPDATE flash_ranked_rounds SET locked_ms = ?, answer_text = ?
                WHERE challenge_date = ? AND user_id = ? AND locked_ms IS NULL');
            $lock->execute([$received, $answer, $date, $userId]);
        }

        // The first received answer stays locked if scoring or returning the response is interrupted.
        $this->db->beginTransaction();
        try {
            $round = $this->round($date, $userId, true);
            $player = $this->db->prepare('SELECT id FROM users WHERE id = ? FOR UPDATE');
            $player->execute([$userId]);
            $player->fetchColumn();
            if (!$this->helper->getUserAttempt($userId, $date)) {
                $challenge = $this->helper->getFullChallenge($date);
                if (!$challenge) throw new RuntimeException('Ranked question is missing.');
                $this->record($round, $challenge, $userId, $familyId);
                $clear = $this->db->prepare('UPDATE flash_ranked_rounds SET answer_text = NULL WHERE challenge_date = ? AND user_id = ?');
                $clear->execute([$date, $userId]);
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollBack();
            throw $error;
        }
        return $this->day($date, $userId, $familyId);
    }

    private function round(string $date, int $userId, bool $lock = false): ?array
    {
        $stmt = $this->db->prepare('SELECT started_ms, locked_ms, answer_text FROM flash_ranked_rounds
            WHERE challenge_date = ? AND user_id = ?' . ($lock ? ' FOR UPDATE' : ''));
        $stmt->execute([$date, $userId]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    private function record(array $round, array $challenge, int $userId, int $familyId): void
    {
        $answer = (string) $round['answer_text'];
        $elapsed = min(self::DURATION, max(0, (int) $round['locked_ms'] - (int) $round['started_ms']));
        $grade = $this->helper->validateAnswer($answer, $challenge['valid_answers'], $challenge['partial_rules'], $challenge['answer_type']);
        if ($answer === '') $grade['reason'] = 'Time ran out before an answer reached the game.';
        $score = $this->helper->calculateScore($grade['verdict'], $elapsed);
        $start = date('Y-m-d H:i:s', intdiv((int) $round['started_ms'], 1000));
        $end = date('Y-m-d H:i:s', intdiv((int) $round['started_ms'] + $elapsed, 1000));
        $date = $challenge['challenge_date'];
        $stmt = $this->db->prepare('INSERT INTO flash_attempts (
            challenge_date, user_id, family_id, answer_text, normalized_answer, verdict, confidence, reason,
            base_score, speed_bonus, score, started_at, answered_at, ended_at, answered_in_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $stmt->execute([
            $date, $userId, $familyId ?: null, $answer, $grade['normalized_answer'], $grade['verdict'],
            $grade['confidence'], mb_substr($grade['reason'], 0, 160), $score['base_score'], $score['speed_bonus'],
            $score['score'], $start, $end, $end, $elapsed
        ]);
        $id = (int) $this->db->lastInsertId();
        $this->helper->updateUserStats($userId, $grade['verdict'], $score['score'], $date);
        $this->helper->logValidation($id, $grade['method']);
    }
}
