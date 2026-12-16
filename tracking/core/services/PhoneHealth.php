<?php
declare(strict_types=1);

/**
 * What each sharing phone last said about itself (tracking_phone_health): whether Android lets
 * it start location sharing while Relatives is closed, and how it answered the last push.
 * Written by the phone's registration and push receipts; read by the map, Tracking settings and
 * the watchdog. Every method does nothing until migration 007 is applied.
 */
final class PhoneHealth
{
    /** A phone's own verdict on starting by itself; anything else is stored as 'unknown'. */
    public const AUTO_START = ['ready', 'background_location', 'battery', 'notifications', 'location_off', 'off'];
    /** Pushes a phone acknowledges. */
    public const PUSH_TYPES = ['family_live_start', 'tracking_revive'];
    public const RESULTS = ['joining', 'revived', 'alive', 'open_required'];
    /** A phone is "heard from" when it uploaded a position or checked in within this window. */
    public const HEARD_WINDOW_MS = 1500000;

    public static function available(PDO $db): bool
    {
        return TrackingPolicy::hasTable($db, 'tracking_phone_health');
    }

    public static function autoStart(mixed $value): string
    {
        return is_string($value) && in_array($value, self::AUTO_START, true) ? $value : 'unknown';
    }

    /** Keep a short printable label (a version, a maker name); anything else becomes null. */
    public static function label(mixed $value, int $length): ?string
    {
        if (!is_string($value) && !is_int($value)) {
            return null;
        }
        $clean = trim(preg_replace('/[^A-Za-z0-9 ._+()-]/', '', (string) $value));
        return $clean === '' ? null : substr($clean, 0, $length);
    }

