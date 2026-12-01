const assert = require('node:assert/strict');
const { test } = require('node:test');

require('../games/rumblejack/js/levels.js');
require('../games/rumblejack/js/engine.js');
const { playCourse } = require('./rumblejack-autopilot.cjs');

const R = globalThis.Rumblejack;

// Recorded with tests/rumblejack-autopilot.cjs against the shipped engine
// (commit 57a11eb). Engine work should keep every course within TOLERANCE of
// these times; re-record only when a change to course feel is intended.
const RECORDED = {
    fernfall: { time: 12.167, respawns: 0 },
    emberglass: { time: 13.675, respawns: 0 },
    cloudcap: { time: 14.975, respawns: 0 },
};
const TOLERANCE = 0.05;
const BUDGET_SECONDS = 60;

const idle = { left: false, right: false, jump: false, jumpPressed: false, whirlPressed: false };

function within(actual, expected, label) {
    const low = expected * (1 - TOLERANCE);
    const high = expected * (1 + TOLERANCE);
    assert.ok(actual >= low && actual <= high,
        `${label}: ${actual.toFixed(3)} is outside ${low.toFixed(3)}..${high.toFixed(3)} (recorded ${expected})`);
}

// Steps the run, returning how high the feet rose above where they started and
// how long the player spent airborne before touching down again.
function arc(run, controlsAt, maxSteps) {
    const start = run.player.y;
    let peak = start;
    let airborne = 0;
    for (let step = 0; step < maxSteps; step++) {
        R.update(run, controlsAt(step));
        peak = Math.min(peak, run.player.y);
        if (run.player.floor === null) airborne++;
        else if (airborne > 0) break;
    }
    return { height: start - peak, airSeconds: airborne * R.STEP };
}

test('golden replay: the 3 shipped courses finish within ±5% of recorded times', () => {
    assert.deepEqual(R.courses.map(({ id }) => id), Object.keys(RECORDED));
    for (const course of R.courses) {
        const recorded = RECORDED[course.id];
        const result = playCourse(R, course, { maxSeconds: BUDGET_SECONDS });
        assert.equal(result.finished, true, `${course.id} did not finish within ${BUDGET_SECONDS}s of play`);
        within(result.time, recorded.time, `${course.id} finish time`);
        assert.ok(result.respawns <= recorded.respawns + 1,
            `${course.id}: ${result.respawns} respawns (recorded ${recorded.respawns})`);
    }
});

test('the autopilot replays a course identically every time', () => {
    const course = R.courses[0];
    assert.deepEqual(playCourse(R, course, { maxSeconds: BUDGET_SECONDS }), playCourse(R, course, { maxSeconds: BUDGET_SECONDS }));
});

test('a held standing jump peaks near the recorded height and a tapped one stays low', () => {
    const course = R.courses[0];
    const held = arc(R.createRun(course), (step) => ({ ...idle, jump: true, jumpPressed: step === 0 }), 240);
    within(held.height, 122.3, 'held jump peak');
    within(held.airSeconds, 0.758, 'held jump air time');

    const tapped = arc(R.createRun(course), (step) => ({ ...idle, jump: step === 0, jumpPressed: step === 0 }), 240);
    within(tapped.height, 30.1, 'tapped jump peak');
    assert.ok(tapped.height < held.height / 2, 'releasing jump early should cut the jump short');
});

test('a spring launches the player about twice as high as a full jump', () => {
    const course = R.courses[0];
    const jump = arc(R.createRun(course), (step) => ({ ...idle, jump: true, jumpPressed: step === 0 }), 240);

    const run = R.createRun(course);
    const [spring] = course.springs;
    Object.assign(run.player, { x: spring.x, y: spring.y });
    run.started = true;
    const launch = arc(run, () => idle, Math.round(0.75 / R.STEP));
    within(launch.height, 246.9, 'spring peak');
    assert.ok(launch.height > jump.height * 1.8, `spring ${launch.height.toFixed(1)} vs jump ${jump.height.toFixed(1)}`);
});

test('running tops out at the recorded speed and a whirl outpaces it', () => {
    const run = R.createRun(R.courses[0]);
    let top = 0;
    for (let step = 0; step < Math.round(0.5 / R.STEP); step++) {
        R.update(run, { ...idle, right: true });
        top = Math.max(top, run.player.vx);
    }
    within(top, 550, 'top running speed');

    const wind = run.player.wind;
    const from = run.player.x;
    R.update(run, { ...idle, right: true, whirlPressed: true });
    assert.ok(run.player.whirl > 0, 'a full wind meter should start a whirl');
    assert.ok(Math.abs(wind - R.WHIRL_COST - run.player.wind) < 0.01, 'a whirl spends WHIRL_COST wind');

    let steps = 1;
    let fastest = run.player.vx;
    while (run.player.whirl > 0) {
        R.update(run, { ...idle, right: true });
        fastest = Math.max(fastest, run.player.vx);
        steps++;
    }
    const whirled = run.player.x - from;
    within(whirled, 295.0, 'whirl distance');
    assert.ok(fastest > top * 1.5, `whirl speed ${fastest} vs running ${top}`);
    assert.ok(whirled > top * steps * R.STEP * 1.5, 'a whirl should cover far more ground than running for as long');
});
