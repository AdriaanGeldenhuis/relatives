<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=%2Fgames%2Fmirthmora%2F', true, 302);
    exit;
}

require_once __DIR__ . '/../../core/bootstrap.php';

if (!(new Auth($db))->getCurrentUser()) {
    header('Location: /login.php?session_expired=1', true, 302);
    exit;
}

session_write_close();

$shell = __DIR__ . '/.shell.html';
if (!is_readable($shell)) {
    http_response_code(503);
    echo 'MIRTHMORA is temporarily unavailable. Please try again shortly.';
    exit;
}

header('Content-Type: text/html; charset=utf-8');
readfile($shell);
