<?php
declare(strict_types=1);

/**
 * Shared start of the Rumblejack score endpoints: JSON headers, the reply
 * helper and the signed-in player check (with the CSRF header for POST).
 */

require_once __DIR__ . '/../../../core/session_boot.php';
require_once __DIR__ . '/scoring.php';
require_once __DIR__ . '/store.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function rumblejack_reply(array $payload, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    exit;
}

/** Logs a database failure and tells the game to keep its runs for later. */
function rumblejack_unavailable(Throwable $error): never
{
    error_log('Rumblejack scores: ' . $error->getMessage());
    rumblejack_reply(['ok' => false, 'error' => 'unavailable'], 503);
}

/**
 * Loads core/bootstrap.php and returns its database connection.
 *
 * bootstrap.php answers a failed connection or missing configuration with an
 * HTML page and exits; that reply is replaced with the API's JSON 503 so the
 * game keeps its queued runs and tries again later.
 */
function rumblejack_database(): PDO
{
    $ready = false;
    register_shutdown_function(static function () use (&$ready): void {
        if ($ready) {
            return;
        }
        while (ob_get_level() > 0) {
            ob_end_clean();
        }
        error_log('Rumblejack scores: the site bootstrap stopped before the database was ready.');
        if (!headers_sent()) {
            http_response_code(503);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode(['ok' => false, 'error' => 'unavailable']);
    });

    ob_start();
    require __DIR__ . '/../../../core/bootstrap.php';
    ob_end_clean();
    $ready = true;
    return $db;
}

/**
 * Checks the method and the signed-in player, then (for POST) the
 * X-CSRF-Token header. Replies and exits when a check fails.
 *
 * @return array{db: PDO, user: array, csrf: string}
 */
function rumblejack_request(string $method): array
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
        header('Allow: ' . $method);
        rumblejack_reply(['ok' => false, 'error' => 'method_not_allowed'], 405);
    }
    if (empty($_SESSION['user_id'])) {
        rumblejack_reply(['ok' => false, 'error' => 'signed_out'], 401);
    }

    $db = rumblejack_database();
    try {
        $user = (new Auth($db))->getCurrentUser();
    } catch (Throwable $error) {
        rumblejack_unavailable($error);
    }
    if (!$user) {
        rumblejack_reply(['ok' => false, 'error' => 'signed_out'], 401);
    }
    $csrf = (string) ($user['csrf_token'] ?? '');
    session_write_close();

    if ($method === 'POST' && ($csrf === '' || !hash_equals($csrf, (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')))) {
        rumblejack_reply(['ok' => false, 'error' => 'invalid_token'], 403);
    }
    return ['db' => $db, 'user' => $user, 'csrf' => $csrf];
}
