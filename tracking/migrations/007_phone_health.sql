-- Additive and safe to re-run. Apply after 006_live_invites.sql.

-- What each sharing phone last said about itself: whether Android lets it start location
-- sharing while Relatives is closed, and whether it answered the last push it was sent.
-- The map and Tracking settings read it to say why a phone is not joining; the watchdog
-- keeps its own bookkeeping here for phones that have gone quiet.
CREATE TABLE IF NOT EXISTS tracking_phone_health (
    user_id BIGINT UNSIGNED NOT NULL,
    device_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    family_id BIGINT UNSIGNED NOT NULL,
    auto_start VARCHAR(24) CHARACTER SET ascii NOT NULL DEFAULT 'unknown',
    app_version VARCHAR(20) NULL,
    os_version VARCHAR(20) NULL,
    maker VARCHAR(40) NULL,
    standby VARCHAR(16) CHARACTER SET ascii NULL,
    health_ms BIGINT UNSIGNED NULL,
    push_ms BIGINT UNSIGNED NULL,
    push_type VARCHAR(24) CHARACTER SET ascii NULL,
    push_priority VARCHAR(8) CHARACTER SET ascii NULL,
    push_result VARCHAR(24) CHARACTER SET ascii NULL,
    push_reason VARCHAR(24) CHARACTER SET ascii NULL,
    revive_ms BIGINT UNSIGNED NULL,
    revives TINYINT UNSIGNED NOT NULL DEFAULT 0,
    notice_ms BIGINT UNSIGNED NULL,
    test_ms BIGINT UNSIGNED NULL,
    PRIMARY KEY (user_id, device_id),
    KEY phone_health_family (family_id)
) ENGINE=InnoDB;

-- When an invited phone acknowledged its start push, and why it could not start by itself.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tracking_live_phones' AND COLUMN_NAME = 'received_ms');
SET @sql := IF(@exists = 0,
    'ALTER TABLE tracking_live_phones ADD received_ms BIGINT UNSIGNED NULL,
        ADD reason VARCHAR(24) CHARACTER SET ascii NULL',
    'SELECT 1');
PREPARE tracking_ddl FROM @sql;
EXECUTE tracking_ddl;
DEALLOCATE PREPARE tracking_ddl;
