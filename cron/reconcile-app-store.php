<?php
declare(strict_types=1);

/**
 * Hourly safety net for iPhone subscriptions, beside App Store Server Notifications: asks Apple
 * for the current state of each recent App Store subscription and renews or expires it.
 * The App Store twin of reconcile-google-play.php, with two differences: a subscription is due
 * again after 50 minutes, so a job that runs every hour really checks each one every hour, and
 * lapsed subscriptions are followed for 65 days, because Apple keeps retrying a failed payment
 * for up to 60.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

$_SERVER['REQUEST_METHOD'] = 'GET';
require_once __DIR__ . '/../core/bootstrap.php';

$verifier = new AppleAppStoreVerifier();
if (!$verifier->isConfigured()) {
    fwrite(STDERR, "App Store Server API key is not configured.\n");
    exit(1);
}

$lockName = 'relatives:app-store-reconcile';
$getLock = $db->prepare('SELECT GET_LOCK(?, 0)');
$getLock->execute([$lockName]);
if ((int) $getLock->fetchColumn() !== 1) {
    exit(0);
}

$manager = new SubscriptionManager($db);
$cursor = 0;
$checked = 0;
$failed = 0;
try {
    $select = $db->prepare("
        SELECT id, family_id, store_purchase_token
        FROM subscriptions
        WHERE id > ? AND provider = 'apple_app_store' AND status IN ('active', 'paused', 'expired')
            AND store_purchase_token IS NOT NULL
            AND expires_at >= DATE_SUB(NOW(), INTERVAL 65 DAY)
            AND (last_verified_at IS NULL OR last_verified_at < DATE_SUB(NOW(), INTERVAL 50 MINUTE))
        ORDER BY id LIMIT 50
    ");
    do {
        $select->execute([$cursor]);
        $subscriptions = $select->fetchAll();
        foreach ($subscriptions as $subscription) {
            $cursor = (int) $subscription['id'];
            $original = $subscription['store_purchase_token'];
            try {
                $result = $verifier->subscriptionStatus($original);
                if (!$result['ok']) {
                    if ($result['status'] === 'unavailable') {
                        throw new RuntimeException('App Store Server API unavailable.');
                    }
                    $failed++;
                    continue;
                }
                $familyId = (int) $subscription['family_id'];
                if ($result['status'] === 'active' && AppleAppStoreVerifier::allowedFor($familyId, $result)) {
                    $manager->activateSubscription($familyId, 'apple_app_store', $result['product_id'], $original, $result);
                } else {
                    // Lapsed, refunded, or a sandbox subscription of a family no longer on the test list.
                    $manager->expireStoreSubscription($cursor, 'apple_app_store',
                        $result['status'] === 'active' ? date('Y-m-d H:i:s') : $result['expiry_time']);
                }
                $checked++;
            } catch (DomainException $error) {
                $failed++;
                fwrite(STDERR, "App Store subscription binding conflict for row $cursor.\n");
            }
        }
    } while (count($subscriptions) === 50);
} catch (Throwable $error) {
    $failed++;
    fwrite(STDERR, "App Store reconciliation stopped before reaching the end of the queue.\n");
} finally {
    $release = $db->prepare('SELECT RELEASE_LOCK(?)');
    $release->execute([$lockName]);
}
printf("App Store reconciliation verified %d subscription(s), %d need retry or review.\n", $checked, $failed);
exit($failed === 0 ? 0 : 1);
