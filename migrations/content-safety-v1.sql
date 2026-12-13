-- =============================================
-- CONTENT REPORTS AND REQUEST LIMITS
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_CONTENT_SAFETY_SQL).
-- =============================================
--
-- content_reports: one row each time a family member reports a chat message
-- (messages/api/report.php). The Relatives team reviews them at
-- /admin/content-reports.php.
--
--   content_type  'message' (the only kind so far); content_id is messages.id
--   reason        harassment, threat, sexual, child_safety, hate or other
--   content_text, media_path
--                 the message as it was when reported, so an edit or delete
--                 afterwards does not change what is reviewed
--   status        open, removed (the message was deleted for the family),
--                 or dismissed; operator_id and reviewed_at record who decided
--
-- A person can report a message once. A reported message that is edited
-- later keeps its first report.
--
-- Open reports, oldest first:
--   SELECT id, created_at, family_id, reason, details, LEFT(content_text, 300)
--   FROM content_reports WHERE status = 'open' ORDER BY id;

CREATE TABLE IF NOT EXISTS content_reports (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    family_id BIGINT UNSIGNED NOT NULL,
    reporter_id BIGINT UNSIGNED NOT NULL,
    content_type VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    content_id BIGINT UNSIGNED NOT NULL,
    author_id BIGINT UNSIGNED NULL,
    reason VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    details VARCHAR(500) NOT NULL DEFAULT '',
    content_text TEXT NULL,
    media_path TEXT NULL,
    status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'open',
    operator_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_content_report (reporter_id, content_type, content_id),
    KEY idx_content_reports_queue (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- request_limits: one counter per limited thing (core/request_limit.php).
-- bucket names what is limited and for whom, for example "ai:voice-chat:42"
-- for account 42. hits counts requests in the current window; resets_at is
-- the Unix time the window ends. maintenance/cleanup.php removes counters a
-- day after their window ended.

CREATE TABLE IF NOT EXISTS request_limits (
    bucket VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    hits INT UNSIGNED NOT NULL DEFAULT 0,
    resets_at INT UNSIGNED NOT NULL,
    PRIMARY KEY (bucket),
    KEY idx_request_limits_resets (resets_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
