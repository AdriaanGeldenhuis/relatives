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

    /** A moving pin goes stale within seconds. */
    private const MOVING_HOLD_MS = 20000;
    /** A good pin standing still gives way to a rough fix that disagrees once the phone has repeated it for this long. */
    private const REPEATED_HOLD_MS = 180000;
    /** One rough fix nothing followed up (the phone went quiet) is shown after this long. */
    private const SINGLE_HOLD_MS = 900000;

    /**
     * The fix's uncertainty circle reaches the pin, so the fix says nothing against it. A fix without
     * a stated accuracy has to fall inside the pin's own circle.
     */
    public static function agrees(array $pin, array $fix): bool
    {
        $distance = geo_haversineDistance((float) $pin['lat'], (float) $pin['lng'], (float) $fix['lat'], (float) $fix['lng']);
        return $distance <= (float) ($pin['accuracy_m'] ?? 0) + (float) ($fix['accuracy_m'] ?? 0);
    }

    /**
     * When a rough fix that disagrees with a good pin may replace it, and when that disagreement began.
     * A pin on the move: 20 seconds from its own capture. A pin standing still: a stray cell-tower or
     * Wi-Fi position must not move it, so one rough fix alone waits 15 minutes; when a later rough fix
     * in the same area repeats it, the wait is three minutes from the first of them. A rough fix
     * somewhere else starts again.
     *
     * @return array{0: int, 1: int} deadline and first report, both in capture milliseconds
     */
    private static function coarseHold(array $current, array $fix): array
    {
        $captured = self::capture($fix);
        if (self::moving($current)) {
            return [self::capture($current) + self::MOVING_HOLD_MS, $captured];
        }
        $pending = self::pending($current);
        if (isset($pending['visible_after_ms'], $pending['first_ms']) && self::agrees($pending, $fix)) {
            return [(int) $pending['first_ms'] + self::REPEATED_HOLD_MS, (int) $pending['first_ms']];
        }
        return [$captured + self::SINGLE_HOLD_MS, $captured];
    }

    /**
     * A rough fix that agrees with a pin last seen on the move, a minute or more later: the phone has
     * stopped there, so the pin stops showing a speed.
     */
    public static function settles(array $current, array $fix): bool
    {
        return self::moving($current) && self::capture($fix) - self::capture($current) >= 60000;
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
     *
     * Returns advance (the fix becomes the pin), confirm (a rough fix that agrees with a good pin:
     * contact only), hold_coarse or hold_jump (kept aside), secondary_device or out_of_order.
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
        if (!$reliable && self::reliable($current, $policy)) {
            if (!$sameSource) {
                // The owning phone went quiet; its good pin still outranks another phone's rough fix for a moment.
                if ($now < self::capture($current) + (self::moving($current) ? self::MOVING_HOLD_MS : 90000)) {
                    return 'secondary_device';
                }
            } elseif (self::agrees($current, $fix)) {
                // A rough fix (a cell tower, Wi-Fi) whose circle covers the good pin adds nothing to it:
                // the pin stays where it is and the phone counts as heard from.
                return 'confirm';
            } elseif ($captured < self::coarseHold($current, $fix)[0]) {
                return 'hold_coarse';
            }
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
        $fix['visible_after_ms'] = null;
        if ($reason === 'hold_coarse') {
            [$fix['visible_after_ms'], $fix['first_ms']] = self::coarseHold($current, $fix);
        }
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
