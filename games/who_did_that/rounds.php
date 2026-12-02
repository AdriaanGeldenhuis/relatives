<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/NotificationTriggers.php';

final class WhoDidThatRounds
{
    public function __construct(private PDO $db, private int $familyId, private int $userId)
    {
    }

    public function recent(): array
    {
        $statement = $this->db->prepare('SELECT r.public_id, r.question, r.created_at,
                r.author_id = ? AS is_author, g.user_id IS NOT NULL AS has_guessed
            FROM who_did_that_rounds r
            LEFT JOIN who_did_that_guesses g ON g.round_id = r.id AND g.user_id = ?
            WHERE r.family_id = ? ORDER BY r.created_at DESC, r.id DESC');
        $statement->execute([$this->userId, $this->userId, $this->familyId]);
        return $statement->fetchAll();
    }

    public function find(string $publicId): ?array
    {
        $statement = $this->db->prepare('SELECT r.id, r.question, r.choice_1, r.choice_2, r.choice_3,
                r.author_id = ? AS is_author, g.chosen_option,
                CASE WHEN r.author_id = ? OR g.user_id IS NOT NULL THEN r.correct_option END AS correct_option,
                CASE WHEN r.author_id = ? OR g.user_id IS NOT NULL THEN r.story END AS story
            FROM who_did_that_rounds r
            LEFT JOIN who_did_that_guesses g ON g.round_id = r.id AND g.user_id = ?
            WHERE r.public_id = ? AND r.family_id = ?');
        $statement->execute([$this->userId, $this->userId, $this->userId, $this->userId, $publicId, $this->familyId]);
        return $statement->fetch() ?: null;
    }

    public function guessCount(int $roundId): int
    {
        $statement = $this->db->prepare('SELECT COUNT(*) FROM who_did_that_guesses WHERE round_id = ?');
        $statement->execute([$roundId]);
        return (int) $statement->fetchColumn();
    }

    public function publish(string $key, string $question, array $choices, int $correct, string $story): string
    {
        // Shuffle the option numbers so we can translate the correct choice to its saved position.
        $order = [1, 2, 3];
        shuffle($order);
        $publicId = bin2hex(random_bytes(16));
        $statement = $this->db->prepare('INSERT INTO who_did_that_rounds
            (public_id, family_id, author_id, submission_key, question, choice_1, choice_2, choice_3, correct_option, story)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $inserted = false;
        $this->db->beginTransaction();
        try {
            $statement->execute([$publicId, $this->familyId, $this->userId, $key, $question,
                $choices[$order[0]], $choices[$order[1]], $choices[$order[2]], array_search($correct, $order, true) + 1, $story]);
            $inserted = true;
            (new NotificationTriggers($this->db))->onWhoDidThatRoundPublished($this->familyId, $this->userId, whoDidThatRoundPath($publicId));
            $this->db->commit();
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            if ($inserted || !($error instanceof PDOException) || ($error->errorInfo[1] ?? null) !== 1062) {
                throw $error;
            }
            $retry = $this->db->prepare('SELECT public_id FROM who_did_that_rounds
                WHERE author_id = ? AND family_id = ? AND submission_key = ?');
            $retry->execute([$this->userId, $this->familyId, $key]);
            $savedId = $retry->fetchColumn();
            if ($savedId === false) {
                throw $error;
            }
            return $savedId;
        }
        return $publicId;
    }

    public function guess(string $publicId, int $option): void
    {
        $statement = $this->db->prepare('INSERT INTO who_did_that_guesses (round_id, user_id, chosen_option)
            SELECT r.id, ?, ? FROM who_did_that_rounds r
            WHERE r.public_id = ? AND r.family_id = ? AND r.author_id <> ?
            ON DUPLICATE KEY UPDATE chosen_option = who_did_that_guesses.chosen_option');
        $statement->execute([$this->userId, $option, $publicId, $this->familyId, $this->userId]);

        try {
            $read = $this->db->prepare('UPDATE notifications SET is_read = 1, read_at = NOW()
                WHERE user_id = ? AND type = ? AND action_url = ? AND is_read = 0');
            $read->execute([$this->userId, NotificationManager::TYPE_WHO_DID_THAT, whoDidThatRoundPath($publicId)]);
        } catch (PDOException) {
            error_log('Who Did That? could not clear the round notification.');
        }
    }

    public function delete(string $publicId, bool $canManageFamily): void
    {
        $statement = $this->db->prepare('DELETE FROM who_did_that_rounds
            WHERE public_id = ? AND family_id = ? AND (author_id = ? OR ? = 1)');
        $this->db->beginTransaction();
        try {
            $statement->execute([$publicId, $this->familyId, $this->userId, (int) $canManageFamily]);
            if ($statement->rowCount() === 1) {
                $alerts = $this->db->prepare('DELETE FROM notifications WHERE type = ? AND action_url = ?');
                $alerts->execute([NotificationManager::TYPE_WHO_DID_THAT, whoDidThatRoundPath($publicId)]);
            }
            $this->db->commit();
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
    }
}
