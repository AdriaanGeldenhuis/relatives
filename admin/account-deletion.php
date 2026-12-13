<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/../core/AccountDeletion.php';
require_once __DIR__ . '/ui.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user || !adminPlatformAccess($user)) {
    http_response_code(403);
    exit('Forbidden');
}

$deletion = new AccountDeletion($db);

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    adminCheckCsrf();
    $id = filter_input(INPUT_POST, 'user_id', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);

    if (($_POST['action'] ?? '') === 'delete') {
        if (!$id || ($_POST['confirm'] ?? '') !== '1') {
            adminRedirect('/admin/account-deletion.php', 'Tick the box to confirm the deletion.', false);
        }
        $plan = $deletion->plan($id);
        if ($plan && $plan['family_id'] === 1 && $plan['new_owner'] !== null) {
            // Platform administrators are the admins of family 1. Making one of them the
            // owner would take these pages away from them.
            adminRedirect('/admin/account-deletion.php', 'This is the owner of the platform family. Give the family another owner in the database first.', false);
        }
        try {
            $result = $deletion->complete($id, (int) $user['id']);
        } catch (DomainException $exception) {
            adminRedirect('/admin/account-deletion.php', $exception->getMessage(), false);
        } catch (Throwable $exception) {
            error_log('Account deletion failed for user ' . $id . ': ' . $exception->getMessage());
            adminRedirect('/admin/account-deletion.php', 'The account could not be deleted. Nothing was changed.', false);
        }
        $message = 'Account ' . $id . ' deleted.';
        if ($result['family_deleted']) {
            $message .= ' It was the last member, so the family was deleted too.';
        }
        if ($result['new_owner_id']) {
            $message .= ' User ' . $result['new_owner_id'] . ' is the family owner now.';
        }
        if ($result['files_failed']) {
            $message .= ' ' . $result['files_failed'] . ' file(s) could not be removed. See the error log.';
        }
        adminRedirect('/admin/account-deletion.php', $message, !$result['files_failed']);
    }

    $status = $_POST['status'] ?? '';
    if (!$id || !in_array($status, ['in_progress', 'completed'], true)) {
        adminRedirect('/admin/account-deletion.php', 'Choose a valid outcome.', false);
    }
    $db->prepare("INSERT INTO account_deletion_outcomes (user_id, operator_id, status)
        SELECT user_id, ?, ? FROM account_deletion_requests WHERE user_id = ?
        ON DUPLICATE KEY UPDATE operator_id = VALUES(operator_id), status = VALUES(status), recorded_at = NOW()")
        ->execute([$user['id'], $status, $id]);
    adminRedirect('/admin/account-deletion.php', 'Outcome recorded.');
}

$requests = $db->query(
    'SELECT r.user_id, r.requested_at, u.email, u.family_id, o.status
     FROM account_deletion_requests r
     JOIN users u ON u.id = r.user_id
     LEFT JOIN account_deletion_outcomes o ON o.user_id = r.user_id
     ORDER BY r.requested_at ASC, r.user_id'
)->fetchAll();
$completed = $db->query(
    "SELECT o.user_id, o.recorded_at, o.operator_id
     FROM account_deletion_outcomes o
     LEFT JOIN users u ON u.id = o.user_id
     WHERE o.status = 'completed' AND u.id IS NULL
     ORDER BY o.recorded_at DESC, o.user_id DESC LIMIT 20"
)->fetchAll();
$pageTitle = 'Account deletion requests';
require __DIR__ . '/header.php';
?>

