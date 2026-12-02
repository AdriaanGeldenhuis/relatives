'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

require('../games/rumblejack/js/levels.js');
require('../games/rumblejack/js/engine.js');
const { playCourse, autopilot, makeAutopilot, kidPilot, reactionPilot } = require('./rumblejack-autopilot.cjs');

const R = globalThis.Rumblejack;

// Recorded with tests/rumblejack-autopilot.cjs against the speed engine (run
// speed 800, loops, ramps, Rev-Whirl, seed scatter, Bluster-bots) and the
// section-built courses. Engine or course work should keep every course
// within TOLERANCE of these times; re-record only when a change to course
// feel is intended.
const RECORDED = {
    fernfall: { time: 49.742, respawns: 0 },
    emberglass: { time: 60.442, respawns: 0 },
    cloudcap: { time: 61.717, respawns: 0 },
};
const TOLERANCE = 0.05;
const BUDGET_SECONDS = 120;
const EVENT_TYPES = new Set([
    'jump', 'land', 'whirl', 'spring', 'boost', 'pop', 'bump', 'respawn', 'seed', 'gem', 'checkpoint', 'finish',
    'skid', 'ball', 'rev', 'release', 'loop', 'ramp', 'hurt', 'scatter', 'shake',
]);
const STATES = new Set(['idle', 'run', 'skid', 'jump', 'ball', 'fall', 'rev', 'dash', 'hurt', 'loop', 'victory']);
// Speeds a hero can plausibly carry into a launcher, from a crawl to the cap.
const SWEEP = [300, 500, 800, 1000, 1240, 1350];

const idle = { left: false, right: false, jump: false, jumpPressed: false, whirlPressed: false, whirl: false, down: false };
const right = { ...idle, right: true };

function course(id) {
    return R.courses.find((entry) => entry.id === id);
}

function seconds(value) {
    return Math.round(value / R.STEP);
}

function within(actual, expected, label, tolerance = TOLERANCE) {
    const low = expected * (1 - tolerance);
    const high = expected * (1 + tolerance);
    assert.ok(actual >= low && actual <= high,
        `${label}: ${actual.toFixed(3)} is outside ${low.toFixed(3)}..${high.toFixed(3)} (recorded ${expected})`);
}

// A started run with the hero standing (or already running at vx) on the
// surface at x, as if they had been playing up to there.
function placed(c, x, vx = 0) {
    const run = R.createRun(c);
    run.started = true;
    run.focusY = R.surfaceAt(c, x);
    Object.assign(run.player, { x, y: R.surfaceAt(c, x), vx, face: vx < 0 ? -1 : 1, floor: 'trail' });
    return run;
}

// Marks every course seed as already collected, so a test's seed and wind
// counts only move because of what the test is checking.
function bare(run) {
    run.seeds = new Set(run.course.seeds.map((_, index) => index));
    return run;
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

// Runs n steps with the same controls, gathering events and states seen.
function drive(run, controls, n) {
    const events = [];
    const states = new Set();
    for (let step = 0; step < n; step++) {
        R.update(run, typeof controls === 'function' ? controls(step) : controls);
        events.push(...run.events);
        run.events.length = 0;
        states.add(run.player.state);
    }
    return { events, types: events.map((event) => event.type), states };
}

// A small course built for one physics check.
function testCourse(build, height = 760) {
    const track = new R.Track(400);
    build(track);
    const finish = track.x;
    track.flat(600, false);
    return track.build({ id: 'test', title: 'Test', teaser: '', height, finish });
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pits(c) {
    const list = [];
    for (let index = 0; index < c.trails.length - 1; index++) list.push([c.trails[index].at(-1)[0], c.trails[index + 1][0][0]]);
    return list;
}

// Everything on the main path that needs an answer: pits and enemy patrols
// (with 40 px of reach for the enemy's body), sorted along the course.
function hazards(c) {
    const list = pits(c).map(([from, to]) => ({ from, to, what: `pit ${from}-${to}`, pit: true }));
    c.puffs.forEach(([anchor, range = 0, kind = 'puff']) => {
        list.push({ from: anchor - range - 40, to: anchor + range + 40, what: `${kind} ${anchor}` });
    });
    return list.sort((a, b) => a.from - b.from);
}

function insideLoop(c, x, y, margin = 6) {
    return c.loops.find((loop) => Math.hypot(x - loop.x, y - (loop.y - loop.r)) < loop.r - margin) ?? null;
}

const results = new Map(R.courses.map((c) => [c.id, playCourse(R, c, { maxSeconds: BUDGET_SECONDS })]));

test('course data: three long courses built from sections, each with loops, ramps, enemies and three gems', () => {
    assert.deepEqual(R.courses.map(({ id }) => id), Object.keys(RECORDED));
    assert.equal(course('fernfall').title, 'Fernfall Run');
    for (const word of ['Rev-Whirl', 'loop', 'spin ball', 'Bluster-bot']) {
        assert.ok(course('fernfall').hints.some(([, , text]) => text.includes(word)), `fernfall should teach "${word}"`);
    }
    const { flightPhysics } = R;
    assert.deepEqual(flightPhysics, {
        GRAVITY: R.GRAVITY, RUN_SPEED: R.RUN_SPEED, AIR_ACCEL: R.AIR_ACCEL, JUMP_SPEED: R.JUMP_SPEED, CEILING: R.CEILING, BODY: R.BODY,
    }, 'levels.js traces seed arcs with the engine physics');

    for (const c of R.courses) {
        assert.ok(c.length >= 38000 && c.finish < c.length - 800, `${c.id} length ${c.length}, finish ${c.finish}`);
        assert.ok(c.loops.length >= 2 && c.ramps.length >= 2 && c.springs.length >= 1 && c.pads.length >= 3, `${c.id} set pieces`);
        assert.equal(c.gems.length, 3);
        const kinds = new Set(c.puffs.map(([, , kind = 'puff']) => kind));
        assert.ok(kinds.has('bot') && kinds.has('hopper') && kinds.has('puff'), `${c.id} enemy mix ${[...kinds]}`);
        assert.ok(c.puffs.length >= 7, `${c.id} has ${c.puffs.length} enemies`);
        assert.equal(c.deathY, c.height + 76);
        const marks = c.checkpoints.map(({ x }) => x / c.finish);
        [0, ...marks, 1].reduce((previous, mark) => {
            assert.ok(mark - previous <= 0.26, `${c.id} checkpoint gap ${(mark - previous).toFixed(2)} is too long`);
            return mark;
        });

        for (const trail of c.trails) {
            for (const [x, y] of trail) assert.ok(y >= 150 && y <= c.height - 50, `${c.id} trail at ${x},${y} leaves the world`);
        }
        assert.ok(c.seeds.every((seed, index) => index === 0 || c.seeds[index - 1].x <= seed.x), `${c.id} seeds sorted by x`);
        assert.ok(c.seeds.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y) && y > 0 && y < c.height), `${c.id} seeds in the world`);
        assert.ok(c.seeds.length >= 450, `${c.id} has ${c.seeds.length} seeds`);
        for (const gem of c.gems) assert.ok(gem.y > 30 && gem.y < c.height, `${c.id} gem at ${gem.x},${gem.y}`);
        for (const loop of c.loops) {
            // The trail runs on, flat, underneath every loop.
            for (const x of [loop.x - loop.r, loop.x, loop.x + loop.r]) {
                const ground = R.groundAt(c, x);
                assert.ok(ground !== null && Math.abs(ground - loop.y) < 1, `${c.id} loop at ${loop.x} needs flat trail under it`);
            }
            assert.ok(loop.y - 2 * loop.r > 40, `${c.id} loop at ${loop.x} pokes off the top of the world`);
        }
        for (const ramp of c.ramps) {
            assert.ok(R.groundAt(c, ramp.x) !== null && R.groundAt(c, ramp.x + ramp.w) !== null, `${c.id} ramp at ${ramp.x} on the trail`);
            assert.ok(Math.abs(R.surfaceAt(c, ramp.x + ramp.w) - ramp.top) < 0.01 && ramp.top < ramp.y, `${c.id} ramp top`);
        }
        for (const mover of c.movers) {
            assert.ok(mover.width > 100 && mover.period > 1 && mover.y + mover.dy > 120, `${c.id} lift at ${mover.x}`);
        }

        // Keep features from piling on top of each other.
        const near = (x, from, to, margin) => x >= from - margin && x <= to + margin;
        for (const ramp of c.ramps) {
            for (const mark of c.checkpoints) assert.ok(!near(mark.x, ramp.x, ramp.x + ramp.w, 40), `${c.id} checkpoint ${mark.x} on a ramp`);
            for (const spring of c.springs) assert.ok(!near(spring.x, ramp.x, ramp.x + ramp.w, 300), `${c.id} spring ${spring.x} by a ramp`);
            for (const [anchor, range] of c.puffs) assert.ok(anchor + range < ramp.x || anchor - range > ramp.x + ramp.w, `${c.id} enemy ${anchor} on a ramp`);
        }
        for (const loop of c.loops) {
            for (const mark of c.checkpoints) assert.ok(!near(mark.x, loop.x - loop.r, loop.x + loop.r, 40), `${c.id} checkpoint ${mark.x} in a loop`);
            for (const spring of c.springs) assert.ok(!near(spring.x, loop.x - loop.r, loop.x + loop.r, 30), `${c.id} spring ${spring.x} in a loop`);
            for (const [anchor, range] of c.puffs) assert.ok(anchor + range < loop.x - loop.r || anchor - range > loop.x + loop.r, `${c.id} enemy ${anchor} in a loop`);
            for (const ledge of c.ledges) {
                const nearest = Math.max(ledge.x, Math.min(loop.x, ledge.x + ledge.width));
                assert.ok(Math.hypot(nearest - loop.x, ledge.y - (loop.y - loop.r)) > loop.r + 8, `${c.id} ledge at ${ledge.x} cuts the loop at ${loop.x}`);
            }
        }
    }
});

