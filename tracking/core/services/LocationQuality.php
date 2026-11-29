<?php
declare(strict_types=1);

final class LocationQuality
{
    public static function capture(?array $fix): int
    {
        return (int) ($fix['recorded_ms'] ?? Time::captureMs($fix['recorded_at'] ?? ''));
    }

    /** A fix from one of the native apps (Android or iOS), as opposed to a browser tab. */
    public static function native(?string $platform): bool
    {
        return $platform === 'android' || $platform === 'ios';
    }

    public static function reliable(array $fix, array $policy): bool
    {
        return isset($fix['accuracy_m']) && $fix['accuracy_m'] > 0
            && $fix['accuracy_m'] <= min(60, $policy['min_accuracy_m']);
    }

    public static function pending(array $current): ?array
    {
        $json = $current['pending_fix_json'] ?? null;
        return is_string($json) ? json_decode($json, true, 16) : null;
    }

    private static function moving(array $fix): bool
    {
        return ($fix['motion_state'] ?? null) === 'moving'
            || (float) ($fix['speed_mps'] ?? 0) >= 3.0;
    }

    private static function holdUntil(array $current): int
    {
        return self::capture($current) + (self::moving($current) ? 20000 : 90000);
    }

    public static function visible(array $current, int $now): array
    {
        $pending = self::pending($current);
        if (isset($pending['visible_after_ms']) && $now >= $pending['visible_after_ms']) {
            return $pending + $current;
        }
        return $current;
    }

    public static function sameSource(array $current, array $fix): bool
    {
        return $current['device_id'] === $fix['device_id'] && $current['platform'] === $fix['platform'];
    }

    public static function sameConsent(array $current, array $fix): bool
    {
        return $fix['consent_scope'] === null || ($current['consent_scope'] ?? null) === $fix['consent_scope'];
    }

    /**
     * Keep the current installation while it is reporting. A fresh precise
     * Android reading can also take over from a web or legacy browser tab.
     */
    public static function selection(array $fix, ?array $current, array $policy, int $now): string
    {
        if (!$current) {
            return 'advance';
        }
        $pending = self::pending($current);
        $captured = self::capture($fix);
        $lastObservation = max(self::capture($current), self::capture($pending));
        if ($captured <= $lastObservation) {
            return 'out_of_order';
        }
        $reliable = self::reliable($fix, $policy);
        $sameSource = self::sameSource($current, $fix);
        if ($sameSource && !self::sameConsent($current, $fix)) {
            return 'advance';
        }
        if (!$sameSource) {
            $lease = self::moving($current) ? 75000 : min(900, max(180, 2 * $policy['idle_interval'])) * 1000;
            $upgrade = self::native($fix['platform']) && !self::native($current['platform'] ?? null) && $reliable;
            // A member's other phone that is really being carried takes over from a pin that is standing
            // still, so a phone left at home cannot hide it. One noisy speed reading is not enough.
            $carried = self::native($fix['platform']) && $reliable && !self::moving($current)
                && self::carried($fix, self::secondary($current))
                && geo_haversineDistance((float) $current['lat'], (float) $current['lng'], $fix['lat'], $fix['lng'])
                    > max(50.0, (float) ($current['accuracy_m'] ?? 0) + (float) $fix['accuracy_m']);
            // A check-in from the owning phone extends its claim, but by no more than one lease.
            $contact = max($lastObservation, min((int) ($current['seen_ms'] ?? 0), $lastObservation + $lease));
            if (!$upgrade && !$carried && $captured - $contact < $lease) {
                return 'secondary_device';
            }
        }
        if (!$reliable && self::reliable($current, $policy) && $now < self::holdUntil($current)) {
            return $sameSource ? 'hold_coarse' : 'secondary_device';
        }
        if ($sameSource && $reliable && self::reliable($current, $policy) && self::implausibleJump($current, $fix)
            && (!$pending || !empty($pending['visible_after_ms']) || self::implausibleJump($pending, $fix))) {
            return 'hold_jump';
        }
        return 'advance';
    }

    public static function secondary(?array $current): ?array
    {
        $json = $current['secondary_fix_json'] ?? null;
        return is_string($json) ? json_decode($json, true, 16) : null;
    }

    /**
     * A fix from the member's other phone moved clearly away from that phone's own earlier fix
     * (5 s to 2 minutes before) and reports speed.
     */
    private static function carried(array $fix, ?array $earlier): bool
    {
        if (!$earlier || ($earlier['device_id'] ?? null) !== $fix['device_id'] || (float) ($fix['speed_mps'] ?? 0) < 1.0) {
            return false;
        }
        $age = self::capture($fix) - (int) ($earlier['recorded_ms'] ?? 0);
        $moved = geo_haversineDistance((float) $earlier['lat'], (float) $earlier['lng'], $fix['lat'], $fix['lng']);
        return $age >= 5000 && $age <= 120000
            && $moved >= max(30.0, (float) ($earlier['accuracy_m'] ?? 0) + (float) $fix['accuracy_m']);
    }

    /** Keep the other phone's earlier fix until it is 2 minutes old, so slow walking still adds up. */
    public static function replacesSecondary(?array $earlier, array $fix, array $policy): bool
    {
        return self::native($fix['platform']) && $fix['device_id'] !== null && self::reliable($fix, $policy)
            && (!$earlier || ($earlier['device_id'] ?? null) !== $fix['device_id']
                || self::capture($fix) - (int) ($earlier['recorded_ms'] ?? 0) > 120000);
    }

    public static function held(array $fix, array $current, string $reason, int $now): array
    {
        // The lower-confidence pin has its own timestamp and accuracy.
        $fix['received_at_unix'] = intdiv($now, 1000);
        $fix['updated_at'] = Time::format($fix['received_at_unix']);
        $fix['visible_after_ms'] = $reason === 'hold_coarse' ? self::holdUntil($current) : null;
        return $fix;
    }

    private static function implausibleJump(array $from, array $to): bool
    {
        $seconds = (self::capture($to) - self::capture($from)) / 1000;
        if ($seconds <= 0 || $seconds > 120) {
            return false;
        }
        $distance = geo_haversineDistance((float) $from['lat'], (float) $from['lng'], (float) $to['lat'], (float) $to['lng']);
        return $distance > max(120, $seconds * 60 + 2 * ((float) $from['accuracy_m'] + (float) $to['accuracy_m']));
    }
}
