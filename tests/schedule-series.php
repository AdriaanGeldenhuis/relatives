<?php
declare(strict_types=1);

// Repeating events, moves and deletes in Schedule (schedule/series.php, schedule/api/write.php).
// Run against an empty, disposable MariaDB/MySQL database named relatives_schedule_test.
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}
$dsn = getenv('RELATIVES_SCHEDULE_TEST_DSN');
if (!$dsn || !preg_match('/(?:^|;)dbname=relatives_schedule_test(?:;|$)/', $dsn)) {
    throw new RuntimeException('Set RELATIVES_SCHEDULE_TEST_DSN for an empty relatives_schedule_test database.');
}
date_default_timezone_set('Africa/Johannesburg');
$db = new PDO($dsn, getenv('RELATIVES_SCHEDULE_TEST_USER') ?: 'root', getenv('RELATIVES_SCHEDULE_TEST_PASSWORD') ?: '', [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_EMULATE_PREPARES => false,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$db->exec("SET time_zone = '+02:00'");
$root = __DIR__ . '/..';

// The events table as production has it before migrations/schedule-series-v1.sql.
$db->exec("CREATE TABLE users (
    id BIGINT UNSIGNED PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, full_name VARCHAR(100),
    status VARCHAR(16) NOT NULL DEFAULT 'active'
) ENGINE=InnoDB");
$db->exec("CREATE TABLE events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED DEFAULT NULL,
    created_by INT DEFAULT NULL, assigned_to INT DEFAULT NULL, kind VARCHAR(20) DEFAULT 'event', title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT NULL, notes TEXT DEFAULT NULL, location VARCHAR(200) DEFAULT NULL, starts_at DATETIME NOT NULL,
    ends_at DATETIME DEFAULT NULL, timezone VARCHAR(50) DEFAULT 'Africa/Johannesburg', all_day TINYINT(1) DEFAULT 0,
    color CHAR(7) DEFAULT '#3498db', priority ENUM('low','medium','high','urgent') DEFAULT 'medium',
    status VARCHAR(20) DEFAULT 'pending', recurrence_rule VARCHAR(50) DEFAULT NULL, recurrence_parent_id INT DEFAULT NULL,
    focus_mode TINYINT(1) DEFAULT 0, actual_start DATETIME DEFAULT NULL, actual_end DATETIME DEFAULT NULL,
    productivity_rating TINYINT DEFAULT NULL, pomodoro_count INT DEFAULT 0, reminder_minutes INT DEFAULT NULL,
    reminder_sent_at DATETIME DEFAULT NULL, repeat_rule VARCHAR(100) DEFAULT NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_recurrence_parent (recurrence_parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
// The migration must be safe to apply twice.
$db->exec(file_get_contents("$root/migrations/schedule-series-v1.sql"));
$db->exec(file_get_contents("$root/migrations/schedule-series-v1.sql"));
$db->exec("INSERT INTO users (id, family_id, full_name) VALUES (1, 1, 'Alex'), (2, 1, 'Sam'), (3, 2, 'Other')");

require_once "$root/core/EventNoteLinks.php";
require_once "$root/schedule/planner.php";
require_once "$root/schedule/api/write.php";

$checks = 0;
function check(bool $passed, string $description): void
{
    global $checks;
    if (!$passed) {
        throw new RuntimeException('Failed: ' . $description);
    }
    $checks++;
}

$today = new DateTimeImmutable('today');
$day = static fn(int $offset, string $time = '07:00:00'): string => $today->modify(sprintf('%+d days', $offset))->format('Y-m-d') . ' ' . $time;

/** Saves an event the way the editor does (without notifications). */
function save(PDO $db, array $post, ?int $id = null): array
{
    $_POST = $post + ['kind' => 'todo', 'priority' => 'medium', 'repeat_rule' => '', 'assigned_to' => '', 'all_day' => '0'];
    $db->beginTransaction();
    $original = $id ? scheduleLockEvent($db, 1, $id) : null;
    $saved = scheduleWriteEvent($db, 1, 1, scheduleFields($db, 1, 1, $original), $original);
    $db->commit();
    return row($db, $saved);
}

function row(PDO $db, int $id): array
{
    $stmt = $db->prepare('SELECT * FROM events WHERE id = ?');
    $stmt->execute([$id]);
    return $stmt->fetch();
}

function occurrences(PDO $db, int $parent, string $status = 'pending'): array
{
    $stmt = $db->prepare('SELECT * FROM events WHERE recurrence_parent_id = ? AND status = ? ORDER BY starts_at, id');
    $stmt->execute([$parent, $status]);
    return $stmt->fetchAll();
}

function timed(string $title, string $date, string $start, string $end, string $rule = '', string $endDate = ''): array
{
    return ['title' => $title, 'date' => $date, 'end_date' => $endDate ?: $date, 'start_time' => $start, 'end_time' => $end, 'repeat_rule' => $rule];
}

// ── Slot arithmetic: every occurrence maps back to its own index, for every rule ──
foreach (SCHEDULE_REPEAT_RULES as $rule) {
    foreach (['2026-01-31 09:15:00', '2028-02-29 00:00:00', '2026-12-12 07:30:00', '2026-12-13 23:45:00'] as $anchor) {
        $start = new DateTimeImmutable($anchor);
        $previous = $start;
        for ($index = 1; $index <= ($rule === 'yearly' ? 30 : 400); $index++) {
            $slot = scheduleOccurrence($start, $rule, $index);
            check($slot > $previous, "$rule occurrences from $anchor always move forward");
            check(scheduleSlotIndex($start, $rule, $slot) === $index, "$rule slot $index from $anchor maps back to its index");
            check(scheduleSlotIndex($start, $rule, $slot->modify('-1 second')) === $index - 1, "$rule just before slot $index from $anchor");
            if ($rule === 'weekdays') {
                check((int)$slot->format('N') <= 5, "weekday occurrences from $anchor skip weekends");
            }
            $previous = $slot;
        }
    }
}
check(scheduleOccurrence(new DateTimeImmutable('2026-01-31'), 'monthly', 1)->format('Y-m-d') === '2026-02-28', 'monthly on the 31st falls on the last day of February');
check(scheduleOccurrence(new DateTimeImmutable('2026-01-31'), 'monthly', 2)->format('Y-m-d') === '2026-03-31', 'monthly on the 31st returns to the 31st');

// ── A daily series is created two months ahead, not ten days ──
$vitamins = save($db, timed('Vitamins', $today->format('Y-m-d'), '07:00', '07:15', 'daily'));
$daily = occurrences($db, (int)$vitamins['id']);
check(count($daily) === 60, 'a new daily series has 60 upcoming occurrences, got ' . count($daily));
check($daily[0]['starts_at'] === $day(1) && end($daily)['starts_at'] === $day(60), 'daily occurrences run from tomorrow for 60 days');
check($daily[0]['ends_at'] === $day(1, '07:15:00') && $daily[0]['recurrence_slot'] === null, 'occurrences keep the length and have no slot of their own');
check(scheduleExtendSeries($db, 1) === 0, 'a series already at its horizon gains nothing');
check(scheduleExtendSeries($db, 1, $today->modify('+90 days')) === 29, 'looking further ahead creates the occurrences before that day');
check(scheduleExtendSeries($db, 1, $today->modify('+90 days')) === 0, 'extending twice creates nothing twice');
check(scheduleExtendSeries($db, 2, $today->modify('+200 days')) === 0, 'another family is left alone');

// ── Moving one occurrence ──
$third = occurrences($db, (int)$vitamins['id'])[2];
$moved = scheduleMoveEvents($db, 1, [[(int)$third['id'], 1]]);
$third = row($db, (int)$third['id']);
check($moved === [['id' => (string)$third['id'], 'days' => 1, 'date' => substr($day(4), 0, 10)]], 'a move reports the shift');
check($third['starts_at'] === $day(4) && $third['ends_at'] === $day(4, '07:15:00') && $third['recurrence_slot'] === $day(3),
    'a moved occurrence keeps its slot and its length');
scheduleMoveEvents($db, 1, [[(int)$third['id'], -1]]);
check(row($db, (int)$third['id'])['starts_at'] === $day(3), 'moving back by the same days undoes a move');
scheduleMoveEvents($db, 1, [[(int)$third['id'], new DateTimeImmutable(substr($day(5), 0, 10))]]);
check(row($db, (int)$third['id'])['starts_at'] === $day(5), 'a move to a date keeps the time of day');
$last = occurrences($db, (int)$vitamins['id']);
$last = end($last);
scheduleMoveEvents($db, 1, [[(int)$last['id'], -2]]);
check(scheduleExtendSeries($db, 1, $today->modify('+91 days')) === 1, 'moving the last occurrence back does not create its slot again');
$stmt = $db->prepare("SELECT COUNT(*) FROM events WHERE recurrence_parent_id = ? AND COALESCE(recurrence_slot, starts_at) = ?");
$stmt->execute([$vitamins['id'], $last['starts_at']]);
check((int)$stmt->fetchColumn() === 1, 'each slot exists once');

// ── Moving the original event moves only that occurrence ──
scheduleMoveEvents($db, 1, [[(int)$vitamins['id'], 1]]);
$vitamins = row($db, (int)$vitamins['id']);
check($vitamins['starts_at'] === $day(1) && $vitamins['recurrence_slot'] === $day(0), 'the moved original keeps the series start as its slot');
check(occurrences($db, (int)$vitamins['id'])[0]['starts_at'] === $day(1), 'the rest of the series stays where it was');

// ── Editing the original changes the series; moved occurrences keep their time ──
$vitamins = save($db, ['notes' => "- [ ] Zinc\n- [x] Iron"] + timed('Vitamins and water', substr($day(1), 0, 10), '08:00', '08:20', 'daily'), (int)$vitamins['id']);
check($vitamins['recurrence_slot'] === $day(0, '08:00:00'), 'a new time also moves the series start');
$series = occurrences($db, (int)$vitamins['id']);
$third = row($db, (int)$third['id']);
check($series[0]['starts_at'] === $day(1, '08:00:00') && $series[0]['ends_at'] === $day(1, '08:20:00'), 'occurrences move to the new time');
check($series[0]['title'] === 'Vitamins and water' && $series[0]['notes'] === "- [ ] Zinc\n- [ ] Iron", 'occurrences take the new title and an open checklist');
check($third['starts_at'] === $day(5) && $third['recurrence_slot'] === $day(3, '08:00:00') && $third['title'] === 'Vitamins and water',
    'an occurrence moved on its own keeps its day and time, and its slot follows the series');
check(scheduleExtendSeries($db, 1, $today->modify('+91 days')) === 0, 'a new time does not add occurrences');

// ── Deleting this and following ends the series ──
$tenth = occurrences($db, (int)$vitamins['id'])[9];
$cut = $tenth['recurrence_slot'] ?: $tenth['starts_at'];
$following = count(array_filter(occurrences($db, (int)$vitamins['id']),
    static fn(array $event): bool => ($event['recurrence_slot'] ?: $event['starts_at']) >= $cut));
$deleted = scheduleDeleteFollowing($db, 1, (int)$tenth['id']);
$left = occurrences($db, (int)$vitamins['id']);
check($following > 70 && $deleted === $following && end($left)['starts_at'] < $tenth['starts_at'],
    "this and every later open occurrence are deleted ($deleted of $following)");
check(row($db, (int)$vitamins['id'])['recurrence_rule'] === null, 'the series ends at the deleted occurrence');
check(scheduleExtendSeries($db, 1, $today->modify('+200 days')) === 0, 'an ended series gains nothing');

// ── Series that ended stay ended ──
$walk = save($db, timed('Walk', $today->format('Y-m-d'), '18:00', '19:00', 'weekly'));
check(count(occurrences($db, (int)$walk['id'])) === 26, 'a weekly series has half a year of occurrences');
$db->prepare("UPDATE events SET status = 'cancelled' WHERE recurrence_parent_id = ? OR id = ?")->execute([$walk['id'], $walk['id']]);
check(scheduleExtendSeries($db, 1, $today->modify('+366 days')) === 0, 'a series whose upcoming occurrences were all deleted stays ended');
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, recurrence_rule)
    VALUES (1, 1, 1, 'Old series', 'todo', ?, ?, 'daily')")->execute([$day(-40), $day(-40, '08:00:00')]);
$old = (int)$db->lastInsertId();
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, recurrence_rule, recurrence_parent_id)
    VALUES (1, 1, 1, 'Old series', 'todo', ?, ?, 'daily', ?)")->execute([$day(-30), $day(-30, '08:00:00'), $old]);
// Earlier versions stopped every series after ten occurrences: one that ran out recently continues from today.
check(scheduleExtendSeries($db, 1) === 61, 'a daily series that ran out a month ago continues for the next 60 days');
$resumed = occurrences($db, $old);
check($resumed[1]['starts_at'] === $today->format('Y-m-d') . ' 07:00:00' && end($resumed)['starts_at'] === $day(60, '07:00:00'),
    'it continues from today, and the days it missed stay empty');
check(scheduleExtendSeries($db, 1) === 0, 'resuming happens once');
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, recurrence_rule)
    VALUES (1, 1, 1, 'Forgotten series', 'todo', ?, ?, 'daily')")->execute([$day(-100), $day(-100, '08:00:00')]);
$forgotten = (int)$db->lastInsertId();
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, recurrence_rule, recurrence_parent_id)
    VALUES (1, 1, 1, 'Forgotten series', 'todo', ?, ?, 'daily', ?)")->execute([$day(-90), $day(-90, '08:00:00'), $forgotten]);
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, recurrence_rule)
    VALUES (1, 1, 1, 'Swim', 'todo', ?, ?, 'weekly')")->execute([$day(-28), $day(-28, '08:00:00')]);
