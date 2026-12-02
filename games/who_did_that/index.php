<?php
declare(strict_types=1);

require_once __DIR__ . '/links.php';
$publicId = whoDidThatPublicId($_GET['round'] ?? null);
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
$isRound = array_key_exists('round', $_GET) || $isPost;
$roundPath = $publicId === null ? WHO_DID_THAT_HOME : whoDidThatRoundPath($publicId);
$destination = $roundPath;
require __DIR__ . '/private.php';

$round = $publicId === null ? null : $rounds->find($publicId);
$isAuthor = (bool) ($round['is_author'] ?? false);
$canManageFamily = in_array($user['role'], ['owner', 'admin'], true);
$error = '';

if ($isRound && $round === null) {
    http_response_code(404);
} elseif ($isPost) {
    whoDidThatRequireCsrf();
    $action = $_POST['action'] ?? null;
    if ($action === 'guess' && !$isAuthor) {
        $option = $_POST['option'] ?? null;
        if ($round['chosen_option'] !== null || in_array($option, ['1', '2', '3'], true)) {
            if ($round['chosen_option'] === null) {
                $rounds->guess($publicId, (int) $option);
            }
            header('Location: ' . $roundPath . '#reveal', true, 303);
            exit;
        }
        http_response_code(422);
        $error = 'Choose one of the three names.';
    } elseif ($action === 'delete' && ($isAuthor || $canManageFamily)) {
        $rounds->delete($publicId, $canManageFamily);
        header('Location: ' . WHO_DID_THAT_HOME, true, 303);
        exit;
    } else {
        http_response_code(403);
        $error = 'You can’t do that on this round.';
    }
}

$familyRounds = $isRound ? [] : $rounds->recent();
$shares = [];
if ($isAuthor) {
    $guessCount = $rounds->guessCount((int) $round['id']);
    $site = rtrim(APP_URL, '/');
    $shares[] = ['Share round', 'For relatives who already have an account in this family.', $site . $roundPath];
    $invite = $db->prepare('SELECT invite_code FROM families WHERE id = ?');
    $invite->execute([$user['family_id']]);
    $code = $invite->fetchColumn();
    if ($code) {
        $invitePath = '/register-join.php?' . http_build_query(['code' => $code, 'round' => $publicId], '', '&', PHP_QUERY_RFC3986);
        $shares[] = ['Invite and play', 'For relatives who still need to join your family.', $site . $invitePath];
    }
}

$backPath = $isRound ? WHO_DID_THAT_HOME : '/games/';
$backLabel = $isRound ? 'Family rounds' : 'Family Arcade';
$heroLabel = 'Family guessing game';
require __DIR__ . '/page-start.php';
?>
<?php if (!$isRound): ?>
    <?php
    $playableRounds = array_filter($familyRounds, static fn(array $listed): bool => !$listed['is_author'] && !$listed['has_guessed']);
    $playableCount = count($playableRounds);
    $showPlayable = ($_GET['show'] ?? null) === 'play';
    $visibleRounds = $showPlayable ? $playableRounds : $familyRounds;
    ?>
    <section class="wdt-panel" aria-labelledby="rounds-title">
        <div class="wdt-list-heading">
            <div>
                <h2 class="wdt-heading" id="rounds-title">Family rounds</h2>
                <p class="wdt-intro">
                    <?php if ($playableCount > 0): ?>
                        <?= $playableCount ?> <?= $playableCount === 1 ? 'round' : 'rounds' ?> ready to play.
                    <?php elseif ($familyRounds): ?>
                        You’re caught up.
                    <?php else: ?>
                        Think of a true family story and see who remembers it.
                    <?php endif; ?>
                </p>
            </div>
            <a class="wdt-button wdt-primary" href="<?= WHO_DID_THAT_CREATE ?>">Make a round</a>
        </div>
        <?php if ($familyRounds && ($showPlayable || ($playableCount > 0 && $playableCount < count($familyRounds)))): ?>
            <nav class="wdt-round-filters" aria-label="Filter family rounds">
                <a class="wdt-button" href="<?= WHO_DID_THAT_HOME ?>"<?= $showPlayable ? '' : ' aria-current="page"' ?>>All rounds</a>
                <a class="wdt-button" href="<?= WHO_DID_THAT_HOME ?>?show=play"<?= $showPlayable ? ' aria-current="page"' : '' ?>>Ready to play</a>
            </nav>
        <?php endif; ?>
        <?php if ($visibleRounds): ?>
            <ul class="wdt-round-list">
                <?php foreach ($visibleRounds as $listed): ?>
                    <?php
                    $status = $listed['is_author'] ? 'created' : ($listed['has_guessed'] ? 'answered' : 'play');
                    $date = new DateTimeImmutable($listed['created_at']);
                    ?>
                    <li>
                        <a class="wdt-round-link" href="<?= whoDidThatRoundPath($listed['public_id']) ?>">
                            <div>
                                <strong><?= e($listed['question']) ?></strong>
                                <time datetime="<?= $date->format(DATE_ATOM) ?>"><?= $date->format('j M Y') ?></time>
                            </div>
                            <span class="wdt-status" data-status="<?= $status ?>">
                                <?= ['created' => 'You created', 'answered' => 'Answered', 'play' => 'Ready to play'][$status] ?>
                            </span>
                        </a>
                    </li>
                <?php endforeach; ?>
            </ul>
        <?php elseif (!$familyRounds): ?>
            <div class="wdt-actions"><a class="wdt-text-link" href="<?= WHO_DID_THAT_DEMO ?>">Try the sample round</a></div>
        <?php endif; ?>
    </section>
