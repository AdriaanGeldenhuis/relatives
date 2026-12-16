<?php
declare(strict_types=1);

final class FamilyLive
{
    public const PULSE_MS = 30000;
    public const VIEWER_TTL_MS = 75000;
    /** A viewer who steps away briefly keeps the session and every phone in it. */
    public const LEAVE_GRACE_MS = 30000;
    /** App 1.9.5 sleeps until its lease ends, so a pulse must carry it to its next 30-second pulse. */
    private const PULSE_LEASE_FLOOR_MS = 45000;
    /** A phone that checked in within this window counts as live and is not invited again. */
    private const LIVE_WINDOW_MS = 60000;
    private const RECENT_MS = 300000;
    private const FIRST_RETRY_MS = 30000;
    /** A second early ask, a minute after the first push, before the slow cadence takes over. */
    private const SECOND_RETRY_MS = 30000;
    private const RECENT_RETRY_MS = 90000;
    private const RETRY_MS = 185000;
    private const OPEN_RETRY_MS = 300000;
    /** Renewals arrive about every 30 s with some jitter; do not let a few milliseconds cost a whole period. */
    private const RENEWAL_SLACK_MS = 5000;

    public function __construct(private PDO $db) {}

    public static function available(PDO $db): bool
    {
        return TrackingPolicy::hasTable($db, 'tracking_live_phones');
    }

    /** Fix interval for phones that can sample in real time while the family session is live. */
    public static function sampleMs(): int
    {
        $value = (int) ($_ENV['TRACKING_LIVE_SAMPLE_MS'] ?? 5000);
        return min(30000, max(2000, $value ?: 5000));
    }

    private function invitesAvailable(): bool
    {
        return ($_ENV['TRACKING_LIVE_REINVITE'] ?? '1') !== '0'
            && TrackingPolicy::hasColumn($this->db, 'tracking_live_phones', 'invited_ms');
    }

    private function row(int $familyId, string $lock = ''): ?array
    {
        $stmt = $this->db->prepare('SELECT session_id, expires_ms FROM tracking_live_sessions WHERE family_id = ?' . $lock);
        $stmt->execute([$familyId]);
        return $stmt->fetch() ?: null;
    }

