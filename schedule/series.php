<?php
declare(strict_types=1);

/**
 * Repeating events for Schedule and Calendar.
 *
 * A series is its original event, which holds the repeat rule, plus one row per later occurrence
 * (recurrence_parent_id = the original), so each occurrence can be ticked, moved or deleted on its own.
 * Occurrences are created ahead on a rolling horizon, when the family opens Schedule or Calendar and
 * hourly from the reminders job, so a series never runs out. recurrence_slot keeps the time an
 * occurrence was planned for once it is moved on its own (migrations/schedule-series-v1.sql).
 */

require_once __DIR__ . '/planner.php';

const SCHEDULE_REPEAT_RULES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
// Most occurrences one series may gain in one request, and in total, so a far-ahead view stays fast.
const SCHEDULE_SERIES_BATCH = 400;
const SCHEDULE_SERIES_REQUEST_LIMIT = 2000;

function scheduleRule(?array $event): string
{
    return ($event['recurrence_rule'] ?? null) ?: ($event['repeat_rule'] ?? '') ?: '';
}

function scheduleRepeats(?string $rule): bool
{
    return in_array($rule, SCHEDULE_REPEAT_RULES, true);
}

/** Occurrence $index of a series that starts at $start; index 0 is the original event itself. */
function scheduleOccurrence(DateTimeImmutable $start, string $rule, int $index): DateTimeImmutable
{
    if ($index <= 0) {
        return $start;
    }
    if ($rule === 'monthly' || $rule === 'yearly') {
        $interval = $rule === 'monthly' ? "$index months" : "$index years";
        $month = $start->modify('first day of this month')->modify("+$interval");
        return $month->setDate((int)$month->format('Y'), (int)$month->format('n'), min((int)$start->format('j'), (int)$month->format('t')));
    }
    if ($rule === 'weekdays') {
        return $start->modify("+$index weekdays");
    }
    return $start->modify($rule === 'weekly' ? "+$index weeks" : "+$index days");
}

/** The index of the last occurrence at or before $at (0 when $at is before the second occurrence). */
function scheduleSlotIndex(DateTimeImmutable $start, string $rule, DateTimeImmutable $at): int
{
    if ($at <= $start) {
        return 0;
    }
    $days = intdiv($at->getTimestamp() - $start->getTimestamp(), 86400);
    $months = ((int)$at->format('Y') - (int)$start->format('Y')) * 12 + (int)$at->format('n') - (int)$start->format('n');
    $index = max(0, match ($rule) {
        'weekdays' => intdiv($days * 5, 7),
        'weekly' => intdiv($days, 7),
        'monthly' => $months,
        'yearly' => intdiv($months, 12),
        default => $days,
    });
    // The estimate can be a step off (month lengths, weekends): settle on the exact slot.
    while ($index > 0 && scheduleOccurrence($start, $rule, $index) > $at) {
        $index--;
    }
    while (scheduleOccurrence($start, $rule, $index + 1) <= $at) {
        $index++;
    }
    return $index;
}

/** The end of the last day a series is kept created to: two months of daily events, years of birthdays. */
/** How far ahead a series is kept filled, and how far back a series that ran out may still resume. */
function scheduleSeriesSpan(string $rule): string
{
    return match ($rule) {
        'daily', 'weekdays' => '60 days',
        'weekly' => '26 weeks',
        'monthly' => '12 months',
        default => '5 years',
    };
}

function scheduleSeriesHorizon(string $rule, DateTimeImmutable $from): DateTimeImmutable
{
    return $from->modify('+' . scheduleSeriesSpan($rule))->setTime(23, 59, 59);
}

/** Clears every tick, so each occurrence of a repeating event starts with its checklist open. */
function scheduleUntickChecklist(?string $notes): ?string
{
    if ($notes === null || $notes === '') {
        return $notes;
    }
    $lines = explode("\n", $notes);
    foreach ($lines as $index => $line) {
        if (preg_match(SCHEDULE_TASK_PATTERN, $line, $match)) {
            $lines[$index] = $match[1] . ' ' . $match[3];
        }
    }
    return implode("\n", $lines);
}

