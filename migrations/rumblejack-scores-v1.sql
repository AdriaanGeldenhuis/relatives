-- =============================================
-- RUMBLEJACK - Leaderboard Score Table
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_RUMBLEJACK_SCORES_SQL).
-- =============================================
--
-- One row per cleared stage run, written by games/rumblejack/api/submit_score.php.
-- run_score is that run's points (0-2000). score is the player's adventure total
-- (the best non-flagged run_score of each stage, summed) when the row was written,
-- so MAX(score) for a player is their Rumblejack total on the Family Arcade page.
-- flagged runs are kept for review but never count towards a total or a board.

CREATE TABLE IF NOT EXISTS rumblejack_scores (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    family_id BIGINT UNSIGNED NOT NULL,
    stage_id VARCHAR(32) NOT NULL,
    run_score SMALLINT UNSIGNED NOT NULL,
    score INT UNSIGNED NOT NULL DEFAULT 0,
    time_ms INT UNSIGNED NOT NULL,
    seeds SMALLINT UNSIGNED NOT NULL,
    gems TINYINT UNSIGNED NOT NULL,
    mode ENUM('big', 'little') NOT NULL DEFAULT 'big',
    run_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    played_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    flagged TINYINT(1) NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_rumblejack_user_run (user_id, run_uuid),
    KEY idx_rumblejack_user_created (user_id, created_at),
    KEY idx_rumblejack_user_played (user_id, played_at),
    KEY idx_rumblejack_family_stage (family_id, stage_id, flagged, run_score),
    KEY idx_rumblejack_family_score (family_id, score)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
