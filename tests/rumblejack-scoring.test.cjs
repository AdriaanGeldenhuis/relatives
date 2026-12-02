'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const scoring = require('../games/rumblejack/js/scoring.js');
const { playCourse } = require('./rumblejack-autopilot.cjs');
const stagesFile = JSON.parse(fs.readFileSync(path.join(root, 'games/rumblejack/stages.json'), 'utf8'));
const { STAGES, runScore, stageIdFor } = scoring;

// levels.js replaces globalThis.Rumblejack, so the shipped courses and engine
// run in a context of their own.
function shippedGame() {
    const context = vm.createContext({});
    for (const file of ['levels.js', 'engine.js']) {
        vm.runInContext(fs.readFileSync(path.join(root, 'games/rumblejack/js', file), 'utf8'), context, { filename: file });
    }
    return context.Rumblejack;
}

const game = shippedGame();

function shippedCourses() {
    return Array.from(game.courses, (course) => ({
        id: course.id,
        stage: course.stage,
        seeds: course.seeds.length,
        gems: course.gems.length,
    }));
}

// The golden Big Devil replay (tests/rumblejack-autopilot.cjs) of each
// course, in whole milliseconds, plus the Little Devil one.
const GOLDEN = new Map(game.courses.map((course) => {
    const big = playCourse(game, course, { maxSeconds: 120 });
    const little = playCourse(game, course, { maxSeconds: 160, mode: 'little' });
    return [stageIdFor(course), { course, big, little, ms: Math.round(big.time * 1000) }];
}));

test('scoring.js is exported for node and attached to the game namespace', () => {
    assert.equal(globalThis.Rumblejack.scoring, scoring);
    assert.equal(typeof runScore, 'function');
    assert.equal(typeof stageIdFor, 'function');
    assert.equal(scoring.MAX_RUN_SCORE, 2000);
});

test('stages.json and scoring.js hold the same stage table', () => {
    assert.equal(stagesFile.version, 1);
    const fromFile = Object.fromEntries(stagesFile.stages.map(({ id, ...stage }) => [id, stage]));
    assert.deepEqual(Object.keys(fromFile), Object.keys(STAGES));
    assert.deepEqual(fromFile, { ...STAGES });
    assert.ok(Object.isFrozen(STAGES) && Object.values(STAGES).every(Object.isFrozen), 'the stage table cannot be changed at runtime');
});

test('every shipped course has a permanent stage with its real seed and gem counts', () => {
    const courses = shippedCourses();
    const ids = ['fernfall-1', 'emberglass-1', 'cloudcap-1', 'fernfall-2', 'emberglass-2', 'cloudcap-2'];
    assert.deepEqual(courses.map((course) => stageIdFor(course)), ids);
    assert.deepEqual(Object.keys(STAGES), ids, 'one stage per course, in course order');
    // The map's worlds list the same stages, world by world, act by act.
    const worlds = Array.from(game.worlds, (world) => ({ id: world.id, stages: Array.from(world.stages, ({ id, act }) => [id, act]) }));
    courses.forEach((course, index) => {
        const id = stageIdFor(course);
        const stage = STAGES[id];
        assert.ok(stage, `${id} has no stage entry`);
        assert.equal(stage.maxSeeds, course.seeds, `${id} seed count`);
        assert.equal(stage.gems, course.gems, `${id} gem count`);
        assert.equal(stage.world, index % 3 + 1, `${id} world`);
        assert.equal(stage.act, Math.floor(index / 3) + 1, `${id} act`);
        assert.deepEqual(worlds[stage.world - 1].stages[stage.act - 1], [id, stage.act], `${id} on the map`);
        assert.ok(stage.gems > 0 && stage.maxSeeds > 0 && stage.minMs < stage.parMs);
    });
    assert.deepEqual(courses.map(({ gems }) => gems), [3, 3, 3, 3, 3, 3]);
    assert.ok(courses.every(({ seeds }) => seeds >= 450), 'every course is full of seeds');
});

