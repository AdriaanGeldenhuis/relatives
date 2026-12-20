<?php
declare(strict_types=1);

/**
 * Location data access - current positions and history
 */
class LocationRepo
{
    private PDO $db;
    private TrackingCache $cache;

    public function __construct(PDO $db, TrackingCache $cache)
    {
        $this->db = $db;
        $this->cache = $cache;
    }

    /** The caller serializes writers for this user and has compared capture times. */
    public function upsertCurrent(int $userId, int $familyId, array $loc, string $motionState, bool $preciseTime, bool $quality = false): void
    {
        $captureColumn = $preciseTime ? ', recorded_ms' : '';
        $captureValue = $preciseTime ? ', ?' : '';
        $captureUpdate = $preciseTime ? ', recorded_ms = VALUES(recorded_ms)' : '';
        $scopeColumn = $quality ? ', consent_scope' : '';
        $scopeValue = $quality ? ', ?' : '';
        $clearCandidate = $quality ? ', pending_fix_json = NULL, consent_scope = VALUES(consent_scope)' : '';
        // A check-in time belongs to the phone that sent it: a pin taken over by another phone drops it.
        // MariaDB applies these assignments in order, so this must come before device_id changes.
        $resetSeen = $this->hasCheckIns() ? 'seen_ms = IF(device_id <=> VALUES(device_id), seen_ms, NULL),' : '';
        $stmt = $this->db->prepare("
            INSERT INTO tracking_current
                (user_id, family_id, lat, lng, accuracy_m, speed_mps, bearing_deg, altitude_m,
                 motion_state, recorded_at, device_id, platform, app_version$captureColumn$scopeColumn)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?$captureValue$scopeValue)
            ON DUPLICATE KEY UPDATE
                $resetSeen family_id = VALUES(family_id), lat = VALUES(lat), lng = VALUES(lng),
                accuracy_m = VALUES(accuracy_m), speed_mps = VALUES(speed_mps),
                bearing_deg = VALUES(bearing_deg), altitude_m = VALUES(altitude_m),
                motion_state = VALUES(motion_state), recorded_at = VALUES(recorded_at),
                device_id = VALUES(device_id), platform = VALUES(platform), app_version = VALUES(app_version),
                updated_at = CURRENT_TIMESTAMP$captureUpdate$clearCandidate
        ");
        $params = [
            $userId, $familyId, $loc['lat'], $loc['lng'], $loc['accuracy_m'], $loc['speed_mps'],
            $loc['bearing_deg'], $loc['altitude_m'], $motionState, $loc['recorded_at'],
            $loc['device_id'], $loc['platform'], $loc['app_version'],
        ];
        if ($preciseTime) {
            $params[] = $loc['recorded_ms'];
        }
        if ($quality) {
            $params[] = $loc['consent_scope'];
        }
        $stmt->execute($params);
    }

