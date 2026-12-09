<?php
/**
 * NOTIFICATION PREFERENCES API
 * Complete CRUD for notification settings
 */

require_once __DIR__ . '/../../core/session_boot.php';
header('Content-Type: application/json');
header('Cache-Control: private, no-store, max-age=0');
header('CDN-Cache-Control: no-store');

if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['success' => false, 'error' => 'Unauthorized']);
    exit;
}

require_once __DIR__ . '/../../core/bootstrap.php';
require_once __DIR__ . '/../../core/CSRF.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user) {
    Response::error('Unauthorized', 401);
}
if (($_GET['action'] ?? $_POST['action'] ?? '') !== 'get'
    && ($_SERVER['REQUEST_METHOD'] !== 'POST' || !CSRF::validate($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''))) {
    Response::error('Reload notification settings and try again.', 403);
}
session_write_close();

$userId = (int)$_SESSION['user_id'];
$action = $_GET['action'] ?? $_POST['action'] ?? '';

require_once __DIR__ . '/../../core/NotificationManager.php';
require_once __DIR__ . '/../../core/ScheduledJobs.php';

/** "today at 06:00", "yesterday at 06:00", "tomorrow at 06:00" or "Mon 30 Nov at 06:00". */
function notificationDayLabel(DateTimeImmutable $moment, DateTimeImmutable $now): string
{
    $days = (int) $now->setTime(0, 0)->diff($moment->setTime(0, 0))->format('%r%a');
    $day = match ($days) {
        0 => 'today',
        -1 => 'yesterday',
        1 => 'tomorrow',
        default => $moment->format('D j M'),
    };
    return $day . ' at ' . $moment->format('H:i');
}

/** Devices queued for one notification, or null when the delivery queue is not in use. */
function notificationQueuedDevices(PDO $db, int $notificationId): ?int
{
    if (!PushOutbox::available($db)) {
        return null;
    }
    $stmt = $db->prepare('SELECT COUNT(*) FROM push_deliveries WHERE notification_id = ?');
    $stmt->execute([$notificationId]);
    return (int) $stmt->fetchColumn();
}

function notificationTestMessage(?int $devices): string
{
    if ($devices === null) {
        return 'Test sent.';
    }
    if ($devices === 0) {
        return 'Saved to your inbox, but no phone or browser is set up for push. Open the Relatives app on your phone, '
            . 'stay signed in and allow notifications, then test again.';
    }
    return $devices === 1 ? 'Test sent to 1 device.' : "Test sent to $devices devices.";
}

/** The status panel is informational: settings still load if it cannot be built. */
function notificationWeatherStatusOrNull(PDO $db, int $userId, int $familyId): ?array
{
    try {
        return notificationWeatherStatus($db, $userId, $familyId);
    } catch (Throwable $error) {
        error_log('Weather notification status unavailable: ' . $error->getMessage());
        return null;
    }
}

