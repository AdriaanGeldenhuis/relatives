<?php
declare(strict_types=1);

require_once __DIR__ . '/../series.php';

function schedulePost(string $key, string $fallback = ''): string
{
    $value = $_POST[$key] ?? $fallback;
    if (!is_string($value)) {
        throw new DomainException('Invalid schedule details.');
    }
    return $value;
}

function scheduleNumber(string $key, int $min, int $max): int
{
    $value = schedulePost($key);
    if ($value === '' && $min === 0) {
        return 0;
    }
    $number = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]);
    if ($number === false) {
        throw new DomainException('Enter a valid ' . str_replace('_', ' ', $key) . '.');
    }
    return $number;
}

function scheduleEventId(): int
{
    return scheduleNumber('event_id', 1, PHP_INT_MAX);
}

function scheduleEventIds(): array
{
    $ids = json_decode(schedulePost('event_ids', '[]'), true);
    if (!is_array($ids) || !array_is_list($ids) || !$ids || count($ids) > 500) {
        throw new DomainException('Select between 1 and 500 events.');
    }
    $ids = array_map('eventNoteId', $ids);
    if (in_array(null, $ids, true)) {
        throw new DomainException('Invalid event selection.');
    }
    return array_values(array_unique($ids));
}

/**
 * Reads a move: event_ids with the day to start on (date) or a number of days (days),
 * or shifts, a list of {id, days} as a move returns it (to undo that move).
 */
function scheduleMoves(): array
{
    $shifts = schedulePost('shifts');
    if ($shifts !== '') {
        $list = json_decode($shifts, true);
        if (!is_array($list) || !array_is_list($list) || !$list || count($list) > 500) {
            throw new DomainException('Select between 1 and 500 events.');
        }
        return array_map(static function (mixed $item): array {
            $id = is_array($item) ? eventNoteId($item['id'] ?? null) : null;
            $days = is_array($item) ? filter_var($item['days'] ?? null, FILTER_VALIDATE_INT,
                ['options' => ['min_range' => -3660, 'max_range' => 3660]]) : false;
            if (!$id || $days === false) {
                throw new DomainException('Invalid event selection.');
            }
            return [$id, $days];
        }, $list);
    }
    $ids = scheduleEventIds();
    if (schedulePost('date') !== '') {
        $date = scheduleDate(schedulePost('date'));
        if (!$date) {
            throw new DomainException('Choose a valid date.');
        }
        return array_map(static fn(int $id): array => [$id, $date], $ids);
    }
    $days = filter_var(schedulePost('days'), FILTER_VALIDATE_INT, ['options' => ['min_range' => -3660, 'max_range' => 3660]]);
    if ($days === false) {
        throw new DomainException('Choose a day to move to.');
    }
    return array_map(static fn(int $id): array => [$id, $days], $ids);
}

function scheduleRange(string $defaultStart, string $defaultEnd, int $maxDays): array
{
    $from = scheduleDate($_GET['start_date'] ?? date('Y-m-d', strtotime($defaultStart)));
    $to = scheduleDate($_GET['end_date'] ?? date('Y-m-d', strtotime($defaultEnd)));
    if (!$from || !$to || $to < $from || $from->diff($to)->days >= $maxDays) {
        throw new DomainException('Pick a valid date range.');
    }
    return [$from, $to->modify('+1 day')];
}

function scheduleKind(string $kind): string
{
    if (!isset(scheduleTypes()[$kind])) {
        throw new DomainException('Choose a valid event type.');
    }
    return $kind;
}

function scheduleAssignee(PDO $db, int $familyId, string $value, bool $allowInactive = false): ?int
{
    if ($value === '') {
        return null;
    }
    $member = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $active = $allowInactive ? '' : " AND status = 'active'";
    $stmt = $db->prepare("SELECT id FROM users WHERE id = ? AND family_id = ?" . $active);
    if ($member === false || !$stmt->execute([$member, $familyId]) || !$stmt->fetchColumn()) {
        throw new DomainException('Choose an active member of your family.');
    }
    return $member;
}

