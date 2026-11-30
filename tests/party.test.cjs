const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const game = path.join(__dirname, '../games/30_seconds_offline');
const engine = fs.readFileSync(path.join(game, 'assets/js/state.js'), 'utf8');
const speech = fs.readFileSync(path.join(game, 'assets/js/speech.js'), 'utf8');
const rules = vm.runInNewContext(engine + '\nPartyGame', { atob, btoa, TextEncoder, TextDecoder });
const voice = vm.runInNewContext(speech + '\nPartyVoice', { window: {} });
const source = JSON.parse(fs.readFileSync(path.join(game, 'prompts/prompts.json')));
const decks = rules.decks(source);

const teams = [
    { name: 'The Wafflers 🎉', players: ['Léa', 'Sam'] },
    { name: 'Brain Freeze', players: ['Bea', 'Jo'] }
];

function generator() {
    let seed = 2026;
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function play(match, correct, now, random = generator()) {
    assert(rules.begin(match, decks, now, random));
    for (let i = 0; i < correct; i++) assert(rules.mark(match, 'correct', now + 100 + i));
    if (correct < 5) assert(rules.finish(match, now + 1000));
    assert(rules.bank(match, now + 1200));
}

test('Chaos uses the deck without repeats until it needs a new shuffle', () => {
    const table = rules.create(teams, { deck: 'chaos', endCondition: 'rounds', maxRounds: 30 }, 0);
    const random = generator();
    const used = new Set();
    for (let turn = 0; turn < 36; turn++) {
        play(table, 0, turn * 1500, random);
        const card = table.turnHistory.at(-1).items;
        for (const { text } of card) {
            assert(decks.chaos.includes(text));
            assert(!used.has(text));
            used.add(text);
        }
    }
    play(table, 0, 36 * 1500, random);
    assert.equal(new Set(table.turnHistory.at(-1).items.map(item => item.text)).size, 5);
});

test('Party Mix always has one Chaos clue, and the Family deck uses the kids pool', () => {
    const mix = rules.create(teams, { deck: 'mix' });
    const family = rules.create(teams, { deck: 'family' });
    assert(rules.begin(mix, decks, 0, generator()));
    assert(rules.begin(family, decks, 0, generator()));
    assert.equal(mix.currentTurn.items.filter(item => decks.chaos.includes(item.text)).length, 1);
    assert(family.currentTurn.items.every(item => decks.family.includes(item.text)));
});

test('Reload preserves the active deadline, and an action at the buzzer cannot score', () => {
    const table = rules.create(teams, {}, 0);
    assert(rules.begin(table, decks, 5000, generator()));
    assert(rules.mark(table, 'correct', 34999));
    const restored = rules.hydrate(JSON.parse(JSON.stringify(table)));
    assert.equal(restored.currentTurn.deadline, 35000);
    assert(!rules.mark(restored, 'correct', 35000));
    assert.equal(restored.currentTurn.phase, 'review');
    assert.equal(restored.currentTurn.reason, 'time');
    assert.equal(restored.currentTurn.items.filter(item => item.status === 'correct').length, 1);
    assert(rules.adjust(restored, 1, 'correct'));
    assert(rules.bank(restored, 35990));
    assert(!rules.bank(restored, 36000));
    assert.equal(restored.teams[0].score, 2);
});

test('Pass, Undo and soft microphone flags leave the referee in control', () => {
    const table = rules.create(teams, {});
    assert(rules.begin(table, decks, 0, generator()));
    assert(rules.heard(table, 1));
    assert.equal(table.currentTurn.items[0].status, 'open');
    assert(rules.mark(table, 'pass', 2));
    assert(rules.focus(table, 0, 3));
    assert(rules.mark(table, 'correct', 4));
    assert(rules.undo(table, 5));
    assert.equal(table.currentTurn.items[0].status, 'pass');
    assert.equal(table.currentTurn.focusedIndex, 0);
    assert(rules.finish(table, 6));
    assert(rules.adjust(table, 0, 'strike'));
    assert(rules.bank(table, 7));
    assert.equal(table.teams[0].score, 0);
    assert.equal(table.turnHistory[0].items[0].status, 'strike');
});

test('Teams get equal turns when reaching the target, and tied teams share the win', () => {
    const table = rules.create(teams, { targetScore: 5 }, 0);
    play(table, 5, 0);
    assert.equal(table.status, 'active');
    assert.equal(rules.next(table).team.name, 'Brain Freeze');
    play(table, 5, 2000);
    assert.equal(table.status, 'completed');
    assert.equal(rules.winners(table.teams).length, 2);
    assert.equal(rules.remember(rules.remember([], table), table).length, 1);
});

test('A fixed-round match swaps the clue giver every round', () => {
    const table = rules.create(teams, { endCondition: 'rounds', maxRounds: 2 }, 0);
    const expected = ['Léa', 'Bea', 'Sam', 'Jo'];
    for (let i = 0; i < expected.length; i++) {
        assert.equal(rules.next(table).explainer, expected[i]);
        play(table, i, i * 1600);
    }
    assert.equal(table.status, 'completed');
    assert.equal(rules.winners(table.teams)[0].name, 'Brain Freeze');
});

test('Old matches keep their score, current card and elapsed time', () => {
    const table = rules.create(teams, { targetScore: 30 }, 0);
    delete table.v;
    table.teams[0].score = 7;
    table.currentTurn = {
        startedAt: new Date(1000).toISOString(), focusedIndex: 2,
        items: Array.from({ length: 5 }, (_, index) => ({ text: 'Legacy ' + index, status: index === 0 ? 'struck' : 'normal' })),
        actions: [{ index: 0, type: 'strike' }]
    };
    const restored = rules.hydrate(table);
    assert.equal(restored.teams[0].score, 7);
    assert.equal(restored.currentTurn.items[2].text, 'Legacy 2');
    assert.equal(restored.currentTurn.items[0].status, 'strike');
    assert.equal(restored.currentTurn.deadline, 31000);
    assert(rules.tick(restored, 31000));
});

test('Score snapshots support Unicode and old codes, with scores and no answers', () => {
    const table = rules.create(teams, {});
    assert(rules.begin(table, decks, 0, generator()));
    const code = rules.snapshot(table);
    assert.match(code, /^[a-zA-Z0-9_-]+$/);
    const parsed = rules.parseSnapshot(code);
    assert.equal(parsed.teams[0].name, 'The Wafflers 🎉');
    assert.equal(parsed.teams[1].score, 0);
    assert.equal(parsed.currentTurn, undefined);
    assert.equal(rules.parseSnapshot('invalid'), null);
    const oldCode = btoa(JSON.stringify({ v: 1, ti: 2, t: [{ n: 'Léa', s: 5 }, { n: 'Jo', s: 3 }] }));
    assert.equal(rules.parseSnapshot(oldCode).teams[0].name, 'Léa');
    assert.equal(rules.parseSnapshot(oldCode).turns, 2);
});

test('Voice commands require an explicit number and honor whole-word boundaries', () => {
    assert.equal(voice.interpret('Number two, please', 'Haunted toaster', false).index, 1);
    assert.equal(voice.interpret('two pieces of toast', 'Haunted toaster', false).index, undefined);
    assert.equal(voice.interpret('I found a toaster', 'Haunted toaster', false).heard, false);
    assert.equal(voice.interpret('I found a toaster', 'Haunted toaster', true).heard, true);
    assert.equal(voice.interpret('She has a scar', 'car', true).heard, false);
});
