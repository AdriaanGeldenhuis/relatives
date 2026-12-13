<div class="registration-row">
    <div class="form-field">
        <label for="full_name">Your full name</label>
        <input id="full_name" name="full_name" type="text" autocomplete="name" value="<?= htmlspecialchars($formData['full_name']) ?>" required>
    </div>
    <div class="form-field">
        <label for="email">Email address</label>
        <input id="email" name="email" type="email" autocomplete="email" value="<?= htmlspecialchars($formData['email']) ?>" required>
    </div>
</div>
<?php
// Date of birth: checked on the server at sign-up and never stored.
$birthDay = (string) ($formData['birth_day'] ?? '');
$birthMonth = (string) ($formData['birth_month'] ?? '');
$birthYear = (string) ($formData['birth_year'] ?? '');
$birthMonths = [1 => 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
$birthThisYear = (int) date('Y');
?>
<fieldset class="form-field birth-field" aria-describedby="birth-hint">
    <legend>Date of birth</legend>
    <div class="birth-row">
        <select name="birth_day" aria-label="Day of birth" autocomplete="bday-day" required>
            <option value="">Day</option>
            <?php for ($day = 1; $day <= 31; $day++): ?>
                <option value="<?= $day ?>"<?= $birthDay === (string) $day ? ' selected' : '' ?>><?= $day ?></option>
            <?php endfor; ?>
        </select>
        <select name="birth_month" aria-label="Month of birth" autocomplete="bday-month" required>
            <option value="">Month</option>
            <?php foreach ($birthMonths as $number => $label): ?>
                <option value="<?= $number ?>"<?= $birthMonth === (string) $number ? ' selected' : '' ?>><?= $label ?></option>
            <?php endforeach; ?>
        </select>
        <select name="birth_year" aria-label="Year of birth" autocomplete="bday-year" required>
            <option value="">Year</option>
            <?php for ($year = $birthThisYear; $year >= $birthThisYear - 120; $year--): ?>
                <option value="<?= $year ?>"<?= $birthYear === (string) $year ? ' selected' : '' ?>><?= $year ?></option>
            <?php endfor; ?>
        </select>
    </div>
    <small class="form-hint" id="birth-hint">Used once to confirm your age. We don’t keep it.</small>
</fieldset>
<?php require __DIR__ . '/password-fields.php'; ?>
<label class="form-consent">
    <input type="checkbox" name="accept_terms" value="1"<?= !empty($formData['accept_terms']) ? ' checked' : '' ?> required>
    <span>I agree to the <a class="text-link" href="/legal/" target="_blank" rel="noopener">Terms of Service</a> and have read the <a class="text-link" href="/legal/privacy.php" target="_blank" rel="noopener">Privacy Policy</a>.</span>
</label>