test('layout fairness: clear runway after loops and checkpoints, room between hazards, hints in time', () => {
    for (const c of R.courses) {
        const list = hazards(c);
        for (const loop of c.loops) {
            // 1.2 s at a fast (gusted) exit speed of nothing to dodge.
            const exit = loop.x;
            const runway = 1.2 * 1100;
            for (const hazard of list) {
                assert.ok(hazard.to < exit || hazard.from > exit + loop.r + runway, `${c.id} loop ${loop.x}: ${hazard.what} only ${Math.round(hazard.from - exit)} px after the exit`);
            }
            for (const spring of c.springs) assert.ok(spring.x < exit || spring.x > exit + loop.r + runway, `${c.id} loop ${loop.x}: spring in the runout`);
        }
        for (const mark of c.checkpoints) {
            // Respawning puts the hero at mark.x + 16, standing: 900 px to get going.
            const start = mark.x + 16;
            for (const hazard of list) {
                assert.ok(hazard.to < start - 200 || hazard.from > start + 900, `${c.id} checkpoint ${mark.x}: ${hazard.what} ${Math.round(hazard.from - start)} px from the respawn`);
            }
        }
        for (let index = 1; index < list.length; index++) {
            // A jump over an enemy carries ~660 px: leave room to land and jump again.
            const need = list[index - 1].pit ? 420 : 560;
            assert.ok(list[index].from - list[index - 1].to >= need, `${c.id}: ${list[index - 1].what} then ${list[index].what} only ${Math.round(list[index].from - list[index - 1].to)} px apart`);
        }
    }
    // The first enemy stands still and its hint shows for 1.5 s at run speed first.
    const fernfall = course('fernfall');
    const [anchor, range] = fernfall.puffs[0];
    assert.equal(range, 0);
    const [from] = fernfall.hints.find(([, , text]) => text.includes('spin ball'));
    assert.ok(anchor - from >= 1.5 * R.RUN_SPEED, `the puff hint shows ${anchor - from} px ahead`);
});

test('springs and ramps land safely at every approach speed, with or without an air whirl', () => {
    for (const c of R.courses) {
        const launchers = [...c.springs.map(({ x }) => ({ x, what: `spring ${x}` })), ...c.ramps.map(({ x }) => ({ x, what: `ramp ${x}` }))];
        for (const launcher of launchers) {
            for (const speed of SWEEP) {
                for (const whirl of [false, true]) {
                    let from = launcher.x - 500;
                    while (R.groundAt(c, from) === null) from -= 50;
                    const run = placed(c, from, speed);
                    run.seedCount = 50;
                    const label = `${c.id} ${launcher.what} at ${speed}${whirl ? ' + air whirl' : ''}`;
                    let launched = false;
                    let whirled = false;
                    let airborne = 0;
                    for (let step = 0; step < seconds(5); step++) {
                        const press = whirl && launched && !whirled && run.player.vy > 0;
                        whirled ||= press;
                        R.update(run, { ...right, whirlPressed: press });
                        const types = run.events.map((event) => event.type);
                        run.events.length = 0;
                        assert.ok(!types.includes('respawn') && !types.includes('hurt'), `${label}: ${types.join(',')}`);
                        launched ||= types.includes('spring') || types.includes('ramp');
                        const p = run.player;
                        if (!launched || p.loop) continue;
                        if (p.floor !== null && airborne > 3) {
                            for (const [anchor, range = 0] of c.puffs) {
                                assert.ok(p.x < anchor - range - 340 || p.x > anchor + range + 340, `${label}: lands at ${Math.round(p.x)} by the enemy at ${anchor}`);
                            }
                            for (const loop of c.loops) assert.ok(Math.abs(p.x - loop.x) > loop.r, `${label}: lands inside the loop at ${loop.x}`);
                            break;
                        }
                        if (p.floor === null) {
                            airborne++;
                            // Never dropping into a loop from above.
                            const loop = insideLoop(c, p.x, p.y);
                            assert.ok(!loop || p.y > loop.y - loop.r, `${label}: falls into the loop at ${loop?.x} from above`);
                        }
                    }
                    if (launcher.what.startsWith('ramp') && speed >= 500) assert.ok(launched, `${label}: never launched`);
                }
            }
        }
    }
});

