<?php
declare(strict_types=1);

/**
 * Which Relatives app sent this request: 'android', 'ios', or null for a browser.
 *
 * The Android app appends "RelativesAndroid/<n>" to its WebView user agent and the
 * iOS app appends "RelativesIOS/<n>". This file has no dependencies, so pages can
 * require it before the session starts.
 */
function relatives_native_app(): ?string
{
    $agent = $_SERVER['HTTP_USER_AGENT'] ?? '';
    return match (true) {
        str_contains($agent, 'RelativesAndroid/') => 'android',
        str_contains($agent, 'RelativesIOS/') => 'ios',
        default => null,
    };
}
