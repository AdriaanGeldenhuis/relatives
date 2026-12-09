-- =============================================
-- CHAT DELIVERY AND READ TICKS
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_CHAT_RECEIPTS_SQL).
-- =============================================
--
-- One row per family member: the newest chat message their app has received
-- (delivered_upto) and the newest they have seen on screen (read_upto). Chat
-- messages arrive in order, so one mark per member is enough to give every
-- message its ticks: sent, delivered to everyone, read by everyone.
--
--   delivered_upto: set by messages/api/fetch.php when the chat receives
--                   messages, and by api/push/receipt.php when the phone
--                   confirms a chat alert.
--   read_upto:      set by messages/api/read.php (and "Mark as read" on an
--                   alert) through MessageChanges::markRead.

CREATE TABLE IF NOT EXISTS message_receipts (
    family_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    delivered_upto BIGINT UNSIGNED NOT NULL DEFAULT 0,
    read_upto BIGINT UNSIGNED NOT NULL DEFAULT 0,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (family_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- First run only: start each member from the reads already recorded, so
-- earlier messages show as read instead of waiting for a tick.
INSERT INTO message_receipts (family_id, user_id, delivered_upto, read_upto)
SELECT m.family_id, r.user_id, MAX(r.message_id), MAX(r.message_id)
FROM message_reads r
JOIN messages m ON m.id = r.message_id
JOIN users u ON u.id = r.user_id AND u.family_id = m.family_id
WHERE NOT EXISTS (SELECT 1 FROM message_receipts LIMIT 1)
GROUP BY m.family_id, r.user_id;
