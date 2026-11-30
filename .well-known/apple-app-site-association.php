<?php
declare(strict_types=1);

/**
 * Apple App Site Association for the iPhone app: Universal Links (links to the site open in the
 * app) and password AutoFill on the login page. Served at
 * /.well-known/apple-app-site-association (no extension) by the rewrite in /.htaccess.
 *
 * The Apple Developer Team ID is read from APPLE_TEAM_ID in the site's .env, so nothing is
 * hard-coded here. Until it is set, this answers 404 and iPhones open links in Safari as before.
 * Apple's CDN fetches the file without cookies and without following redirects, so this file
 * reads only that one setting and starts no session.
 */

if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
    http_response_code(405);
    header('Allow: GET, HEAD');
    exit;
}

$teamId = '';
$envFile = __DIR__ . '/../.env';
if (is_readable($envFile)) {
    // Read as core/bootstrap.php reads it: spaces around "=" and quotes are allowed.
    foreach (file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        $parts = explode('=', $line, 2);
        if (count($parts) === 2 && trim($parts[0]) === 'APPLE_TEAM_ID') {
            $teamId = trim(trim($parts[1]), "\"'");
        }
    }
}

header('X-Content-Type-Options: nosniff');
if (!preg_match('/^[A-Z0-9]{10}$/D', $teamId)) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    exit;
}

$appId = $teamId . '.za.co.relatives.app';
header('Content-Type: application/json');
header('Cache-Control: public, max-age=3600');
echo json_encode([
    'applinks' => [
        'details' => [[
            'appIDs' => [$appId],
            'components' => [
                // Endpoints, files and sign-out stay in the browser.
                ['/' => '/api/*', 'exclude' => true],
                ['/' => '/*/api/*', 'exclude' => true],
                ['/' => '/uploads/*', 'exclude' => true],
                ['/' => '/saves/*', 'exclude' => true],
                ['/' => '/.well-known/*', 'exclude' => true],
                ['/' => '/logout.php', 'exclude' => true],
                ['/' => '/*'],
            ],
        ]],
    ],
    'webcredentials' => ['apps' => [$appId]],
], JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
