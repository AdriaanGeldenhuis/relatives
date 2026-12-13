<?php
declare(strict_types=1);

require_once __DIR__ . '/core/session_boot.php';
require_once __DIR__ . '/games/who_did_that/links.php';

$gameRound = whoDidThatPublicId($_POST['round'] ?? $_GET['round'] ?? null);
$gameDestination = $gameRound === null ? null : whoDidThatRoundPath($gameRound);
$publicSignInPath = whoDidThatLoginPath($gameDestination);
if ($gameDestination !== null) {
    header('Cache-Control: private, no-store');
    header('Referrer-Policy: no-referrer');
    header('X-Robots-Tag: noindex, nofollow, noarchive');
}

// If already logged in, redirect
if (isset($_SESSION['user_id'])) {
    header('Location: ' . ($gameDestination ?? '/home/'), true, 302);
    exit;
}

require_once __DIR__ . '/core/bootstrap.php';
require_once __DIR__ . '/core/signup_gate.php';

$error = '';
// True for a day after a sign-up attempt below the minimum age on this browser.
$signupHeld = relatives_signup_held();
$formData = [
    'invite_code' => '',
    'full_name' => '',
    'email' => '',
    'birth_day' => '',
    'birth_month' => '',
    'birth_year' => '',
    'accept_terms' => false
];

// Prefill invite code from link
if (!empty($_GET['code']) && empty($formData['invite_code'])) {
    $formData['invite_code'] = strtoupper(trim((string)$_GET['code']));
}
if (!empty($_GET['invite_code']) && empty($formData['invite_code'])) {
    $formData['invite_code'] = strtoupper(trim((string)$_GET['invite_code']));
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$signupHeld) {
    try {
        $auth = new Auth($db);
        
        $formData = [
            'invite_code' => strtoupper(trim($_POST['invite_code'] ?? '')),
            'full_name' => trim($_POST['full_name'] ?? ''),
            'email' => trim($_POST['email'] ?? ''),
            'accept_terms' => relatives_signup_accepted($_POST)
        ] + relatives_signup_birth_fields($_POST);
        
        $password = $_POST['password'] ?? '';
        $confirmPassword = $_POST['confirm_password'] ?? '';
        
        // Validate passwords match
        if ($password !== $confirmPassword) {
            throw new Exception('Passwords do not match');
        }
        
        // Register and join family
        $result = $auth->registerJoinFamily(
            $formData['invite_code'],
            $formData['full_name'],
            $formData['email'],
            $password,
            relatives_signup_birth_date($_POST),
            $formData['accept_terms']
        );
        
        if ($result['success']) {
            // Auto-login after registration
            $loginResult = $auth->login($formData['email'], $password);
            
            if ($loginResult['success']) {
                header('Location: ' . ($gameDestination ?? '/home/?welcome=1'), true, $gameDestination === null ? 302 : 303);
                exit;
            }
        }
        
    } catch (SignupAgeException $e) {
        relatives_signup_hold();
        $signupHeld = true;
    } catch (Exception $e) {
        $error = $e->getMessage();
    }
}

$pageTitle = 'Join Family - Relatives';
$authPage = true;
require __DIR__ . '/shared/components/public-head.php';
?>
<body class="family-public" data-family-theme>
    <?php require __DIR__ . '/shared/components/site-navigation.php'; ?>
    <div class="auth-layout">
        <?php require __DIR__ . '/shared/components/auth-aside.php'; ?>
        <main class="auth-main">
            <div class="auth-content">
                <h1>Join your family.</h1>
                <p class="auth-description">Enter the invite code your family shared with you.</p>

                <?php if ($signupHeld): ?>
                    <p class="form-error" role="alert">Relatives is for people aged <?= Auth::MINIMUM_AGE ?> and older. You can’t create an account right now.</p>
                    <div class="auth-alternatives">
                        <a class="text-link" href="/">Back to the home page</a>
                    </div>
                <?php else: ?>
                <?php if ($error): ?>
                    <p class="form-error" role="alert"><?= htmlspecialchars($error) ?></p>
                <?php endif; ?>

                <form method="post" class="auth-form">
                    <?php if ($gameRound !== null): ?>
                        <input type="hidden" name="round" value="<?= e($gameRound) ?>">
                    <?php endif; ?>
                    <div class="form-field">
                        <label for="invite_code">Invite code</label>
                        <input id="invite_code" name="invite_code" type="text" placeholder="e.g. ABC123" value="<?= htmlspecialchars($formData['invite_code']) ?>" autocapitalize="characters" spellcheck="false" maxlength="8" required>
                    </div>
                    <?php require __DIR__ . '/shared/components/register-fields.php'; ?>
                    <button type="submit" class="button button-lime auth-submit">Join family <span class="button-arrow" aria-hidden="true"></span></button>
                </form>

                <div class="auth-alternatives">
                    <a class="text-link" href="<?= e($publicSignInPath) ?>">Already have an account? Sign in</a>
                    <a class="text-link" href="/register-create.php">Create a family</a>
                </div>
                <?php endif; ?>
            </div>
        </main>
    </div>
</body>
</html>
