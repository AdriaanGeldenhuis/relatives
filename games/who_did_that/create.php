<?php
declare(strict_types=1);

require_once __DIR__ . '/links.php';
$destination = WHO_DID_THAT_CREATE;
require __DIR__ . '/private.php';

function whoDidThatText(mixed $value): string
{
    return is_string($value) && mb_check_encoding($value, 'UTF-8')
        ? (preg_replace('/\A[\p{Z}\s]+|[\p{Z}\s]+\z/u', '', $value) ?? '')
        : '';
}

function whoDidThatValidText(string $value, int $limit, bool $multiline = false): bool
{
    $disallowed = $multiline ? '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u' : '/[\p{Cc}\p{Zl}\p{Zp}]/u';
    return $value !== '' && mb_strlen($value, 'UTF-8') <= $limit && !preg_match($disallowed, $value);
}

$labels = [1 => 'A', 2 => 'B', 3 => 'C'];
$choices = [1 => '', 2 => '', 3 => ''];
$question = $story = $correct = '';
$errors = [];
$submissionKey = bin2hex(random_bytes(16));

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    whoDidThatRequireCsrf();
    $key = whoDidThatPublicId($_POST['submission_key'] ?? null);
    $submissionKey = $key ?? $submissionKey;
    $question = whoDidThatText($_POST['question'] ?? null);
    $story = whoDidThatText($_POST['story'] ?? null);
    $correct = $_POST['correct_option'] ?? '';
    $postedChoices = $_POST['choices'] ?? null;
    foreach ($labels as $number => $label) {
        $choices[$number] = whoDidThatText(is_array($postedChoices) ? ($postedChoices[$number] ?? null) : null);
    }

    if ($key === null) {
        $errors[] = 'This form expired. Check your round and try publishing again.';
    }
    if (!whoDidThatValidText($question, 180)) {
        $errors[] = 'Enter a question of up to 180 characters on one line.';
    }
    $folded = array_map(static fn(string $name): string => mb_convert_case($name, MB_CASE_FOLD, 'UTF-8'), $choices);
    if (count(array_unique($folded)) !== 3 || array_filter($choices, static fn(string $name): bool => !whoDidThatValidText($name, 40))) {
        $errors[] = 'Enter three different names or nicknames of up to 40 characters each.';
    }
    if (!in_array($correct, ['1', '2', '3'], true)) {
        $errors[] = 'Mark the person who did it.';
    }
    if (!whoDidThatValidText($story, 600, true)) {
        $errors[] = 'Enter a reveal story of up to 600 characters.';
    }

    if (!$errors) {
        try {
            $publicId = $rounds->publish($submissionKey, $question, $choices, (int) $correct, $story);
            session_write_close();
            header('Location: ' . whoDidThatRoundPath($publicId), true, 303);
            exit;
        } catch (PDOException $error) {
            error_log('Who Did That? publish could not be saved (SQLSTATE ' . $error->getCode() . ').');
            $errors[] = 'Could not publish the round. Your answers are still here. Try again.';
            http_response_code(503);
        }
    } else {
        http_response_code(422);
    }
}

$backPath = WHO_DID_THAT_HOME;
$backLabel = 'Family rounds';
$heroLabel = 'Family guessing game';
require __DIR__ . '/page-start.php';
?>
    <section class="wdt-panel" aria-labelledby="editor-title">
        <h2 class="wdt-heading" id="editor-title">Make a round</h2>
        <p class="wdt-intro">Think of a true family story. Who did it?</p>
        <?php if ($errors): ?>
            <ul class="wdt-errors" role="alert">
                <?php foreach ($errors as $error): ?>
                    <li><?= e($error) ?></li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>
        <form class="wdt-editor" method="post" action="<?= WHO_DID_THAT_CREATE ?>">
            <input type="hidden" name="csrf_token" value="<?= e($csrf) ?>">
            <input type="hidden" name="submission_key" value="<?= e($submissionKey) ?>">
            <div class="wdt-field">
                <label for="round-question">Question</label>
                <input id="round-question" name="question" value="<?= e($question) ?>" required>
                <div class="wdt-prompts" aria-label="Starter prompts">
                    <button type="button" data-wdt-prompt hidden>Who got lost on a trip they planned?</button>
                    <button type="button" data-wdt-prompt hidden>Who served dessert before dinner?</button>
                </div>
                <noscript><p class="wdt-hint">Try “Who got lost on a trip they planned?” or “Who served dessert before dinner?”</p></noscript>
            </div>

            <fieldset class="wdt-options">
                <legend>Three names or nicknames</legend>
                <p class="wdt-hint">Mark the person who did it.</p>
                <?php foreach ($labels as $number => $label): ?>
                    <div class="wdt-option">
                        <label class="wdt-option-name">
                            <span class="wdt-sr-only">Choice <?= $label ?></span>
                            <input name="choices[<?= $number ?>]" value="<?= e($choices[$number]) ?>" placeholder="Name or nickname" required>
                        </label>
                        <label class="wdt-correct">
                            <input type="radio" name="correct_option" value="<?= $number ?>"
                                   aria-label="Choice <?= $label ?> is correct" <?= $correct === (string) $number ? 'checked' : '' ?> required>
                            Correct
                        </label>
                    </div>
                <?php endforeach; ?>
            </fieldset>

            <div class="wdt-field">
                <label for="round-story">The reveal</label>
                <textarea id="round-story" name="story" rows="4" aria-describedby="round-story-hint" required><?= e($story) ?></textarea>
                <p class="wdt-hint" id="round-story-hint">Tell the short story your family sees after guessing.</p>
            </div>
            <div class="wdt-actions">
                <button class="wdt-button wdt-primary" type="submit" aria-describedby="round-alert-hint">Publish round</button>
            </div>
            <p class="wdt-hint" id="round-alert-hint">Relatives with Family Updates enabled get an alert when you publish.</p>
        </form>
    </section>
</main>
<?php require __DIR__ . '/../../shared/components/footer.php'; ?>
