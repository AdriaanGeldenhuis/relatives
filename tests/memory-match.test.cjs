const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = path.join(__dirname, '../games/mahjong_solitaire/assets/js');
const sandbox = vm.createContext({});
for (const file of ['layouts.js', 'engine.js']) vm.runInContext(fs.readFileSync(path.join(source, file), 'utf8'), sandbox);
const { Round, geometry, free } = vm.runInContext('MahjongEngine', sandbox);

function randomFrom(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function followDeal(round, now = 0) {
    while (round.remaining.size) {
        const pair = round.firstMatch;
        assert.ok(pair, 'the advertised removal path has a free pair');
        assert.equal(round.pick(pair[0], now).type, 'selected');
        assert.equal(round.pick(pair[1], ++now).type, 'match');
    }
    assert.equal(round.phase, 'won');
}

test('every layout starts with a legal path that clears all its tiles', () => {
    for (const [layout, size] of [['simple', 36], ['medium', 72], ['turtle', 144]]) {
        for (let seed = 1; seed <= 18; seed++) {
            const round = new Round(layout, seed % 3 + 1, true, randomFrom(seed));
            assert.equal(round.total, size);
            followDeal(round);
            assert.equal(round.moves, size / 2);
        }
    }
});

test('a higher overlapping tile and two closed sides both prevent selection', () => {
    const tiles = [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: .5, y: .5, z: 2 },
        { id: 2, x: -1, y: .5, z: 0 },
        { id: 3, x: 1, y: .5, z: 0 }
    ];
    const rules = geometry(tiles);
    const remaining = new Set([0, 1, 2, 3]);
    assert.equal(free(0, remaining, rules), false);
    remaining.delete(1);
    assert.equal(free(0, remaining, rules), false);
    remaining.delete(2);
    assert.equal(free(0, remaining, rules), true);
});

test('the clock starts with a move, pauses and expires at the boundary', () => {
    const round = new Round('simple', 2, true, randomFrom(101));
    round.tick(10000);
    assert.equal(round.elapsed, 0);
    const [a, b] = round.firstMatch;
    round.pick(a, 10000);
    round.pause(12000);
    round.tick(40000);
    assert.equal(round.elapsed, 2000);
    round.resume(50000);
    assert.equal(round.pick(b, 50000 + round.layout.limit - 2000), null);
    assert.equal(round.phase, 'expired');
    assert.equal(round.remaining.size, round.total);
    const relaxed = new Round('simple', 1, false, randomFrom(101));
    relaxed.pick(relaxed.firstMatch[0], 0);
    relaxed.tick(1000000);
    assert.equal(relaxed.phase, 'running');
});

test('repeated hints reuse the highlighted pair and Undo restores a match', () => {
    const round = new Round('turtle', 1, true, randomFrom(5));
    assert.equal(round.hint(0), true);
    assert.equal(round.hint(10), true);
    assert.equal(round.hints, 9);
    const [a, b] = round.hinted;
    round.pick(a, 20);
    round.pick(b, 30);
    assert.equal(round.remaining.size, 142);
    assert.equal(round.undo(40), true);
    assert.equal(round.remaining.size, 144);
    assert.ok(round.available.has(a) && round.available.has(b));
    assert.equal(round.moves, 1);
});

test('shuffle can rescue a stack with only one free position without losing pieces', () => {
    const round = new Round('simple', 1, false, randomFrom(11));
    const tiles = [
        { id: 0, x: 0, y: 0, z: 0, symbol: 'circle' },
        { id: 1, x: 1, y: 0, z: 0, symbol: 'leaf' },
        { id: 2, x: 0, y: 1, z: 0, symbol: 'leaf' },
        { id: 3, x: .5, y: .5, z: 1, symbol: 'circle' }
    ];
    round.tiles = tiles;
    round.total = tiles.length;
    round.remaining = new Set(tiles.map(tile => tile.id));
    round.rules = geometry(tiles);
    round.byId = new Map(tiles.map(tile => [tile.id, tile]));
    round.solution = [];
    round.phase = 'stuck';
    round.refresh();
    assert.equal(round.available.size, 1);
    assert.equal(round.shuffle(0).restacked, true);
    assert.ok(round.tiles.every(tile => tile.z === 0));
    assert.deepEqual(tiles.map(tile => tile.symbol).sort(), ['circle', 'circle', 'leaf', 'leaf']);
    followDeal(round);
});
