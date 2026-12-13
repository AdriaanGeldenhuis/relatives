<?php
declare(strict_types=1);

/**
 * How a member is named to people outside their own family, such as on the
 * global game leaderboards: first name and the initial of the last name
 * ("Thandi M."). Full names stay inside the family.
 *
 * This file has no dependencies, so any endpoint can require it.
 */
function relatives_public_name(?string $fullName): string
{
    $parts = preg_split('/\s+/u', trim((string) $fullName), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    if (!$parts) {
        return 'Player';
    }
    if (count($parts) === 1) {
        return $parts[0];
    }
    return $parts[0] . ' ' . mb_strtoupper(mb_substr($parts[count($parts) - 1], 0, 1)) . '.';
}

/**
 * The name to show for a leaderboard row: the full name for the viewer's own
 * family, the public name for everyone else.
 */
function relatives_board_name(?string $fullName, mixed $ownerFamilyId, ?int $viewerFamilyId): string
{
    if ($viewerFamilyId !== null && $ownerFamilyId !== null && (int) $ownerFamilyId === $viewerFamilyId) {
        return trim((string) $fullName) !== '' ? (string) $fullName : 'Player';
    }
    return relatives_public_name($fullName);
}
