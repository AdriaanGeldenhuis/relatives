<?php
declare(strict_types=1);

require_once __DIR__ . '/../messages/api/classes/MessageAttachments.php';
require_once __DIR__ . '/../notes/store.php'; // notesImagePaths(), notesIsPrivateMedia(), avatarPath()

/**
 * Carries out an account deletion request.
 *
 * legal/delete-account.php tells people what is deleted and what stays. Keep
 * that page and this class in step:
 *
 * - Rows that belong to the member are deleted (USER_ROWS).
 * - Items the member added to the family's shared spaces stay, without the
 *   member's name (SHARED_ITEMS).
 * - When the member is the last one in the family, the family and everything
 *   in it is deleted too.
 * - Billing records, content reports and the outcome of the request are kept
 *   (FAMILY_RECORDS_KEPT, account_deletion_outcomes).
 *
 * Every statement runs only when its table and columns exist, so the class
 * works on databases that do not have every feature's tables.
 */
final class AccountDeletion
{
    /** table => columns that name the member. Rows that match are deleted. */
    private const USER_ROWS = [
        'account_deletion_requests' => ['user_id'],
        'app_crash_reports' => ['user_id'],
        'audit_log' => ['user_id'],
        'blockforge_family_turns' => ['user_id'],
        'blockforge_scores' => ['user_id'],
        'calendar_permissions' => ['calendar_owner_id', 'granted_to_user_id', 'granted_by'],
        'chat_preferences' => ['user_id'],
        'devices' => ['user_id'],
        'event_approvals' => ['submitted_by'],
        'event_history' => ['changed_by'],
        'event_sync_log' => ['user_id'],
        'fcm_tokens' => ['user_id'],
        'flash_attempts' => ['user_id'],
        'flash_ranked_rounds' => ['user_id'],
        'flash_user_stats' => ['user_id'],
        'geofence_events' => ['user_id'],
        'ht_ai_rate_limits' => ['user_id'],
        'ht_trip_expenses' => ['paid_by'],
        'ht_trip_members' => ['user_id'],
        'ht_trip_packing_items' => ['user_id'],
        'ht_trip_vote_responses' => ['user_id'],
        'ht_trip_votes' => ['created_by_user_id'],
        'ht_trip_wallet_items' => ['user_id'],
        'ht_trips' => ['user_id'],
        'ht_user_calendar_tokens' => ['user_id'],
        'message_archives' => ['user_id'],
        'message_delivery_status' => ['user_id'],
        'message_edit_history' => ['edited_by'],
        'message_mentions' => ['mentioned_user_id'],
        'message_queue' => ['user_id'],
        'message_reactions' => ['user_id'],
        'message_reads' => ['user_id'],
        'message_receipts' => ['user_id'],
        'message_send_receipts' => ['user_id'],
        'neon_flags' => ['user_id'],
        'neon_scores' => ['user_id'],
        'notification_delivery_log' => ['user_id'],
        'notification_preferences' => ['user_id'],
        'notification_settings' => ['user_id'],
        'notifications' => ['user_id', 'from_user_id'],
        'poll_votes' => ['user_id'],
        'push_deliveries' => ['user_id'],
        'push_subscriptions' => ['user_id'],
        'rumblejack_scores' => ['user_id'],
        'schedule_events' => ['user_id', 'added_by'],
        'schedule_productivity' => ['user_id'],
        'schedule_templates' => ['user_id'],
        'scheduled_messages' => ['user_id'],
        'search_history' => ['user_id'],
        'sessions' => ['user_id'],
        'shopping_bulk_operations' => ['user_id'],
        'shopping_list_shares' => ['created_by'],
        'snake_scores' => ['user_id'],
        'story_views' => ['viewer_id'],
        'tracking_alert_deliveries' => ['user_id'],
        'tracking_consent' => ['user_id'],
        'tracking_current' => ['user_id'],
        'tracking_events' => ['user_id'],
        'tracking_fix_receipts' => ['user_id'],
        'tracking_geofence_state' => ['user_id'],
        'tracking_live_phones' => ['user_id'],
        'tracking_live_viewers' => ['user_id'],
        'tracking_locations' => ['user_id'],
        'tracking_place_state' => ['user_id'],
        'tracking_wake_requests' => ['requester_id'],
        'tracking_wake_targets' => ['user_id'],
        'typing_indicators' => ['user_id'],
        'user_consents' => ['user_id'],
        'user_notification_prefs' => ['user_id'],
        'user_privacy_settings' => ['user_id'],
        'user_stories' => ['user_id'],
        'user_sync_state' => ['user_id'],
        'voice_analytics' => ['user_id'],
        'voice_command_log' => ['user_id'],
        'voice_commands' => ['user_id'],
        'weather_notification_schedule' => ['user_id'],
        'weather_saved_cities' => ['user_id'],
        'web_push_subscriptions' => ['user_id'],
        'who_did_that_guesses' => ['user_id'],
        'who_did_that_rounds' => ['author_id'],
    ];

