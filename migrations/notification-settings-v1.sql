-- =============================================
-- NOTIFICATION SETTINGS (ONE ROW PER PERSON)
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_NOTIFICATION_SETTINGS_SQL).
-- =============================================
--
-- Settings that cover every kind of notification, beside the per-category
-- rows in notification_preferences.
--
--   show_previews: 1 = a phone or browser alert shows what happened
--                  ("Mom: Dinner at 6?", "Dad added "Milk" to Groceries"),
--                  0 = it shows only who it is from and the category
--                  ("Mom · Family chat"). A person without a row has
--                  previews on. Changed in Notifications > Settings.

CREATE TABLE IF NOT EXISTS notification_settings (
    user_id BIGINT UNSIGNED NOT NULL,
    show_previews TINYINT(1) NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