test('golden replay: the 3 courses finish within ±5% of recorded times with no respawns, through every loop and ramp', () => {
    for (const c of R.courses) {
        const recorded = RECORDED[c.id];
        const result = results.get(c.id);
        assert.equal(result.finished, true, `${c.id} did not finish within ${BUDGET_SECONDS}s of play`);
        within(result.time, recorded.time, `${c.id} finish time`);
        assert.ok(result.time >= 45, `${c.id} is over in ${result.time}s`);
        assert.equal(result.respawns, recorded.respawns, `${c.id} respawns`);
        assert.equal(result.loops, c.loops.length, `${c.id}: the racing line runs every loop`);
        assert.equal(result.ramps, c.ramps.length, `${c.id}: the racing line launches off every ramp`);
    }
});

test('the autopilot replays a course identically every time', () => {
    const c = R.courses[0];
    assert.deepEqual(playCourse(R, c, { maxSeconds: BUDGET_SECONDS }), results.get(c.id));
});

test('every course asks for an input or throws a set piece every couple of seconds', () => {
    const beats = new Set(['jump', 'spring', 'ramp', 'loop', 'boost', 'pop', 'release']);
    for (const c of R.courses) {
        const times = [];
        const { time } = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, onEvent: (event, run) => { if (beats.has(event.type)) times.push(run.time); } });
        const jumps = playCourse(R, c, { maxSeconds: BUDGET_SECONDS }).jumps;
        let longest = 0;
        [...times, time].reduce((previous, at) => {
            longest = Math.max(longest, at - previous);
            return at;
        }, 0);
        assert.ok(jumps >= 15, `${c.id}: only ${jumps} jumps needed`);
        assert.ok(times.length >= 26, `${c.id}: only ${times.length} beats in ${time}s`);
        assert.ok(time / times.length <= 2, `${c.id}: a beat every ${(time / times.length).toFixed(2)}s`);
        assert.ok(longest <= 5.5, `${c.id}: ${longest.toFixed(2)}s with nothing happening`);
    }
});

test('MAX_SPEED is never exceeded and every event is one the audio and art know', () => {
    for (const c of R.courses) {
        let fastest = 0;
        playCourse(R, c, {
            maxSeconds: BUDGET_SECONDS,
            onStep: (run) => { fastest = Math.max(fastest, Math.abs(run.player.vx), run.player.speed); },
            onEvent: (event) => {
                assert.ok(EVENT_TYPES.has(event.type), `unknown event ${event.type}`);
                if (event.type === 'pop') assert.ok(['puff', 'bot', 'hopper'].includes(event.kind));
                if (event.type === 'shake') assert.ok(event.power >= 0 && event.power <= 1);
            },
        });
        assert.ok(fastest <= R.MAX_SPEED, `${c.id} reached ${fastest}`);
        assert.ok(fastest > R.RUN_SPEED * 1.25, `${c.id} never got past running speed (${fastest})`);
    }
});

test('imperfect kids (late, early, tapped jumps, a stuttering → key, never attacking) finish every course without falling', () => {
    const kids = {
        plain: {}, attacker: { foes: 90 }, early: { reach: 250 }, late: { reach: 16, delay: 10 },
        tapper: { tap: true }, stutter: { stutter: 60 }, tapAttacker: { tap: true, foes: 90 },
    };
    for (const c of R.courses) {
        for (const [name, options] of Object.entries(kids)) {
            const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, autopilot: kidPilot(options) });
            assert.ok(result.finished, `${c.id}: the ${name} kid never finished`);
            assert.equal(result.respawns, 0, `${c.id}: the ${name} kid fell ${result.respawns} times`);
            assert.ok(result.time < RECORDED[c.id].time * 1.6, `${c.id}: the ${name} kid took ${result.time}s`);
        }
    }
});

test('a kid with half a second of reaction time sees every hazard in time on any view the game shows', () => {
    // game.js zooms narrow screens out to at least MIN_VIEW_WIDTH px of world.
    for (const [width, height] of [[390, 330], [844, 390], [1280, 600], [2560, 900]]) {
        const view = R.viewSize(width, height);
        assert.ok(view.width >= R.MIN_VIEW_WIDTH - 1e-9 && view.height >= R.VIEW_HEIGHT - 1e-9, `${width}x${height}: ${view.width}x${view.height}`);
    }
    for (const viewWidth of [R.MIN_VIEW_WIDTH, 960, 1120]) {
        for (const c of R.courses) {
            const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, autopilot: reactionPilot({ viewWidth, delay: 0.5 }) });
            assert.ok(result.finished && result.respawns === 0, `${c.id} at ${viewWidth}: ${JSON.stringify(result)}`);
            assert.ok(result.hits <= 2, `${c.id} at ${viewWidth}: ${result.hits} hits`);
        }
    }
});

test('nothing needs the held whirl or down keys: the first game.js input finishes every course', () => {
    const legacy = makeAutopilot({ legacy: true });
    for (const c of R.courses) {
        const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, autopilot: legacy });
        assert.ok(result.finished && result.respawns === 0, `${c.id}: ${JSON.stringify(result)}`);
    }
});

test('mashing Whirl is fast but no flight: one air whirl per jump, every loop still runs, nobody leaves the world', () => {
    for (const c of R.courses) {
        let count = 0;
        let highest = Infinity;
        const masher = (run) => {
            const controls = autopilot(run, R);
            count++;
            return { ...controls, whirl: false, whirlPressed: count % 30 === 0 };
        };
        const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, autopilot: masher, onStep: (run) => { highest = Math.min(highest, run.player.y); } });
        assert.ok(result.finished && result.respawns <= 1, `${c.id}: ${JSON.stringify(result)}`);
        assert.equal(result.loops, c.loops.length, `${c.id}: the masher skipped a loop`);
        assert.ok(highest >= 50, `${c.id}: feet reached y ${highest}`);
        assert.ok(result.time > RECORDED[c.id].time * 0.55, `${c.id}: mashing finished in ${result.time}s`);
    }
});

