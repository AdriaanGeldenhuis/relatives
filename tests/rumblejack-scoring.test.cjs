'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const scoring = require('../games/rumblejack/js/scoring.js');
const stagesFile = JSON.parse(fs.readFileSync(path.join(root, 'games/rumblejack/stages.json'), 'utf8'));
const { STAGES, runScore, stageIdFor } = scoring;

// The scripted golden replay (tests/rumblejack-autopilot.cjs) clears each
// course in these times; par and minimum times are derived from them.
const SCRIPTED_MS = { 'fernfall-1': 12170, 'emberglass-1': 13680, 'cloudcap-1': 14970 };

// levels.js replaces globalThis.Rumblejack, so it runs in a context of its own.
function shippedCourses() {
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(root, 'games/rumblejack/js/levels.js'), 'utf8'), context, { filename: 'levels.js' });
    return Array.from(context.Rumblejack.courses, (course) => ({
        id: course.id,
        stage: course.stage,
        seeds: course.seeds.length,
        gems: course.gems.length,
    }));
}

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
    assert.deepEqual(courses.map((course) => stageIdFor(course)), ['fernfall-1', 'emberglass-1', 'cloudcap-1']);
    courses.forEach((course, index) => {
        const stage = STAGES[stageIdFor(course)];
        assert.ok(stage, `${course.id} has no stage entry`);
        assert.equal(stage.maxSeeds, course.seeds, `${course.id} seed count`);
        assert.equal(stage.gems, course.gems, `${course.id} gem count`);
        assert.equal(stage.world, index + 1, `${course.id} world`);
        assert.equal(stage.act, 1, `${course.id} act`);
        assert.ok(stage.gems > 0 && stage.maxSeeds > 0 && stage.minMs < stage.parMs);
    });
    assert.deepEqual(courses.map(({ seeds }) => seeds), [114, 146, 184]);
});

test('par and minimum times follow the scripted golden replay', () => {
    for (const [stageId, scripted] of Object.entries(SCRIPTED_MS)) {
        const stage = STAGES[stageId];
        assert.equal(stage.parMs, Math.round(Math.round(1.15 * scripted) / 500) * 500, `${stageId} par`);
        assert.equal(stage.minMs, Math.floor(Math.round(0.55 * scripted) / 500) * 500, `${stageId} minimum`);
        assert.ok(scripted > stage.minMs, `${stageId}: the scripted clear must not be flagged as too fast`);
    }
    assert.deepEqual(Object.keys(SCRIPTED_MS), Object.keys(STAGES));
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
    assert.equal(runScore('cloudcap-1', 184, 3, 9000), 2000);
    // A slow clear with everything collected keeps the seed and gem points.
    assert.equal(runScore('fernfall-1', maxSeeds, gems, 2 * parMs), 1550);
    assert.equal(runScore('fernfall-1', maxSeeds, gems, Number.MAX_SAFE_INTEGER), 1550);
    // Halfway on every part: 600 + 250 + 150 + 225.
    assert.equal(runScore('fernfall-1', 57, 1, 1.5 * parMs), 1225);
    // Over-cap counts are clamped, never worth more than a full collection.
    assert.equal(runScore('fernfall-1', 9999, 99, parMs), 2000);
    assert.equal(runScore('fernfall-1', 9999, 99, 2 * parMs), 1550);
    assert.equal(runScore('emberglass-1', 147, 4, 31000), runScore('emberglass-1', 146, 3, 31000));
    assert.equal(runScore('fernfall-1', -5, -1, 2 * parMs), 600);
    // Rounding matches Math.round on each part.
    assert.equal(runScore('fernfall-1', 1, 0, 2 * parMs), 604);
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs - 1), 600);
    assert.equal(runScore('fernfall-1', 0, 0, 2 * parMs - 16), 601);
    // Unknown stages and unusable times.
    assert.equal(runScore('fernfall-9', 114, 3, 1000), 0);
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
    const cases = [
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
