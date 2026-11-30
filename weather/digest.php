<?php
declare(strict_types=1);

require_once __DIR__ . '/service.php';
require_once __DIR__ . '/location.php';
require_once __DIR__ . '/../core/NotificationManager.php';

function weatherDegrees(mixed $value): string
{
    $degrees = (int) round((float) $value);
    return ($degrees === 0 ? '0' : (string) $degrees) . '°C';
}

/** The forecast day that matches today's date at the forecast location. */
function weatherForecastToday(array $period): ?array
{
    $today = gmdate('Y-m-d', time() + (int) ($period['timezone'] ?? 0));
    foreach ($period['forecast'] ?? [] as $day) {
        if (($day['date'] ?? null) === $today) {
            return $day;
        }
    }
    return null;
}

/**
 * Build the daily weather notification for one person.
 * Example: "Weather · Pretoria" / "Now 18°C, clear sky. Today 14°C to 27°C, 30% chance of rain."
 */
function weatherDigest(PDO $db, array $user, bool $forecast, ?string $expiresAt = null): array
{
    $place = weatherLocationForUser($db, (int) $user['user_id'], (int) $user['family_id']);
    $current = getCurrentWeather($db, $place['lat'], $place['lon']);
    $name = trim((string) ($place['name'] ?? $current['location_name'] ?? ''));
    if ($name === 'Unknown') {
        $name = '';
    }
    $stale = !empty($current['stale']);

    $description = mb_strtolower((string) ($current['description'] ?? ''));
    $body = 'Now ' . weatherDegrees($current['temperature']) . ($description !== '' ? ', ' . $description : '') . '.';
    if (isset($current['feels_like']) && abs((float) $current['feels_like'] - (float) $current['temperature']) >= 2) {
        $body .= ' Feels like ' . weatherDegrees($current['feels_like']) . '.';
    }
    if ($forecast && !$stale) {
        try {
            $period = getForecastData($db, $place['lat'], $place['lon']);
            $day = empty($period['stale']) ? weatherForecastToday($period) : null;
            if ($day) {
                $body .= ' Today ' . weatherDegrees($day['temp_min']) . ' to ' . weatherDegrees($day['temp_max']);
                if (($day['precipitation'] ?? null) !== null && (int) $day['precipitation'] >= 20) {
                    $body .= ', ' . (int) $day['precipitation'] . '% chance of rain';
                }
                $body .= '.';
                if ((int) ($day['wind_max'] ?? 0) >= 35) {
                    $body .= ' Wind up to ' . (int) $day['wind_max'] . ' km/h.';
                }
            }
        } catch (RuntimeException) {
            // Current conditions can still be delivered if the forecast is unavailable.
        }
    }

    $title = $stale ? 'Last available weather' : 'Weather';
    if ($name !== '') {
        $title .= ' · ' . $name;
    }
    return [
        'user_id' => $user['user_id'], 'type' => 'weather',
        'title' => $title, 'message' => $body, 'expires_at' => $expiresAt,
        'action_url' => '/weather/',
        'data' => ['weather_digest' => 1, 'location' => $name],
    ];
}
