-- Additive and safe to re-run. Apply after 005_family_live_sessions.sql.

-- Lets an open Tracking map keep inviting phones that have not joined the
-- family live session, at a rate Firebase allows.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tracking_live_phones' AND COLUMN_NAME = 'invited_ms');
SET @sql := IF(@exists = 0,
    'ALTER TABLE tracking_live_phones ADD invited_ms BIGINT UNSIGNED NULL,
        ADD invites TINYINT UNSIGNED NOT NULL DEFAULT 0',
    'SELECT 1');
PREPARE tracking_ddl FROM @sql;
EXECUTE tracking_ddl;
DEALLOCATE PREPARE tracking_ddl;

-- A position-less check-in from the phone that owns the pin, kept apart from
-- the time the shown fix was received.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tracking_current' AND COLUMN_NAME = 'seen_ms');
SET @sql := IF(@exists = 0, 'ALTER TABLE tracking_current ADD seen_ms BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE tracking_ddl FROM @sql;
EXECUTE tracking_ddl;
DEALLOCATE PREPARE tracking_ddl;

-- The last fix from a member's other phone, so a phone that is really being
-- carried can take over the pin while one noisy reading cannot.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tracking_current' AND COLUMN_NAME = 'secondary_fix_json');
SET @sql := IF(@exists = 0, 'ALTER TABLE tracking_current ADD secondary_fix_json TEXT NULL', 'SELECT 1');
PREPARE tracking_ddl FROM @sql;
EXECUTE tracking_ddl;
DEALLOCATE PREPARE tracking_ddl;
