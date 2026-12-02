-- Additive family game schema. The release preflight is safe to run again.
CREATE TABLE IF NOT EXISTS who_did_that_rounds (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    public_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    family_id BIGINT UNSIGNED NOT NULL,
    author_id BIGINT UNSIGNED NOT NULL,
    submission_key CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    question VARCHAR(180) NOT NULL,
    choice_1 VARCHAR(40) NOT NULL,
    choice_2 VARCHAR(40) NOT NULL,
    choice_3 VARCHAR(40) NOT NULL,
    correct_option TINYINT UNSIGNED NOT NULL CHECK (correct_option BETWEEN 1 AND 3),
    story VARCHAR(600) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uq_wdt_public_id (public_id),
    UNIQUE KEY uq_wdt_submission (author_id, family_id, submission_key),
    KEY idx_wdt_family_recent (family_id, created_at, id),
    CONSTRAINT fk_wdt_round_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
    CONSTRAINT fk_wdt_round_author FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS who_did_that_guesses (
    round_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    chosen_option TINYINT UNSIGNED NOT NULL CHECK (chosen_option BETWEEN 1 AND 3),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (round_id, user_id),
    KEY idx_wdt_player (user_id, created_at),
    CONSTRAINT fk_wdt_guess_round FOREIGN KEY (round_id) REFERENCES who_did_that_rounds (id) ON DELETE CASCADE,
    CONSTRAINT fk_wdt_guess_player FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
