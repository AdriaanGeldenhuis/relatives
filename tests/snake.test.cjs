const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    Run, COLUMNS, ROWS, CLASSIC_PACE, MODES, STAGES, STAGE_GOAL, STAGE_POINTS, POINTS_PER_FRUIT, BONUS_POINTS, FRUIT_KINDS,
    dailyDate, dailyRandom, swipeDirection
} = require('../games/snake/assets/js/engine.js');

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

test('a golden fruit appears on schedule, scores fifty without growing and expires', () => {
    const run = new Run('classic', () => .5, () => 0);
    assert.equal(run.nextBonusAt, 4);
    for (let i = 0; i < 4; i++) {
        run.fruit = { x: run.segments[0].x + 1, y: run.segments[0].y };
        assert.equal(run.step(), 'fruit');
    }
    assert.ok(run.bonus, 'golden fruit spawned after the fourth fruit');
    assert.equal(run.bonus.ttl, run.bonus.life);
    assert.ok(Math.abs(run.bonus.x - run.segments[0].x) + Math.abs(run.bonus.y - run.segments[0].y) >= 5);
    assert.ok(!(run.bonus.x === run.fruit.x && run.bonus.y === run.fruit.y));

    const length = run.segments.length;
    const score = run.score;
    const { x: bx, y: by } = run.bonus;
    run.segments = [{ x: bx, y: by + 1 }, { x: bx, y: by + 2 }, { x: bx, y: by + 3 }];
    run.direction = 'up';
    run.fruit = { x: 20, y: 12 };
    assert.equal(run.step(), 'bonus');
    assert.equal(run.score, score + BONUS_POINTS);
    assert.equal(run.segments.length, 3);
    assert.ok(length > 3);
    assert.equal(run.bonus, null);

    run.bonus = { x: 0, y: ROWS - 1, ttl: 2, life: 2 };
    run.segments = [{ x: 10, y: 5 }, { x: 9, y: 5 }, { x: 8, y: 5 }];
    assert.equal(run.step(), 'move');
    assert.equal(run.bonus.ttl, 1);
    assert.equal(run.step(), 'move');
    assert.equal(run.bonus, null);
});

test('pace follows fruit eaten, so golden fruit points do not speed the snake up', () => {
    const run = new Run('classic');
    run.score = 500;
    assert.equal(run.delay, CLASSIC_PACE);
    run.eaten = 6;
    assert.equal(run.delay, CLASSIC_PACE - 10);
    run.eaten = 1000;
    assert.equal(run.delay, 65);
    assert.equal(new Run('zen').delay, MODES.zen.pace);
});

test('new fruit never lands on a wall, the snake or the golden fruit and carries a kind', () => {
    const run = new Run('adventure');
    for (let i = 0; i < 200; i++) {
        const fruit = run.spawnFruit();
        assert.ok(FRUIT_KINDS.includes(fruit.kind));
        assert.ok(!run.walls.has(fruit.y * COLUMNS + fruit.x));
        assert.ok(!run.segments.some(({ x, y }) => x === fruit.x && y === fruit.y));
    }
    run.bonus = { x: 1, y: 1, ttl: 9, life: 9 };
    for (let i = 0; i < 200; i++) {
        const fruit = run.spawnFruit();
        assert.ok(!(fruit.x === 1 && fruit.y === 1));
    }
});

test('every Adventure stage is connected, keeps the start lane open and is cleared by ten fruit', () => {
    assert.equal(STAGES.length, 8);
    for (const [index, stage] of STAGES.entries()) {
        assert.equal(stage.map.length, ROWS, stage.name);
        stage.map.forEach(row => assert.equal(row.length, COLUMNS, stage.name));
        const open = (x, y) => stage.map[y][x] !== '#';
        for (let x = 4; x <= 15; x++) assert.ok(open(x, 8), stage.name + ' start lane');

        const seen = new Set(['8,8']);
        const queue = [[8, 8]];
        while (queue.length) {
            const [x, y] = queue.pop();
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = (x + dx + COLUMNS) % COLUMNS;
                const ny = (y + dy + ROWS) % ROWS;
                if (open(nx, ny) && !seen.has(nx + ',' + ny)) {
                    seen.add(nx + ',' + ny);
                    queue.push([nx, ny]);
                }
            }
        }
        const total = stage.map.join('').split('').filter(tile => tile !== '#').length;
        assert.equal(seen.size, total, stage.name + ' is connected');

        const run = new Run('adventure');
        while (run.stage < index + 1) run.nextStage();
        assert.equal(run.stageName, stage.name);
        assert.ok(run.fruit && !run.walls.has(run.fruit.y * COLUMNS + run.fruit.x));
    }

    const run = new Run('adventure');
    for (let i = 1; i <= STAGE_GOAL; i++) {
        run.fruit = { x: run.segments[0].x + 1, y: run.segments[0].y };
        run.bonus = null;
        assert.equal(run.step(), i === STAGE_GOAL ? 'stage' : 'fruit');
    }
    assert.equal(run.score, STAGE_GOAL * POINTS_PER_FRUIT + STAGE_POINTS);
    assert.equal(run.nextStage(), true);
    assert.equal(run.stage, 2);
    assert.equal(run.segments.length, 3);
    assert.equal(run.delay, MODES.adventure.pace - 8);
    run.stage = STAGES.length;
    assert.equal(run.nextStage(), false);
});

test('Adventure walls end a run and open edges wrap through the portals', () => {
    const run = new Run('adventure');
    run.nextStage();
    run.segments = [{ x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }];
    run.direction = 'left';
    assert.equal(run.step(), 'wall');
    assert.deepEqual(run.collision, { x: 0, y: 3 });

    run.segments = [{ x: 0, y: 7 }, { x: 1, y: 7 }, { x: 2, y: 7 }];
    run.collision = null;
    assert.equal(run.step(), 'move');
    assert.deepEqual(run.segments[0], { x: COLUMNS - 1, y: 7 });
});

test('the Daily Sprint golden fruit schedule repeats for the same day', () => {
    const date = '2026-12-06';
    const make = () => new Run('sprint', dailyRandom(date), dailyRandom(date + ':bonus'));
    assert.equal(make().nextBonusAt, make().nextBonusAt);
    assert.deepEqual(make().fruit, make().fruit);
});
