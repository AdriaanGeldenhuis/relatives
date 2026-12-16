<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

// Push retries, calendar reminders, the daily weather update and the tracking watchdog in one crontab line, for hosts
// that limit the number of cron jobs. Each job keeps its own lock and status row, so this can
// run beside cron/tick.php and the single-job scripts.
require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/TimedJobs.php';

// Push last, so it also sends what the reminder and weather jobs have just queued.
$failed = ScheduledJobs::run($db, 'calendar-reminders', static fn () => TimedJobs::calendarReminders($db));
$failed |= ScheduledJobs::run($db, 'weather-notifications', static fn () => TimedJobs::weather($db, $cache));
$failed |= ScheduledJobs::run($db, 'tracking-watchdog', static fn () => TimedJobs::trackingWatchdog($db));
$failed |= ScheduledJobs::run($db, 'push-deliveries', static fn () => TimedJobs::pushDeliveries($db));
exit($failed);
