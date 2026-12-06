<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/TimedJobs.php';

exit(ScheduledJobs::run($db, 'weather-notifications', static fn () => TimedJobs::weather($db, $cache)));