/**
 * Ticks or clears one checklist step. The line number and the step text must still match,
 * so a tick never lands on a different step after someone else edited the checklist.
 */
function scheduleSetChecklistItem(string $notes, int $line, string $text, bool $done): string
{
    $lines = explode("\n", str_replace(["\r\n", "\r"], "\n", $notes));
    $matching = static function (int $index) use ($lines, $text): ?array {
        return isset($lines[$index]) && preg_match(SCHEDULE_TASK_PATTERN, $lines[$index], $match)
            && ($match[4] ?? '') === $text ? $match : null;
    };
    $target = $text !== '' && $matching($line) ? $line : null;
    if ($target === null && $text !== '') {
        // The step moved: accept it only when exactly one line still holds the same text.
        $candidates = array_values(array_filter(array_keys($lines), static fn(int $index): bool => $matching($index) !== null));
        $target = count($candidates) === 1 ? $candidates[0] : null;
    }
    if ($target === null) {
        throw new DomainException('This checklist changed. Open the event again to see the latest steps.');
    }
    $match = $matching($target);
    $lines[$target] = $match[1] . ($done ? 'x' : ' ') . $match[3];
    return implode("\n", $lines);
}

/** Puts back the ticks an occurrence already had, for steps whose text is unchanged. */
function scheduleKeepTicks(?string $notes, ?string $previous): ?string
{
    $ticked = [];
    foreach (scheduleChecklist($previous)['items'] as $item) {
        if ($item['done']) $ticked[$item['raw']] = true;
    }
    if (!$ticked || $notes === null || $notes === '') {
        return $notes;
    }
    $lines = explode("\n", $notes);
    foreach ($lines as $index => $line) {
        if (preg_match(SCHEDULE_TASK_PATTERN, $line, $match) && isset($ticked[$match[4] ?? ''])) {
            $lines[$index] = $match[1] . 'x' . $match[3];
        }
    }
    return implode("\n", $lines);
}

function scheduleLockEvent(PDO $db, int $familyId, int $id): array
{
    $stmt = $db->prepare("SELECT * FROM events WHERE family_id = ? AND id = ? AND status != 'cancelled' FOR UPDATE");
    $stmt->execute([$familyId, $id]);
    $event = $stmt->fetch();
    if (!$event) {
        throw new DomainException('This event is no longer available.');
    }
    return $event;
}

function scheduleLockFocusUser(PDO $db, int $userId, int $familyId): void
{
    $stmt = $db->prepare('SELECT id FROM users WHERE id = ? AND family_id = ? FOR UPDATE');
    $stmt->execute([$userId, $familyId]);
    $stmt->fetchColumn();
    $stmt = $db->prepare("SELECT id FROM events WHERE user_id = ? AND family_id = ? AND status = 'in_progress' AND focus_mode = 1 FOR UPDATE");
    $stmt->execute([$userId, $familyId]);
    if ($stmt->fetchColumn()) {
        throw new DomainException('Finish your current focus session first.');
    }
}

