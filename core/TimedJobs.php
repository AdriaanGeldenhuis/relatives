<?php
declare(strict_types=1);

require_once __DIR__ . '/ScheduledJobs.php';

/**
 * The jobs that must run within a minute of their time: push retries, calendar reminders, the
 * daily weather update and the tracking watchdog. tick() runs them all at most once
 * a minute so that a web request can drive them where the host's cron cannot run every minute
 * (xneelo's Cronjob Manager allows one run every two hours). See cron/SETUP.md.
 */
final class TimedJobs
{
    /** A digest that could not go out at its time is still sent for this long afterwards
     * (a late run or a provider outage), but not in the afternoon for a morning slot. */
    public const WEATHER_CATCH_UP_SECONDS = 4 * 3600;
    /** After a failure (weather provider down, database error) wait before trying that person again. */
    public const WEATHER_RETRY_SECONDS = 300;
    /** Ticks closer together than this do nothing, whoever calls them. */
    private const TICK_SECONDS = 55;
    private const TICK_JOB = 'minute-tick';

    public static function pushDeliveries(PDO $db, int $seconds = 40): void
    {
        require_once __DIR__ . '/PushOutbox.php';
        if (!PushOutbox::available($db)) {
            return;
        }
        $db->exec("UPDATE push_deliveries SET state = 'skipped', reason = 'expired', lease_id = NULL, lease_until = NULL
            WHERE state = 'pending' AND expires_at <= NOW() AND (lease_until IS NULL OR lease_until <= NOW()) LIMIT 2000");
        $queue = new PushOutbox($db);
        $deadline = microtime(true) + $seconds;
        $accepted = 0;
        do {
            $last = $queue->dispatch(min(4500, max(1, (int) (($deadline - microtime(true)) * 1000))));
            $accepted += $last;
        } while ($last > 0 && microtime(true) < $deadline);
        $age = (int) $db->query("SELECT COALESCE(TIMESTAMPDIFF(SECOND, MIN(next_at), NOW()), 0)
            FROM push_deliveries WHERE state = 'pending' AND next_at < NOW()")->fetchColumn();
        printf("Push accepted %d. Oldest due delivery %ds.\n", $accepted, $age);
    }

    /**
     * Once an hour, keeps every family's repeating events created ahead (schedule/series.php),
     * so their reminders keep coming even while nobody opens Schedule or Calendar.
     */
    private static function repeatingEvents(PDO $db): void
    {
        $key = 'schedule-series|' . date('Y-m-d H');
        if (ScheduledJobs::done($db, $key)) {
            return;
        }
        try {
            require_once __DIR__ . '/../schedule/series.php';
            $created = scheduleExtendSeries($db);
            ScheduledJobs::once($db, $key, static fn (): bool => true);
            if ($created) {
                printf("Repeating events created %d.\n", $created);
            }
        } catch (Throwable $error) {
            // Reminders for what is already scheduled still go out.
            error_log('Repeating events could not be extended: ' . $error->getMessage());
        }
    }

    public static function calendarReminders(PDO $db): void
    {
        require_once __DIR__ . '/NotificationTriggers.php';
        require_once __DIR__ . '/Events/SyncEngine.php';
        $triggers = new NotificationTriggers($db);
        self::repeatingEvents($db);
        $due = $db->query("SELECT e.id, e.user_id, e.family_id, e.title, e.starts_at, e.kind,
                e.reminder_minutes, e.reminder_sent_at, f.timezone
            FROM events e JOIN families f ON f.id = e.family_id
            JOIN users u ON u.id = e.user_id AND u.family_id = e.family_id AND u.status = 'active'
            WHERE e.status = 'pending' AND e.starts_at BETWEEN NOW() - INTERVAL 2 DAY AND NOW() + INTERVAL 3 DAY
                AND (e.reminder_minutes IS NOT NULL OR e.kind IN ('study', 'work', 'todo'))");
        $fresh = $db->prepare("SELECT starts_at, status, reminder_minutes, reminder_sent_at, user_id
            FROM events WHERE id = ? AND family_id = ? FOR UPDATE");
        $sent = $db->prepare('UPDATE events SET reminder_sent_at = NOW() WHERE id = ?');
        $count = 0;
        foreach ($due->fetchAll() as $event) {
            $zone = ScheduledJobs::zone($event['timezone']);
            $now = new DateTimeImmutable('now', $zone);
            $starts = new DateTimeImmutable($event['starts_at'], $zone);
            $remaining = $starts->getTimestamp() - $now->getTimestamp();
            $minutes = $event['reminder_minutes'];
            $lead = $minutes !== null && $event['reminder_sent_at'] === null && $remaining > 0 && $remaining <= 60 * (int) $minutes;
            $task = in_array($event['kind'], ['study', 'work', 'todo'], true) && $remaining <= 0
                && $starts->format('Y-m-d') === $now->format('Y-m-d');
            if (!$lead && !$task) {
                continue;
            }
            $type = $lead ? 'event' : 'task';
            $key = implode('|', [$type, $event['id'], $event['user_id'], $event['starts_at'], $lead ? $minutes : 'due']);
            $count += (int) ScheduledJobs::once($db, $key, static function () use ($event, $fresh, $sent, $db, $triggers, $lead, $remaining, $starts, $now): bool {
                $fresh->execute([$event['id'], $event['family_id']]);
                $state = $fresh->fetch();
                if (!$state || $state['status'] !== 'pending' || $state['starts_at'] !== $event['starts_at']
                    || $state['reminder_minutes'] !== $event['reminder_minutes'] || $state['user_id'] !== $event['user_id']) {
                    return false;
                }
                if ($lead) {
                    if ($state['reminder_sent_at'] !== null) {
                        return false;
                    }
                    $legacy = $db->prepare("SELECT is_sent, snooze_until FROM event_reminders
                        WHERE event_id = ? AND trigger_offset = ? AND trigger_type IN ('push', 'sound')");
                    $legacy->execute([$event['id'], $event['reminder_minutes']]);
                    foreach ($legacy->fetchAll() as $old) {
                        if ($old['snooze_until'] !== null) {
                            // The legacy row owns a manually snoozed reminder.
                            return false;
                        }
                        if ($old['is_sent']) {
                            $sent->execute([$event['id']]);
                            return true;
                        }
                    }
                    $expires = $starts->setTimezone(new DateTimeZone('Africa/Johannesburg'))->format('Y-m-d H:i:s');
                    $triggers->onEventReminder((int) $event['id'], (int) $event['user_id'], $event['title'],
                        (int) ceil($remaining / 60), $expires);
                    $sent->execute([$event['id']]);
                    $db->prepare("UPDATE event_reminders SET is_sent = 1, sent_at = NOW()
                        WHERE event_id = ? AND trigger_offset = ? AND trigger_type IN ('push', 'sound')
                        AND is_sent = 0 AND snooze_until IS NULL")->execute([$event['id'], $event['reminder_minutes']]);
                } else {
                    $expires = $now->modify('tomorrow')->setTimezone(new DateTimeZone('Africa/Johannesburg'))->format('Y-m-d H:i:s');
                    $triggers->onScheduleTaskDue((int) $event['id'], (int) $event['user_id'], $event['title'], $expires);
                }
                return true;
            });
        }

        $legacy = $db->query("SELECT r.id, r.next_trigger_at, r.trigger_type, r.trigger_offset, r.snooze_until,
                e.id AS event_id, e.user_id, e.title, e.starts_at, e.reminder_minutes, f.timezone
            FROM event_reminders r JOIN events e ON e.id = r.event_id
            JOIN users u ON u.id = e.user_id AND u.family_id = e.family_id AND u.status = 'active'
            JOIN families f ON f.id = e.family_id
            WHERE r.is_sent = 0 AND e.status = 'pending' AND r.trigger_type IN ('push','sound')
                AND (e.reminder_minutes IS NULL OR e.reminder_minutes <> r.trigger_offset OR r.snooze_until IS NOT NULL)
                AND r.next_trigger_at <= NOW() + INTERVAL 1 DAY ORDER BY r.next_trigger_at, r.id");
        foreach ($legacy->fetchAll() as $row) {
            $zone = ScheduledJobs::zone($row['timezone']);
            $now = new DateTimeImmutable('now', $zone);
            $starts = new DateTimeImmutable($row['starts_at'], $zone);
            $remaining = $starts->getTimestamp() - $now->getTimestamp();
            if ($remaining <= 0 || new DateTimeImmutable($row['next_trigger_at'], $zone) > $now) {
                continue;
            }
            $count += (int) ScheduledJobs::once($db, implode('|', ['legacy', $row['id'], $row['user_id'], $row['next_trigger_at']]),
                static function () use ($db, $row, $triggers, $remaining, $starts): bool {
                    $locked = $db->prepare("UPDATE event_reminders r JOIN events e ON e.id = r.event_id
                        SET r.is_sent = 1, r.sent_at = NOW()
                        WHERE r.id = ? AND r.is_sent = 0 AND r.next_trigger_at = ? AND e.status = 'pending'
                        AND e.starts_at = ? AND e.user_id = ?");
                    $locked->execute([$row['id'], $row['next_trigger_at'], $row['starts_at'], $row['user_id']]);
                    if ($locked->rowCount() !== 1) {
                        return false;
                    }
                    $triggers->onEventReminder((int) $row['event_id'], (int) $row['user_id'], $row['title'],
                        (int) ceil($remaining / 60), $starts->setTimezone(new DateTimeZone('Africa/Johannesburg'))->format('Y-m-d H:i:s'));
                    return true;
                });
        }

        $occasions = $db->query("SELECT e.id, COALESCE(e.recurrence_parent_id, e.id) AS series_id,
                e.title, e.kind, e.starts_at, e.family_id, f.timezone
            FROM events e JOIN families f ON f.id = e.family_id
            WHERE e.kind IN ('birthday', 'anniversary') AND e.status <> 'cancelled' ORDER BY e.id");
        $members = $db->prepare("SELECT id FROM users WHERE family_id = ? AND status = 'active'");
        $seen = [];
        foreach ($occasions->fetchAll() as $row) {
            $today = new DateTimeImmutable('now', ScheduledJobs::zone($row['timezone']));
            if ((int) $today->format('G') < 6) {
                continue;
            }
            foreach ([0, 1, 7] as $days) {
                $occurrence = $today->modify("+$days days");
                if ($occurrence->format('m-d') !== substr($row['starts_at'], 5, 5)) {
                    continue;
                }
                $key = implode('|', [$row['family_id'], $row['series_id'], $occurrence->format('Y-m-d'), $days]);
                if (isset($seen[$key])) {
                    continue;
                }
                $seen[$key] = true;
                $members->execute([$row['family_id']]);
                foreach ($members->fetchAll(PDO::FETCH_COLUMN) as $member) {
                    $count += (int) ScheduledJobs::once($db, "$key|$member", static function () use ($triggers, $row, $member, $days): void {
                        if ($row['kind'] === 'birthday') {
                            $name = trim(preg_replace("/'s Birthday$/i", '', $row['title']));
                            $triggers->onBirthdayReminder((int) $row['id'], (int) $member, $name, $days);
                        } else {
                            $triggers->onAnniversaryReminder((int) $row['id'], (int) $member, $row['title'], $days);
                        }
                    });
                }
            }
        }

        $sync = SyncEngine::getInstance($db)->processSyncQueue();
        printf("Calendar reminders queued %d. Sync succeeded %d, failed %d.\n", $count, $sync['synced'], $sync['failed']);
        if ($sync['failed'] > 0) {
            throw new RuntimeException('Calendar sync has pending failures');
        }
    }

    /** @param Cache|object $cache the bootstrap cache (get/set) */
    public static function weather(PDO $db, object $cache, int $seconds = 45): void
    {
        require_once __DIR__ . '/../weather/digest.php';
        $rows = $db->query("SELECT w.user_id, w.notification_time, w.include_forecast, w.last_sent, u.family_id, f.timezone
            FROM weather_notification_schedule w JOIN users u ON u.id = w.user_id AND u.status = 'active'
            JOIN families f ON f.id = u.family_id WHERE w.enabled = 1 AND w.notification_time IS NOT NULL
            ORDER BY w.last_sent IS NOT NULL, w.last_sent, w.user_id")->fetchAll();
        $manager = NotificationManager::getInstance($db);
        $clock = new DateTimeZone('Africa/Johannesburg');
        $sent = $off = $missed = $waiting = $failed = 0;
        $deadline = microtime(true) + $seconds;
        foreach ($rows as $row) {
            $zone = ScheduledJobs::zone($row['timezone']);
            $now = new DateTimeImmutable('now', $zone);
            $today = $now->format('Y-m-d');
            $last = $row['last_sent'] ? (new DateTimeImmutable($row['last_sent'], $clock))->setTimezone($zone) : null;
            if ($last?->format('Y-m-d') === $today || $now->format('H:i:s') < $row['notification_time']) {
                continue;
            }
            $key = 'weather|' . $row['user_id'] . '|' . $today;
            $due = new DateTimeImmutable($today . ' ' . $row['notification_time'], $zone);
            if (ScheduledJobs::done($db, $key)) {
                continue; // Already handled today, before a time change.
            }
            if ($now->getTimestamp() - $due->getTimestamp() > self::WEATHER_CATCH_UP_SECONDS) {
                $missed++;
                continue;
            }
            $retryKey = 'weather-digest-retry:' . $key;
            if ($cache->get($retryKey)) {
                $waiting++;
                continue;
            }
            if (microtime(true) >= $deadline) {
                break;
            }
            try {
                $expires = $now->modify('tomorrow')->setTimezone($clock)->format('Y-m-d H:i:s');
                $data = weatherDigest($db, $row, (bool) $row['include_forecast'], $expires);
                $created = false;
                $done = ScheduledJobs::once($db, $key,
                    static function () use ($db, $row, $data, $manager, &$created): bool {
                        $check = $db->prepare('SELECT enabled, notification_time FROM weather_notification_schedule
                            WHERE user_id = ? FOR UPDATE');
                        $check->execute([$row['user_id']]);
                        $latest = $check->fetch();
                        if (!$latest || !$latest['enabled'] || $latest['notification_time'] !== $row['notification_time']) {
                            return false;
                        }
                        // False when the person turned Weather off; today still counts as handled.
                        $created = $manager->create($data) !== false;
                        $db->prepare('UPDATE weather_notification_schedule SET last_sent = NOW() WHERE user_id = ?')
                            ->execute([$row['user_id']]);
                        return true;
                    });
                if ($done) {
                    $created ? $sent++ : $off++;
                }
            } catch (Throwable $error) {
                $failed++;
                $cache->set($retryKey, 1, self::WEATHER_RETRY_SECONDS);
                error_log(sprintf('Weather digest for user %d failed: %s', $row['user_id'], $error->getMessage()));
            }
        }
        printf("Weather digests sent %d, turned off %d, missed %d, waiting to retry %d, errors %d.\n",
            $sent, $off, $missed, $waiting, $failed);
        if ($failed > 0) {
            throw new RuntimeException("$failed weather digest(s) failed and will be retried");
        }
    }

    /**
     * Ask sharing phones that have gone quiet to start again (tracking/core/services/PhoneWatchdog.php),
     * so a phone whose tracking was stopped by Android comes back without anyone opening the app.
     */
    public static function trackingWatchdog(PDO $db, int $budgetMs = 5000): void
    {
        $tracking = __DIR__ . '/../tracking/core/';
        foreach (['Time.php', 'services/TrackingPolicy.php', 'services/TrackingCache.php', 'repos/AlertsRepo.php',
            'services/PhoneHealth.php', 'services/PhoneWatchdog.php'] as $file) {
            require_once $tracking . $file;
        }
        require_once __DIR__ . '/NotificationManager.php';
        require_once __DIR__ . '/LocationNotice.php';
        $result = PhoneWatchdog::run($db, $budgetMs);
        printf("Tracking watchdog: quiet %d, asked %d, family notices %d.\n", $result['quiet'], $result['asked'], $result['notices']);
    }

    /**
     * Run the jobs unless a tick started less than 55 seconds ago. $source names the caller
     * ('url' or 'traffic') in scheduled_job_status, so the notification doctor can tell what drives
     * them. Output is discarded: this runs inside a web request. Returns whether the jobs ran.
     */
    public static function tick(PDO $db, object $cache, string $source): bool
    {
        if (!self::claim($db)) {
            return false;
        }
        if (function_exists('set_time_limit')) { // Some hosts disable it.
            @set_time_limit(120);
        }
        ob_start();
        try {
            // Push last, so it also sends what the reminder and weather jobs have just queued.
            ScheduledJobs::run($db, 'calendar-reminders', static fn () => self::calendarReminders($db));
            ScheduledJobs::run($db, 'weather-notifications', static fn () => self::weather($db, $cache, 30));
            ScheduledJobs::run($db, 'tracking-watchdog', static fn () => self::trackingWatchdog($db));
            ScheduledJobs::run($db, 'push-deliveries', static fn () => self::pushDeliveries($db, 15));
            ScheduledJobs::mark($db, 'minute-tick-' . $source);
        } finally {
            ob_end_clean();
        }
        return true;
    }

    /**
     * Let ordinary traffic keep the minute jobs going: once this request's response has been sent,
     * run a tick if one is due. Only where PHP can finish the response first (PHP-FPM or LiteSpeed),
     * so no visitor or phone ever waits for it. Turn off with CRON_TICK_TRAFFIC=0.
     */
    public static function afterResponse(PDO $db, object $cache): void
    {
        if (PHP_SAPI === 'cli' || ($_ENV['CRON_TICK_TRAFFIC'] ?? '1') === '0'
            || (!function_exists('fastcgi_finish_request') && !function_exists('litespeed_finish_request'))) {
            return;
        }
        // Registered from a shutdown function so it runs after every other one, such as the
        // immediate push of a chat message, which must not wait for these jobs.
        register_shutdown_function(static function () use ($db, $cache): void {
            register_shutdown_function(static function () use ($db, $cache): void {
                try {
                    if ($db->inTransaction() || !self::due($db)) {
                        return;
                    }
                    if (session_status() === PHP_SESSION_ACTIVE) {
                        session_write_close(); // The visitor's next request must not wait on this one.
                    }
                    function_exists('fastcgi_finish_request') ? fastcgi_finish_request() : litespeed_finish_request();
                    ignore_user_abort(true);
                    self::tick($db, $cache, 'traffic');
                } catch (Throwable $error) {
                    error_log('Minute jobs could not run after the response: ' . $error->getMessage());
                }
            });
        });
    }

    /** A cheap read so most requests skip the claim write. */
    private static function due(PDO $db): bool
    {
        $stmt = $db->prepare('SELECT 1 FROM scheduled_job_status WHERE job_name = ?
            AND last_started_at > NOW() - INTERVAL ' . self::TICK_SECONDS . ' SECOND');
        $stmt->execute([self::TICK_JOB]);
        return !$stmt->fetchColumn();
    }

    /** Atomically take this minute's tick: true for exactly one caller per 55 seconds. */
    private static function claim(PDO $db): bool
    {
        $db->prepare('INSERT IGNORE INTO scheduled_job_status (job_name) VALUES (?)')->execute([self::TICK_JOB]);
        $claim = $db->prepare('UPDATE scheduled_job_status SET last_started_at = NOW() WHERE job_name = ?
            AND (last_started_at IS NULL OR last_started_at <= NOW() - INTERVAL ' . self::TICK_SECONDS . ' SECOND)');
        $claim->execute([self::TICK_JOB]);
        return $claim->rowCount() === 1;
    }
}
