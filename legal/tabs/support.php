<?php
require_once __DIR__ . '/../../core/native_app.php';
// Apple rejects apps whose screens name other platforms, so the iPhone app sees only its own store.
$supportInIosApp = relatives_native_app() === 'ios';
?>
<div class="doc-header">
    <h2 class="doc-title">Contact &amp; support</h2>
</div>

<div class="doc-body">
    <p class="doc-intro">How to reach the Relatives team, report a problem, and manage your account. You do not need to sign in to use this page.</p>

    <h3>1. Contact us</h3>
    <p>Relatives is operated by Relatives (Pty) Ltd.</p>
    <p>
        <strong>Help with the app or your account:</strong> <a href="mailto:support@relatives.co.za">support@relatives.co.za</a><br>
        <strong>Privacy and your data:</strong> <a href="mailto:privacy@relatives.co.za">privacy@relatives.co.za</a>
    </p>
    <p>Tell us the email address of your Relatives account and what happened, so we can help without asking again. Never send your password.</p>

    <h3>2. Report a message or a person</h3>
    <p>In the family chat, open the menu on the message and choose Report. Pick what is wrong and send it. The Relatives team reviews reports and can remove the message. Your family is not told who reported it.</p>
    <p>To report anything else, such as an answer from an AI feature, a name or picture, or how someone is using Relatives, email <a href="mailto:support@relatives.co.za">support@relatives.co.za</a>.</p>
    <p class="highlight">If a child may be in danger, or someone is at risk of harm, contact your local emergency services or police first. Relatives is not an emergency service.</p>

    <h3>3. Stop sharing your location</h3>
    <p>Use Stop sharing on the family map, or on Android the Location Tracking notification. To hide your position and history from your family across your account, turn off Location Sharing in Profile → Privacy &amp; Security. More detail is in the <a href="/legal/?doc=location">Location Tracking Policy</a>.</p>

    <h3>4. Manage or cancel a subscription</h3>
    <?php if ($supportInIosApp): ?>
    <p>Subscriptions are managed in the store where you subscribed. Open <a href="https://apps.apple.com/account/subscriptions">your App Store subscriptions</a> to change or cancel. A cancelled subscription stays active until the end of the period you paid for.</p>
    <?php else: ?>
    <p>Subscriptions are managed in the store where you subscribed. Open <a href="https://play.google.com/store/account/subscriptions">Google Play subscriptions</a> or <a href="https://apps.apple.com/account/subscriptions">App Store subscriptions</a> to change or cancel. A cancelled subscription stays active until the end of the period you paid for.</p>
    <?php endif; ?>
    <p>Refunds are handled by the store under its own rules.</p>

    <h3>5. Delete your account</h3>
    <p>Use Profile → Delete account in the app, or the <a href="/legal/delete-account.php">account deletion page</a>. If you cannot sign in, email <a href="mailto:privacy@relatives.co.za">privacy@relatives.co.za</a>.</p>
</div>