test('par is 1.3x the golden replay and the minimum time is 90% of a flat-out run to the line', () => {
    assert.deepEqual([...GOLDEN.keys()], Object.keys(STAGES));
    for (const [stageId, { course, big, little, ms }] of GOLDEN) {
        const stage = STAGES[stageId];
        assert.ok(big.finished && big.respawns === 0, `${stageId}: the golden replay must finish cleanly`);
        assert.ok(little.finished && little.respawns === 0, `${stageId}: the Little Devil replay must finish cleanly`);
        assert.equal(stage.parMs, Math.round(1.3 * ms / 500) * 500, `${stageId} par (golden clear ${ms} ms)`);
        // Nobody covers start to finish faster than at MAX_SPEED all the way.
        const start = game.createRun(course).player.x;
        const flatOut = (course.finish - start) / game.MAX_SPEED * 1000;
        assert.equal(stage.minMs, Math.floor(Math.floor(0.9 * flatOut) / 100) * 100, `${stageId} minimum`);
        assert.ok(ms > stage.minMs && ms < stage.parMs, `${stageId}: the golden clear (${ms} ms) is neither flagged nor over par`);
        assert.ok(little.time * 1000 > stage.minMs, `${stageId}: a Little Devil clear is never flagged as too fast`);
    }
});

test('stageIdFor prefers an explicit stage and falls back to the first act', () => {
    assert.equal(stageIdFor({ id: 'fernfall' }), 'fernfall-1');
    assert.equal(stageIdFor({ id: 'cloudcap', stage: 'cloudcap-2' }), 'cloudcap-2');
    assert.equal(stageIdFor({ id: 'emberglass', stage: '' }), 'emberglass-1');
});

test('run score edge cases', () => {
    const { parMs, maxSeeds, gems } = STAGES['fernfall-1'];
    // A bare clear at twice par or slower earns only the 600 clear points.
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs), 600);
    assert.equal(runScore('fernfall-1', 0, 0, 10 * 60 * 1000), 600);
    // At or under par the time points are full.
    assert.equal(runScore('fernfall-1', 0, 0, parMs), 1050);
    assert.equal(runScore('fernfall-1', 0, 0, 1), 1050);
    // Everything collected at par is the 2000 cap.
    assert.equal(runScore('fernfall-1', maxSeeds, gems, parMs), 2000);
    const cloudcap = STAGES['cloudcap-1'];
    assert.equal(runScore('cloudcap-1', cloudcap.maxSeeds, cloudcap.gems, cloudcap.parMs - 1000), 2000);
    // A slow clear with everything collected keeps the seed and gem points.
    assert.equal(runScore('fernfall-1', maxSeeds, gems, 2 * parMs), 1550);
    assert.equal(runScore('fernfall-1', maxSeeds, gems, Number.MAX_SAFE_INTEGER), 1550);
    // Halfway on every part (gems are counted in thirds): 600 + 250 + 150 + 225.
    assert.equal(maxSeeds % 2, 0);
    assert.equal(runScore('fernfall-1', maxSeeds / 2, 1, 1.5 * parMs), 1225);
    // Over-cap counts are clamped, never worth more than a full collection.
    assert.equal(runScore('fernfall-1', 9999, 99, parMs), 2000);
    assert.equal(runScore('fernfall-1', 9999, 99, 2 * parMs), 1550);
    const ember = STAGES['emberglass-1'];
    assert.equal(runScore('emberglass-1', ember.maxSeeds + 1, ember.gems + 1, 1.8 * ember.parMs),
        runScore('emberglass-1', ember.maxSeeds, ember.gems, 1.8 * ember.parMs));
    assert.equal(runScore('fernfall-1', -5, -1, 2 * parMs), 600);
    // Rounding matches Math.round on each part.
    assert.equal(runScore('fernfall-1', 1, 0, 2 * parMs), 600 + Math.round(500 / maxSeeds));
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs - 1), 600);
    const half = Math.ceil(parMs / 900);
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs - half), 601, 'just over half a time point rounds up');
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs - half + 1), 600, 'just under half a time point rounds down');
    // Unknown stages and unusable times.
    assert.equal(runScore('fernfall-9', maxSeeds, 3, 1000), 0);
    assert.equal(runScore('__proto__', 1, 1, 1000), 0);
    assert.equal(runScore('fernfall-1', 0, 0, NaN), 600);
    assert.equal(runScore('fernfall-1', NaN, NaN, 2 * parMs), 600);
});

test('every run score is a whole number from 600 to 2000', () => {
    for (const [stageId, stage] of Object.entries(STAGES)) {
        for (let seeds = 0; seeds <= stage.maxSeeds; seeds += 13) {
            for (let found = 0; found <= stage.gems; found++) {
                for (let time = 0; time <= 2.5 * stage.parMs; time += 1777) {
                    const score = runScore(stageId, seeds, found, time);
                    assert.ok(Number.isInteger(score) && score >= 600 && score <= 2000, `${stageId} ${seeds} ${found} ${time}: ${score}`);
                }
            }
        }
    }
});

