<?php
declare(strict_types=1);

/**
 * Count one request against a limit of $limit requests per $windowSeconds.
 *
 * $bucket names what is limited and for whom, for example "ai:voice-chat:42".
 * Counters live in the request_limits table (migrations/content-safety-v1.sql),
 * and the count is one atomic statement, so parallel requests cannot slip past.
 *
 * Returns null when the request is within the limit, otherwise the number of
 * seconds until the window resets.
 *
 * If the counter cannot be read or written the request is allowed and the
 * error is logged: these limits guard against overuse by signed-in accounts
 * and must not take a feature down with them.
 */
function relatives_request_limit(PDO $db, string $bucket, int $limit, int $windowSeconds): ?int
{
    $now = time();
    try {
        // hits is assigned before resets_at, so both read the window that was stored.
        $db->prepare(
            'INSERT INTO request_limits (bucket, hits, resets_at) VALUES (?, 1, ?)
             ON DUPLICATE KEY UPDATE
                 hits = IF(resets_at <= ?, 1, hits + 1),
                 resets_at = IF(resets_at <= ?, VALUES(resets_at), resets_at)'
        )->execute([$bucket, $now + $windowSeconds, $now, $now]);

        $read = $db->prepare('SELECT hits, resets_at FROM request_limits WHERE bucket = ?');
        $read->execute([$bucket]);
        $counter = $read->fetch(PDO::FETCH_ASSOC);
    } catch (PDOException $exception) {
        error_log('Request limit unavailable for ' . $bucket . ': ' . $exception->getMessage());
        return null;
    }

    if ($counter && (int) $counter['hits'] > $limit) {
        return max(1, (int) $counter['resets_at'] - $now);
    }
    return null;
}
