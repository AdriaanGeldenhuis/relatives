<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

try {
    [$db, $userId, $familyId] = flashRequest('GET');
    $helper = new FlashHelper($db);
    $day = (new FlashRounds($db, $helper))->day($helper->getTodayDate(), $userId, $familyId);
    flashReply($day, $day['success'] ? 200 : 503);
} catch (Throwable $error) {
    flashFail($error);
}
