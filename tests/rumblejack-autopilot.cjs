'use strict';

// Deterministic pilots for the Rumblejack replay and fairness tests.
//
// A pilot looks only at the run state (player position, speed, floor, rev
// charge and wind, plus the course geometry through Rumblejack.groundAt,
// Rumblejack.rampAt and Rumblejack.puffPosition) and decides which keys a
// player would be holding. Those keys become the controls object the engine
// reads through keyControls(), the same held / freshly-pressed mapping
// game.js builds from keydown events. Nothing random or clock-based is
// involved, so a course always replays identically against a given engine.
//
// autopilot plays like a confident kid: always holding right, Rev-Whirling
// from a standstill (the start and after a respawn), jumping pits and steps
// at the edge, hopping along high routes, spin-jumping into enemies, and
// letting loops, ramps, springs and wind gusts do their thing.
//
// kidPilot plays like a less sure kid (late or early jumps, tapped jumps, a
// stuttering → key, no attacking), and reactionPilot only reacts to what the
// camera shows, a reaction time after it comes into view.

// How far ahead of the feet the pilot looks for a missing trail before
// jumping: at least GAP_LOOKAHEAD px, more at high speed.
const GAP_LOOKAHEAD = 64;
const GAP_TIME = 0.06;
const GAP_SAMPLE = 8;
// A step up taller than this is a wall to jump.
const WALL = 26;
// Spin-jump into a puff when it is this close ahead (px, or seconds of travel).
const PUFF_NEAR = 70;
const PUFF_TIME = 0.08;
const THREAT_TIME = 0.3;
// Charge the Rev-Whirl to this much before letting go.
const REV_CHARGE = 0.6;
const STOPPED = 60;

function rampBetween(R, run, from, to) {
    if (!R.rampAt) return false;
    for (let x = from; x <= to; x += GAP_SAMPLE) {
        if (R.rampAt(run.course, x) !== null) return true;
    }
    return false;
}

// A pit ahead needs a jump, unless a ramp tip comes first: the ramp launches
// the hero over it far better than a jump would.
function gapAhead(R, run, p) {
    // On a ledge the ledge's own end decides (ledgeRunsOut).
    if (p.vx <= 0 || (p.floor !== null && p.floor !== 'trail')) return false;
    const reach = Math.max(GAP_LOOKAHEAD, p.vx * GAP_TIME);
    for (let distance = GAP_SAMPLE; distance <= reach; distance += GAP_SAMPLE) {
        if (R.groundAt(run.course, p.x + distance) === null) {
            return !(p.vx >= 300 && rampBetween(R, run, p.x, p.x + distance));
        }
    }
    return false;
}

// A step up in the trail ahead (a wall taller than the hero can just run
// up) needs a jump too.
function wallAhead(R, run, p) {
    if (p.vx < 0 || p.floor !== 'trail') return false;
    const reach = Math.max(GAP_LOOKAHEAD, p.vx * GAP_TIME);
    for (let distance = GAP_SAMPLE; distance <= reach; distance += GAP_SAMPLE) {
        const ground = R.groundAt(run.course, p.x + distance);
        if (ground !== null && p.y - ground > WALL) return true;
    }
    return false;
}

// Standing on a ledge whose far end drops into a pit, meets a trail that
// sits higher than the ledge (the low ledges tucked inside gaps), or has
// another ledge of the high route ahead, needs a jump.
function ledgeRunsOut(R, run, p) {
    if (p.floor === null || p.floor === 'trail' || !Number.isFinite(p.floor.width)) return false;
    const edge = p.floor.x + p.floor.width;
    if (edge - p.x > Math.max(GAP_LOOKAHEAD, p.vx * GAP_TIME)) return false;
    const beyond = R.groundAt(run.course, edge + 4);
    if (beyond === null || beyond < p.y) return true;
    return run.course.ledges.some((ledge) => ledge !== p.floor && ledge.x > edge && ledge.x - edge < 260 && Math.abs(ledge.y - p.y) < 90);
}

// The clock enemies move on (run.enemyTime: slower in Little Devil mode)
// and how fast it runs against run.time.
function enemyClock(run) {
    return { now: run.enemyTime ?? run.time, rate: run.tune?.enemies ?? 1 };
}

// How soon (seconds) a running hero would bump into an enemy on the ground,
// predicting where walking Bluster-bots and hoppers will be by then.
function threat(R, run, p) {
    const { course } = run;
    const near = [];
    for (let index = 0; index < course.puffs.length; index++) {
        if (run.popped.has(index)) continue;
        const anchor = course.puffs[index][0];
        const range = course.puffs[index][1] ?? 0;
        if (anchor + range < p.x - 60 || anchor - range > p.x + Math.max(400, p.vx * 0.5)) continue;
        near.push(index);
    }
    if (!near.length) return Infinity;
    const clock = enemyClock(run);
    for (let ahead = 0; ahead <= THREAT_TIME; ahead += 1 / 120) {
        const x = p.x + p.vx * ahead;
        for (const index of near) {
            const enemy = R.puffPosition(course, index, clock.now + ahead * clock.rate);
            if (Math.abs(enemy.x - x) <= 40 && p.y >= enemy.y - 38 && p.y <= enemy.y + 54) return ahead;
        }
    }
    return Infinity;
}

