<?php
declare(strict_types=1);

require_once __DIR__ . '/../api/games/flash/FlashHelper.php';

$helper = (new ReflectionClass(FlashHelper::class))->newInstanceWithoutConstructor();
foreach ([
    ['0', [0], 'number', 'correct'],
    ['−01.500', ['-1.5'], 'number', 'correct'],
    ['-15', ['-1.5'], 'number', 'incorrect'],
    ['1996', ['1995'], 'number', 'incorrect'],
    ['forty-two', ['forty two'], 'number', 'correct'],
    ['Apollo 13', ['Apollo 11'], 'phrase', 'incorrect'],
    ['Jupiterr', ['Jupiter'], 'single_word', 'correct'],
    ['red', ['bed'], 'single_word', 'incorrect'],
] as [$answer, $valid, $type, $expected]) {
    $grade = $helper->validateAnswer($answer, $valid, ['allow_synonyms' => false], $type);
    if ($grade['verdict'] !== $expected) {
        throw new RuntimeException("Unexpected grade for {$answer}.");
    }
}
if ($helper->calculateScore('correct', 6000)['score'] !== 116 ||
    $helper->calculateScore('correct', 30000)['speed_bonus'] !== 0) {
    throw new RuntimeException('Unexpected speed bonus.');
}
echo "Flash’s ranked grading and score checks passed.\n";
