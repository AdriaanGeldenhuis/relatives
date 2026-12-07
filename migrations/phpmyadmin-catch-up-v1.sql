-- =====================================================================
-- Relatives database catch-up  (MariaDB 10.5 or newer)
--
-- How to run: phpMyAdmin > choose the Relatives database on the left >
-- SQL tab > paste this whole file > Go.
--
-- Safe to run more than once. It only adds what is missing:
--   * CREATE TABLE IF NOT EXISTS for tables the site uses
--   * ADD COLUMN / ADD INDEX IF NOT EXISTS on existing tables
-- It never drops, empties or rewrites a table and changes no rows.
-- The last statement checks the tables and key columns the site needs
-- (including those the deploy adds): no rows means all are present.
-- =====================================================================

SET NAMES utf8mb4;
SET @relatives_fk_checks := @@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------------
-- Account privacy and deletion
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `user_privacy_settings` (
  `user_id` bigint(20) unsigned NOT NULL,
  `location_sharing` tinyint(1) NOT NULL DEFAULT 1,
  `show_online_status` tinyint(1) NOT NULL DEFAULT 1,
  `show_last_seen` tinyint(1) NOT NULL DEFAULT 1,
  `allow_messages` tinyint(1) NOT NULL DEFAULT 1,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_privacy_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_deletion_requests` (
  `user_id` bigint(20) unsigned NOT NULL,
  `requested_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_account_deletion_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_deletion_outcomes` (
  `user_id` bigint(20) unsigned NOT NULL,
  `operator_id` bigint(20) unsigned NOT NULL,
  `status` enum('in_progress','completed') NOT NULL,
  `recorded_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ---------------------------------------------------------------------
-- Push delivery, chat sync, scheduled jobs and weather
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `web_push_subscriptions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `endpoint_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `endpoint` varchar(2048) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `public_key` varchar(128) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `auth_secret` varchar(64) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `session_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_web_push_endpoint` (`endpoint_hash`),
  KEY `idx_web_push_user` (`user_id`,`session_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `push_deliveries` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `notification_id` bigint(20) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `channel` enum('fcm','web') NOT NULL,
  `device_id` bigint(20) unsigned NOT NULL,
  `receipt` char(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `state` enum('pending','accepted','delivered','skipped','failed') NOT NULL DEFAULT 'pending',
  `reason` varchar(32) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL,
  `attempts` smallint(5) unsigned NOT NULL DEFAULT 0,
  `next_at` datetime NOT NULL DEFAULT current_timestamp(),
  `lease_until` datetime DEFAULT NULL,
  `lease_id` char(32) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `accepted_at` datetime DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_delivery` (`notification_id`,`channel`,`device_id`),
  UNIQUE KEY `uq_delivery_receipt` (`receipt`),
  KEY `idx_delivery_due` (`state`,`next_at`,`id`),
  KEY `idx_delivery_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `message_send_receipts` (
  `user_id` bigint(20) unsigned NOT NULL,
  `client_id` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `message_id` bigint(20) unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`user_id`,`client_id`),
  KEY `idx_message_receipts_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `message_revisions` (
  `family_id` bigint(20) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`family_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `message_changes` (
  `family_id` bigint(20) unsigned NOT NULL,
  `revision` bigint(20) unsigned NOT NULL,
  `message_id` bigint(20) unsigned NOT NULL,
  `deleted` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`family_id`,`revision`),
  KEY `idx_message_changes_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `scheduled_deliveries` (
  `event_key` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`event_key`),
  KEY `idx_scheduled_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `scheduled_job_status` (
  `job_name` varchar(48) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `last_started_at` datetime DEFAULT NULL,
  `last_success_at` datetime DEFAULT NULL,
  `last_failure_at` datetime DEFAULT NULL,
  PRIMARY KEY (`job_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `weather_saved_cities` (
  `user_id` bigint(20) unsigned NOT NULL,
  `name` varchar(150) NOT NULL,
  `lat` decimal(7,4) NOT NULL,
  `lon` decimal(7,4) NOT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ---------------------------------------------------------------------
-- Holiday & Travel
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ht_trips` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `family_id` bigint(20) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `title` varchar(255) NOT NULL,
  `destination` varchar(255) NOT NULL,
  `origin` varchar(255) DEFAULT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `travelers_count` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `travelers_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'Array of {name, age, notes}' CHECK (json_valid(`travelers_json`)),
  `budget_currency` varchar(10) NOT NULL DEFAULT 'ZAR',
  `budget_min` decimal(12,2) DEFAULT NULL,
  `budget_comfort` decimal(12,2) DEFAULT NULL,
  `budget_max` decimal(12,2) DEFAULT NULL,
  `preferences_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT '{style, food_prefs, mobility, pace, etc}' CHECK (json_valid(`preferences_json`)),
  `status` enum('draft','planned','locked','active','completed','cancelled') NOT NULL DEFAULT 'draft',
  `current_plan_version` int(10) unsigned DEFAULT NULL,
  `share_code` varchar(32) DEFAULT NULL COMMENT 'For sharing trip with non-family',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_family` (`family_id`),
  KEY `idx_user` (`user_id`),
  KEY `idx_status` (`status`),
  KEY `idx_dates` (`start_date`,`end_date`),
  KEY `idx_share_code` (`share_code`),
  CONSTRAINT `ht_trips_ibfk_1` FOREIGN KEY (`family_id`) REFERENCES `families` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trips_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_plan_versions` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `version_number` int(10) unsigned NOT NULL DEFAULT 1,
  `plan_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'Full AI-generated plan structure' CHECK (json_valid(`plan_json`)),
  `summary_text` text DEFAULT NULL COMMENT 'Human-readable summary',
  `created_by` enum('user','ai','system') NOT NULL DEFAULT 'ai',
  `refinement_instruction` text DEFAULT NULL COMMENT 'What user asked AI to change',
  `is_active` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_trip` (`trip_id`),
  KEY `idx_version` (`trip_id`,`version_number`),
  KEY `idx_active` (`trip_id`,`is_active`),
  CONSTRAINT `ht_trip_plan_versions_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_members` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `user_id` bigint(20) unsigned DEFAULT NULL COMMENT 'NULL if invited but not yet joined',
  `invited_email` varchar(255) DEFAULT NULL,
  `invited_phone` varchar(50) DEFAULT NULL,
  `role` enum('owner','editor','viewer') NOT NULL DEFAULT 'viewer',
  `status` enum('invited','accepted','declined') NOT NULL DEFAULT 'invited',
  `invite_token` varchar(64) DEFAULT NULL,
  `invited_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `joined_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_trip` (`trip_id`),
  KEY `idx_user` (`user_id`),
  KEY `idx_invite_token` (`invite_token`),
  CONSTRAINT `ht_trip_members_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_members_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_votes` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `created_by_user_id` bigint(20) unsigned NOT NULL,
  `title` varchar(255) NOT NULL,
  `description` text DEFAULT NULL,
  `options_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'Array of {id, label, plan_summary}' CHECK (json_valid(`options_json`)),
  `status` enum('open','closed') NOT NULL DEFAULT 'open',
  `winning_option_id` varchar(50) DEFAULT NULL,
  `closes_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `closed_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_trip` (`trip_id`),
  KEY `idx_status` (`status`),
  KEY `created_by_user_id` (`created_by_user_id`),
  CONSTRAINT `ht_trip_votes_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_votes_ibfk_2` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_vote_responses` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `vote_id` int(10) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `option_id` varchar(50) NOT NULL,
  `vote_value` enum('love','meh','no') NOT NULL,
  `comment` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_vote_user_option` (`vote_id`,`user_id`,`option_id`),
  KEY `idx_vote` (`vote_id`),
  KEY `idx_user` (`user_id`),
  CONSTRAINT `ht_trip_vote_responses_ibfk_1` FOREIGN KEY (`vote_id`) REFERENCES `ht_trip_votes` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_vote_responses_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_wallet_items` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `type` enum('ticket','booking','doc','note','qr','link','contact','insurance','visa') NOT NULL,
  `label` varchar(255) NOT NULL,
  `content` text DEFAULT NULL COMMENT 'Text content, JSON, or URL',
  `file_path` varchar(500) DEFAULT NULL COMMENT 'Path to uploaded file',
  `file_type` varchar(50) DEFAULT NULL,
  `file_size` int(10) unsigned DEFAULT NULL,
  `is_essential` tinyint(1) NOT NULL DEFAULT 0 COMMENT 'Show prominently offline',
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_trip` (`trip_id`),
  KEY `idx_type` (`trip_id`,`type`),
  KEY `idx_essential` (`trip_id`,`is_essential`),
  KEY `user_id` (`user_id`),
  CONSTRAINT `ht_trip_wallet_items_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_wallet_items_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_expenses` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `paid_by` bigint(20) unsigned NOT NULL COMMENT 'User who paid',
  `category` enum('food','fuel','transport','stay','activity','shopping','tips','other') NOT NULL,
  `description` varchar(255) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `currency` varchar(10) NOT NULL DEFAULT 'ZAR',
  `expense_date` date NOT NULL,
  `receipt_path` varchar(500) DEFAULT NULL,
  `split_with_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'Array of user_ids to split with' CHECK (json_valid(`split_with_json`)),
  `notes` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_trip` (`trip_id`),
  KEY `idx_paid_by` (`paid_by`),
  KEY `idx_category` (`trip_id`,`category`),
  KEY `idx_date` (`trip_id`,`expense_date`),
  CONSTRAINT `ht_trip_expenses_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_expenses_ibfk_2` FOREIGN KEY (`paid_by`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_ai_cache` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `prompt_hash` varchar(64) NOT NULL COMMENT 'SHA256 of prompt',
  `response_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`response_json`)),
  `model` varchar(50) NOT NULL,
  `tokens_used` int(10) unsigned DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `expires_at` timestamp NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prompt_hash` (`prompt_hash`),
  KEY `idx_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_ai_rate_limits` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `requests_count` int(10) unsigned NOT NULL DEFAULT 0,
  `window_start` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user` (`user_id`),
  CONSTRAINT `ht_ai_rate_limits_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_user_calendar_tokens` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `provider` enum('google','microsoft','apple') NOT NULL DEFAULT 'google',
  `access_token` text NOT NULL,
  `refresh_token` text DEFAULT NULL,
  `token_type` varchar(50) DEFAULT 'Bearer',
  `scope` text DEFAULT NULL,
  `expires_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_provider` (`user_id`,`provider`),
  CONSTRAINT `ht_user_calendar_tokens_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ht_trip_packing_items` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `trip_id` int(10) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `category` varchar(50) NOT NULL COMMENT 'essentials, weather, activities, kids, etc',
  `item_name` varchar(255) NOT NULL,
  `quantity` tinyint(3) unsigned NOT NULL DEFAULT 1,
  `is_packed` tinyint(1) NOT NULL DEFAULT 0,
  `packed_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_trip_user` (`trip_id`,`user_id`),
  KEY `idx_category` (`trip_id`,`category`),
  KEY `user_id` (`user_id`),
  CONSTRAINT `ht_trip_packing_items_ibfk_1` FOREIGN KEY (`trip_id`) REFERENCES `ht_trips` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ht_trip_packing_items_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ---------------------------------------------------------------------
-- Games
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `blockforge_scores` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int(10) unsigned NOT NULL,
  `family_id` int(10) unsigned DEFAULT NULL,
  `mode` enum('solo','daily','family') NOT NULL DEFAULT 'solo',
  `score` int(10) unsigned NOT NULL DEFAULT 0,
  `lines_cleared` int(10) unsigned NOT NULL DEFAULT 0,
  `level_reached` int(10) unsigned NOT NULL DEFAULT 1,
  `duration_ms` int(10) unsigned NOT NULL DEFAULT 0,
  `seed` varchar(32) DEFAULT '',
  `device_id` varchar(64) DEFAULT '',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_mode_created` (`mode`,`created_at`),
  KEY `idx_family_mode_created_score` (`family_id`,`mode`,`created_at`,`score`),
  KEY `idx_user_mode_score` (`user_id`,`mode`,`score`),
  KEY `idx_mode_score` (`mode`,`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `blockforge_daily` (
  `date` date NOT NULL,
  `seed` varchar(32) NOT NULL,
  `rules` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`rules`)),
  UNIQUE KEY `unique_date` (`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `blockforge_family_boards` (
  `date` date NOT NULL,
  `family_id` int(10) unsigned NOT NULL,
  `board` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`board`)),
  `meta` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`meta`)),
  UNIQUE KEY `unique_date_family` (`date`,`family_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `blockforge_family_turns` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `date` date NOT NULL,
  `family_id` int(10) unsigned NOT NULL,
  `user_id` int(10) unsigned NOT NULL,
  `actions` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`actions`)),
  `score_delta` int(11) DEFAULT 0,
  `lines_cleared` int(11) DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_date_family_user` (`date`,`family_id`,`user_id`),
  KEY `idx_family_date` (`family_id`,`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flash_daily_challenges` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `challenge_date` date NOT NULL,
  `question` text NOT NULL,
  `answer_type` varchar(32) NOT NULL DEFAULT 'single_word' COMMENT 'single_word|phrase|list|number',
  `valid_answers` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'Array of acceptable answers' CHECK (json_valid(`valid_answers`)),
  `partial_rules` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'Rules for partial matching' CHECK (json_valid(`partial_rules`)),
  `difficulty` tinyint(3) unsigned NOT NULL DEFAULT 3 COMMENT '1-5 scale',
  `category` varchar(32) NOT NULL DEFAULT 'general',
  `format_hint` varchar(120) DEFAULT NULL COMMENT 'Hint shown to user about answer format',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_challenge_date` (`challenge_date`),
  KEY `idx_category` (`category`),
  KEY `idx_difficulty` (`difficulty`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flash_attempts` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `challenge_date` date NOT NULL,
  `user_id` int(10) unsigned NOT NULL,
  `family_id` int(10) unsigned DEFAULT NULL,
  `device_id` varchar(64) DEFAULT NULL,
  `answer_text` text NOT NULL,
  `normalized_answer` text DEFAULT NULL,
  `verdict` enum('correct','partial','incorrect') NOT NULL,
  `confidence` tinyint(3) unsigned NOT NULL DEFAULT 100 COMMENT '0-100 confidence score',
  `reason` varchar(160) DEFAULT NULL COMMENT 'Short reason for verdict',
  `base_score` int(10) unsigned NOT NULL DEFAULT 0,
  `speed_bonus` int(10) unsigned NOT NULL DEFAULT 0,
  `score` int(10) unsigned NOT NULL DEFAULT 0 COMMENT 'base_score + speed_bonus',
  `started_at` datetime NOT NULL,
  `answered_at` datetime NOT NULL,
  `ended_at` datetime NOT NULL,
  `answered_in_ms` int(10) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_unique_attempt` (`challenge_date`,`user_id`),
  KEY `idx_family_leaderboard` (`challenge_date`,`family_id`,`score` DESC,`answered_in_ms`),
  KEY `idx_global_leaderboard` (`challenge_date`,`score` DESC,`answered_in_ms`),
  KEY `idx_user_history` (`user_id`,`score` DESC),
  KEY `idx_family_id` (`family_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flash_user_stats` (
  `user_id` int(10) unsigned NOT NULL,
  `user_streak` int(10) unsigned NOT NULL DEFAULT 0 COMMENT 'Consecutive days played',
  `last_played_date` date DEFAULT NULL,
  `personal_best_score` int(10) unsigned NOT NULL DEFAULT 0,
  `personal_best_date` date DEFAULT NULL,
  `total_games` int(10) unsigned NOT NULL DEFAULT 0,
  `total_correct` int(10) unsigned NOT NULL DEFAULT 0,
  `total_partial` int(10) unsigned NOT NULL DEFAULT 0,
  `total_incorrect` int(10) unsigned NOT NULL DEFAULT 0,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`user_id`),
  KEY `idx_streak` (`user_streak` DESC),
  KEY `idx_personal_best` (`personal_best_score` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flash_validation_logs` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `attempt_id` int(10) unsigned NOT NULL,
  `method_used` enum('exact','fuzzy','ai') NOT NULL,
  `ai_prompt` text DEFAULT NULL,
  `ai_response` text DEFAULT NULL,
  `processing_time_ms` int(10) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_attempt_id` (`attempt_id`),
  KEY `idx_method` (`method_used`),
  KEY `idx_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `flash_ranked_rounds` (
  `challenge_date` date NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `started_ms` bigint(20) unsigned NOT NULL,
  `locked_ms` bigint(20) unsigned DEFAULT NULL,
  `answer_text` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`challenge_date`,`user_id`),
  KEY `idx_flash_ranked_user` (`user_id`),
  CONSTRAINT `fk_flash_ranked_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `snake_scores` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int(10) unsigned NOT NULL,
  `family_id` int(10) unsigned DEFAULT NULL,
  `score` int(10) unsigned NOT NULL DEFAULT 0,
  `mode` varchar(20) NOT NULL DEFAULT 'classic',
  `run_started_at` datetime NOT NULL,
  `run_ended_at` datetime NOT NULL,
  `duration_seconds` int(10) unsigned NOT NULL,
  `device_id` varchar(64) NOT NULL,
  `seed` varchar(16) DEFAULT NULL,
  `flagged` tinyint(1) NOT NULL DEFAULT 0,
  `flag_reason` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_family_id` (`family_id`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_family_created` (`family_id`,`created_at`),
  KEY `idx_score` (`score` DESC),
  KEY `idx_flagged` (`flagged`),
  KEY `idx_family_date_score` (`family_id`,`created_at`,`score` DESC),
  KEY `idx_global_date_score` (`created_at`,`score` DESC),
  KEY `idx_user_date_score` (`user_id`,`created_at`,`score` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `neon_scores` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `family_id` int(11) DEFAULT NULL,
  `score` int(11) NOT NULL DEFAULT 0,
  `level_reached` int(11) NOT NULL DEFAULT 1,
  `dots_collected` int(11) NOT NULL DEFAULT 0,
  `duration_ms` int(11) NOT NULL DEFAULT 0,
  `device_id` varchar(64) DEFAULT '',
  `flagged` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_neon_user_score` (`user_id`,`score`),
  KEY `idx_neon_family_score` (`family_id`,`score`),
  KEY `idx_neon_created` (`created_at`),
  KEY `idx_neon_user_date` (`user_id`,`created_at`),
  KEY `idx_neon_family_date` (`family_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `rumblejack_scores` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `family_id` bigint(20) unsigned NOT NULL,
  `stage_id` varchar(32) NOT NULL,
  `run_score` smallint(5) unsigned NOT NULL,
  `score` int(10) unsigned NOT NULL DEFAULT 0,
  `time_ms` int(10) unsigned NOT NULL,
  `seeds` smallint(5) unsigned NOT NULL,
  `gems` tinyint(3) unsigned NOT NULL,
  `mode` enum('big','little') NOT NULL DEFAULT 'big',
  `run_uuid` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `played_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `flagged` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_rumblejack_user_run` (`user_id`,`run_uuid`),
  KEY `idx_rumblejack_user_created` (`user_id`,`created_at`),
  KEY `idx_rumblejack_user_played` (`user_id`,`played_at`),
  KEY `idx_rumblejack_family_stage` (`family_id`,`stage_id`,`flagged`,`run_score`),
  KEY `idx_rumblejack_family_score` (`family_id`,`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `who_did_that_rounds` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `public_id` char(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `family_id` bigint(20) unsigned NOT NULL,
  `author_id` bigint(20) unsigned NOT NULL,
  `submission_key` char(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `question` varchar(180) NOT NULL,
  `choice_1` varchar(40) NOT NULL,
  `choice_2` varchar(40) NOT NULL,
  `choice_3` varchar(40) NOT NULL,
  `correct_option` tinyint(3) unsigned NOT NULL CHECK (`correct_option` between 1 and 3),
  `story` varchar(600) NOT NULL,
  `created_at` timestamp(6) NOT NULL DEFAULT current_timestamp(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wdt_public_id` (`public_id`),
  UNIQUE KEY `uq_wdt_submission` (`author_id`,`family_id`,`submission_key`),
  KEY `idx_wdt_family_recent` (`family_id`,`created_at`,`id`),
  CONSTRAINT `fk_wdt_round_author` FOREIGN KEY (`author_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_wdt_round_family` FOREIGN KEY (`family_id`) REFERENCES `families` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `who_did_that_guesses` (
  `round_id` bigint(20) unsigned NOT NULL,
  `user_id` bigint(20) unsigned NOT NULL,
  `chosen_option` tinyint(3) unsigned NOT NULL CHECK (`chosen_option` between 1 and 3),
  `created_at` timestamp(6) NOT NULL DEFAULT current_timestamp(6),
  PRIMARY KEY (`round_id`,`user_id`),
  KEY `idx_wdt_player` (`user_id`,`created_at`),
  CONSTRAINT `fk_wdt_guess_player` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_wdt_guess_round` FOREIGN KEY (`round_id`) REFERENCES `who_did_that_rounds` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ---------------------------------------------------------------------
-- App Store subscriptions
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `app_store_notifications` (
  `notification_uuid` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `notification_type` varchar(40) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `subtype` varchar(40) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL,
  `original_transaction_id` varchar(64) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL,
  `environment` varchar(16) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  `received_at` datetime NOT NULL DEFAULT current_timestamp(),
  `processed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`notification_uuid`),
  KEY `idx_app_store_received` (`received_at`),
  KEY `idx_app_store_original` (`original_transaction_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Android crash and freeze reports (migrations/app-crash-reports-v1.sql)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `app_crash_reports` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `family_id` bigint(20) unsigned NOT NULL,
  `installation_id` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `app_version` varchar(32) NOT NULL,
  `version_code` int(10) unsigned NOT NULL DEFAULT 0,
  `sdk_int` smallint(5) unsigned NOT NULL DEFAULT 0,
  `device` varchar(120) NOT NULL DEFAULT '',
  `kind` varchar(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `occurred_ms` bigint(20) unsigned NOT NULL,
  `description` varchar(500) NOT NULL DEFAULT '',
  `trace` mediumtext DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_app_crash_report` (`user_id`,`installation_id`,`kind`,`occurred_ms`),
  KEY `idx_app_crash_user_created` (`user_id`,`created_at`),
  KEY `idx_app_crash_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Columns and indexes added to older tables
-- ---------------------------------------------------------------------
ALTER TABLE `events`
    ADD COLUMN IF NOT EXISTS `reminder_sent_at` datetime DEFAULT NULL;
ALTER TABLE `fcm_tokens`
    ADD COLUMN IF NOT EXISTS `installation_id` varchar(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS `wake_capability` varchar(24) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS `wake_session_hash` char(64) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL;
ALTER TABLE `notes`
    ADD COLUMN IF NOT EXISTS `image_path` varchar(255) DEFAULT NULL;
ALTER TABLE `users`
    ADD COLUMN IF NOT EXISTS `profile_picture` varchar(500) DEFAULT NULL;
ALTER TABLE `fcm_tokens`
    ADD INDEX IF NOT EXISTS `idx_fcm_wake_user_type` (`user_id`,`device_type`),
    ADD UNIQUE INDEX IF NOT EXISTS `uq_fcm_installation` (`device_type`,`installation_id`);
ALTER TABLE `subscriptions`
    ADD INDEX IF NOT EXISTS `idx_sub_provider_token` (`provider`,`store_purchase_token`);

-- Voice assistant log: the code writes the spoken reply (migrations/suzi-voice-v6-migration.sql
-- defines it as VARCHAR(500); TEXT so a long reply is never rejected).
ALTER TABLE `voice_command_log`
    ADD COLUMN IF NOT EXISTS `response_text` TEXT DEFAULT NULL;

-- Chat attachments: allow long attachment lists (only changes a column that is still VARCHAR).
SET @relatives_ddl := IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'messages' AND COLUMN_NAME = 'media_path' AND DATA_TYPE <> 'text'),
    'ALTER TABLE messages MODIFY COLUMN media_path TEXT NULL', 'DO 0');
PREPARE relatives_stmt FROM @relatives_ddl;
EXECUTE relatives_stmt;
DEALLOCATE PREPARE relatives_stmt;
SET @relatives_ddl := IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'message_archives' AND COLUMN_NAME = 'media_path' AND DATA_TYPE <> 'text'),
    'ALTER TABLE message_archives MODIFY COLUMN media_path TEXT NULL', 'DO 0');
PREPARE relatives_stmt FROM @relatives_ddl;
EXECUTE relatives_stmt;
DEALLOCATE PREPARE relatives_stmt;

SET FOREIGN_KEY_CHECKS = @relatives_fk_checks;

-- ---------------------------------------------------------------------
-- Check: lists anything still missing. No rows = all done.
-- ---------------------------------------------------------------------
SELECT need.t AS missing_table, need.c AS missing_column
FROM (SELECT CAST(NULL AS CHAR(64)) AS t, CAST(NULL AS CHAR(64)) AS c
    UNION ALL SELECT 'messages', NULL
    UNION ALL SELECT 'message_archives', NULL
    UNION ALL SELECT 'weather_cache', NULL
    UNION ALL SELECT 'weather_notification_schedule', NULL
    UNION ALL SELECT 'event_sync_queue', NULL
    UNION ALL SELECT 'sessions', NULL
    UNION ALL SELECT 'families', NULL
    UNION ALL SELECT 'user_privacy_settings', NULL
    UNION ALL SELECT 'account_deletion_requests', NULL
    UNION ALL SELECT 'account_deletion_outcomes', NULL
    UNION ALL SELECT 'web_push_subscriptions', NULL
    UNION ALL SELECT 'push_deliveries', NULL
    UNION ALL SELECT 'message_send_receipts', NULL
    UNION ALL SELECT 'message_revisions', NULL
    UNION ALL SELECT 'message_changes', NULL
    UNION ALL SELECT 'scheduled_deliveries', NULL
    UNION ALL SELECT 'scheduled_job_status', NULL
    UNION ALL SELECT 'weather_saved_cities', NULL
    UNION ALL SELECT 'ht_trips', NULL
    UNION ALL SELECT 'ht_trip_plan_versions', NULL
    UNION ALL SELECT 'ht_trip_members', NULL
    UNION ALL SELECT 'ht_trip_votes', NULL
    UNION ALL SELECT 'ht_trip_vote_responses', NULL
    UNION ALL SELECT 'ht_trip_wallet_items', NULL
    UNION ALL SELECT 'ht_trip_expenses', NULL
    UNION ALL SELECT 'ht_ai_cache', NULL
    UNION ALL SELECT 'ht_ai_rate_limits', NULL
    UNION ALL SELECT 'ht_user_calendar_tokens', NULL
    UNION ALL SELECT 'ht_trip_packing_items', NULL
    UNION ALL SELECT 'blockforge_scores', NULL
    UNION ALL SELECT 'blockforge_daily', NULL
    UNION ALL SELECT 'blockforge_family_boards', NULL
    UNION ALL SELECT 'blockforge_family_turns', NULL
    UNION ALL SELECT 'flash_daily_challenges', NULL
    UNION ALL SELECT 'flash_attempts', NULL
    UNION ALL SELECT 'flash_user_stats', NULL
    UNION ALL SELECT 'flash_validation_logs', NULL
    UNION ALL SELECT 'flash_ranked_rounds', NULL
    UNION ALL SELECT 'snake_scores', NULL
    UNION ALL SELECT 'neon_scores', NULL
    UNION ALL SELECT 'rumblejack_scores', NULL
    UNION ALL SELECT 'who_did_that_rounds', NULL
    UNION ALL SELECT 'who_did_that_guesses', NULL
    UNION ALL SELECT 'app_store_notifications', NULL
    UNION ALL SELECT 'app_crash_reports', NULL
    UNION ALL SELECT 'tracking_family_settings', NULL
    UNION ALL SELECT 'tracking_family_sessions', NULL
    UNION ALL SELECT 'tracking_current', NULL
    UNION ALL SELECT 'tracking_locations', NULL
    UNION ALL SELECT 'tracking_places', NULL
    UNION ALL SELECT 'tracking_geofences', NULL
    UNION ALL SELECT 'tracking_geofence_state', NULL
    UNION ALL SELECT 'tracking_events', NULL
    UNION ALL SELECT 'tracking_alert_rules', NULL
    UNION ALL SELECT 'tracking_alert_deliveries', NULL
    UNION ALL SELECT 'tracking_place_state', NULL
    UNION ALL SELECT 'tracking_fix_receipts', NULL
    UNION ALL SELECT 'tracking_sharing_cutoffs', NULL
    UNION ALL SELECT 'tracking_wake_requests', NULL
    UNION ALL SELECT 'tracking_wake_targets', NULL
    UNION ALL SELECT 'tracking_live_sessions', NULL
    UNION ALL SELECT 'tracking_live_viewers', NULL
    UNION ALL SELECT 'tracking_live_phones', NULL
    UNION ALL SELECT 'events', 'reminder_minutes'
    UNION ALL SELECT 'events', 'reminder_sent_at'
    UNION ALL SELECT 'event_reminders', 'next_trigger_at'
    UNION ALL SELECT 'notifications', 'expires_at'
    UNION ALL SELECT 'notifications', 'data_json'
    UNION ALL SELECT 'notification_preferences', 'quiet_hours_enabled'
    UNION ALL SELECT 'notification_preferences', 'vibrate_enabled'
    UNION ALL SELECT 'fcm_tokens', 'installation_id'
    UNION ALL SELECT 'fcm_tokens', 'wake_capability'
    UNION ALL SELECT 'fcm_tokens', 'wake_session_hash'
    UNION ALL SELECT 'notes', 'image_path'
    UNION ALL SELECT 'users', 'profile_picture'
    UNION ALL SELECT 'subscriptions', 'store_purchase_token'
    UNION ALL SELECT 'voice_command_log', 'response_text'
    UNION ALL SELECT 'tracking_current', 'pending_fix_json'
    UNION ALL SELECT 'tracking_current', 'consent_scope'
    UNION ALL SELECT 'tracking_current', 'seen_ms'
    UNION ALL SELECT 'tracking_current', 'secondary_fix_json'
    UNION ALL SELECT 'tracking_geofence_state', 'observed_ms'
    UNION ALL SELECT 'tracking_geofence_state', 'definition_hash'
    UNION ALL SELECT 'tracking_place_state', 'observed_ms'
    UNION ALL SELECT 'tracking_place_state', 'definition_hash'
    UNION ALL SELECT 'tracking_geofences', 'revision_ms'
    UNION ALL SELECT 'tracking_live_phones', 'device_id'
    UNION ALL SELECT 'tracking_live_phones', 'last_seen_ms'
    UNION ALL SELECT 'tracking_live_phones', 'invited_ms'
    UNION ALL SELECT 'tracking_live_phones', 'invites'
) need
WHERE need.t IS NOT NULL AND (
    (need.c IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.TABLES x
        WHERE x.TABLE_SCHEMA = DATABASE() AND x.TABLE_NAME = need.t))
    OR (need.c IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS x
        WHERE x.TABLE_SCHEMA = DATABASE() AND x.TABLE_NAME = need.t AND x.COLUMN_NAME = need.c))
)
UNION ALL
SELECT 'chat triggers', CONCAT(COUNT(*), ' of 3 installed (run migrations/app-reliability-v1.sql)')
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME IN ('relatives_chat_insert', 'relatives_chat_update', 'relatives_chat_delete')
HAVING COUNT(*) <> 3;