function intents(R, run) {
    const p = run.player;
    const grounded = p.floor !== null;
    let jump = grounded && !p.revving && (gapAhead(R, run, p) || wallAhead(R, run, p) || ledgeRunsOut(R, run, p));

    if (grounded && !p.ball && p.whirl === 0 && p.shield === 0) {
        if (threat(R, run, p) <= Math.max(PUFF_TIME, PUFF_NEAR / Math.max(1, Math.abs(p.vx)))) jump = true;
    }

    // Rev-Whirl from a standstill, then let go once it is charged.
    const whirl = grounded && p.hurtTime === 0 && (p.revving ? p.rev < REV_CHARGE : Math.abs(p.vx) < STOPPED && !p.loop);
    return { left: false, right: true, jump, whirl };
}

// Turns the keys a player holds into the engine's controls, the way game.js
// does: a press counts once, on the step the key goes down. `legacy` drops
// the held whirl and down keys, like the first game.js that only sent
// whirlPressed.
function keyControls(keys, last, legacy = false) {
    const controls = {
        left: Boolean(keys.left), right: Boolean(keys.right), jump: Boolean(keys.jump),
        jumpPressed: Boolean(keys.jump && !last.jump), whirlPressed: Boolean(keys.whirl && !last.whirl),
        whirl: Boolean(keys.whirl), down: Boolean(keys.down),
    };
    if (legacy) {
        delete controls.whirl;
        delete controls.down;
    }
    return controls;
}

// Returns the controls for one engine step. Jump is held for the full arc so
// the engine's variable-height jump stays at full height; a fresh press needs
// the key to have been up on the previous step, exactly like a keyboard.
function makeAutopilot({ legacy = false } = {}) {
    const memory = new WeakMap();
    return (run, R = globalThis.Rumblejack) => {
        const last = memory.get(run) ?? { jump: false, whirl: false };
        const want = intents(R, run);
        // Press jump when wanted, keep holding it through the jump's rise,
        // and let go once it is over so the next press is a fresh one.
        const jump = (want.jump && !last.jump) || (last.jump && run.player.variableJump);
        const keys = { left: want.left, right: want.right, jump, whirl: want.whirl, down: false };
        const controls = keyControls(keys, last, legacy);
        memory.set(run, { jump: keys.jump, whirl: keys.whirl });
        return controls;
    };
}

const autopilot = makeAutopilot();

// A less sure kid, holding → and never using Whirl:
//   reach    jumps when a pit, wall or ledge end is this close (px)
//   delay    ...but only this many steps later (late jumps)
//   foes     also jumps at enemies when they are this close (0: never)
//   tap      taps jump instead of holding it (low hops)
//   stutter  lets go of → for 30% of every `stutter` steps
//   pits     false: never jumps a pit or off a ledge's end, only up walls
//            (Little Devil's safety nets must catch every fall)
function kidPilot({ reach = 64, delay = 0, foes = 0, tap = false, stutter = 0, pits = true } = {}) {
    const memory = new WeakMap();
    return (run, R = globalThis.Rumblejack) => {
        const m = memory.get(run) ?? { jump: false, whirl: false, pending: -1, step: 0, floor: null };
        m.step++;
        const p = run.player;
        if (p.floor !== null && m.floor === null) m.jump = false;
        m.floor = p.floor;
        const grounded = p.floor !== null;
        let trigger = false;
        if (grounded) {
            for (let distance = 8; distance <= reach && !trigger; distance += 8) {
                const x = p.x + distance;
                const ground = R.groundAt(run.course, x);
                const onLedge = p.floor !== 'trail' && x >= p.floor.x && x <= p.floor.x + (p.floor.width ?? 0);
                if ((pits && ground === null && !onLedge) || (p.floor === 'trail' && ground !== null && p.y - ground > WALL)) trigger = true;
            }
            if (pits && p.floor !== 'trail' && Number.isFinite(p.floor.width) && p.floor.x + p.floor.width - p.x <= reach) trigger = true;
        }
        let want = false;
        if (foes && grounded) {
            for (let index = 0; index < run.course.puffs.length; index++) {
                if (run.popped.has(index)) continue;
                const enemy = R.puffPosition(run.course, index, enemyClock(run).now);
                if (enemy.x - p.x > 0 && enemy.x - p.x < foes && Math.abs(enemy.y - p.y) < 60) want = true;
            }
        }
        if (trigger && m.pending < 0) m.pending = delay;
        if (m.pending >= 0) {
            if (m.pending === 0) want = true;
            m.pending--;
        }
        const press = want && !m.jump;
        const jump = tap ? press : press || (m.jump && p.variableJump);
        const right = stutter ? m.step % stutter < stutter * 0.7 : true;
        const controls = keyControls({ right, jump }, m);
        m.jump = jump || want;
        memory.set(run, m);
        return controls;
    };
}

