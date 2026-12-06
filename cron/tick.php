<?php
declare(strict_types=1);

/**
 * Minute jobs over HTTPS, for hosts whose cron cannot run every minute (xneelo allows one
 * run every two hours). An external scheduler calls this once a minute:
 *
 *   https://www.relatives.co.za/cron/tick.php?key=<CRON_TICK_KEY from .env>
 *
 * It sends due push retries, calendar reminders and the daily weather update, then answers
 * 204 No Content. Calls closer together than 55 seconds do nothing. A missing or wrong key,
 * or no CRON_TICK_KEY in .env (at least 32 characters), answers 404.
 */

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/TimedJobs.php';

// bootstrap starts a session for every request. Drop the empty one a scheduler gets; a signed-in
// visitor who opens this URL keeps theirs.
if (session_status() === PHP_SESSION_ACTIVE) {
    empty($_SESSION) ? session_destroy() : session_write_close();
}
header_remove('Set-Cookie');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

$expected = (string) ($_ENV['CRON_TICK_KEY'] ?? '');
$given = $_GET['key'] ?? $_POST['key'] ?? '';
if (!is_string($given)) {
    $given = '';
}
if (strlen($expected) < 32 || !hash_equals($expected, $given)) {
    http_response_code(404);
    exit;
}

http_response_code(204);
// Answer first where PHP can, so the scheduler never waits or times out; otherwise run, then answer.
if (function_exists('fastcgi_finish_request')) {
    fastcgi_finish_request();
} elseif (function_exists('litespeed_finish_request')) {
    litespeed_finish_request();
}
ignore_user_abort(true);
try {
    TimedJobs::tick($db, $cache, 'url');
} catch (Throwable $error) {
    error_log('Minute jobs from cron/tick.php failed: ' . $error->getMessage());
}
