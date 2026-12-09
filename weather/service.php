<?php
declare(strict_types=1);

/** Days of hourly forecast requested from Open-Meteo. */
const WEATHER_FORECAST_DAYS = 10;

function weatherCoordinate(mixed $value, int $limit): float
{
    if (!is_numeric($value) || !is_finite((float)$value) || abs((float)$value) > $limit) {
        throw new InvalidArgumentException('Invalid weather coordinates.');
    }
    return round((float)$value, 4);
}

function weatherHttpJson(string $url, string $provider): array
{
    $request = curl_init($url);
    curl_setopt_array($request, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => 9,
        CURLOPT_ENCODING => ''
    ]);
    $response = curl_exec($request);
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    $errorNumber = curl_errno($request);
    if ($response === false || $status !== 200) {
        throw new RuntimeException("$provider returned HTTP $status (cURL $errorNumber).");
    }
    $data = json_decode($response, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($data)) {
        throw new RuntimeException("Unexpected $provider response.");
    }
    return $data;
}

function openWeather(string $path, array $parameters): array
{
    $apiKey = getenv('OPENWEATHER_API_KEY') ?: '';
    if ($apiKey === '') {
        throw new RuntimeException('Weather provider configuration is missing.');
    }
    $url = 'https://api.openweathermap.org/' . $path . '?' . http_build_query($parameters + ['appid' => $apiKey]);
    return weatherHttpJson($url, 'OpenWeather');
}

/**
 * Open-Meteo request. Set OPEN_METEO_API_KEY to use the commercial customer endpoints;
 * without it the free endpoints are used, which Open-Meteo limits to non-commercial use.
 */
function openMeteo(string $service, string $path, array $parameters): array
{
    $apiKey = getenv('OPEN_METEO_API_KEY') ?: '';
    if ($apiKey !== '') {
        $parameters['apikey'] = $apiKey;
    }
    $host = ($apiKey !== '' ? 'customer-' : '') . $service . '.open-meteo.com';
    $data = weatherHttpJson("https://$host/$path?" . http_build_query($parameters), 'Open-Meteo');
    if (!empty($data['error'])) {
        throw new RuntimeException('Open-Meteo: ' . (is_string($data['reason'] ?? null) ? $data['reason'] : 'request failed'));
    }
    return $data;
}

function searchLocation(mixed $query): array
{
    if (!is_string($query) || !mb_check_encoding($query, 'UTF-8') || mb_strlen($query) > 150) {
        throw new InvalidArgumentException('Invalid location search.');
    }
    $query = trim($query);
    if (mb_strlen($query) < 2) {
        return [];
    }
    $results = [];
    foreach (openWeather('geo/1.0/direct', ['q' => $query, 'limit' => 5]) as $place) {
        if (!isset($place['name'], $place['lat'], $place['lon'])) {
            continue;
        }
        $state = $place['state'] ?? '';
        $country = $place['country'] ?? '';
        $results[] = [
            'name' => $place['name'],
            'state' => $state,
            'country' => $country,
            'lat' => $place['lat'],
            'lon' => $place['lon'],
            'display' => implode(', ', array_filter([$place['name'], $state, $country]))
        ];
    }
    return $results;
}