// A kid who reacts only to what is on screen: a pit edge, wall, ledge end or
// enemy must have been in view (R.followCamera, viewWidth wide) for `delay`
// seconds before they press jump for it.
function reactionPilot({ viewWidth = 960, delay = 0.5 } = {}) {
    const memory = new WeakMap();
    return (run, R = globalThis.Rumblejack) => {
        const m = memory.get(run) ?? { jump: false, whirl: false, camera: null, seen: new Map(), step: 0 };
        const { course } = run;
        const p = run.player;
        if (m.step++ % 2 === 0) m.camera = R.followCamera(m.camera, run, viewWidth, R.VIEW_HEIGHT, 1 / 60);
        const right = m.camera.x + viewWidth;
        const sights = [];
        for (const trail of course.trails) {
            const edge = trail.at(-1)[0];
            if (edge < course.length && edge > p.x - 5 && edge <= right) sights.push({ key: `pit${edge}`, distance: edge - p.x, act: p.floor === 'trail' });
            for (let index = 1; index < trail.length; index++) {
                const [x0, y0] = trail[index - 1];
                const [x1, y1] = trail[index];
                if (x1 - x0 < 6 && y0 - y1 > WALL && x0 > p.x - 5 && x0 <= right) sights.push({ key: `wall${x0}`, distance: x0 - p.x, act: p.floor === 'trail' });
            }
        }
        for (const ledge of course.ledges) {
            const edge = ledge.x + ledge.width;
            if (edge > p.x - 5 && edge <= right) sights.push({ key: `ledge${edge}`, distance: edge - p.x, act: p.floor === ledge });
        }
        for (let index = 0; index < course.puffs.length; index++) {
            if (run.popped.has(index)) continue;
            const enemy = R.puffPosition(course, index, enemyClock(run).now);
            if (enemy.x > p.x && enemy.x <= right) sights.push({ key: `foe${index}`, distance: enemy.x - p.x, act: Math.abs(enemy.y - p.y) < 60, foe: true });
        }
        if (run.events.some((event) => event.type === 'respawn')) m.seen.clear();
        let want = false;
        for (const sight of sights) {
            if (!m.seen.has(sight.key)) m.seen.set(sight.key, run.time);
            if (run.time - m.seen.get(sight.key) < delay || p.floor === null || !sight.act) continue;
            if (sight.distance < (sight.foe ? 90 : 70)) want = true;
        }
        if (p.vx > 300 && course.ramps.some((ramp) => p.x < ramp.x + ramp.w + 5 && p.x > ramp.x - 300)) want = false;
        if (p.floor !== null && !want) m.jump = false;
        const press = want && !m.jump;
        const jump = press || (m.jump && p.variableJump);
        const controls = keyControls({ right: true, jump }, m);
        m.jump = jump || want;
        memory.set(run, m);
        return controls;
    };
}

// Plays one course with fixed engine steps (each R.update is R.STEP seconds)
// until it finishes or the step budget for maxSeconds runs out. `mode` is the
// play mode ('big' or 'little').
function playCourse(R, course, { maxSeconds = 120, autopilot: pilot = autopilot, onEvent = null, onStep = null, mode = 'big' } = {}) {
    const run = R.createRun(course, { mode });
    const budget = Math.ceil(maxSeconds / R.STEP);
    const counts = {};
    let respawns = 0;
    let steps = 0;
    let topSpeed = 0;

    while (!run.finished && steps < budget) {
        R.update(run, pilot(run, R));
        steps++;
        topSpeed = Math.max(topSpeed, Math.abs(run.player.vx));
        if (onStep) onStep(run);
        for (const event of run.events) {
            counts[event.type] = (counts[event.type] ?? 0) + 1;
            if (event.type === 'respawn') respawns++;
            if (onEvent) onEvent(event, run);
        }
        run.events.length = 0;
    }

    return {
        finished: run.finished,
        time: Math.round(run.time * 1000) / 1000,
        respawns,
        seeds: run.seeds.size,
        held: run.seedCount,
        gems: R.bitCount(run.gemMask),
        mode: run.mode,
        loops: counts.loop ?? 0,
        ramps: counts.ramp ?? 0,
        jumps: counts.jump ?? 0,
        pops: counts.pop ?? 0,
        hits: counts.hurt ?? 0,
        nets: counts.net ?? 0,
        topSpeed: Math.round(topSpeed),
        steps,
    };
}

module.exports = { autopilot, makeAutopilot, kidPilot, reactionPilot, keyControls, playCourse };
