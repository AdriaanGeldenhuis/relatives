-- iPhone subscriptions (App Store). Additive and safe to run twice.
-- Apply with the MySQL/MariaDB client before pointing App Store Server Notifications at
-- /api/subscription/app-store-notifications.php (the deploy does not copy *.sql files).

-- One row per notification Apple sends, so a repeat is answered without work.
CREATE TABLE IF NOT EXISTS app_store_notifications (
    notification_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    notification_type VARCHAR(40) CHARACTER SET ascii NOT NULL,
    subtype VARCHAR(40) CHARACTER SET ascii NULL,
    original_transaction_id VARCHAR(64) CHARACTER SET ascii NULL,
    environment VARCHAR(16) CHARACTER SET ascii NOT NULL,
    received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME NULL,
    INDEX idx_app_store_received (received_at),
    INDEX idx_app_store_original (original_transaction_id)
) ENGINE=InnoDB;

-- Purchases are looked up by store and token on every activation, renewal and notification.
SET @exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptions' AND INDEX_NAME = 'idx_sub_provider_token');
SET @sql := IF(@exists = 0,
    'ALTER TABLE subscriptions ADD INDEX idx_sub_provider_token (provider, store_purchase_token)', 'SELECT 1');
PREPARE relatives_ios_ddl FROM @sql;
EXECUTE relatives_ios_ddl;
DEALLOCATE PREPARE relatives_ios_ddl;
