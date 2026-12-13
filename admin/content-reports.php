<?php
declare(strict_types=1);

/**
 * Content report queue for the Relatives team (platform administrators only).
 *
 * Family members report a chat message with Report in the chat menu
 * (messages/api/report.php). Each report is reviewed here and ends as:
 *   removed   - the message is deleted for the family, as if a family admin deleted it
 *   dismissed - the message stays
 */

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/ui.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user || !adminPlatformAccess($user)) {
    http_response_code(403);
    exit('Forbidden');
}

const REPORT_REASON_LABELS = [
    'harassment' => 'Bullying or harassment',
    'threat' => 'Threats or violence',
    'sexual' => 'Sexual content',
    'child_safety' => 'Child safety',
    'hate' => 'Hate speech',
    'other' => 'Something else',
];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    adminCheckCsrf();
    $reportId = filter_input(INPUT_POST, 'report_id', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $decision = $_POST['decision'] ?? '';
    if (!$reportId || !in_array($decision, ['remove', 'dismiss'], true)) {
        adminRedirect('/admin/content-reports.php', 'Choose a valid decision.', false);
    }

    try {
        $db->beginTransaction();
        $find = $db->prepare("SELECT content_type, content_id FROM content_reports WHERE id = ? AND status = 'open' FOR UPDATE");
        $find->execute([$reportId]);
        $report = $find->fetch(PDO::FETCH_ASSOC);
        if (!$report) {
            $db->rollBack();
            adminRedirect('/admin/content-reports.php', 'That report has already been reviewed.', false);
        }

        if ($decision === 'remove') {
            if ($report['content_type'] === 'message') {
                // The same soft delete as messages/api/delete.php, so every phone drops the message.
                $db->prepare('UPDATE messages SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL')
                    ->execute([$report['content_id']]);
            }
            // Every open report about the same content is settled by the removal.
            $db->prepare("UPDATE content_reports SET status = 'removed', operator_id = ?, reviewed_at = NOW()
                WHERE content_type = ? AND content_id = ? AND status = 'open'")
                ->execute([$user['id'], $report['content_type'], $report['content_id']]);
            $message = 'The message was removed from the family chat.';
        } else {
            $db->prepare("UPDATE content_reports SET status = 'dismissed', operator_id = ?, reviewed_at = NOW() WHERE id = ?")
                ->execute([$user['id'], $reportId]);
            $message = 'Report dismissed. The message stays in the chat.';
        }
        $db->commit();
    } catch (PDOException $exception) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        error_log('Could not record a content report decision: ' . $exception->getMessage());
        adminRedirect('/admin/content-reports.php', 'Could not record the decision. Try again.', false);
    }
    adminRedirect('/admin/content-reports.php', $message);
}

$columns = 'r.id, r.family_id, r.reason, r.details, r.content_text, r.media_path, r.status, r.created_at, r.reviewed_at,
    reporter.email AS reporter_email, author.email AS author_email, author.full_name AS author_name';
$joins = 'FROM content_reports r
    LEFT JOIN users reporter ON reporter.id = r.reporter_id
    LEFT JOIN users author ON author.id = r.author_id';
$open = $db->query("SELECT $columns $joins WHERE r.status = 'open' ORDER BY r.created_at, r.id")->fetchAll(PDO::FETCH_ASSOC);
$reviewed = $db->query("SELECT $columns $joins WHERE r.status <> 'open' ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 20")
    ->fetchAll(PDO::FETCH_ASSOC);

$showReport = static function (array $report, bool $decide): void {
    $reason = REPORT_REASON_LABELS[$report['reason']] ?? $report['reason'];
    ?>
    <article class="admin-card admin-report">
        <header>
            <h3>Report <?= (int) $report['id'] ?>: <?= adminEscape($reason) ?></h3>
            <p><?= adminEscape(adminDate($report['created_at'])) ?> · Family <?= (int) $report['family_id'] ?></p>
        </header>
        <?php if (trim((string) $report['content_text']) !== ''): ?>
            <blockquote><?= nl2br(adminEscape($report['content_text'])) ?></blockquote>
        <?php endif; ?>
        <?php if (trim((string) $report['media_path']) !== ''): ?>
            <p class="admin-section-note">This message has an attachment. Attachments are private to the family and are not shown here.</p>
        <?php endif; ?>
        <dl>
            <div><dt>Sent by</dt><dd><?= adminEscape($report['author_name'] ?? 'Deleted account') ?><?= $report['author_email'] ? ' (' . adminEscape($report['author_email']) . ')' : '' ?></dd></div>
            <div><dt>Reported by</dt><dd><?= adminEscape($report['reporter_email'] ?? 'Deleted account') ?></dd></div>
            <?php if ($report['details'] !== ''): ?>
                <div><dt>Reporter’s note</dt><dd><?= nl2br(adminEscape($report['details'])) ?></dd></div>
            <?php endif; ?>
            <?php if (!$decide): ?>
                <div><dt>Decision</dt><dd><?= $report['status'] === 'removed' ? 'Message removed' : 'Dismissed' ?>, <?= adminEscape(adminDate($report['reviewed_at'])) ?></dd></div>
            <?php endif; ?>
        </dl>
        <?php if ($decide): ?>
            <form method="post" class="admin-report-actions">
                <?= adminCsrfField() ?>
                <input type="hidden" name="report_id" value="<?= (int) $report['id'] ?>">
                <button type="submit" name="decision" value="remove" class="admin-button admin-danger">Remove message</button>
                <button type="submit" name="decision" value="dismiss" class="admin-button">Dismiss report</button>
            </form>
        <?php endif; ?>
    </article>
    <?php
};

$pageTitle = 'Content reports';
require __DIR__ . '/header.php';
?>

<main class="family-main admin-main">
    <?php adminHero('Content reports', 'Review chat messages that family members reported.'); ?>
    <?php adminNavigation($user, 'reports'); ?>
    <?php adminShowFlash(); ?>

    <section class="admin-section" aria-labelledby="openReportsTitle">
        <h2 class="family-section-title" id="openReportsTitle">Waiting for review</h2>
        <p class="admin-section-note">Remove message deletes it from the family chat for everyone. Dismiss report leaves the message where it is. For a report about a child’s safety or a threat of harm, also follow the law where you operate, which may require telling the authorities.</p>
        <?php if (!$open): ?>
            <p class="admin-card admin-empty">No reports are waiting.</p>
        <?php else: ?>
            <div class="admin-reports">
                <?php foreach ($open as $report) { $showReport($report, true); } ?>
            </div>
        <?php endif; ?>
    </section>

    <?php if ($reviewed): ?>
        <section class="admin-section" aria-labelledby="reviewedReportsTitle">
            <h2 class="family-section-title" id="reviewedReportsTitle">Recently reviewed</h2>
            <div class="admin-reports">
                <?php foreach ($reviewed as $report) { $showReport($report, false); } ?>
            </div>
        </section>
    <?php endif; ?>
</main>

<?php require __DIR__ . '/../shared/components/footer.php'; ?>
