<?php
declare(strict_types=1);

/**
 * SiteContext - Authentication wrapper for tracking endpoints
 * Validates session, loads user + family, checks location_sharing
 */
class SiteContext
{
    public int $userId;
    public int $familyId;
    public string $role;
    public string $name;
    public bool $locationSharing;
    private string $sessionHash;
    /** The sign-in lifetime in core/Session.php, and how much of it must be left before it is renewed. */
    private const SESSION_DAYS = 30;
    private const RENEW_BELOW_DAYS = 23;

    private function __construct(array $user, string $sessionHash)
    {
        $this->sessionHash = $sessionHash;
        $this->userId = (int) $user['id'];
        $this->familyId = (int) $user['family_id'];
        $this->role = $user['role'];
        $this->name = $user['name'] ?? $user['full_name'] ?? 'User';
        $this->locationSharing = (bool) ($user['location_sharing'] ?? true);
    }

    /**
     * Build context from current session. Returns null on auth failure.
     */
    public static function fromSession(PDO $db): ?self
    {
        $sessionToken = $_SESSION['session_token'] ?? null;
        if (empty($_SESSION['user_id']) || !is_string($sessionToken) || $sessionToken === '') {
            return null;
        }

        $stmt = $db->prepare("
            SELECT u.id, u.family_id, u.role, u.full_name AS name,
                   u.location_sharing, u.status,
                   s.expires_at < NOW() + INTERVAL " . self::RENEW_BELOW_DAYS . " DAY AS renew
            FROM users u
            JOIN sessions s ON s.user_id = u.id AND s.session_token = ? AND s.expires_at > NOW()
            WHERE u.id = ? AND u.status = 'active'
            LIMIT 1
        ");
        $sessionHash = hash('sha256', $sessionToken);
        $stmt->execute([$sessionHash, $_SESSION['user_id']]);
        $user = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$user) {
            return null;
        }
        if ((int) $user['renew'] === 1) {
            self::renew($db, (int) $user['id'], $sessionHash);
        }

        return new self($user, $sessionHash);
    }

    /**
     * A phone that shares its location in the background only ever calls the tracking endpoints.
     * Those kept checking the sign-in without renewing it, so after 30 days the phone was signed
     * out and stopped sharing. Using the sign-in here keeps it alive: about one write a week.
     */
    private static function renew(PDO $db, int $userId, string $sessionHash): void
    {
        try {
            $db->prepare('UPDATE sessions SET expires_at = NOW() + INTERVAL ' . self::SESSION_DAYS . ' DAY
                WHERE user_id = ? AND session_token = ? AND expires_at > NOW()')->execute([$userId, $sessionHash]);
        } catch (Throwable $error) {
            error_log('Tracking: sign-in renewal failed: ' . $error->getMessage());
        }
    }

    /**
     * Require authenticated context or die with 401
     */
    public static function require(PDO $db): self
    {
        $ctx = self::fromSession($db);
        if (!$ctx) {
            Response::error('not_authenticated', 401);
        }
        return $ctx;
    }

    public function sessionHash(): string
    {
        return $this->sessionHash;
    }

    /** Serialize writes against privacy changes and concurrent uploads for the same member. */
    public function lockForLocationWrite(PDO $db): string
    {
        $stmt = $db->prepare("SELECT location_sharing FROM users
            WHERE id = ? AND family_id = ? AND status = 'active' FOR UPDATE");
        $stmt->execute([$this->userId, $this->familyId]);
        $sharing = $stmt->fetchColumn();
        if ($sharing === false) {
            return 'not_authenticated';
        }
        $stmt = $db->prepare('SELECT id FROM sessions
            WHERE user_id = ? AND session_token = ? AND expires_at > NOW() LOCK IN SHARE MODE');
        $stmt->execute([$this->userId, $this->sessionHash]);
        if (!$stmt->fetchColumn()) {
            return 'not_authenticated';
        }
        return (int) $sharing === 1 ? 'allowed' : 'location_sharing_disabled';
    }

    /**
     * Require location sharing enabled or die with 403
     */
    public function requireLocationSharing(): void
    {
        if (!$this->locationSharing) {
            Response::error('location_sharing_disabled', 403);
        }
    }

    /**
     * Check if user is owner or admin
     */
    public function isAdmin(): bool
    {
        return in_array($this->role, ['owner', 'admin'], true);
    }
}
