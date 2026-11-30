<?php
declare(strict_types=1);

require_once __DIR__ . '/../../../core/session_boot.php';
require_once __DIR__ . '/FlashHelper.php';
require_once __DIR__ . '/FlashRounds.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
header('CDN-Cache-Control: no-store');

function flashReply(array $payload, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    exit;
}

function flashRequest(string $method): array
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
        header('Allow: ' . $method);
        flashReply(['success' => false, 'error' => 'Method not allowed.'], 405);
    }
    if (empty($_SESSION['user_id'])) flashReply(['success' => false, 'error' => 'Sign in to play ranked Flash.'], 401);

    require __DIR__ . '/../../../core/bootstrap.php';
    $user = (new Auth($db))->getCurrentUser();
    if (!$user) flashReply(['success' => false, 'error' => 'Sign in to play ranked Flash.'], 401);
    $token = (string) ($user['csrf_token'] ?? '');
    session_write_close();

    $input = [];
    if ($method === 'POST') {
        $type = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '', 2)[0]));
        if ($token === '' || !hash_equals($token, $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) {
            flashReply(['success' => false, 'error' => 'Reload Flash Challenge to reconnect.'], 403);
        }
        $input = $type === 'application/json' ? json_decode(file_get_contents('php://input', false, null, 0, 8193), true) : null;
        if (!is_array($input)) flashReply(['success' => false, 'error' => 'Invalid request.'], 400);
    }
    return [$db, (int) $user['id'], (int) $user['family_id'], $input];
}

function flashFail(Throwable $error): never
{
    error_log('Flash Challenge: ' . $error->getMessage());
    flashReply(['success' => false, 'error' => 'Flash Challenge couldn’t connect. Try again.'], 500);
}
