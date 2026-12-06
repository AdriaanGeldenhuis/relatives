<?php
declare(strict_types=1);

/**
 * Notification doctor: explains where one person's notifications stop.
 *
 *   php maintenance/notification-doctor.php <user id or email>
 *   php maintenance/notification-doctor.php <user id or email> --send-weather
 *
 * --send-weather builds the weather update now, sends it straight away and prints
 * what the push service answered for each device. Read-only otherwise.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/NotificationManager.php';
require_once __DIR__ . '/../core/ScheduledJobs.php';

set_exception_handler(static function (Throwable $error): void {
    fwrite(STDERR, "\nThe doctor stopped: " . $error->getMessage() . "\n");
    exit(1);
});

$who = $argv[1] ?? '';
$sendWeather = in_array('--send-weather', $argv, true);
if ($who === '' || str_starts_with($who, '--')) {
    fwrite(STDERR, "Usage: php maintenance/notification-doctor.php <user id or email> [--send-weather]\n");
    exit(2);
}

$problems = [];
$line = static fn(string $label, string $value = ''): int => print(str_pad($label, 26) . $value . "\n");
$heading = static fn(string $title): int => print("\n== $title ==\n");
$yes = static fn(mixed $value): string => $value ? 'yes' : 'no';

$stmt = ctype_digit($who)
    ? $db->prepare('SELECT u.id, u.status, u.family_id, f.timezone FROM users u JOIN families f ON f.id = u.family_id WHERE u.id = ?')
    : $db->prepare('SELECT u.id, u.status, u.family_id, f.timezone FROM users u JOIN families f ON f.id = u.family_id WHERE u.email = ?');
$stmt->execute([ctype_digit($who) ? (int) $who : strtolower(trim($who))]);
$user = $stmt->fetch();
if (!$user) {
    fwrite(STDERR, "No account matches that id or email.\n");
    exit(1);
}
$userId = (int) $user['id'];
$zone = ScheduledJobs::zone($user['timezone']);
$now = new DateTimeImmutable('now', $zone);

$heading('Server');
$firebase = new FirebaseMessaging();
$line('Firebase key', $firebase->isConfigured() ? 'configured' : 'MISSING OR INVALID');
if (!$firebase->isConfigured()) {
    $problems[] = 'The Firebase service account file is missing or invalid, so no phone push can be sent.';
} elseif (!$firebase->prepareSend(8000)) {
    $line('Firebase sign-in', 'FAILED (' . $firebase->lastFailure() . ')');
    $problems[] = 'Firebase rejected or could not complete sign-in (' . $firebase->lastFailure() . '). Check the service account and outbound HTTPS.';
} else {
    $line('Firebase sign-in', 'ok');
}
$line('OpenWeather key', getenv('OPENWEATHER_API_KEY') ? 'set' : 'MISSING');
if (!getenv('OPENWEATHER_API_KEY')) {
    $problems[] = 'OPENWEATHER_API_KEY is not set, so weather updates cannot be built.';
}
$outbox = PushOutbox::available($db);
$line('Delivery queue', $outbox ? 'on (push_deliveries)' : 'off (legacy direct sends)');
$line('Browser push', WebPushTransport::publicKey() !== null ? 'on' : 'off');
$line('Server time', $now->format('Y-m-d H:i:s T') . ' (family time zone)');

$heading('Scheduled jobs');
$jobs = $db->query("SELECT job_name, last_started_at, last_success_at, last_failure_at FROM scheduled_job_status
    WHERE job_name IN ('weather-notifications', 'push-deliveries', 'calendar-reminders',
        'minute-tick-url', 'minute-tick-traffic')")->fetchAll();
$byName = array_column($jobs, null, 'job_name');
// The minute jobs run from an every-minute crontab line, the cron/tick.php URL, or after site traffic.
$line('Tick from URL', $byName['minute-tick-url']['last_success_at'] ?? 'never (cron/tick.php not called)');
$line('Tick from traffic', $byName['minute-tick-traffic']['last_success_at'] ?? 'never');
foreach (['weather-notifications', 'calendar-reminders', 'push-deliveries'] as $name) {
    $job = $byName[$name] ?? null;
    if (!$job) {
        $line($name, 'NEVER RAN');
        $problems[] = "The $name job has never run. Set up the once-a-minute call to cron/tick.php or the crontab (see cron/SETUP.md).";
        continue;
    }
    $line($name, sprintf('started %s, success %s, failure %s', $job['last_started_at'] ?? '-',
        $job['last_success_at'] ?? '-', $job['last_failure_at'] ?? '-'));
    $started = $job['last_started_at'] ? strtotime($job['last_started_at']) : 0;
    if ($started < time() - 300) {
        $problems[] = "The $name job has not started in the last 5 minutes. Check the once-a-minute call to cron/tick.php (or an every-minute crontab line where the host allows one), see cron/SETUP.md.";
    }
    if ($job['last_failure_at'] && $job['last_failure_at'] >= ($job['last_success_at'] ?? '')) {
        $problems[] = "The $name job's latest run failed. The PHP error log (logs/php_errors.log) has the reason.";
    }
}
if ($outbox) {
    $age = (int) $db->query("SELECT COALESCE(TIMESTAMPDIFF(SECOND, MIN(next_at), NOW()), 0)
        FROM push_deliveries WHERE state = 'pending' AND next_at < NOW()")->fetchColumn();
    $line('Oldest due delivery', $age . 's');
    if ($age > 300) {
        $problems[] = "Deliveries have been waiting {$age}s. The push-deliveries job is not keeping up or not running.";
    }
}

$heading('Account ' . $userId);
$line('Status', (string) $user['status']);
if ($user['status'] !== 'active') {
    $problems[] = 'The account is not active, so nothing is sent.';
}

$heading('Daily weather update');
$stmt = $db->prepare('SELECT enabled, notification_time, include_forecast, last_sent FROM weather_notification_schedule WHERE user_id = ?');
$stmt->execute([$userId]);
$schedule = $stmt->fetch();
if (!$schedule) {
    $line('Schedule', 'NONE');
    $problems[] = 'No daily weather schedule is saved. Open Notifications > Settings, turn on the daily weather update and save.';
} else {
    $line('Enabled', $yes($schedule['enabled']));
    $line('Time', (string) $schedule['notification_time']);
    $line('Include forecast', $yes($schedule['include_forecast']));
    $line('Last sent', $schedule['last_sent'] ?? 'never');
    $line('Handled today', $yes(ScheduledJobs::done($db, 'weather|' . $userId . '|' . $now->format('Y-m-d'))));
    if (!$schedule['enabled']) {
        $problems[] = 'The daily weather update is turned off.';
    }
}
$stmt = $db->prepare("SELECT enabled, push_enabled, sound_enabled, vibrate_enabled, quiet_hours_enabled,
    quiet_hours_start, quiet_hours_end FROM notification_preferences WHERE user_id = ? AND category = 'weather'");
$stmt->execute([$userId]);
$weather = $stmt->fetch() ?: null;
$line('Weather category', $weather ? sprintf('enabled %s, push %s, sound %s, vibrate %s', $yes($weather['enabled']),
    $yes($weather['push_enabled']), $yes($weather['sound_enabled']), $yes($weather['vibrate_enabled'])) : 'defaults (all on)');
if ($weather && $weather['quiet_hours_enabled']) {
    $line('Quiet hours', $weather['quiet_hours_start'] . ' to ' . $weather['quiet_hours_end'] . ' (alerts arrive silently)');
}
if ($weather && !$weather['enabled']) {
    $problems[] = 'Weather notifications are turned off (Enable), so the update is not created at all.';
} elseif ($weather && !$weather['push_enabled']) {
    $problems[] = 'Push is off for Weather, so the update only appears in the in-app inbox.';
}

$heading('Devices');
$reachable = PushOutbox::reachableDevices($db, $userId);
$hasRegistry = (bool) $db->query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'fcm_tokens' AND COLUMN_NAME = 'installation_id'")->fetchColumn();
$stmt = $db->prepare($hasRegistry
    ? "SELECT t.id, t.device_type, t.updated_at, t.installation_id IS NOT NULL AS bound, t.wake_capability,
        (t.installation_id IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = t.user_id
            AND s.session_token = t.wake_session_hash AND s.expires_at > NOW())) AS reachable
        FROM fcm_tokens t WHERE t.user_id = ? ORDER BY t.updated_at DESC"
    : "SELECT t.id, t.device_type, t.updated_at, 0 AS bound, NULL AS wake_capability, 1 AS reachable
        FROM fcm_tokens t WHERE t.user_id = ? ORDER BY t.updated_at DESC");
$stmt->execute([$userId]);
$tokens = $stmt->fetchAll();
foreach ($tokens as $token) {
    $line('App #' . $token['id'], sprintf('%s, registered %s, %s%s', $token['device_type'], $token['updated_at'],
        $token['bound'] ? 'signed-in session ' . ($token['reachable'] ? 'live' : 'ENDED') : 'unbound',
        $token['wake_capability'] ? ', ' . $token['wake_capability'] : ''));
}
if (!$tokens) {
    $line('App', 'no phone registered');
}
$line('Reachable now', sprintf('%d phone(s), %d browser(s)', $reachable['fcm'], $reachable['web']));
if ($reachable['fcm'] + $reachable['web'] === 0) {
    $problems[] = $tokens
        ? 'The phone registration belongs to a session that has ended. Open the Relatives app on the phone (signed in) so it registers again.'
        : 'No phone is registered for push. Open the Relatives app on the phone, sign in and allow notifications.';
}

if ($outbox) {
    $heading('Last weather alerts');
    $stmt = $db->prepare("SELECT n.id, n.created_at, n.title, n.message FROM notifications n
        WHERE n.user_id = ? AND n.type = 'weather' ORDER BY n.id DESC LIMIT 5");
    $stmt->execute([$userId]);
    $notices = $stmt->fetchAll();
    $deliveries = $db->prepare('SELECT channel, device_id, state, reason, attempts, accepted_at, delivered_at
        FROM push_deliveries WHERE notification_id = ? ORDER BY id');
    foreach ($notices as $notice) {
        $line('#' . $notice['id'], $notice['created_at'] . '  ' . $notice['title'] . ': ' . $notice['message']);
        $deliveries->execute([$notice['id']]);
        $rows = $deliveries->fetchAll();
        foreach ($rows as $row) {
            $line('', sprintf('  %s #%d: %s%s, attempts %d%s%s', $row['channel'], $row['device_id'], $row['state'],
                $row['reason'] ? " ($row[reason])" : '', $row['attempts'],
                $row['accepted_at'] ? ", accepted $row[accepted_at]" : '', $row['delivered_at'] ? ", on device $row[delivered_at]" : ''));
        }
        if (!$rows) {
            $line('', '  no device was queued');
        }
    }
    if (!$notices) {
        $line('Weather alerts', 'none in the inbox (expired ones are removed nightly)');
    }
}

if ($sendWeather) {
    $heading('Sending weather now');
    require_once __DIR__ . '/../weather/digest.php';
    try {
        $notice = weatherDigest($db, ['user_id' => $userId, 'family_id' => (int) $user['family_id']], true);
        $notice['data']['test'] = 1;
        $line('Message', $notice['title'] . ': ' . $notice['message']);
        $id = NotificationManager::getInstance($db)->create($notice);
        if (!$id) {
            $line('Result', 'not created (Weather is turned off for this account)');
        } elseif ($outbox) {
            (new PushOutbox($db))->dispatch(15000, [(int) $id]);
            $stmt = $db->prepare('SELECT channel, device_id, state, reason FROM push_deliveries WHERE notification_id = ?');
            $stmt->execute([$id]);
            foreach ($stmt->fetchAll() as $row) {
                $line($row['channel'] . ' #' . $row['device_id'], $row['state'] . ($row['reason'] ? " ($row[reason])" : ''));
            }
            $line('Notification', '#' . $id . ' (accepted = Google took it; delivered = the phone confirmed it)');
        } else {
            $line('Result', 'created #' . $id . ' and sent through the legacy path');
        }
    } catch (Throwable $error) {
        $line('Result', 'FAILED: ' . $error->getMessage());
    }
}

$heading('Findings');
if (!$problems) {
    echo "No server-side problem found. If the phone still shows nothing, check Android Settings > Apps > Relatives >\n"
        . "Notifications (the general alerts channel), battery restrictions and Do Not Disturb, then use --send-weather.\n";
} else {
    foreach (array_values(array_unique($problems)) as $number => $problem) {
        echo ($number + 1) . '. ' . $problem . "\n";
    }
}
exit($problems ? 1 : 0);
