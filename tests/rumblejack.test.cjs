'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

require('../games/rumblejack/js/levels.js');
require('../games/rumblejack/js/engine.js');
const { playCourse, autopilot, makeAutopilot, kidPilot, reactionPilot } = require('./rumblejack-autopilot.cjs');

const R = globalThis.Rumblejack;

// Recorded with tests/rumblejack-autopilot.cjs against the speed engine (run
// speed 800, loops, ramps, Rev-Whirl, seed scatter, Bluster-bots) and the
// section-built courses, keyed by stage id (each world's Act 1 and Act 2).
// Engine or course work should keep every course within TOLERANCE of these
// times; re-record only when a change to course feel is intended.
const RECORDED = {
    'fernfall-1': { time: 49.742, respawns: 0 },
    'emberglass-1': { time: 60.592, respawns: 0 },
    'cloudcap-1': { time: 61.717, respawns: 0 },
    'fernfall-2': { time: 60.592, respawns: 0 },
    'emberglass-2': { time: 56.4, respawns: 0 },
    'cloudcap-2': { time: 62.383, respawns: 0 },
};
// The same autopilot as a Little Devil (0.82x speed, slower enemies, nets).
const RECORDED_LITTLE = {
    'fernfall-1': { time: 60.933, respawns: 0 },
    'emberglass-1': { time: 74.175, respawns: 0 },
    'cloudcap-1': { time: 76.042, respawns: 0 },
    'fernfall-2': { time: 74.492, respawns: 0 },
    'emberglass-2': { time: 69.808, respawns: 0 },
    'cloudcap-2': { time: 77.067, respawns: 0 },
};
const TOLERANCE = 0.05;
const BUDGET_SECONDS = 120;
const EVENT_TYPES = new Set([
    'jump', 'land', 'whirl', 'spring', 'boost', 'pop', 'bump', 'respawn', 'seed', 'gem', 'checkpoint', 'finish',
    'skid', 'ball', 'rev', 'release', 'loop', 'ramp', 'hurt', 'scatter', 'shake', 'net',
]);
const STATES = new Set(['idle', 'run', 'skid', 'jump', 'ball', 'fall', 'rev', 'dash', 'hurt', 'loop', 'victory']);
// Speeds a hero can plausibly carry into a launcher, from a crawl to the cap.
const SWEEP = [300, 500, 800, 1000, 1240, 1350];

const idle = { left: false, right: false, jump: false, jumpPressed: false, whirlPressed: false, whirl: false, down: false };
const right = { ...idle, right: true };