    private function eligiblePhones(SiteContext $ctx): array
    {
        $stmt = $this->db->prepare("SELECT f.id AS token_id, f.token, f.device_type, f.installation_id, f.user_id,
                f.wake_session_hash
            FROM fcm_tokens f JOIN users u ON u.id = f.user_id
            JOIN sessions s ON s.user_id = u.id AND s.session_token = f.wake_session_hash AND s.expires_at > NOW()
            WHERE u.family_id = ? AND u.status = 'active' AND u.location_sharing = 1
              AND f.device_type IN ('android', 'ios') AND f.installation_id IS NOT NULL AND f.wake_capability = 'silent_ready'
              AND CASE WHEN JSON_VALID(f.device_info) THEN JSON_UNQUOTE(JSON_EXTRACT(f.device_info, '$.family_live')) END = 'true'");
        $stmt->execute([$ctx->familyId]);
        return $stmt->fetchAll();
    }

    public function view(SiteContext $ctx, string $viewer, bool $visible): array
    {
        $db = $this->db;
        $family = $ctx->familyId;
        $db->beginTransaction();
        try {
            if ($visible) {
                $setting = $db->prepare('SELECT mode FROM tracking_family_settings WHERE family_id = ? LOCK IN SHARE MODE');
                $setting->execute([$family]);
                $mode = $setting->fetchColumn();
                if ($mode !== false && (int) $mode === 0) {
                    $db->commit();
                    return ['session' => null, 'targets' => []];
                }
            }
            // Create and lock a stable row to serialize starts, renewals and departures.
            $db->prepare('INSERT INTO tracking_live_sessions (family_id, session_id, expires_ms)
                VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE family_id = family_id')->execute([$family, TrackingWake::newId()]);
            $row = $this->row($family, ' FOR UPDATE');
            $now = Time::nowMs();
            $session = $row['session_id'];
            $targets = [];
            $invites = $this->invitesAvailable();
            if ($visible && (int) $row['expires_ms'] <= $now) {
                $session = TrackingWake::newId();
                $db->prepare('DELETE FROM tracking_live_viewers WHERE family_id = ?')->execute([$family]);
                $db->prepare('DELETE FROM tracking_live_phones WHERE family_id = ?')->execute([$family]);
                $targets = $this->eligiblePhones($ctx);
                $insert = $db->prepare($invites
                    ? "INSERT INTO tracking_live_phones (family_id, user_id, device_id, auth_session, state, invited_ms, invites)
                        VALUES (?, ?, ?, ?, 'starting', ?, 1)"
                    : "INSERT INTO tracking_live_phones (family_id, user_id, device_id, auth_session, state)
                        VALUES (?, ?, ?, ?, 'starting')");
                $listed = [];
                foreach ($targets as $target) {
                    // A phone is listed once, whatever the registry holds for its installation.
                    $phone = $target['user_id'] . ':' . strtolower((string) $target['installation_id']);
                    if (isset($listed[$phone])) {
                        continue;
                    }
                    $listed[$phone] = true;
                    $values = [$family, $target['user_id'], $target['installation_id'], $target['wake_session_hash']];
                    $insert->execute($invites ? [...$values, $now] : $values);
                }
            } elseif ($visible && $invites) {
                $targets = $this->reinvite($ctx, $now);
            }
            $viewerKey = [$family, $ctx->userId, $ctx->sessionHash(), $viewer];
            if ($visible) {
                $db->prepare('INSERT INTO tracking_live_viewers (family_id, user_id, auth_session, viewer_id, expires_ms)
                    VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE expires_ms = VALUES(expires_ms)')
                    ->execute([...$viewerKey, $now + self::VIEWER_TTL_MS]);
            } else {
                $db->prepare('DELETE FROM tracking_live_viewers
                    WHERE family_id = ? AND user_id = ? AND auth_session = ? AND viewer_id = ?')->execute($viewerKey);
            }
            $db->prepare('DELETE FROM tracking_live_viewers WHERE family_id = ? AND expires_ms <= ?')->execute([$family, $now]);
            $expiry = $db->prepare('SELECT MAX(expires_ms) FROM tracking_live_viewers WHERE family_id = ?');
            $expiry->execute([$family]);
            $expires = (int) $expiry->fetchColumn();
            // When the last viewer leaves, phones stay joined for a short grace so a quick return restarts nothing.
            $sessionExpiry = $expires ?: min((int) $row['expires_ms'], $now + self::LEAVE_GRACE_MS);
            $db->prepare('UPDATE tracking_live_sessions SET session_id = ?, expires_ms = ? WHERE family_id = ?')
                ->execute([$session, $sessionExpiry, $family]);
            $db->commit();
            return ['session' => $expires ? $this->lease($session, $expires) : null, 'targets' => $targets];
        } catch (Throwable $error) {
            $db->rollBack();
            throw $error;
        }
    }

    /** Whether invited phones can acknowledge their start push (migration 007). */
    private function receiptsAvailable(): bool
    {
        return TrackingPolicy::hasColumn($this->db, 'tracking_live_phones', 'received_ms');
    }

    /**
     * Invite eligible phones that are not live in the running session. Called with the session row
     * locked. A phone that never answered is retried after 30 and 60 seconds and then about every
     * 3 minutes, which stays within Firebase's allowance for one device (a burst of 20 collapsible
     * messages, refilled at one per 3 minutes).
     */
    private function reinvite(SiteContext $ctx, int $now): array
    {
        $rows = $this->db->prepare('SELECT user_id, device_id, state, last_seen_ms, invited_ms, invites
            FROM tracking_live_phones WHERE family_id = ?');
        $rows->execute([$ctx->familyId]);
        $phones = [];
        foreach ($rows->fetchAll() as $phone) {
            $phones[$phone['user_id'] . ':' . $phone['device_id']] = $phone;
        }
        $upsert = $this->db->prepare("INSERT INTO tracking_live_phones
                (family_id, user_id, device_id, auth_session, state, invited_ms, invites)
            VALUES (?, ?, ?, ?, 'starting', ?, 1)
            ON DUPLICATE KEY UPDATE auth_session = VALUES(auth_session), invited_ms = VALUES(invited_ms),
                invites = LEAST(invites + 1, 255), state = IF(state = 'live', 'starting', state)");
        $targets = [];
        foreach ($this->eligiblePhones($ctx) as $target) {
            $phone = $phones[$target['user_id'] . ':' . $target['installation_id']] ?? null;
            if ($phone !== null && !$this->inviteDue($phone, $now)) {
                continue;
            }
            $upsert->execute([$ctx->familyId, $target['user_id'], $target['installation_id'],
                $target['wake_session_hash'], $now]);
            $targets[] = $target;
        }
        return $targets;
    }

    private function inviteDue(array $phone, int $now): bool
    {
        $seen = $phone['last_seen_ms'] === null ? null : (int) $phone['last_seen_ms'];
        if ($seen !== null && $seen > $now - self::LIVE_WINDOW_MS) {
            return false;
        }
        if ($phone['invited_ms'] === null) {
            return true;
        }
        $interval = match (true) {
            $phone['state'] === 'open_required' => self::OPEN_RETRY_MS,
            $seen === null => match (true) {
                (int) $phone['invites'] <= 1 => self::FIRST_RETRY_MS,
                (int) $phone['invites'] === 2 => self::SECOND_RETRY_MS,
                default => self::RETRY_MS,
            },
            $seen > $now - self::RECENT_MS => self::RECENT_RETRY_MS,
            default => self::RETRY_MS,
        };
        return $now - (int) $phone['invited_ms'] >= $interval - self::RENEWAL_SLACK_MS;
    }

    /** Firebase says the phone's push token is dead: a phone that never answered is no longer "starting". */
    public function forgetUnreachable(int $family, int $user, string $device): void
    {
        $this->db->prepare("DELETE FROM tracking_live_phones
            WHERE family_id = ? AND user_id = ? AND device_id = ? AND state = 'starting'")->execute([$family, $user, $device]);
    }

    /** A start push that was not accepted is retried at the next viewer renewal. */
    public function uninvite(int $family, int $user, string $device): void
    {
        if (!$this->invitesAvailable()) {
            return;
        }
        $this->db->prepare('UPDATE tracking_live_phones SET invited_ms = NULL, invites = GREATEST(invites, 1) - 1
            WHERE family_id = ? AND user_id = ? AND device_id = ?')->execute([$family, $user, $device]);
    }

    private function lease(string $session, int $expires): array
    {
        $now = Time::nowMs();
        return ['id' => $session, 'remaining_ms' => max(0, $expires - $now), 'pulse_ms' => self::PULSE_MS,
            'sample_ms' => self::sampleMs(), 'server_time_ms' => $now];
    }

    public function active(int $family, int $user): ?array
    {
        // joinable tells updated apps not to join during the grace after the last viewer left.
        $lease = $this->family($family);
        if ($lease === null) {
            return null;
        }
        if (!$lease['joinable']) {
            // App 1.9.5 cannot read joinable: during the grace only a member whose phone already
            // reports in the session sees it, so a late invitation does not start reporting for nobody.
            $joined = $this->db->prepare("SELECT 1 FROM tracking_live_phones
                WHERE family_id = ? AND user_id = ? AND state = 'live' LIMIT 1");
            $joined->execute([$family, $user]);
            if ($joined->fetchColumn() === false) {
                return null;
            }
        }
        // Same floor as pulse(): a 1.9.5 phone reading this during the grace must reach its next pulse.
        $lease['remaining_ms'] = max($lease['remaining_ms'], self::PULSE_LEASE_FLOOR_MS);
        return $lease;
    }

    /**
     * The family's session as reported to every sharing member's upload. Phones that are not in it
     * join only while a viewer is present, not during the grace after the last viewer leaves.
     */
    public function family(int $family): ?array
    {
        $now = Time::nowMs();
        $stmt = $this->db->prepare('SELECT s.session_id, s.expires_ms, EXISTS (
                SELECT 1 FROM tracking_live_viewers v WHERE v.family_id = s.family_id AND v.expires_ms > ?
            ) AS watched FROM tracking_live_sessions s WHERE s.family_id = ?');
        $stmt->execute([$now, $family]);
        $row = $stmt->fetch();
        if (!$row || (int) $row['expires_ms'] <= $now) {
            return null;
        }
        return $this->lease($row['session_id'], (int) $row['expires_ms']) + ['joinable' => (bool) $row['watched']];
    }

    public function end(int $family): void
    {
        $this->db->prepare('DELETE FROM tracking_live_sessions WHERE family_id = ?')->execute([$family]);
    }

    // LocationIngest holds the account and privacy locks when calling this method.
    public function pulse(SiteContext $ctx, string $session, string $device): ?array
    {
        $row = $this->row($ctx->familyId, ' LOCK IN SHARE MODE');
        $now = Time::nowMs();
        if (!$row || $row['session_id'] !== $session || (int) $row['expires_ms'] <= $now) {
            return null;
        }
        $check = $this->db->prepare("SELECT p.auth_session, EXISTS (
                SELECT 1 FROM sessions s WHERE s.user_id = p.user_id
                    AND s.session_token = p.auth_session AND s.expires_at > NOW()
            ) AS signed_in FROM tracking_live_phones p WHERE p.family_id = ? AND p.user_id = ? AND p.device_id = ?");
        $key = [$ctx->familyId, $ctx->userId, $device];
        $check->execute($key);
        $binding = $check->fetch();
        if ($binding && $binding['auth_session'] !== $ctx->sessionHash() && (bool) $binding['signed_in']) {
            return null;
        }
        $this->db->prepare("INSERT INTO tracking_live_phones (family_id, user_id, device_id, auth_session, state, last_seen_ms)
            VALUES (?, ?, ?, ?, 'live', ?) ON DUPLICATE KEY UPDATE auth_session = VALUES(auth_session),
                state = 'live', last_seen_ms = VALUES(last_seen_ms)")
            ->execute([...$key, $ctx->sessionHash(), $now]);
        $lease = $this->lease($session, (int) $row['expires_ms']);
        $lease['remaining_ms'] = max($lease['remaining_ms'], self::PULSE_LEASE_FLOOR_MS);
        return $lease;
    }

    /**
     * Record that a phone could not start in the background. Reads the session row before the phone
     * row, the same lock order as view(). A phone that was live but has gone quiet qualifies too.
     */
    public function requireOpen(SiteContext $ctx, string $session, string $device): void
    {
        $this->received($ctx, $session, $device, true, null);
    }

    /**
     * The phone acknowledged its start push. $needsOpening is true when Android would not let it
     * start by itself; $reason is the phone's own verdict (PhoneHealth::AUTO_START) or null.
     * Returns whether the push belonged to the running session.
     */
    public function received(SiteContext $ctx, string $session, string $device, bool $needsOpening, ?string $reason): bool
    {
        $db = $this->db;
        $db->beginTransaction();
        try {
            $row = $this->row($ctx->familyId, ' LOCK IN SHARE MODE');
            $now = Time::nowMs();
            $current = $row && $row['session_id'] === $session && (int) $row['expires_ms'] > $now;
            if ($current) {
                $phone = [$ctx->familyId, $ctx->userId, $device, $ctx->sessionHash()];
                if ($this->receiptsAvailable()) {
                    $db->prepare('UPDATE tracking_live_phones SET received_ms = ?, reason = ?
                        WHERE family_id = ? AND user_id = ? AND device_id = ? AND auth_session = ?')
                        ->execute([$now, $reason, ...$phone]);
                }
                if ($needsOpening) {
                    $db->prepare("UPDATE tracking_live_phones SET state = 'open_required', last_seen_ms = NULL
                        WHERE family_id = ? AND user_id = ? AND device_id = ? AND auth_session = ?
                          AND (state = 'starting' OR last_seen_ms IS NULL OR last_seen_ms <= ?)")
                        ->execute([...$phone, $now - self::LIVE_WINDOW_MS]);
                }
            }
            $db->commit();
            return $current;
        } catch (Throwable $error) {
            $db->rollBack();
            throw $error;
        }
    }

    public function presence(int $family): array
    {
        // answered: the phone acknowledged the latest push it was sent in this session. A member's
        // phone that answered is shown before one that has said nothing.
        $receipt = $this->receiptsAvailable() && $this->invitesAvailable()
            ? ', p.reason, (p.received_ms IS NOT NULL AND p.received_ms >= COALESCE(p.invited_ms, 0)) AS answered' : '';
        $stmt = $this->db->prepare("SELECT p.user_id, p.state, p.last_seen_ms$receipt FROM tracking_live_phones p
            JOIN tracking_live_sessions l USING (family_id)
            JOIN users u ON u.id = p.user_id AND u.family_id = p.family_id AND u.status = 'active' AND u.location_sharing = 1
            JOIN sessions s ON s.user_id = p.user_id AND s.session_token = p.auth_session AND s.expires_at > NOW()
            WHERE p.family_id = ? AND l.expires_ms > ?
            ORDER BY p.last_seen_ms DESC" . ($receipt === '' ? '' : ', answered DESC') . ", p.state = 'starting' DESC");
        $now = Time::nowMs();
        $stmt->execute([$family, $now]);
        $presence = [];
        foreach ($stmt->fetchAll() as $phone) {
            $last = (int) $phone['last_seen_ms'];
            $user = (int) $phone['user_id'];
            $presence[$user] ??= ['state' => $phone['state'], 'last_seen_ms' => $last ?: null, 'phones' => 0, 'live_phones' => 0,
                'answered' => (bool) ($phone['answered'] ?? false), 'reason' => $phone['reason'] ?? null];
            $presence[$user]['phones']++;
            $presence[$user]['live_phones'] += (int) ($last > $now - 2 * self::PULSE_MS);
        }
        return $presence;
    }
}