<main class="family-main admin-main">
    <?php adminHero('Account deletion requests', 'Review pending requests with the privacy team.'); ?>
    <?php adminNavigation($user, 'deletion'); ?>
    <?php adminShowFlash(); ?>

    <section class="admin-section" aria-labelledby="deletionTitle">
        <div class="admin-section-head">
            <h2 class="family-section-title" id="deletionTitle">Pending requests</h2>
            <?php if ($requests): ?>
                <label class="admin-filter" hidden>Search requests <input type="search" placeholder="Email or user ID" data-filter="requestRows"></label>
            <?php endif; ?>
        </div>
        <p class="admin-section-note">Delete account removes the member’s account and personal data, as the <a href="/legal/delete-account.php">deletion page</a> describes, and records the outcome. It cannot be undone. Requests are due within 30 days of the date received.</p>
        <?php if (!$requests): ?>
            <p class="admin-card admin-empty">No pending requests.</p>
        <?php else: ?>
            <div class="admin-reports" id="requestRows">
                <?php foreach ($requests as $request): ?>
                    <?php $plan = $deletion->plan((int) $request['user_id']); ?>
                    <article class="admin-card admin-report" data-search-row>
                        <header>
                            <h3><?= adminEscape($request['email']) ?></h3>
                            <p>User <?= (int) $request['user_id'] ?> · Family <?= (int) $request['family_id'] ?> · Received <?= adminEscape(adminDate($request['requested_at'])) ?></p>
                        </header>
                        <?php if ($plan): ?>
                            <ul class="admin-report-notes">
                                <?php if ($plan['deletes_family']): ?>
                                    <li>Last member of the family: the family and everything in it is deleted too.</li>
                                <?php elseif ($plan['new_owner'] !== null): ?>
                                    <li>Family owner: <?= adminEscape($plan['new_owner']) ?> becomes the owner. The family and its shared items stay.</li>
                                <?php else: ?>
                                    <li>The family and its shared items stay.</li>
                                <?php endif; ?>
                                <?php if ($plan['store_subscription']): ?>
                                    <li>The family has an active store subscription. Deleting the account does not cancel it; the person who bought it cancels it in the store.</li>
                                <?php endif; ?>
                                <?php if ($plan['open_reports']): ?>
                                    <li><?= (int) $plan['open_reports'] ?> open <a href="/admin/content-reports.php">content report<?= $plan['open_reports'] === 1 ? '' : 's' ?></a> involve<?= $plan['open_reports'] === 1 ? 's' : '' ?> this member. Review <?= $plan['open_reports'] === 1 ? 'it' : 'them' ?> first.</li>
                                <?php endif; ?>
                            </ul>
                        <?php endif; ?>
                        <form method="post" class="admin-report-actions">
                            <?= adminCsrfField() ?>
                            <input type="hidden" name="user_id" value="<?= (int) $request['user_id'] ?>">
                            <input type="hidden" name="action" value="delete">
                            <label><input type="checkbox" name="confirm" value="1" required> Delete this account permanently</label>
                            <button type="submit" class="admin-button admin-danger">Delete account</button>
                        </form>
                        <form method="post" class="admin-report-actions">
                            <?= adminCsrfField() ?>
                            <input type="hidden" name="user_id" value="<?= (int) $request['user_id'] ?>">
                            <label>Note for the team
                                <select name="status">
                                    <option value="in_progress" <?= $request['status'] === 'in_progress' ? 'selected' : '' ?>>In progress</option>
                                    <option value="completed" <?= $request['status'] === 'completed' ? 'selected' : '' ?>>Completed by hand</option>
                                </select>
                            </label>
                            <button type="submit" class="admin-button">Record</button>
                        </form>
                    </article>
                <?php endforeach; ?>
            </div>
            <p class="admin-card admin-empty" data-filter-empty="requestRows" hidden>No requests match your search.</p>
        <?php endif; ?>
    </section>

    <?php if ($completed): ?>
        <section class="admin-section" aria-labelledby="completedTitle">
            <h2 class="family-section-title" id="completedTitle">Completed deletions</h2>
            <p class="admin-section-note">The record that is kept: the account’s number, when it was deleted and who did it.</p>
            <div class="admin-table-wrap admin-card" tabindex="0" role="region" aria-labelledby="completedTitle">
                <table class="admin-table">
                    <thead><tr><th scope="col">User ID</th><th scope="col">Deleted</th><th scope="col">By user</th></tr></thead>
                    <tbody>
                        <?php foreach ($completed as $outcome): ?>
                            <tr>
                                <th scope="row"><?= (int) $outcome['user_id'] ?></th>
                                <td><?= adminEscape(adminDate($outcome['recorded_at'])) ?></td>
                                <td><?= (int) $outcome['operator_id'] ?></td>
                            </tr>
                        <?php endforeach; ?>
                    </tbody>
                </table>
            </div>
        </section>
    <?php endif; ?>
</main>

<?php require __DIR__ . '/../shared/components/footer.php'; ?>
