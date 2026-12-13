<?php
declare(strict_types=1);

/**
 * Sign-up form helpers shared by register-create.php and register-join.php:
 * the date of birth fields, the consent tick box, and the hold placed on a
 * browser after a sign-up attempt below the minimum age.
 *
 * This file has no dependencies. Auth::assertSignupAge() does the age check.
 */

const RELATIVES_SIGNUP_HOLD_COOKIE = 'relatives_signup_hold';
const RELATIVES_SIGNUP_HOLD_SECONDS = 86400;

/**
 * The date of birth from the three sign-up fields as YYYY-MM-DD, or '' when
 * a field is missing or not a number in range. It is never stored.
 */
function relatives_signup_birth_date(array $post): string
{
    $year = filter_var($post['birth_year'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1900, 'max_range' => 2200]]);
    $month = filter_var($post['birth_month'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 12]]);
    $day = filter_var($post['birth_day'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 31]]);
    if ($year === false || $month === false || $day === false) {
        return '';
    }
    return sprintf('%04d-%02d-%02d', $year, $month, $day);
}

/** The birth fields to put back into the form after an error that is not about age. */
function relatives_signup_birth_fields(array $post): array
{
    $fields = [];
    foreach (['birth_day' => 31, 'birth_month' => 12, 'birth_year' => 2200] as $name => $max) {
        $value = filter_var($post[$name] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => $max]]);
        $fields[$name] = $value === false ? '' : (string) $value;
    }
    return $fields;
}

/** Whether the consent box was ticked. */
function relatives_signup_accepted(array $post): bool
{
    return ($post['accept_terms'] ?? '') === '1';
}

/** True while this browser is held after a sign-up attempt below the minimum age. */
function relatives_signup_held(): bool
{
    return ($_COOKIE[RELATIVES_SIGNUP_HOLD_COOKIE] ?? '') === '1';
}

/**
 * Hold this browser for a day after a sign-up attempt below the minimum age,
 * so entering a different date straight away does not get past the check.
 */
function relatives_signup_hold(): void
{
    if (headers_sent()) {
        return;
    }
    setcookie(RELATIVES_SIGNUP_HOLD_COOKIE, '1', [
        'expires' => time() + RELATIVES_SIGNUP_HOLD_SECONDS,
        'path' => '/',
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}