function getCachedWeather(PDO $db, float $lat, float $lon, string $type, bool $stale = false): ?array
{
    try {
        $freshness = $stale ? 'cached_at > NOW() - INTERVAL 6 HOUR' : 'expires_at > NOW()';
        $stmt = $db->prepare("SELECT weather_data FROM weather_cache
            WHERE location_lat = ? AND location_lon = ? AND cache_type = ? AND $freshness
            ORDER BY cached_at DESC, expires_at DESC LIMIT 1");
        $stmt->execute([$lat, $lon, $type]);
        $data = json_decode((string)$stmt->fetchColumn(), true);
        return is_array($data) ? $data : null;
    } catch (Throwable $e) {
        error_log('Weather cache read: ' . $e->getMessage());
        return null;
    }
}

function cacheWeather(PDO $db, float $lat, float $lon, string $type, array $data, int $minutes): void
{
    try {
        $stmt = $db->prepare("INSERT INTO weather_cache
            (location_lat, location_lon, cache_type, location_name, weather_data, cached_at, expires_at)
            VALUES (?, ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? MINUTE))
            ON DUPLICATE KEY UPDATE location_name = VALUES(location_name), weather_data = VALUES(weather_data),
                cached_at = VALUES(cached_at), expires_at = VALUES(expires_at)");
        $stmt->execute([$lat, $lon, $type, $data['location_name'] ?? null, json_encode($data, JSON_THROW_ON_ERROR), $minutes]);
    } catch (Throwable $e) {
        error_log('Weather cache write: ' . $e->getMessage());
    }
}

function getCurrentWeather(PDO $db, float $lat, float $lon): array
{
    $cached = getCachedWeather($db, $lat, $lon, 'current');
    if ($cached) {
        return $cached;
    }
    try {
        $apiData = openWeather('data/2.5/weather', ['lat' => $lat, 'lon' => $lon, 'units' => 'metric']);
    } catch (RuntimeException $error) {
        $old = getCachedWeather($db, $lat, $lon, 'current', true);
        if (!$old) throw $error;
        return $old + ['stale' => true];
    }
    if (!is_numeric($apiData['main']['temp'] ?? null)) {
        throw new RuntimeException('OpenWeather current conditions are missing.');
    }
    $data = [
        'location' => $apiData['name'] ?? 'Unknown',
        'location_name' => $apiData['name'] ?? 'Unknown',
        'country' => $apiData['sys']['country'] ?? '',
        'temperature' => round($apiData['main']['temp']),
        'feels_like' => isset($apiData['main']['feels_like']) ? round($apiData['main']['feels_like']) : null,
        'temp_min' => round($apiData['main']['temp_min'] ?? $apiData['main']['temp']),
        'temp_max' => round($apiData['main']['temp_max'] ?? $apiData['main']['temp']),
        'description' => ucfirst($apiData['weather'][0]['description'] ?? 'Conditions unavailable'),
        'icon' => $apiData['weather'][0]['icon'] ?? null,
        'condition' => $apiData['weather'][0]['main'] ?? null,
        'humidity' => $apiData['main']['humidity'] ?? null,
        'pressure' => $apiData['main']['pressure'] ?? null,
        'wind_speed' => isset($apiData['wind']['speed']) ? round($apiData['wind']['speed'] * 3.6) : null,
        'wind_direction' => $apiData['wind']['deg'] ?? null,
        'wind_gust' => isset($apiData['wind']['gust']) ? round($apiData['wind']['gust'] * 3.6) : null,
        'rain_mm' => isset($apiData['rain']['1h']) ? round((float)$apiData['rain']['1h'], 1) : null,
        'clouds' => $apiData['clouds']['all'] ?? null,
        'visibility' => isset($apiData['visibility']) ? round($apiData['visibility'] / 1000, 1) : null,
        'sunrise' => $apiData['sys']['sunrise'] ?? null,
        'sunset' => $apiData['sys']['sunset'] ?? null,
        'timezone' => $apiData['timezone'] ?? 0,
        'timestamp' => time(),
        'dt' => $apiData['dt'] ?? null
    ];

    cacheWeather($db, $lat, $lon, 'current', $data, 10);
    return $data;
}

/**
 * Forecast for a place: hourly steps from Open-Meteo, or OpenWeather's 3-hour steps when
 * Open-Meteo cannot answer. `interval_hours` tells the page which one it received.
 */
function getForecastData(PDO $db, float $lat, float $lon): array
{
    $cached = getCachedWeather($db, $lat, $lon, 'forecast_v3');
    if ($cached) {
        return $cached;
    }

    // After a failure, skip Open-Meteo for a few minutes so each page load does not wait on it.
    if (!getCachedWeather($db, $lat, $lon, 'forecast_v3_backoff')) {
        try {
            $result = openMeteoForecast($lat, $lon);
            $result['location_name'] = weatherPlaceName($db, $lat, $lon);
            cacheWeather($db, $lat, $lon, 'forecast_v3', $result, 30);
            return $result;
        } catch (Throwable $error) {
            error_log('Hourly forecast unavailable: ' . $error->getMessage());
            cacheWeather($db, $lat, $lon, 'forecast_v3_backoff', ['failed_at' => time()], 5);
        }
    }

    try {
        return openWeatherForecast($db, $lat, $lon);
    } catch (RuntimeException $error) {
        $old = getCachedWeather($db, $lat, $lon, 'forecast_v3', true);
        if (!$old) throw $error;
        return $old + ['stale' => true];
    }
}

/** The forecast hour that is in progress now, or the next one. */
function weatherCurrentHour(array $forecast): ?array
{
    $length = 3600 * max(1, (int)($forecast['interval_hours'] ?? 3));
    $now = time();
    foreach ($forecast['hourly'] ?? [] as $hour) {
        if ((int)($hour['timestamp'] ?? 0) + $length > $now) {
            return $hour;
        }
    }
    return null;
}

/** A display name for coordinates that have no saved name. */
function weatherPlaceName(PDO $db, float $lat, float $lon): string
{
    $current = getCachedWeather($db, $lat, $lon, 'current', true);
    $name = $current['location_name'] ?? null;
    if (is_string($name) && $name !== '' && $name !== 'Unknown') {
        return $name;
    }
    try {
        $place = openWeather('geo/1.0/reverse', ['lat' => $lat, 'lon' => $lon, 'limit' => 1])[0] ?? null;
        if (is_string($place['name'] ?? null) && $place['name'] !== '') {
            return $place['name'];
        }
    } catch (Throwable $error) {
        error_log('Weather place name: ' . $error->getMessage());
    }
    return 'Unknown';
}

function weatherNumber(mixed $value, int $precision = 0): int|float|null
{
    if (!is_numeric($value) || !is_finite((float)$value)) {
        return null;
    }
    $rounded = round((float)$value, $precision);
    return $precision === 0 ? (int)$rounded : $rounded;
}

/**
 * Map a WMO weather code (Open-Meteo) to the condition names and icon codes the
 * page already understands from OpenWeather.
 */
function weatherCodeDetails(?int $code, bool $isDay = true): array
{
    $suffix = $isDay ? 'd' : 'n';
    $table = [
        0 => ['Clear', 'Clear sky', '01'],
        1 => ['Clear', 'Mainly clear', '02'],
        2 => ['Clouds', 'Partly cloudy', '03'],
        3 => ['Clouds', 'Overcast', '04'],
        45 => ['Fog', 'Fog', '50'],
        48 => ['Fog', 'Freezing fog', '50'],
        51 => ['Drizzle', 'Light drizzle', '09'],
        53 => ['Drizzle', 'Drizzle', '09'],
        55 => ['Drizzle', 'Heavy drizzle', '09'],
        56 => ['Drizzle', 'Light freezing drizzle', '09'],
        57 => ['Drizzle', 'Freezing drizzle', '09'],
        61 => ['Rain', 'Light rain', '10'],
        63 => ['Rain', 'Rain', '10'],
        65 => ['Rain', 'Heavy rain', '10'],
        66 => ['Rain', 'Light freezing rain', '13'],
        67 => ['Rain', 'Freezing rain', '13'],
        71 => ['Snow', 'Light snow', '13'],
        73 => ['Snow', 'Snow', '13'],
        75 => ['Snow', 'Heavy snow', '13'],
        77 => ['Snow', 'Snow grains', '13'],
        80 => ['Rain', 'Light showers', '09'],
        81 => ['Rain', 'Showers', '09'],
        82 => ['Rain', 'Violent showers', '09'],
        85 => ['Snow', 'Light snow showers', '13'],
        86 => ['Snow', 'Snow showers', '13'],
        95 => ['Thunderstorm', 'Thunderstorms', '11'],
        96 => ['Thunderstorm', 'Thunderstorms with hail', '11'],
        99 => ['Thunderstorm', 'Severe thunderstorms with hail', '11'],
    ];
    [$condition, $description, $icon] = $table[$code ?? -1] ?? ['Clouds', 'Conditions unavailable', '03'];
    return ['condition' => $condition, 'description' => $description, 'icon' => $icon . $suffix, 'weather_code' => $code];
}

function weatherZone(mixed $name, int $offset): DateTimeZone
{
    if (is_string($name) && $name !== '') {
        try {
            return new DateTimeZone($name);
        } catch (Throwable) {
            // Fall back to the fixed offset below.
        }
    }
    $sign = $offset < 0 ? '-' : '+';
    return new DateTimeZone(sprintf('%s%02d:%02d', $sign, intdiv(abs($offset), 3600), intdiv(abs($offset) % 3600, 60)));
}

function openMeteoForecast(float $lat, float $lon): array
{
    $data = openMeteo('api', 'v1/forecast', [
        'latitude' => $lat,
        'longitude' => $lon,
        'timezone' => 'auto',
        'forecast_days' => WEATHER_FORECAST_DAYS,
        'wind_speed_unit' => 'kmh',
        'hourly' => implode(',', [
            'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m',
            'precipitation_probability', 'precipitation', 'rain', 'showers', 'snowfall', 'weather_code',
            'pressure_msl', 'cloud_cover', 'visibility', 'wind_speed_10m', 'wind_direction_10m',
            'wind_gusts_10m', 'uv_index', 'is_day'
        ]),
        'daily' => implode(',', [
            'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
            'apparent_temperature_min', 'sunrise', 'sunset', 'daylight_duration', 'sunshine_duration',
            'uv_index_max', 'precipitation_sum', 'rain_sum', 'showers_sum', 'snowfall_sum',
            'precipitation_hours', 'precipitation_probability_max', 'wind_speed_10m_max',
            'wind_gusts_10m_max', 'wind_direction_10m_dominant'
        ])
    ]);
    $hourly = $data['hourly'] ?? null;
    $daily = $data['daily'] ?? null;
    if (!is_array($hourly) || !is_array($hourly['time'] ?? null) || !$hourly['time']
        || !is_array($daily) || !is_array($daily['time'] ?? null) || !$daily['time']) {
        throw new RuntimeException('Open-Meteo forecast is missing.');
    }

    $offset = (int)($data['utc_offset_seconds'] ?? 0);
    $zone = weatherZone($data['timezone'] ?? null, $offset);
    $value = static fn(array $series, string $key, int $index, int $precision = 0): int|float|null
        => weatherNumber($series[$key][$index] ?? null, $precision);
    $localTime = static function (mixed $text) use ($zone): ?DateTimeImmutable {
        if (!is_string($text) || $text === '') return null;
        $time = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', $text, $zone);
        return $time ?: null;
    };

    $now = time();
    $hours = [];
    $byDate = [];
    foreach ($hourly['time'] as $index => $text) {
        $at = $localTime($text);
        $temperature = $value($hourly, 'temperature_2m', $index);
        if (!$at || $temperature === null) {
            continue;
        }
        $rain = ($value($hourly, 'rain', $index, 1) ?? 0) + ($value($hourly, 'showers', $index, 1) ?? 0);
        $snowCm = $value($hourly, 'snowfall', $index, 2);
        $visibility = $value($hourly, 'visibility', $index);
        $isDay = ($hourly['is_day'][$index] ?? 1) == 1;
        $hour = [
            'time' => $at->format('H:i'),
            'timestamp' => $at->getTimestamp(),
            'date' => $at->format('Y-m-d'),
            'temperature' => $temperature,
            'feels_like' => $value($hourly, 'apparent_temperature', $index),
            ...weatherCodeDetails($value($hourly, 'weather_code', $index), $isDay),
            'humidity' => $value($hourly, 'relative_humidity_2m', $index),
            'dew_point' => $value($hourly, 'dew_point_2m', $index),
            'pressure' => $value($hourly, 'pressure_msl', $index),
            'clouds' => $value($hourly, 'cloud_cover', $index),
            'visibility' => $visibility === null ? null : round($visibility / 1000, 1),
            'wind_speed' => $value($hourly, 'wind_speed_10m', $index),
            'wind_direction' => $value($hourly, 'wind_direction_10m', $index),
            'wind_gust' => $value($hourly, 'wind_gusts_10m', $index),
            'precipitation' => $value($hourly, 'precipitation_probability', $index),
            'precipitation_mm' => $value($hourly, 'precipitation', $index, 1),
            'rain_mm' => round($rain, 1),
            'snow_mm' => $snowCm === null ? 0.0 : round($snowCm * 10, 1),
            'uv_index' => $value($hourly, 'uv_index', $index, 1),
            'is_day' => $isDay
        ];
        $byDate[$hour['date']][] = $hour;
        // Hours that have already ended are only used for the day summaries.
        if ($hour['timestamp'] + 3600 > $now) {
            $hours[] = $hour;
        }
    }

    $days = [];
    foreach ($daily['time'] as $index => $date) {
        if (!is_string($date) || !preg_match('/\A\d{4}-\d{2}-\d{2}\z/', $date)) {
            continue;
        }
        $max = $value($daily, 'temperature_2m_max', $index);
        $min = $value($daily, 'temperature_2m_min', $index);
        $dayHours = $byDate[$date] ?? [];
        if ($max === null || $min === null || !$dayHours) {
            continue;
        }
        $average = static function (string $key) use ($dayHours): ?int {
            $values = array_filter(array_column($dayHours, $key), static fn($item): bool => $item !== null);
            return $values ? (int)round(array_sum($values) / count($values)) : null;
        };
        $humidity = array_filter(array_column($dayHours, 'humidity'), static fn($item): bool => $item !== null);
        $sunrise = $localTime($daily['sunrise'][$index] ?? null);
        $sunset = $localTime($daily['sunset'][$index] ?? null);
        $rain = ($value($daily, 'rain_sum', $index, 1) ?? 0) + ($value($daily, 'showers_sum', $index, 1) ?? 0);
        $snowCm = $value($daily, 'snowfall_sum', $index, 2);
        $daylight = $value($daily, 'daylight_duration', $index);
        $sunshine = $value($daily, 'sunshine_duration', $index);
        $days[] = [
            'date' => $date,
            'day_name' => gmdate('l', strtotime($date . ' UTC')),
            'temp_max' => $max,
            'temp_min' => $min,
            'temp_avg' => $average('temperature'),
            'feels_max' => $value($daily, 'apparent_temperature_max', $index),
            'feels_min' => $value($daily, 'apparent_temperature_min', $index),
            ...weatherCodeDetails($value($daily, 'weather_code', $index)),
            'humidity' => $average('humidity'),
            'humidity_min' => $humidity ? min($humidity) : null,
            'humidity_max' => $humidity ? max($humidity) : null,
            'wind_speed' => $average('wind_speed'),
            'wind_max' => $value($daily, 'wind_speed_10m_max', $index),
            'wind_gust_max' => $value($daily, 'wind_gusts_10m_max', $index),
            'wind_direction' => $value($daily, 'wind_direction_10m_dominant', $index),
            'precipitation' => $value($daily, 'precipitation_probability_max', $index),
            'precipitation_mm' => $value($daily, 'precipitation_sum', $index, 1),
            'rain_mm' => round($rain, 1),
            'snow_mm' => $snowCm === null ? 0.0 : round($snowCm * 10, 1),
            'precipitation_hours' => $value($daily, 'precipitation_hours', $index),
            'clouds' => $average('clouds'),
            'pressure' => $average('pressure'),
            'uv_index_max' => $value($daily, 'uv_index_max', $index, 1),
            'sunrise' => $sunrise?->getTimestamp(),
            'sunset' => $sunset?->getTimestamp(),
            'daylight_seconds' => $daylight,
            'sunshine_seconds' => $sunshine
        ];
    }
    if (!$hours || !$days) {
        throw new RuntimeException('Open-Meteo forecast has no usable hours.');
    }

    return [
        'forecast' => $days,
        'hourly' => $hours,
        'location_name' => 'Unknown',
        'timezone' => $offset,
        'timezone_name' => $zone->getName(),
        'elevation' => weatherNumber($data['elevation'] ?? null),
        'interval_hours' => 1,
        'provider' => 'open-meteo',
        'fetched_at' => $now
    ];
}

/** OpenWeather's free 5-day forecast in 3-hour steps, used when the hourly forecast is unavailable. */
function openWeatherForecast(PDO $db, float $lat, float $lon): array
{
    $extra = ['interval_hours' => 3, 'provider' => 'openweather'];
    $cached = getCachedWeather($db, $lat, $lon, 'forecast_v2');
    if ($cached) {
        return $cached + $extra;
    }

    try {
        $data = openWeather('data/2.5/forecast', ['lat' => $lat, 'lon' => $lon, 'units' => 'metric', 'cnt' => 40]);
    } catch (RuntimeException $error) {
        $old = getCachedWeather($db, $lat, $lon, 'forecast_v2', true);
        if (!$old) throw $error;
        return $old + $extra + ['stale' => true];
    }
    if (empty($data['list']) || !is_array($data['list'])) {
        throw new RuntimeException('OpenWeather forecast is missing.');
    }
    $offset = (int)($data['city']['timezone'] ?? 0);
    $hourly = [];
    $days = [];
    foreach ($data['list'] as $item) {
        $hour = forecastInterval($item, $offset);
        $hourly[] = $hour;
        $days[$hour['date']][] = $hour;
    }
    $forecast = [];
    foreach ($days as $date => $hours) {
        $forecast[] = summarizeForecastDay($date, $hours);
    }
    $result = [
        'forecast' => $forecast,
        'hourly' => $hourly,
        'location_name' => $data['city']['name'] ?? 'Unknown',
        'timezone' => $offset,
        'fetched_at' => time()
    ];
    cacheWeather($db, $lat, $lon, 'forecast_v2', $result, 30);
    return $result + $extra;
}

function forecastInterval(array $item, int $offset): array
{
    $timestamp = $item['dt'];
    $local = $timestamp + $offset;
    $temperature = $item['main']['temp'];
    $humidity = $item['main']['humidity'];
    return [
        'time' => gmdate('H:i', $local),
        'time_12h' => gmdate('g:i A', $local),
        'timestamp' => $timestamp,
        'date' => gmdate('Y-m-d', $local),
        'day' => gmdate('D', $local),
        'temperature' => round($temperature),
        'feels_like' => round($item['main']['feels_like']),
        'temp_min' => round($item['main']['temp_min'] ?? $temperature),
        'temp_max' => round($item['main']['temp_max'] ?? $temperature),
        'condition' => $item['weather'][0]['main'],
        'description' => ucfirst($item['weather'][0]['description']),
        'icon' => $item['weather'][0]['icon'],
        'humidity' => $humidity,
        'pressure' => $item['main']['pressure'],
        'wind_speed' => round($item['wind']['speed'] * 3.6),
        'wind_direction' => $item['wind']['deg'],
        'wind_gust' => isset($item['wind']['gust']) ? round($item['wind']['gust'] * 3.6) : null,
        'precipitation' => isset($item['pop']) ? round($item['pop'] * 100) : null,
        'rain_mm' => round($item['rain']['3h'] ?? $item['rain']['1h'] ?? 0, 1),
        'snow_mm' => round($item['snow']['3h'] ?? $item['snow']['1h'] ?? 0, 1),
        'clouds' => $item['clouds']['all'],
        'visibility' => isset($item['visibility']) ? round($item['visibility'] / 1000, 1) : null,
        'dew_point' => round($temperature - ((100 - $humidity) / 5))
    ];
}

function summarizeForecastDay(string $date, array $hours): array
{
    $average = static fn(array $values): float => round(array_sum($values) / count($values));
    $daylight = array_values(array_filter($hours, static fn(array $hour): bool => str_ends_with($hour['icon'], 'd')));
    $representativeHours = $daylight ?: $hours;
    $conditions = array_count_values(array_column($representativeHours, 'condition'));
    arsort($conditions);
    $condition = array_key_first($conditions);
    $representative = array_values(array_filter($representativeHours, static fn(array $hour): bool => $hour['condition'] === $condition))[0];
    $humidity = array_column($hours, 'humidity');
    $wind = array_column($hours, 'wind_speed');
    $rain = array_filter(array_column($hours, 'precipitation'), static fn($chance): bool => $chance !== null);

    return [
        'date' => $date,
        'day_name' => gmdate('l', strtotime($date . ' UTC')),
        'temp_max' => max(array_column($hours, 'temp_max')),
        'temp_min' => min(array_column($hours, 'temp_min')),
        'temp_avg' => $average(array_column($hours, 'temperature')),
        'condition' => $condition,
        'description' => $representative['description'],
        'icon' => $representative['icon'],
        'humidity' => $average($humidity),
        'humidity_min' => min($humidity),
        'humidity_max' => max($humidity),
        'wind_speed' => $average($wind),
        'wind_max' => max($wind),
        'precipitation' => $rain ? max($rain) : null,
        'precipitation_mm' => round(array_sum(array_column($hours, 'rain_mm')) + array_sum(array_column($hours, 'snow_mm')), 1),
        'clouds' => $average(array_column($hours, 'clouds')),
        'pressure' => $average(array_column($hours, 'pressure'))
    ];
}

function getDetailedForecast(array $data, string $date): array
{
    foreach ($data['forecast'] as $day) {
        if ($day['date'] === $date) {
            return $day + [
                'dominant_condition' => $day['condition'],
                'hourly' => array_values(array_filter($data['hourly'], static fn(array $hour): bool => $hour['date'] === $date)),
                'summary' => $day['description'] . '. Peak precipitation chance: ' .
                    ($day['precipitation'] === null ? 'unavailable' : $day['precipitation'] . '%') . '.',
                'location_name' => $data['location_name']
            ];
        }
    }
    throw new OutOfBoundsException('No forecast is available for that date.');
}

/** Modelled air quality (CAMS via Open-Meteo) for a place, refreshed hourly. */
function getAirQuality(PDO $db, float $lat, float $lon): array
{
    $cached = getCachedWeather($db, $lat, $lon, 'air_v1');
    if ($cached) {
        return $cached;
    }
    try {
        $data = openMeteo('air-quality-api', 'v1/air-quality', [
            'latitude' => $lat,
            'longitude' => $lon,
            'timezone' => 'auto',
            'timeformat' => 'unixtime',
            'forecast_days' => 2,
            'current' => 'us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide',
            'hourly' => 'us_aqi'
        ]);
        $current = $data['current'] ?? null;
        $aqi = weatherNumber($current['us_aqi'] ?? null);
        if (!is_array($current) || $aqi === null) {
            throw new RuntimeException('Air quality is missing.');
        }
    } catch (Throwable $error) {
        $old = getCachedWeather($db, $lat, $lon, 'air_v1', true);
        if (!$old) {
            throw new RuntimeException('Air quality unavailable: ' . $error->getMessage(), 0, $error);
        }
        return $old + ['stale' => true];
    }

    $now = time();
    $peak = null;
    foreach ($data['hourly']['time'] ?? [] as $index => $timestamp) {
        $value = weatherNumber($data['hourly']['us_aqi'][$index] ?? null);
        if (!is_numeric($timestamp) || $value === null || $timestamp + 3600 <= $now || $timestamp > $now + 86400) {
            continue;
        }
        if (!$peak || $value > $peak['us_aqi']) {
            $peak = ['us_aqi' => $value, 'timestamp' => (int)$timestamp];
        }
    }
    $result = [
        'us_aqi' => $aqi,
        'pm2_5' => weatherNumber($current['pm2_5'] ?? null, 1),
        'pm10' => weatherNumber($current['pm10'] ?? null, 1),
        'ozone' => weatherNumber($current['ozone'] ?? null),
        'nitrogen_dioxide' => weatherNumber($current['nitrogen_dioxide'] ?? null, 1),
        'sulphur_dioxide' => weatherNumber($current['sulphur_dioxide'] ?? null, 1),
        'carbon_monoxide' => weatherNumber($current['carbon_monoxide'] ?? null),
        'observed_at' => weatherNumber($current['time'] ?? null),
        'peak' => $peak,
        'timezone' => (int)($data['utc_offset_seconds'] ?? 0),
        'fetched_at' => $now
    ];
    cacheWeather($db, $lat, $lon, 'air_v1', $result, 60);
    return $result;
}