$swim = (int)$db->lastInsertId();
$db->prepare("INSERT INTO events (family_id, user_id, created_by, title, kind, starts_at, ends_at, status, recurrence_rule, recurrence_parent_id)
    VALUES (1, 1, 1, 'Swim', 'todo', ?, ?, 'done', 'weekly', ?), (1, 1, 1, 'Swim', 'todo', ?, ?, 'cancelled', 'weekly', ?)")
    ->execute([$day(-21), $day(-21, '08:00:00'), $swim, $day(-14), $day(-14, '08:00:00'), $swim]);
check(scheduleExtendSeries($db, 1) === 0, 'a series that ran out long ago, or whose last occurrence was deleted, stays ended');

// ── A new rule on an older event starts the series again from now ──
save($db, timed('Old series', substr($day(-40), 0, 10), '07:00', '08:00', 'weekly'), $old);
$weekly = array_values(array_filter(occurrences($db, $old), static fn(array $event): bool => $event['recurrence_rule'] === 'weekly'));
check(count($weekly) >= 25 && $weekly[0]['starts_at'] >= $today->format('Y-m-d') && end($weekly)['recurrence_rule'] === 'weekly',
    'changing the rule of an older event adds upcoming occurrences');

// ── Weekdays on a Saturday never doubles Monday ──
$saturday = $today->modify('next saturday');
$chores = save($db, timed('Chores', $saturday->format('Y-m-d'), '09:00', '10:00', 'weekdays'));
$dates = array_map(static fn(array $event): string => $event['starts_at'], occurrences($db, (int)$chores['id']));
check(count($dates) === count(array_unique($dates)) && $dates[0] === $saturday->modify('+2 days')->format('Y-m-d') . ' 09:00:00',
    'a weekday series that starts on a Saturday continues on Monday, once');

// ── Overlaps are found for the same person only ──
$a = save($db, timed('Dentist', $today->modify('+3 days')->format('Y-m-d'), '14:00', '15:00'));
$b = save($db, timed('Call school', $today->modify('+3 days')->format('Y-m-d'), '14:30', '14:45'));
save($db, timed('Meeting', $today->modify('+3 days')->format('Y-m-d'), '15:00', '16:00'));
check(array_column(scheduleOverlaps($db, 1, $b), 'title') === ['Dentist'], 'an overlapping event of the same person is reported');
$b = save($db, ['assigned_to' => '2'] + timed('Call school', $today->modify('+3 days')->format('Y-m-d'), '14:30', '14:45'), (int)$b['id']);
check(scheduleOverlaps($db, 1, $b) === [] && scheduleOverlaps($db, 1, $a) === [], 'events of different people do not overlap');

// ── Move requests are checked ──
foreach ([[[999999, 1]], [[(int)$a['id'], new DateTimeImmutable('9999-01-01')]]] as $moves) {
    try {
        scheduleMoveEvents($db, 1, $moves);
        check(false, 'an invalid move is refused');
    } catch (DomainException) {
        check(!$db->inTransaction(), 'a refused move leaves no transaction open');
    }
}
try {
    scheduleMoveEvents($db, 2, [[(int)$a['id'], 1]]);
    check(false, 'another family cannot move an event');
} catch (DomainException) {
    check(row($db, (int)$a['id'])['starts_at'] === $a['starts_at'], 'the event stays where it was');
}

echo "Schedule series checks passed ($checks).\n";
