<?php
declare(strict_types=1);

// Run against an empty, disposable MariaDB/MySQL database named relatives_tracking_test.
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}
$dsn = getenv('RELATIVES_TRACKING_TEST_DSN');
if (!$dsn || !preg_match('/(?:^|;)dbname=relatives_tracking_test(?:;|$)/', $dsn)) {
    throw new RuntimeException('Set RELATIVES_TRACKING_TEST_DSN for an empty relatives_tracking_test database.');
}
$db = new PDO($dsn, getenv('RELATIVES_TRACKING_TEST_USER') ?: 'root', getenv('RELATIVES_TRACKING_TEST_PASSWORD') ?: '', [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_EMULATE_PREPARES => false,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$db->exec("SET time_zone = '+02:00'");
$root = __DIR__ . '/../../';
$db->setAttribute(PDO::ATTR_EMULATE_PREPARES, true);
foreach (['tests/reliability-fixture.sql', 'tracking/migrations/001_tracking_tables.sql', 'tracking/migrations/002_place_state.sql',
    'tracking/migrations/003_tracking_reliability.sql', 'tracking/migrations/003_tracking_reliability.sql',
    'tracking/migrations/004_tracking_evidence.sql', 'tracking/migrations/004_tracking_evidence.sql',
    'tracking/migrations/005_family_live_sessions.sql', 'tracking/migrations/005_family_live_sessions.sql',
    'tracking/migrations/006_live_invites.sql', 'tracking/migrations/006_live_invites.sql',
    'tracking/migrations/007_phone_health.sql', 'tracking/migrations/007_phone_health.sql',
    'migrations/app-reliability-v1.sql'] as $migration) {
    // The shared migration's stored trigger section requires the mysql CLI.
    // The push tables used by this fixture precede the delimiter.
    $sql = explode('DELIMITER $$', file_get_contents($root . $migration), 2)[0];
    $result = $db->query($sql);
    while ($result->nextRowset()) {}
    $result->closeCursor();
}
$db->exec("INSERT INTO families (id, name) VALUES (1, 'Fixture family'), (2, 'Other family');
    INSERT INTO users (id, family_id, status, location_sharing, role, full_name, email, password_hash)
        VALUES (1,1,'active',1,'owner','Requester','requester@example.invalid',''),
               (2,1,'active',1,'member','Recipient','recipient@example.invalid',''),
               (3,2,'active',1,'owner','Other family','other@example.invalid','')");
$db->setAttribute(PDO::ATTR_EMULATE_PREPARES, false);
foreach (['core/Cache.php', 'core/GeoUtils.php', 'tracking/core/SiteContext.php', 'tracking/core/Time.php',
    'tracking/core/Validator.php', 'tracking/core/services/TrackingCache.php', 'tracking/core/services/TrackingPolicy.php',
    'tracking/core/services/LocationQuality.php',
    'tracking/core/services/TrackingWake.php', 'tracking/core/services/FamilyLive.php', 'tracking/core/services/LocationIngest.php',
    'tracking/core/services/PhoneHealth.php', 'tracking/core/services/PhoneWatchdog.php',
    'tracking/core/services/MotionGate.php', 'tracking/core/services/GeofenceEngine.php',
    'tracking/core/services/AlertsEngine.php', 'tracking/core/repos/AlertsRepo.php', 'tracking/core/repos/EventsRepo.php',
    'tracking/core/repos/GeofenceRepo.php', 'tracking/core/repos/PlacesRepo.php', 'tracking/core/repos/SettingsRepo.php',
    'tracking/core/repos/LocationRepo.php'] as $file) {
    require_once $root . $file;
}

function check(bool $passed, string $description): void
{
    if (!$passed) {
        throw new RuntimeException($description);
    }
}

function account(PDO $db, int $id, string $token): SiteContext
{
    $db->prepare("INSERT INTO sessions (user_id, session_token, csrf_token, expires_at, created_at) VALUES (?, ?, '', NOW() + INTERVAL 1 DAY, NOW())")
        ->execute([$id, hash('sha256', $token)]);
    $_SESSION = ['user_id' => $id, 'session_token' => $token];
    return SiteContext::fromSession($db);
}

$_ENV['TRACKING_ADAPTIVE_CADENCE'] = '1';
$_ENV['TRACKING_SILENT_WAKE'] = '1';
$sender = account($db, 1, 'fixture-sender');
$recipient = account($db, 2, 'fixture-recipient');
$other = account($db, 3, 'fixture-other');
$otherSession = account($db, 2, 'fixture-recipient-other-session');
$deviceId = TrackingWake::newId();
$secondDevice = TrackingWake::newId();
$token = $db->prepare("INSERT INTO fcm_tokens (user_id, token, device_type, installation_id, wake_capability, wake_session_hash)
    VALUES (2, ?, ?, ?, 'silent_ready', ?)");
$token->execute(['token-first', 'android', $deviceId, $recipient->sessionHash()]);
// The member's second phone is an iPhone: every rule below must treat it as it treats the Android phone.
$token->execute(['token-second', 'ios', $secondDevice, $otherSession->sessionHash()]);

$cache = new TrackingCache(Cache::getInstance());
$ingest = new LocationIngest($db, $cache);
$settings = new SettingsRepo($db, $cache);
$defaults = $settings->get(1);
check(TrackingPolicy::native($defaults, true)['idle_interval'] === 300, 'Normal idle interval');
check(TrackingPolicy::native(['mode' => 2] + $defaults, true)['moving_interval'] === 15, 'Active moving interval');
$normal = TrackingPolicy::native($defaults, true);
check($normal['moving_interval'] === $normal['idle_interval'] && $normal['driving_accuracy'] === false,
    'Normal sends one position per idle interval with the map closed and does not follow movement');
check(TrackingPolicy::native(['mode' => 2] + $defaults, true)['driving_accuracy'] === true, 'Active follows driving');
$_ENV['TRACKING_ADAPTIVE_CADENCE'] = '0';
$fixed = TrackingPolicy::native($defaults, true);
$followed = TrackingPolicy::native(['mode' => 2] + $defaults, true);
check($fixed['moving_interval'] === 600 && $fixed['idle_interval'] === 600 && $followed['moving_interval'] === 30
    && $followed['idle_interval'] === 600, 'Default cadence: a ten-minute pulse, and 30 seconds while moving for Active only');
$_ENV['TRACKING_ADAPTIVE_CADENCE'] = '1';
check(TrackingPolicy::native($defaults, true)['driving_interval'] === 5, 'Updated apps sample every 5 seconds while driving');
check(Time::captureMs('2026-11-25T08:00:00.555+02:00') === Time::captureMs('2026-11-25 06:00:00.555'), 'UTC conversion');

$wake = new TrackingWake($db);
$devices = $wake->devices($sender, false, false, TrackingPolicy::native($defaults, true));
check(count($devices) === 2, 'Two installations for one member');
check($wake->devices($other, false, false, TrackingPolicy::native($defaults, true)) === [], 'Cross-family push isolation');
$key = TrackingWake::newId();
$request = $wake->admit($sender, $key, $devices);
$id = $request['request_id'];
check($wake->admit($sender, $key, $devices) === ['request_id' => $id], 'Idempotent request');
check($wake->admit($recipient, TrackingWake::newId(), $devices)['request_id'] === $id, 'Concurrent family viewers share a request');
check($wake->status($other, $id) === null, 'Wake status requester isolation');
check($wake->status($recipient, $id) === null && $wake->status($recipient, $id, true, true) !== null, 'Shared status remains family scoped');

$live = new FamilyLive($db);
$db->prepare('UPDATE fcm_tokens SET device_info = ? WHERE user_id = ?')->execute(['{"family_live":true}', 2]);
$viewerA = TrackingWake::newId();
$viewerB = TrackingWake::newId();
$started = $live->view($sender, $viewerA, true);
$liveId = $started['session']['id'];
check($started['session']['pulse_ms'] === 30000 && count($started['targets']) === 2,
    'Opening Tracking schedules one 30-second session for every eligible phone');
check($started['session']['sample_ms'] === 5000, 'The lease asks capable phones for a fix every 5 seconds');
check((int) $db->query('SELECT COUNT(*) FROM tracking_live_phones WHERE invited_ms IS NOT NULL AND invites = 1')->fetchColumn() === 2,
    'Start pushes are recorded as invitations');
$joined = $live->view($recipient, $viewerB, true);
check($joined['session']['id'] === $liveId && $joined['targets'] === [], 'Second viewer joins without a second start push');
$watching = $ingest->process($recipient, [])['family_live'];
check($watching['id'] === $liveId && $watching['joinable'] === true, 'Any upload from a sharing member reveals the family session');
$foreign = $ingest->process($other, []);
check(array_key_exists('family_live', $foreign) && $foreign['family_live'] === null, 'Another family learns nothing about this session');
$pulse = ['session_id' => $liveId, 'device_id' => $deviceId];
check($ingest->process($other, [], $pulse)['live_session'] === null, 'A foreign family cannot pulse');
$refused = $ingest->process($otherSession, [], $pulse);
check($refused['live_session'] === null && $refused['family_live']['id'] === $liveId,
    'An installation is bound to its sign-in, and a refused check-in still sees the session');
$live->requireOpen($recipient, $liveId, $deviceId);
$db->prepare("DELETE FROM tracking_live_phones WHERE device_id = ?")->execute([$secondDevice]);
check($live->presence(1)[2]['state'] === 'open_required', 'The map can show an Android startup fallback');
$result = $ingest->process($recipient, [], $pulse);
check($result['live_session']['id'] === $liveId && $result['stored'] === 0, 'A stationary phone can check in without a location');
check($live->presence(1)[2]['state'] === 'live' && $live->presence(1)[2]['last_seen_ms'] > 0, 'Pulse timestamp is recorded separately');
$browserLogin = account($db, 2, 'fixture-live-browser');
$browserPulse = ['session_id' => $liveId, 'device_id' => TrackingWake::newId()];
check($ingest->process($browserLogin, [], $browserPulse)['live_session']['id'] === $liveId, 'A sharing browser can join in the foreground');
$db->prepare('DELETE FROM sessions WHERE session_token = ?')->execute([$browserLogin->sessionHash()]);
check($ingest->process($recipient, [], $browserPulse)['live_session']['id'] === $liveId,
    'A phone can rejoin from a new sign-in after its previous sign-in ends');
check($live->view($sender, $viewerA, false)['session']['id'] === $liveId, 'Leaving preserves the other viewer');
check($live->view($recipient, $viewerB, false)['session'] === null, 'The last viewer to leave gets no session');
$grace = $ingest->process($recipient, [], $pulse);
check($grace['live_session']['id'] === $liveId && $grace['live_session']['remaining_ms'] >= 45000
    && $grace['family_live']['remaining_ms'] <= 30000 && $grace['family_live']['joinable'] === false
    && $live->presence(1)[2]['state'] === 'live',
    'A short grace keeps phones joined long enough for a 30-second pulse, without inviting new phones');
check($live->active(1, 2)['joinable'] === false, 'Session status tells updated phones not to join during the grace');
check($live->active(1, 99) === null, 'During the grace only a member whose phone already reports sees the session');
$resumed = $live->view($sender, $viewerA, true);
check($resumed['session']['id'] === $liveId && array_column($resumed['targets'], 'installation_id') === [$secondDevice],
    'Returning within the grace keeps the session and invites only the phone that is not in it');
check($live->view($sender, $viewerA, true)['targets'] === [], 'An invited phone is not pushed again at once');
$age = $db->prepare('UPDATE tracking_live_phones SET invited_ms = invited_ms - ? WHERE device_id = ?');
$age->execute([31000, $secondDevice]);
check(count($live->view($sender, $viewerA, true)['targets']) === 1, 'A phone that never answered is invited again after 30 seconds');
check($live->view($sender, $viewerA, true)['targets'] === [], 'The second invitation is not repeated at once');
$age->execute([31000, $secondDevice]);
check(count($live->view($sender, $viewerA, true)['targets']) === 1, 'A phone still silent after a minute is asked a third time');
$age->execute([31000, $secondDevice]);
check($live->view($sender, $viewerA, true)['targets'] === [], 'Later invitations slow to the Firebase refill rate');
$age->execute([150000, $secondDevice]);
check(count($live->view($sender, $viewerA, true)['targets']) === 1, 'A silent phone is invited every 3 minutes');
$live->uninvite(1, 2, $secondDevice);
check(count($live->view($sender, $viewerA, true)['targets']) === 1, 'A push that was not accepted is retried at the next renewal');
$snapshot = $db->prepare('SELECT * FROM tracking_live_phones WHERE device_id = ?');
$snapshot->execute([$secondDevice]);
$starting = $snapshot->fetch(PDO::FETCH_ASSOC);
$live->forgetUnreachable(1, 2, $secondDevice);
$snapshot->execute([$secondDevice]);
check($starting['state'] === 'starting' && $snapshot->fetch() === false, 'A phone whose push token is dead is no longer shown as starting');
$db->prepare('INSERT INTO tracking_live_phones (' . implode(', ', array_keys($starting)) . ') VALUES ('
    . implode(', ', array_fill(0, count($starting), '?')) . ')')->execute(array_values($starting));
$db->prepare("UPDATE tracking_live_phones SET state = 'live' WHERE device_id = ?")->execute([$secondDevice]);
$live->forgetUnreachable(1, 2, $secondDevice);
$snapshot->execute([$secondDevice]);
check(($snapshot->fetch()['state'] ?? null) === 'live', 'A phone that is live keeps its place when its old token is dropped');
$db->prepare("UPDATE tracking_live_phones SET state = 'starting' WHERE device_id = ?")->execute([$secondDevice]);
$db->prepare('UPDATE tracking_live_phones SET last_seen_ms = ?, invited_ms = NULL WHERE device_id = ?')
    ->execute([Time::nowMs() - 61000, $deviceId]);
$stale = $live->view($sender, $viewerA, true);
$phoneRow = $db->prepare('SELECT state, last_seen_ms FROM tracking_live_phones WHERE device_id = ?');
$phoneRow->execute([$deviceId]);
$phone = $phoneRow->fetch();
check(array_column($stale['targets'], 'installation_id') === [$deviceId] && $phone['state'] === 'starting'
    && $phone['last_seen_ms'] !== null, 'A phone that stopped checking in is invited again and keeps its last check-in time');
check($live->view($sender, $viewerA, true)['targets'] === [], 'A recently live phone is not invited again at once');
$age->execute([86000, $deviceId]);
check(array_column($live->view($sender, $viewerA, true)['targets'], 'installation_id') === [$deviceId],
    'A recently live phone is invited again after about 90 seconds');
$db->prepare("UPDATE tracking_live_phones SET state = 'live' WHERE device_id = ?")->execute([$deviceId]);
$live->requireOpen($recipient, $liveId, $deviceId);
$phoneRow->execute([$deviceId]);
$phone = $phoneRow->fetch();
check($phone['state'] === 'open_required' && $phone['last_seen_ms'] === null,
    'A quiet phone that cannot start in the background is shown as needing the app opened');
$age->execute([200000, $deviceId]);
check($live->view($sender, $viewerA, true)['targets'] === [], 'A phone that needs opening is not pushed every few minutes');
$age->execute([100000, $deviceId]);
check(array_column($live->view($sender, $viewerA, true)['targets'], 'installation_id') === [$deviceId],
    'A phone that needs opening is reminded every 5 minutes');
$floor = $live->active(1, 2);
check($floor['id'] === $liveId && $floor['remaining_ms'] >= 45000, 'Session status gives an installed phone time to reach its next pulse');
$live->view($sender, $viewerA, false);
$db->exec('UPDATE tracking_live_sessions SET expires_ms = 0 WHERE family_id = 1');
$ended = $ingest->process($recipient, []);
check($ingest->process($recipient, [], $pulse)['live_session'] === null && $live->presence(1) === []
    && array_key_exists('family_live', $ended) && $ended['family_live'] === null,
    'An ended session rejects old pulses and clears live presence');
$newSession = $live->view($sender, $viewerA, true);
check($newSession['session']['id'] !== $liveId, 'Reopening after expiry creates a new session');
$db->exec('UPDATE tracking_live_sessions SET expires_ms = 0 WHERE family_id = 1');
check($live->active(1, 2) === null, 'Lease expires when all viewers disappear');
// One installation id registered under both native device types (only a broken or hostile
// client does this) must not stop the family's live sessions.
$db->prepare("UPDATE fcm_tokens SET device_info = '{\"family_live\":true}' WHERE installation_id = ?")->execute([$deviceId]);
$db->prepare("INSERT INTO fcm_tokens (user_id, token, device_type, installation_id, wake_capability, wake_session_hash, device_info)
    VALUES (2, 'token-twin', 'ios', ?, 'silent_ready', ?, '{\"family_live\":true}')")->execute([$deviceId, $recipient->sessionHash()]);
$twin = $live->view($sender, $viewerA, true);
// The member's two phones are listed; the twin row adds a push target, not a third phone.
check($twin['session'] !== null && count($twin['targets']) === 3
    && (int) $db->query('SELECT COUNT(*) FROM tracking_live_phones WHERE family_id = 1')->fetchColumn() === 2,
    'A twin registration is listed as one phone and the session still starts');
$db->exec("DELETE FROM fcm_tokens WHERE token = 'token-twin'");
$live->view($sender, $viewerA, false);
$db->exec('UPDATE tracking_live_sessions SET expires_ms = 0 WHERE family_id = 1');

$db->beginTransaction();
check($wake->acknowledge($otherSession, $id, $deviceId, 'received') === null, 'Session is bound to installation');
check($wake->acknowledge($recipient, $id, $deviceId, 'received')['acquire'], 'Correct installation can acquire');
$wake->acknowledge($recipient, $id, $deviceId, 'open_required');
$db->commit();
$db->exec("INSERT INTO tracking_geofences (family_id, name, center_lat, center_lng, radius_m)
    VALUES (1, 'Fixture circle', -26.2, 28.0, 200)");
$db->exec("INSERT INTO tracking_alert_rules (family_id, enabled) VALUES (1, 0)");
$now = Time::nowMs();
$base = ['lat' => -26.2, 'lng' => 28.0, 'accuracy_m' => 15, 'device_id' => $deviceId];
$sample = ['client_event_id' => 'wake-fix', 'wake_request_id' => $id, 'recorded_at_ms' => $now] + $base;
$result = $ingest->process($recipient, [$sample, ['lat' => 'text', 'lng' => 20, 'client_event_id' => 'bad']]);
check($result['results'][0]['status'] === 'stored' && $result['results'][1]['status'] === 'error', 'Mixed batch acknowledgement');
check($ingest->process($recipient, [$sample])['results'][0]['status'] === 'duplicate', 'Lost response replay');
check(in_array('refreshed', array_column($wake->status($sender, $id)['targets'], 'state'), true), 'Commit confirms Wake');

$result = $ingest->process($recipient, [['client_event_id' => 'older', 'recorded_at_ms' => $now - 60000, 'lat' => -27] + $base]);
check(!$result['results'][0]['advanced_current'], 'Offline replay preserves the current pin');
check((int) $db->query('SELECT COUNT(*) FROM tracking_events')->fetchColumn() === 0,
    'The first location initializes state without a false arrival');
usleep(10000);
$result = $ingest->process($recipient, [['client_event_id' => 'stationary', 'recorded_at_ms' => Time::nowMs()] + $base]);
check($result['results'][0]['advanced_current'] && !$result['results'][0]['stored_history'], 'Stationary refresh advances capture time');
$repo = new LocationRepo($db, $cache);
$rows = array_column($repo->getFamilyCurrentLocations(1, true), null, 'user_id');
check((float) $rows[2]['lat'] === -26.2 && (int) $rows[2]['recorded_ms'] > $now, 'Current snapshot stays newest');

$db->exec('UPDATE users SET location_sharing = 0 WHERE id = 2');
$rows = array_column($repo->getFamilyCurrentLocations(1, true), null, 'user_id');
check($rows[2]['lat'] === null, 'Revoked members disappear from current locations');
check($repo->getHistory(1, 2, Time::format(time() - 3600), Time::now(), 1) === [], 'Revoked member history is private');
check($ingest->process($recipient, [$sample])['blocked'] === 'location_sharing_disabled', 'In-flight writer rechecks sharing');
TrackingPolicy::setCutoff($db, 'user', 2);
$db->exec('UPDATE users SET location_sharing = 1 WHERE id = 2');
$result = $ingest->process($recipient, [['client_event_id' => 'revoked-queue', 'recorded_at_ms' => $now - 30000] + $base]);
check($result['results'][0]['reason'] === 'expired_fix', 'Re-enable discards old queued locations');

$db->prepare('UPDATE tracking_wake_requests SET expires_ms = ? WHERE request_id = ?')->execute([Time::nowMs() - 1, $id]);
check($wake->acknowledge($otherSession, $id, $secondDevice, 'received') === null, 'Expired request cannot acquire');
check(in_array('no_reply', array_column($wake->status($sender, $id)['targets'], 'state'), true), 'Expired pending request reports no reply');
echo "Tracking reliability integration checks passed.\n";

$policy = TrackingPolicy::native($defaults, true);
check(TrackingPolicy::locationQuality($db) && TrackingPolicy::geofenceEvidence($db), 'Additive evidence migration is available');
$token->execute(['old-build', 'android', TrackingWake::newId(), $otherSession->sessionHash()]);
$db->exec("UPDATE fcm_tokens SET wake_capability = 'ready' WHERE token = 'old-build'");
check(count($wake->devices($sender, false, false, $policy)) === 2, 'Older notice-generating builds are never targeted');

$now = Time::nowMs();
$db->exec("DELETE FROM tracking_current WHERE user_id = 2");
$db->exec("DELETE FROM tracking_sharing_cutoffs WHERE subject_type = 'user' AND subject_id = 2");
$start = $now - 10000;
$fix = $base + ['platform' => 'android', 'speed_mps' => 15];
$first = ['client_event_id' => 'accurate', 'recorded_at_ms' => $start] + $fix;
$result = $ingest->process($recipient, [$first]);
check($result['results'][0]['advanced_current'], 'Current source accepts an accurate fix');
$db->exec('UPDATE tracking_current SET seen_ms = NULL WHERE user_id = 2');
$near = ['client_event_id' => 'coarse-near', 'recorded_at_ms' => $start + 500, 'lat' => -26.205, 'accuracy_m' => 700] + $fix;
$result = $ingest->process($recipient, [$near]);
check($result['results'][0]['selection'] === 'confirm' && !$result['results'][0]['advanced_current'],
    'A 700 m fix whose circle covers a 15 m pin confirms the pin instead of replacing it');
$selected = array_column($repo->getFamilyCurrentLocations(1, true, $policy), null, 'user_id')[2];
check((float) $selected['lat'] === (float) $first['lat'] && (float) $selected['accuracy_m'] === 15.0
    && (int) $selected['recorded_ms'] === $start
    && (int) $db->query('SELECT seen_ms FROM tracking_current WHERE user_id = 2')->fetchColumn() >= $now,
    'A confirmed pin keeps its coordinate, accuracy and capture time, and the phone counts as heard from');
$coarse = ['client_event_id' => 'coarse-jump', 'recorded_at_ms' => $start + 1000, 'lat' => -26.22, 'accuracy_m' => 700] + $fix;
$result = $ingest->process($recipient, [$coarse]);
check($result['results'][0]['selection'] === 'hold_coarse', 'A 700 m fix two kilometres off cannot replace a fresh 15 m pin');
$selected = array_column($repo->getFamilyCurrentLocations(1, true, $policy), null, 'user_id')[2];
check((float) $selected['lat'] === (float) $first['lat'] && (int) $selected['recorded_ms'] === $start,
    'Map keeps the coordinate and capture time of the accurate fix');
$underLock = $repo->currentForWrite(2, 1, true, true);
check(LocationQuality::visible($underLock, $start + 19000)['accuracy_m'] == 15
    && LocationQuality::pending($underLock)['first_ms'] === $coarse['recorded_at_ms'],
    'A moving pin holds a disagreeing rough fix back for 20 seconds, and the fix kept aside records when it began');
$fallback = LocationQuality::visible($underLock, $start + 21000);
check((float) $fallback['accuracy_m'] === 700.0 && (int) $fallback['recorded_ms'] === $coarse['recorded_at_ms'],
    'When the reliable fix ages out, the next approximate area retains its real capture time');

// A pin standing still. Rough fixes that agree with it keep it for as long as they come. One that
// disagrees waits 15 minutes when nothing repeats it, and three minutes from the first when the
// phone keeps saying so.
$hour = 3600000;
$pin = ['lat' => -26.2, 'lng' => 28.0, 'accuracy_m' => 15.0, 'speed_mps' => 0.0, 'motion_state' => 'idle',
    'device_id' => $deviceId, 'platform' => 'android', 'recorded_ms' => $start, 'consent_scope' => null,
    'pending_fix_json' => null];
$rough = static fn(int $at, float $lat, float $accuracy): array => ['lat' => $lat, 'lng' => 28.0, 'accuracy_m' => $accuracy,
    'speed_mps' => null, 'device_id' => $deviceId, 'platform' => 'android', 'recorded_ms' => $at, 'consent_scope' => null];
$later = $start + $hour;
check(LocationQuality::selection($rough($later, -26.205, 640.0), $pin, $policy, $later) === 'confirm',
    'An hour-old good pin survives a cell-tower fix whose circle covers it');
check(LocationQuality::selection($rough($later, -26.2, 20.0), $pin, $policy, $later) === 'advance',
    'A new accurate fix always becomes the pin');
$away = $rough($later, -26.21, 90.0);
check(LocationQuality::selection($away, $pin, $policy, $later) === 'hold_coarse',
    'A confident rough fix a kilometre off does not move a good still pin');
$kept = LocationQuality::held($away, $pin, 'hold_coarse', $later);
check($kept['visible_after_ms'] === $later + 900000 && $kept['first_ms'] === $later,
    'A single disagreeing rough fix waits 15 minutes');
$pin['pending_fix_json'] = json_encode($kept, JSON_THROW_ON_ERROR);
check((float) LocationQuality::visible($pin, $later + 899000)['accuracy_m'] === 15.0
    && (float) LocationQuality::visible($pin, $later + 900000)['accuracy_m'] === 90.0,
    'The map shows a single disagreeing fix only after its 15 minutes');
check(LocationQuality::selection($rough($later + 600000, -26.2003, 300.0), $pin, $policy, $later + 600000) === 'confirm',
    'The next rough fix back at the pin confirms it, so one stray fix is never shown');
$again = $rough($later + 60000, -26.2101, 90.0);
$repeated = LocationQuality::held($again, $pin, 'hold_coarse', $later + 60000);
check(LocationQuality::selection($again, $pin, $policy, $later + 60000) === 'hold_coarse'
    && $repeated['visible_after_ms'] === $later + 180000 && $repeated['first_ms'] === $later,
    'A repeated disagreement waits three minutes from its first report');
$elsewhere = $rough($later + 170000, -26.19, 90.0);
$restarted = LocationQuality::held($elsewhere, $pin, 'hold_coarse', $later + 170000);
check(LocationQuality::selection($elsewhere, $pin, $policy, $later + 170000) === 'hold_coarse'
    && $restarted['visible_after_ms'] === $later + 170000 + 900000 && $restarted['first_ms'] === $later + 170000,
    'A rough fix somewhere else starts the wait again');
check(LocationQuality::selection($rough($later + 179000, -26.2101, 90.0), $pin, $policy, $later + 179000) === 'hold_coarse'
    && LocationQuality::selection($rough($later + 180000, -26.2101, 90.0), $pin, $policy, $later + 180000) === 'advance'
    && LocationQuality::selection($rough($later + 600000, -26.2101, 90.0), $pin, $policy, $later + 600000) === 'advance',
    'A disagreement kept up for three minutes moves the pin, also at the next ten-minute pulse');
$driven = ['speed_mps' => 15.0, 'motion_state' => 'moving', 'pending_fix_json' => null] + $pin;
check(LocationQuality::selection($rough($start + 61000, -26.2005, 300.0), $driven, $policy, $start + 61000) === 'confirm'
    && LocationQuality::settles($driven, $rough($start + 61000, -26.2005, 300.0))
    && !LocationQuality::settles($driven, $rough($start + 5000, -26.2005, 300.0))
    && !LocationQuality::settles($pin, $rough($start + 61000, -26.2005, 300.0)),
    'A rough fix that agrees with a moving pin a minute later brings it to rest');
$result = $ingest->process($otherSession, [['client_event_id' => 'spare-phone', 'recorded_at_ms' => $start + 2000,
    'device_id' => $secondDevice, 'lat' => -26.004, 'platform' => 'ios'] + $fix]);
check($result['results'][0]['selection'] === 'secondary_device', 'A spare phone cannot steal a moving member pin');

$wave = $wake->admit($sender, TrackingWake::newId(), $wake->devices($sender, false, false, $policy))['request_id'];
check($wake->pending($other, $deviceId) === null && $wake->pending($otherSession, $deviceId) === null,
    'Active refresh lookup is installation, session and family scoped');
check($wake->pending($recipient, $deviceId)['request_id'] === $wave, 'Active trackers can retrieve a silent refresh on reconnect');
$db->beginTransaction();
$wake->acknowledge($recipient, $wave, $deviceId, 'received');
$db->commit();
usleep(10000);
$low = ['client_event_id' => 'coarse-wake', 'recorded_at_ms' => Time::nowMs(), 'accuracy_m' => 700, 'wake_request_id' => $wave] + $fix;
$ingest->process($recipient, [$low]);
check(in_array('received', array_column($wake->status($sender, $wave)['targets'], 'state'), true),
    'Wake does not report a fix held back from the map');
usleep(10000);
$ingest->process($recipient, [['client_event_id' => 'visible-ordinary', 'recorded_at_ms' => Time::nowMs()] + $fix]);
check(in_array('refreshed', array_column($wake->status($sender, $wave)['targets'], 'state'), true),
    'A qualifying committed observation also resolves a Wake whose signal was missed');

$ownDevice = TrackingWake::newId();
$db->prepare("INSERT INTO fcm_tokens (user_id, token, device_type, installation_id, wake_capability, wake_session_hash)
    VALUES (1, 'sender-token', 'android', ?, 'silent_ready', ?)")->execute([$ownDevice, $sender->sessionHash()]);
check(count($wake->devices($sender, false, false, $policy)) === 3
    && count($wake->devices($sender, false, true, $policy)) === 2, 'Manual Wake includes own phone unless already refreshing locally');
check(!in_array(2, array_column($wake->devices($sender, true, false, $policy), 'user_id'), true),
    'Map-open refresh does not request phones with good recent coverage');

$db->exec('UPDATE tracking_alert_rules SET enabled = 1 WHERE family_id = 1');
$geo = new GeofenceRepo($db, $cache);
$events = new EventsRepo($db);
$bounds = new GeofenceEngine($db, $geo, new PlacesRepo($db, $cache), $events,
    new AlertsEngine($db, new AlertsRepo($db, $cache)));
usleep(10000);
$geoId = (int) $db->query("SELECT id FROM tracking_geofences WHERE name = 'Fixture circle'")->fetchColumn();
$now = Time::nowMs();
$crossings = [
    [$now - 5, -26.197, 10],    // clearly outside
    [$now - 4, -26.2017, 30],   // near the boundary, uncertainty overlaps it
    [$now - 3, -26.2005, 8],    // clearly inside
    [$now - 2, -26.197, 12],    // clearly outside
    [$now - 1, -26.2005, 8],    // genuine re-entry within the old 15-minute cooldown
];
foreach ($crossings as [$capture, $latitude, $accuracy]) {
    $db->beginTransaction();
    $bounds->observe(1, 2, 'Recipient', ['lat' => $latitude, 'lng' => 28.0, 'accuracy_m' => $accuracy, 'recorded_ms' => $capture], 0);
    $db->commit();
}
$rows = $events->list(1, 50, 0, null, 1);
check(array_column(array_slice($rows, 0, 4), 'event_type') === ['enter_geofence', 'exit_geofence', 'enter_geofence', 'exit_geofence'],
    'Genuine rapid re-entries alert once and boundary jitter creates no crossing');
$notices = $db->query("SELECT * FROM notifications WHERE type = 'tracking' ORDER BY id DESC")->fetchAll();
check(count($notices) === 4 && str_contains($notices[0]['message'], 'Recipient entered Fixture circle at ')
    && $notices[0]['action_url'] === '/tracking/app/events.php?event=' . $rows[0]['id'],
    'Geofence inbox preserves the member, direction, place, time and specific event');
check((int) $db->query('SELECT COUNT(*) FROM push_deliveries')->fetchColumn() === 4, 'One durable push per actual crossing');
$data = json_decode($notices[0]['data_json'], true, 512, JSON_THROW_ON_ERROR);
check(LocationNotice::content($data, 'Recipient', 'Africa/Johannesburg')['body'] === $notices[0]['message'],
    'The queued push formatter preserves the geofence copy');
check(LocationNotice::content(['event_type' => 'wake_tracking'] + $data, 'Recipient', null) === null,
    'Routine refresh can never become a geofence push');
check(count($events->list(1, 1, 0, null, 1, (int) $rows[0]['id'])) === 1
    && $events->list(2, 1, 0, null, 3, (int) $rows[0]['id']) === [], 'Specific notification event is confined to its family');

$before = count($rows);
$db->beginTransaction();
$bounds->observe(1, 2, 'Recipient', ['lat' => -26.197, 'lng' => 28.0, 'accuracy_m' => 10, 'recorded_ms' => $now - 2], 0);
$bounds->observe(1, 2, 'Recipient', ['lat' => -26.197, 'lng' => 28.0, 'accuracy_m' => 10, 'recorded_ms' => $now], 0, baselineOnly: true);
$db->commit();
check(count($events->list(1, 50, 0, null, 1)) === $before
    && (int) $db->query("SELECT is_inside FROM tracking_geofence_state WHERE geofence_id = $geoId AND user_id = 2")->fetchColumn() === 1,
    'An old replay and the repair job cannot overwrite a confirmed state');

$circle = ['type' => 'circle', 'center_lat' => -26.2, 'center_lng' => 28.0, 'radius_m' => 50];
$distance = GeofenceEngine::signedDistance(-26.20009, 28.0, $circle);
check($distance > 10 && $distance < 80, 'The same near-centre point can confirm the small fence only with adequate accuracy');
$polygon = ['type' => 'polygon', 'polygon_json' => [[0, 179.999], [0.001, 179.999], [0.001, -179.999], [0, -179.999]]];
check(GeofenceEngine::signedDistance(0.0005, -180.0, $polygon) > 45
    && GeofenceEngine::signedDistance(0.0011, 180.0, $polygon) < -8, 'Polygon evidence measures distance on both sides across the date line');

$db->exec('UPDATE users SET location_sharing = 0 WHERE id = 2');
check(NotificationManager::getInstance($db)->getUnreadCount(1, 'tracking') === 0, 'A revoked subject disappears from the inbox badge');
(new PushOutbox($db))->dispatch(1500);
check((int) $db->query("SELECT COUNT(*) FROM push_deliveries WHERE state = 'skipped' AND reason = 'location_unavailable'")->fetchColumn() === 4,
    'The outbox suppresses queued crossing details after sharing is revoked');
$db->exec("UPDATE tracking_current SET motion_state = 'moving', speed_mps = 12, pending_fix_json = '{}' WHERE user_id = 2");
$repo->confirmCurrent(2, 1, Time::nowMs(), true);
$rested = $db->query('SELECT motion_state, speed_mps, pending_fix_json, seen_ms FROM tracking_current WHERE user_id = 2')
    ->fetch(PDO::FETCH_ASSOC);
check($rested && $rested['motion_state'] === 'idle' && (float) $rested['speed_mps'] === 0.0
    && $rested['pending_fix_json'] === null && (int) $rested['seen_ms'] > 0,
    'A confirmed pin that was moving comes to rest and drops the fix kept aside');
echo "Location quality, silent Wake and geofence delivery checks passed.\n";

$db->exec('UPDATE users SET location_sharing = 1 WHERE id = 2');
$db->exec('DELETE FROM tracking_current WHERE user_id = 2');
$androidFix = ['platform' => 'android'] + $base;
$moment = Time::nowMs();
$step = static fn(SiteContext $who, array $fix) => $ingest->process($who, [$fix])['results'][0]['selection'];
check($step($recipient, ['client_event_id' => 'owner-still', 'recorded_at_ms' => $moment - 120000, 'speed_mps' => 0] + $androidFix)
    === 'advance', 'A still phone holds the pin');
$elsewhere = ['device_id' => $secondDevice, 'lat' => -26.199, 'speed_mps' => 1.4, 'platform' => 'ios'] + $androidFix;
check($step($otherSession, ['client_event_id' => 'carried-1', 'recorded_at_ms' => $moment - 60000] + $elsewhere) === 'secondary_device',
    "One moving reading from a member's other phone does not take the pin");
check($step($otherSession, ['client_event_id' => 'carried-2', 'recorded_at_ms' => $moment - 30000, 'lat' => -26.1985] + $elsewhere)
    === 'advance', "A member's other phone that keeps moving takes over from a pin that stands still");
check($step($recipient, ['client_event_id' => 'left-behind', 'recorded_at_ms' => $moment - 25000, 'speed_mps' => 0] + $androidFix)
    === 'secondary_device', 'The phone left behind cannot take the pin back while the carried phone reports');
check($step($otherSession, ['client_event_id' => 'carried-rest', 'recorded_at_ms' => $moment - 20000, 'lat' => -26.1985,
    'speed_mps' => 0] + $elsewhere) === 'advance', 'The carried phone comes to rest');
check($step($recipient, ['client_event_id' => 'spare-noise', 'recorded_at_ms' => $moment - 15000, 'speed_mps' => 1.3] + $androidFix)
    === 'secondary_device', 'A noisy speed reading from a still spare cannot steal a pin that stands still');
check($step($recipient, ['client_event_id' => 'spare-noise-2', 'recorded_at_ms' => $moment - 5000, 'speed_mps' => 1.3,
    'lat' => -26.20002] + $androidFix) === 'secondary_device', 'Nor can a second noisy reading from the same place');

$db->exec("UPDATE tracking_current SET seen_ms = NULL WHERE user_id = 2");
$pinned = (int) $db->query('SELECT recorded_ms FROM tracking_current WHERE user_id = 2')->fetchColumn();
$receivedBefore = (int) $db->query('SELECT UNIX_TIMESTAMP(updated_at) FROM tracking_current WHERE user_id = 2')->fetchColumn();
$checked = $ingest->process($otherSession, [], null, ['device_id' => $secondDevice]);
$seen = array_column($repo->getFamilyCurrentLocations(1, true, $policy), null, 'user_id')[2];
check($checked['checked_in'] === true && (int) $seen['recorded_ms'] === $pinned && (int) $seen['seen_unix'] >= time() - 5
    && (int) $seen['received_at_unix'] === $receivedBefore, 'A check-in records contact without moving the pin or its receipt time');
check($ingest->process($recipient, [], null, ['device_id' => $deviceId])['checked_in'] === false,
    'Only the phone that owns the pin can check in for it');
$db->prepare('UPDATE tracking_current SET recorded_ms = ?, recorded_at = ? WHERE user_id = 2')
    ->execute([Time::nowMs() - 2400000, Time::format(time() - 2400)]);
$ingest->process($otherSession, [], null, ['device_id' => $secondDevice]);
check($step($recipient, ['client_event_id' => 'spare-takes-old', 'recorded_at_ms' => Time::nowMs(), 'speed_mps' => 0] + $androidFix)
    === 'advance', 'Check-ins cannot keep a 40-minute-old position on the map for ever');
check($db->query('SELECT seen_ms FROM tracking_current WHERE user_id = 2')->fetchColumn() === null,
    "A pin taken over by another phone drops the old phone's check-in time");
check($db->query('SELECT motion_state FROM tracking_current WHERE user_id = 2')->fetchColumn() === 'unknown',
    "A pin taken from another phone is not marked moving just because the phones are far apart");

$walker = TrackingWake::newId();
$t0 = Time::nowMs() - 600000;
$walk = [];
for ($step = 0; $step < 12; $step++) {
    $walk[] = ['client_event_id' => "walk-$step", 'recorded_at_ms' => $t0 + 5000 * $step, 'lat' => -33.9 + $step * 8 / 111195,
        'lng' => 18.4, 'accuracy_m' => 10, 'speed_mps' => 1.4, 'device_id' => $walker, 'platform' => 'android'];
}
$result = $ingest->process($sender, $walk);
check(count(array_filter(array_column($result['results'], 'stored_history'))) === 6,
    'A walker reporting every 5 seconds leaves a history point about every 15 metres');
$still = [];
foreach ([120000, 200000, 351000] as $offset) {
    $still[] = ['client_event_id' => "still-$offset", 'recorded_at_ms' => $t0 + $offset, 'speed_mps' => 0] + $walk[11];
}
$result = $ingest->process($sender, $still);
check(array_column($result['results'], 'stored_history') === [false, false, true],
    'A still phone reporting often leaves one history point per five minutes');
$late = $ingest->process($sender, [['client_event_id' => 'backlog', 'recorded_at_ms' => $t0 + 340000] + $still[0]]);
check($late['results'][0]['selection'] === 'out_of_order' && $late['results'][0]['stored_history'] === false,
    'A lone backlog fix from a still phone adds no history point');

$alerts = new AlertsEngine($db, new AlertsRepo($db, $cache));
$trackingNotices = static fn(): int => (int) $db->query("SELECT COUNT(*) FROM notifications WHERE type = 'tracking'")->fetchColumn();
$noticesBefore = $trackingNotices();
$alerts->record(1, 2, 'Recipient', 'exit_geofence', 'Fixture circle', (int) $rows[0]['id'], Time::nowMs() - 1200000);
$pushExpiry = (int) $db->query('SELECT UNIX_TIMESTAMP(expires_at) FROM push_deliveries ORDER BY id DESC LIMIT 1')->fetchColumn();
check($trackingNotices() === $noticesBefore + 1 && $pushExpiry >= time() + 840 && $pushExpiry <= time() + 900,
    'A crossing a sleeping phone held for 20 minutes still notifies, and its push waits 15 minutes for an unreachable phone');
$alerts->record(1, 2, 'Recipient', 'exit_geofence', 'Fixture circle', (int) $rows[0]['id'], Time::nowMs() - 1860000);
check($trackingNotices() === $noticesBefore + 1, 'A crossing more than 30 minutes old is recorded without a notification');
echo "Real-time history, check-in, carried phone and late alert checks passed.\n";

// Boundary baseline on save: a zone created or redrawn while a member rests inside it must not
// swallow that member's first crossing, and a rename keeps what the phones already proved.
$db->exec("INSERT INTO families (id, name) VALUES (3, 'Zone family')");
$db->exec("INSERT INTO users (id, family_id, status, location_sharing, role, full_name, email, password_hash)
    VALUES (4,3,'active',1,'owner','Zoe','zoe@example.invalid',''), (5,3,'active',1,'member','Sam','sam@example.invalid','')");
$sam = account($db, 5, 'fixture-sam');
$settings->get(3);
$samPhone = TrackingWake::newId();
$home = ['lat' => -29.1, 'lng' => 26.2, 'accuracy_m' => 12, 'speed_mps' => 0, 'device_id' => $samPhone, 'platform' => 'android'];
$away = ['lat' => -29.11, 'speed_mps' => 8] + $home;
$ingest->process($sam, [['client_event_id' => 'sam-rest', 'recorded_at_ms' => Time::nowMs() - 60000] + $home]);
$zoneEvents = static fn(): array => array_column(
    $db->query('SELECT event_type FROM tracking_events WHERE family_id = 3 ORDER BY id')->fetchAll(), 'event_type');
$seenBy = static function (array $fix) use ($db, $cache): void {
    $engine = new GeofenceEngine($db, new GeofenceRepo($db, $cache), new PlacesRepo($db, $cache), new EventsRepo($db),
        new AlertsEngine($db, new AlertsRepo($db, $cache)));
    $db->beginTransaction();
    $engine->observe(3, 5, 'Sam', ['recorded_ms' => Time::nowMs()] + $fix, 0);
    $db->commit();
};
$circle = ['name' => 'Home', 'type' => 'circle', 'center_lat' => -29.1, 'center_lng' => 26.2, 'radius_m' => 150, 'polygon_json' => null];
$zoneId = $geo->create(3, 4, $circle);
$definition = static fn(): int => (int) $db->query("SELECT COALESCE(revision_ms, UNIX_TIMESTAMP(COALESCE(updated_at, created_at)) * 1000)
    FROM tracking_geofences WHERE id = $zoneId")->fetchColumn();
check(GeofenceEngine::baseline($db, $cache, 3) === 1 && GeofenceEngine::baseline($db, $cache, 3) === 0
    && $zoneEvents() === [], 'Saving a zone records the side of a member resting in it, once and without an alert');
usleep(5000);
$left = $ingest->process($sam, [['client_event_id' => 'sam-leaves', 'recorded_at_ms' => Time::nowMs()] + $away]);
check($left['results'][0]['advanced_current'] && $zoneEvents() === ['exit_geofence']
    && (int) $db->query("SELECT COUNT(*) FROM notifications WHERE type = 'tracking' AND user_id = 4")->fetchColumn() === 1,
    'The first crossing after a zone is saved alerts the family instead of only setting a baseline');

$created = $definition();
check($geo->update(3, $zoneId, ['name' => 'Home base'] + $circle) && $definition() === $created
    && $geo->update(3, $zoneId, ['name' => 'Home base'] + $circle), 'Renaming a zone keeps its definition, and an unchanged save succeeds');
usleep(5000);
$seenBy($home);
check($zoneEvents() === ['exit_geofence', 'enter_geofence'], 'A renamed zone still alerts on the next crossing');

$db->exec('UPDATE tracking_current SET lat = -29.1, recorded_ms = ' . Time::nowMs() . ' WHERE user_id = 5');
usleep(5000);
check($geo->update(3, $zoneId, ['radius_m' => 300] + $circle) && $definition() > $created, 'Redrawing a zone starts a new definition');
check(GeofenceEngine::baseline($db, $cache, 3) === 1, "A redrawn zone takes each member's side from their pin");
usleep(5000);
$seenBy($away);
check($zoneEvents() === ['exit_geofence', 'enter_geofence', 'exit_geofence'], 'The first crossing after a zone is redrawn alerts');

$db->exec('UPDATE tracking_current SET updated_at = NOW() - INTERVAL 2 HOUR, seen_ms = NULL WHERE user_id = 5');
$geo->update(3, $zoneId, $circle);
check(GeofenceEngine::baseline($db, $cache, 3) === 0, 'A pin whose phone has been silent for hours sets no side');
$db->exec('UPDATE tracking_current SET updated_at = NOW(), recorded_ms = ' . (Time::nowMs() - 10800000) . ' WHERE user_id = 5');
check(GeofenceEngine::baseline($db, $cache, 3) === 0, 'A position that was already hours old when it arrived sets no side');
$db->exec('UPDATE tracking_current SET updated_at = NOW() - INTERVAL 2 HOUR, recorded_ms = ' . (Time::nowMs() - 7230000)
    . ', seen_ms = ' . Time::nowMs() . ' WHERE user_id = 5');
check(GeofenceEngine::baseline($db, $cache, 3) === 1, 'A still phone that checked in recently does');
$db->exec('UPDATE users SET location_sharing = 0 WHERE id = 5');
$geo->update(3, $zoneId, ['radius_m' => 250] + $circle);
check(GeofenceEngine::baseline($db, $cache, 3) === 0, 'A member who stopped sharing is never placed');
$db->exec('UPDATE users SET location_sharing = 1 WHERE id = 5');
check(GeofenceEngine::baseline($db, $cache, 3) === 1, 'Sharing members are placed again');

// The family's Min Accuracy display setting cannot switch boundary alerts off.
$db->exec('UPDATE tracking_family_settings SET min_accuracy_m = 20 WHERE family_id = 3');
$db->exec('UPDATE tracking_current SET updated_at = updated_at, recorded_ms = ' . (Time::nowMs() - 600000) . ' WHERE user_id = 5');
usleep(5000);
$coarse = $ingest->process($sam, [['client_event_id' => 'sam-coarse', 'recorded_at_ms' => Time::nowMs(), 'accuracy_m' => 30] + $away]);
check($coarse['results'][0]['advanced_current'] && $coarse['server_settings']['min_accuracy_m'] === 20
    && $zoneEvents() === ['exit_geofence', 'enter_geofence', 'exit_geofence', 'exit_geofence'],
    'A 30 m fix still decides a crossing when the family asks for 20 m accuracy on the map');
// A fix the phone queued before the save is newer than the pin the side was taken from: it corrects
// that side silently, so a member who had already left is not reported as leaving after the save.
$db->exec('UPDATE tracking_current SET lat = -29.1, accuracy_m = 12, seen_ms = NULL, updated_at = NOW() - INTERVAL 20 MINUTE, recorded_ms = '
    . (Time::nowMs() - 1200000) . ' WHERE user_id = 5');
$geo->update(3, $zoneId, ['radius_m' => 200] + $circle);
check(GeofenceEngine::baseline($db, $cache, 3) === 1, 'A pin 20 minutes old still sets a side');
usleep(5000);
$eventsBefore = $zoneEvents();
$backlog = $ingest->process($sam, [['client_event_id' => 'sam-queued', 'recorded_at_ms' => Time::nowMs() - 900000] + $away,
    ['client_event_id' => 'sam-reconnected', 'recorded_at_ms' => Time::nowMs()] + $away]);
check(array_column($backlog['results'], 'advanced_current') === [true, true] && $zoneEvents() === $eventsBefore,
    'A member who had already left before the save is not reported as leaving after it');
$seenBy($home);
check($zoneEvents() === [...$eventsBefore, 'enter_geofence'], 'The corrected side still alerts on the next real crossing');
echo "Boundary baseline on save and accuracy limit checks passed.\n";

// A phone that only talks to the tracking endpoints keeps its sign-in alive.
$daysLeft = static fn(string $token): int => (int) $db->query('SELECT TIMESTAMPDIFF(DAY, NOW() - INTERVAL 1 MINUTE, expires_at)
    FROM sessions WHERE session_token = ' . $db->quote(hash('sha256', $token)))->fetchColumn();
check($daysLeft('fixture-sam') >= 29, 'Tracking traffic renews a sign-in that is running out');
$db->exec("UPDATE sessions SET expires_at = NOW() + INTERVAL 25 DAY WHERE session_token = " . $db->quote(hash('sha256', 'fixture-sam')));
$_SESSION = ['user_id' => 5, 'session_token' => 'fixture-sam'];
check(SiteContext::fromSession($db) !== null && $daysLeft('fixture-sam') <= 25, 'A sign-in with weeks left is not rewritten on every request');
$db->exec("UPDATE sessions SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE session_token = " . $db->quote(hash('sha256', 'fixture-sam')));
check(SiteContext::fromSession($db) === null && $daysLeft('fixture-sam') <= 0, 'An ended sign-in stays ended');
echo "Sign-in renewal checks passed.\n";

// A push whose first send failed is tried again after an upload, without waiting for the scheduled job.
$dueRows = static fn(): int => (int) $db->query("SELECT COUNT(*) FROM push_deliveries
    WHERE state = 'pending' AND next_at <= NOW()")->fetchColumn();
$lastPush = static fn(string $columns): array => $db->query("SELECT $columns FROM push_deliveries ORDER BY id DESC LIMIT 1")->fetch();
$scheduledJob = new PDO($dsn, getenv('RELATIVES_TRACKING_TEST_USER') ?: 'root', getenv('RELATIVES_TRACKING_TEST_PASSWORD') ?: '',
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$scheduledJob->query("SELECT GET_LOCK('relatives:job:push-deliveries', 0)")->fetchColumn();
check($dueRows() === 1 && PushOutbox::drainDue($db, 1500) === null && $dueRows() === 1,
    'A retry after a response stands back while the scheduled push job runs');
$scheduledJob->query("SELECT RELEASE_LOCK('relatives:job:push-deliveries')")->fetchColumn();
$retried = PushOutbox::drainDue($db, 1500);
$push = $lastPush('state, attempts, next_at > NOW() AS waits');
check($retried !== null && $dueRows() === 0 && (int) $push['attempts'] === 1
    && ($push['state'] !== 'pending' || (int) $push['waits'] === 1),
    'A due push is tried again without the scheduled job, and waits before the next try when the send fails');
check(PushOutbox::drainDue($db, 1500) === null, 'With nothing due, nothing is sent');
$db->exec("UPDATE push_deliveries SET state = 'pending', next_at = NOW() - INTERVAL 1 SECOND, expires_at = NOW() - INTERVAL 1 SECOND
    ORDER BY id DESC LIMIT 1");
check(PushOutbox::drainDue($db, 1500) === 0 && $lastPush('state, reason') === ['state' => 'skipped', 'reason' => 'expired'],
    'A push past its lifetime is closed, not sent');
echo "Push retry without cron checks passed.\n";

// Phone health: what a phone says about starting by itself, as the map and settings read it.
$db->exec('UPDATE users SET location_sharing = 1 WHERE id IN (1, 2)');
PhoneHealth::report($db, 2, 1, $deviceId, ['auto_start' => 'battery', 'app' => '1.9.9', 'os' => '14',
    'maker' => "samsung<script>\n", 'standby' => 'rare']);
$phone = PhoneHealth::family($db, 1)[2];
check($phone['auto_start'] === 'battery' && $phone['app_version'] === '1.9.9' && $phone['maker'] === 'samsungscript'
    && $phone['reports'] === true && $phone['can_test'] === false,
    'A phone reports whether it can start by itself, and its labels are stored as plain text');
PhoneHealth::report($db, 2, 1, $deviceId, ['auto_start' => 'root_me']);
check(PhoneHealth::family($db, 1)[2]['auto_start'] === 'unknown', 'A verdict the server does not know is not stored as given');
PhoneHealth::report($db, 2, 1, $deviceId, ['auto_start' => 'background_location', 'app' => '1.9.9']);
PhoneHealth::report($db, 2, 1, $deviceId, ['family_live' => true]);
check(PhoneHealth::family($db, 1)[2]['auto_start'] === 'background_location', 'A registration from an older app changes nothing');
check(!isset(PhoneHealth::family($db, 2)[2]) && !isset(PhoneHealth::forMap($db, 2)[2]), "Another family cannot read this family's phones");
$onMap = PhoneHealth::forMap($db, 1)[2];
check($onMap['auto_start'] === 'background_location' && $onMap['reports'] === true && array_keys($onMap) === ['auto_start', 'heard_ms', 'reports'],
    'The map receives only the verdict and the last contact');

// Push receipts: the server learns that a start push arrived and what the phone could do with it.
$viewerC = TrackingWake::newId();
$receiptSession = $live->view($sender, $viewerC, true)['session']['id'];
$answer = $db->prepare('SELECT state, reason, received_ms IS NOT NULL AND received_ms >= invited_ms AS answered
    FROM tracking_live_phones WHERE device_id = ?');
$answerOf = static function (string $device) use ($answer): array {
    $answer->execute([$device]);
    return $answer->fetch();
};
check($live->presence(1)[2]['answered'] === false && (int) $answerOf($deviceId)['answered'] === 0, 'An invited phone has not answered yet');
check($live->received($recipient, $receiptSession, $deviceId, false, 'ready') === true
    && $live->presence(1)[2] === ['state' => 'starting', 'last_seen_ms' => null, 'phones' => 2, 'live_phones' => 0,
        'answered' => true, 'reason' => 'ready'],
    'A phone that acknowledges its start push is shown as answered while it starts');
check($live->received($recipient, TrackingWake::newId(), $deviceId, true, 'battery') === false
    && $answerOf($deviceId)['state'] === 'starting', 'A receipt for another session changes nothing');
$live->received($otherSession, $receiptSession, $deviceId, true, 'battery');
check($answerOf($deviceId)['state'] === 'starting' && $answerOf($deviceId)['reason'] === 'ready',
    'Another sign-in cannot answer for this phone');
$live->received($recipient, $receiptSession, $deviceId, true, 'background_location');
$shown = $live->presence(1)[2];
check($shown['state'] === 'open_required' && $shown['reason'] === 'background_location' && $shown['answered'] === true,
    'A phone that Android would not start says why, and the map shows it ahead of a phone that said nothing');
$db->prepare('UPDATE tracking_live_phones SET invited_ms = invited_ms - 301000 WHERE device_id = ?')->execute([$deviceId]);
check(in_array($deviceId, array_column($live->view($sender, $viewerC, true)['targets'], 'installation_id'), true)
    && (int) $answerOf($deviceId)['answered'] === 0, 'A phone that is asked again has not answered the new push');
PhoneHealth::receipt($db, 2, 1, $deviceId, 'family_live_start', 'normal', 'open_required', 'battery');
$phone = PhoneHealth::family($db, 1)[2];
check($phone['push_priority'] === 'normal' && $phone['push_result'] === 'open_required' && $phone['push_ms'] > 0
    && $phone['auto_start'] === 'battery', 'A receipt records how the push arrived and refreshes the verdict');
PhoneHealth::receipt($db, 2, 1, $deviceId, 'tracking_revive', 'high', 'alive', null);
$phone = PhoneHealth::family($db, 1)[2];
check($phone['push_result'] === 'alive' && $phone['push_priority'] === 'high' && $phone['auto_start'] === 'battery',
    'A receipt without a verdict keeps the last one');
$live->view($sender, $viewerC, false);
$db->exec('UPDATE tracking_live_sessions SET expires_ms = 0 WHERE family_id = 1');
echo "Phone health and push receipt checks passed.\n";

// Watchdog: a sharing phone that has gone quiet is asked to start again, with nobody on the map.
$asked = [];
$accept = static function (array $phones) use (&$asked): array {
    $asked = array_column($phones, 'installation_id');
    return array_fill_keys(array_keys($phones), 'accepted');
};
$silentFor = static fn(int $minutes): int|false => $db->exec("UPDATE tracking_current
    SET updated_at = NOW() - INTERVAL $minutes MINUTE, seen_ms = NULL WHERE user_id = 2");
$silentFor(40);
check(PhoneWatchdog::quietPhones($db, Time::nowMs()) === [], 'A quiet phone whose app cannot act on a revive push is left alone');
$db->prepare("UPDATE fcm_tokens SET device_info = '{\"family_live\":true,\"revive\":true}'
    WHERE installation_id = ? AND device_type = 'android'")->execute([$deviceId]);
check(PhoneHealth::family($db, 1)[2]['can_test'] === true, 'A phone that can act on a revive push can be tested from settings');
$silentFor(10);
check(PhoneWatchdog::quietPhones($db, Time::nowMs()) === [], 'A phone heard from 10 minutes ago is not quiet');
$silentFor(20);
check(count(PhoneWatchdog::quietPhones($db, Time::nowMs())) === 1, 'A phone silent for 20 minutes is already due');
$silentFor(40);
$quiet = PhoneWatchdog::quietPhones($db, Time::nowMs());
check(count($quiet) === 1 && $quiet[0]['installation_id'] === $deviceId && $quiet[0]['attempts'] === 0,
    'A sharing phone silent for 40 minutes is due, and only that phone');
check(PhoneWatchdog::run($db, 1000, $accept) === ['quiet' => 1, 'asked' => 1, 'notices' => 0] && $asked === [$deviceId],
    'The watchdog asks a quiet phone once');
check(PhoneWatchdog::run($db, 1000, $accept)['quiet'] === 0, 'It does not ask again within the hour');
$refused = static fn(array $phones): array => array_fill_keys(array_keys($phones), 'temporary');
// Time passes with the phone still silent: the last attempt and the last contact both move into the past.
$later = new class($db) {
    public function __construct(private PDO $db) {}
    public function execute(array $values): void
    {
        $this->db->prepare('UPDATE tracking_phone_health SET revive_ms = revive_ms - ? WHERE user_id = 2 AND device_id = ?')->execute($values);
        $this->db->exec('UPDATE tracking_current SET updated_at = updated_at - INTERVAL ' . intdiv((int) $values[0], 1000) . ' SECOND WHERE user_id = 2');
    }
};
$attempts = static fn(): int => (int) $db->query('SELECT revives FROM tracking_phone_health WHERE user_id = 2 AND revives > 0')->fetchColumn();
$later->execute([1800000, $deviceId]);
check(PhoneWatchdog::run($db, 1000, $refused)['asked'] === 0 && $attempts() === 1, 'A push Firebase did not accept is not counted as an attempt');
check(PhoneWatchdog::run($db, 1000, $accept)['asked'] === 1 && $attempts() === 2, 'A second attempt follows 30 minutes after the first');
$later->execute([1800000, $deviceId]);
check(PhoneWatchdog::run($db, 1000, $accept)['quiet'] === 0, 'The third attempt waits 2 hours');
$later->execute([5400000, $deviceId]);
$noticesBefore = $trackingNotices();
check(PhoneWatchdog::run($db, 1000, $accept) === ['quiet' => 1, 'asked' => 1, 'notices' => 1] && $trackingNotices() === $noticesBefore + 1,
    'After three unanswered attempts the rest of the family is told');
$notice = $db->query("SELECT user_id, from_user_id, title, message FROM notifications WHERE type = 'tracking' ORDER BY id DESC LIMIT 1")->fetch();
check((int) $notice['user_id'] === 1 && (int) $notice['from_user_id'] === 2 && $notice['title'] === 'Location sharing stopped'
    && str_starts_with($notice['message'], "Recipient's phone stopped sharing its location. Last heard from at "),
    'The notice names the member and when their phone was last heard from');
$later->execute([21600000, $deviceId]);
check(PhoneWatchdog::run($db, 1000, $accept) === ['quiet' => 1, 'asked' => 1, 'notices' => 0] && $trackingNotices() === $noticesBefore + 1,
    'The family is told once a day, however many attempts follow');
$db->exec('UPDATE tracking_current SET seen_ms = ' . (Time::nowMs() - 1560000) . ', updated_at = updated_at WHERE user_id = 2');
$db->exec('UPDATE tracking_phone_health SET revive_ms = ' . (Time::nowMs() - 1800000) . ' WHERE user_id = 2');
$quiet = PhoneWatchdog::quietPhones($db, Time::nowMs());
check(count($quiet) === 1 && $quiet[0]['attempts'] === 0, 'A phone heard from after an attempt starts a new count when it goes quiet again');
$db->exec('UPDATE tracking_phone_health SET revive_ms = NULL, revives = 0 WHERE user_id = 2');
$due = static fn(): int => count(PhoneWatchdog::quietPhones($db, Time::nowMs()));
$toggle = static function (string $off, string $on) use ($db, $due): bool {
    $db->exec($off);
    $skipped = $due() === 0;
    $db->exec($on);
    return $skipped && $due() === 1;
};
check($toggle("UPDATE fcm_tokens SET wake_capability = 'paused' WHERE id = 1", "UPDATE fcm_tokens SET wake_capability = 'silent_ready' WHERE id = 1"),
    'A phone whose sharing is paused on purpose is not asked');
check($toggle('UPDATE users SET location_sharing = 0 WHERE id = 2', 'UPDATE users SET location_sharing = 1 WHERE id = 2'),
    'A member who stopped sharing is not asked');
check($toggle('UPDATE tracking_family_settings SET mode = 0 WHERE family_id = 1', 'UPDATE tracking_family_settings SET mode = 1 WHERE family_id = 1'),
    'A family with tracking off is not asked');
$signIn = $db->quote($recipient->sessionHash());
check($toggle("UPDATE sessions SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE session_token = $signIn",
    "UPDATE sessions SET expires_at = NOW() + INTERVAL 1 DAY WHERE session_token = $signIn"), 'A signed-out phone is not asked');
$_ENV['TRACKING_WATCHDOG'] = '0';
check(PhoneWatchdog::run($db, 1000, $accept) === ['quiet' => 0, 'asked' => 0, 'notices' => 0], 'TRACKING_WATCHDOG=0 switches the watchdog off');
unset($_ENV['TRACKING_WATCHDOG']);
check(LocationNotice::content(['event_type' => 'sharing_stopped', 'captured_at_ms' => 0, 'tracking_family_id' => 1], 'Recipient', null) === null,
    'A phone that was never heard from produces no notice');
echo "Tracking watchdog checks passed.\n";