    public function currentForWrite(int $userId, int $familyId, bool $preciseTime, bool $quality = false): ?array
    {
        $captureColumn = $preciseTime ? ', recorded_ms' : '';
        $pendingColumn = $quality ? ', pending_fix_json, consent_scope' : '';
        if ($quality && $this->hasCheckIns()) {
            $pendingColumn .= ', seen_ms';
        }
        if ($quality && $this->hasSecondary()) {
            $pendingColumn .= ', secondary_fix_json';
        }
        $stmt = $this->db->prepare("SELECT lat, lng, accuracy_m, speed_mps, motion_state, device_id, platform,
            recorded_at$captureColumn$pendingColumn
            FROM tracking_current WHERE user_id = ? AND family_id = ? FOR UPDATE");
        $stmt->execute([$userId, $familyId]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    public function holdCandidate(int $userId, int $familyId, array $fix): string
    {
        $candidate = array_intersect_key($fix, array_flip([
            'lat', 'lng', 'accuracy_m', 'speed_mps', 'bearing_deg', 'altitude_m', 'motion_state',
            'recorded_ms', 'recorded_at', 'received_at_unix', 'updated_at', 'visible_after_ms', 'first_ms',
        ]));
        $json = json_encode($candidate, JSON_THROW_ON_ERROR);
        $this->db->prepare('UPDATE tracking_current SET pending_fix_json = ?, updated_at = updated_at
            WHERE user_id = ? AND family_id = ?')->execute([$json, $userId, $familyId]);
        return $json;
    }

    /**
     * A check-in from the installation that owns the current pin records contact without moving it.
     * The caller holds the member's write lock.
     */
    public function touchCurrent(int $userId, int $familyId, string $deviceId): bool
    {
        if (!$this->hasCheckIns()) {
            return false;
        }
        $owner = $this->db->prepare('SELECT 1 FROM tracking_current WHERE user_id = ? AND family_id = ? AND device_id = ? FOR UPDATE');
        $owner->execute([$userId, $familyId, $deviceId]);
        if (!$owner->fetchColumn()) {
            return false;
        }
        // updated_at stays the time the shown fix was received.
        $this->db->prepare('UPDATE tracking_current SET seen_ms = ?, updated_at = updated_at WHERE user_id = ? AND family_id = ?')
            ->execute([Time::nowMs(), $userId, $familyId]);
        return true;
    }

    /**
     * A rough fix from the pin's own phone that agrees with the pin: the phone was heard from, any
     * disagreeing fix kept aside is dropped, and the pin stays where it is. A pin that was moving
     * comes to rest when $settled. The caller holds the member's write lock.
     */
    public function confirmCurrent(int $userId, int $familyId, int $nowMs, bool $settled): void
    {
        $sets = ['pending_fix_json = NULL', 'updated_at = updated_at'];
        $params = [];
        if ($this->hasCheckIns()) {
            $sets[] = 'seen_ms = ?';
            $params[] = $nowMs;
        }
        if ($settled) {
            $sets[] = "motion_state = 'idle'";
            $sets[] = 'speed_mps = 0';
        }
        $this->db->prepare('UPDATE tracking_current SET ' . implode(', ', $sets) . ' WHERE user_id = ? AND family_id = ?')
            ->execute([...$params, $userId, $familyId]);
    }

    /** Remember (or forget) the latest fix from a member's other phone. The caller holds the member's write lock. */
    public function holdSecondary(int $userId, int $familyId, ?array $fix): void
    {
        if (!$this->hasSecondary()) {
            return;
        }
        $json = $fix === null ? null : json_encode(array_intersect_key($fix, array_flip([
            'device_id', 'lat', 'lng', 'accuracy_m', 'recorded_ms',
        ])), JSON_THROW_ON_ERROR);
        $this->db->prepare('UPDATE tracking_current SET secondary_fix_json = ?, updated_at = updated_at
            WHERE user_id = ? AND family_id = ?')->execute([$json, $userId, $familyId]);
    }

    public function hasSecondary(): bool
    {
        return TrackingPolicy::hasColumn($this->db, 'tracking_current', 'secondary_fix_json');
    }

    private function hasCheckIns(): bool
    {
        return TrackingPolicy::hasColumn($this->db, 'tracking_current', 'seen_ms');
    }

    /** The newest history point captured at or before the given time. */
    public function lastHistory(int $userId, int $familyId, string $recordedAt): ?array
    {
        $stmt = $this->db->prepare('SELECT lat, lng, recorded_at FROM tracking_locations
            WHERE user_id = ? AND family_id = ? AND recorded_at <= ? ORDER BY recorded_at DESC, id DESC LIMIT 1');
        $stmt->execute([$userId, $familyId, $recordedAt]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    /**
     * Insert a point into location history
     */
    public function insertHistory(int $familyId, int $userId, array $loc, string $motionState): void
    {
        $stmt = $this->db->prepare("
            INSERT INTO tracking_locations
                (family_id, user_id, lat, lng, accuracy_m, speed_mps, bearing_deg, altitude_m,
                 motion_state, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");

        $stmt->execute([
            $familyId, $userId,
            $loc['lat'], $loc['lng'],
            $loc['accuracy_m'], $loc['speed_mps'],
            $loc['bearing_deg'], $loc['altitude_m'],
            $motionState, $loc['recorded_at'],
        ]);
    }

    /**
     * Get current locations for all family members
     */
    public function getFamilyCurrentLocations(int $familyId, bool $preciseTime = false, ?array $policy = null): array
    {
        $captureColumn = $preciseTime ? 'tc.recorded_ms' : 'NULL';
        $quality = $policy !== null && TrackingPolicy::locationQuality($this->db);
        $pendingColumn = $quality ? ', tc.pending_fix_json' : '';
        $seenColumn = $this->hasCheckIns() ? ', tc.seen_ms' : '';
        $stmt = $this->db->prepare("
            SELECT u.id AS user_id, u.full_name AS name, u.avatar_color, u.has_avatar,
                   tc.lat, tc.lng, tc.accuracy_m, tc.speed_mps,
                   tc.bearing_deg, tc.altitude_m, tc.motion_state,
                   tc.recorded_at, tc.updated_at, tc.device_id, tc.platform,
                   $captureColumn AS recorded_ms, UNIX_TIMESTAMP(tc.updated_at) AS received_at_unix$pendingColumn,
                   tc.app_version, UNIX_TIMESTAMP(tc.updated_at) AS seen_unix$seenColumn,
                   u.location_sharing
            FROM users u
            LEFT JOIN tracking_current tc ON tc.user_id = u.id AND tc.family_id = u.family_id AND u.location_sharing = 1
            WHERE u.family_id = ? AND u.status = 'active'
            ORDER BY tc.updated_at DESC
        ");
        $stmt->execute([$familyId]);
        $members = $stmt->fetchAll(PDO::FETCH_ASSOC);
        $now = Time::nowMs();
        foreach ($members as &$member) {
            // Latest contact: a stored fix, a check-in, or a held lower-accuracy fix.
            $seen = max((int) ($member['seen_unix'] ?? 0), intdiv((int) ($member['seen_ms'] ?? 0), 1000));
            unset($member['seen_ms']);
            if ($quality) {
                $seen = max($seen, (int) (LocationQuality::pending($member)['received_at_unix'] ?? 0));
                $member = LocationQuality::visible($member, $now);
                unset($member['pending_fix_json']);
            }
            $member['seen_unix'] = $seen ?: null;
        }
        unset($member);
        return $members;
    }

    /**
     * Get location history for a user within a time range
     */
    public function getHistory(int $familyId, int $userId, string $from, string $to, int $viewerId, int $limit = 500): array
    {
        $stmt = $this->db->prepare("
            SELECT t.lat, t.lng, t.accuracy_m, t.speed_mps, t.bearing_deg, t.altitude_m,
                   t.motion_state, t.recorded_at
            FROM tracking_locations t
            JOIN users u ON u.id = t.user_id AND u.family_id = t.family_id AND u.status = 'active'
            WHERE t.family_id = ? AND t.user_id = ?
              AND u.family_id = t.family_id AND (u.location_sharing = 1 OR u.id = ?)
              AND t.recorded_at BETWEEN ? AND ?
            ORDER BY t.recorded_at DESC, t.id DESC
            LIMIT ?
        ");
        $stmt->execute([$familyId, $userId, $viewerId, $from, $to, $limit]);
        // The newest points, oldest first, so a long day still reaches the present.
        return array_reverse($stmt->fetchAll(PDO::FETCH_ASSOC));
    }

    /**
     * Get current location for a single user (from cache or DB)
     */
    public function getCurrent(int $userId): ?array
    {
        $cached = $this->cache->getCurrent($userId);
        if ($cached !== null) {
            return $cached;
        }

        $stmt = $this->db->prepare("
            SELECT lat, lng, accuracy_m, speed_mps, bearing_deg, altitude_m,
                   motion_state, recorded_at
            FROM tracking_current
            WHERE user_id = ?
        ");
        $stmt->execute([$userId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /**
     * Prune old location history
     */
    public function pruneHistory(int $retentionDays): int
    {
        $stmt = $this->db->prepare("
            DELETE FROM tracking_locations
            WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)
        ");
        $stmt->execute([$retentionDays]);
        return $stmt->rowCount();
    }
}
