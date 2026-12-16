<?php
/**
 * ============================================
 * FIREBASE CLOUD MESSAGING (FCM) v1 API
 * Modern implementation with service account
 * ============================================
 */

class FirebaseMessaging {
    private $projectId;
    private ?array $serviceAccount = null;
    private $accessToken;
    private $tokenExpiry;
    private string $lastFailure = '';
    private string $configurationFailure = '';
    /** Access tokens last an hour; reuse one across the instances a job or request creates. */
    private static array $tokenCache = [];

    public function __construct() {
        // Prefer the account directory above public_html. Older installations
        // can continue using the filename protected by the root .htaccess.
        $privatePath = dirname(__DIR__, 2) . '/firebase-service-account.json';
        $legacyPath = __DIR__ . '/../config/firebase-service-account.json';
        $path = @is_file($privatePath) ? $privatePath : $legacyPath;

        if (!is_file($path)) {
            $this->configurationFailure = 'firebase_key_missing';
        } else {
            $json = @file_get_contents($path);
            $account = $json === false ? null : json_decode($json, true);
            if (is_array($account)) {
                $this->serviceAccount = $account;
            }
            $this->projectId = !empty($_ENV['FCM_PROJECT_ID'])
                ? $_ENV['FCM_PROJECT_ID']
                : ($this->serviceAccount['project_id'] ?? null);
            if (!$this->isConfigured()) {
                $this->configurationFailure = $json === false ? 'firebase_key_unreadable' : 'firebase_key_invalid';
            }
        }

        if ($this->configurationFailure !== '') {
            error_log('FCM: ' . $this->configurationFailure);
        }
    }

    public function isConfigured(): bool {
        foreach ([$this->serviceAccount['client_email'] ?? null, $this->serviceAccount['private_key'] ?? null, $this->projectId] as $field) {
            if (!is_string($field) || trim($field) === '') {
                return false;
            }
        }
        return true;
    }

    public function prepareSend(int $timeoutMs = 5000): bool {
        $this->lastFailure = $this->configurationFailure;
        return $this->isConfigured() && $this->getAccessToken($timeoutMs) !== null;
    }

    public function lastFailure(): string {
        return $this->lastFailure;
    }

    /**
     * Get OAuth2 access token
     */
    private function getAccessToken(int $timeoutMs = 5000): ?string {
        // Check if cached token is still valid
        if ($this->accessToken && $this->tokenExpiry && time() < $this->tokenExpiry - 300) {
            return $this->accessToken;
        }

        if (!$this->isConfigured()) {
            return null;
        }
        $cacheKey = $this->projectId . '|' . $this->serviceAccount['client_email'];
        [$cachedToken, $cachedExpiry] = self::$tokenCache[$cacheKey] ?? [null, 0];
        if ($cachedToken && time() < $cachedExpiry - 300) {
            $this->accessToken = $cachedToken;
            $this->tokenExpiry = $cachedExpiry;
            return $cachedToken;
        }
        if (!function_exists('openssl_sign') || !function_exists('curl_init')) {
            return $this->tokenFailure('firebase_php_extension_missing');
        }
        // Another request fetched one within the hour: use it, so this send's time budget goes
        // to sending instead of to Google's sign-in.
        [$sharedToken, $sharedExpiry] = $this->sharedToken($cacheKey);
        if ($sharedToken !== null) {
            $this->accessToken = $sharedToken;
            $this->tokenExpiry = $sharedExpiry;
            self::$tokenCache[$cacheKey] = [$sharedToken, $sharedExpiry];
            return $sharedToken;
        }

        try {
            // Create JWT
            $now = time();
            $payload = [
                'iss' => $this->serviceAccount['client_email'],
                'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
                'aud' => 'https://oauth2.googleapis.com/token',
                'iat' => $now,
                'exp' => $now + 3600
            ];

            // Create JWT signature
            $header = ['alg' => 'RS256', 'typ' => 'JWT'];
            $segments = [
                $this->base64UrlEncode(json_encode($header)),
                $this->base64UrlEncode(json_encode($payload))
            ];
            $signingInput = implode('.', $segments);

            $signature = '';
            if (!@openssl_sign($signingInput, $signature, $this->serviceAccount['private_key'], OPENSSL_ALGO_SHA256)) {
                return $this->tokenFailure('firebase_key_invalid');
            }
            $segments[] = $this->base64UrlEncode($signature);
            $jwt = implode('.', $segments);

            // Exchange JWT for access token
            $ch = curl_init('https://oauth2.googleapis.com/token');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT_MS => min(3000, $timeoutMs),
                CURLOPT_TIMEOUT_MS => $timeoutMs,
                CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
                CURLOPT_POSTFIELDS => http_build_query([
                    'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                    'assertion' => $jwt
                ])
            ]);

