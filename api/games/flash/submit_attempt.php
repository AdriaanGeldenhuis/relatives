<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

try {
    $received = (int) floor(($_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true)) * 1000);
    [$db, $userId, $familyId, $input] = flashRequest('POST');
    $date = $input['challenge_date'] ?? null;
    $answer = $input['answer_text'] ?? null;
    $helper = new FlashHelper($db);
    $today = $helper->getTodayDate();
    if (!is_string($date) || !in_array($date, [$today, (new DateTimeImmutable($today))->modify('-1 day')->format('Y-m-d')], true) ||
        !is_string($answer) || mb_strlen($answer) > 200) {
        flashReply(['success' => false, 'error' => 'That round or answer is invalid. Return to today’s challenge.'], 400);
    }
    $day = (new FlashRounds($db, $helper))->finish($date, $userId, $familyId, trim($answer), $received);
    flashReply($day, $day['success'] ? 200 : 409);
} catch (Throwable $error) {
    flashFail($error);
}