function scheduleHasReminderSent(PDO $db): bool
{
    static $known = null;
    return $known ??= (bool)$db->query("SHOW COLUMNS FROM events LIKE 'reminder_sent_at'")->fetch();
}

/**
 * Creates the occurrences of a series planned after $after (exclusive) and up to $until (inclusive),
 * copying the original event as stored. Days in $skipDates (Y-m-d => true) are left out.
 * Runs inside the caller's transaction, with the original event locked. Returns how many were created.
 */
function scheduleAddOccurrences(
    PDO $db,
    array $original,
    DateTimeImmutable $after,
    DateTimeImmutable $until,
    array $skipDates = [],
    int $limit = SCHEDULE_SERIES_BATCH
): int {
    $rule = scheduleRule($original);
    if (!scheduleRepeats($rule) || $limit < 1) {
        return 0;
    }
    $start = new DateTimeImmutable($original['recurrence_slot'] ?: $original['starts_at']);
    $length = $original['ends_at'] ? strtotime($original['ends_at']) - strtotime($original['starts_at']) : null;
    $row = [
        'family_id' => $original['family_id'], 'user_id' => $original['user_id'],
        'created_by' => $original['created_by'] ?: $original['user_id'], 'assigned_to' => $original['assigned_to'],
        'kind' => $original['kind'], 'title' => $original['title'],
        'notes' => scheduleUntickChecklist($original['notes'] ?? $original['description'] ?? null),
        'location' => $original['location'], 'all_day' => (int)$original['all_day'], 'color' => $original['color'],
        'priority' => $original['priority'] ?: 'medium', 'reminder_minutes' => $original['reminder_minutes'],
        'focus_mode' => (int)$original['focus_mode'], 'status' => 'pending', 'actual_start' => null,
        'recurrence_rule' => $rule, 'recurrence_parent_id' => $original['id'],
        'starts_at' => null, 'ends_at' => null, 'recurrence_slot' => null,
    ];
    $columns = implode(', ', array_keys($row));
    $insert = $db->prepare("INSERT INTO events ($columns) VALUES (" . implode(',', array_fill(0, count($row), '?')) . ')');
    $created = 0;
    for ($index = scheduleSlotIndex($start, $rule, max($after, $start)) + 1; $created < $limit; $index++) {
        $slot = scheduleOccurrence($start, $rule, $index);
        if ($slot > $until) {
            break;
        }
        if ($slot <= $after || isset($skipDates[$slot->format('Y-m-d')])) {
            continue;
        }
        $row['starts_at'] = $slot->format('Y-m-d H:i:s');
        $row['ends_at'] = $length === null ? null : $slot->modify("+$length seconds")->format('Y-m-d H:i:s');
        $insert->execute(array_values($row));
        $created++;
    }
    return $created;
}

/**
 * Keeps each live repeating series created up to its rolling horizon, and up to $until (at most a year
 * ahead) when someone looks further ahead. Pass no family to do this for every family.
 * A series is live while it has an upcoming occurrence that was not deleted, or when it ran out within
 * its span (scheduleSeriesSpan) with its last occurrence still there; it then continues from today.
 * A series ended with "this and later", or whose last occurrences were deleted, stays ended.
 * Deleted occurrences and past days are never created again.
 * Must run outside a transaction; each series is extended in its own short one. Returns the number created.
 */
