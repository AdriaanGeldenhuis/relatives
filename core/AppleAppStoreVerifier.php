<?php
declare(strict_types=1);

/**
 * ============================================
 * APPLE APP STORE VERIFIER
 * Checks iPhone purchases with the App Store Server API
 * ============================================
 *
 * The iPhone app sends the StoreKit transaction id of a purchase. This class asks Apple for that
 * transaction and for the subscription's current state, signed with the In-App Purchase key, and
 * answers in the same shape as GooglePlayVerifier, so the endpoint and the hourly job treat both
 * stores alike.
 *
 * Transactions are fetched from Apple over TLS, so their JWS signatures are not checked again here.
 *
 * Configuration (.env; values never go in Git):
 *   APPLE_BUNDLE_ID=za.co.relatives.app
 *   APPLE_ISSUER_ID=<App Store Connect issuer id>
 *   APPLE_KEY_ID=<In-App Purchase key id>
 *   APPLE_PRIVATE_KEY_PATH=<.p8 file above public_html>
 *   APPLE_SANDBOX_FAMILY_IDS=<comma-separated family ids that sandbox purchases may activate>
 */
class AppleAppStoreVerifier {
    private const PRODUCTION = 'https://api.storekit.apple.com';
    private const SANDBOX = 'https://api.storekit-sandbox.apple.com';
    /**
     * Apple's "not found, try again" answers (account, app, original transaction) and its
     * retryable internal error. They are temporary, so they must not end a purchase.
     */
    private const RETRYABLE_ERRORS = [4040002, 4040004, 4040006, 5000001];
    private const BUNDLE_ID = 'za.co.relatives.app';

    private string $bundleId;
    private string $issuerId;
    private string $keyId;
    private string $keyPath;
    private ?string $token = null;
    private int $tokenExpiry = 0;

    /** The database is not used; the parameter keeps older callers working. */
    public function __construct(?PDO $db = null) {
        $this->bundleId = (string) ($_ENV['APPLE_BUNDLE_ID'] ?? self::BUNDLE_ID);
        $this->issuerId = (string) ($_ENV['APPLE_ISSUER_ID'] ?? '');
        $this->keyId = (string) ($_ENV['APPLE_KEY_ID'] ?? '');
        $this->keyPath = (string) ($_ENV['APPLE_PRIVATE_KEY_PATH'] ?? '');
    }

