const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const js = path.join(__dirname, '../games/flash_challenge/assets/js');
const load = (file, expression) => vm.runInNewContext(fs.readFileSync(path.join(js, file), 'utf8') + '\n' + expression);
const Flash = load('model.js', 'FlashModel');
const deck = load('practice.js', 'FlashPractice');

test('the complete thirty seconds stay open for editing', () => {
    const round = new Flash.Round({}, 'daily', 31000, '');
    assert(round.draft('First draft', 28000));
    assert.equal(round.remaining(28500), 2500);
    assert(round.draft('Corrected answer', 30999));
    assert(!round.draft('Late input', 31000));
    const result = round.finish(31000);
    assert.equal(result.elapsed, 30000);
    assert.equal(result.answer, 'Corrected answer');
    assert.equal(round.finish(31015), null);
});

test('practice scores a valid answer and a speed bonus without a server', () => {
    const card = { answer_type: 'phrase', answers: ['Indian Ocean', 'The Indian Ocean'] };
    const accepted = Flash.practiceGrade(card, 'the Indian-ocean', 6000);
    assert.equal(accepted.verdict, 'correct');
    assert.equal(accepted.base_score, 100);
    assert.equal(accepted.speed_bonus, 16);
    assert.equal(accepted.score, 116);
    assert.equal(Flash.practiceGrade(card, '', 30000).timed_out, true);
});

test('practice keeps different numbers distinct, and punctuation can itself be an answer', () => {
    const card = { answer_type: 'number', answers: ['-1.5'] };
    assert.equal(Flash.practiceGrade(card, '−01.500', 1000).verdict, 'correct');
    assert.equal(Flash.practiceGrade(card, '-15', 1000).verdict, 'incorrect');
    assert.equal(Flash.practiceGrade(card, '1.5', 1000).verdict, 'incorrect');
    const punctuation = { answer_type: 'single_word', answers: ['?'] };
    assert.equal(Flash.practiceGrade(punctuation, '?', 1000).verdict, 'correct');
    assert.equal(Flash.practiceGrade(punctuation, '!', 1000).verdict, 'incorrect');
});

test('the practice deck has unique, playable questions with accepted answers', () => {
    assert.equal(new Set(deck.map(card => card.question)).size, 40);
    for (const card of deck) {
        assert(card.format_hint);
        assert(card.answers.every(answer => Flash.practiceGrade(card, answer, 12000).verdict === 'correct'));
    }
});
