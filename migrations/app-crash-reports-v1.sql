-- =============================================
-- APP CRASH REPORTS
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_APP_CRASH_REPORTS_SQL).
-- =============================================
--
-- One row per crash, ANR or native crash the Android app recorded, sent by
-- api/app/crash-report.php when the app next starts. kind is crash, anr,
-- native or init; trace is the Java stack trace (crash) or the start of the
-- ANR thread dump, capped at 32 KB. app_version is the version that crashed
-- ("older", code 0, when the phone could not tell which version before the
-- one that sent it). maintenance/cleanup.php keeps 90 days.
--
-- Latest problems, newest first:
--   SELECT created_at, app_version, version_code, sdk_int, device, kind, description, LEFT(trace, 2000)
--   FROM app_crash_reports ORDER BY id DESC LIMIT 50;

CREATE TABLE IF NOT EXISTS app_crash_reports (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    family_id BIGINT UNSIGNED NOT NULL,
    installation_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    app_version VARCHAR(32) NOT NULL,
    version_code INT UNSIGNED NOT NULL DEFAULT 0,
    sdk_int SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    device VARCHAR(120) NOT NULL DEFAULT '',
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    occurred_ms BIGINT UNSIGNED NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    trace MEDIUMTEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_app_crash_report (user_id, installation_id, kind, occurred_ms),
    KEY idx_app_crash_user_created (user_id, created_at),
    KEY idx_app_crash_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
