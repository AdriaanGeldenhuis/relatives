<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

$fail = static function (string $message): void {
    file_put_contents('php://stderr', $message . "\n");
    exit(1);
};

$root = $argv[1] ?? getenv('RELATIVES_RELEASE_ROOT') ?: dirname(__DIR__);
if (PHP_VERSION_ID < 80200) {
    $fail("Release requires PHP 8.2 or newer. Detected " . PHP_VERSION . ".");
}
foreach (['pdo_mysql', 'openssl', 'curl', 'mbstring', 'fileinfo'] as $extension) {
    if (!extension_loaded($extension)) {
        $fail("Release requires PHP extension $extension.");
    }
}
$lines = @file($root . '/.env', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
if ($lines === false) {
    $fail("Release configuration is missing.");
}
$env = [];
foreach ($lines as $line) {
    if (!str_starts_with(ltrim($line), '#') && str_contains($line, '=')) {
        [$key, $value] = explode('=', $line, 2);
        $env[trim($key)] = trim(trim($value), "\"'");
    }
}
foreach (['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASS', 'APP_URL', 'OPENWEATHER_API_KEY'] as $key) {
    if (empty($env[$key])) {
        $fail("Release configuration requires $key.");
    }
}
if (($env['WEB_PUSH_ENABLED'] ?? '0') === '1' && (
    !preg_match('/^[A-Za-z0-9_-]{87}$/D', $env['WEB_PUSH_PUBLIC_KEY'] ?? '')
    || !preg_match('/^[A-Za-z0-9_-]{43}$/D', $env['WEB_PUSH_PRIVATE_KEY'] ?? ''))) {
    $fail("Web Push is enabled and requires valid VAPID keys.");
}
try {
    $db = new PDO('mysql:host=' . $env['DB_HOST'] . ';dbname=' . $env['DB_NAME'] . ';charset=utf8mb4',
        $env['DB_USER'], $env['DB_PASS'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $required = [
        'tracking_current' => ['lat', 'lng', 'recorded_ms'],
        'tracking_locations' => ['lat', 'lng', 'recorded_at'],
        'tracking_family_settings' => ['mode', 'idle_interval_seconds'],
        'tracking_wake_targets' => ['installation_id'],
        'tracking_place_state' => ['user_id'],
        'fcm_tokens' => ['installation_id', 'wake_session_hash'],
        'notifications' => ['expires_at', 'data_json'],
        'notification_preferences' => ['quiet_hours_enabled', 'vibrate_enabled'],
        'events' => ['reminder_minutes', 'reminder_sent_at'],
        'event_reminders' => ['next_trigger_at'],
        'event_sync_queue' => ['id'],
        'user_privacy_settings' => ['allow_messages'],
        'account_deletion_requests' => ['user_id'],
        'account_deletion_outcomes' => ['operator_id'],
        'ht_trips' => ['budget_currency'],
        'ht_trip_expenses' => ['currency'],
        'web_push_subscriptions' => ['session_hash'],
        'push_deliveries' => ['receipt', 'lease_id', 'expires_at'],
        'message_send_receipts' => ['client_id'],
        'message_revisions' => ['revision'],
        'message_changes' => ['revision'],
        'scheduled_deliveries' => ['event_key'],
        'scheduled_job_status' => ['last_success_at'],
        'weather_saved_cities' => ['user_id'],
    ];
    $lookup = $db->prepare('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
    foreach ($required as $table => $columns) {
        $lookup->execute([$table]);
        if (array_diff($columns, $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail("Database schema migration is required for $table.");
        }
    }
    $triggers = (int) $db->query("SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
        AND TRIGGER_NAME IN ('relatives_chat_insert', 'relatives_chat_update', 'relatives_chat_delete')")->fetchColumn();
    if ($triggers !== 3) {
        $fail("Install the chat revision triggers before deploying.");
    }
    $lookup->execute(['notes']);
    $noteColumns = $lookup->fetchAll(PDO::FETCH_COLUMN);
    if (!$noteColumns) {
        $fail("The Notes table is missing.");
    }
    if (!in_array('image_path', $noteColumns, true)) {
        try {
            $db->exec('ALTER TABLE notes ADD COLUMN image_path TEXT NULL');
        } catch (PDOException) {
            $fail("Could not add the Notes photo column. Apply the Notes image path migration.");
        }
    }
    echo "Notes photo storage column is ready.\n";
    foreach ([
        'tracking migration 004' => 'RELATIVES_TRACKING_EVIDENCE_SQL',
        'tracking migration 005' => 'RELATIVES_TRACKING_LIVE_SQL',
        'tracking migration 006' => 'RELATIVES_TRACKING_INVITES_SQL',
        'tracking migration 007' => 'RELATIVES_TRACKING_PHONE_HEALTH_SQL',
        'Flash ranked rounds migration' => 'RELATIVES_FLASH_ROUNDS_SQL',
        'Rumblejack scores migration' => 'RELATIVES_RUMBLEJACK_SCORES_SQL',
        'Who Did That? migration' => 'RELATIVES_WHO_DID_THAT_SQL',
        'app crash reports migration' => 'RELATIVES_APP_CRASH_REPORTS_SQL',
        'chat receipts migration' => 'RELATIVES_CHAT_RECEIPTS_SQL',
        'notification settings migration' => 'RELATIVES_NOTIFICATION_SETTINGS_SQL',
        'schedule series migration' => 'RELATIVES_SCHEDULE_SERIES_SQL',
        'sign-up consent migration' => 'RELATIVES_SIGNUP_CONSENT_SQL',
        'content reports and request limits migration' => 'RELATIVES_CONTENT_SAFETY_SQL',
    ] as $name => $variable) {
        $sql = getenv($variable);
        if ($sql === false) {
            continue;
        }
        try {
            $migration = base64_decode($sql, true);
            if ($migration === false) {
                $fail("Could not read $name.");
            }
            $db->exec('SET SESSION lock_wait_timeout = 10');
            $statement = $db->query($migration);
            while ($statement->nextRowset()) {
                // Drain the idempotent DDL results before checking columns.
            }
            $statement->closeCursor();
        } catch (Throwable) {
            $fail("Could not apply $name. Check database permissions and schema locks.");
        }
    }
    foreach ([
        'tracking_current' => ['pending_fix_json', 'consent_scope', 'seen_ms', 'secondary_fix_json'],
        'tracking_geofence_state' => ['observed_ms', 'definition_hash'],
        'tracking_place_state' => ['observed_ms', 'definition_hash'],
        'tracking_geofences' => ['revision_ms'],
        'tracking_live_sessions' => ['session_id', 'expires_ms'],
        'tracking_live_viewers' => ['viewer_id', 'expires_ms'],
        'tracking_live_phones' => ['device_id', 'last_seen_ms', 'invited_ms', 'invites', 'received_ms', 'reason'],
        'tracking_phone_health' => ['device_id', 'auto_start', 'push_ms', 'revive_ms', 'notice_ms', 'test_ms'],
    ] as $table => $columns) {
        $lookup->execute([$table]);
        if (array_diff($columns, $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail("Apply the tracking schema migrations for $table.");
        }
    }
    echo "Tracking accuracy, geofence, live session and phone health schema is ready.\n";
    if (getenv('RELATIVES_FLASH_ROUNDS_SQL') !== false) {
        $lookup->execute(['flash_ranked_rounds']);
        if (array_diff(['challenge_date', 'user_id', 'started_ms', 'locked_ms', 'answer_text'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The Flash ranked rounds migration is incomplete.');
        }
        echo "Flash ranked rounds schema is ready.\n";
    }
    if (getenv('RELATIVES_RUMBLEJACK_SCORES_SQL') !== false) {
        $lookup->execute(['rumblejack_scores']);
        if (array_diff(['user_id', 'family_id', 'stage_id', 'run_score', 'score', 'time_ms', 'seeds', 'gems', 'mode',
            'run_uuid', 'played_at', 'created_at', 'flagged'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The Rumblejack scores migration is incomplete.');
        }
        echo "Rumblejack scores schema is ready.\n";
    }
    foreach ([
        'who_did_that_rounds' => ['id', 'public_id', 'family_id', 'author_id', 'submission_key', 'question',
            'choice_1', 'choice_2', 'choice_3', 'correct_option', 'story', 'created_at'],
        'who_did_that_guesses' => ['round_id', 'user_id', 'chosen_option', 'created_at'],
    ] as $table => $columns) {
        $lookup->execute([$table]);
        if (array_diff($columns, $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The Who Did That? migration is incomplete.');
        }
    }
    echo "Who Did That? schema is ready.\n";
    if (getenv('RELATIVES_APP_CRASH_REPORTS_SQL') !== false) {
        $lookup->execute(['app_crash_reports']);
        if (array_diff(['user_id', 'family_id', 'installation_id', 'app_version', 'version_code', 'sdk_int', 'device',
            'kind', 'occurred_ms', 'description', 'trace', 'created_at'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The app crash reports migration is incomplete.');
        }
        echo "App crash reports schema is ready.\n";
    }
    if (getenv('RELATIVES_CHAT_RECEIPTS_SQL') !== false) {
        $lookup->execute(['message_receipts']);
        if (array_diff(['family_id', 'user_id', 'delivered_upto', 'read_upto'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The chat receipts migration is incomplete.');
        }
        echo "Chat receipts schema is ready.\n";
    }
    if (getenv('RELATIVES_NOTIFICATION_SETTINGS_SQL') !== false) {
        $lookup->execute(['notification_settings']);
        if (array_diff(['user_id', 'show_previews'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The notification settings migration is incomplete.');
        }
        echo "Notification settings schema is ready.\n";
    }
    if (getenv('RELATIVES_SCHEDULE_SERIES_SQL') !== false) {
        $lookup->execute(['events']);
        if (!in_array('recurrence_slot', $lookup->fetchAll(PDO::FETCH_COLUMN), true)) {
            $fail('The schedule series migration is incomplete.');
        }
        echo "Schedule repeating events schema is ready.\n";
    }
    if (getenv('RELATIVES_SIGNUP_CONSENT_SQL') !== false) {
        $lookup->execute(['user_consents']);
        if (array_diff(['user_id', 'document', 'version', 'accepted_at'], $lookup->fetchAll(PDO::FETCH_COLUMN))) {
            $fail('The sign-up consent migration is incomplete.');
        }
        echo "Sign-up consent schema is ready.\n";
    }
    if (getenv('RELATIVES_CONTENT_SAFETY_SQL') !== false) {
        foreach ([
            'content_reports' => ['id', 'family_id', 'reporter_id', 'content_type', 'content_id', 'author_id', 'reason',
                'details', 'content_text', 'media_path', 'status', 'operator_id', 'created_at', 'reviewed_at'],
            'request_limits' => ['bucket', 'hits', 'resets_at'],
        ] as $table => $columns) {
            $lookup->execute([$table]);
            if (array_diff($columns, $lookup->fetchAll(PDO::FETCH_COLUMN))) {
                $fail('The content reports and request limits migration is incomplete.');
            }
        }
        echo "Content reports and request limits schema is ready.\n";
    }
} catch (Throwable) {
    $fail("Could not verify the release database.");
}
echo "Release database and PHP readiness checks passed.\n";
