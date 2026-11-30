<?php
declare(strict_types=1);

require_once __DIR__ . '/../../../core/session_boot.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
header('CDN-Cache-Control: no-store');

function forgeReply(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

if (empty($_SESSION['user_id'])) {
    forgeReply(['error' => 'Sign in to sync BlockForge.', 'code' => 'signed_out'], 401);
}

require_once __DIR__ . '/../../../core/bootstrap.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user) {
    forgeReply(['error' => 'Sign in to sync BlockForge.', 'code' => 'signed_out'], 401);
}
$userId = (int) $user['id'];
$familyId = (int) $user['family_id'];
session_write_close();

function forgeInput(int $userId, ?int $familyId = null): array
{
    $contentType = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '', 2)[0]));
    $input = $contentType === 'application/json' ? json_decode(file_get_contents('php://input', false, null, 0, 8193), true) : null;
    if (!is_array($input)) forgeReply(['error' => 'Invalid request.'], 400);

    foreach (['expected_user_id' => $userId, 'expected_family_id' => $familyId] as $key => $id) {
        $expected = $input[$key] ?? null;
        if ($id !== null && $expected !== null && $expected !== $id && $expected !== (string) $id) {
            $familyChanged = $key === 'expected_family_id';
            forgeReply([
                'error' => $familyChanged ? 'This turn belongs to your previous family.' : 'This score belongs to a different account.',
                'code' => $familyChanged ? 'family_changed' : 'account_changed'
            ], 409);
        }
    }
    return $input;
}

function forgeDaySeed(PDO $db, string $date): string
{
    $stmt = $db->prepare('SELECT seed FROM blockforge_daily WHERE date = ?');
    $stmt->execute([$date]);
    return $stmt->fetchColumn() ?: substr(hash('sha256', 'blockforge_daily_' . $date . '_v1'), 0, 16);
}