    /**
     * The phone's report from its push registration. Only a phone that sends auto_start (app 1.9.9
     * and newer) is recorded; older apps leave no row and read as 'unknown'.
     */
    public static function report(PDO $db, int $user, int $family, string $device, array $info): void
    {
        if (!array_key_exists('auto_start', $info) || !self::available($db)) {
            return;
        }
        $db->prepare('INSERT INTO tracking_phone_health
                (user_id, device_id, family_id, auto_start, app_version, os_version, maker, standby, health_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE family_id = VALUES(family_id), auto_start = VALUES(auto_start),
                app_version = VALUES(app_version), os_version = VALUES(os_version), maker = VALUES(maker),
                standby = VALUES(standby), health_ms = VALUES(health_ms)')
            ->execute([$user, strtolower($device), $family, self::autoStart($info['auto_start']),
                self::label($info['app'] ?? null, 20), self::label($info['os'] ?? null, 20),
                self::label($info['maker'] ?? null, 40), self::label($info['standby'] ?? null, 16), Time::nowMs()]);
    }

    /** The phone acknowledged a push: how it arrived and what the phone could do with it. */
    public static function receipt(
        PDO $db, int $user, int $family, string $device, string $type, string $priority, string $result, ?string $reason,
    ): void {
        if (!self::available($db)) {
            return;
        }
        $now = Time::nowMs();
        // The reason is the phone's current verdict, so it refreshes auto_start as well.
        $verdict = self::autoStart($reason);
        $db->prepare('INSERT INTO tracking_phone_health
                (user_id, device_id, family_id, auto_start, health_ms, push_ms, push_type, push_priority, push_result, push_reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE family_id = VALUES(family_id), push_ms = VALUES(push_ms), push_type = VALUES(push_type),
                push_priority = VALUES(push_priority), push_result = VALUES(push_result), push_reason = VALUES(push_reason),
                auto_start = IF(VALUES(auto_start) = \'unknown\', auto_start, VALUES(auto_start)),
                health_ms = IF(VALUES(auto_start) = \'unknown\', health_ms, VALUES(health_ms))')
            ->execute([$user, strtolower($device), $family, $verdict, $verdict === 'unknown' ? null : $now,
                $now, $type, $priority, $result, $reason]);
    }

    /**
     * One entry per sharing member of the family who has a phone signed in: the phone's health and
     * when the member was last heard from. A member with two phones is listed by the phone that
     * reported most recently.
     *
     * @return array<int, array<string, mixed>> keyed by user id
     */
    public static function family(PDO $db, int $family): array
    {
        if (!self::available($db) || !TrackingPolicy::hasInstallationRegistry($db)) {
            return [];
        }
        $seen = TrackingPolicy::hasColumn($db, 'tracking_current', 'seen_ms')
            ? 'GREATEST(COALESCE(c.seen_ms, 0), COALESCE(UNIX_TIMESTAMP(c.updated_at) * 1000, 0))'
            : 'COALESCE(UNIX_TIMESTAMP(c.updated_at) * 1000, 0)';
        $stmt = $db->prepare("SELECT f.user_id, f.installation_id AS device_id, f.device_type, f.wake_capability,
                CASE WHEN JSON_VALID(f.device_info) THEN JSON_UNQUOTE(JSON_EXTRACT(f.device_info, '$.revive')) END AS revive,
                h.auto_start, h.app_version, h.os_version, h.maker, h.standby, h.health_ms,
                h.push_ms, h.push_type, h.push_priority, h.push_result, h.push_reason, h.revive_ms, h.revives, h.test_ms,
                $seen AS heard_ms
            FROM fcm_tokens f
            JOIN users u ON u.id = f.user_id AND u.status = 'active' AND u.location_sharing = 1
            JOIN sessions s ON s.user_id = u.id AND s.session_token = f.wake_session_hash AND s.expires_at > NOW()
            LEFT JOIN tracking_phone_health h ON h.user_id = f.user_id AND h.device_id = f.installation_id
            LEFT JOIN tracking_current c ON c.user_id = u.id AND c.family_id = u.family_id
            WHERE u.family_id = ? AND f.device_type IN ('android', 'ios') AND f.installation_id IS NOT NULL
            ORDER BY f.user_id, h.health_ms IS NULL, h.health_ms DESC, f.updated_at DESC");
        $stmt->execute([$family]);
        $phones = [];
        foreach ($stmt->fetchAll() as $row) {
            $user = (int) $row['user_id'];
            if (isset($phones[$user])) {
                $phones[$user]['phones']++;
                continue;
            }
            $phones[$user] = [
                'device_id' => $row['device_id'],
                'platform' => $row['device_type'],
                'sharing' => $row['wake_capability'] === 'silent_ready',
                'capability' => $row['wake_capability'],
                'reports' => $row['health_ms'] !== null,
                'can_test' => $row['revive'] === 'true' && $row['wake_capability'] === 'silent_ready',
                'auto_start' => $row['auto_start'] ?? 'unknown',
                'app_version' => $row['app_version'],
                'os_version' => $row['os_version'],
                'maker' => $row['maker'],
                'standby' => $row['standby'],
                'health_ms' => $row['health_ms'] === null ? null : (int) $row['health_ms'],
                'heard_ms' => (int) $row['heard_ms'] ?: null,
                'push_ms' => $row['push_ms'] === null ? null : (int) $row['push_ms'],
                'push_type' => $row['push_type'],
                'push_priority' => $row['push_priority'],
                'push_result' => $row['push_result'],
                'push_reason' => $row['push_reason'],
                'revive_ms' => $row['revive_ms'] === null ? null : (int) $row['revive_ms'],
                'revives' => (int) ($row['revives'] ?? 0),
                'test_ms' => $row['test_ms'] === null ? null : (int) $row['test_ms'],
                'phones' => 1,
            ];
        }
        return $phones;
    }

    /** The short form the map needs for each member: why this phone may not start by itself. */
    public static function forMap(PDO $db, int $family): array
    {
        $map = [];
        foreach (self::family($db, $family) as $user => $phone) {
            $map[$user] = ['auto_start' => $phone['auto_start'], 'heard_ms' => $phone['heard_ms'],
                'reports' => $phone['reports']];
        }
        return $map;
    }
}
