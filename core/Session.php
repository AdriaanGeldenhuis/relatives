<?php
declare(strict_types=1);

/**
 * ============================================
 * SESSION MANAGEMENT - COMPLETE FILE
 * ============================================
 */

class Session {
    private PDO $db;
    private const SESSION_LIFETIME = 30 * 24 * 3600; // 30 days
    /**
     * The browser keeps the cookie for a year. Requests checked by validate() (and the tracking
     * endpoints) also need a live sessions row, which ends a sign-in unused for 30 days; endpoints
     * that read only $_SESSION['user_id'] rely on the 30-day session file lifetime instead (see
     * core/session_boot.php) and do not see a revoked row. A phone that shares its location in the
     * background keeps its row alive without the app being opened, so a 30-day cookie signed it
     * out the next time the app was opened, which also switched location sharing off.
     */
    private const COOKIE_LIFETIME = 365 * 24 * 3600;
    
    public function __construct(PDO $db) {
        $this->db = $db;
        $this->initializeSession();
    }
    
    /**
     * Initialize PHP session
     */
    private function initializeSession(): void {
        if (session_status() === PHP_SESSION_ACTIVE && session_name() !== 'RELATIVES_SESSION') {
            // Session started with wrong name - close and restart properly
            $existingData = $_SESSION;
            session_write_close();

            ini_set('session.gc_maxlifetime', (string)self::SESSION_LIFETIME);
            ini_set('session.cookie_lifetime', (string)self::COOKIE_LIFETIME);
            ini_set('session.cookie_httponly', '1');
            ini_set('session.cookie_secure', '1');
            ini_set('session.cookie_samesite', 'Lax');
            ini_set('session.use_strict_mode', '1');

            session_name('RELATIVES_SESSION');
            session_start();

            if (empty($_SESSION) && !empty($existingData)) {
                $_SESSION = $existingData;
            }
        } elseif (session_status() === PHP_SESSION_NONE) {
            ini_set('session.gc_maxlifetime', (string)self::SESSION_LIFETIME);
            ini_set('session.cookie_lifetime', (string)self::COOKIE_LIFETIME);
            ini_set('session.cookie_httponly', '1');
            ini_set('session.cookie_secure', '1');
            ini_set('session.cookie_samesite', 'Lax');
            ini_set('session.use_strict_mode', '1');

            session_name('RELATIVES_SESSION');
            session_start();
        }
    }
    
    /**
     * Create new session - IMPROVED VERSION
     */
    public function create(int $userId): array {
        // Generate tokens
        $sessionToken = bin2hex(random_bytes(32));
        $csrfToken = bin2hex(random_bytes(32));
        
        // Ensure session is started
        if (session_status() !== PHP_SESSION_ACTIVE) {
            session_start();
        }
        
        // Regenerate session ID for security
        session_regenerate_id(true);
        
        // Store in PHP session FIRST (critical for immediate access)
        $_SESSION['user_id'] = $userId;
        $_SESSION['session_token'] = $sessionToken;
        $_SESSION['csrf_token'] = $csrfToken;
        $_SESSION['created_at'] = time();
        $_SESSION['cookie_sent_at'] = time();
        
        // Force session write and restart
        session_write_close();
        session_start();
        
        // Save to database (backup/validation)
        try {
            $stmt = $this->db->prepare("
                INSERT INTO sessions (
                    user_id, 
                    session_token, 
                    csrf_token, 
                    ip, 
                    user_agent, 
                    expires_at,
                    created_at
                ) VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND), NOW())
            ");
            
            $stmt->execute([
                $userId,
                hash('sha256', $sessionToken),
                hash('sha256', $csrfToken),
                $this->getIPBinary(),
                $_SERVER['HTTP_USER_AGENT'] ?? 'Unknown',
                self::SESSION_LIFETIME
            ]);
        } catch (Exception $e) {
            error_log('Session DB save error: ' . $e->getMessage());
            // Don't throw - session is already in PHP, DB is backup
        }
        
        // Update last login
        try {
            $stmt = $this->db->prepare("UPDATE users SET last_login = NOW() WHERE id = ?");
            $stmt->execute([$userId]);
        } catch (Exception $e) {
            error_log('Last login update error: ' . $e->getMessage());
        }
        
        // Set long-lived cookie
        setcookie(
            session_name(),
            session_id(),
            [
                'expires' => time() + self::COOKIE_LIFETIME,
                'path' => '/',
                'domain' => '',
                'secure' => true,
                'httponly' => true,
                'samesite' => 'Lax'
            ]
        );
        
