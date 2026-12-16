<?php
declare(strict_types=1);

/**
 * Notices a sharing phone that has gone quiet and asks it to start sharing again.
 *
 * Android can stop the tracking service at any time and will not always let the app restart it.
 * A stopped phone uploads nothing, so the family sees an old position and gets no zone alerts
 * until someone opens the app on it. Once a minute (TimedJobs::tick) this finds phones whose
 * member has not been heard from for QUIET_MS and sends one high-priority `tracking_revive`
 * push, which the app (1.9.9 and newer) may use to restart sharing. Attempts back off, and after
 * NOTICE_AFTER unanswered attempts the rest of the family is told once a day.
 *
 * Turn off with TRACKING_WATCHDOG=0. Does nothing until migration 007 is applied.
 */
final class PhoneWatchdog
{
    /**
     * A still phone checks in on its family's idle interval: 5 minutes by default, 10 at most
     * (TrackingPolicy). Fifteen minutes is one missed check-in with slack for Android's Doze
     * alarm delay, so a phone that has really stopped is asked back within a quarter of an hour.
     */
    public const QUIET_MS = 900000;
    /** Wait after the 1st, 2nd and 3rd unanswered attempt; every later one waits LATER_MS. */
    private const BACKOFF_MS = [1 => 1800000, 2 => 7200000, 3 => 21600000];
    private const LATER_MS = 43200000;
    private const NOTICE_AFTER = 3;
    private const NOTICE_GAP_MS = 86400000;
    /** Phones asked in one run; the rest wait a minute. */
    private const BATCH = 20;
    private const PUSH_TTL_SECONDS = 600;

    public static function enabled(PDO $db): bool
    {
        return ($_ENV['TRACKING_WATCHDOG'] ?? '1') !== '0'
            && PhoneHealth::available($db)
            && TrackingPolicy::hasInstallationRegistry($db)
            && TrackingPolicy::hasTable($db, 'tracking_current');
    }

    /** How long to wait after an attempt before the next, given how many went unanswered. */
    public static function backoffMs(int $attempts): int
    {
        return $attempts <= 0 ? 0 : (self::BACKOFF_MS[$attempts] ?? self::LATER_MS);
    }

