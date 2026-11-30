<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/ScheduledJobs.php';
require_once __DIR__ . '/../weather/digest.php';

// A digest that could not go out at its time is still sent for this long afterwards
// (a late cron run or a provider outage), but not in the afternoon for a morning slot.
const WEATHER_CATCH_UP_SECONDS = 4 * 3600;
// After a failure (weather provider down, database error) wait before trying that person again.
const WEATHER_RETRY_SECONDS = 300;

exit(ScheduledJobs::run($db, 'weather-notifications', static function () use ($db, $cache): void {
    $rows = $db->query("SELECT w.user_id, w.notification_time, w.include_forecast, w.last_sent, u.family_id, f.timezone
        FROM weather_notification_schedule w JOIN users u ON u.id = w.user_id AND u.status = 'active'
        JOIN families f ON f.id = u.family_id WHERE w.enabled = 1 AND w.notification_time IS NOT NULL
        ORDER BY w.last_sent IS NOT NULL, w.last_sent, w.user_id")->fetchAll();
    $manager = NotificationManager::getInstance($db);
    $clock = new DateTimeZone('Africa/Johannesburg');
    $sent = $off = $missed = $waiting = $failed = 0;
    $deadline = microtime(true) + 45;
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
        if ($now->getTimestamp() - $due->getTimestamp() > WEATHER_CATCH_UP_SECONDS) {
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
            $cache->set($retryKey, 1, WEATHER_RETRY_SECONDS);
            error_log(sprintf('Weather digest for user %d failed: %s', $row['user_id'], $error->getMessage()));
        }
    }
    printf("Weather digests sent %d, turned off %d, missed %d, waiting to retry %d, errors %d.\n",
        $sent, $off, $missed, $waiting, $failed);
    if ($failed > 0) {
        throw new RuntimeException("$failed weather digest(s) failed and will be retried");
    }
}));
