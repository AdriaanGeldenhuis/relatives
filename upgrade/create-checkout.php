<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/native_app.php';

if (relatives_native_app() !== null) {
    http_response_code(403);
    header('Content-Type: application/json');
    echo json_encode(['success' => false, 'error' => 'Manage your subscription in the store where you subscribed.']);
    exit;
}

require_once __DIR__ . '/../core/session_boot.php';

header('Content-Type: application/json');

if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['success' => false, 'error' => 'Not authenticated']);
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';

if (!class_exists('Yoco')) {
    http_response_code(503);
    echo json_encode(['success' => false, 'error' => 'Choose a subscription in the Relatives app.']);
    exit;
}

try {
    $auth = new Auth($db);
    $user = $auth->getCurrentUser();
    
    if (!$user) {
        throw new Exception('User not found');
    }
    
    // Only owner can upgrade
    if ($user['role'] !== 'owner') {
        throw new Exception('Only family owner can upgrade subscription');
    }
    
    $yoco = new Yoco($db);
    
    // Check if already Pro
    if ($yoco->isPro($user['family_id'])) {
        throw new Exception('Already subscribed to Pro');
    }
    
    // Create checkout
    $checkout = $yoco->createCheckout($user['family_id'], [
        'user_id' => (string)$user['id'],
        'user_email' => $user['email'],
        'family_name' => $user['family_name']
    ]);
    
    echo json_encode([
        'success' => true,
        'checkout' => $checkout
    ]);
    
} catch (Exception $e) {
    http_response_code(400);
    echo json_encode([
        'success' => false,
        'error' => $e->getMessage()
    ]);
}
