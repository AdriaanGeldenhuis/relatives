<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/bootstrap.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    Response::error('method_not_allowed', 405);
}

try {
    $auth = new Auth($db);
    $user = $auth->getCurrentUser();
    
    if (!$user) {
        http_response_code(401);
        echo json_encode(['ok' => false, 'error' => 'Not authenticated']);
        exit;
    }
    
    // Get family subscription details
    $stmt = $db->prepare("
        SELECT 
            s.id, s.provider, s.store_product_id, s.plan_id, s.status,
            s.current_period_start, s.expires_at, s.cancelled_at,
            f.name as family_name,
            f.created_at as family_created_at
        FROM subscriptions s
        JOIN families f ON s.family_id = f.id
        WHERE s.family_id = ?
        ORDER BY s.created_at DESC
        LIMIT 1
    ");
    $stmt->execute([$user['family_id']]);
    $subscription = $stmt->fetch();
    
    // Get subscription status
    $subscriptionManager = new SubscriptionManager($db);
    $status = $subscriptionManager->getFamilySubscriptionStatus($user['family_id']);
    $trialInfo = $subscriptionManager->getTrialInfo($user['family_id']);
    
    // Get payment history
    $stmt = $db->prepare("
        SELECT 
            id,
            provider,
            external_id,
            amount_cents,
            currency,
            status,
            created_at
        FROM payment_history
        WHERE family_id = ?
        ORDER BY created_at DESC
        LIMIT 10
    ");
    $stmt->execute([$user['family_id']]);
    $payments = $stmt->fetchAll();
    
    $familyId = (int) $user['family_id'];
    $owner = $db->prepare('SELECT owner_user_id FROM families WHERE id = ?');
    $owner->execute([$familyId]);
    $canManage = (int) $owner->fetchColumn() === (int) $user['id'];
    $google = new GooglePlayVerifier();
    $apple = new AppleAppStoreVerifier();

    echo json_encode([
        'ok' => true,
        'can_manage' => $canManage,
        'google_play' => $canManage && $google->isConfigured() ? [
            'account_id' => GooglePlayVerifier::familyAccountId($familyId),
            'product_ids' => $subscriptionManager->googlePlayProducts(),
        ] : null,
        // The iPhone app tags each purchase with this token (StoreKit appAccountToken).
        'apple_app_store' => $canManage && $apple->isConfigured() ? [
            'account_token' => AppleAppStoreVerifier::familyAccountToken($familyId),
            'product_ids' => $subscriptionManager->appStoreProducts(),
        ] : null,
        'subscription' => $subscription ?: null,
        'status' => $status,
        'trial' => $trialInfo,
        'payment_history' => $payments,
        'is_locked' => $subscriptionManager->isFamilyLocked($user['family_id'])
    ]);
    
} catch (Exception $e) {
    error_log('Subscription details error: ' . $e->getMessage());
    http_response_code(500);
    // The log has the detail; a database message does not belong in a reply.
    echo json_encode([
        'ok' => false,
        'error' => 'subscription_details_unavailable'
    ]);
}