    /**
     * table => columns that name the member on an item the family shares.
     * The item stays and the column is cleared. Where a database does not
     * allow the column to be empty, the item cannot stay without the member
     * and is deleted instead.
     */
    private const SHARED_ITEMS = [
        'events' => ['user_id', 'created_by', 'assigned_to'],
        'event_approvals' => ['reviewed_by'],
        'event_history' => ['undone_by'],
        'flash_family_stats' => ['family_winner_id'],
        'notes' => ['user_id'],
        'pinned_messages' => ['pinned_by'],
        'schedule_events' => ['assigned_to'],
        'shopping_history' => ['bought_by'],
        'shopping_items' => ['added_by', 'assigned_to'],
        'tracking_family_sessions' => ['started_by_user_id'],
        'tracking_geofences' => ['created_by_user_id'],
        'tracking_places' => ['created_by_user_id'],
    ];

    /** Tables with a family_id whose rows outlive the family: billing and safety records. */
    private const FAMILY_RECORDS_KEPT = ['payment_history', 'subscriptions', 'content_reports'];

    /** table => column that points at a chat message. These rows go with the message. */
    private const MESSAGE_CHILDREN = [
        'message_delivery_status' => 'message_id',
        'message_edit_history' => 'message_id',
        'message_mentions' => 'message_id',
        'message_reactions' => 'message_id',
        'message_reads' => 'message_id',
        'message_search_index' => 'message_id',
        'message_threads' => 'root_message_id',
        'pinned_messages' => 'message_id',
    ];

    /** Tables whose rows carry chat attachment paths. */
    private const MEDIA_TABLES = ['messages', 'message_archives', 'message_queue', 'scheduled_messages'];

    private const SUCCESSOR_ORDER = "(status = 'active') DESC, (role = 'admin') DESC, created_at, id";

    private PDO $db;
    private string $root;
    /** @var array<string, array<string, bool>>|null table => column => nullable */
    private ?array $schema = null;

    public function __construct(PDO $db)
    {
        $this->db = $db;
        $this->root = dirname(__DIR__);
    }

    /**
     * What completing the request would do, for the operator's screen.
     *
     * @return array{family_id:int, deletes_family:bool, new_owner:?string, store_subscription:bool, open_reports:int}|null
     */
    public function plan(int $userId): ?array
    {
        $billing = $this->has('families', ['billing_platform']) ? 'f.billing_platform' : "'none'";
        $stmt = $this->db->prepare(
            "SELECT u.family_id, u.role, f.owner_user_id, f.subscription_status, $billing AS billing_platform
             FROM users u JOIN families f ON f.id = u.family_id WHERE u.id = ?"
        );
        $stmt->execute([$userId]);
        $member = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$member) {
            return null;
        }
        $others = $this->db->prepare(
            'SELECT full_name FROM users WHERE family_id = ? AND id <> ? ORDER BY ' . self::SUCCESSOR_ORDER
        );
        $others->execute([$member['family_id'], $userId]);
        $successor = $others->fetchColumn();
        $isOwner = $member['role'] === 'owner' || (int) $member['owner_user_id'] === $userId;
        $openReports = 0;
        if ($this->has('content_reports', ['author_id', 'reporter_id', 'status'])) {
            $reports = $this->db->prepare(
                "SELECT COUNT(*) FROM content_reports WHERE status = 'open' AND (author_id = ? OR reporter_id = ?)"
            );
            $reports->execute([$userId, $userId]);
            $openReports = (int) $reports->fetchColumn();
        }