test('every gem can be reached', () => {
    const ticks = [];
    for (let t = 0; t <= 1.5; t += 0.05) ticks.push(Math.round(t * 120));
    function tryGem(c, index, from, speed, jumpAt, whirlAt) {
        let x = from;
        while (R.groundAt(c, x) === null) x -= 40;
        const run = placed(c, x, speed);
        run.seedCount = 30;
        let held = false;
        for (let step = 0; step < seconds(4); step++) {
            const press = step === jumpAt || (jumpAt !== null && step === jumpAt + 108);
            if (press) held = true;
            else if (held && run.player.floor !== null) held = false;
            R.update(run, { ...right, jump: held, jumpPressed: press, whirlPressed: step === whirlAt });
            if (run.events.some((event) => event.type === 'respawn')) return false;
            run.events.length = 0;
            if (run.gemMask & (1 << index)) return true;
        }
        return false;
    }
    for (const c of R.courses) {
        let taken = 0;
        playCourse(R, c, { maxSeconds: BUDGET_SECONDS, onStep: (run) => { taken = run.gemMask; } });
        c.gems.forEach((gem, index) => {
            if (taken & (1 << index)) return;
            let found = false;
            search: for (const distance of [400, 700, 1000, 1400]) {
                for (const speed of [0, 800]) {
                    for (const jumpAt of [null, ...ticks]) {
                        for (const whirlAt of [null, 0, 36]) {
                            if (tryGem(c, index, gem.x - distance, speed, jumpAt, whirlAt)) {
                                found = true;
                                break search;
                            }
                        }
                    }
                }
            }
            assert.ok(found, `${c.id} gem ${index} at ${gem.x},${gem.y} is out of reach`);
        });
    }
});

test('a held standing jump peaks high and a tapped one stays low', () => {
    const c = R.courses[0];
    const held = arc(R.createRun(c), (step) => ({ ...idle, jump: true, jumpPressed: step === 0 }), 240);
    within(held.height, 144.1, 'held jump peak');
    within(held.airSeconds, 0.825, 'held jump air time');

    const tapped = arc(R.createRun(c), (step) => ({ ...idle, jump: step === 0, jumpPressed: step === 0 }), 240);
    assert.ok(tapped.height < held.height / 3, 'releasing jump early should cut the jump short');

    const run = R.createRun(c);
    R.update(run, { ...idle, jump: true, jumpPressed: true });
    assert.equal(run.player.state, 'ball', 'jumping curls Rumblejack into a spin ball');
});

test('a spring launches the player far higher than a full jump', () => {
    const c = R.courses[0];
    const jump = arc(R.createRun(c), (step) => ({ ...idle, jump: true, jumpPressed: step === 0 }), 240);
    const [spring] = c.springs;
    const run = placed(c, spring.x);
    const launch = arc(run, () => idle, seconds(0.9));
    within(launch.height, 271, 'spring peak');
    assert.ok(launch.height > jump.height * 1.8, `spring ${launch.height.toFixed(1)} vs jump ${jump.height.toFixed(1)}`);
});

test('running is fast and snappy, and a whirl dash outpaces it', () => {
    const run = bare(R.createRun(R.courses[0]));
    let top = 0;
    let reached = null;
    for (let step = 0; step < seconds(0.8); step++) {
        R.update(run, right);
        top = Math.max(top, run.player.vx);
        if (reached === null && run.player.vx >= R.RUN_SPEED * 0.95) reached = step * R.STEP;
    }
    within(top, 800, 'top running speed');
    assert.ok(reached !== null && reached < 0.5, `reaching top speed took ${reached}s`);
    assert.equal(run.player.state, 'run');

    const wind = run.player.wind;
    const from = run.player.x;
    R.update(run, { ...right, whirlPressed: true, whirl: true });
    assert.ok(run.player.whirl > 0, 'a full wind meter should start a whirl dash on the move');
    assert.equal(run.player.state, 'dash');
    assert.ok(Math.abs(wind - R.WHIRL_COST - run.player.wind) < 0.01, 'a whirl spends WHIRL_COST wind');
    let steps = 1;
    let fastest = run.player.vx;
    while (run.player.whirl > 0) {
        R.update(run, right);
        fastest = Math.max(fastest, run.player.vx);
        steps++;
    }
    assert.ok(fastest > top * 1.35, `whirl speed ${fastest} vs running ${top}`);
    assert.ok(run.player.x - from > top * steps * R.STEP * 1.3, 'a whirl should cover far more ground than running for as long');
});

test('slopes: downhill builds speed, uphill bleeds it, fast crests throw hops, slope landings keep momentum, reversing skids', () => {
    const fernfall = course('fernfall');
    const sky = fernfall.ramps.find((ramp) => ramp.h === 90);
    const run = placed(fernfall, sky.x - 2000, 800);
    let fastest = 0;
    let hops = 0;
    while (run.player.x < sky.x) {
        R.update(run, right);
        fastest = Math.max(fastest, run.player.vx);
        hops += run.events.filter((event) => event.type === 'land').length;
        run.events.length = 0;
    }
    assert.ok(fastest > 1180 && fastest <= R.MAX_SPEED, `the big downhill only reached ${fastest.toFixed(0)}`);
    assert.ok(hops >= 1, 'the downhill kicker throws a hop');

    const hill = testCourse((t) => t.flat(600).slope(900, -240));
    const climb = placed(hill, 500, 1200);
    drive(climb, right, seconds(0.8));
    assert.ok(climb.player.vx < 900, `uphill should bleed overspeed (still ${climb.player.vx.toFixed(0)})`);

    // A crest taken at speed leaves the ground; at a jog it does not.
    const crest = testCourse((t) => t.flat(800).slope(300, -60).slope(300, 60).flat(800));
    const fast = placed(crest, 600, 1100);
    const slow = placed(crest, 600, 300);
    assert.ok(drive(fast, right, seconds(1.2)).types.includes('land'), 'a fast crest throws a hop');
    assert.ok(!drive(slow, idle, seconds(1.2)).types.includes('land'), 'a slow crest keeps the feet down');

    // Dropping onto a downhill turns the fall into speed along it.
    const dive = testCourse((t) => t.flat(400).run(4, 80).slope(600, 180).flat(400));
    const dropper = placed(dive, 300, 800);
    let landing = null;
    for (let step = 0; step < seconds(1) && landing === null; step++) {
        R.update(dropper, right);
        if (dropper.events.some((event) => event.type === 'land')) landing = dropper.player.vx;
        dropper.events.length = 0;
    }
    assert.ok(landing > 900, `landing on the downhill gave ${landing}`);

    const turn = placed(course('emberglass'), 200, 800);
    const { types, states } = drive(turn, { ...idle, left: true }, seconds(0.15));
    assert.ok(types.includes('skid') && states.has('skid'), 'turning around at speed skids');
    assert.equal(types.filter((type) => type === 'skid').length, 1, 'one skid event per skid');
});

