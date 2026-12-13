<?php
declare(strict_types=1);

/**
 * REPORT MESSAGE API
 * POST JSON: {message_id, reason, details?}
 *
 * Files a report about another family member's chat message for the Relatives
 * team to review at /admin/content-reports.php. The message stays in the chat
 * until the team decides. Reporting works in view-only mode too: it never
 * depends on a subscription.
 */

require_once __DIR__ . '/../../core/session_boot.php';
require_once __DIR__ . '/../../core/CSRF.php';
header('Content-Type: application/json');

$reply = static function (int $status, bool $success, string $message): never {
    http_response_code($status);
    echo json_encode(['success' => $success, 'message' => $message]);
    exit;
};

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    $reply(405, false, 'Method not allowed');
}
if (!isset($_SESSION['user_id'])) {
    $reply(401, false, 'Not authenticated');
}
if (!CSRF::validate($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
    $reply(403, false, 'Reload chat and try again.');
}

require_once __DIR__ . '/../../core/bootstrap.php';
require_once __DIR__ . '/../../core/request_limit.php';

const REPORT_REASONS = ['harassment', 'threat', 'sexual', 'child_safety', 'hate', 'other'];
const REPORT_DETAILS_LENGTH = 500;
const REPORTS_PER_DAY = 20;

try {
    $userId = (int) $_SESSION['user_id'];
    $input = json_decode((string) file_get_contents('php://input'), true);
    $input = is_array($input) ? $input : [];

    $messageId = filter_var($input['message_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $reason = is_string($input['reason'] ?? null) ? $input['reason'] : '';
    $details = is_string($input['details'] ?? null) ? trim($input['details']) : '';

    if ($messageId === false || $messageId === null) {
        $reply(400, false, 'Choose a message to report.');
    }
    if (!in_array($reason, REPORT_REASONS, true)) {
        $reply(400, false, 'Choose what is wrong with this message.');
    }
    if (mb_strlen($details) > REPORT_DETAILS_LENGTH) {
        $reply(400, false, 'Keep the details under ' . REPORT_DETAILS_LENGTH . ' characters.');
    }

    $account = $db->prepare("SELECT family_id FROM users WHERE id = ? AND status = 'active'");
    $account->execute([$userId]);
    $familyId = $account->fetchColumn();
    if ($familyId === false) {
        $reply(401, false, 'Not authenticated');
    }

    // Only a message in the reporter's own family, so a report cannot be used to read another family's chat.
    $lookup = $db->prepare(
        'SELECT user_id, content, media_path FROM messages WHERE id = ? AND family_id = ? AND deleted_at IS NULL'
    );
    $lookup->execute([$messageId, $familyId]);
    $message = $lookup->fetch(PDO::FETCH_ASSOC);
    if (!$message) {
        $reply(404, false, 'That message is no longer in the chat.');
    }
    if ((int) $message['user_id'] === $userId) {
        $reply(400, false, 'This is your own message. You can delete it instead.');
    }

    $existing = $db->prepare(
        "SELECT 1 FROM content_reports WHERE reporter_id = ? AND content_type = 'message' AND content_id = ?"
    );
    $existing->execute([$userId, $messageId]);
    if ($existing->fetchColumn()) {
        $reply(200, true, 'You have already reported this message. The Relatives team will review it.');
    }

    $wait = relatives_request_limit($db, 'report:' . $userId, REPORTS_PER_DAY, 86400);
    if ($wait !== null) {
        header('Retry-After: ' . $wait);
        $reply(429, false, 'You have sent a lot of reports today. Email support@relatives.co.za if you need help now.');
    }

    // INSERT IGNORE: two taps at once file one report.
    $db->prepare(
        "INSERT IGNORE INTO content_reports
            (family_id, reporter_id, content_type, content_id, author_id, reason, details, content_text, media_path)
         VALUES (?, ?, 'message', ?, ?, ?, ?, ?, ?)"
    )->execute([
        $familyId, $userId, $messageId, $message['user_id'], $reason, $details,
        $message['content'], $message['media_path'],
    ]);
    $reportId = (int) $db->lastInsertId();

    // Optional: email the team that a report is waiting. The email carries no reported content.
    $notify = trim((string) ($_ENV['CONTENT_REPORTS_EMAIL'] ?? ''));
    if ($reportId > 0 && class_exists('EmailService') && filter_var($notify, FILTER_VALIDATE_EMAIL)) {
        try {
            (new EmailService())->sendContentReportNotice($notify, $reportId);
        } catch (Throwable $exception) {
            error_log('Could not send the content report notice: ' . $exception->getMessage());
        }
    }

    $reply(200, true, 'Thanks. The Relatives team will review this message.');
} catch (PDOException $exception) {
    error_log('Could not file a message report: ' . $exception->getMessage());
    $reply(503, false, 'Could not send the report. Try again, or email support@relatives.co.za.');
}