        return [
            'family_id' => (int) $member['family_id'],
            'deletes_family' => $successor === false,
            'new_owner' => $isOwner && $successor !== false ? (string) $successor : null,
            'store_subscription' => $member['subscription_status'] === 'active'
                && $member['billing_platform'] !== 'none',
            'open_reports' => $openReports,
        ];
    }

    /**
     * Delete the account of a member who asked for it.
     *
     * @return array{family_deleted:bool, new_owner_id:?int, files_removed:int, files_failed:int}
     * @throws DomainException when the account cannot be deleted; nothing is changed
     */
    public function complete(int $userId, int $operatorId): array
    {
        if ($userId === $operatorId) {
            throw new DomainException('You cannot delete the account you are signed in with.');
        }

        $this->db->beginTransaction();
        try {
            $member = $this->row('SELECT family_id, role, email FROM users WHERE id = ? FOR UPDATE', [$userId]);
            if (!$member) {
                throw new DomainException('This account no longer exists.');
            }
            if (!$this->row('SELECT user_id FROM account_deletion_requests WHERE user_id = ?', [$userId])) {
                throw new DomainException('This account has no deletion request.');
            }
            $familyId = (int) $member['family_id'];
            $family = $this->row('SELECT owner_user_id FROM families WHERE id = ? FOR UPDATE', [$familyId]);
            $others = $this->db->prepare(
                'SELECT id FROM users WHERE family_id = ? AND id <> ? ORDER BY ' . self::SUCCESSOR_ORDER . ' FOR UPDATE'
            );
            $others->execute([$familyId, $userId]);
            $successor = $others->fetchColumn();
            $others->closeCursor();
            $deletesFamily = $successor === false;

            $files = $deletesFamily
                ? [...$this->chatFiles(self::MEDIA_TABLES, 'family_id', $familyId), ...$this->noteFiles($familyId)]
                : $this->chatFiles(self::MEDIA_TABLES, 'user_id', $userId);

            $newOwnerId = null;
            $isOwner = $member['role'] === 'owner' || (int) ($family['owner_user_id'] ?? 0) === $userId;
            if (!$deletesFamily && $isOwner) {
                $newOwnerId = (int) $successor;
                $this->db->prepare("UPDATE users SET role = 'owner' WHERE id = ?")->execute([$newOwnerId]);
                $this->db->prepare('UPDATE families SET owner_user_id = ? WHERE id = ?')
                    ->execute([$newOwnerId, $familyId]);
            }

            $this->deleteMember($userId, (string) $member['email']);
            if ($deletesFamily) {
                $this->deleteFamily($familyId);
            }

            $this->db->prepare(
                "INSERT INTO account_deletion_outcomes (user_id, operator_id, status) VALUES (?, ?, 'completed')
                 ON DUPLICATE KEY UPDATE operator_id = VALUES(operator_id), status = VALUES(status), recorded_at = NOW()"
            )->execute([$userId, $operatorId]);
            $this->db->commit();
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }

        // Files cannot be rolled back, so they go only after the database has let go of them.
        $removed = $failed = 0;
        try {
            // Still in use: attachments on the family's remaining messages, and on reports not yet reviewed.
            $kept = [
                ...$this->chatFiles(self::MEDIA_TABLES, 'family_id', $familyId),
                ...$this->chatFiles(['content_reports'], 'family_id', $familyId, "AND status = 'open'"),
            ];
            foreach (array_diff($files, $kept) as $path) {
                $file = $this->root . $path;
                if (is_file($file)) {
                    @unlink($file) ? $removed++ : $failed++;
                }
            }
            $avatar = avatarPath($userId);
            if (is_file($avatar)) {
                @unlink($avatar) ? $removed++ : $failed++;
            }
            @rmdir(dirname($avatar));
            @rmdir(dirname($avatar, 2));
            $this->scrubHelpLog($userId);
        } catch (Throwable $error) {
            $failed++;
            error_log('Account deletion: files of user ' . $userId . ' need a manual check: ' . $error->getMessage());
        }
        if ($failed) {
            error_log('Account deletion: ' . $failed . ' file(s) of user ' . $userId . ' could not be removed.');
        }

        return [
            'family_deleted' => $deletesFamily,
            'new_owner_id' => $newOwnerId,
            'files_removed' => $removed,
            'files_failed' => $failed,
        ];
    }

    private function deleteMember(int $userId, string $email): void
    {
        $sent = '(SELECT id FROM messages WHERE user_id = ?)';

        // What hangs off the member's chat messages: copies, indexes, and other members' marks on them.
        foreach (self::MESSAGE_CHILDREN as $table => $column) {
            $this->step($table, [$column], "DELETE FROM `$table` WHERE `$column` IN $sent", [$userId]);
        }
        // Deleted here, not left to the cascade from users: only a direct delete runs the
        // triggers that tell the family's open chats to drop these messages.
        $this->step('messages', ['user_id'], 'DELETE FROM messages WHERE user_id = ?', [$userId]);

        // Notifications the member received or caused (these quote the member's name and messages).
        if ($this->has('notifications', ['id', 'user_id', 'from_user_id'])) {
            $about = '(SELECT id FROM notifications WHERE user_id = ? OR from_user_id = ?)';
            foreach (['notification_delivery_log', 'push_deliveries'] as $table) {
                $this->step($table, ['notification_id'], "DELETE FROM `$table` WHERE notification_id IN $about", [$userId, $userId]);
            }
        }
        if ($this->has('flash_attempts', ['id', 'user_id'])) {
            $this->step('flash_validation_logs', ['attempt_id'],
                'DELETE FROM flash_validation_logs WHERE attempt_id IN (SELECT id FROM flash_attempts WHERE user_id = ?)', [$userId]);
        }
        $this->step('ht_trip_members', ['invited_email'], 'DELETE FROM ht_trip_members WHERE invited_email = ?', [$email]);
        $this->step('tracking_sharing_cutoffs', ['subject_type', 'subject_id'],
            "DELETE FROM tracking_sharing_cutoffs WHERE subject_type = 'user' AND subject_id = ?", [$userId]);
        $this->step('request_limits', ['bucket'],
            'DELETE FROM request_limits WHERE bucket = ? OR bucket LIKE ?', ['report:' . $userId, 'ai:%:' . $userId]);

        foreach (self::USER_ROWS as $table => $columns) {
            foreach ($columns as $column) {
                $this->step($table, [$column], "DELETE FROM `$table` WHERE `$column` = ?", [$userId]);
            }
        }
        foreach (self::SHARED_ITEMS as $table => $columns) {
            foreach ($columns as $column) {
                $sql = ($this->schema()[$table][$column] ?? false)
                    ? "UPDATE `$table` SET `$column` = NULL WHERE `$column` = ?"
                    : "DELETE FROM `$table` WHERE `$column` = ?";
                $this->step($table, [$column], $sql, [$userId]);
            }
        }

        $this->db->prepare('DELETE FROM users WHERE id = ?')->execute([$userId]);
    }

    private function deleteFamily(int $familyId): void
    {
        // Rows that hang off the family's events, messages and lists without a family_id of their own.
        $children = ['messages' => self::MESSAGE_CHILDREN, 'events' => [], 'shopping_lists' => []];
        foreach (['event_approvals', 'event_conflicts', 'event_history', 'event_reminders', 'event_subtasks', 'event_sync_queue'] as $table) {
            $children['events'][$table] = 'event_id';
        }
        foreach (['shopping_list_shares', 'shopping_items'] as $table) {
            $children['shopping_lists'][$table] = 'list_id';
        }
        foreach ($children as $parent => $tables) {
            if (!$this->has($parent, ['id', 'family_id'])) {
                continue;
            }
            foreach ($tables as $table => $column) {
                $this->step($table, [$column],
                    "DELETE FROM `$table` WHERE `$column` IN (SELECT id FROM `$parent` WHERE family_id = ?)", [$familyId]);
            }
        }
        $this->step('tracking_sharing_cutoffs', ['subject_type', 'subject_id'],
            "DELETE FROM tracking_sharing_cutoffs WHERE subject_type = 'family' AND subject_id = ?", [$familyId]);

        // Messages first: their delete triggers write to the change feed, which is swept below.
        $this->step('messages', ['family_id'], 'DELETE FROM messages WHERE family_id = ?', [$familyId]);
        foreach ($this->schema() as $table => $columns) {
            if (isset($columns['family_id']) && !in_array($table, [...self::FAMILY_RECORDS_KEPT, 'families', 'users', 'messages'], true)) {
                $this->db->prepare("DELETE FROM `$table` WHERE family_id = ?")->execute([$familyId]);
            }
        }
        $this->db->prepare('DELETE FROM families WHERE id = ?')->execute([$familyId]);
    }

    /** Web paths of the chat attachments held by rows of these tables. */
    private function chatFiles(array $tables, string $column, int $id, string $and = ''): array
    {
        $paths = [];
        foreach ($tables as $table) {
            if (!$this->has($table, [$column, 'media_path'])) {
                continue;
            }
            $thumbnail = $this->has($table, ['media_thumbnail']) ? 'media_thumbnail' : 'NULL';
            $type = $this->has($table, ['message_type']) ? 'message_type' : "'file'";
            $stmt = $this->db->prepare(
                "SELECT media_path, $thumbnail AS media_thumbnail, $type AS message_type
                 FROM `$table` WHERE `$column` = ? AND media_path IS NOT NULL $and"
            );
            $stmt->execute([$id]);
            foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
                foreach (MessageAttachments::entries($row) as $entry) {
                    $paths[$entry['path']] = true;
                }
                $preview = MessageAttachments::storagePath($row['media_thumbnail']);
                if ($preview !== null) {
                    $paths[$preview] = true;
                }
            }
        }
        return array_keys($paths);
    }

    /** Web paths of the photos and recordings on a family's notes. */
    private function noteFiles(int $familyId): array
    {
        if (!$this->has('notes', ['family_id'])) {
            return [];
        }
        $image = $this->has('notes', ['image_path']) ? 'image_path' : 'NULL';
        $audio = $this->has('notes', ['audio_path']) ? 'audio_path' : 'NULL';
        $stmt = $this->db->prepare("SELECT $image AS image_path, $audio AS audio_path FROM notes WHERE family_id = ?");
        $stmt->execute([$familyId]);
        $paths = [];
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $note) {
            foreach ([...notesImagePaths($note['image_path']), $note['audio_path']] as $path) {
                if (is_string($path) && notesIsPrivateMedia($path)) {
                    $paths[$path] = true;
                }
            }
        }
        return array_keys($paths);
    }

    /**
     * The help assistant can keep a log of questions (help/config.php), one JSON line per
     * question with the member's number. The member's lines are taken out.
     */
    private function scrubHelpLog(int $userId): void
    {
        $settings = $this->root . '/help/config.php';
        $config = is_file($settings) ? require $settings : null;
        $log = is_array($config) ? ($config['log_file'] ?? null) : null;
        if (!is_string($log) || !is_file($log) || !($handle = fopen($log, 'r+'))) {
            return;
        }
        try {
            flock($handle, LOCK_EX);
            $kept = fopen('php://temp', 'w+');
            $dropped = 0;
            while (($line = fgets($handle)) !== false) {
                $entry = json_decode($line, true);
                if (is_array($entry) && (int) ($entry['user_id'] ?? 0) === $userId) {
                    $dropped++;
                } else {
                    fwrite($kept, $line);
                }
            }
            if ($dropped) {
                rewind($kept);
                ftruncate($handle, 0);
                rewind($handle);
                stream_copy_to_stream($kept, $handle);
            }
            fclose($kept);
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }

    private function step(string $table, array $columns, string $sql, array $params): void
    {
        if ($this->has($table, $columns)) {
            $this->db->prepare($sql)->execute($params);
        }
    }

    private function has(string $table, array $columns): bool
    {
        $known = $this->schema()[$table] ?? null;
        return $known !== null && !array_diff($columns, array_keys($known));
    }

    private function schema(): array
    {
        if ($this->schema === null) {
            $this->schema = [];
            $rows = $this->db->query(
                "SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c, c.IS_NULLABLE AS n
                 FROM information_schema.COLUMNS c
                 JOIN information_schema.TABLES b ON b.TABLE_SCHEMA = c.TABLE_SCHEMA AND b.TABLE_NAME = c.TABLE_NAME
                 WHERE c.TABLE_SCHEMA = DATABASE() AND b.TABLE_TYPE = 'BASE TABLE'"
            )->fetchAll(PDO::FETCH_ASSOC);
            foreach ($rows as $row) {
                if (preg_match('/^[A-Za-z0-9_]+$/D', $row['t'])) {
                    $this->schema[$row['t']][$row['c']] = $row['n'] === 'YES';
                }
            }
        }
        return $this->schema;
    }

    private function row(string $sql, array $params): ?array
    {
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $stmt->closeCursor();
        return $row ?: null;
    }
}