    /**
     * Android phones that share, are signed in, can act on a revive push, and whose member has
     * been silent for QUIET_MS. `attempts` counts pushes since the phone was last heard from.
     */
    public static function quietPhones(PDO $db, int $now): array
    {
        $heard = TrackingPolicy::hasColumn($db, 'tracking_current', 'seen_ms')
            ? 'GREATEST(COALESCE(c.seen_ms, 0), COALESCE(UNIX_TIMESTAMP(c.updated_at) * 1000, 0))'
            : 'COALESCE(UNIX_TIMESTAMP(c.updated_at) * 1000, 0)';
        $mode = TrackingPolicy::hasTable($db, 'tracking_family_settings')
            ? 'AND NOT EXISTS (SELECT 1 FROM tracking_family_settings t WHERE t.family_id = u.family_id AND t.mode = 0)' : '';
        $stmt = $db->prepare("SELECT f.id AS token_id, f.token, f.installation_id, f.user_id, u.family_id, u.full_name,
                $heard AS heard_ms, h.revive_ms, h.revives, h.notice_ms
            FROM fcm_tokens f
            JOIN users u ON u.id = f.user_id AND u.status = 'active' AND u.location_sharing = 1
            JOIN sessions s ON s.user_id = u.id AND s.session_token = f.wake_session_hash AND s.expires_at > NOW()
            LEFT JOIN tracking_current c ON c.user_id = u.id AND c.family_id = u.family_id
            LEFT JOIN tracking_phone_health h ON h.user_id = f.user_id AND h.device_id = f.installation_id
            WHERE f.device_type = 'android' AND f.installation_id IS NOT NULL AND f.wake_capability = 'silent_ready'
              AND CASE WHEN JSON_VALID(f.device_info) THEN JSON_UNQUOTE(JSON_EXTRACT(f.device_info, '$.revive')) END = 'true'
              $mode
              AND $heard < ?
            ORDER BY h.revive_ms IS NOT NULL, h.revive_ms, f.id
            LIMIT 500");
        $stmt->execute([$now - self::QUIET_MS]);
        $due = [];
        foreach ($stmt->fetchAll() as $phone) {
            $heardMs = (int) $phone['heard_ms'];
            $last = $phone['revive_ms'] === null ? null : (int) $phone['revive_ms'];
            // Heard from since the last attempt: that attempt worked, so the count starts again.
            $attempts = $last === null || $heardMs > $last ? 0 : (int) $phone['revives'];
            if ($attempts > 0 && $now - $last < self::backoffMs($attempts)) {
                continue;
            }
            $due[] = ['attempts' => $attempts, 'heard_ms' => $heardMs] + $phone;
            if (count($due) >= self::BATCH) {
                break;
            }
        }
        return $due;
    }

    /**
     * Send one revive push to each phone. Returns the Firebase state per index of $phones
     * ('accepted', 'invalid_token', 'temporary', ...). Dead tokens are removed.
     */
    public static function push(PDO $db, array $phones, int $budgetMs, int $ttlSeconds = self::PUSH_TTL_SECONDS): array
    {
        if (!$phones || !class_exists('FirebaseMessaging')) {
            return [];
        }
        $now = Time::nowMs();
        $jobs = [];
        foreach ($phones as $index => $phone) {
            $jobs[$index] = [
                'token' => $phone['token'],
                'data' => [
                    'type' => 'tracking_revive',
                    'recipient_user_id' => (string) $phone['user_id'],
                    'installation_id' => $phone['installation_id'],
                    'sent_at_ms' => (string) $now,
                ],
                // High priority reaches a dozing phone and is what lets Android start the service.
                // The phone answers every one with a visible notification (the sharing notice, or a
                // prompt to open Relatives), which is what Firebase expects of high-priority pushes.
                'android' => ['ttl' => $ttlSeconds . 's', 'collapse_key' => 'tracking_revive', 'priority' => 'high'],
            ];
        }
        $states = [];
        foreach ((new FirebaseMessaging())->sendBatch($jobs, $budgetMs) as $index => $result) {
            $states[$index] = $result['state'] ?? 'temporary';
            if ($states[$index] === 'invalid_token') {
                $db->prepare('DELETE FROM fcm_tokens WHERE id = ? AND BINARY token = BINARY ?')
                    ->execute([$phones[$index]['token_id'], $phones[$index]['token']]);
            }
        }
        return $states;
    }

    /**
     * One watchdog pass. Returns counts for the job log. $send replaces the Firebase call in
     * tests: it receives the due phones and returns a state per index, as push() does.
     */
    public static function run(PDO $db, int $budgetMs = 5000, ?callable $send = null): array
    {
        $counts = ['quiet' => 0, 'asked' => 0, 'notices' => 0];
        if (!self::enabled($db)) {
            return $counts;
        }
        $now = Time::nowMs();
        $phones = self::quietPhones($db, $now);
        $counts['quiet'] = count($phones);
        if (!$phones) {
            return $counts;
        }
        $states = $send !== null ? $send($phones) : self::push($db, $phones, $budgetMs);
        $mark = $db->prepare('INSERT INTO tracking_phone_health (user_id, device_id, family_id, revive_ms, revives)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE family_id = VALUES(family_id), revive_ms = VALUES(revive_ms), revives = VALUES(revives)');
        foreach ($phones as $index => $phone) {
            if (($states[$index] ?? 'temporary') !== 'accepted') {
                continue; // Not sent: the next run tries again.
            }
            $attempts = min(250, $phone['attempts'] + 1);
            $mark->execute([$phone['user_id'], strtolower($phone['installation_id']), $phone['family_id'], $now, $attempts]);
            $counts['asked']++;
            $noticed = $phone['notice_ms'] === null ? 0 : (int) $phone['notice_ms'];
            if ($attempts >= self::NOTICE_AFTER && $phone['heard_ms'] > 0 && $now - $noticed >= self::NOTICE_GAP_MS) {
                $counts['notices'] += (int) self::tellFamily($db, $phone, $now);
            }
        }
        TrackingPolicy::metric('watchdog', $counts);
        return $counts;
    }

    /** Tell the rest of the family, once a day, that this member's phone stopped sharing. */
    private static function tellFamily(PDO $db, array $phone, int $now): bool
    {
        if (!class_exists('NotificationManager') || !class_exists('LocationNotice') || !class_exists('AlertsRepo')) {
            return false;
        }
        $family = (int) $phone['family_id'];
        $user = (int) $phone['user_id'];
        // Claim the day's notice first, so two overlapping runs cannot both send it.
        $claim = $db->prepare('UPDATE tracking_phone_health SET notice_ms = ?
            WHERE user_id = ? AND device_id = ? AND (notice_ms IS NULL OR notice_ms <= ?)');
        $claim->execute([$now, $user, strtolower($phone['installation_id']), $now - self::NOTICE_GAP_MS]);
        if ($claim->rowCount() !== 1) {
            return false;
        }
        $rules = (new AlertsRepo($db))->get($family);
        if (!$rules || !$rules['enabled']) {
            return false;
        }
        $zone = $db->prepare('SELECT timezone FROM families WHERE id = ?');
        $zone->execute([$family]);
        $timezone = $zone->fetchColumn() ?: 'Africa/Johannesburg';
        $data = ['event_type' => 'sharing_stopped', 'captured_at_ms' => (int) $phone['heard_ms'], 'tracking_family_id' => $family];
        $content = LocationNotice::content($data, (string) $phone['full_name'], $timezone);
        if ($content === null) {
            return false;
        }
        NotificationManager::getInstance($db)->createForFamily($family, [
            'type' => NotificationManager::TYPE_TRACKING,
            'from_user_id' => $user,
            'title' => $content['title'],
            'message' => $content['body'],
            'action_url' => '/tracking/app/settings.php#phones',
            'data' => $data,
            'send_push' => !self::quiet($rules, $timezone),
            'push_expires_unix' => time() + 3600,
        ], $user);
        return true;
    }

    private static function quiet(array $rules, string $timezone): bool
    {
        $start = $rules['quiet_hours_start'] ?? null;
        $end = $rules['quiet_hours_end'] ?? null;
        if (!$start || !$end || $start === $end) {
            return false;
        }
        try {
            $zone = new DateTimeZone($timezone);
        } catch (Exception) {
            $zone = new DateTimeZone('Africa/Johannesburg');
        }
        $time = (new DateTimeImmutable('now', $zone))->format('H:i:s');
        return $start < $end ? ($start <= $time && $time < $end) : ($start <= $time || $time < $end);
    }
}
