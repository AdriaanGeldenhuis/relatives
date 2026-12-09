<?php
require_once __DIR__ . '/../shared/components/avatar.php';
require_once __DIR__ . '/../shared/components/family-scenes.php';

header('Cache-Control: private, no-store');

require_once __DIR__ . '/../core/session_boot.php';

if (!isset($_SESSION['user_id'])) {
    header('Location: /login.php');
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/CSRF.php';

try {
    $auth = new Auth($db);
    $user = $auth->getCurrentUser();
    
    if (!$user) {
        header('Location: /login.php');
        exit;
    }
} catch (Exception $e) {
    error_log('Notifications page error: ' . $e->getMessage());
    die('Error loading page. Please try again.');
}

// Handle AJAX POST actions
if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['action'])) {
    header('Content-Type: application/json');
    if (!CSRF::validate($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Reload Notifications and try again.']);
        exit;
    }
    
    try {
        $response = ['success' => false];
        
        // A card can stand for several notifications (a day's chat messages folded into one).
        $raw = $_POST['notification_ids'] ?? $_POST['notification_id'] ?? '';
        $ids = is_string($raw) && preg_match('/^[1-9]\d{0,9}(?:,[1-9]\d{0,9}){0,199}$/D', $raw)
            ? array_values(array_unique(array_map('intval', explode(',', $raw)))) : [];
        $idList = implode(',', array_fill(0, count($ids), '?'));

        switch ($_POST['action']) {
            case 'mark_read':
                if ($ids) {
                    $stmt = $db->prepare("UPDATE notifications SET is_read = 1, read_at = NOW()
                        WHERE user_id = ? AND is_read = 0 AND id IN ($idList)");
                    $stmt->execute([$user['id'], ...$ids]);
                    $response['success'] = true;
                }
                break;
                
            case 'mark_all_read':
                $type = $_POST['type'] ?? null;
                $sql = "UPDATE notifications SET is_read = 1, read_at = NOW() WHERE user_id = ? AND is_read = 0";
                $params = [$user['id']];
                
                if (is_string($type) && $type !== '' && $type !== 'all') {
                    $sql .= " AND type = ?";
                    $params[] = $type;
                }
                
                $stmt = $db->prepare($sql);
                $stmt->execute($params);
                $response['success'] = true;
                break;
                
            case 'delete_notification':
                if ($ids) {
                    $stmt = $db->prepare("DELETE FROM notifications WHERE user_id = ? AND id IN ($idList)");
                    $stmt->execute([$user['id'], ...$ids]);
                    $response['success'] = true;
                }
                break;
                
            case 'clear_all':
                $stmt = $db->prepare("DELETE FROM notifications WHERE user_id = ? AND is_read = 1");
                $stmt->execute([$user['id']]);
                $response['success'] = true;
                break;
        }
        
        echo json_encode($response);
        exit;
        
    } catch (Exception $e) {
        error_log('Notification update failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(['success' => false, 'error' => 'Could not update notifications.']);
        exit;
    }
}

$notifTypes = [
    'all' => ['label' => 'All'],
    'unread' => ['label' => 'Unread'],
    'message' => ['icon' => '💬', 'label' => 'Messages'],
    'shopping' => ['icon' => '🛒', 'label' => 'Shopping'],
    'calendar' => ['icon' => '📅', 'label' => 'Calendar'],
    'schedule' => ['icon' => '⏰', 'label' => 'Schedule'],
    'tracking' => ['icon' => '📍', 'label' => 'Location'],
    'weather' => ['icon' => '🌤️', 'label' => 'Weather'],
    'note' => ['icon' => '📝', 'label' => 'Notes'],
    'who_did_that' => ['icon' => '🎮', 'label' => 'Who Did That?'],
    'system' => ['icon' => '⚙️', 'label' => 'System'],
];

// Get filter from URL
$filter = $_GET['filter'] ?? 'all';
if (!is_string($filter) || !array_key_exists($filter, $notifTypes)) {
    $filter = 'all';
}

// Build query based on filter
require_once __DIR__ . '/../core/LocationNotice.php';
$locationVisible = LocationNotice::visible($db);
$whereClause = "n.user_id = ? AND $locationVisible";
$params = [$user['id']];

if ($filter === 'unread') {
    $whereClause .= " AND n.is_read = 0";
} elseif ($filter !== 'all') {
    $whereClause .= " AND n.type = ?";
    $params[] = $filter;
}

// Fetch notifications
try {
    $stmt = $db->prepare("
        SELECT n.*,
               u.full_name,
               TIMESTAMPDIFF(SECOND, n.created_at, NOW()) as seconds_ago
        FROM notifications n
        LEFT JOIN users u ON n.from_user_id = u.id
        WHERE $whereClause
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT 200
    ");
    $stmt->execute($params);
    $notifications = $stmt->fetchAll(PDO::FETCH_ASSOC);
} catch (Exception $e) {
    error_log('Notifications fetch error: ' . $e->getMessage());
    $notifications = [];
}

// Totals per type for the filter chips, and the unread count
$typeCounts = [];
try {
    $stmt = $db->prepare("SELECT n.type, COUNT(*) AS total, SUM(n.is_read = 0) AS unread
        FROM notifications n WHERE n.user_id = ? AND $locationVisible GROUP BY n.type");
    $stmt->execute([$user['id']]);
    foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
        $typeCounts[$row['type']] = ['total' => (int) $row['total'], 'unread' => (int) $row['unread']];
    }
} catch (Exception $e) {
    error_log('Notification counts error: ' . $e->getMessage());
}
$unreadCount = array_sum(array_column($typeCounts, 'unread'));
$hasRead = array_sum(array_column($typeCounts, 'total')) > $unreadCount;

/** "Just now" and "12m ago" within the hour, otherwise the time of day: the day is in the heading. */
function formatTimeAgo(int $secondsAgo, DateTimeImmutable $at): string
{
    if ($secondsAgo < 60) return 'Just now';
    if ($secondsAgo < 3600) return floor($secondsAgo / 60) . 'm ago';
    return $at->format('H:i');
}

/** Today, Yesterday, a weekday within the last week, then the date. */
function notificationDayHeading(DateTimeImmutable $day, DateTimeImmutable $today): string
{
    $days = (int) $today->diff($day)->format('%r%a');
    return match (true) {
        $days >= 0 => 'Today',
        $days === -1 => 'Yesterday',
        $days > -7 => $day->format('l'),
        $day->format('Y') === $today->format('Y') => $day->format('l j F'),
        default => $day->format('j F Y'),
    };
}

/** A safe link for a card: a path on this site or an http(s) address. */
function notificationLink(?string $url): ?string
{
    $url = trim((string) $url);
    $local = str_starts_with($url, '/') && !str_starts_with($url, '//') && !str_contains($url, chr(92));
    return $local || preg_match('~^https?://~i', $url) ? $url : null;
}

// Cards grouped by day. A day's chat messages fold into one card at the newest message,
// so a busy chat is one line in the inbox instead of a card per message.
$today = new DateTimeImmutable('today');
$days = [];
$chatCards = [];
foreach ($notifications as $notif) {
    $at = new DateTimeImmutable($notif['created_at']);
    $day = $at->format('Y-m-d');
    $data = json_decode($notif['data_json'] ?? '', true);
    $chat = $notif['type'] === 'message' && is_array($data) && isset($data['sender_id']) && !isset($data['reactor_id']);
    if ($chat && isset($chatCards[$day])) {
        $days[$day]['cards'][$chatCards[$day]]['members'][] = $notif;
        continue;
    }
    $days[$day] ??= ['heading' => notificationDayHeading($at->setTime(0, 0), $today), 'cards' => []];
    $days[$day]['cards'][] = ['at' => $at, 'chat' => $chat, 'members' => [$notif]];
    if ($chat) {
        $chatCards[$day] = array_key_last($days[$day]['cards']);
    }
}

$ajax = ($_GET['ajax'] ?? null) === '1';
if (!$ajax) {
    $pageTitle = 'Notifications';
    $pageCSS = ['/notifications/css/notifications.css?build=' . filemtime(__DIR__ . '/css/notifications.css')];
    $pageJS = ['/notifications/js/notifications.js'];
    $pageJSVersion = filemtime(__DIR__ . '/js/notifications.js');
    require __DIR__ . '/../shared/components/header.php';
} else {
    header('Content-Type: text/html; charset=utf-8');
}
?>

<main class="family-main notifications-main" id="notificationsContent" data-unread="<?= $unreadCount ?>">
    <header class="family-hero app-hero photo-hero photo-hero-compact">
        <div class="family-hero-content">
            <h1 class="family-hero-title">Notifications</h1>
            <p class="family-hero-summary"><?= $unreadCount ? ($unreadCount === 1 ? '1 unread notification' : "$unreadCount unread notifications") : 'You’re all caught up.' ?></p>
            <div class="family-actions">
                <?php if ($unreadCount): ?>
                    <button type="button" class="btn btn-primary" data-notification-action="mark_all_read">Mark all read</button>
                <?php endif; ?>
                <?php if ($hasRead): ?>
                    <button type="button" class="btn" data-notification-action="confirm_clear" aria-haspopup="dialog" aria-controls="clearConfirmModal">Clear read</button>
                <?php endif; ?>
                <button type="button" class="btn" data-notification-action="preferences" aria-haspopup="dialog" aria-controls="preferencesModal"><span aria-hidden="true">⚙️</span> Settings</button>
            </div>
        </div>
        <?php renderFamilyScene('family'); ?>
    </header>

    <nav class="notifications-filters" aria-label="Filter notifications">
        <?php foreach ($notifTypes as $key => $type):
            $count = match ($key) {
                'all' => 0,
                'unread' => $unreadCount,
                default => $typeCounts[$key]['unread'] ?? 0,
            };
            // Only show the kinds you actually have, plus the one you are looking at.
            $shown = $key === 'all' || $key === $filter
                || ($key === 'unread' ? $unreadCount > 0 : isset($typeCounts[$key]));
            if (!$shown) continue;
            ?>
            <a href="<?= $key === 'all' ? '/notifications/' : '?filter=' . $key ?>" class="notification-chip"
                data-notification-filter="<?= $key ?>" <?= $key === $filter ? 'aria-current="page"' : '' ?>>
                <?php if (isset($type['icon'])): ?><span aria-hidden="true"><?= $type['icon'] ?></span><?php endif; ?>
                <?= $type['label'] ?>
                <?php if ($count): ?><span class="chip-count"><?= $count ?><?php if ($key !== 'unread'): ?><span class="sr-only"> unread</span><?php endif; ?></span><?php endif; ?>
            </a>
        <?php endforeach; ?>
    </nav>

    <?php if (!$notifications): ?>
        <section class="notifications-empty">
            <span class="notifications-empty-icon" aria-hidden="true">🔔</span>
            <h2 class="family-section-title"><?= $filter === 'unread' || ($filter === 'all' && !$hasRead) ? 'You’re all caught up' : 'Nothing here yet' ?></h2>
            <p><?= match (true) {
                $filter === 'unread' => 'No unread notifications.',
                $filter === 'all' => 'Messages, reminders and family updates will appear here.',
                default => 'There are no ' . strtolower($notifTypes[$filter]['label']) . ' notifications.',
            } ?></p>
            <?php if ($filter !== 'all'): ?>
                <a href="/notifications/" class="btn btn-primary" data-notification-filter="all">View all</a>
            <?php endif; ?>
        </section>
    <?php else: ?>
        <?php foreach ($days as $day => $group): ?>
            <section class="notification-day" aria-labelledby="notification-day-<?= $day ?>">
                <h2 class="notification-day-title" id="notification-day-<?= $day ?>"><?= htmlspecialchars($group['heading']) ?></h2>
                <ul class="notification-list">
                    <?php foreach ($group['cards'] as $card):
                        $members = $card['members'];
                        $notif = $members[0];
                        $count = count($members);
                        $unreadMembers = count(array_filter($members, static fn(array $item): bool => !$item['is_read']));
                        $isRead = $unreadMembers === 0;
                        $type = $notifTypes[$notif['type']] ?? $notifTypes['system'];
                        $isGameRound = $notif['type'] === 'who_did_that';
                        $ids = implode(',', array_map(static fn(array $item): int => (int) $item['id'], $members));
                        $authorId = (int) $notif['from_user_id'];
                        $folded = $card['chat'] && $count > 1;
                        $link = notificationLink($folded ? '/messages/' : $notif['action_url']);
                        $author = $authorId ? ($notif['full_name'] ?? 'Family member') : ($isGameRound ? 'Family Arcade' : null);
                        $senders = [];
                        foreach ($members as $member) {
                            $senders[(int) $member['from_user_id']] ??= $member['full_name'] ?? $member['title'];
                        }
                        // In a folded chat card each line names its sender by first name, unless two share it.
                        $firstNames = array_map(static fn(string $name): string => strtok($name, ' ') ?: $name, $senders);
                        $lineNames = count(array_unique($firstNames)) === count($firstNames) ? $firstNames : $senders;
                        $title = $folded ? 'Family chat' : $notif['title'];
                        ?>
                        <li class="notification-item" data-notification-ids="<?= $ids ?>" <?= $isRead ? '' : 'data-unread' ?>>
                            <article class="notification-card<?= $link ? ' is-link' : '' ?>">
                                <span class="notification-visual" aria-hidden="true">
                                    <?php
                                    $faces = array_slice(array_filter(array_keys($senders), static fn(int $id): bool => $id > 0 && is_file(avatarPath($id))), 0, $folded ? 2 : 1);
                                    if ($faces): foreach ($faces as $face): ?>
                                        <img class="notification-avatar" src="<?= avatarUrl($face) ?>" alt="" loading="lazy">
                                    <?php endforeach; ?>
                                        <span class="notification-badge"><?= htmlspecialchars($type['icon'] ?? '🔔') ?></span>
                                    <?php else: ?>
                                        <span class="notification-type-icon"><?= htmlspecialchars($notif['icon'] ?: ($type['icon'] ?? $notifTypes['system']['icon'])) ?></span>
                                    <?php endif; ?>
                                </span>
                                <div class="notification-detail">
                                    <p class="notification-meta">
                                        <span><?= $type['label'] ?></span>
                                        <?php if ($author && !$card['chat']): ?><span><?= htmlspecialchars($author) ?></span><?php endif; ?>
                                        <time datetime="<?= $card['at']->format(DATE_ATOM) ?>"><?= formatTimeAgo((int) $notif['seconds_ago'], $card['at']) ?></time>
                                    </p>
                                    <h3 class="notification-title">
                                        <?php if ($link): ?>
                                            <a class="notification-open" href="<?= htmlspecialchars($link) ?>" data-notification-action="open"><?= htmlspecialchars($title) ?></a>
                                        <?php else: ?>
                                            <?= htmlspecialchars($title) ?>
                                        <?php endif; ?>
                                        <?php if (!$isRead): ?><span class="notification-unread-dot"><span class="sr-only">Unread</span></span><?php endif; ?>
                                    </h3>
                                    <?php if ($folded): ?>
                                        <ul class="notification-lines">
                                            <?php foreach (array_reverse(array_slice($members, 0, 3)) as $line): ?>
                                                <li><strong><?= htmlspecialchars($lineNames[(int) $line['from_user_id']]) ?>:</strong> <?= htmlspecialchars($line['message']) ?></li>
                                            <?php endforeach; ?>
                                        </ul>
                                        <p class="notification-more">
                                            <?= $unreadMembers ? ($unreadMembers === 1 ? '1 new message' : "$unreadMembers new messages") : "$count messages" ?>
                                            <?php if ($count > 3): ?> · <?= $count - 3 ?> earlier<?php endif; ?>
                                        </p>
                                    <?php elseif ($notif['message']): ?>
                                        <p class="notification-message"><?= htmlspecialchars($notif['message']) ?></p>
                                    <?php endif; ?>
                                    <?php if ($isGameRound && $link): ?><span class="notification-cta">Play round</span><?php endif; ?>
                                </div>
                                <div class="notification-actions">
                                    <?php if (!$isRead): ?>
                                        <button type="button" class="notifications-icon" aria-label="Mark as read" title="Mark as read" data-notification-action="mark_read">✓</button>
                                    <?php endif; ?>
                                    <button type="button" class="notifications-icon" aria-label="Delete" title="Delete" data-notification-action="delete_notification">×</button>
                                </div>
                            </article>
                        </li>
                    <?php endforeach; ?>
                </ul>
            </section>
        <?php endforeach; ?>
        <?php if (count($notifications) >= 200): ?>
            <p class="notifications-limit">Showing your 200 most recent notifications.</p>
        <?php endif; ?>
    <?php endif; ?>
</main>

<?php if ($ajax) exit; ?>

<dialog id="clearConfirmModal" class="notifications-dialog" aria-labelledby="clearNotificationsTitle">
    <div class="notifications-dialog-inner">
        <header>
            <h2 id="clearNotificationsTitle">Clear read notifications?</h2>
            <button type="button" class="notifications-icon" aria-label="Close" data-notification-action="close">×</button>
        </header>
        <p>This permanently deletes your read notifications. Unread ones stay.</p>
        <div class="notification-dialog-actions">
            <button type="button" class="btn" data-notification-action="close" autofocus>Cancel</button>
            <button type="button" class="btn btn-danger" data-notification-action="clear_all">Clear read</button>
        </div>
    </div>
</dialog>

<dialog id="preferencesModal" data-csrf="<?= htmlspecialchars(CSRF::generate()) ?>" class="notifications-dialog notifications-dialog-wide" aria-labelledby="notificationSettingsTitle">
    <div class="notifications-dialog-inner">
        <header>
            <h2 id="notificationSettingsTitle">Notification settings</h2>
            <button type="button" class="notifications-icon" aria-label="Close" data-notification-action="close">×</button>
        </header>
        <div id="preferencesContent" aria-live="polite"></div>
    </div>
</dialog>

<?php require __DIR__ . '/../shared/components/footer.php'; ?>