test('the hero tilts smoothly: no snaps of more than 0.25 rad in a step outside loops', () => {
    for (const c of R.courses) {
        let worst = 0;
        let previous = null;
        playCourse(R, c, {
            maxSeconds: BUDGET_SECONDS,
            onStep: (run) => {
                const p = run.player;
                if (previous !== null && !p.loop && previous.loop === false && !run.events.some((event) => event.type === 'respawn')) {
                    worst = Math.max(worst, Math.abs(p.angle - previous.angle));
                }
                previous = { angle: p.angle, loop: Boolean(p.loop) };
            },
        });
        assert.ok(worst <= 0.25, `${c.id}: the angle jumped ${worst.toFixed(2)} rad in one step`);
    }
});

test('a loop is completed at speed and skipped when too slow', () => {
    const fernfall = course('fernfall');
    const ring = fernfall.loops[0];
    const pad = fernfall.pads.find((x) => x < ring.x && x > ring.x - 700);

    const fast = placed(fernfall, pad + 90, 900);
    let top = Infinity;
    let inLoop = 0;
    let entry = 0;
    const ringSeeds = fernfall.seeds
        .map((seed, index) => ({ seed, index }))
        .filter(({ seed }) => Math.abs(Math.hypot(seed.x - ring.x, seed.y - (ring.y - ring.r)) - (ring.r - 24)) < 1)
        .map(({ index }) => index);
    const seen = [];
    let sway = 0;
    let camera = null;
    let lastCamera = null;
    for (let step = 0; step < seconds(2.5) && fast.player.x < ring.x + 300; step++) {
        R.update(fast, right);
        seen.push(...fast.events.map((event) => event.type));
        fast.events.length = 0;
        camera = R.followCamera(camera, fast, 960, 450, R.STEP);
        if (fast.player.state === 'loop') {
            if (!inLoop) entry = fast.player.loop.entry;
            inLoop++;
            top = Math.min(top, fast.player.y);
            assert.ok(fast.player.speed <= R.MAX_SPEED);
            if (lastCamera !== null) sway = Math.max(sway, lastCamera - camera.x);
            lastCamera = camera.x;
        }
    }
    assert.ok(seen.includes('loop'), 'running into a loop at speed fires a loop event');
    assert.ok(top <= ring.y - 2 * ring.r + 1, `the hero should reach the top of the loop (got to ${top.toFixed(0)})`);
    assert.ok(inLoop * R.STEP > 0.4 && inLoop * R.STEP < 1.6, `loop took ${(inLoop * R.STEP).toFixed(2)}s`);
    assert.ok(fast.player.x > ring.x + 200 && fast.player.floor === 'trail', 'the hero comes out of the loop running right');
    assert.ok(fast.player.vx > entry * 0.9, `exit speed ${fast.player.vx.toFixed(0)} vs entry ${entry.toFixed(0)}`);
    assert.ok(sway < 1, `the camera swayed back ${sway.toFixed(1)}px inside the loop`);
    assert.ok(ringSeeds.length === ring.seeds && ringSeeds.filter((index) => fast.seeds.has(index)).length >= ring.seeds - 1,
        'the seed ring traces the loop path');

    const slow = placed(fernfall, ring.x - 60, 420);
    const { types, states } = drive(slow, idle, seconds(0.8));
    assert.ok(!types.includes('loop') && !states.has('loop'), 'too slow: no loop');
    assert.ok(slow.player.x > ring.x && Math.abs(slow.player.y - ring.y) < 2, 'too slow: runs on along the trail underneath');
});

test('jumping into a loop catches the hero on its far wall: nobody flies through the ring', () => {
    const fernfall = course('fernfall');
    const ring = fernfall.loops[0];
    for (const speed of [500, 700, 900, 1100, 1350]) {
        for (const lead of [40, 90, 140, 200]) {
            for (const whirl of [false, true]) {
                const run = bare(placed(fernfall, ring.x - lead - 20, speed));
                const label = `jump ${lead}px before the loop at ${speed}${whirl ? ' + air whirl' : ''}`;
                let caught = false;
                for (let step = 0; step < seconds(2); step++) {
                    R.update(run, { ...right, jump: step < 40, jumpPressed: step === 0, whirlPressed: whirl && step === 10 });
                    run.events.length = 0;
                    const p = run.player;
                    caught ||= Boolean(p.loop);
                    if (p.loop || p.floor !== null) continue;
                    // Airborne inside the ring's right half means the wall let them through.
                    assert.ok(!(p.x > ring.x + 8 && Math.hypot(p.x - ring.x, p.y - (ring.y - ring.r)) > ring.r + 2 && p.x < ring.x + ring.r && p.y > ring.y - 2 * ring.r && p.y < ring.y - 4), `${label}: through the wall at ${p.x.toFixed(0)},${p.y.toFixed(0)}`);
                }
                if (speed >= 900) assert.ok(caught, `${label}: was not caught by the loop`);
                assert.ok(run.player.x > ring.x, `${label}: stuck behind the loop`);
            }
        }
    }
});

test('a jump pressed on the way down a loop comes out as a jump at the exit', () => {
    const fernfall = course('fernfall');
    const ring = fernfall.loops[0];
    const run = placed(fernfall, ring.x - 40, 1000);
    let pressed = false;
    let jumped = false;
    for (let step = 0; step < seconds(2) && !jumped; step++) {
        const late = run.player.loop && run.player.loop.theta > Math.PI * 1.7 && !pressed;
        pressed ||= late;
        R.update(run, { ...right, jump: pressed, jumpPressed: late });
        jumped = !run.player.loop && run.events.some((event) => event.type === 'jump');
        run.events.length = 0;
    }
    assert.ok(pressed && jumped, 'the late press was kept and used at the exit');
    assert.ok(run.player.x < ring.x + 80, 'the jump came straight out of the loop');
});

test('a ramp launches the hero up and forward, higher the faster they hit it; jumping on it gets the throw too', () => {
    const fernfall = course('fernfall');
    const ramp = fernfall.ramps[0];
    const tip = ramp.x + ramp.w;
    function launch(vx, jumpAt = null) {
        const run = placed(fernfall, ramp.x - 120, vx);
        let peak = Infinity;
        let launched = null;
        for (let step = 0; step < seconds(2); step++) {
            const press = jumpAt !== null && run.player.x >= jumpAt && launched === null && run.player.floor !== null;
            R.update(run, { ...right, jump: true, jumpPressed: press });
            for (const event of run.events) if (event.type === 'ramp') launched = { vx: run.player.vx, vy: run.player.vy };
            run.events.length = 0;
            peak = Math.min(peak, run.player.y);
            if (launched && run.player.floor !== null) break;
        }
        return { launched, height: ramp.top - peak, distance: run.player.x - tip };
    }
    const normal = launch(800);
    const fast = launch(1250);
    assert.ok(normal.launched && fast.launched, 'running over the tip launches');
    assert.ok(normal.height > 150, `a run-speed launch should fly well above a jump (${normal.height.toFixed(0)})`);
    assert.ok(fast.height > normal.height + 40, `faster launches fly higher (${fast.height.toFixed(0)} vs ${normal.height.toFixed(0)})`);
    assert.ok(fast.distance > normal.distance, 'faster launches fly further');
    assert.ok(normal.launched.vx > 700, 'a ramp keeps the run speed');

    const early = launch(1250, ramp.x + 40);
    assert.ok(early.launched && early.launched.vy < -R.JUMP_SPEED, 'jumping on the ramp gets its throw, not a plain jump');

    // Walking slowly over the tip just drops off it.
    const crawl = placed(fernfall, tip - 6, 100);
    const { types } = drive(crawl, idle, seconds(0.5));
    assert.ok(!types.includes('ramp'), 'a crawl over the tip does not launch');
    assert.equal(crawl.player.floor, 'trail');

    // The ramp is solid: running at its back face from the far side stops you.
    const back = placed(fernfall, tip + 40, -600);
    drive(back, { ...idle, left: true }, seconds(0.3));
    assert.ok(back.player.x >= tip - 1, `the ramp's back face should block (x ${back.player.x.toFixed(1)})`);
});

