-- A ranked timer is shared across tabs and devices for each player and date.
CREATE TABLE IF NOT EXISTS flash_ranked_rounds (
    challenge_date DATE NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    started_ms BIGINT UNSIGNED NOT NULL,
    locked_ms BIGINT UNSIGNED DEFAULT NULL,
    answer_text VARCHAR(200) DEFAULT NULL,
    PRIMARY KEY (challenge_date, user_id),
    KEY idx_flash_ranked_user (user_id),
    CONSTRAINT fk_flash_ranked_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
