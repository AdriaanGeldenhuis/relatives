<?php
declare(strict_types=1);

require_once __DIR__ . '/request_limit.php';

/**
 * Gate for endpoints that forward a request to an AI provider.
 *
 * The caller must be signed in, and each account gets $limit requests per
 * $windowSeconds for the named feature. Call it after core/bootstrap.php,
 * which starts the session and connects $db.
 *
 * Returns null when the request may go ahead. Otherwise returns the HTTP
 * status to answer with, a message for the person, and for 429 the seconds
 * until the window resets:
 *     ['status' => 401, 'message' => '...']
 *     ['status' => 429, 'message' => '...', 'retry_after' => 120]
 */
function relatives_ai_gate(PDO $db, string $feature, int $limit = 40, int $windowSeconds = 600): ?array
{
    $userId = (int) ($_SESSION['user_id'] ?? 0);
    if ($userId <= 0) {
        return ['status' => 401, 'message' => 'Sign in to use this feature.'];
    }

    $wait = relatives_request_limit($db, 'ai:' . $feature . ':' . $userId, $limit, $windowSeconds);
    if ($wait !== null) {
        return [
            'status' => 429,
            'message' => 'That is a lot of requests. Try again in a few minutes.',
            'retry_after' => $wait,
        ];
    }
    return null;
}
