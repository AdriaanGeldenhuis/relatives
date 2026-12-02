<?php
declare(strict_types=1);

const WHO_DID_THAT_HOME = '/games/who_did_that/';
const WHO_DID_THAT_CREATE = WHO_DID_THAT_HOME . 'create.php';
const WHO_DID_THAT_DEMO = WHO_DID_THAT_HOME . 'demo.php';
const WHO_DID_THAT_SIGNUP = '/register-create.php?game=who-did-that';

function whoDidThatPublicId(mixed $value): ?string
{
    return is_string($value) && preg_match('/\A[a-f0-9]{32}\z/', $value) ? $value : null;
}

function whoDidThatRoundPath(string $publicId): string
{
    return WHO_DID_THAT_HOME . '?round=' . $publicId;
}

function whoDidThatLoginPath(?string $destination): string
{
    return $destination === null ? '/login.php' : '/login.php?redirect=' . rawurlencode($destination);
}