test('Rev-Whirl: holding whirl (or down) while stopped charges, letting go launches faster the longer it charged', () => {
    const c = R.courses[0];
    function charge(hold, key = 'whirl') {
        const run = R.createRun(c);
        const held = { ...idle, [key]: true };
        const first = drive(run, (step) => ({ ...held, whirlPressed: key === 'whirl' && step === 0 }), seconds(hold));
        assert.ok(first.types.includes('rev') && first.states.has('rev'), 'charging fires rev and shows the rev state');
        assert.ok(run.player.rev > 0 && run.player.vx === 0, 'the hero holds still while revving');
        const charged = run.player.rev;
        const after = drive(run, idle, 1);
        assert.ok(after.types.includes('release') && after.types.includes('shake'), 'letting go fires release and shake');
        assert.equal(run.player.state, 'ball');
        return { rev: charged, vx: run.player.vx };
    }
    const quick = charge(0.1);
    const half = charge(0.4);
    const full = charge(R.REV_TIME + 0.2);
    const down = charge(R.REV_TIME + 0.2, 'down');
    assert.ok(quick.vx >= 700 && quick.vx < half.vx && half.vx < full.vx, `${quick.vx} < ${half.vx} < ${full.vx}`);
    assert.equal(full.rev, 1);
    within(full.vx, R.MAX_SPEED * 0.95, 'full charge launch', 0.01);
    assert.equal(down.vx, full.vx, 'holding down revs the same way');

    // Input that sends only whirlPressed: a tap from a standstill still
    // launches, at the minimum Rev-Whirl speed.
    const tap = R.createRun(c);
    drive(tap, (step) => ({ left: false, right: false, jump: false, jumpPressed: false, whirlPressed: step === 0 }), 2);
    within(tap.player.vx, 700, 'tap launch', 0.02);
});

test('down rolls into a ball once per press: holding down and → never flickers', () => {
    const flat = testCourse((t) => t.flat(9000));
    for (const speed of [100, 800, 1200]) {
        const run = bare(placed(flat, 300, speed));
        const { types, states } = drive(run, { ...right, down: true }, seconds(8));
        assert.ok(types.filter((type) => type === 'ball').length <= 1, `from ${speed}: ${types.filter((type) => type === 'ball').length} ball events`);
        assert.ok(!states.has('rev'), `from ${speed}: holding down on the move never revs`);
        assert.ok(run.player.state === 'run' && run.player.vx > 700, `from ${speed}: back to running at ${run.player.vx.toFixed(0)}`);
    }
    const roll = bare(placed(flat, 300, 800));
    drive(roll, right, 2);
    const press = drive(roll, (step) => ({ ...right, down: step < 30 }), seconds(0.3));
    assert.ok(press.types.includes('ball') && press.states.has('ball'), 'a fresh press of down at speed rolls');
});

test('the air whirl works once per jump and never lifts the hero', () => {
    const flat = testCourse((t) => t.flat(9000));
    const plain = arc(bare(placed(flat, 300, 800)), (step) => ({ ...right, jump: true, jumpPressed: step === 0 }), 300);
    const run = bare(placed(flat, 300, 800));
    let whirls = 0;
    let lowest = run.player.y;
    let airborne = 0;
    let rising = false;
    for (let step = 0; step < 300; step++) {
        const press = step > 0 && step % 12 === 0;
        const before = run.player.vy;
        R.update(run, { ...right, jump: true, jumpPressed: step === 0, whirlPressed: press });
        const whirled = run.events.some((event) => event.type === 'whirl');
        whirls += whirled ? 1 : 0;
        if (whirled && before > 0 && run.player.vy < 0) rising = true;
        run.events.length = 0;
        lowest = Math.min(lowest, run.player.y);
        if (run.player.floor === null) airborne++;
        else if (airborne > 0) break;
    }
    assert.equal(whirls, 1, 'one air whirl per airtime');
    assert.ok(!rising, 'an air whirl never turns a fall into a climb');
    assert.ok(airborne * R.STEP < plain.airSeconds * 1.35, `mashing kept the hero up ${(airborne * R.STEP).toFixed(2)}s (a jump is ${plain.airSeconds.toFixed(2)}s)`);

    // Landing hands the air whirl back.
    drive(run, right, seconds(0.2));
    const again = drive(run, (step) => ({ ...right, jump: true, jumpPressed: step === 0, whirlPressed: step === 20 }), 40);
    assert.ok(again.types.includes('whirl'), 'a new jump gets a new air whirl');
});

test('a hit with seeds scatters half of them (at most 20); they can be grabbed back after 0.6 s and fade after 3 s', () => {
    const flat = testCourse((t) => { t.flat(1200); t.enemy(t.x + 400, 0); t.flat(1400); });
    const anchor = flat.puffs[0][0];
    const run = bare(placed(flat, anchor - 30));
    run.seedCount = 12;
    const hit = drive(run, idle, 1);
    for (const type of ['hurt', 'scatter', 'shake']) assert.ok(hit.types.includes(type), `a hit fires ${type}`);
    assert.equal(run.seedCount, 6, 'half the seeds are kept');
    assert.equal(run.loose.length, 6, 'the other half scatter');
    assert.equal(run.player.state, 'hurt');
    assert.ok(run.player.vx < 0 && run.player.vy < 0, 'knocked back away from the puff');
    within(run.player.shield, 1.6, 'invulnerability', 0.02);
    const scatter = hit.events.find((event) => event.type === 'scatter');
    assert.ok(scatter.count === 6 && scatter.left === 6);

    // Too soon to grab: stand right on a seed for the first 0.5 s.
    drive(run, idle, seconds(0.5));
    assert.equal(run.seedCount, 6, 'loose seeds cannot be grabbed straight away');

    // Later, stand where a settled seed lies and it is collected.
    drive(run, idle, seconds(0.5));
    const seed = run.loose.find((entry) => entry.vy === 0 && R.surfaceAt(flat, entry.x) !== null);
    assert.ok(seed, 'scattered seeds bounce and settle on the ground');
    Object.assign(run.player, { x: seed.x, y: R.surfaceAt(flat, seed.x), vx: 0, vy: 0, floor: 'trail' });
    const grab = drive(run, idle, 1);
    assert.ok(run.seedCount > 6 && !run.loose.includes(seed), 'standing on a loose seed grabs it back');
    assert.ok(grab.types.includes('seed'));

    drive(run, idle, seconds(2.2));
    assert.equal(run.loose.length, 0, 'loose seeds vanish after 3 s');

    const big = bare(placed(flat, anchor - 30));
    big.seedCount = 45;
    drive(big, idle, 1);
    assert.equal(big.loose.length, 20, 'at most 20 seeds scatter');
    assert.equal(big.seedCount, 25);
});