<?php elseif ($round === null): ?>
    <section class="wdt-panel" aria-labelledby="round-unavailable">
        <h2 class="wdt-heading" id="round-unavailable">This round is unavailable.</h2>
        <div class="wdt-actions"><a class="wdt-button" href="<?= WHO_DID_THAT_HOME ?>">See family rounds</a></div>
    </section>
<?php else: ?>
    <?php $choices = [1 => $round['choice_1'], 2 => $round['choice_2'], 3 => $round['choice_3']]; ?>
    <section class="wdt-panel" aria-labelledby="round-question">
        <h2 class="wdt-question" id="round-question"><?= e($round['question']) ?></h2>
        <?php if ($error !== ''): ?>
            <p class="wdt-errors" role="alert"><?= e($error) ?></p>
        <?php endif; ?>
        <?php if ($isAuthor): ?>
            <p class="wdt-intro"><?= $guessCount ?> <?= $guessCount === 1 ? 'relative has' : 'relatives have' ?> guessed.</p>
            <div class="wdt-shares">
                <?php foreach ($shares as $index => [$label, $description, $url]): ?>
                    <details class="wdt-share" data-wdt-share>
                        <summary class="wdt-button<?= $index === 0 ? ' wdt-primary' : '' ?>">
                            <?= $label ?>
                            <span class="wdt-disclosure" aria-hidden="true"></span>
                        </summary>
                        <div class="wdt-share-content">
                            <p><?= $description ?></p>
                            <label class="wdt-field">Link
                                <input type="url" value="<?= e($url) ?>" readonly data-wdt-url>
                            </label>
                            <div class="wdt-actions">
                                <button class="wdt-button" type="button" data-wdt-native hidden>Share with apps</button>
                                <button class="wdt-button" type="button" data-wdt-copy hidden>Copy link</button>
                            </div>
                            <p class="wdt-share-status" data-wdt-status role="status"></p>
                        </div>
                    </details>
                <?php endforeach; ?>
            </div>
            <ul class="wdt-options-preview" aria-label="Published choices">
                <?php foreach ($choices as $name): ?><li><?= e($name) ?></li><?php endforeach; ?>
            </ul>
        <?php endif; ?>

        <?php if ($round['correct_option'] !== null): ?>
            <?php $right = (int) $round['correct_option']; ?>
            <section class="wdt-reveal" id="reveal" tabindex="-1" aria-labelledby="reveal-title" aria-describedby="reveal-story">
                <?php if ($isAuthor): ?>
                    <p class="wdt-result">Your reveal</p>
                <?php else: ?>
                    <?php $chosen = (int) $round['chosen_option']; ?>
                    <p class="wdt-result"><?= $chosen === $right ? 'You got it!' : 'You guessed ' . e($choices[$chosen]) . '.' ?></p>
                <?php endif; ?>
                <h3 id="reveal-title">It was <?= e($choices[$right]) ?>.</h3>
                <p class="wdt-story" id="reveal-story"><?= e($round['story']) ?></p>
            </section>
            <div class="wdt-actions">
                <a class="wdt-button wdt-primary" href="<?= WHO_DID_THAT_CREATE ?>">Make the next round</a>
                <a class="wdt-button" href="<?= WHO_DID_THAT_HOME ?>">See family rounds</a>
            </div>
        <?php else: ?>
            <form class="wdt-answers" method="post" action="<?= e($roundPath) ?>" aria-labelledby="round-question">
                <input type="hidden" name="csrf_token" value="<?= e($csrf) ?>">
                <input type="hidden" name="action" value="guess">
                <?php foreach ($choices as $option => $name): ?>
                    <button type="submit" name="option" value="<?= $option ?>" class="wdt-answer"><?= e($name) ?></button>
                <?php endforeach; ?>
            </form>
        <?php endif; ?>
        <?php if ($isAuthor || $canManageFamily): ?>
            <details class="wdt-delete">
                <summary>Delete round</summary>
                <form method="post" action="<?= e($roundPath) ?>">
                    <p>Delete this round and its guesses?</p>
                    <input type="hidden" name="csrf_token" value="<?= e($csrf) ?>">
                    <button class="wdt-button wdt-danger" type="submit" name="action" value="delete">Delete round</button>
                </form>
            </details>
        <?php endif; ?>
    </section>
<?php endif; ?>
</main>
<?php require __DIR__ . '/../../shared/components/footer.php'; ?>
