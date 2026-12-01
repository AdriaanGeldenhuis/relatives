'use strict';

// Deterministic autopilot for the Rumblejack golden-replay tests.
//
// The pilot looks only at the run state (player position, speed, floor and
// wind, plus the course geometry through Rumblejack.groundAt and
// Rumblejack.puffPosition) and decides which keys a player would be holding.
// Those intents become the controls object the engine reads, with the same
// edge-triggered jumpPressed / whirlPressed semantics that game.js builds from
// keydown events. Nothing random or clock-based is involved, so a course always
// replays identically against a given engine.

// How far ahead of the feet the pilot looks for a missing trail before jumping.
const GAP_LOOKAHEAD = 70;
const GAP_SAMPLE = 8;
// Grounded whirls start when an unpopped puff is this close ahead.
const PUFF_REACH = 150;
// Without enough wind for a whirl, the pilot hops over a puff from this range.
const PUFF_HOP_NEAR = 60;
const PUFF_HOP_FAR = 175;
// An airborne whirl first floats the player upward for roughly this far; the
// trail must stay below the feet over that stretch (see airWhirlIsSafe).
const AIR_WHIRL_PATH = 120;
const AIR_WHIRL_CLEARANCE = 4;

const memory = new WeakMap();

function gapAhead(R, run, p) {
    if (p.vx <= 0) return false;
    for (let reach = GAP_SAMPLE; reach <= GAP_LOOKAHEAD; reach += GAP_SAMPLE) {
        if (R.groundAt(run.course, p.x + reach) === null) return true;
    }
    return false;
}

// Standing on a ledge whose far end drops into a pit, or meets a trail that
// sits higher than the ledge (the low ledges tucked inside gaps), needs a jump.
function ledgeRunsOut(R, run, p) {
    if (p.floor === null || p.floor === 'trail') return false;
    const edge = p.floor.x + p.floor.width;
    if (edge - p.x > GAP_LOOKAHEAD) return false;
    const beyond = R.groundAt(run.course, edge + 4);
    return beyond === null || beyond < p.y;
}

function nextPuff(R, run, p) {
    const { course } = run;
    let next = null;
    for (let index = 0; index < course.puffs.length; index++) {
        if (run.popped.has(index)) continue;
        const position = R.puffPosition(course, index, run.time);
        const distance = position.x - p.x;
        if (distance < -30) continue;
        if (next === null || distance < next.distance) next = { distance, y: position.y };
    }
    return next;
}

// An airborne whirl turns a fall into a short rise at whirl speed, and the
// engine skips landing while the player is rising. If an uphill trail climbs
// past the feet during that rise, the landing check never catches the player
// again and they drop through the terrain to a respawn. So in the air the
// pilot only whirls when the trail ahead stays below the feet; otherwise it
// waits to land (or stomps) and whirls from the ground.
function airWhirlIsSafe(R, run, p) {
    for (let reach = 0; reach <= AIR_WHIRL_PATH; reach += 10) {
        const ground = R.groundAt(run.course, p.x + reach);
        if (ground !== null && ground < p.y + AIR_WHIRL_CLEARANCE) return false;
    }
    return true;
}

function intents(R, run) {
    const p = run.player;
    const grounded = p.floor !== null;
    let jump = grounded && (gapAhead(R, run, p) || ledgeRunsOut(R, run, p));
    let whirl = false;

    const puff = nextPuff(R, run, p);
    if (puff && p.whirl === 0 && p.shield === 0) {
        const level = p.y >= puff.y - 38 && p.y <= puff.y + 54;
        const ready = p.wind >= R.WHIRL_COST;
        if (level && ready && puff.distance <= PUFF_REACH && (grounded || airWhirlIsSafe(R, run, p))) {
            whirl = true;
        } else if (grounded && !ready && puff.distance > PUFF_HOP_NEAR && puff.distance <= PUFF_HOP_FAR) {
            jump = true;
        }
    }

    return { left: false, right: true, jump, whirl };
}

// Returns the controls for one engine step. Jump is held for the full arc so
// the engine's variable-height jump stays at full height; a fresh press needs
// the key to have been up on the previous step, exactly like a keyboard.
function autopilot(run, R = globalThis.Rumblejack) {
    const last = memory.get(run) ?? { jump: false, whirl: false };
    const want = intents(R, run);

    const jumpPressed = want.jump && !last.jump;
    const jump = jumpPressed || (last.jump && run.player.variableJump);
    const whirlPressed = want.whirl && !last.whirl;

    memory.set(run, { jump, whirl: want.whirl });
    return { left: want.left, right: want.right, jump, jumpPressed, whirlPressed };
}

// Plays one course with fixed engine steps (each R.update is R.STEP seconds)
// until it finishes or the step budget for maxSeconds runs out.
function playCourse(R, course, { maxSeconds = 120, autopilot: pilot = autopilot, onEvent = null } = {}) {
    const run = R.createRun(course);
    const budget = Math.ceil(maxSeconds / R.STEP);
    let respawns = 0;
    let steps = 0;

    while (!run.finished && steps < budget) {
        R.update(run, pilot(run, R));
        steps++;
        for (const event of run.events) {
            if (event.type === 'respawn') respawns++;
            if (onEvent) onEvent(event, run);
        }
        run.events.length = 0;
    }

    return {
        finished: run.finished,
        time: run.time,
        respawns,
        seeds: run.seeds.size,
        gems: R.bitCount(run.gemMask),
        steps,
    };
}

module.exports = { autopilot, playCourse };
