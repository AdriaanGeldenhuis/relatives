<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/bootstrap.php';
require_once __DIR__ . '/ui.php';
require_once __DIR__ . '/../core/native_app.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user || !in_array($user['role'], ['owner', 'admin'], true)) {
    header('Location: ' . ($user ? '/home/' : '/login.php'));
    exit;
}
$isOwner = $user['role'] === 'owner';

$status = null;
try {
    $status = (new SubscriptionManager($db))->getFamilySubscriptionStatus((int)$user['family_id']);
} catch (Throwable $e) {
    error_log('Family subscription screen: ' . $e->getMessage());
}
// Only the plans the app stores sell. Both stores use the same three monthly product ids.
$plansQuery = $db->prepare("
    SELECT name, code, billing_period, price_cents, currency, max_members
    FROM plans WHERE is_active = 1 AND code IN (?, ?, ?) ORDER BY price_cents, id");
$plansQuery->execute(SubscriptionManager::GOOGLE_PLAY_MONTHLY_PRODUCTS);
$plans = $plansQuery->fetchAll();
// Inside the apps the store shows the price in the buyer's own currency, so this page does not repeat one.
$inApp = relatives_native_app() !== null;
$currentPlanName = null;
foreach ($plans as $plan) {
    if ($plan['code'] === ($status['plan_code'] ?? null)) {
        $currentPlanName = $plan['name'];
    }
}

// Both apps open their own store purchase screen for /upgrade/.
$subscribeLink = relatives_native_app() !== null ? '/upgrade/' : 'relatives://subscription';
$manageLink = match ($status['provider'] ?? '') {
    'google_play' => 'https://play.google.com/store/account/subscriptions',
    'apple_app_store' => 'https://apps.apple.com/account/subscriptions',
    default => null
};
// Apple rejects apps whose screens name other platforms: in the iPhone app, a plan bought through
// Google Play is described without naming the store or linking to it.
$iosApp = relatives_native_app() === 'ios';
$managedElsewhere = $iosApp && ($status['provider'] ?? '') === 'google_play';
if ($managedElsewhere) {
    $manageLink = null;
}
$pageTitle = 'Your subscription';
require __DIR__ . '/header.php';
?>

<main class="family-main admin-main">
    <?php adminHero('Your subscription', 'Check your family’s subscription and compare the available plans.'); ?>
    <?php adminNavigation($user, 'subscription'); ?>

    <?php
    [$statusTitle, $statusDetail] = match ($status['status'] ?? '') {
        'active' => ['Subscription active', 'Current period ends ' . adminDate($status['current_period_end'])],
        'trial' => ['Free trial', 'Trial ends ' . adminDate($status['trial_ends_at'])],
        'locked', 'expired' => ['Trial ended', 'Subscribe in the Relatives app to restore editing.'],
        default => ['Subscription status unavailable', 'Refresh this page to try again.']
    };
    ?>
    <section class="admin-banner" aria-labelledby="subscriptionStatus">
        <div>
            <h2 id="subscriptionStatus"><?= $statusTitle ?></h2>
            <p><?= adminEscape($statusDetail) ?></p>
            <?php if ($currentPlanName !== null): ?><p><?= adminEscape($currentPlanName) ?> plan</p><?php endif; ?>
        </div>
        <?php if ($isOwner && $managedElsewhere): ?>
            <p>It is managed in the store where it was bought.</p>
        <?php elseif ($isOwner && $manageLink): ?>
            <a class="admin-button admin-primary" href="<?= $manageLink ?>">Manage in store</a>
        <?php elseif ($isOwner && $plans && ($status['status'] ?? '') !== 'active'): ?>
            <a class="admin-button admin-primary" href="<?= $subscribeLink ?>">Subscribe in the app</a>
        <?php elseif (!$isOwner): ?>
            <p>The family owner manages the subscription.</p>
        <?php endif; ?>
    </section>

    <?php if ($plans): ?>
        <section class="admin-section" aria-labelledby="availableTitle">
            <h2 class="family-section-title" id="availableTitle">Available plans</h2>
            <p class="admin-section-note">All plans include shopping lists, notes, messaging and location sharing. Plans renew every month until cancelled. <?= $inApp ? 'Your app store shows the price when you choose a plan.' : 'Purchases are handled in the Relatives mobile app, where your app store shows the price in your currency.' ?></p>
            <?php foreach (['monthly' => 'Monthly', 'yearly' => 'Yearly'] as $period => $label): ?>
                <?php $periodPlans = array_filter($plans, static fn(array $plan): bool => $plan['billing_period'] === $period); ?>
                <?php if (!$periodPlans) continue; ?>
                <h3 class="admin-subheading"><?= $label ?></h3>
                <div class="admin-plans">
                    <?php foreach ($periodPlans as $plan): ?>
                        <article class="admin-card admin-plan admin-public-plan">
                            <h4><?= adminEscape($plan['name']) ?></h4>
                            <?php if (!$inApp): ?>
                            <p class="admin-public-price"><?= adminEscape(adminMoney((int)$plan['price_cents'], $plan['currency'])) ?>
                                <small>/ <?= $period === 'monthly' ? 'month' : 'year' ?></small></p>
                            <?php endif; ?>
                            <p><?= (int)$plan['max_members'] === 0 ? 'Unlimited family members' : 'Up to ' . (int)$plan['max_members'] . ' family members' ?></p>
                        </article>
                    <?php endforeach; ?>
                </div>
            <?php endforeach; ?>
        </section>
    <?php else: ?>
        <p class="admin-empty admin-card">There are no plans available right now.</p>
    <?php endif; ?>

    <section class="admin-section" aria-labelledby="faqTitle">
        <h2 class="family-section-title" id="faqTitle">Subscription questions</h2>
        <div class="admin-faq admin-card">
            <?php if ($iosApp): ?>
            <details><summary>Where do I subscribe?</summary><p>Choose Subscribe in the app and pick a plan. The App Store handles your payment.</p></details>
            <?php else: ?>
            <details><summary>Where do I subscribe?</summary><p>Open Relatives on Android or iOS and choose a plan in the app. Google Play or the App Store handles your payment.</p></details>
            <?php endif; ?>
            <details><summary>How do I cancel?</summary><p>Manage or cancel your subscription in the account settings of the store where you subscribed.</p></details>
            <details><summary>What happens when my trial ends?</summary><p>You can still view your family data. Subscribe to add or edit it again.</p></details>
        </div>
    </section>
</main>

<?php require __DIR__ . '/../shared/components/footer.php'; ?>
