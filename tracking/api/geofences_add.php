<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/bootstrap_tracking.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    Response::error('method_not_allowed', 405);
}

$ctx = SiteContext::require($db);

// Geofence management is admin-only (the UI hides the controls from members,
// and settings/alerts already enforce this) — without the check any family
// member could create/rewrite zones and their alert rules.
if (!$ctx->isAdmin()) {
    Response::error('admin_required', 403);
}

$input = json_decode(file_get_contents('php://input'), true) ?? $_POST;

$validator = new TrackingValidator();
$data = $validator->validateGeofence($input);

if ($data === null) {
    Response::error(implode('; ', $validator->getErrors()), 422);
}

$trackingCache = new TrackingCache($cache);
$repo = new GeofenceRepo($db, $trackingCache);

$id = $repo->create($ctx->familyId, $ctx->userId, $data);
// Take each member's side of the new boundary from their pin now, so their first crossing alerts.
GeofenceEngine::baseline($db, $trackingCache, $ctx->familyId);

Response::success(['id' => $id], 'Geofence created');