/** What the daily weather update will do next and what happened to the last one. */
function notificationWeatherStatus(PDO $db, int $userId, int $familyId): array
{
    $stmt = $db->prepare('SELECT timezone FROM families WHERE id = ?');
    $stmt->execute([$familyId]);
    $zone = ScheduledJobs::zone($stmt->fetchColumn() ?: null);
    $now = new DateTimeImmutable('now', $zone);
    $stmt = $db->prepare("SELECT enabled, TIME_FORMAT(notification_time, '%H:%i:%s') AS notification_time, last_sent
        FROM weather_notification_schedule WHERE user_id = ?");
    $stmt->execute([$userId]);
    $schedule = $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    $prefs = $db->prepare("SELECT enabled, push_enabled, quiet_hours_enabled,
            TIME_FORMAT(quiet_hours_start, '%H:%i:%s') AS quiet_hours_start,
            TIME_FORMAT(quiet_hours_end, '%H:%i:%s') AS quiet_hours_end
        FROM notification_preferences WHERE user_id = ? AND category = 'weather'");
    $prefs->execute([$userId]);
    $weather = $prefs->fetch(PDO::FETCH_ASSOC) ?: [];

    $status = [
        'scheduled' => $schedule !== null && (bool) $schedule['enabled'],
        'category_enabled' => !isset($weather['enabled']) || (bool) $weather['enabled'],
        'push_enabled' => !isset($weather['push_enabled']) || (bool) $weather['push_enabled'],
        'last_sent' => null,
        'next' => null,
        'quiet' => false,
        'devices' => PushOutbox::reachableDevices($db, $userId),
        'delivery' => null,
    ];
    $clock = new DateTimeZone('Africa/Johannesburg');
    $last = !empty($schedule['last_sent'])
        ? (new DateTimeImmutable($schedule['last_sent'], $clock))->setTimezone($zone) : null;
    if ($last) {
        $status['last_sent'] = notificationDayLabel($last, $now);
    }
    if ($status['scheduled'] && preg_match('/^\d{2}:\d{2}:\d{2}$/D', (string) $schedule['notification_time'])) {
        [$hour, $minute] = array_map('intval', explode(':', $schedule['notification_time']));
        $next = $now->setTime($hour, $minute);
        if ($next <= $now || $last?->format('Y-m-d') === $now->format('Y-m-d')) {
            $next = $next->modify('+1 day');
        }
        $status['next'] = notificationDayLabel($next, $now);
        $time = $schedule['notification_time'];
        $start = (string) ($weather['quiet_hours_start'] ?? '');
        $end = (string) ($weather['quiet_hours_end'] ?? '');
        $status['quiet'] = !empty($weather['quiet_hours_enabled']) && $start !== '' && $end !== '' && $start !== $end
            && ($start > $end ? ($time >= $start || $time < $end) : ($time >= $start && $time < $end));
    }

    if (PushOutbox::available($db)) {
        $stmt = $db->prepare("SELECT n.id, n.created_at FROM notifications n
            WHERE n.user_id = ? AND n.type = 'weather' ORDER BY n.id DESC LIMIT 1");
        $stmt->execute([$userId]);
        $notice = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($notice) {
            $stmt = $db->prepare('SELECT channel, state, reason FROM push_deliveries WHERE notification_id = ? AND user_id = ?');
            $stmt->execute([$notice['id'], $userId]);
            $states = $stmt->fetchAll(PDO::FETCH_ASSOC);
            $created = (new DateTimeImmutable($notice['created_at'], $clock))->setTimezone($zone);
            $status['delivery'] = ['at' => notificationDayLabel($created, $now), 'devices' => $states];
        }
    }
    return $status;
}

try {
    switch ($action) {
        case 'get':
            // Get all preferences
            $stmt = $db->prepare("
                SELECT * FROM notification_preferences 
                WHERE user_id = ?
                ORDER BY category
            ");
            $stmt->execute([$userId]);
            $prefs = $stmt->fetchAll(PDO::FETCH_ASSOC);
            
            // Get weather schedule
            $stmt = $db->prepare("
                SELECT * FROM weather_notification_schedule 
                WHERE user_id = ?
            ");
            $stmt->execute([$userId]);
            $weatherSchedule = $stmt->fetch(PDO::FETCH_ASSOC);
            
            // Create default preferences if none exist
            if (empty($prefs)) {
                $categories = ['message', 'shopping', 'calendar', 'schedule', 'tracking', 'weather', 'note', 'system'];
                foreach ($categories as $cat) {
                    $stmt = $db->prepare("
                        INSERT IGNORE INTO notification_preferences 
                        (user_id, category, enabled, push_enabled, sound_enabled, vibrate_enabled)
                        VALUES (?, ?, 1, 1, 1, 1)
                    ");
                    $stmt->execute([$userId, $cat]);
                }
                
                // Re-fetch
                $stmt = $db->prepare("SELECT * FROM notification_preferences WHERE user_id = ?");
                $stmt->execute([$userId]);
                $prefs = $stmt->fetchAll(PDO::FETCH_ASSOC);
            }
            
            echo json_encode([
                'success' => true,
                'preferences' => $prefs,
                'show_previews' => PushOutbox::showsPreviews($db, $userId),
                'previews_available' => PushOutbox::hasSettings($db),
                'weather_schedule' => $weatherSchedule,
                'weather_status' => notificationWeatherStatusOrNull($db, $userId, (int) $user['family_id']),
            ]);
            break;

        case 'update_previews':
            if (!PushOutbox::hasSettings($db)) {
                Response::error('This setting is not available yet. Try again after the next update.', 503);
            }
            $show = (int) (($_POST['show_previews'] ?? '') === '1');
            $db->prepare('INSERT INTO notification_settings (user_id, show_previews) VALUES (?, ?)
                ON DUPLICATE KEY UPDATE show_previews = VALUES(show_previews)')
                ->execute([$userId, $show]);
            Response::success(['show_previews' => (bool) $show]);
            break;

        case 'update_quiet_hours':
            // One quiet period for every kind of notification.
            $enabled = (int) (($_POST['enabled'] ?? '') === '1');
            $clocks = [];
            foreach (['start', 'end'] as $name) {
                $clock = $_POST[$name] ?? '';
                if (!is_string($clock) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $clock)) {
                    Response::error('Enter a valid quiet-hours time.');
                }
                $clocks[$name] = $clock . ':00';
            }
            if ($enabled && $clocks['start'] === $clocks['end']) {
                Response::error('Quiet hours need a different start and end time.');
            }
            $stmt = $db->prepare('INSERT INTO notification_preferences
                    (user_id, category, quiet_hours_enabled, quiet_hours_start, quiet_hours_end)
                VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE quiet_hours_enabled = VALUES(quiet_hours_enabled),
                    quiet_hours_start = VALUES(quiet_hours_start), quiet_hours_end = VALUES(quiet_hours_end)');
            $db->beginTransaction();
            foreach (['message', 'shopping', 'calendar', 'schedule', 'tracking', 'weather', 'note', 'system'] as $category) {
                $stmt->execute([$userId, $category, $enabled, $clocks['start'], $clocks['end']]);
            }
            $db->commit();
            Response::success([
                'weather_status' => notificationWeatherStatusOrNull($db, $userId, (int) $user['family_id']),
            ]);
            break;
            
        case 'update':
            $category = $_POST['category'] ?? '';
            $settings = json_decode((string) ($_POST['settings'] ?? ''), true);
            if (!in_array($category, ['message', 'shopping', 'calendar', 'schedule', 'tracking', 'weather', 'note', 'system'], true)
                || !is_array($settings)) {
                Response::error('Invalid notification preferences.');
            }
            $values = [];
            foreach (['enabled', 'push_enabled', 'sound_enabled', 'vibrate_enabled', 'quiet_hours_enabled'] as $flag) {
                if (array_key_exists($flag, $settings)) {
                    $values[$flag] = (int) !empty($settings[$flag]);
                }
            }
            foreach (['quiet_hours_start', 'quiet_hours_end'] as $clock) {
                if (isset($settings[$clock])) {
                    if (!is_string($settings[$clock]) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $settings[$clock])) {
                        Response::error('Enter a valid quiet-hours time.');
                    }
                    $values[$clock] = $settings[$clock] . ':00';
                }
            }
            if (!$values) {
                Response::error('Choose a preference to update.');
            }
            $fields = array_keys($values);
            $columns = implode(', ', $fields);
            $placeholders = implode(', ', array_fill(0, count($fields), '?'));
            $updates = implode(', ', array_map(static fn(string $key): string => "$key = VALUES($key)", $fields));
            $db->prepare("INSERT INTO notification_preferences (user_id, category, $columns)
                VALUES (?, ?, $placeholders) ON DUPLICATE KEY UPDATE $updates")
                ->execute([$userId, $category, ...array_values($values)]);
            Response::success();
            break;

        case 'update_weather_schedule':
            $time = is_string($_POST['time'] ?? null) ? $_POST['time'] : '07:00';
            if (!preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/D', $time)) {
                Response::error('Enter a valid time for the daily weather update.');
            }
            $time = substr($time, 0, 5) . ':00';
            $enabled = (int) (($_POST['enabled'] ?? '1') === '1');
            $includeForecast = (int) (($_POST['include_forecast'] ?? '1') === '1');

            // Today's update is sent once whatever the time, so a time change applies from the
            // next day it has not yet gone out. last_sent stays as the record of the last update.
            $db->prepare('INSERT INTO weather_notification_schedule (user_id, enabled, notification_time, include_forecast)
                VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled),
                    notification_time = VALUES(notification_time), include_forecast = VALUES(include_forecast)')
                ->execute([$userId, $enabled, $time, $includeForecast]);

            echo json_encode([
                'success' => true,
                'weather_status' => notificationWeatherStatusOrNull($db, $userId, (int) $user['family_id']),
            ]);
            break;

        case 'test_weather':
            require_once __DIR__ . '/../../weather/digest.php';
            try {
                $notice = weatherDigest($db, ['user_id' => $userId, 'family_id' => (int) $user['family_id']], true);
            } catch (RuntimeException $error) {
                error_log('Weather test unavailable: ' . $error->getMessage());
                Response::error('Weather is temporarily unavailable. Try again in a few minutes.', 503);
            }
            $notice['data']['test'] = 1;
            $id = NotificationManager::getInstance($db)->create($notice);
            if (!$id) {
                Response::error('Weather notifications are turned off. Turn on Enable under Weather, then test again.', 409);
            }
            $devices = notificationQueuedDevices($db, (int) $id);
            Response::success(['devices' => $devices], notificationTestMessage($devices));
            break;

        case 'test':
            $notifId = NotificationManager::getInstance($db)->create([
                'user_id' => $userId,
                'type' => NotificationManager::TYPE_SYSTEM,
                'title' => 'Test notification',
                'message' => 'Sent at ' . date('H:i') . '. If this arrived on your device, push notifications are working.',
                'action_url' => '/notifications/',
                'priority' => NotificationManager::PRIORITY_NORMAL,
                'icon' => '🔔',
                'vibrate' => 1,
                'data' => ['test' => true, 'timestamp' => time()],
            ]);
            if (!$notifId) {
                Response::error('System notifications are turned off. Turn on Enable under System, then test again.', 409);
            }
            $devices = notificationQueuedDevices($db, (int) $notifId);
            Response::success(['notification_id' => $notifId, 'devices' => $devices], notificationTestMessage($devices));
            break;

        case 'register_fcm_token':
            // Register FCM token from native app
            $token = trim($_POST['token'] ?? '');
            $deviceType = $_POST['device_type'] ?? 'unknown';

            if (empty($token)) {
                throw new Exception('FCM token required');
            }

            $validTypes = ['android', 'ios', 'web'];
            if (!in_array($deviceType, $validTypes, true)) {
                $deviceType = 'unknown';
            }

            // Remove any row already holding this token that is not the exact
            // (user, device_type) row we are about to upsert (device switched
            // accounts, or same token stored under another device_type).
            $stmt = $db->prepare("DELETE FROM fcm_tokens WHERE token = ? AND (user_id != ? OR device_type != ?)");
            $stmt->execute([$token, $userId, $deviceType]);

            // Upsert: the live schema's UNIQUE KEY user_device(user_id,
            // device_type) made a plain INSERT collide with the row holding
            // the device's PREVIOUS token, permanently 500ing re-registration
            // after every FCM token rotation.
            $stmt = $db->prepare("
                INSERT INTO fcm_tokens (user_id, token, device_type, created_at, updated_at)
                VALUES (?, ?, ?, NOW(), NOW())
                ON DUPLICATE KEY UPDATE
                    token = VALUES(token),
                    device_type = VALUES(device_type),
                    updated_at = NOW()
            ");
            $stmt->execute([$userId, $token, $deviceType]);

            echo json_encode([
                'success' => true,
                'message' => 'FCM token registered'
            ]);
            break;

        case 'unregister_fcm_token':
            // Remove FCM token (on logout)
            $token = trim($_POST['token'] ?? '');

            if (!empty($token)) {
                $stmt = $db->prepare("DELETE FROM fcm_tokens WHERE user_id = ? AND token = ?");
                $stmt->execute([$userId, $token]);
            }

            echo json_encode(['success' => true]);
            break;

        default:
            throw new Exception('Invalid action');
    }
    
} catch (Exception $e) {
    error_log('Preferences API error: ' . $e->getMessage());
    http_response_code(400);
    echo json_encode([
        'success' => false,
        'error' => $e->getMessage()
    ]);
}