    public function isConfigured(): bool {
        return $this->bundleId === self::BUNDLE_ID
            && preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $this->issuerId) === 1
            && preg_match('/^[A-Z0-9]{10}$/D', $this->keyId) === 1
            && $this->keyPath !== '' && is_readable($this->keyPath);
    }

    /**
     * The StoreKit appAccountToken for a family: a UUID derived from the family id, so a purchase
     * can only activate the family it was made for (the twin of GooglePlayVerifier::familyAccountId).
     */
    public static function familyAccountToken(int $familyId): string {
        $hex = hash('sha256', 'relatives:app-store:family:' . $familyId);
        return sprintf('%s-%s-4%s-8%s-%s', substr($hex, 0, 8), substr($hex, 8, 4),
            substr($hex, 13, 3), substr($hex, 17, 3), substr($hex, 20, 12));
    }

    /** Families a sandbox purchase may activate (App Review and test families). */
    public static function sandboxFamilies(): array {
        $ids = [];
        foreach (explode(',', (string) ($_ENV['APPLE_SANDBOX_FAMILY_IDS'] ?? '')) as $id) {
            $id = trim($id);
            if (ctype_digit($id) && (int) $id > 0) {
                $ids[] = (int) $id;
            }
        }
        return $ids;
    }

    /**
     * Whether a verified purchase may give this family a plan: a production purchase always, a
     * sandbox purchase only for the listed test families. Checked at activation and at every
     * renewal, so a family taken off the list stops being renewed.
     */
    public static function allowedFor(int $familyId, array $result): bool {
        return ($result['environment'] ?? null) === 'Production'
            || in_array($familyId, self::sandboxFamilies(), true);
    }

    /**
     * Checks a purchase the app reports: the transaction must be ours and for the product claimed,
     * and the subscription's current state decides whether it is active.
     *
     * @return array{ok: bool, status: string} plus order_id, original_transaction_id, product_id,
     *   expiry_time, start_time, account_token, environment when ok
     */
    public function verifySubscription(string $productId, string $transactionId): array {
        if (!$this->isConfigured()) {
            return ['ok' => false, 'status' => 'unavailable'];
        }
        if (!preg_match('/^[0-9]{1,32}$/D', $transactionId)) {
            return ['ok' => false, 'status' => 'invalid'];
        }
        $reply = $this->request('/inApps/v1/transactions/' . $transactionId);
        if ($reply['status'] !== 'ok') {
            return ['ok' => false, 'status' => $reply['status']];
        }
        $transaction = self::payload($reply['data']['signedTransactionInfo'] ?? null);
        if ($transaction === null || ($transaction['bundleId'] ?? null) !== $this->bundleId
            || ($transaction['productId'] ?? null) !== $productId
            || !preg_match('/^[0-9]{1,32}$/D', (string) ($transaction['originalTransactionId'] ?? ''))) {
            return ['ok' => false, 'status' => 'invalid'];
        }
        return $this->subscriptionStatus((string) $transaction['originalTransactionId'], $reply['base']);
    }

    /**
     * The current state of a subscription, from its original transaction id (for the hourly job,
     * notifications and verifySubscription). A renewal or plan change is a newer transaction of the
     * same subscription; the newest one decides.
     */
    public function subscriptionStatus(string $originalTransactionId, ?string $base = null): array {
        if (!$this->isConfigured()) {
            return ['ok' => false, 'status' => 'unavailable'];
        }
        if (!preg_match('/^[0-9]{1,32}$/D', $originalTransactionId)) {
            return ['ok' => false, 'status' => 'invalid'];
        }
        $reply = $this->request('/inApps/v1/subscriptions/' . $originalTransactionId, $base);
        if ($reply['status'] !== 'ok') {
            return ['ok' => false, 'status' => $reply['status']];
        }
        if (($reply['data']['bundleId'] ?? $this->bundleId) !== $this->bundleId) {
            return ['ok' => false, 'status' => 'invalid'];
        }

        $latest = null;
        foreach (($reply['data']['data'] ?? []) as $group) {
            foreach (($group['lastTransactions'] ?? []) as $item) {
                if ((string) ($item['originalTransactionId'] ?? '') === $originalTransactionId) {
                    $latest = $item;
                    break 2;
                }
            }
        }
        $transaction = self::payload($latest['signedTransactionInfo'] ?? null);
        if ($latest === null || $transaction === null || ($transaction['bundleId'] ?? null) !== $this->bundleId
            || !is_string($transaction['productId'] ?? null)) {
            return ['ok' => false, 'status' => 'invalid'];
        }
        $renewal = self::payload($latest['signedRenewalInfo'] ?? null) ?? [];
        return self::result($transaction, (int) ($latest['status'] ?? 0), $renewal,
            $reply['base'] === self::SANDBOX ? 'Sandbox' : 'Production');
    }

    /**
     * Apple's status: 1 active, 2 expired, 3 billing retry, 4 billing grace period, 5 revoked.
     * The grace period keeps the plan until it ends, as Google Play's does.
     */
    public static function result(array $transaction, int $appleStatus, array $renewal, string $environment): array {
        $expiryMs = (int) ($transaction['expiresDate'] ?? 0);
        if ($appleStatus === 4 && (int) ($renewal['gracePeriodExpiresDate'] ?? 0) > $expiryMs) {
            $expiryMs = (int) $renewal['gracePeriodExpiresDate'];
        }
        $revoked = isset($transaction['revocationDate']) || $appleStatus === 5;
        if ($revoked) {
            $expiryMs = min($expiryMs ?: PHP_INT_MAX, (int) ($transaction['revocationDate'] ?? time() * 1000));
        }
        $active = !$revoked && in_array($appleStatus, [1, 4], true) && $expiryMs > time() * 1000;
        $startMs = (int) ($transaction['originalPurchaseDate'] ?? $transaction['purchaseDate'] ?? 0);
        $token = $transaction['appAccountToken'] ?? null;
        return [
            'ok' => true,
            'status' => $active ? 'active' : 'expired',
            'order_id' => isset($transaction['transactionId']) ? (string) $transaction['transactionId'] : null,
            'original_transaction_id' => (string) ($transaction['originalTransactionId'] ?? ''),
            'product_id' => (string) $transaction['productId'],
            'expiry_time' => $expiryMs > 0 ? date('Y-m-d H:i:s', intdiv($expiryMs, 1000)) : date('Y-m-d H:i:s'),
            'start_time' => $startMs > 0 ? date('Y-m-d H:i:s', intdiv($startMs, 1000)) : null,
            'account_token' => is_string($token) && $token !== '' ? strtolower($token) : null,
            'environment' => ($transaction['environment'] ?? $environment) === 'Sandbox' ? 'Sandbox' : 'Production',
        ];
    }

    /**
     * The payload of a JWS from Apple, without checking its signature (see the class comment).
     */
    public static function payload(mixed $jws): ?array {
        if (!is_string($jws) || substr_count($jws, '.') !== 2 || strlen($jws) > 65536) {
            return null;
        }
        $part = explode('.', $jws)[1];
        $json = base64_decode(strtr($part, '-_', '+/') . str_repeat('=', (4 - strlen($part) % 4) % 4), true);
        $data = is_string($json) ? json_decode($json, true) : null;
        return is_array($data) ? $data : null;
    }

    /**
     * One GET to Apple. Production first; a transaction Apple does not know there is asked of the
     * sandbox (App Review and TestFlight purchases are sandbox purchases made by a release build).
     *
     * @return array{status: string, data: array, base: string}
     */
    private function request(string $path, ?string $base = null): array {
        $token = $this->token();
        if ($token === null) {
            return ['status' => 'unavailable', 'data' => [], 'base' => self::PRODUCTION];
        }
        foreach ($base !== null ? [$base] : [self::PRODUCTION, self::SANDBOX] as $host) {
            $request = curl_init($host . $path);
            curl_setopt_array($request, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token, 'Accept: application/json'],
                CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_TIMEOUT => 10,
            ]);
            $response = curl_exec($request);
            $http = (int) curl_getinfo($request, CURLINFO_RESPONSE_CODE);
            curl_close($request);
            $data = is_string($response) ? json_decode($response, true) : null;
            $kind = self::answerKind($http, $data, $host === self::PRODUCTION && $base === null);
            if ($kind === 'ok') {
                return ['status' => 'ok', 'data' => $data, 'base' => $host];
            }
            if ($kind === 'sandbox') {
                continue;
            }
            if ($kind === 'unavailable') {
                error_log("App Store Server API unavailable (HTTP $http)");
            }
            return ['status' => $kind, 'data' => [], 'base' => $host];
        }
        return ['status' => 'invalid', 'data' => [], 'base' => self::SANDBOX];
    }

    /**
     * What one answer from Apple means: 'ok'; 'unavailable' (it says nothing about the purchase,
     * ask again later); 'sandbox' (production does not know it, ask the sandbox); or 'invalid'.
     * A 200 whose body was cut off or is not JSON, a throttled or failing Apple, a refused key and
     * the errors Apple marks as worth retrying are all 'unavailable': none of them may end a
     * purchase that was paid for.
     */
    public static function answerKind(int $http, mixed $data, bool $maySandbox): string {
        if ($http === 200 && is_array($data)) {
            return 'ok';
        }
        $code = is_array($data) ? (int) ($data['errorCode'] ?? 0) : 0;
        if ($http === 200 || $http === 0 || $http === 401 || $http === 429 || $http >= 500
            || in_array($code, self::RETRYABLE_ERRORS, true)) {
            return 'unavailable';
        }
        return $http === 404 && $maySandbox ? 'sandbox' : 'invalid';
    }

    /** A short-lived ES256 token for the App Store Server API, signed with the In-App Purchase key. */
    private function token(): ?string {
        if ($this->token !== null && time() < $this->tokenExpiry - 60) {
            return $this->token;
        }
        $pem = @file_get_contents($this->keyPath);
        $key = is_string($pem) ? openssl_pkey_get_private($pem) : false;
        if ($key === false) {
            error_log('App Store key could not be read');
            return null;
        }
        $now = time();
        $header = self::base64Url(json_encode(['alg' => 'ES256', 'kid' => $this->keyId, 'typ' => 'JWT']));
        $claims = self::base64Url(json_encode([
            'iss' => $this->issuerId, 'iat' => $now, 'exp' => $now + 1200,
            'aud' => 'appstoreconnect-v1', 'bid' => $this->bundleId,
        ]));
        $input = $header . '.' . $claims;
        if (!openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) {
            return null;
        }
        $raw = self::derToRaw($der);
        if ($raw === null) {
            return null;
        }
        $this->token = $input . '.' . self::base64Url($raw);
        $this->tokenExpiry = $now + 1200;
        return $this->token;
    }

    /** OpenSSL signs ECDSA in DER; JWS wants the 64-byte r||s form. */
    public static function derToRaw(string $der): ?string {
        $offset = 0;
        $read = static function (int $tag) use ($der, &$offset): ?string {
            if (($der[$offset] ?? null) !== chr($tag)) {
                return null;
            }
            $length = ord($der[$offset + 1] ?? "\0");
            $offset += 2;
            if ($length & 0x80) {
                $bytes = $length & 0x7f;
                $length = 0;
                for ($i = 0; $i < $bytes; $i++) {
                    $length = ($length << 8) | ord($der[$offset + $i] ?? "\0");
                }
                $offset += $bytes;
            }
            $value = substr($der, $offset, $length);
            $offset += $length;
            return strlen($value) === $length ? $value : null;
        };
        if ($read(0x30) === null) {
            return null;
        }
        $offset = 2 + ((ord($der[1] ?? "\0") & 0x80) ? (ord($der[1]) & 0x7f) : 0);
        $r = $read(0x02);
        $s = $read(0x02);
        if ($r === null || $s === null) {
            return null;
        }
        $r = ltrim($r, "\0");
        $s = ltrim($s, "\0");
        if (strlen($r) > 32 || strlen($s) > 32) {
            return null;
        }
        return str_pad($r, 32, "\0", STR_PAD_LEFT) . str_pad($s, 32, "\0", STR_PAD_LEFT);
    }

    private static function base64Url(string $data): string {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }
}
