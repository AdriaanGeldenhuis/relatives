-- =============================================
-- SIGN-UP CONSENT RECORD
-- Additive and safe to run more than once. The deploy applies it through
-- maintenance/release-check.php (RELATIVES_SIGNUP_CONSENT_SQL).
-- =============================================
--
-- What a person confirmed when they created their account, written by
-- Auth::recordSignupConsent in the same transaction as the users row:
--
--   document 'terms', version = Auth::TERMS_VERSION
--       They ticked "I agree to the Terms of Service and have read the
--       Privacy Policy". The version is the date of the terms shown then.
--   document 'age', version '13+'
--       The date of birth they entered met the minimum age. The date of
--       birth itself is not stored anywhere.
--
-- Accounts created before this table existed have no rows.
--
-- Who accepted which terms:
--   SELECT u.email, c.document, c.version, c.accepted_at
--   FROM user_consents c JOIN users u ON u.id = c.user_id ORDER BY c.accepted_at DESC;

CREATE TABLE IF NOT EXISTS user_consents (
    user_id BIGINT UNSIGNED NOT NULL,
    document VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    accepted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, document, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