            $response = curl_exec($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $transportCode = curl_errno($ch);
            curl_close($ch);

            if ($httpCode === 200 && is_string($response)) {
                $data = json_decode($response, true);
                if (!is_string($data['access_token'] ?? null) || $data['access_token'] === '') {
                    return $this->tokenFailure('firebase_auth_unavailable', $httpCode);
                }
                $this->accessToken = $data['access_token'];
                $this->tokenExpiry = $now + (int) ($data['expires_in'] ?? 3600);
                self::$tokenCache[$cacheKey] = [$this->accessToken, $this->tokenExpiry];
                $this->shareToken($cacheKey, $this->accessToken, $this->tokenExpiry);
                return $this->accessToken;
            }

            $reason = $httpCode >= 400 && $httpCode < 500 && $httpCode !== 429
                ? 'firebase_auth_rejected' : 'firebase_auth_unavailable';
            return $this->tokenFailure($reason, $httpCode, $transportCode);
        } catch (Throwable) {
            return $this->tokenFailure('firebase_auth_unavailable');
        }
    }

    /**
     * The access token lasts an hour, but PHP keeps nothing between web requests, so without this
     * every request that sends a push first signs in to Google. The token is kept in the shared
     * cache, encrypted with a key derived from the service account's private key: the cache table
     * alone gives nobody a usable token.
     *
     * @return array{0: ?string, 1: int} the token and its expiry, or [null, 0]
     */
    private function sharedToken(string $cacheKey): array {
        try {
            $cache = $this->sharedCache();
            $entry = $cache?->get('fcm:oauth:' . sha1($cacheKey));
            if (is_string($entry)) {
                $entry = json_decode($entry, true);
            }
            if (!is_array($entry) || !is_string($entry['v'] ?? null) || (int) ($entry['e'] ?? 0) - 300 <= time()) {
                return [null, 0];
            }
            $raw = base64_decode($entry['v'], true);
            if ($raw === false || strlen($raw) < 29) {
                return [null, 0];
            }
            $token = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $this->sharedKey(), OPENSSL_RAW_DATA,
                substr($raw, 0, 12), substr($raw, 12, 16));
            return is_string($token) && $token !== '' ? [$token, (int) $entry['e']] : [null, 0];
        } catch (Throwable) {
            return [null, 0];
        }
    }

    private function shareToken(string $cacheKey, string $token, int $expiry): void {
        try {
            $cache = $this->sharedCache();
            $ttl = $expiry - 300 - time();
            if ($cache === null || $ttl < 60) {
                return;
            }
            $iv = random_bytes(12);
            $tag = '';
            $sealed = openssl_encrypt($token, 'aes-256-gcm', $this->sharedKey(), OPENSSL_RAW_DATA, $iv, $tag);
            if ($sealed === false) {
                return;
            }
            $cache->set('fcm:oauth:' . sha1($cacheKey), ['v' => base64_encode($iv . $tag . $sealed), 'e' => $expiry], $ttl);
        } catch (Throwable) {
            // The token still works for this request; the next one signs in again.
        }
    }

    private function sharedCache(): ?object {
        return class_exists('Cache', false) && function_exists('openssl_encrypt') ? Cache::getInstance() : null;
    }

    private function sharedKey(): string {
        return hash('sha256', 'relatives-fcm-token|' . $this->serviceAccount['private_key'], true);
    }

    private function tokenFailure(string $reason, int $httpCode = 0, int $transportCode = 0): ?string {
        $this->lastFailure = $reason;
        error_log("FCM: $reason (OAuth HTTP $httpCode, cURL $transportCode)");
        return null;
    }

    /**
     * Base64 URL encode
     */
    private function base64UrlEncode($data): string {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    /**
     * FCM v1 requires data to be a flat map of string => string.
     * Nested arrays/objects are JSON-encoded (strval() turned them into the
     * literal string "Array"), booleans become "1"/"0", nulls are dropped.
     */
    private function stringifyData(array $data): array {
        $out = [];
        foreach ($data as $key => $value) {
            if ($value === null) {
                continue;
            }
            if (is_bool($value)) {
                $out[(string)$key] = $value ? '1' : '0';
            } elseif (is_array($value) || is_object($value)) {
                $out[(string)$key] = json_encode($value);
            } else {
                $out[(string)$key] = (string)$value;
            }
        }
        return $out;
    }

    /**
     * Send notification using FCM v1 API
     * Returns: true = success, false = failed but token valid, 'invalid_token' = token should be removed
     *
     * $androidOverrides is merged into the message's android block. Wake
     * pushes pass ['ttl' => '60s', 'collapse_key' => 'wake_tracking']: without
     * a TTL, FCM stores an undeliverable message for its default 4 WEEKS and
     * replays every queued copy when the device comes back online — a phone
     * switched on in the morning burst-fired GPS for each overnight wake.
     * collapse_key keeps at most one pending copy per kind.
     */
    public function send(string $token, array $notification, array $data = [], array $androidOverrides = [], int $timeoutMs = 10000) {
        $job = ['token' => $token, 'notification' => $notification, 'data' => $data, 'android' => $androidOverrides];
        $result = $this->sendBatch([$job], $timeoutMs)[0];
        $this->lastFailure = $result['state'] === 'accepted' ? '' : $result['state'];
        return match ($result['state']) {
            'accepted' => true,
            'invalid_token' => 'invalid_token',
            default => false,
        };
    }

    /** Send independent FCM HTTP v1 requests within one shared time budget. */
    public function sendBatch(array $jobs, int $timeoutMs): array {
        if (!$jobs) {
            return [];
        }
        $deadline = microtime(true) + $timeoutMs / 1000;
        if (!$this->prepareSend(max(1, min($timeoutMs, 5000)))) {
            $state = $this->lastFailure === 'firebase_auth_unavailable' ? 'temporary' : 'configuration';
            return array_fill_keys(array_keys($jobs), ['state' => $state, 'retry_after' => 0]);
        }
        $results = array_fill_keys(array_keys($jobs), ['state' => 'temporary', 'retry_after' => 0]);
        $remaining = (int) (($deadline - microtime(true)) * 1000);
        if ($remaining < 1) {
            self::logFailures($results);
            return $results;
        }

        $url = "https://fcm.googleapis.com/v1/projects/{$this->projectId}/messages:send";
        $multi = curl_multi_init();
        curl_multi_setopt($multi, CURLMOPT_MAX_TOTAL_CONNECTIONS, 12);
        $requests = [];
        try {
            foreach ($jobs as $key => $job) {
                $notice = $job['notification'] ?? [];
                $data = array_merge($job['data'] ?? [], [
                    'title' => $notice['title'] ?? 'Relatives',
                    'body' => $notice['body'] ?? '',
                    'message' => $notice['body'] ?? '',
                    'icon' => $notice['icon'] ?? 'notification_icon',
                    'sound' => $notice['sound'] ?? 'default',
                ]);
                $payload = ['message' => [
                    'token' => $job['token'],
                    'data' => $this->stringifyData($data),
                    'android' => ($job['android'] ?? []) + ['priority' => 'high'],
                    // FCM uses this block for iPhone tokens only. Silent pushes bring their own.
                    'apns' => $job['apns'] ?? self::apnsAlert($data),
                ]];
                $retryAfter = 0;
                $ch = curl_init($url);
                curl_setopt_array($ch, [
                    CURLOPT_POST => true,
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_HTTPHEADER => [
                        'Authorization: Bearer ' . $this->accessToken,
                        'Content-Type: application/json',
                    ],
                    CURLOPT_POSTFIELDS => json_encode($payload, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE),
                    CURLOPT_CONNECTTIMEOUT_MS => min(2000, $remaining),
                    CURLOPT_TIMEOUT_MS => $remaining,
                    CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$retryAfter): int {
                        if (stripos($line, 'Retry-After:') === 0) {
                            $retryAfter = self::retryAfter(trim(substr($line, 12)));
                        }
                        return strlen($line);
                    },
                ]);
                $requests[spl_object_id($ch)] = ['handle' => $ch, 'key' => $key, 'retry_after' => &$retryAfter];
                unset($retryAfter);
                curl_multi_add_handle($multi, $ch);
            }
            do {
                $status = curl_multi_exec($multi, $running);
                while ($completed = curl_multi_info_read($multi)) {
                    $handle = $completed['handle'];
                    $request = $requests[spl_object_id($handle)];
                    $http = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
                    $body = (string) curl_multi_getcontent($handle);
                    $results[$request['key']] = [
                        'state' => self::resultState($http, $body),
                        'retry_after' => $request['retry_after'],
                        'error' => $http === 200 ? '' : self::errorLabel($http, $body),
                    ];
                    curl_multi_remove_handle($multi, $handle);
                    unset($requests[spl_object_id($handle)]);
                }
                if ($running && $status === CURLM_OK) {
                    if (curl_multi_select($multi, 0.1) === -1) {
                        usleep(10000);
                    }
                }
            } while ($running && $status === CURLM_OK && microtime(true) < $deadline);
        } catch (Throwable) {
            error_log('FCM transport error');
        } finally {
            foreach ($requests as $request) {
                curl_multi_remove_handle($multi, $request['handle']);
            }
            curl_multi_close($multi);
        }
        self::logFailures($results);
        return $results;
    }

    /**
     * One line per batch names why sends were not accepted, so a stale token, an expired APNs key
     * or a host that cannot reach Firebase in time can be told apart. Tokens are never logged.
     */
    private static function logFailures(array $results): void {
        $reasons = [];
        foreach ($results as $result) {
            if ($result['state'] !== 'accepted') {
                $reason = $result['error'] ?? 'no reply within the time budget';
                $reasons[$reason] = ($reasons[$reason] ?? 0) + 1;
            }
        }
        if ($reasons) {
            $parts = [];
            foreach ($reasons as $reason => $count) {
                $parts[] = "$reason x$count";
            }
            error_log('FCM: ' . array_sum($reasons) . ' of ' . count($results) . ' sends not accepted (' . implode(', ', $parts) . ')');
        }
    }

    /** The HTTP status with Firebase's own error code, e.g. "HTTP 404 UNREGISTERED". */
    private static function errorLabel(int $http, string $body): string {
        $response = json_decode($body, true);
        $code = '';
        foreach (is_array($response) ? ($response['error']['details'] ?? []) : [] as $detail) {
            if (is_array($detail) && isset($detail['errorCode']) && is_string($detail['errorCode'])) {
                $code = $detail['errorCode'];
                break;
            }
        }
        if ($code === '' && is_array($response) && is_string($response['error']['status'] ?? null)) {
            $code = $response['error']['status'];
        }
        $code = substr(preg_replace('/[^A-Z0-9_]/', '', strtoupper($code)), 0, 40);
        return $http === 0 ? 'no connection' : trim("HTTP $http $code");
    }

    /**
     * APNs block for a visible alert. FCM ignores it for Android tokens.
     * No badge: the iPhone app clears its badge when opened. An empty sound is
     * left out, because iOS plays a sound only when the push names one.
     * Options: thread-id, category, apns-expiration (Unix seconds), apns-collapse-id.
     */
    public static function apnsAlert(array $data, array $options = []): array {
        $aps = ['alert' => [
            'title' => (string) ($data['title'] ?? 'Relatives'),
            'body' => (string) ($data['body'] ?? ''),
        ]];
        if (($data['sound'] ?? '') !== '') {
            $aps['sound'] = (string) $data['sound'];
        }
        foreach (['thread-id', 'category'] as $key) {
            if (isset($options[$key]) && $options[$key] !== '') {
                $aps[$key] = (string) $options[$key];
            }
        }
        $headers = ['apns-push-type' => 'alert', 'apns-priority' => '10'];
        foreach (['apns-expiration', 'apns-collapse-id'] as $key) {
            if (isset($options[$key]) && $options[$key] !== '') {
                $headers[$key] = (string) $options[$key];
            }
        }
        return ['headers' => $headers, 'payload' => ['aps' => $aps]];
    }

    /**
     * APNs block for a background push: it wakes the iPhone app and shows nothing.
     * Apple requires priority 5 for a push that carries only content-available.
     */
    public static function apnsSilent(int $expiresUnix, string $collapseId): array {
        return [
            'headers' => [
                'apns-push-type' => 'background',
                'apns-priority' => '5',
                'apns-expiration' => (string) max(0, $expiresUnix),
                'apns-collapse-id' => $collapseId,
            ],
            'payload' => ['aps' => ['content-available' => 1]],
        ];
    }

    public static function retryAfter(string $value): int {
        $seconds = ctype_digit($value) ? (int) $value : (int) strtotime($value) - time();
        return min(86400, max(0, $seconds));
    }

    private static function resultState(int $http, string $body): string {
        if ($http === 200) {
            return 'accepted';
        }
        $response = json_decode($body, true);
        foreach ($response['error']['details'] ?? [] as $detail) {
            if (($detail['@type'] ?? '') !== 'type.googleapis.com/google.firebase.fcm.v1.FcmError') {
                continue;
            }
            if ($detail['errorCode'] === 'UNREGISTERED' || ($detail['errorCode'] === 'INVALID_ARGUMENT'
                && str_contains((string) ($response['error']['message'] ?? ''), 'not a valid FCM registration token'))) {
                return 'invalid_token';
            }
        }
        return match (true) {
            in_array($http, [401, 403, 404], true) => 'configuration',
            $http === 0 || $http === 429 || $http >= 500 => 'temporary',
            default => 'rejected',
        };
    }

    /**
     * Send to multiple tokens
     */
    public function sendMultiple(array $tokens, array $notification, array $data = []): array {
        $results = [];

        foreach ($tokens as $token) {
            $results[$token] = $this->send($token, $notification, $data);

            // Rate limiting - don't spam FCM
            usleep(50000); // 50ms delay between sends
        }

        return $results;
    }

    /**
     * Send to topic
     */
    public function sendToTopic(string $topic, array $notification, array $data = []): bool {
        $accessToken = $this->getAccessToken();

        if (!$accessToken || !$this->projectId) {
            error_log('FCM: Cannot send to topic — FCM v1 credentials missing (see config/firebase-setup-instructions.md)');
            return false;
        }

        $message = [
            'message' => [
                'topic' => $topic,
                'notification' => [
                    'title' => $notification['title'] ?? 'New Notification',
                    'body' => $notification['body'] ?? ''
                ],
                'data' => $this->stringifyData($data)
            ]
        ];

        $url = "https://fcm.googleapis.com/v1/projects/{$this->projectId}/messages:send";

        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $accessToken,
                'Content-Type: application/json'
            ],
            CURLOPT_POSTFIELDS => json_encode($message),
            CURLOPT_TIMEOUT => 10
        ]);

        $response = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return $httpCode === 200;
    }
}