function scheduleFields(PDO $db, int $userId, int $familyId, ?array $original): array
{
    $title = trim(schedulePost('title'));
    $notes = str_replace(["\r\n", "\r"], "\n", schedulePost('notes', $original['notes'] ?? $original['description'] ?? ''));
    $location = trim(schedulePost('location', $original['location'] ?? ''));
    if ($title === '' || !preg_match('/^.{1,200}$/usD', $title)) {
        throw new DomainException('Enter a title of up to 200 characters.');
    }
    if (strlen($notes) > 65535 || !preg_match('//u', $notes)) {
        throw new DomainException('Shorten the notes before saving.');
    }
    if (!preg_match('/^.{0,200}$/usD', $location)) {
        throw new DomainException('Enter a location of up to 200 characters.');
    }
    if (($original['status'] ?? null) === 'in_progress' && $original['focus_mode']) {
        throw new DomainException('Finish the focus session before editing it.');
    }

    $allDay = (bool)scheduleNumber('all_day', 0, 1);
    $focus = (bool)scheduleNumber('focus_mode', 0, 1);
    $duration = scheduleNumber('focus_duration', 0, 120);
    $day = scheduleDate(schedulePost('date', date('Y-m-d')));
    $endDate = scheduleDate(schedulePost('end_date', schedulePost('date', date('Y-m-d'))));
    if ($duration) {
        if ($original || $duration < 5 || schedulePost('assigned_to') !== '' || schedulePost('repeat_rule') !== '') {
            throw new DomainException('Start a one-time focus session of at least five minutes for yourself.');
        }
        scheduleLockFocusUser($db, $userId, $familyId);
        $start = new DateTimeImmutable();
        $end = $start->modify("+$duration minutes");
        $allDay = false;
        $focus = true;
    } elseif (!$day || !$endDate || $endDate < $day) {
        throw new DomainException('End date must be on or after the start date.');
    } elseif ($allDay) {
        $start = $day;
        $end = $endDate->modify('+1 day');
        $focus = false;
    } else {
        $pattern = '/^(?:[01]\d|2[0-3]):[0-5]\d$/D';
        $startTime = schedulePost('start_time');
        $endTime = schedulePost('end_time');
        if (!preg_match($pattern, $startTime) || !preg_match($pattern, $endTime)) {
            throw new DomainException('Enter a valid start and end time.');
        }
        $start = new DateTimeImmutable($day->format('Y-m-d') . ' ' . $startTime);
        $end = new DateTimeImmutable($endDate->format('Y-m-d') . ' ' . $endTime);
        // A title edit can preserve a legacy point event or a range that spans less than a minute.
        $sameShortRange = $original && $end == $start
            && substr($original['starts_at'], 0, 16) === $start->format('Y-m-d H:i')
            && substr($original['ends_at'] ?: $original['starts_at'], 0, 16) === $end->format('Y-m-d H:i');
        if ($end <= $start && !$sameShortRange) {
            throw new DomainException('End time must be after the start time.');
        }
        if ($original && substr($original['starts_at'], 0, 16) === $start->format('Y-m-d H:i')) {
            $start = new DateTimeImmutable($original['starts_at']);
        }
        if ($sameShortRange) {
            $end = $original['ends_at'] ? new DateTimeImmutable($original['ends_at']) : null;
        } elseif (!empty($original['ends_at']) && substr($original['ends_at'], 0, 16) === $end->format('Y-m-d H:i')) {
            $end = new DateTimeImmutable($original['ends_at']);
        }
        if ($end && $end < $start && !$sameShortRange) {
            throw new DomainException('End time must be after the start time.');
        }
    }

    $inputKind = schedulePost('kind', $original['kind'] ?? 'todo');
    $kind = $inputKind === ($original['kind'] ?? null) ? $inputKind : scheduleKind($inputKind);
    $priority = schedulePost('priority', $original['priority'] ?? 'medium');
    if (!in_array($priority, ['low', 'medium', 'high', 'urgent'], true)) {
        throw new DomainException('Choose a valid priority.');
    }
    $color = schedulePost('color', $original['color'] ?? scheduleTypes()[$kind]['color'] ?? scheduleTypes()['other']['color']);
    if (!preg_match('/^#[0-9a-f]{6}$/iD', $color)) {
        throw new DomainException('Choose a valid color.');
    }
    $oldRule = scheduleRule($original);
    $rule = !empty($original['recurrence_parent_id']) ? $oldRule : schedulePost('repeat_rule');
    if ($rule !== $oldRule && $rule !== '' && !in_array($rule, SCHEDULE_REPEAT_RULES, true)) {
        throw new DomainException('Choose a valid repeat interval.');
    }
    $previousAssignee = (string)($original['assigned_to'] ?? '');
    $inputAssignee = schedulePost('assigned_to', $previousAssignee);
    $assignee = scheduleAssignee($db, $familyId, $inputAssignee, $inputAssignee === $previousAssignee);
    $responsible = $assignee ?: (int)(($original['created_by'] ?? null) ?: ($original['user_id'] ?? $userId));
    return [
        'user_id' => $responsible,
        'assigned_to' => $assignee,
        'title' => $title,
        'kind' => $kind,
        'notes' => $notes === '' && ($original['description'] ?? '') === '' ? null : $notes,
        'location' => $location === '' ? null : $location,
        'starts_at' => $start->format('Y-m-d H:i:s'),
        'ends_at' => $end?->format('Y-m-d H:i:s'),
        'all_day' => (int)$allDay,
        'color' => $color,
        'priority' => $priority,
        'reminder_minutes' => scheduleNumber('reminder_minutes', 0, 1440) ?: null,
        'recurrence_rule' => $rule ?: null,
        'focus_mode' => (int)$focus,
        'actual_start' => $duration ? $start->format('Y-m-d H:i:s') : null
    ];
}