        return [
            'session_token' => $sessionToken,
            'csrf_token' => $csrfToken
        ];
    }
    
    /**
     * Validate current session - OPTIMIZED VERSION
     */
    public function validate(): ?array {
        // Check PHP session first
        if (!isset($_SESSION['user_id']) || !isset($_SESSION['session_token'])) {
            return null;
        }
        
        // Check the session and current account status on each request so
        // revoking a session on another device takes effect immediately.
        // Query database for fresh user data
        $stmt = $this->db->prepare("
            SELECT s.user_id,
                   u.id, u.family_id, u.role, u.full_name as name, 
                   u.email, u.avatar_color, u.status,
                   f.name as family_name
            FROM sessions s
            JOIN users u ON s.user_id = u.id
            JOIN families f ON u.family_id = f.id
            WHERE s.session_token = ?
              AND s.expires_at > NOW()
              AND u.status = 'active'
            LIMIT 1
        ");
        
        $stmt->execute([hash('sha256', $_SESSION['session_token'])]);
        $session = $stmt->fetch();
        
        if (!$session) {
            $this->destroy();
            return null;
        }
        
        // Verify user ID matches
        if ((int) $session['user_id'] !== (int) $_SESSION['user_id']) {
            $this->destroy();
            return null;
        }
        
        // Keep the application identity available to older feature modules.
        $_SESSION['user_data'] = [
            'id' => $session['id'],
            'family_id' => $session['family_id'],
            'family_name' => $session['family_name'],
            'role' => $session['role'],
            'name' => $session['name'],
            'email' => $session['email'],
            'avatar_color' => $session['avatar_color']
        ];
        
        // Extend session every 7 days
        $age = time() - ($_SESSION['created_at'] ?? 0);
        if ($age > (7 * 24 * 3600)) {
            $this->extendSession();
        }
        $this->renewCookie();
        
        return [
            'id' => $session['id'],
            'family_id' => $session['family_id'],
            'family_name' => $session['family_name'],
            'role' => $session['role'],
            'name' => $session['name'],
            'email' => $session['email'],
            'avatar_color' => $session['avatar_color'],
            'csrf_token' => $_SESSION['csrf_token']
        ];
    }
    
    /**
     * Extend session expiration
     */
    private function extendSession(): void {
        try {
            $stmt = $this->db->prepare("
                UPDATE sessions 
                SET expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
                WHERE session_token = ?
            ");
            $stmt->execute([
                self::SESSION_LIFETIME,
                hash('sha256', $_SESSION['session_token'])
            ]);
            $_SESSION['created_at'] = time();
        } catch (Exception $e) {
            error_log('Session extend error: ' . $e->getMessage());
        }
    }
    
    /**
     * Keep the browser cookie alive while the sign-in is in use.
     *
     * The cookie was only ever sent at login, so it ran out a fixed time later however often the
     * app was opened, although the session row itself is extended. The person then had to sign in
     * again, and a new sign-in also switches location sharing off on their phone until they
     * re-enable it. A page load now sends the same cookie again with its full lifetime, at most
     * once a day. Background requests are left alone: only a page navigation asks for HTML.
     */
    private function renewCookie(): void {
        if (PHP_SAPI === 'cli' || headers_sent()
            || time() - (int) ($_SESSION['cookie_sent_at'] ?? 0) < 86400
            || !str_contains((string) ($_SERVER['HTTP_ACCEPT'] ?? ''), 'text/html')) {
            return;
        }
        foreach (headers_list() as $header) {
            // Never put the sign-in cookie on a response that a shared cache may keep.
            if (preg_match('/^cache-control:.*\b(public|s-maxage)\b/i', $header)) {
                return;
            }
        }
        setcookie(
            session_name(),
            session_id(),
            [
                'expires' => time() + self::COOKIE_LIFETIME,
                'path' => '/',
                'domain' => '',
                'secure' => true,
                'httponly' => true,
                'samesite' => 'Lax'
            ]
        );
        $_SESSION['cookie_sent_at'] = time();
    }

    /**
     * Destroy session
     */
    public function destroy(): void {
        // Remove from database
        if (isset($_SESSION['session_token'])) {
            try {
                $stmt = $this->db->prepare("DELETE FROM sessions WHERE session_token = ?");
                $stmt->execute([hash('sha256', $_SESSION['session_token'])]);
            } catch (Exception $e) {
                error_log('Session destroy error: ' . $e->getMessage());
            }
        }
        
        // Clear PHP session
        $_SESSION = [];
        
        // Delete cookie
        if (isset($_COOKIE[session_name()])) {
            setcookie(
                session_name(),
                '',
                [
                    'expires' => time() - 3600,
                    'path' => '/',
                    'domain' => '',
                    'secure' => true,
                    'httponly' => true,
                    'samesite' => 'Lax'
                ]
            );
        }
        
        // Destroy session
        session_destroy();
    }
    
    /**
     * Validate CSRF token
     */
    public function validateCSRF(string $token): bool {
        if (!isset($_SESSION['csrf_token'])) {
            return false;
        }
        return hash_equals($_SESSION['csrf_token'], $token);
    }
    
    /**
     * Get CSRF token
     */
    public function getCSRFToken(): string {
        return $_SESSION['csrf_token'] ?? '';
    }
    
    /**
     * Get IP as binary
     */
    private function getIPBinary(): string {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
        return inet_pton($ip) ?: inet_pton('0.0.0.0');
    }
    
    /**
     * Cleanup expired sessions
     */
    public function cleanup(): void {
        try {
            $stmt = $this->db->prepare("DELETE FROM sessions WHERE expires_at < NOW()");
            $stmt->execute();
        } catch (Exception $e) {
            error_log('Session cleanup error: ' . $e->getMessage());
        }
    }
}