test('a hit with no seeds knocks the hero out for a moment, then back to the checkpoint; spin balls pop enemies side-on', () => {
    const flat = testCourse((t) => { t.flat(1500); t.checkpoint(t.x - 1000); t.enemy(t.x + 400, 0); t.flat(1400); });
    const anchor = flat.puffs[0][0];
    const run = bare(placed(flat, anchor - 30));
    run.checkpoint = 0;
    const first = drive(run, idle, 1);
    assert.ok(first.types.includes('hurt') && !first.types.includes('respawn'), 'the knock-out shows before the respawn');
    assert.ok(first.events.find((event) => event.type === 'hurt').ko);
    assert.equal(run.player.state, 'hurt');
    let respawn = null;
    let steps = 1;
    while (!respawn && steps < seconds(2)) {
        const { events, states } = drive(run, { ...right, jump: true, jumpPressed: true }, 1);
        if (!respawn) assert.ok(states.has('hurt') || events.some((event) => event.type === 'respawn'), 'no control while knocked out');
        respawn = events.find((event) => event.type === 'respawn') ?? null;
        steps++;
    }
    assert.ok(respawn && respawn.cause === 'hit', 'then back to the checkpoint, for a hit');
    assert.ok(steps * R.STEP > 0.7 && steps * R.STEP < 1.1, `knocked out for ${(steps * R.STEP).toFixed(2)}s`);
    assert.equal(run.player.x, flat.checkpoints[0].x + 16);
    assert.equal(run.seedCount, 0);

    const rolling = placed(flat, anchor - 30, 600);
    rolling.player.ball = true;
    const roll = drive(rolling, idle, 1);
    assert.ok(roll.types.includes('pop') && !roll.types.includes('hurt'), 'a rolling spin ball pops a puff side-on');
    assert.equal(roll.events.find((event) => event.type === 'pop').kind, 'puff');
});

test('falling out of the world respawns at the checkpoint and keeps held seeds', () => {
    const fernfall = course('fernfall');
    const [from, to] = pits(fernfall)[0];
    const run = placed(fernfall, from - 100, 0);
    run.checkpoint = 0;
    run.seedCount = 7;
    Object.assign(run.player, { x: (from + to) / 2, y: fernfall.height - 40, floor: null, vy: 400 });
    let respawn = null;
    for (let step = 0; step < seconds(2) && !respawn; step++) {
        R.update(run, idle);
        respawn = run.events.find((event) => event.type === 'respawn') ?? null;
        run.events.length = 0;
    }
    assert.ok(respawn && respawn.cause === 'fall', `falling below deathY (${fernfall.deathY}) should respawn`);
    assert.equal(run.player.x, fernfall.checkpoints[0].x + 16);
    assert.equal(run.seedCount, 7);
});

test('after the finish line the hero lands, skids to a stop and celebrates while the clock stays stopped', () => {
    for (const c of R.courses) {
        const run = R.createRun(c);
        let steps = 0;
        while (!run.finished && steps++ < seconds(BUDGET_SECONDS)) {
            R.update(run, autopilot(run, R));
            run.events.length = 0;
        }
        const time = run.time;
        const speed = Math.abs(run.player.vx);
        const after = drive(run, { ...right, jump: true, jumpPressed: true, whirlPressed: true }, seconds(1.5));
        assert.equal(run.time, time, `${c.id}: the clock kept running`);
        assert.ok(run.settled && run.player.state === 'victory' && run.player.floor !== null, `${c.id}: ended in ${run.player.state}`);
        if (speed > 300) assert.ok(after.types.includes('skid') && after.states.has('skid'), `${c.id}: no skid from ${speed.toFixed(0)}`);
        assert.ok(!after.types.includes('jump') && !after.types.includes('whirl'), `${c.id}: input after the finish`);
        assert.ok(run.player.x - c.finish < 600, `${c.id}: slid ${Math.round(run.player.x - c.finish)}px past the line`);
    }
});

test('enemies: puffs drift, Bluster-bots walk and turn round, hoppers bounce', () => {
    const c = course('fernfall');
    const bot = c.puffs.findIndex(([, , kind]) => kind === 'bot');
    const hopper = c.puffs.findIndex(([, , kind]) => kind === 'hopper');
    const [anchor, range] = c.puffs[bot];
    const faces = new Set();
    let low = Infinity;
    let high = -Infinity;
    for (let time = 0; time < 10; time += 0.05) {
        const at = R.puffPosition(c, bot, time);
        assert.equal(at.kind, 'bot');
        faces.add(at.face);
        low = Math.min(low, at.x);
        high = Math.max(high, at.x);
        const next = R.puffPosition(c, bot, time + 0.05);
        assert.ok(Math.abs(next.x - at.x) <= 105 * 0.05 + 1e-6, 'bots walk at a steady pace');
        if (next.x > at.x + 1e-6) assert.equal(next.face, 1, 'a bot faces the way it walks');
    }
    assert.ok(faces.has(1) && faces.has(-1) && Math.abs(low - (anchor - range)) < 1 && Math.abs(high - (anchor + range)) < 1, 'walks the whole patrol both ways');

    let top = 0;
    let grounded = false;
    for (let time = 0; time < 4; time += 0.02) {
        const at = R.puffPosition(c, hopper, time);
        top = Math.max(top, at.lift);
        grounded ||= at.lift === 0;
        assert.ok(Math.abs(at.y + at.lift - R.groundAt(c, at.x)) < 1e-6);
    }
    assert.ok(top > 100 && top <= R.HOP_HEIGHT && grounded, `hoppers bounce ${top.toFixed(0)}px and touch down`);
    const still = R.puffPosition(c, 0, 3.3);
    assert.equal(still.x, c.puffs[0][0], 'the first puff stands still');
});