function scheduleSaveEvent(
    PDO $db,
    int $familyId,
    int $userId,
    ?int $eventId = null,
    string $version = '',
    int $noteId = 0,
    bool $calendar = false
): array {
    $db->beginTransaction();
    try {
        $original = $eventId ? scheduleLockEvent($db, $familyId, $eventId) : null;
        if ($original && $version !== '' && !hash_equals(scheduleEventVersion($original), $version)) {
            throw new DomainException('This event changed since you opened it. Copy your edits before reopening the event.', 409);
        }
        $event = scheduleFields($db, $userId, $familyId, $original);
        $eventId = scheduleWriteEvent($db, $familyId, $userId, $event, $original);
        if ($noteId) {
            eventNoteUpdateLink($db, $familyId, $eventId, $noteId, true);
        }
        $stmt = $db->prepare('SELECT * FROM events WHERE id = ? AND family_id = ?');
        $stmt->execute([$eventId, $familyId]);
        $saved = $stmt->fetch();
        if (!$saved) {
            throw new RuntimeException('The saved event could not be retrieved.');
        }
        if (!$original || ($calendar && ($original['title'] !== $saved['title']
            || $original['starts_at'] !== $saved['starts_at'] || $original['ends_at'] !== $saved['ends_at']))) {
            require_once __DIR__ . '/../../core/NotificationTriggers.php';
            $triggers = new NotificationTriggers($db);
            if ($original) {
                $triggers->onEventUpdated($eventId, $userId, $familyId, $event['title'], 'Event details changed');
            } elseif ($calendar) {
                $triggers->onEventCreated($eventId, $userId, $familyId, $event['title'], $event['starts_at']);
            } else {
                $triggers->onScheduleTaskCreated($eventId, $userId, $familyId, $event['title'],
                    date('j M Y \a\t H:i', strtotime($event['starts_at'])));
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    return $saved;
}

function scheduleWriteEvent(PDO $db, int $familyId, int $userId, array $event, ?array $original): int
{
    $actualStart = $event['actual_start'];
    unset($event['actual_start']);
    $hasSent = scheduleHasReminderSent($db);
    if (!$original) {
        $fields = ['family_id' => $familyId, 'created_by' => $userId] + $event + [
            'status' => $actualStart ? 'in_progress' : 'pending', 'actual_start' => $actualStart, 'recurrence_parent_id' => null,
        ];
        $columns = implode(', ', array_keys($fields));
        $db->prepare("INSERT INTO events ($columns) VALUES (" . implode(',', array_fill(0, count($fields), '?')) . ')')
            ->execute(array_values($fields));
        $id = (int)$db->lastInsertId();
    } else {
        $id = (int)$original['id'];
        if ($original['recurrence_parent_id'] && !$original['recurrence_slot'] && $event['starts_at'] !== $original['starts_at']) {
            // An occurrence moved in the editor keeps the slot it was planned for.
            $event['recurrence_slot'] = $original['starts_at'];
        }
        scheduleUpdateRow($db, $familyId, $id, $event, $original, $hasSent);
    }

    // An occurrence changes on its own; the original event carries the series.
    $oldRule = scheduleRule($original);
    $rule = (string)($event['recurrence_rule'] ?? '');
    if (!empty($original['recurrence_parent_id']) || (!scheduleRepeats($oldRule) && !scheduleRepeats($rule))) {
        return $id;
    }
    $stmt = $db->prepare('SELECT * FROM events WHERE family_id = ? AND recurrence_parent_id = ? ORDER BY starts_at, id FOR UPDATE');
    $stmt->execute([$familyId, $id]);
    $children = $stmt->fetchAll();
    if ($rule === $oldRule && $children) {
        scheduleUpdateSeries($db, $familyId, $original, $event, $children, $hasSent);
        return $id;
    }

    // A new series or a new repeat rule: the upcoming open occurrences are created again.
    $now = date('Y-m-d H:i:s');
    $keep = [];
    $cancel = $db->prepare("UPDATE events SET status = 'cancelled' WHERE family_id = ? AND id = ?");
    foreach ($children as $child) {
        if ($child['status'] === 'pending' && $child['starts_at'] >= $now) {
            $cancel->execute([$familyId, $child['id']]);
        } elseif ($child['status'] === 'done' || $child['status'] === 'in_progress') {
            $keep[substr($child['starts_at'], 0, 10)] = true;
        }
    }
    if (!scheduleRepeats($rule)) {
        return $id;
    }
    if (!empty($original['recurrence_slot'])) {
        // The new series starts from the event's own time.
        $db->prepare('UPDATE events SET recurrence_slot = NULL WHERE id = ? AND family_id = ?')->execute([$id, $familyId]);
    }
    $stmt = $db->prepare('SELECT * FROM events WHERE id = ? AND family_id = ?');
    $stmt->execute([$id, $familyId]);
    $saved = $stmt->fetch();
    $today = new DateTimeImmutable('today');
    // An edit adds only upcoming occurrences; a new event dated in the past also gets the past month's.
    $after = $original ? new DateTimeImmutable($now) : $today->modify('-31 days -1 second');
    $firstDay = new DateTimeImmutable(substr($saved['starts_at'], 0, 10));
    scheduleAddOccurrences($db, $saved, $after, scheduleSeriesHorizon($rule, max($today, $firstDay)), $keep);
    return $id;
}

/**
 * The original event of a series changed and kept its repeat rule: its upcoming open occurrences take
 * the change. A new time moves each occurrence to its matching slot, while one moved on its own keeps
 * its time. Ticks stay on each occurrence; new or changed checklist steps arrive unticked.
 */
function scheduleUpdateSeries(PDO $db, int $familyId, array $original, array $event, array $children, bool $hasSent): void
{
    $rule = $event['recurrence_rule'];
    $oldStart = new DateTimeImmutable($original['recurrence_slot'] ?: $original['starts_at']);
    $shift = strtotime($event['starts_at']) - strtotime($original['starts_at']);
    $newStart = $oldStart->modify(sprintf('%+d seconds', $shift));
    if ($original['recurrence_slot'] && $shift) {
        $db->prepare('UPDATE events SET recurrence_slot = ? WHERE id = ? AND family_id = ?')
            ->execute([$newStart->format('Y-m-d H:i:s'), $original['id'], $familyId]);
    }
    $length = $event['ends_at'] ? strtotime($event['ends_at']) - strtotime($event['starts_at']) : null;
    $changes = array_diff_assoc($event, $original);
    if (array_key_exists('notes', $changes)) {
        $openNotes = scheduleUntickChecklist($event['notes'] ?? null);
        if ($openNotes === scheduleUntickChecklist($original['notes'] ?? null)) {
            unset($changes['notes']);
        } else {
            $changes['notes'] = $openNotes;
        }
    }
    $retime = array_key_exists('starts_at', $changes) || array_key_exists('ends_at', $changes);
    unset($changes['starts_at'], $changes['ends_at']);
    $now = date('Y-m-d H:i:s');
    foreach ($children as $child) {
        if ($child['status'] !== 'pending' || $child['starts_at'] < $now || scheduleRule($child) !== $rule) {
            continue;
        }
        $update = $changes;
        if (array_key_exists('notes', $update)) {
            $update['notes'] = scheduleKeepTicks($update['notes'], $child['notes'] ?? null);
        }
        if ($retime) {
            $slot = new DateTimeImmutable($child['recurrence_slot'] ?: $child['starts_at']);
            $index = scheduleSlotIndex($oldStart, $rule, $slot);
            if ($index > 0 && scheduleOccurrence($oldStart, $rule, $index) == $slot) {
                $newSlot = scheduleOccurrence($newStart, $rule, $index);
                if ($child['recurrence_slot']) {
                    $update['recurrence_slot'] = $newSlot->format('Y-m-d H:i:s');
                }
                if (!$child['recurrence_slot'] || $child['recurrence_slot'] === $child['starts_at']) {
                    $update['starts_at'] = $newSlot->format('Y-m-d H:i:s');
                    $update['ends_at'] = $length === null ? null : $newSlot->modify("+$length seconds")->format('Y-m-d H:i:s');
                }
            }
        }
        if ($update) {
            scheduleUpdateRow($db, $familyId, (int)$child['id'], $update, $child, $hasSent);
        }
    }
}

/**
 * Moves events by whole days, keeping their time of day and length. Each move is [id, days] or
 * [id, DateTimeImmutable] for the day the event should start on. An occurrence of a repeating event
 * moves on its own and keeps the slot it was planned for, so its series neither creates it again nor
 * skips it. Returns what moved, as ['id', 'days', 'date']; moving each back by its days undoes it.
 */
function scheduleMoveEvents(PDO $db, int $familyId, array $moves): array
{
    $lock = $db->prepare("SELECT * FROM events WHERE family_id = ? AND id = ? AND status != 'cancelled' FOR UPDATE");
    $moved = [];
    $found = 0;
    $running = 0;
    // Lowest id first: an original event is always locked before its occurrences.
    usort($moves, static fn(array $a, array $b): int => $a[0] <=> $b[0]);
    $db->beginTransaction();
    try {
        foreach ($moves as [$id, $target]) {
            $lock->execute([$familyId, $id]);
            $event = $lock->fetch();
            if (!$event) {
                continue;
            }
            $found++;
            if ($event['status'] === 'in_progress' && $event['focus_mode']) {
                $running++;
                continue;
            }
            $days = is_int($target) ? $target
                : (int)(new DateTimeImmutable(substr($event['starts_at'], 0, 10)))->diff($target)->format('%r%a');
            if ($days === 0) {
                continue;
            }
            $start = (new DateTimeImmutable($event['starts_at']))->modify(sprintf('%+d days', $days));
            $end = $event['ends_at'] ? (new DateTimeImmutable($event['ends_at']))->modify(sprintf('%+d days', $days)) : null;
            if ((int)$start->format('Y') < 1000 || (int)($end ?? $start)->format('Y') > 9998) {
                throw new DomainException('Choose a date between the years 1000 and 9998.');
            }
            $changes = ['starts_at' => $start->format('Y-m-d H:i:s'), 'ends_at' => $end?->format('Y-m-d H:i:s')];
            if ($event['recurrence_parent_id'] || scheduleRepeats(scheduleRule($event))) {
                $changes['recurrence_slot'] = $event['recurrence_slot'] ?: $event['starts_at'];
            }
            scheduleUpdateRow($db, $familyId, (int)$event['id'], $changes, $event, scheduleHasReminderSent($db));
            $moved[] = ['id' => (string)$event['id'], 'days' => $days, 'date' => $start->format('Y-m-d')];
        }
        if (!$found) {
            throw new DomainException(count($moves) === 1 ? 'This event is no longer available.' : 'These events are no longer available.');
        }
        if (!$moved && $running) {
            throw new DomainException('Finish the focus session before moving it.');
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    return $moved;
}

/**
 * Deletes an event and every later open occurrence of its repeating series, and ends the series there,
 * so no more occurrences are created. Completed occurrences stay as a record. Returns how many were deleted.
 */
function scheduleDeleteFollowing(PDO $db, int $familyId, int $id): int
{
    $db->beginTransaction();
    try {
        // The series' original event is locked before its occurrences, as when a series is extended or edited.
        $parent = $db->prepare('SELECT recurrence_parent_id FROM events WHERE id = ? AND family_id = ?');
        $parent->execute([$id, $familyId]);
        if ($parentId = (int)$parent->fetchColumn()) {
            $db->prepare('SELECT id FROM events WHERE id = ? AND family_id = ? FOR UPDATE')->execute([$parentId, $familyId]);
        }
        $event = scheduleLockEvent($db, $familyId, $id);
        if ($event['status'] === 'in_progress' && $event['focus_mode']) {
            throw new DomainException('This event is unavailable or has an active focus session.');
        }
        $seriesId = (int)($event['recurrence_parent_id'] ?: $event['id']);
        $stmt = $db->prepare("UPDATE events SET status = 'cancelled' WHERE family_id = ? AND id = ?");
        $stmt->execute([$familyId, $id]);
        $count = $stmt->rowCount();
        $stmt = $db->prepare("UPDATE events SET status = 'cancelled' WHERE family_id = ? AND recurrence_parent_id = ?
            AND id <> ? AND status = 'pending' AND COALESCE(recurrence_slot, starts_at) >= ?");
        $stmt->execute([$familyId, $seriesId, $id, $event['recurrence_slot'] ?: $event['starts_at']]);
        $count += $stmt->rowCount();
        $db->prepare('UPDATE events SET recurrence_rule = NULL, repeat_rule = NULL WHERE id = ? AND family_id = ?')
            ->execute([$seriesId, $familyId]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    return $count;
}

/** Up to three other open, timed events of the same person that overlap a saved event. */
function scheduleOverlaps(PDO $db, int $familyId, array $event): array
{
    if ((int)$event['all_day'] || !$event['ends_at'] || $event['ends_at'] <= $event['starts_at']
        || $event['status'] !== 'pending' || $event['kind'] === 'break') {
        return [];
    }
    $stmt = $db->prepare("SELECT id, title, starts_at, ends_at FROM events
        WHERE family_id = ? AND user_id = ? AND id <> ? AND status IN ('pending', 'in_progress')
            AND all_day = 0 AND kind <> 'break' AND ends_at IS NOT NULL AND starts_at < ? AND ends_at > ?
        ORDER BY starts_at, id LIMIT 3");
    $stmt->execute([$familyId, $event['user_id'], $event['id'], $event['ends_at'], $event['starts_at']]);
    return array_map(static fn(array $row): array => [
        'id' => (string)$row['id'], 'title' => $row['title'], 'starts_at' => $row['starts_at'], 'ends_at' => $row['ends_at'],
    ], $stmt->fetchAll());
}

function scheduleUpdateRow(PDO $db, int $familyId, int $id, array $event, array $original, bool $hasSent): void
{
    $set = implode(', ', array_map(static fn($field) => "$field = ?", array_keys($event)));
    $changedReminder = false;
    foreach (['starts_at', 'reminder_minutes', 'assigned_to'] as $key) {
        if (array_key_exists($key, $event) && (string)$event[$key] !== (string)$original[$key]) {
            $changedReminder = true;
        }
    }
    $reset = $hasSent && $changedReminder ? ', reminder_sent_at = NULL' : '';
    // A saved repeat rule replaces the legacy column; other changes leave it alone.
    $legacyRule = array_key_exists('recurrence_rule', $event) ? ', repeat_rule = NULL' : '';
    $db->prepare("UPDATE events SET $set $legacyRule $reset WHERE id = ? AND family_id = ?")
        ->execute([...array_values($event), $id, $familyId]);
}
