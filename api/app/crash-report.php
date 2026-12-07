<?php
declare(strict_types=1);

/**
 * Crash and ANR reports from the Android app (za.co.relatives.app diagnostics/CrashReporter.kt).
 *
 * POST JSON, signed in, Content-Type application/json:
 *   { "installation_id": "...", "app_version": "1.9.7", "version_code": 17, "sdk": 34,
 *     "device": "samsung SM-S918B",
 *     "reports": [ { "kind": "crash|anr|native|init", "occurred_ms": 1765000000000,
 *                    "description": "...", "trace": "...",
 *                    "app_version": "1.9.6", "version_code": 16 } ] }
 *
 * A report's own app_version and version_code (optional) name the version that crashed, which can
 * be older than the version sending it ("older" and 0 when the phone cannot tell which). Reports
 * that are not valid are skipped.
 *
 * Answers 204 when stored (repeats of the same report are ignored), 422 when no report is valid,
 * 429 once a person has sent 200 reports in a day. Rows are kept 90 days (maintenance/cleanup.php).
 */

require_once __DIR__ . '/../../core/bootstrap.php';

header('Cache-Control: private, no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Response::error('method_not_allowed', 405);
}
// A JSON content type cannot be sent cross-site without a CORS preflight, so a web page
// elsewhere cannot post reports in a signed-in visitor's name.
if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) {
    Response::error('unsupported_media_type', 415);
}
$user = (new Auth($db))->getCurrentUser();
if (!$user) {
    Response::error('not_authenticated', 401);
}
session_write_close();

const CRASH_REPORT_MAX_BODY = 400000;
const CRASH_REPORT_MAX_TRACE = 32768;
const CRASH_REPORT_DAILY_LIMIT = 200;

$raw = file_get_contents('php://input', false, null, 0, CRASH_REPORT_MAX_BODY + 1);
if (!is_string($raw) || strlen($raw) > CRASH_REPORT_MAX_BODY) {
    Response::error('too_large', 413);
}
$data = json_decode($raw, true);
if (!is_array($data) || !is_array($data['reports'] ?? null) || !array_is_list($data['reports'])
    || count($data['reports']) < 1 || count($data['reports']) > 10) {
    Response::error('invalid_request', 422);
}

$text = static function (mixed $value, int $bytes): string {
    if (!is_string($value)) {
        return '';
    }
    $value = mb_scrub(str_replace("\0", '', $value), 'UTF-8');
    return mb_strcut($value, 0, $bytes, 'UTF-8');
};
$number = static function (mixed $value, int $max): int {
    return is_int($value) && $value >= 0 && $value <= $max ? $value : 0;
};

$installation = $data['installation_id'] ?? null;
if (!is_string($installation) || !preg_match('/^[A-Za-z0-9-]{8,64}$/D', $installation)) {
    Response::error('invalid_installation', 422);
}
$appVersion = $text($data['app_version'] ?? null, 32);
$versionCode = $number($data['version_code'] ?? null, 2147483647);
$sdk = $number($data['sdk'] ?? null, 1000);
$device = $text($data['device'] ?? null, 120);

$nowMs = (int) floor(microtime(true) * 1000);
$reports = [];
foreach ($data['reports'] as $report) {
    // One bad report (a phone clock far off, say) must not cost the others in the batch.
    if (!is_array($report) || !in_array($report['kind'] ?? null, ['crash', 'anr', 'native', 'init'], true)) {
        continue;
    }
    $occurred = $report['occurred_ms'] ?? null;
    // From 2024 to a day ahead of the server clock (phone clocks drift).
    if (!is_int($occurred) || $occurred < 1704067200000 || $occurred > $nowMs + 86400000) {
        continue;
    }
    $trace = $text($report['trace'] ?? null, CRASH_REPORT_MAX_TRACE);
    $reportVersion = $text($report['app_version'] ?? null, 32);
    // A report that names its version brings its own code (0 when the phone could not tell which older version).
    $version = $reportVersion !== '' ? [$reportVersion, $number($report['version_code'] ?? null, 2147483647)]
        : [$appVersion, $versionCode];
    $reports[] = [$report['kind'], $occurred, $text($report['description'] ?? null, 500), $trace === '' ? null : $trace, ...$version];
}
if (!$reports) {
    Response::error('invalid_report', 422);
}

$userId = (int) $user['id'];
try {
    $recent = $db->prepare('SELECT COUNT(*) FROM app_crash_reports WHERE user_id = ? AND created_at > NOW() - INTERVAL 1 DAY');
    $recent->execute([$userId]);
    if ((int) $recent->fetchColumn() + count($reports) > CRASH_REPORT_DAILY_LIMIT) {
        Response::error('rate_limited', 429);
    }
    $insert = $db->prepare('INSERT IGNORE INTO app_crash_reports
        (user_id, family_id, installation_id, app_version, version_code, sdk_int, device, kind, occurred_ms, description, trace)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($reports as [$kind, $occurred, $description, $trace, $reportVersion, $reportCode]) {
        $insert->execute([$userId, (int) $user['family_id'], $installation, $reportVersion, $reportCode, $sdk, $device,
            $kind, $occurred, $description, $trace]);
    }
} catch (Throwable $error) {
    error_log('App crash report not stored: ' . $error->getMessage());
    Response::error('unavailable', 503);
}
http_response_code(204);
