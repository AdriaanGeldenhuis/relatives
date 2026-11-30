const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Run, COLUMNS, ROWS, CLASSIC_PACE, MODES, dailyDate, dailyRandom, swipeDirection } =
    require('../games/snake/assets/js/engine.js');

test('buffers two perpendicular turns and discards reversals, repeats and overflow', () => {
    const run = new Run('classic');
    assert.equal(run.turn('left'), false);
    assert.equal(run.turn('up'), true);
    assert.equal(run.turn('down'), false);
    assert.equal(run.turn('up'), false);
    assert.equal(run.turn('left'), true);
    assert.equal(run.turn('down'), false);

    assert.equal(run.step(), 'move');
    assert.deepEqual(run.segments[0], { x: 8, y: 7 });
    assert.equal(run.step(), 'move');
    assert.deepEqual(run.segments[0], { x: 7, y: 7 });
});

test('can enter an outgoing tail cell but still collides with the rest of the body', () => {
    const run = new Run('classic');
    const loop = [{ x: 4, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 5 }, { x: 4, y: 5 }];
    run.segments = loop;
    run.turn('down');
    assert.equal(run.step(), 'move');
    assert.deepEqual(run.segments[0], { x: 4, y: 5 });

    run.direction = 'right';
    run.segments = [...loop, { x: 5, y: 5 }];
    run.turn('down');
    assert.equal(run.step(), 'body');
    assert.deepEqual(run.collision, { x: 4, y: 5 });
});

test('Classic walls end a run and Zen wraps horizontally and vertically', () => {
    const wall = new Run('classic');
    wall.segments = [{ x: COLUMNS - 1, y: 0 }, { x: COLUMNS - 2, y: 0 }, { x: COLUMNS - 3, y: 0 }];
    assert.equal(wall.step(), 'wall');

    const zen = new Run('zen');
    zen.segments = [...wall.segments];
    assert.equal(zen.step(), 'move');
    assert.deepEqual(zen.segments[0], { x: 0, y: 0 });
    zen.turn('up');
    assert.equal(zen.step(), 'move');
    assert.deepEqual(zen.segments[0], { x: 0, y: ROWS - 1 });
});

test('a Classic fruit grows the snake, scores ten and increases the pace every three', () => {
    const run = new Run('classic', () => .75);
    for (let i = 1; i <= 3; i++) {
        run.fruit = { x: run.segments[0].x + 1, y: run.segments[0].y };
        assert.equal(run.step(), 'fruit');
        assert.equal(run.score, i * 10);
        assert.equal(run.segments.length, 3 + i);
        assert.equal(run.delay, i === 3 ? CLASSIC_PACE - 5 : CLASSIC_PACE);
        assert.ok(!run.segments.some(({ x, y }) => x === run.fruit.x && y === run.fruit.y));
    }
});

test('the final open tile can be eaten and completes the arena', () => {
    const run = new Run('classic');
    const head = { x: COLUMNS - 2, y: ROWS - 1 };
    run.fruit = { x: COLUMNS - 1, y: ROWS - 1 };
    run.segments = [head];
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLUMNS; x++) {
            if ((x === head.x && y === head.y) || (x === run.fruit.x && y === run.fruit.y)) continue;
            run.segments.push({ x, y });
        }
    }

    assert.equal(run.spawnFruit().x, run.fruit.x);
    assert.equal(run.step(), 'win');
    assert.equal(run.segments.length, COLUMNS * ROWS);
    assert.equal(run.fruit, null);
});

test('Daily Sprint resets at Johannesburg midnight and retries share the same opening', () => {
    const before = dailyDate(Date.parse('2026-11-29T21:59:59Z'));
    const after = dailyDate(Date.parse('2026-11-29T22:00:00Z'));
    assert.equal(before, '2026-11-29');
    assert.equal(after, '2026-11-30');
    assert.equal(MODES.sprint.duration, 60_000);

    const first = new Run('sprint', dailyRandom(before));
    const retry = new Run('sprint', dailyRandom(before));
    assert.deepEqual(first.fruit, retry.fruit);
    const nextCourse = dailyRandom(after);
    const sameCourse = dailyRandom(before);
    assert.notDeepEqual(Array.from({ length: 6 }, nextCourse), Array.from({ length: 6 }, sameCourse));
});

test('Sprint advances to a safe target if the seeded tile is occupied', () => {
    const fresh = () => new Run('sprint', dailyRandom('2026-11-29'));
    const first = fresh();
    const nextFruit = first.spawnFruit();
    const rerouted = fresh();
    rerouted.segments.push(nextFruit);

    const target = rerouted.spawnFruit();
    assert.notDeepEqual(target, nextFruit);
    assert.ok(target && !rerouted.segments.some(({ x, y }) => x === target.x && y === target.y));
});

test('swipes wait out small diagonals and accept decisive changes of direction', () => {
    assert.equal(swipeDirection(-4, 6, 10), null);
    assert.equal(swipeDirection(12, 13, 10), null);
    assert.equal(swipeDirection(-16, 5, 10), 'left');
    assert.equal(swipeDirection(4, 14, 10), 'down');
    assert.equal(swipeDirection(22, 21, 10), 'right');
});
