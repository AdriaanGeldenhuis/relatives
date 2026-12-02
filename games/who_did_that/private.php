<?php
declare(strict_types=1);

if (!isset($destination)) {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/links.php';
require_once __DIR__ . '/rounds.php';
require_once __DIR__ . '/../../core/session_boot.php';
require_once __DIR__ . '/../../core/CSRF.php';

header('Cache-Control: private, no-store');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header('Referrer-Policy: no-referrer');

if (empty($_SESSION['user_id'])) {
    header('Location: ' . whoDidThatLoginPath($destination), true, 302);
    exit;
}

require_once __DIR__ . '/../../core/bootstrap.php';
$user = (new Auth($db))->getCurrentUser();
if (!$user) {
    header('Location: ' . whoDidThatLoginPath($destination), true, 302);
    exit;
}

$rounds = new WhoDidThatRounds($db, (int) $user['family_id'], (int) $user['id']);
$csrf = CSRF::generate();

function whoDidThatRequireCsrf(): void
{
    $token = $_POST['csrf_token'] ?? null;
    if (!is_string($token) || !CSRF::validate($token)) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=UTF-8');
        exit('Please reload the page and try again.');
    }
}