test('lifts carry a hero standing on them', () => {
    for (const c of R.courses.filter((entry) => entry.movers.length)) {
        const lift = c.movers[0];
        // Stand under the lift while it is down, jump straight up onto it.
        const run = placed(c, lift.x + lift.width / 2);
        let rode = 0;
        let highest = Infinity;
        for (let step = 0; step < seconds(lift.period); step++) {
            R.update(run, { ...idle, jump: step < 60, jumpPressed: step === 0 });
            run.events.length = 0;
            if (run.player.floor === lift) {
                rode++;
                highest = Math.min(highest, run.player.y);
            }
        }
        assert.ok(rode > seconds(1), `${c.id}: the hero got onto the lift`);
        assert.ok(highest < lift.y + lift.dy + 2, `${c.id}: rode up to ${highest.toFixed(0)} (top ${lift.y + lift.dy})`);
        const ledge = c.ledges.find((entry) => entry.x > lift.x + lift.width && entry.x < lift.x + lift.width + 60);
        assert.ok(ledge && Math.abs(ledge.y - (lift.y + lift.dy)) < 20, `${c.id}: a ledge waits at the top of the lift`);
    }
});

test('camera: a full second of runway ahead at run speed, holds still in loops, follows vertically and keeps ground in view', () => {
    const c = testCourse((t) => t.flat(9000));
    for (const width of [R.MIN_VIEW_WIDTH, 930, 1120]) {
        const run = placed(c, 6000, R.RUN_SPEED);
        const { x } = R.cameraTarget(run, width, 450);
        const runway = (x + width - run.player.x) / R.RUN_SPEED;
        assert.ok(runway >= 0.9, `${width}px view: ${runway.toFixed(2)}s of runway at run speed`);
        run.player.vx = 1250;
        const fast = R.cameraTarget(run, width, 450);
        assert.ok(fast.x + width - run.player.x >= x + width - run.player.x, 'more runway at speed');
        assert.ok(fast.x < run.player.x - 0.1 * width, 'the hero stays on screen');
    }

    // The smoothed camera keeps the runway (no lag eating the lead).
    const run = placed(c, 6000, R.RUN_SPEED);
    let camera = null;
    for (let frame = 0; frame < 120; frame++) {
        for (let step = 0; step < 2; step++) {
            run.player.x += run.player.vx * R.STEP;
            run.player.y = R.surfaceAt(c, run.player.x) ?? run.player.y;
        }
        camera = R.followCamera(camera, run, 960, 450, 1 / 60);
    }
    assert.ok((camera.x + 960 - run.player.x) / R.RUN_SPEED >= 0.9, `smoothed runway ${((camera.x + 960 - run.player.x) / R.RUN_SPEED).toFixed(2)}s`);

    // Vertical follow only on tall courses; the feet stay in the view.
    const short = testCourse((t) => t.flat(4000), 450);
    assert.equal(R.cameraTarget(placed(short, 1000), 960, 450).y, 0);
    for (const x of [1000, 9000, 20000, 30000]) {
        const tall = placed(course('fernfall'), x);
        const { y } = R.cameraTarget(tall, 960, 450);
        const screen = tall.player.y - y;
        assert.ok(screen > 120 && screen < 430, `feet at ${screen.toFixed(0)} px down the view at ${x}`);
    }

    // On a high ledge, the ground below stays in view.
    const fernfall = course('fernfall');
    const route = fernfall.ledges.find((ledge) => ledge.width >= 600);
    const high = placed(fernfall, route.x + 100);
    Object.assign(high.player, { y: route.y, floor: route });
    high.focusY = route.y;
    const ground = R.groundAt(fernfall, high.player.x);
    const { y } = R.cameraTarget(high, 960, 450);
    assert.ok(ground - y <= 450 - 20 && high.player.y - y > 80, `ground at ${(ground - y).toFixed(0)} px, feet at ${(high.player.y - y).toFixed(0)} px down the view`);

    // A small hop stays inside the dead zone.
    const hop = placed(fernfall, 1000);
    const before = R.cameraTarget(hop, 960, 450).y;
    let lowest = before;
    for (let step = 0; step < seconds(0.4); step++) {
        R.update(hop, { ...idle, jump: true, jumpPressed: step === 0 });
        lowest = Math.min(lowest, R.cameraTarget(hop, 960, 450).y);
    }
    assert.ok(before - lowest < 60, `a jump moved the camera ${before - lowest}px`);
});

test('fuzz: 60 s of seeded random input per course never breaks the engine', () => {
    for (const c of R.courses) {
        for (const seed of [1, 2]) {
            const random = mulberry32(seed * 7919 + c.length);
            const run = R.createRun(c);
            let controls = idle;
            let camera = null;
            for (let step = 0; step < seconds(60); step++) {
                if (step % 4 === 0) {
                    const jump = random() < 0.45;
                    const whirl = random() < 0.2;
                    controls = {
                        left: random() < 0.4, right: random() < 0.65, jump, whirl, down: random() < 0.12,
                        jumpPressed: jump && random() < 0.5, whirlPressed: whirl && random() < 0.5,
                    };
                } else {
                    controls = { ...controls, jumpPressed: false, whirlPressed: false };
                }
                R.update(run, controls);
                const p = run.player;
                for (const key of ['x', 'y', 'vx', 'vy', 'angle', 'speed', 'rev', 'wind', 'idleTime', 'hurtTime', 'shield', 'face', 'ko']) {
                    assert.ok(Number.isFinite(p[key]), `${c.id}#${seed} step ${step}: player.${key} = ${p[key]}`);
                }
                assert.ok(Math.abs(p.vx) <= R.MAX_SPEED && p.speed <= R.MAX_SPEED, `${c.id}#${seed} step ${step}: speed`);
                assert.ok(STATES.has(p.state), `${c.id}#${seed}: state ${p.state}`);
                assert.ok(p.rev >= 0 && p.rev <= 1 && p.angle > -Math.PI - 1e-9 && p.angle <= Math.PI + 1e-9);
                assert.ok(p.x >= 0 && p.x <= c.length && p.y <= c.deathY + 20 && p.y >= 50, `${c.id}#${seed}: position ${p.x},${p.y}`);
                const ground = R.surfaceAt(c, p.x);
                assert.ok(p.loop || ground === null || p.y <= ground + 3, `${c.id}#${seed} step ${step}: inside the ground at ${p.x.toFixed(1)}`);
                assert.ok(Number.isFinite(run.focusY) && run.seedCount >= 0);
                for (const loose of run.loose) assert.ok([loose.x, loose.y, loose.vx, loose.vy, loose.age].every(Number.isFinite));
                const target = R.cameraTarget(run, 960, 450);
                camera = R.followCamera(camera, run, 960, 450, R.STEP);
                assert.ok([target.x, target.y, camera.x, camera.y].every(Number.isFinite));
                for (const event of run.events) assert.ok(EVENT_TYPES.has(event.type), `unknown event ${event.type}`);
                run.events.length = 0;
            }
        }
    }
});