function parityCases() {
    // Each stage's boundaries: full, one short, one over, half, the minimum.
    const edges = Object.entries(STAGES).flatMap(([stageId, { maxSeeds, gems, parMs, minMs }]) => [
        [stageId, maxSeeds, gems, parMs], [stageId, maxSeeds - 1, gems - 1, parMs - 1], [stageId, maxSeeds + 1, gems + 1, parMs + 1],
        [stageId, Math.floor(maxSeeds / 2), 1, Math.round(1.5 * parMs)], [stageId, Math.ceil(maxSeeds / 2), 2, 2 * parMs - 1],
        [stageId, 1, 0, 2 * parMs], [stageId, 0, 0, 2 * parMs - Math.ceil(parMs / 900)], [stageId, maxSeeds, gems, minMs - 1],
        [stageId, 2, 3, minMs],
    ]);
    const cases = [
        ...edges,
        ['fernfall-1', 0, 0, 0], ['fernfall-1', 114, 3, 14000], ['fernfall-1', 57, 1, 21000],
        ['fernfall-1', 1, 0, 28000], ['fernfall-1', 113, 2, 13999], ['fernfall-1', 52, 2, 12170],
        ['fernfall-1', 9999, 99, 1], ['fernfall-1', -3, -1, 27999], ['fernfall-1', 115, 4, 27984],
        ['fernfall-1', 38, 1, 6499], ['emberglass-1', 0, 0, 31000], ['emberglass-1', 146, 3, 15500],
        ['emberglass-1', 82, 1, 13680], ['emberglass-1', 73, 2, 23250], ['emberglass-1', 145, 3, 30999],
        ['emberglass-1', 1, 1, 15501], ['emberglass-1', 200, 3, 7499], ['emberglass-1', 29, 0, 19876],
        ['cloudcap-1', 0, 0, 34000], ['cloudcap-1', 184, 3, 17000], ['cloudcap-1', 91, 0, 14970],
        ['cloudcap-1', 92, 2, 25500], ['cloudcap-1', 183, 1, 33999], ['cloudcap-1', 1, 3, 17001],
        ['cloudcap-1', 61, 2, 22222], ['cloudcap-1', 185, 3, 8000], ['cloudcap-1', 0, 3, 86400000],
        ['cloudcap-1', 123, 0, 0], ['missing-1', 10, 1, 10000], ['fernfall-1', 0, 0, -500],
    ];
    // A deterministic sweep that crosses every rounding boundary of the seed
    // and time parts.
    for (const [stageId, stage] of Object.entries(STAGES)) {
        for (let seeds = 0; seeds <= stage.maxSeeds + 2; seeds += 3) {
            const time = stage.parMs + ((seeds * 977) % (stage.parMs + 1500));
            cases.push([stageId, seeds, seeds % (stage.gems + 2), time]);
        }
    }
    return cases;
}

const php = spawnSync('php', ['-v'], { encoding: 'utf8' });
const phpMissing = php.error || php.status !== 0 ? 'the php CLI is not available' : false;

test('PHP computes the same stage table and run scores as scoring.js', { skip: phpMissing }, () => {
    const cases = parityCases();
    const script = `
        require $argv[1];
        $cases = json_decode(stream_get_contents(STDIN), true, 8, JSON_THROW_ON_ERROR);
        echo json_encode([
            'stages' => rumblejack_stages(),
            'scores' => array_map(static fn(array $c): int => rumblejack_run_score($c[0], $c[1], $c[2], $c[3]), $cases),
        ], JSON_THROW_ON_ERROR);
    `;
    const output = execFileSync('php', ['-r', script, '--', path.join(root, 'games/rumblejack/api/scoring.php')], {
        input: JSON.stringify(cases),
        encoding: 'utf8',
    });
    const fromPhp = JSON.parse(output);
    assert.deepEqual(fromPhp.stages, { ...STAGES });
    assert.equal(fromPhp.scores.length, cases.length);
    cases.forEach((input, index) => {
        assert.equal(fromPhp.scores[index], runScore(...input), `PHP and JS disagree for ${JSON.stringify(input)}`);
    });
});
