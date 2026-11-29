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