function scheduleExtendSeries(PDO $db, ?int $familyId = null, ?DateTimeImmutable $until = null): int
{
    if ($db->inTransaction()) {
        throw new LogicException('Extend repeating events outside a transaction.');
    }
    $today = new DateTimeImmutable('today');
    $farthest = $today->modify('+366 days');
    $until = $until ? min($until, $farthest) : $today;
    $rule = "COALESCE(NULLIF(p.recurrence_rule, ''), p.repeat_rule)";
    $childRule = "COALESCE(NULLIF(c.recurrence_rule, ''), c.repeat_rule)";
    $family = $familyId === null ? '' : 'AND p.family_id = ?';
    $series = $db->prepare("
        SELECT p.id, p.family_id, p.status, p.starts_at, p.recurrence_slot, $rule AS rule,
            (SELECT MAX(COALESCE(c.recurrence_slot, c.starts_at)) FROM events c
                WHERE c.recurrence_parent_id = p.id AND c.family_id = p.family_id AND $childRule = $rule) AS last_slot,
            (SELECT MAX(c.starts_at) FROM events c
                WHERE c.recurrence_parent_id = p.id AND c.family_id = p.family_id AND $childRule = $rule
                    AND c.status <> 'cancelled') AS last_open,
            (SELECT MAX(COALESCE(c.recurrence_slot, c.starts_at)) FROM events c
                WHERE c.recurrence_parent_id = p.id AND c.family_id = p.family_id AND $childRule = $rule
                    AND c.status <> 'cancelled') AS last_open_slot
        FROM events p
        WHERE p.recurrence_parent_id IS NULL $family AND $rule IN ('daily', 'weekdays', 'weekly', 'monthly', 'yearly')
    ");
    $series->execute($familyId === null ? [] : [$familyId]);
    $lock = $db->prepare('SELECT * FROM events WHERE id = ? AND family_id = ? FOR UPDATE');
    $lastSlotQuery = $db->prepare("SELECT MAX(COALESCE(recurrence_slot, starts_at)) FROM events
        WHERE recurrence_parent_id = ? AND family_id = ? AND COALESCE(NULLIF(recurrence_rule, ''), repeat_rule) = ? FOR UPDATE");
    $todayText = $today->format('Y-m-d H:i:s');
    $created = 0;
    foreach ($series->fetchAll() as $item) {
        $anchor = $item['recurrence_slot'] ?: $item['starts_at'];
        $open = $item['status'] !== 'cancelled';
        $upcoming = max((string)$item['last_open'], $open ? $item['starts_at'] : '');
        if ($created >= SCHEDULE_SERIES_REQUEST_LIMIT) {
            break;
        }
        if ($upcoming < $todayText) {
            // It ran out: earlier versions stopped every series after ten occurrences. It resumes from today when it
            // ran out recently, unless its last occurrences were deleted, which is how a family ends a series.
            $lastOpen = max((string)$item['last_open_slot'], $open ? $anchor : '');
            $lastSlot = max((string)$item['last_slot'], $anchor);
            $since = $today->modify('-' . scheduleSeriesSpan($item['rule']))->format('Y-m-d H:i:s');
            if ($lastOpen === '' || $lastOpen < $lastSlot || $lastOpen < $since) {
                continue;
            }
        }
        $from = max($today, new DateTimeImmutable(substr($anchor, 0, 10)));
        $target = max(scheduleSeriesHorizon($item['rule'], $from), $until);
        $start = new DateTimeImmutable($anchor);
        $last = new DateTimeImmutable(max($anchor, (string)$item['last_slot']));
        if (scheduleOccurrence($start, $item['rule'], scheduleSlotIndex($start, $item['rule'], $last) + 1) > $target) {
            continue;
        }
        $db->beginTransaction();
        try {
            $lock->execute([$item['id'], $item['family_id']]);
            $original = $lock->fetch();
            if ($original && scheduleRule($original) === $item['rule']) {
                $lastSlotQuery->execute([$original['id'], $original['family_id'], $item['rule']]);
                $after = max(new DateTimeImmutable((string)($lastSlotQuery->fetchColumn() ?: $anchor)), $today->modify('-1 second'));
                $created += scheduleAddOccurrences($db, $original, $after, $target, [],
                    min(SCHEDULE_SERIES_BATCH, SCHEDULE_SERIES_REQUEST_LIMIT - $created));
            }
            $db->commit();
        } catch (Throwable $error) {
            $db->rollBack();
            throw $error;
        }
    }
    return $created;
}

/** For pages: a failure to extend is logged and the page still shows what is there. */
function scheduleExtendSeriesQuietly(PDO $db, int $familyId, ?DateTimeImmutable $until = null): void
{
    try {
        scheduleExtendSeries($db, $familyId, $until);
    } catch (Throwable $error) {
        error_log('Schedule could not extend repeating events: ' . $error->getMessage());
    }
}
