<?php
declare(strict_types=1);

require_once __DIR__ . '/links.php';
require_once __DIR__ . '/../../core/session_boot.php';

$isDemo = true;
$signedIn = !empty($_SESSION['user_id']);
$backPath = $signedIn ? WHO_DID_THAT_HOME : '/';
$backLabel = $signedIn ? 'Family rounds' : 'Relatives welcome';
$heroLabel = 'Public demo';
$guess = $_GET['guess'] ?? null;
$choices = [1 => 'Mum', 2 => 'Grandpa', 3 => 'Cousin Mia'];
$guessed = is_string($guess) && in_array($guess, ['1', '2', '3'], true);
if ($guessed && !$signedIn) {
    $publicSignInPath = whoDidThatLoginPath(WHO_DID_THAT_CREATE);
}

require __DIR__ . '/page-start.php';
?>
    <section class="wdt-panel" aria-labelledby="round-question">
        <h2 class="wdt-question" id="round-question">Who tried to hatch an egg from the supermarket?</h2>
        <?php if (!$guessed): ?>
            <form class="wdt-answers" method="get" action="<?= WHO_DID_THAT_DEMO ?>#reveal" aria-labelledby="round-question">
                <?php foreach ($choices as $option => $name): ?>
                    <button type="submit" name="guess" value="<?= $option ?>" class="wdt-answer"><?= $name ?></button>
                <?php endforeach; ?>
            </form>
        <?php else: ?>
            <section class="wdt-reveal" id="reveal" tabindex="-1" aria-labelledby="reveal-title" aria-describedby="reveal-story">
                <p class="wdt-result"><?= $guess === '2' ? 'You got it!' : 'You guessed ' . $choices[(int) $guess] . '.' ?></p>
                <h3 id="reveal-title">It was Grandpa.</h3>
                <p class="wdt-story" id="reveal-story">He kept it under his pillow for three days.</p>
            </section>
            <div class="wdt-actions">
                <a class="wdt-button wdt-primary" href="<?= $signedIn ? WHO_DID_THAT_CREATE : WHO_DID_THAT_SIGNUP ?>">Make a round for your family</a>
                <?php if (!$signedIn): ?>
                    <a class="wdt-button" href="<?= $publicSignInPath ?>">Sign in</a>
                <?php endif; ?>
                <a class="wdt-text-link" href="<?= WHO_DID_THAT_DEMO ?>">Try again</a>
            </div>
        <?php endif; ?>
    </section>
</main>
<script defer src="<?= WHO_DID_THAT_HOME ?>game.js?v=<?= $scriptVersion ?>"></script>
</body>
</html>
