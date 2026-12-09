<?php
declare(strict_types=1);

require_once __DIR__ . '/FirebaseMessaging.php';
require_once __DIR__ . '/WebPushTransport.php';
require_once __DIR__ . '/LocationNotice.php';

final class PushOutbox
{
    private const DEVICE_SESSION = "(
        (d.channel = 'fcm' AND EXISTS (SELECT 1 FROM fcm_tokens t
            WHERE t.id = d.device_id AND t.user_id = d.user_id AND t.wake_session_hash = ?))
        OR (d.channel = 'web' AND EXISTS (SELECT 1 FROM web_push_subscriptions t
            WHERE t.id = d.device_id AND t.user_id = d.user_id AND t.session_hash = ?))
    )";

    /** The scheduled push job's lock: a retry after a response never runs beside it. */
    private const JOB_LOCK = 'relatives:job:push-deliveries';

    private static ?WeakMap $availability = null;
    private static ?WeakMap $settings = null;
    /** Whether this request already sent its own new alerts after the response. */
    private static bool $sentAfterResponse = false;
    private array $immediate = [];

    public function __construct(private PDO $db) {}

    public static function available(PDO $db): bool
    {
        if (($_ENV['PUSH_OUTBOX_ENABLED'] ?? '1') === '0') {
            return false;
        }
        self::$availability ??= new WeakMap();
        return self::$availability[$db] ??= (bool) $db->query(
            "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'push_deliveries'"
        )->fetchColumn();
    }

    /**
     * Alert text for a phone or browser. With previews on (the default) it says what
     * happened: the chat message itself, "Dad added "Milk" to Groceries", "Event
     * Reminder: "Braai" starts in 30 minutes". With previews off it names only the
     * sender and the category; a weather digest and a test the person asked for
     * always show their text.
     */
    public static function alert(string $type, ?string $sender, array $data = [], ?string $title = null,
        ?string $message = null, bool $preview = false): array
    {
        if ($type === 'who_did_that') {
            return ['title' => 'Who Did That?', 'body' => 'A new family round is ready to play.'];
        }
        $name = self::plain($sender, 80);
        if ($type === 'message' && isset($data['reactor_id'])) {
            $emoji = self::plain(is_string($data['emoji'] ?? null) ? $data['emoji'] : '', 16);
            return ['title' => $name ?: 'Relatives',
                'body' => $preview && $emoji !== '' ? "Reacted $emoji to your message" : 'Reacted to your message'];
        }
        $heading = self::plain($title, 80);
        $text = self::plain($message, 240);
        if (($preview || $type === 'weather' || !empty($data['test']) || !empty($data['device_test']))
            && $heading !== '' && $text !== '') {
            // A chat alert is titled by its sender, like a text message.
            return ['title' => $type === 'message' && $name !== '' ? $name : $heading, 'body' => $text];
        }
        $category = match ($type) {
            'message' => 'Family chat', 'shopping' => 'Shopping',
            'calendar' => 'Calendar', 'schedule' => 'Schedule',
            'tracking' => 'Family tracking', 'weather' => 'Weather',
            'note' => 'Notes', default => 'Relatives update',
        };
        return ['title' => $name ?: 'Relatives', 'body' => $type === 'message' ? 'New message' : $category];
    }

    /** Whether a person lets alerts show what happened. Previews are on without a saved choice. */
    public static function showsPreviews(PDO $db, int $user): bool
    {
        if (!self::hasSettings($db)) {
            return true;
        }
        $stmt = $db->prepare('SELECT show_previews FROM notification_settings WHERE user_id = ?');
        $stmt->execute([$user]);
        $value = $stmt->fetchColumn();
        return $value === false || (bool) $value;
    }

    /** Whether the notification_settings table exists (migrations/notification-settings-v1.sql). */
    public static function hasSettings(PDO $db): bool
    {
        self::$settings ??= new WeakMap();
        return self::$settings[$db] ??= (bool) $db->query(
            "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_settings'"
        )->fetchColumn();
    }

    /**
     * Devices that can receive a push: an app installation whose signed-in session is
     * still live (or an older unbound app token), and a browser subscription of a live session.
     */
    private static function deviceQueries(): array
    {
        $channels = ['fcm' => "SELECT t.id FROM fcm_tokens t WHERE t.user_id = ?
            AND (t.installation_id IS NULL OR EXISTS (SELECT 1 FROM sessions s
                WHERE s.user_id = t.user_id AND s.session_token = t.wake_session_hash AND s.expires_at > NOW()))"];
        if (WebPushTransport::publicKey() !== null) {
            $channels['web'] = "SELECT t.id FROM web_push_subscriptions t JOIN sessions s
                ON s.user_id = t.user_id AND s.session_token = t.session_hash AND s.expires_at > NOW()
                WHERE t.user_id = ?";
        }
        return $channels;
    }

    /** Count the devices a new alert for this person would be queued to, by channel. */
    public static function reachableDevices(PDO $db, int $user): array
    {
        $count = ['fcm' => 0, 'web' => 0];
        if (!self::available($db)) {
            return $count;
        }
        foreach (self::deviceQueries() as $channel => $sql) {
            $stmt = $db->prepare($sql);
            $stmt->execute([$user]);
            $count[$channel] = count($stmt->fetchAll(PDO::FETCH_COLUMN));
        }
        return $count;
    }

    /** Queue one delivery per reachable device and return how many were queued. */
    public function enqueue(int $notification, int $user, ?array $target = null, ?int $expiresUnix = null): int
    {
        $insert = $this->db->prepare("INSERT INTO push_deliveries
            (notification_id, user_id, channel, device_id, receipt, expires_at)
            SELECT id, user_id, ?, ?, ?, LEAST(COALESCE(expires_at, NOW() + INTERVAL 1 DAY),
                COALESCE(FROM_UNIXTIME(?), NOW() + INTERVAL 1 DAY), NOW() + INTERVAL 1 DAY)
            FROM notifications WHERE id = ? AND user_id = ?");
        $queued = 0;
        foreach (self::deviceQueries() as $channel => $sql) {
            if ($target !== null && $target['channel'] !== $channel) {
                continue;
            }
            $stmt = $this->db->prepare($sql . ($target !== null ? ' AND t.id = ?' : ''));
            $stmt->execute($target === null ? [$user] : [$user, $target['id']]);
            foreach ($stmt->fetchAll(PDO::FETCH_COLUMN) as $id) {
                $insert->execute([$channel, $id, bin2hex(random_bytes(16)), $expiresUnix, $notification, $user]);
                $queued += $insert->rowCount();
            }
        }
        return $queued;
    }

    public function sendAfterResponse(int $notification): void
    {
        if (!$this->immediate) {
            register_shutdown_function(function (): void {
                if ($this->db->inTransaction()) {
                    return;
                }
                // Take this round's ids: a notification created later in the same process (a minute
                // job after the response) then registers its own send instead of waiting for none.
                $ids = array_keys($this->immediate);
                $this->immediate = [];
                try {
                    // A scheduled job has no visitor waiting, so it can wait for Firebase sign-in.
                    $budget = PHP_SAPI === 'cli' ? 15000 : 2000;
                    if (PHP_SAPI !== 'cli' && function_exists('fastcgi_finish_request')) {
                        fastcgi_finish_request();
                        $budget = 5000;
                    } elseif (PHP_SAPI !== 'cli' && function_exists('litespeed_finish_request')) {
                        litespeed_finish_request();
                        $budget = 5000;
                    }
                    ignore_user_abort(true);
                    self::$sentAfterResponse = true;
                    $this->dispatch($budget, $ids);
                } catch (Throwable) {
                    error_log('Push delivery could not run after the response');
                }
            });
        }
        $this->immediate[$notification] = true;
    }

    /**
     * Retry due deliveries once this request has answered.
     *
     * A push gets one send right after the request that created it. Every later try was left to
     * the scheduled push job, so on a host that runs cron every two hours at most, a push whose
     * first send failed stayed unsent until it had expired. A busy endpoint calls this, and the
     * retry then waits for the next request, not for cron. A request that has just sent its own
     * alerts leaves the retries to a later one.
     *
     * Only where PHP can send the reply first (PHP-FPM, LiteSpeed; also the built-in test server):
     * elsewhere the phone would wait for the retry, so the minute jobs (cron/tick.php) send it.
     * PUSH_RETRY_AFTER_UPLOAD=0 turns this off alone.
     */
    public static function drainAfterResponse(PDO $db): void
    {
        if (PHP_SAPI === 'cli' || ($_ENV['PUSH_OUTBOX_ENABLED'] ?? '1') === '0'
            || ($_ENV['PUSH_RETRY_AFTER_UPLOAD'] ?? '1') === '0'
            || (PHP_SAPI !== 'cli-server' && !function_exists('fastcgi_finish_request')
                && !function_exists('litespeed_finish_request'))) {
            return;
        }
        register_shutdown_function(static function () use ($db): void {
            if (self::$sentAfterResponse || $db->inTransaction()) {
                return;
            }
            try {
                $budget = 2000;
                if (function_exists('fastcgi_finish_request')) {
                    fastcgi_finish_request();
                    $budget = 5000;
                } elseif (function_exists('litespeed_finish_request')) {
                    litespeed_finish_request();
                    $budget = 5000;
                }
                ignore_user_abort(true);
                self::drainDue($db, $budget);
            } catch (Throwable) {
                error_log('Push retry could not run after the response');
            }
        });
    }

    /**
     * Send what is due now: one worker at a time, and never beside the scheduled push job.
     * Returns how many pushes the provider accepted, or null when nothing was due or another
     * worker holds the job.
     */
    public static function drainDue(PDO $db, int $timeoutMs): ?int
    {
        if (!self::available($db) || !$db->query("SELECT 1 FROM push_deliveries WHERE state = 'pending' AND next_at <= NOW()
                AND (lease_until IS NULL OR lease_until <= NOW()) LIMIT 1")->fetchColumn()) {
            return null;
        }
        $lock = $db->prepare('SELECT GET_LOCK(?, 0)');
        $lock->execute([self::JOB_LOCK]);
        if ((int) $lock->fetchColumn() !== 1) {
            return null;
        }
        try {
            // As in the scheduled job: a push past its lifetime is closed, not sent.
            $db->exec("UPDATE push_deliveries SET state = 'skipped', reason = 'expired', lease_id = NULL, lease_until = NULL
                WHERE state = 'pending' AND expires_at <= NOW() AND (lease_until IS NULL OR lease_until <= NOW()) LIMIT 2000");
            return (new self($db))->dispatch($timeoutMs);
        } finally {
            $db->prepare('SELECT RELEASE_LOCK(?)')->execute([self::JOB_LOCK]);
        }
    }

    public function dispatch(int $timeoutMs, array $only = []): int
    {
        $deadline = microtime(true) + $timeoutMs / 1000;
        $lease = bin2hex(random_bytes(16));
        $scope = $only ? ' AND d.notification_id IN (' . implode(',', array_fill(0, count($only), '?')) . ')' : '';
        $locationVisible = LocationNotice::visible($this->db);
        $settings = self::hasSettings($this->db);
        $previews = $settings ? 'COALESCE(ns.show_previews, 1)' : '1';
        $settingsJoin = $settings ? 'LEFT JOIN notification_settings ns ON ns.user_id = u.id' : '';
        $select = $this->db->prepare("SELECT d.*, n.type, n.category, n.action_url, n.priority, n.data_json, n.is_read,
                n.title AS notice_title, n.message AS notice_message,
                UNIX_TIMESTAMP(d.expires_at) AS expires_unix, $locationVisible AS location_visible,
                sender.full_name AS sender_name, u.status AS user_status, f.timezone,
                p.enabled, p.push_enabled, p.sound_enabled, p.vibrate_enabled,
                p.quiet_hours_enabled, p.quiet_hours_start, p.quiet_hours_end, privacy.allow_messages,
                $previews AS show_previews
            FROM push_deliveries d LEFT JOIN notifications n ON n.id = d.notification_id AND n.user_id = d.user_id
            LEFT JOIN users u ON u.id = d.user_id LEFT JOIN families f ON f.id = u.family_id
            LEFT JOIN users sender ON sender.id = n.from_user_id AND sender.family_id = u.family_id
            LEFT JOIN notification_preferences p ON p.user_id = u.id AND p.category = n.category
            LEFT JOIN user_privacy_settings privacy ON privacy.user_id = u.id $settingsJoin
            WHERE d.state = 'pending' AND d.next_at <= NOW() AND (d.lease_until IS NULL OR d.lease_until <= NOW())
            $scope ORDER BY d.next_at, d.id LIMIT 30");
        $select->execute($only);
        $claim = $this->db->prepare("UPDATE push_deliveries SET lease_id = ?, lease_until = NOW() + INTERVAL 45 SECOND
            WHERE id = ? AND state = 'pending' AND next_at <= NOW() AND (lease_until IS NULL OR lease_until <= NOW())");

        $fcm = [];
        $web = [];
        foreach ($select->fetchAll(PDO::FETCH_ASSOC) as $job) {
            $claim->execute([$lease, $job['id']]);
            if ($claim->rowCount() !== 1) {
                continue;
            }
            $job['lease_id'] = $lease;
            $data = json_decode($job['data_json'] ?? '', true) ?: [];
            $ttl = (int) $job['expires_unix'] - time();
            if (in_array($job['type'], ['message', 'who_did_that'], true) && (bool) $job['is_read']) {
                $this->finish($job, 'skipped', 'already_read');
                continue;
            }
            if ($ttl <= 0 || $job['type'] === null || $job['user_status'] !== 'active'
                || (empty($data['device_test']) && !self::allowed($job))) {
                $this->finish($job, 'skipped', $ttl <= 0 ? 'expired' : 'disabled');
                continue;
            }
            $device = $this->device($job);
            if (!$device) {
                $this->finish($job, 'skipped', 'device_removed');
                continue;
            }

            $location = $job['type'] === 'tracking';
            $content = $location
                ? LocationNotice::content($data, $job['sender_name'], $job['timezone'])
                : self::alert($job['type'], $job['sender_name'], $data, $job['notice_title'], $job['notice_message'],
                    (bool) $job['show_previews']);
            if ($content === null || ($location && !(bool) $job['location_visible'])) {
                $this->finish($job, 'skipped', 'location_unavailable');
                continue;
            }
            // Quiet hours lower the alert instead of dropping it: it arrives without sound
            // or vibration and is waiting on the phone when the quiet period ends.
            // A test the person just asked for keeps its sound.
            $quiet = empty($data['device_test']) && empty($data['test']) && self::inQuietHours($job);
            $payload = $content + [
                'type' => $job['type'],
                'notification_id' => (string) $job['notification_id'],
                'recipient_user_id' => (string) $job['user_id'],
                'receipt' => $job['receipt'],
                'action_url' => self::safePath($job['action_url']),
                'silent' => $quiet || $job['sound_enabled'] === '0' || $job['sound_enabled'] === 0 ? '1' : '0',
                'vibrate' => $quiet || $job['vibrate_enabled'] === '0' || $job['vibrate_enabled'] === 0 ? '0' : '1',
            ];
            if ($location) {
                $payload['location_alert'] = '1';
            }
            if ($job['type'] === 'message' && (int) ($data['message_id'] ?? 0) > 0) {
                $payload['message_id'] = (string) $data['message_id'];
                if (isset($data['sender_id'])) {
                    $payload['new_message'] = '1';
                }
            }
            if ($job['channel'] === 'fcm') {
                $fcm[$job['id']] = ['job' => $job, 'device' => $device, 'payload' => $payload, 'ttl' => $ttl];
            } else {
                $web[] = ['job' => $job, 'device' => $device, 'payload' => $payload, 'ttl' => $ttl];
            }
        }

        $sent = 0;
        $jobs = [];
        foreach ($fcm as $id => $item) {
            $payload = $item['payload'];
            $sound = $payload['silent'] === '1' ? '' : 'default';
            $jobs[$id] = [
                'token' => $item['device']['token'], 'data' => $payload,
                'notification' => ['title' => $payload['title'], 'body' => $payload['body'], 'sound' => $sound],
                'android' => ['ttl' => $item['ttl'] . 's'],
                // iPhone: the same alert replaces itself, groups by type, and offers
                // "Mark as read" on chat messages.
                'apns' => FirebaseMessaging::apnsAlert(
                    ['title' => $payload['title'], 'body' => $payload['body'], 'sound' => $sound],
                    [
                        'apns-expiration' => (string) $item['job']['expires_unix'],
                        'apns-collapse-id' => 'relatives-' . $payload['notification_id'],
                        'thread-id' => $payload['type'],
                        'category' => isset($payload['message_id']) ? 'CHAT_MESSAGE' : '',
                    ]
                ),
            ];
        }
        $remaining = (int) (($deadline - microtime(true)) * 1000);
        $fcmBudget = $web ? intdiv($remaining, 2) : $remaining;
        $results = $fcmBudget > 0 ? (new FirebaseMessaging())->sendBatch($jobs, $fcmBudget) : [];
        foreach ($fcm as $id => $item) {
            $sent += $this->handle($item, $results[$id] ?? null);
        }
        $transport = new WebPushTransport();
        foreach ($web as $item) {
            $remaining = (int) (($deadline - microtime(true)) * 1000);
            $result = $remaining > 100
                ? $transport->send($item['device'], $item['payload'], min(2000, $remaining), $item['ttl']) : null;
            $sent += $this->handle($item, $result);
        }
        return $sent;
    }

    public static function safePath(?string $path): string
    {
        if (!$path || !preg_match('~^/(?![/\\\\])[^\p{C}\\\\]*$~uD', $path)) {
            return '/notifications/';
        }
        return $path;
    }

    private static function plain(?string $text, int $limit): string
    {
        $text = trim(preg_replace('/[\p{C}\s]+/u', ' ', (string) $text) ?? '');
        return mb_strlen($text) > $limit ? rtrim(mb_substr($text, 0, $limit - 1)) . '…' : $text;
    }

    private static function allowed(array $row): bool
    {
        return !(($row['type'] === 'message' && $row['allow_messages'] !== null && !(bool) $row['allow_messages'])
            || ($row['enabled'] !== null && !(bool) $row['enabled'])
            || ($row['push_enabled'] !== null && !(bool) $row['push_enabled']));
    }

    /** Whether the category's quiet hours cover the present time in the family's time zone. */
    public static function inQuietHours(array $row): bool
    {
        $start = (string) ($row['quiet_hours_start'] ?? '');
        $end = (string) ($row['quiet_hours_end'] ?? '');
        if (!(bool) ($row['quiet_hours_enabled'] ?? false) || $start === '' || $end === '' || $start === $end
            || in_array($row['priority'] ?? null, ['urgent', 'high'], true)) {
            return false;
        }
        try {
            $zone = new DateTimeZone($row['timezone'] ?: 'Africa/Johannesburg');
        } catch (Exception) {
            $zone = new DateTimeZone('Africa/Johannesburg');
        }
        $time = (new DateTimeImmutable('now', $zone))->format('H:i:s');
        // The end time is exclusive: quiet hours ending at 07:00 are over at 07:00.
        return $start > $end ? ($time >= $start || $time < $end) : ($time >= $start && $time < $end);
    }

    private function device(array $job): ?array
    {
        $sql = $job['channel'] === 'fcm'
            ? "SELECT t.token FROM fcm_tokens t WHERE t.id = ? AND t.user_id = ?
                AND (t.installation_id IS NULL OR EXISTS (SELECT 1 FROM sessions s
                    WHERE s.user_id = t.user_id AND s.session_token = t.wake_session_hash AND s.expires_at > NOW()))"
            : "SELECT t.* FROM web_push_subscriptions t JOIN sessions s
                ON s.user_id = t.user_id AND s.session_token = t.session_hash AND s.expires_at > NOW()
                WHERE t.id = ? AND t.user_id = ?";
        $stmt = $this->db->prepare($sql);
        $stmt->execute([$job['device_id'], $job['user_id']]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    private function handle(array $item, ?array $result): int
    {
        $job = $item['job'];
        $state = $result['state'] ?? 'budget';
        if ($state === 'accepted') {
            $this->finish($job, 'accepted');
            return 1;
        }
        if ($state === 'invalid_token') {
            $device = $item['device'];
            $sql = $job['channel'] === 'fcm'
                ? 'DELETE FROM fcm_tokens WHERE id = ? AND user_id = ? AND BINARY token = BINARY ?'
                : 'DELETE FROM web_push_subscriptions WHERE id = ? AND user_id = ? AND session_hash = ?';
            $this->db->prepare($sql)->execute([$job['device_id'], $job['user_id'], $device['token'] ?? $device['session_hash']]);
        }
        if (in_array($state, ['temporary', 'configuration', 'budget'], true) && (int) $job['attempts'] < 8) {
            $delay = $state === 'budget' ? 0 : max((int) $result['retry_after'], min(3600, 30 * (2 ** (int) $job['attempts'])));
            if (time() + $delay < (int) $job['expires_unix']) {
                $stmt = $this->db->prepare("UPDATE push_deliveries SET next_at = NOW() + INTERVAL ? SECOND,
                    attempts = attempts + ?, reason = ?, lease_id = NULL, lease_until = NULL WHERE id = ? AND lease_id = ?");
                $stmt->execute([$delay, $state === 'budget' ? 0 : 1, $state, $job['id'], $job['lease_id']]);
                return 0;
            }
        }
        $this->finish($job, 'failed', $state);
        return 0;
    }

    private function finish(array $job, string $state, ?string $reason = null): void
    {
        $stmt = $this->db->prepare("UPDATE push_deliveries SET state = ?, reason = ?, lease_id = NULL, lease_until = NULL,
            attempts = attempts + 1, accepted_at = IF(? = 'accepted', NOW(), accepted_at)
            WHERE id = ? AND lease_id = ? AND state = 'pending'");
        $stmt->execute([$state, $reason, $state, $job['id'], $job['lease_id']]);
    }

    public function receipt(string $receipt, int $user, string $session): bool
    {
        $locationVisible = LocationNotice::visible($this->db);
        $deviceMatches = self::DEVICE_SESSION;
        $stmt = $this->db->prepare("UPDATE push_deliveries d SET state = 'delivered', delivered_at = COALESCE(delivered_at, NOW()),
                accepted_at = COALESCE(accepted_at, NOW()), lease_id = NULL, lease_until = NULL
            WHERE d.receipt = ? AND d.user_id = ? AND d.expires_at > NOW()
            AND EXISTS (SELECT 1 FROM notifications n
                WHERE n.id = d.notification_id AND n.user_id = d.user_id AND $locationVisible
                AND (n.type NOT IN ('message', 'who_did_that') OR n.is_read = 0))
            AND d.state IN ('pending', 'accepted', 'delivered') AND $deviceMatches");
        $stmt->execute([$receipt, $user, $session, $session]);
        return $stmt->rowCount() > 0;
    }

    public function chatMessageForReceipt(string $receipt, int $user, string $session): ?int
    {
        $deviceMatches = self::DEVICE_SESSION;
        $stmt = $this->db->prepare("SELECT n.action_url FROM push_deliveries d
            JOIN notifications n ON n.id = d.notification_id AND n.user_id = d.user_id AND n.type = 'message'
            WHERE d.receipt = ? AND d.user_id = ? AND d.expires_at > NOW()
                AND d.state IN ('pending', 'accepted', 'delivered') AND $deviceMatches");
        $stmt->execute([$receipt, $user, $session, $session]);
        $url = $stmt->fetchColumn();
        return is_string($url) && preg_match('~^/messages/\?message=([1-9][0-9]*)$~D', $url, $match)
            ? (int) $match[1] : null;
    }
}
