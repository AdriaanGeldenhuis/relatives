-- Synthetic schema used by the authenticated release smoke test.
CREATE TABLE families (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(120) NOT NULL,
    owner_user_id BIGINT UNSIGNED, invite_code CHAR(8) UNIQUE, trial_started_at DATETIME,
    timezone VARCHAR(64) DEFAULT 'Africa/Johannesburg', created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    trial_ends_at DATETIME, subscription_status VARCHAR(16) DEFAULT 'trial', subscription_expires_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, role VARCHAR(16) NOT NULL,
    full_name VARCHAR(120) NOT NULL, email VARCHAR(190) NOT NULL UNIQUE, password_hash VARCHAR(255) NOT NULL,
    status VARCHAR(16) DEFAULT 'active', avatar_color VARCHAR(7), has_avatar TINYINT DEFAULT 0,
    last_login DATETIME, location_sharing TINYINT DEFAULT 1, location_tracking_mode VARCHAR(16),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE shopping_lists (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL, icon VARCHAR(50), created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE sessions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
    session_token CHAR(64) NOT NULL UNIQUE, csrf_token CHAR(64) NOT NULL, ip VARBINARY(16), user_agent VARCHAR(255),
    expires_at DATETIME NOT NULL, created_at DATETIME NOT NULL
) ENGINE=InnoDB;
CREATE TABLE subscriptions (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, status VARCHAR(16), expires_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE messages (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL,
    message_type VARCHAR(16), content TEXT, media_path TEXT, media_thumbnail TEXT, reply_to_message_id BIGINT UNSIGNED,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, edited_at DATETIME, edit_count INT DEFAULT 0, deleted_at DATETIME, pinned TINYINT DEFAULT 0
) ENGINE=InnoDB;
CREATE TABLE message_reactions (
    message_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL, emoji VARCHAR(40), created_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE message_reads (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    message_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL,
    read_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY unique_read (message_id, user_id)
) ENGINE=InnoDB;
CREATE TABLE message_settings (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, family_id BIGINT NOT NULL UNIQUE, max_messages INT DEFAULT 500,
    auto_delete_days INT, allow_editing TINYINT(1) DEFAULT 1, edit_time_limit_minutes INT DEFAULT 15,
    allow_deletion TINYINT(1) DEFAULT 1, require_admin_for_bulk TINYINT(1) DEFAULT 1,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE message_edit_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, message_id BIGINT NOT NULL, previous_content TEXT,
    edited_by BIGINT NOT NULL, edited_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_message (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE message_search_index (
    message_id BIGINT PRIMARY KEY, family_id BIGINT NOT NULL, search_content TEXT, has_media TINYINT(1) DEFAULT 0,
    has_reactions TINYINT(1) DEFAULT 0, indexed_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_family (family_id), FULLTEXT KEY ft_search_content (search_content)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE typing_indicators (
    family_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (family_id, user_id)
) ENGINE=InnoDB;
CREATE TABLE notes (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED,
    type ENUM('text','voice') NOT NULL DEFAULT 'text', title VARCHAR(160), body TEXT, audio_path VARCHAR(255),
    image_path VARCHAR(255), color CHAR(7) DEFAULT '#ffffff', pinned TINYINT DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL, from_user_id BIGINT UNSIGNED, type VARCHAR(30),
    priority VARCHAR(16), category VARCHAR(30), title VARCHAR(255), message TEXT, icon VARCHAR(64), sound VARCHAR(64),
    vibrate TINYINT, action_url VARCHAR(500), data_json TEXT, requires_interaction TINYINT, expires_at DATETIME,
    is_read TINYINT DEFAULT 0, read_at DATETIME, created_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE notification_preferences (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL, category VARCHAR(30) NOT NULL,
    enabled TINYINT DEFAULT 1, push_enabled TINYINT DEFAULT 1, sound_enabled TINYINT DEFAULT 1, vibrate_enabled TINYINT DEFAULT 1,
    quiet_hours_enabled TINYINT DEFAULT 0, quiet_hours_start TIME, quiet_hours_end TIME,
    UNIQUE KEY uq_pref (user_id, category)
) ENGINE=InnoDB;
CREATE TABLE fcm_tokens (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL, token VARCHAR(255),
    device_type VARCHAR(20) NOT NULL DEFAULT 'android', device_info TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE user_privacy_settings (
    user_id BIGINT UNSIGNED PRIMARY KEY, allow_messages TINYINT DEFAULT 1, show_online_status TINYINT DEFAULT 1,
    show_last_seen TINYINT DEFAULT 1
) ENGINE=InnoDB;
CREATE TABLE events (
    id BIGINT UNSIGNED PRIMARY KEY, family_id BIGINT UNSIGNED NOT NULL, user_id BIGINT UNSIGNED NOT NULL,
    title VARCHAR(255), starts_at DATETIME NOT NULL, status VARCHAR(16) DEFAULT 'pending', kind VARCHAR(16),
    recurrence_parent_id BIGINT UNSIGNED, reminder_minutes INT, reminder_sent_at DATETIME, updated_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE weather_notification_schedule (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id BIGINT NOT NULL UNIQUE, enabled TINYINT(1) NOT NULL DEFAULT 1,
    notification_time TIME NOT NULL DEFAULT '07:00:00', include_forecast TINYINT(1) NOT NULL DEFAULT 1, last_sent DATETIME
) ENGINE=InnoDB;
CREATE TABLE event_reminders (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, event_id BIGINT UNSIGNED, trigger_type VARCHAR(16),
    trigger_offset INT, snooze_until DATETIME, next_trigger_at DATETIME, is_sent TINYINT DEFAULT 0, sent_at DATETIME
) ENGINE=InnoDB;
CREATE TABLE event_sync_queue (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, event_id BIGINT UNSIGNED, status VARCHAR(32), created_at DATETIME,
    retry_count INT DEFAULT 0, max_retries INT DEFAULT 3, priority INT DEFAULT 0, next_retry_at DATETIME
) ENGINE=InnoDB;