function course(id) {
    // A stage id ('cloudcap-2'), or a world's id for its Act 1 course.
    const stage = id.includes('-') ? id : `${id}-1`;
    return R.courses.find((entry) => entry.stage === stage);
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
function placed(c, x, vx = 0, mode = 'big') {
    const run = R.createRun(c, { mode });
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

const results = new Map(R.courses.map((c) => [c.stage, playCourse(R, c, { maxSeconds: BUDGET_SECONDS })]));
const littleResults = new Map(R.courses.map((c) => [c.stage, playCourse(R, c, { maxSeconds: BUDGET_SECONDS * 1.4, mode: 'little' })]));

test('course data: six long courses (two acts a world) built from sections, each with loops, ramps, enemies and three gems', () => {
    assert.deepEqual(R.courses.map(({ stage }) => stage), Object.keys(RECORDED));
    // The map's worlds (game.js reads Rumblejack.worlds): every course is
    // one stage, Act 1 then Act 2, in its own world's look.
    assert.deepEqual(R.worlds.map(({ id }) => id), ['fernfall', 'emberglass', 'cloudcap', 'kelp', 'storm']);
    const staged = R.worlds.flatMap((world) => world.stages.map((stage) => ({ world, stage })));
    assert.equal(staged.length, R.courses.length);
    assert.equal(new Set(staged.map(({ stage }) => stage.course)).size, R.courses.length, 'each course is one stage');
    for (const world of R.worlds) {
        if (world.soon) {
            assert.equal(world.stages.length, 0);
            continue;
        }
        assert.deepEqual(world.stages.map(({ act }) => act), [1, 2], `${world.id} acts`);
        for (const { id, act, course: c } of world.stages) {
            assert.equal(id, `${world.id}-${act}`);
            assert.equal(c.stage, id);
            assert.ok(c.id === world.id && c.theme === world.id, `${id} wears ${world.id}'s look`);
            assert.ok(c.title && c.teaser, `${id} has a title and teaser`);
        }
    }
    assert.equal(new Set(R.courses.map(({ title }) => title)).size, R.courses.length, 'every stage has its own name');
    assert.equal(course('fernfall').title, 'Fernfall Run');
    for (const word of ['Rev-Whirl', 'loop', 'spin ball', 'Bluster-bot']) {
        assert.ok(course('fernfall').hints.some(([, , text]) => text.includes(word)), `fernfall should teach "${word}"`);
    }
    const { flightPhysics } = R;
    assert.deepEqual(flightPhysics, {
        GRAVITY: R.GRAVITY, RUN_SPEED: R.RUN_SPEED, AIR_ACCEL: R.AIR_ACCEL, JUMP_SPEED: R.JUMP_SPEED, CEILING: R.CEILING, BODY: R.BODY,
    }, 'levels.js traces seed arcs with the engine physics');

    for (const c of R.courses) {
        assert.ok(c.length >= 38000 && c.finish < c.length - 800, `${c.stage} length ${c.length}, finish ${c.finish}`);
        assert.ok(c.loops.length >= 2 && c.ramps.length >= 2 && c.springs.length >= 1 && c.pads.length >= 3, `${c.stage} set pieces`);
        assert.equal(c.gems.length, 3);
        const kinds = new Set(c.puffs.map(([, , kind = 'puff']) => kind));
        assert.ok(kinds.has('bot') && kinds.has('hopper') && kinds.has('puff'), `${c.stage} enemy mix ${[...kinds]}`);
        assert.ok(c.puffs.length >= 7, `${c.stage} has ${c.puffs.length} enemies`);
        assert.equal(c.deathY, c.height + 76);
        const marks = c.checkpoints.map(({ x }) => x / c.finish);
        [0, ...marks, 1].reduce((previous, mark) => {
            assert.ok(mark - previous <= 0.26, `${c.stage} checkpoint gap ${(mark - previous).toFixed(2)} is too long`);
            return mark;
        });

        for (const trail of c.trails) {
            for (const [x, y] of trail) assert.ok(y >= 150 && y <= c.height - 50, `${c.stage} trail at ${x},${y} leaves the world`);
        }
        assert.ok(c.seeds.every((seed, index) => index === 0 || c.seeds[index - 1].x <= seed.x), `${c.stage} seeds sorted by x`);
        assert.ok(c.seeds.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y) && y > 0 && y < c.height), `${c.stage} seeds in the world`);
        assert.ok(c.seeds.length >= 450, `${c.stage} has ${c.seeds.length} seeds`);
        for (const gem of c.gems) assert.ok(gem.y > 30 && gem.y < c.height, `${c.stage} gem at ${gem.x},${gem.y}`);
        for (const loop of c.loops) {
            // The trail runs on, flat, underneath every loop.
            for (const x of [loop.x - loop.r, loop.x, loop.x + loop.r]) {
                const ground = R.groundAt(c, x);
                assert.ok(ground !== null && Math.abs(ground - loop.y) < 1, `${c.stage} loop at ${loop.x} needs flat trail under it`);
            }
            assert.ok(loop.y - 2 * loop.r > 40, `${c.stage} loop at ${loop.x} pokes off the top of the world`);
        }
        for (const ramp of c.ramps) {
            assert.ok(R.groundAt(c, ramp.x) !== null && R.groundAt(c, ramp.x + ramp.w) !== null, `${c.stage} ramp at ${ramp.x} on the trail`);
            assert.ok(Math.abs(R.surfaceAt(c, ramp.x + ramp.w) - ramp.top) < 0.01 && ramp.top < ramp.y, `${c.stage} ramp top`);
        }
        for (const mover of c.movers) {
            assert.ok(mover.width > 100 && mover.period > 1 && mover.y + mover.dy > 120, `${c.stage} lift at ${mover.x}`);
        }

        // Keep features from piling on top of each other.
        const near = (x, from, to, margin) => x >= from - margin && x <= to + margin;
        for (const ramp of c.ramps) {
            for (const mark of c.checkpoints) assert.ok(!near(mark.x, ramp.x, ramp.x + ramp.w, 40), `${c.stage} checkpoint ${mark.x} on a ramp`);
            for (const spring of c.springs) assert.ok(!near(spring.x, ramp.x, ramp.x + ramp.w, 300), `${c.stage} spring ${spring.x} by a ramp`);
            for (const [anchor, range] of c.puffs) assert.ok(anchor + range < ramp.x || anchor - range > ramp.x + ramp.w, `${c.stage} enemy ${anchor} on a ramp`);
        }
        for (const loop of c.loops) {
            for (const mark of c.checkpoints) assert.ok(!near(mark.x, loop.x - loop.r, loop.x + loop.r, 40), `${c.stage} checkpoint ${mark.x} in a loop`);
            for (const spring of c.springs) assert.ok(!near(spring.x, loop.x - loop.r, loop.x + loop.r, 30), `${c.stage} spring ${spring.x} in a loop`);
            for (const [anchor, range] of c.puffs) assert.ok(anchor + range < loop.x - loop.r || anchor - range > loop.x + loop.r, `${c.stage} enemy ${anchor} in a loop`);
            for (const ledge of c.ledges) {
                const nearest = Math.max(ledge.x, Math.min(loop.x, ledge.x + ledge.width));
                assert.ok(Math.hypot(nearest - loop.x, ledge.y - (loop.y - loop.r)) > loop.r + 8, `${c.stage} ledge at ${ledge.x} cuts the loop at ${loop.x}`);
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
                assert.ok(hazard.to < exit || hazard.from > exit + loop.r + runway, `${c.stage} loop ${loop.x}: ${hazard.what} only ${Math.round(hazard.from - exit)} px after the exit`);
            }
            for (const spring of c.springs) assert.ok(spring.x < exit || spring.x > exit + loop.r + runway, `${c.stage} loop ${loop.x}: spring in the runout`);
        }
        for (const [from] of pits(c)) {
            // A fall into any pit costs at most a few seconds of running.
            const marks = c.checkpoints.filter((mark) => mark.x < from);
            const respawn = marks.length ? marks.at(-1).x + 16 : 128;
            assert.ok(from - respawn <= 6000, `${c.stage}: the pit at ${from} is ${from - respawn} px past its respawn point`);
        }
        for (const mark of c.checkpoints) {
            // Respawning puts the hero at mark.x + 16, standing: 900 px to get going.
            const start = mark.x + 16;
            for (const hazard of list) {
                assert.ok(hazard.to < start - 200 || hazard.from > start + 900, `${c.stage} checkpoint ${mark.x}: ${hazard.what} ${Math.round(hazard.from - start)} px from the respawn`);
            }
        }
        for (let index = 1; index < list.length; index++) {
            // A jump over an enemy carries ~660 px: leave room to land and jump again.
            const need = list[index - 1].pit ? 420 : 560;
            assert.ok(list[index].from - list[index - 1].to >= need, `${c.stage}: ${list[index - 1].what} then ${list[index].what} only ${Math.round(list[index].from - list[index - 1].to)} px apart`);
        }
    }
    // Hints: a new one never takes over mid-gap or comes back mid-loop, and
    // a pit's jump hint stays up until the hero is over it.
    for (const c of R.courses) {
        for (const [from, to, text, little] of c.hints) {
            assert.ok(typeof text === 'string' && text && (little === undefined || (typeof little === 'string' && little)), `${c.stage} hint at ${from}`);
            for (const [a, b] of pits(c)) assert.ok(from <= a || from >= b, `${c.stage}: "${text}" starts inside the pit ${a}-${b}`);
            for (const loop of c.loops) {
                assert.ok(to < loop.x - loop.r || from > loop.x + loop.r, `${c.stage}: "${text}" (${from}-${to}) overlaps the loop at ${loop.x}`);
            }
            if (/leap over the gap/i.test(text)) {
                const pit = pits(c).find(([a]) => a > from);
                assert.ok(pit && to >= pit[1], `${c.stage}: "${text}" ends at ${to}, before the gap ends at ${pit?.[1]}`);
            }
            // Little Devil wording never warns of a fall the nets would catch.
            if (little) assert.ok(!/lava below/i.test(little));
        }
    }
    // Every course's opening hint about its pits has Little Devil wording
    // when it would scare (there is no lava warning in Little Devil).
    for (const c of R.courses) {
        for (const [, , text, little] of c.hints) assert.ok(!/lava below/i.test(text) || little, `${c.stage}: "${text}" has no Little Devil wording`);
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
                    const label = `${c.stage} ${launcher.what} at ${speed}${whirl ? ' + air whirl' : ''}`;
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

test('golden replay: every course finishes within ±5% of recorded times with no respawns, through every loop and ramp', () => {
    for (const c of R.courses) {
        const recorded = RECORDED[c.stage];
        const result = results.get(c.stage);
        assert.equal(result.finished, true, `${c.stage} did not finish within ${BUDGET_SECONDS}s of play`);
        within(result.time, recorded.time, `${c.stage} finish time`);
        assert.ok(result.time >= 45, `${c.stage} is over in ${result.time}s`);
        assert.equal(result.respawns, recorded.respawns, `${c.stage} respawns`);
        assert.equal(result.loops, c.loops.length, `${c.stage}: the racing line runs every loop`);
        assert.equal(result.ramps, c.ramps.length, `${c.stage}: the racing line launches off every ramp`);
    }
});

test('the autopilot replays a course identically every time', () => {
    const c = R.courses[0];
    assert.deepEqual(playCourse(R, c, { maxSeconds: BUDGET_SECONDS }), results.get(c.stage));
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
        assert.ok(jumps >= 15, `${c.stage}: only ${jumps} jumps needed`);
        assert.ok(times.length >= 26, `${c.stage}: only ${times.length} beats in ${time}s`);
        assert.ok(time / times.length <= 2, `${c.stage}: a beat every ${(time / times.length).toFixed(2)}s`);
        assert.ok(longest <= 5.5, `${c.stage}: ${longest.toFixed(2)}s with nothing happening`);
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
        assert.ok(fastest <= R.MAX_SPEED, `${c.stage} reached ${fastest}`);
        assert.ok(fastest > R.RUN_SPEED * 1.25, `${c.stage} never got past running speed (${fastest})`);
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
            assert.ok(result.finished, `${c.stage}: the ${name} kid never finished`);
            assert.equal(result.respawns, 0, `${c.stage}: the ${name} kid fell ${result.respawns} times`);
            assert.ok(result.time < RECORDED[c.stage].time * 1.6, `${c.stage}: the ${name} kid took ${result.time}s`);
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
            assert.ok(result.finished && result.respawns === 0, `${c.stage} at ${viewWidth}: ${JSON.stringify(result)}`);
            assert.ok(result.hits <= 2, `${c.stage} at ${viewWidth}: ${result.hits} hits`);
        }
    }
});

test('nothing needs the held whirl or down keys: the first game.js input finishes every course', () => {
    const legacy = makeAutopilot({ legacy: true });
    for (const c of R.courses) {
        const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS, autopilot: legacy });
        assert.ok(result.finished && result.respawns === 0, `${c.stage}: ${JSON.stringify(result)}`);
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
        assert.ok(result.finished && result.respawns <= 1, `${c.stage}: ${JSON.stringify(result)}`);
        assert.equal(result.loops, c.loops.length, `${c.stage}: the masher skipped a loop`);
        assert.ok(highest >= 50, `${c.stage}: feet reached y ${highest}`);
        assert.ok(result.time > RECORDED[c.stage].time * 0.55, `${c.stage}: mashing finished in ${result.time}s`);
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
            assert.ok(found, `${c.stage} gem ${index} at ${gem.x},${gem.y} is out of reach`);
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
        assert.ok(worst <= 0.25, `${c.stage}: the angle jumped ${worst.toFixed(2)} rad in one step`);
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

test('a hit with seeds scatters half of them (at most 20): Big Devil sprays them high and mostly behind, grabbable after 0.6 s, gone after 2.5 s', () => {
    const flat = testCourse((t) => { t.flat(1200); t.enemy(t.x + 400, 0); t.flat(1400); });
    const anchor = flat.puffs[0][0];
    const run = bare(placed(flat, anchor - 30, 300));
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

    // A high fountain, mostly back the way the hero was heading (right).
    assert.ok(run.loose.every((seed) => seed.vy < -450 && seed.vx > -500 && seed.vx < 400), 'thrown up within the fan');
    const behind = run.loose.filter((seed) => seed.vx < 0).length;
    assert.ok(behind >= run.loose.length / 2, `${behind} of ${run.loose.length} thrown back`);
    const high = run.loose.filter((seed) => seed.vx < 0).every((seed) => run.loose.filter((other) => other.vx > 0).every((other) => seed.vy <= other.vy + 120));
    assert.ok(high, 'the seeds thrown back fly about as high or higher than the ones thrown on');
    assert.ok(run.loose.every((seed) => seed.life === 2.5));
    // Heading left, the fan turns round with the hero.
    const leftward = bare(placed(flat, anchor + 30, -300));
    leftward.seedCount = 12;
    leftward.player.face = -1;
    drive(leftward, idle, 1);
    assert.ok(leftward.loose.filter((seed) => seed.vx > 0).length >= 3, 'heading left, most seeds fly right');

    // Too soon to grab: meet a seed in the air for the first 0.5 s.
    function meet(seed) {
        Object.assign(run.player, { x: seed.x, y: seed.y + R.BODY, vx: seed.vx, vy: seed.vy, floor: null, ko: 0 });
        const before = run.seedCount;
        R.update(run, idle);
        run.events.length = 0;
        return run.seedCount > before;
    }
    drive(run, idle, seconds(0.3));
    assert.ok(!meet(run.loose[0]), 'loose seeds cannot be grabbed straight away');
    assert.equal(run.seedCount, 6);

    // Later, touching one grabs it back.
    drive(run, idle, seconds(0.4));
    const seed = run.loose.at(-1);
    assert.ok(meet(seed) && !run.loose.includes(seed), 'touching a loose seed grabs it back');
    assert.ok(run.seedCount >= 7 && run.seedCount + run.loose.length <= 12);

    drive(run, idle, seconds(1.9));
    assert.equal(run.loose.length, 0, 'loose seeds vanish after 2.5 s');

    const big = bare(placed(flat, anchor - 30));
    big.seedCount = 45;
    drive(big, idle, 1);
    assert.equal(big.loose.length, 20, 'at most 20 seeds scatter');
    assert.equal(big.seedCount, 25);

    // A Little Devil's few seeds drop in a low arc round the hero, for 3 s.
    const little = bare(placed(flat, anchor - 30, 300, 'little'));
    little.seedCount = 12;
    drive(little, idle, 1);
    assert.equal(little.loose.length, 3);
    assert.ok(little.loose.every((entry) => entry.life === 3 && entry.vy > -450), 'a gentle arc');
});

test('a hit costs seeds in Big Devil: a kid running straight on wins back 30-60% of them, a Little Devil nearly all', () => {
    for (const c of R.courses) {
        for (const mode of ['big', 'little']) {
            let lost = 0;
            let held = 0;
            const result = playCourse(R, c, {
                maxSeconds: BUDGET_SECONDS * 1.4, mode, autopilot: kidPilot({ foes: 0 }),
                onEvent: (event) => { if (event.type === 'scatter') lost += event.count; },
                onStep: (run) => { held = run.seedCount; },
            });
            const regrabbed = held - result.seeds + lost;
            const label = `${c.stage} ${mode}: ${result.hits} hits, ${regrabbed} of ${lost} seeds won back`;
            assert.ok(result.finished && result.hits >= 3 && lost > 0, label);
            if (mode === 'big') assert.ok(regrabbed >= 0.3 * lost && regrabbed <= 0.6 * lost, label);
            else assert.ok(regrabbed >= 0.85 * lost, label);
        }
    }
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
    for (const [c, mode] of R.courses.flatMap((entry) => [[entry, 'big'], [entry, 'little']])) {
        const run = R.createRun(c, { mode });
        let steps = 0;
        while (!run.finished && steps++ < seconds(BUDGET_SECONDS)) {
            R.update(run, autopilot(run, R));
            run.events.length = 0;
        }
        const time = run.time;
        const speed = Math.abs(run.player.vx);
        const after = drive(run, { ...right, jump: true, jumpPressed: true, whirlPressed: true }, seconds(1.5));
        assert.ok(run.finished, `${c.stage} ${mode}: never finished`);
        assert.equal(run.time, time, `${c.stage}: the clock kept running`);
        assert.ok(run.settled && run.player.state === 'victory' && run.player.floor !== null, `${c.stage} ${mode}: ended in ${run.player.state}`);
        if (speed > 300) assert.ok(after.types.includes('skid') && after.states.has('skid'), `${c.stage}: no skid from ${speed.toFixed(0)}`);
        assert.ok(!after.types.includes('jump') && !after.types.includes('whirl'), `${c.stage}: input after the finish`);
        assert.ok(run.player.x - c.finish < 600, `${c.stage}: slid ${Math.round(run.player.x - c.finish)}px past the line`);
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
        assert.ok(rode > seconds(1), `${c.stage}: the hero got onto the lift`);
        assert.ok(highest < lift.y + lift.dy + 2, `${c.stage}: rode up to ${highest.toFixed(0)} (top ${lift.y + lift.dy})`);
        const ledge = c.ledges.find((entry) => entry.x > lift.x + lift.width && entry.x < lift.x + lift.width + 60);
        assert.ok(ledge && Math.abs(ledge.y - (lift.y + lift.dy)) < 20, `${c.stage}: a ledge waits at the top of the lift`);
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

test('camera: every loop is framed whole, its back rim well in from the screen edge, with no jump in the pan', () => {
    for (const width of [R.MIN_VIEW_WIDTH, 960, 1120]) {
        for (const c of R.courses) {
            const run = R.createRun(c);
            let camera = null;
            let previous = null;
            let speed = null;
            let steps = 0;
            const rims = new Map();
            while (!run.finished && steps++ < seconds(BUDGET_SECONDS)) {
                R.update(run, autopilot(run, R));
                run.events.length = 0;
                if (steps % 2) continue;
                camera = R.followCamera(camera, run, width, R.VIEW_HEIGHT, 1 / 60);
                if (previous !== null) {
                    const pan = camera.x - previous;
                    if (speed !== null) assert.ok(Math.abs(pan - speed) < 30, `${c.stage} at ${width}: the pan jumped ${(pan - speed).toFixed(1)} px`);
                    speed = pan;
                }
                previous = camera.x;
                const p = run.player;
                if (!p.loop) continue;
                const ring = c.loops[p.loop.index];
                rims.set(ring.x, Math.min(rims.get(ring.x) ?? Infinity, ring.x - ring.r - camera.x));
                assert.ok(ring.x + ring.r - camera.x < width - 100, `${c.stage} at ${width}: the loop at ${ring.x} runs off the right`);
            }
            assert.equal(rims.size, c.loops.length, `${c.stage}: every loop was run`);
            for (const [x, rim] of rims) assert.ok(rim >= 0.1 * width, `${c.stage} at ${width}: the loop at ${x} sits ${rim.toFixed(0)} px from the edge`);
        }
    }
});

test('fuzz: 60 s of seeded random input per course never breaks the engine, in either mode', () => {
    for (const [c, mode] of R.courses.flatMap((entry) => [[entry, 'big'], [entry, 'little']])) {
        for (const seed of [1, 2]) {
            const random = mulberry32(seed * 7919 + c.length + (mode === 'little' ? 101 : 0));
            const run = R.createRun(c, { mode });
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
                    assert.ok(Number.isFinite(p[key]), `${c.stage}#${seed} step ${step}: player.${key} = ${p[key]}`);
                }
                assert.ok(Math.abs(p.vx) <= R.MAX_SPEED && p.speed <= R.MAX_SPEED, `${c.stage}#${seed} step ${step}: speed`);
                assert.ok(STATES.has(p.state), `${c.stage}#${seed}: state ${p.state}`);
                assert.ok(p.rev >= 0 && p.rev <= 1 && p.angle > -Math.PI - 1e-9 && p.angle <= Math.PI + 1e-9);
                assert.ok(p.x >= 0 && p.x <= c.length && p.y <= c.deathY + 20 && p.y >= 50, `${c.stage}#${seed}: position ${p.x},${p.y}`);
                const ground = R.surfaceAt(c, p.x);
                assert.ok(p.loop || ground === null || p.y <= ground + 3, `${c.stage}#${seed} step ${step}: inside the ground at ${p.x.toFixed(1)}`);
                assert.ok(Number.isFinite(run.focusY) && run.seedCount >= 0 && Number.isInteger(run.seedCount));
                assert.ok(Number.isFinite(run.enemyTime) && run.enemyTime <= run.time + 1e-9);
                for (const loose of run.loose) assert.ok([loose.x, loose.y, loose.vx, loose.vy, loose.age].every(Number.isFinite));
                const target = R.cameraTarget(run, 960, 450);
                camera = R.followCamera(camera, run, 960, 450, R.STEP);
                assert.ok([target.x, target.y, camera.x, camera.y].every(Number.isFinite));
                for (const event of run.events) {
                    assert.ok(EVENT_TYPES.has(event.type), `unknown event ${event.type}`);
                    assert.ok(Number.isFinite(event.x) && Number.isFinite(event.y), `${event.type} at ${event.x},${event.y}`);
                    if (mode === 'little') assert.ok(!(event.type === 'respawn' && event.cause === 'fall'), `${c.stage}#${seed}: a Little Devil fell out of the world`);
                    if (event.type === 'net') assert.equal(mode, 'little', 'nets are Little Devil only');
                }
                run.events.length = 0;
            }
        }
    }
});

// ------------------------------------------------------- Little Devil mode

// Where a hero in a pit's net comes down: { floor, x, bounces, respawn }.
function bounceOut(c, x, vx, controls, mode = 'little') {
    const net = R.createRun(c, { mode }).nets.find((entry) => x >= entry.x && x <= entry.x + entry.w);
    const run = bare(placed(c, x, vx, mode));
    run.popped = new Set(c.puffs.map((_, index) => index));
    Object.assign(run.player, { y: net.y - 30, vy: 300, floor: null, prevX: x, prevY: net.y - 30 });
    let bounces = 0;
    for (let step = 0; step < seconds(5); step++) {
        R.update(run, typeof controls === 'function' ? controls(step) : controls);
        for (const event of run.events) {
            if (event.type === 'respawn') return { respawn: event.cause, bounces };
            if (event.type !== 'net') continue;
            bounces++;
            assert.ok(event.x >= net.x && event.x <= net.x + net.w && event.y === net.y, `net event at ${event.x},${event.y}`);
        }
        run.events.length = 0;
        const p = run.player;
        assert.ok(!(p.x > net.x && p.x < net.x + net.w && p.y > net.y + 1e-6), `${c.stage}: below the net at ${p.x.toFixed(0)},${p.y.toFixed(1)}`);
        if (p.floor !== null && step > 2) return { floor: p.floor, x: p.x, bounces, time: step * R.STEP };
    }
    return { bounces };
}

test('modes: R.features declares modes, rev and loops; createRun plays Big Devil unless asked for Little Devil', () => {
    assert.ok(Array.isArray(R.features));
    for (const name of ['modes', 'rev', 'loops']) assert.ok(R.features.includes(name), `R.features lacks ${name}`);
    const c = R.courses[0];
    assert.equal(R.createRun(c).mode, 'big');
    assert.equal(R.createRun(c, { mode: 'big' }).mode, 'big');
    assert.equal(R.createRun(c, { mode: 'little' }).mode, 'little');
    assert.equal(R.createRun(c, { mode: 'turbo' }).mode, 'big', 'an unknown mode plays Big Devil');
    assert.deepEqual(R.createRun(c).nets, [], 'Big Devil has no nets');

    // The enemy clock: run.time in Big Devil, 0.8x in Little Devil.
    const big = R.createRun(c);
    const little = R.createRun(c, { mode: 'little' });
    assert.ok(big.enemyTime === 0 && little.enemyTime === 0);
    drive(big, right, seconds(3));
    drive(little, right, seconds(3));
    assert.equal(big.enemyTime, big.time);
    assert.ok(Math.abs(little.enemyTime / little.time - 0.8) < 1e-9, `enemy clock ratio ${little.enemyTime / little.time}`);
});

test('Little Devil runs at 0.82x: top running speed, Rev-Whirl, dash and downhill cap; Big Devil keeps 800 and 1350', () => {
    const flat = testCourse((t) => t.flat(9000));
    const top = {};
    const rev = {};
    for (const mode of ['big', 'little']) {
        const run = bare(placed(flat, 300, 0, mode));
        let fastest = 0;
        for (let step = 0; step < seconds(1.5); step++) {
            R.update(run, right);
            fastest = Math.max(fastest, run.player.vx);
        }
        top[mode] = fastest;
        const charge = bare(placed(flat, 300, 0, mode));
        drive(charge, (step) => ({ ...idle, whirl: true, whirlPressed: step === 0 }), seconds(R.REV_TIME + 0.2));
        drive(charge, idle, 1);
        rev[mode] = charge.player.vx;
    }
    within(top.big, R.RUN_SPEED, 'Big Devil run speed', 0.005);
    within(top.little / top.big, 0.82, 'Little Devil run speed ratio', 0.01);
    within(rev.big, R.MAX_SPEED * 0.95, 'Big Devil full Rev-Whirl', 0.01);
    within(rev.little / rev.big, 0.82, 'Little Devil Rev-Whirl ratio', 0.005);

    // Nothing a Little Devil does goes past 0.82x MAX_SPEED: the big
    // downhill, gusts and a whirl-mashing autopilot over every course.
    const cap = R.MAX_SPEED * 0.82 + 1e-9;
    for (const c of R.courses) {
        let fastest = 0;
        let count = 0;
        const masher = (run) => ({ ...autopilot(run, R), whirl: false, whirlPressed: ++count % 30 === 0 });
        const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS * 1.4, mode: 'little', autopilot: masher, onStep: (run) => { fastest = Math.max(fastest, Math.abs(run.player.vx), run.player.speed); } });
        assert.ok(result.finished, `${c.stage}: the Little Devil masher never finished`);
        assert.ok(fastest <= cap, `${c.stage}: a Little Devil reached ${fastest.toFixed(0)}`);
        assert.ok(fastest > R.RUN_SPEED * 0.82 * 1.25, `${c.stage}: a Little Devil never sped up past running (${fastest.toFixed(0)})`);
        assert.equal(result.loops, c.loops.length, `${c.stage}: the Little Devil masher skipped a loop`);
    }
});

test('Little Devil: a hit costs at most 3 seeds (half of a small haul), and none at all still knocks out', () => {
    const flat = testCourse((t) => { t.flat(1500); t.checkpoint(t.x - 1000); t.enemy(t.x + 400, 0); t.flat(1400); });
    const anchor = flat.puffs[0][0];
    for (const [held, lost] of [[45, 3], [7, 3], [6, 3], [4, 2], [2, 1], [1, 1]]) {
        const run = bare(placed(flat, anchor - 30, 0, 'little'));
        run.seedCount = held;
        const { events } = drive(run, idle, 1);
        const scatter = events.find((event) => event.type === 'scatter');
        assert.ok(scatter, `holding ${held}: a hit scatters seeds`);
        assert.equal(scatter.count, lost, `holding ${held}`);
        assert.equal(run.seedCount, held - lost);
        assert.equal(scatter.left, held - lost);
        assert.equal(run.loose.length, lost);
    }
    const empty = bare(placed(flat, anchor - 30, 0, 'little'));
    empty.checkpoint = 0;
    const first = drive(empty, idle, 1);
    assert.ok(first.events.find((event) => event.type === 'hurt')?.ko, 'a hit with no seeds is a knock-out');
    const later = drive(empty, idle, seconds(1.2));
    assert.equal(later.events.find((event) => event.type === 'respawn')?.cause, 'hit');
    assert.equal(empty.seedCount, 0);
});

test('Little Devil: enemies move on run.enemyTime (0.8x), and they collide where that clock puts them', () => {
    const c = course('fernfall');
    const bot = c.puffs.findIndex(([, , kind]) => kind === 'bot');
    // A moment when the slow clock and the real one put the bot far apart.
    let when = null;
    for (let time = 5; time < 120 && when === null; time += 0.25) {
        const slow = R.puffPosition(c, bot, time * 0.8);
        const fast = R.puffPosition(c, bot, time);
        if (Math.abs(slow.x - fast.x) > 150) when = { time, slow, fast };
    }
    assert.ok(when, 'the two clocks disagree somewhere');
    function standAt(x) {
        const run = bare(placed(c, x, 0, 'little'));
        run.seedCount = 10;
        run.time = when.time - R.STEP;
        R.update(run, idle);
        assert.ok(Math.abs(run.enemyTime - when.time * 0.8) < 1e-9);
        return run.events.some((event) => event.type === 'hurt');
    }
    assert.ok(standAt(when.slow.x), 'standing where run.enemyTime puts the bot is a hit');
    assert.ok(!standAt(when.fast.x), 'standing where run.time would put it is safe');

    // A bot's patrol takes 1/0.8 as long in real time.
    const run = R.createRun(c, { mode: 'little' });
    run.started = true;
    const positions = [];
    for (let step = 0; step < seconds(4); step++) {
        R.update(run, idle);
        positions.push(R.puffPosition(c, bot, run.enemyTime).x);
    }
    const fastest = Math.max(...positions.slice(1).map((x, index) => Math.abs(x - positions[index]))) / R.STEP;
    assert.ok(fastest <= 105 * 0.8 + 1e-6 && fastest > 105 * 0.8 - 1, `Little Devil bots walk at ${fastest.toFixed(1)} px/s`);
});

test('Little Devil: a safety net hangs across every pit, below both lips and any ledge inside it', () => {
    for (const c of R.courses) {
        const { nets } = R.createRun(c, { mode: 'little' });
        const gaps = pits(c);
        assert.equal(nets.length, gaps.length, `${c.stage}: ${nets.length} nets for ${gaps.length} pits`);
        gaps.forEach(([from, to], index) => {
            const net = nets[index];
            assert.deepEqual([net.x, net.x + net.w], [from, to], `${c.stage}: the net spans the pit ${from}-${to} post to post`);
            const lips = Math.max(R.groundAt(c, from), R.groundAt(c, to));
            assert.ok(net.y >= lips + 40 && net.y <= lips + 120, `${c.stage} pit ${from}: net ${net.y} vs lips ${lips}`);
            assert.ok(net.y < c.height - 20 && net.y < c.deathY - 40, `${c.stage} pit ${from}: the net is inside the world`);
            for (const ledge of c.ledges) {
                if (ledge.x < to && ledge.x + ledge.width > from) assert.ok(ledge.y <= net.y - 40, `${c.stage}: ledge ${ledge.x} sits on the net`);
            }
        });
    }
});

test('Little Devil: landing in a net flings the hero out onto solid ground, never out of the world', () => {
    const controls = { none: idle, right, left: { ...idle, left: true } };
    let total = 0;
    for (const c of R.courses) {
        for (const net of R.createRun(c, { mode: 'little' }).nets) {
            for (let k = 0; k <= 6; k++) {
                const x = net.x + 2 + (net.w - 4) * k / 6;
                for (const vx of [-500, 0, 500]) {
                    for (const [name, held] of Object.entries(controls)) {
                        const label = `${c.stage} net ${net.x}+${net.w} from ${x.toFixed(0)} at ${vx}, holding ${name}`;
                        const out = bounceOut(c, x, vx, held);
                        assert.ok(!out.respawn, `${label}: respawned (${out.respawn})`);
                        assert.ok(out.floor, `${label}: never landed (${out.bounces} bounces)`);
                        assert.ok(out.bounces <= 2, `${label}: ${out.bounces} bounces`);
                        if (out.floor === 'trail') assert.ok(R.groundAt(c, out.x) !== null);
                        total += out.bounces;
                    }
                }
            }
        }
    }
    assert.ok(total > 1000, `only ${total} bounces`);

    // Heading on, the bounce lands ahead; with no speed and facing back, behind.
    const [from, to] = pits(course('fernfall'))[0];
    assert.ok(bounceOut(course('fernfall'), (from + to) / 2, 300, idle).x > to, 'flung forward out of the pit');
    assert.ok(bounceOut(course('fernfall'), from + 40, -300, idle).x < from, 'flung back the way the hero came');

    // Crawling off a ramp's tip into its pit lands in the net too.
    for (const c of R.courses) {
        for (const net of R.createRun(c, { mode: 'little' }).nets) {
            const ramp = c.ramps.find((entry) => Math.abs(entry.x + entry.w - net.x) < 2);
            if (!ramp) continue;
            const run = bare(placed(c, net.x - 4, 100, 'little'));
            run.player.y = R.surfaceAt(c, net.x - 4);
            const { types } = drive(run, right, seconds(3));
            assert.ok(types.includes('net') && !types.includes('respawn') && run.player.floor !== null, `${c.stage} ramp ${ramp.x}: ${types.join(',')}`);
            assert.ok(run.player.x > net.x + net.w, `${c.stage} ramp ${ramp.x}: bounced out onto the far side`);
        }
    }
});

test('Little Devil: a kid who never jumps a pit is caught by every net and still finishes', () => {
    for (const c of R.courses) {
        for (const options of [{ pits: false }, { pits: false, tap: true, foes: 90 }]) {
            const caught = new Set();
            const result = playCourse(R, c, {
                maxSeconds: BUDGET_SECONDS * 1.4,
                mode: 'little',
                autopilot: kidPilot(options),
                onEvent: (event, run) => {
                    if (event.type === 'net') caught.add(run.nets.findIndex((net) => event.x >= net.x && event.x <= net.x + net.w));
                    if (event.type === 'respawn') assert.notEqual(event.cause, 'fall', `${c.stage}: a Little Devil fell out of the world`);
                },
            });
            assert.ok(result.finished && result.respawns === 0, `${c.stage} ${JSON.stringify(options)}: ${JSON.stringify(result)}`);
            // Every pit not already cleared by a ramp's throw needed its net.
            const { nets } = R.createRun(c, { mode: 'little' });
            nets.forEach((net, index) => {
                if (c.ramps.some((ramp) => Math.abs(ramp.x + ramp.w - net.x) < 2)) return;
                assert.ok(caught.has(index), `${c.stage}: the pit at ${net.x} never caught the hero`);
            });
        }
        // Without nets the same kid falls out of the world.
        const big = playCourse(R, c, { maxSeconds: 40, autopilot: kidPilot({ pits: false }) });
        assert.ok(big.respawns > 0 && big.nets === 0, `${c.stage}: Big Devil has no nets (${JSON.stringify(big)})`);
    }
});

test('Little Devil: every loop can still be entered, even without its wind gust', () => {
    for (const c of R.courses) {
        const noGust = { ...c, pads: [] };
        for (const [index, loop] of c.loops.entries()) {
            for (const [label, track] of [['with its gust', c], ['without a gust', noGust]]) {
                const run = placed(track, loop.x - 360 - loop.r + 5, 0, 'little');
                run.seeds = new Set(c.seeds.map((_, seed) => seed));
                let entry = null;
                let approach = 0;
                for (let step = 0; step < seconds(3) && entry === null; step++) {
                    if (run.player.x < loop.x) approach = run.player.vx;
                    R.update(run, right);
                    if (run.events.some((event) => event.type === 'loop')) entry = run.player.loop;
                    run.events.length = 0;
                }
                assert.ok(entry && entry.index === index, `${c.stage} loop ${loop.x} ${label}: not entered (approach ${approach.toFixed(0)})`);
                assert.ok(approach >= run.tune.loop, `${c.stage} loop ${loop.x} ${label}: approach ${approach.toFixed(0)}`);
                // The loop goes all the way round and out.
                const { types } = drive(run, right, seconds(3));
                assert.ok(!run.player.loop && run.player.x > loop.x + loop.r && !types.includes('respawn'), `${c.stage} loop ${loop.x} ${label}: stuck in the loop`);
            }
        }
    }
});

test('Little Devil golden replay: every course finishes through every loop in about 1.22x the Big Devil time', () => {
    for (const c of R.courses) {
        const result = littleResults.get(c.stage);
        assert.equal(result.mode, 'little');
        assert.equal(result.finished, true, `${c.stage} did not finish`);
        within(result.time, RECORDED_LITTLE[c.stage].time, `${c.stage} Little Devil finish time`);
        assert.equal(result.respawns, RECORDED_LITTLE[c.stage].respawns, `${c.stage} respawns`);
        assert.equal(result.loops, c.loops.length, `${c.stage}: the Little Devil racing line runs every loop`);
        assert.equal(result.ramps, c.ramps.length, `${c.stage}: the Little Devil racing line launches off every ramp`);
        const ratio = result.time / results.get(c.stage).time;
        assert.ok(ratio > 1.15 && ratio < 1.3, `${c.stage}: Little Devil takes ${ratio.toFixed(3)}x as long`);
    }
});

test('Little Devil fairness: imperfect and slow-reacting kids finish every course with no falls', () => {
    const kids = {
        plain: {}, attacker: { foes: 90 }, early: { reach: 250 }, late: { reach: 16, delay: 10 },
        tapper: { tap: true }, stutter: { stutter: 60 }, tapAttacker: { tap: true, foes: 90 },
    };
    for (const c of R.courses) {
        for (const [name, options] of Object.entries(kids)) {
            const result = playCourse(R, c, { maxSeconds: BUDGET_SECONDS * 1.4, mode: 'little', autopilot: kidPilot(options) });
            assert.ok(result.finished, `${c.stage}: the ${name} kid never finished`);
            assert.equal(result.respawns, 0, `${c.stage}: the ${name} kid fell ${result.respawns} times`);
            assert.ok(result.time < RECORDED_LITTLE[c.stage].time * 1.6, `${c.stage}: the ${name} kid took ${result.time}s`);
        }
        const reaction = playCourse(R, c, { maxSeconds: BUDGET_SECONDS * 1.4, mode: 'little', autopilot: reactionPilot({ viewWidth: R.MIN_VIEW_WIDTH, delay: 0.7 }) });
        assert.ok(reaction.finished && reaction.respawns === 0, `${c.stage}: the slow-reacting kid ${JSON.stringify(reaction)}`);
    }
});

test('air whirls just above any uphill slope or ramp never sink into the ground, in either mode', () => {
    let cases = 0;
    for (const c of R.courses) {
        const slopes = c.ramps.map((ramp) => [ramp.x, ramp.x + ramp.w]);
        for (const trail of c.trails) {
            for (let index = 1; index < trail.length; index++) {
                const [x0, y0] = trail[index - 1];
                const [x1, y1] = trail[index];
                if (x1 - x0 >= 12 && y1 < y0) slopes.push([x0, x1]);
            }
        }
        assert.ok(slopes.length >= 3 && slopes.length > c.ramps.length, `${c.stage}: ${slopes.length} uphill slopes`);
        for (const mode of ['big', 'little']) {
            for (const [from, to] of slopes) {
                for (let k = 0; k <= 6; k++) {
                    const x = from - 20 + (to - from + 20) * k / 6;
                    const ground = R.surfaceAt(c, x);
                    if (ground === null) continue;
                    for (const vx of [300, 800, 1350, -700]) {
                        for (const vy of [-400, -100, 0, 300, 1150]) {
                            for (const gap of [0.5, 4, 10]) {
                                cases++;
                                const run = bare(placed(c, x, vx, mode));
                                run.popped = new Set(c.puffs.map((_, puff) => puff));
                                Object.assign(run.player, { y: ground - gap, vy, floor: null, prevY: ground - gap });
                                for (let step = 0; step < 60; step++) {
                                    R.update(run, { ...(vx > 0 ? right : { ...idle, left: true }), whirlPressed: step === 0, whirl: step < 10 });
                                    const p = run.player;
                                    const under = R.surfaceAt(c, p.x);
                                    const label = `${c.stage} ${mode} slope ${from}-${to}: whirl at ${x.toFixed(0)}, ${vx}/${vy}, ${gap}px up, step ${step}`;
                                    assert.ok(!run.events.some((event) => event.type === 'respawn'), `${label}: fell out of the world`);
                                    assert.ok(p.loop || under === null || p.y <= under + 3, `${label}: feet ${(p.y - under).toFixed(1)}px inside the ground at ${p.x.toFixed(0)}`);
                                    run.events.length = 0;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    assert.ok(cases > 10000, `${cases} whirls`);
});
