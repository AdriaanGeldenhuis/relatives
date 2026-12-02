'use strict';

// Rumblejack engine: fixed-step (1/120 s) speed-platformer physics.
//
// Reads course data from levels.js and mutates a run object. It never draws or
// plays sound; it pushes events onto run.events for game.js to turn into
// particles, sounds and screen shake.
//
// Player state the renderer reads (all optional for it):
//   x, y (feet), vx, vy, face, floor, whirl, shield, surge, wind,
//   state  'idle'|'run'|'skid'|'jump'|'ball'|'fall'|'rev'|'dash'|'hurt'|'loop'|'victory'
//   rev    0..1 Rev-Whirl charge while revving
//   angle  canvas rotation (ctx.rotate) for the upright hero, in (-π, π]:
//          eased toward the ground slope on the ground, the hero's turn
//          inside a loop (0 → -π at the top → 0 again), eased back to 0 in
//          the air. The renderer can use it as is, in every state.
//   idleTime, hurtTime, speed (ground or air speed for animation rates)
//   ko     seconds left of a knock-out tumble (a hit with no seeds held);
//          'respawn' (cause 'hit') fires when it runs out
//
// After the finish line the hero keeps moving: they skid to a stop (a 'skid'
// event), run.settled turns true and the state becomes 'victory'. The timer
// (run.time) stops at the line. game.js keeps calling update() during its
// celebration so the run-out plays.
//
// createRun(course, { mode }) plays Big Devil ('big', the default: the full
// game) or Little Devil ('little', ages 4-7: run.tune scales every running
// and launching speed to 0.82x, a hit costs at most 3 seeds, enemies move
// at 0.8x and run.nets hangs a safety net { x, w, y } across every pit).
// Run state for the renderer: run.mode, run.nets ([] in Big Devil) and
// run.enemyTime, the clock enemies move on (puffPosition(course, i,
// run.enemyTime) is where enemy i is drawn and collides). Landing in a net
// fires 'net' { x, y } and flings the hero back out of the pit.
// run.loose holds seeds knocked loose by a hit { x, y, vx, vy, age, life }:
// grabbable from 0.6 s, gone at `life` (2.5 s in Big Devil, whose hits spray
// them high and mostly behind the hero; 3 s in Little Devil).
// R.features lists what this engine offers the menus.
(() => {
    const R = globalThis.Rumblejack;
    const { groundAt } = R;
    const surfaceAt = R.surfaceAt ?? groundAt;

    const STEP = 1 / 120;
    const VIEW_HEIGHT = 450;
    const START = 128;
    const BODY = 24;

    // Running on the ground.
    const RUN_SPEED = 800;
    const MAX_SPEED = 1350;
    const ACCEL_LOW = 2600;
    const ACCEL_HIGH = 1300;
    const ACCEL_SPLIT = 420;
    const FRICTION = 1250;
    const SKID_DECEL = 3600;
    const SKID_MIN = 300;
    const OVERSPEED_DECAY = 110;
    const SLOPE_FORCE = 1800;
    const UPHILL_DRAG = 0.8;
    const SLOPE_HOLD = 0.33;
    // Going over a crest this fast (speed x change of slope) leaves the ground.
    const CREST_POP = 300;
    const MAX_TILT = 0.8;
    // Rolling spin ball on the ground (after a Rev-Whirl or a fresh press of down).
    const ROLL_START = 300;
    const ROLL_FRICTION = 170;
    const ROLL_BRAKE = 900;
    const ROLL_SLOPE = 1.5;
    const ROLL_MIN = 240;
    // In the air.
    const GRAVITY = 1700;
    const MAX_FALL = 1150;
    const AIR_ACCEL = 1500;
    const AIR_DRAG = 80;
    const JUMP_SPEED = 700;
    const JUMP_CUT = 320;
    const COYOTE = 0.1;
    const JUMP_BUFFER = 0.14;
    const POP_UP = 40;
    const CEILING = 56;
    // Whirl dash (one per airtime in the air) and Rev-Whirl.
    const WHIRL_COST = 0.48;
    const WHIRL_TIME = 0.32;
    const WHIRL_SPEED = 1120;
    const WHIRL_FLOAT = 40;
    const WHIRL_GRAVITY = 0.55;
    const REV_READY = 90;
    const REV_TIME = 0.8;
    const REV_MIN = 700;
    // Course features.
    const SPRING_POWER = 960;
    const BOOST_SPEED = 980;
    const LOOP_ENTRY = 600;
    const LOOP_AIR_MIN = 420;
    const LOOP_MIN = 330;
    const LOOP_GRAVITY = 600;
    const LOOP_LATE_JUMP = 1.2;
    const RAMP_BASE = 120;
    const RAMP_LIFT = 0.8;
    const RAMP_MAX = 1000;
    const RAMP_FULL = 90;
    const RAMP_MIN_SPEED = 160;
    const TOP_MARGIN = 70;
    // Enemies: bramble puffs drift, Bluster-bots walk, hoppers bounce.
    const BOT_SPEED = 105;
    const BOT_TURN = 0.35;
    const HOP_PERIOD = 1.7;
    const HOP_AIR = 0.62;
    const HOP_HEIGHT = 125;
    // Getting hit.
    const HIT_SHIELD = 1.6;
    const HURT_TIME = 0.75;
    const KO_TIME = 0.9;
    const SCATTER_MAX = 20;
    const LOOSE_GRAB = 0.6;
    const LOOSE_LIFE = 3;
    const LOOSE_GRAVITY = 1100;
    const LOOSE_BOUNCE = 0.5;
    // Big Devil throws knocked-loose seeds high and mostly back the way the
    // hero was heading (vx from SPRAY_BACK to SPRAY_ON along the heading, vy
    // from -SPRAY_LOW to -SPRAY_HIGH), and they last SPRAY_LIFE seconds
    // (blinking from 2 s): running straight on wins some back, the rest are
    // a dash back the other way or lost. A hit costs seeds.
    const SPRAY_BACK = -480;
    const SPRAY_ON = 380;
    const SPRAY_LOW = 500;
    const SPRAY_HIGH = 800;
    const SPRAY_LIFE = 2.5;
    // Finish run-out.
    const SETTLE_SPEED = 12;
    // Play modes. Big Devil is the full game. Little Devil (ages 4-7) scales
    // every running, dashing and launching speed by `speed`, runs the enemies
    // on a clock `enemies` times as fast (run.enemyTime), loses at most
    // `scatter` seeds to a hit, and hangs a springy safety net in every pit.
    // `spray` is how lost seeds fly: Big Devil's wide backward fountain, or
    // Little Devil's small arc round the hero that running on sweeps up.
    const MODES = Object.freeze({
        big: Object.freeze({ speed: 1, enemies: 1, scatter: SCATTER_MAX, nets: false, spray: true }),
        little: Object.freeze({ speed: 0.82, enemies: 0.8, scatter: 3, nets: true, spray: false }),
    });
    // Safety nets hang NET_DROP px below their pit's lower lip (and NET_UNDER
    // px below any ledge inside the pit). A bounce peaks NET_APEX px above
    // the floor it heads for and comes down NET_LAND px onto it.
    const NET_DROP = 64;
    const NET_UNDER = 40;
    const NET_APEX = 80;
    const NET_LAND = 70;
    // Camera: seconds of runway kept visible ahead of the hero, and where the
    // hero may sit across the view (fractions of its width).
    const LOOK_AHEAD = 1.0;
    const FRAME_NEAR = 0.16;
    const FRAME_FAR = 0.38;
    // In a loop (and the last LOOP_LEAD s before one) the loop's back rim is
    // kept at least LOOP_MARGIN of the view's width in from the edge, eased
    // in at LOOP_EASE (the whole set piece in view, never flush to the side).
    const LOOP_MARGIN = 0.14;
    const LOOP_LEAD = 0.4;
    const LOOP_EASE = 5;
    const MIN_VIEW_WIDTH = 880;
    // Vertical camera dead zone (only for courses taller than one screen).
    const FOCUS_UP = 100;
    const FOCUS_DOWN = 30;
    const FOCUS_SETTLE = 500;
    const FLOOR_LOOK = 320;
    const FLOOR_MARGIN = 36;
    const HEAD_ROOM = 96;

    const NO_INPUT = Object.freeze({
        left: false, right: false, jump: false, jumpPressed: false, whirlPressed: false, whirl: false, down: false,
    });

    function approach(value, target, amount) {
        return value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);
    }

    function clamp(value, low, high) {
        return Math.max(low, Math.min(high, value));
    }

    function bitCount(mask) {
        let count = 0;
        for (let bits = mask >>> 0; bits; bits &= bits - 1) count++;
        return count;
    }

    function deathY(course) {
        return course.deathY ?? (course.height ?? VIEW_HEIGHT) + 76;
    }

    function newPlayer(x, y) {
        return {
            x, y, vx: 0, vy: 0, face: 1, floor: 'trail', coyote: 0, jumpBuffer: 0,
            variableJump: false, wind: 1, whirl: 0, surge: 0, shield: 0, springCooldown: 0,
            state: 'idle', rev: 0, revving: false, angle: 0, idleTime: 0, hurtTime: 0, speed: 0,
            ball: false, skid: false, loop: null, prevX: x, prevY: y,
            ko: 0, airWhirl: false, downHeld: false, loopExit: -1, chain: 0, netBounce: false,
        };
    }

    // The speeds and limits one mode plays with (Big Devil's are the
    // constants above, unchanged).
    function tuning(name) {
        const mode = MODES[name];
        const k = mode.speed;
        return Object.freeze({
            run: RUN_SPEED * k, max: MAX_SPEED * k, whirl: WHIRL_SPEED * k, rev: REV_MIN * k, boost: BOOST_SPEED * k,
            loop: LOOP_ENTRY * k, loopAir: LOOP_AIR_MIN * k, enemies: mode.enemies, scatter: mode.scatter,
            spray: mode.spray,
        });
    }

    const TUNING = Object.freeze({ big: tuning('big'), little: tuning('little') });

    function tune(run) {
        return run.tune ?? TUNING.big;
    }

    // Little Devil's safety nets { x, w, y }: one across every pit (every gap
    // between trails, the only places a hero can fall out of the world),
    // post to post from lip to lip.
    function netsFor(course) {
        const nets = [];
        const { trails } = course;
        for (let index = 0; index < trails.length - 1; index++) {
            const [from, fromY] = trails[index].at(-1);
            const [to, toY] = trails[index + 1][0];
            if (to <= from) continue;
            let y = Math.max(fromY, toY) + NET_DROP;
            for (const ledge of course.ledges) {
                if (ledge.x < to && ledge.x + ledge.width > from) y = Math.max(y, ledge.y + NET_UNDER);
            }
            nets.push({ x: from, w: to - from, y: Math.min(y, deathY(course) - 40) });
        }
        return nets;
    }

    // createRun(course, { mode: 'big' | 'little' }): Big Devil unless asked.
    function createRun(course, options = null) {
        const mode = options && options.mode === 'little' ? 'little' : 'big';
        const y = surfaceAt(course, START);
        return {
            course,
            mode,
            tune: TUNING[mode],
            nets: MODES[mode].nets ? netsFor(course) : [],
            enemyTime: 0,
            player: newPlayer(START, y),
            seeds: new Set(),
            seedCount: 0,
            loose: [],
            gemMask: 0,
            popped: new Set(),
            checkpoint: -1,
            time: 0,
            started: false,
            finished: false,
            settled: false,
            events: [],
            focusY: y,
        };
    }

    // ------------------------------------------------------------ enemies

    // Where enemy `index` is at `time`. Entries are [anchor, range, kind]:
    //   'puff'   (default) a bramble puff drifting ±range; range 0 stands still
    //   'bot'    a wind-up Bluster-bot walking anchor±range and turning round
    //   'hopper' a Bluster-bot bouncing on its spring (drifting ±range)
    // Returns { x, y (feet), kind, face (-1/+1), lift (px above the ground) }.
    function puffPosition(course, index, time) {
        const entry = course.puffs[index];
        const anchor = entry[0];
        const range = entry[1] ?? 0;
        const kind = entry[2] ?? 'puff';
        const seed = index * 1.8;
        let x = anchor;
        let face = -1;
        let lift = 0;
        if (kind === 'bot' && range > 0) {
            // Walk at BOT_SPEED, pausing for BOT_TURN at each end to turn round.
            const leg = (2 * range) / BOT_SPEED;
            const period = 2 * (leg + BOT_TURN);
            const t = ((time + (index % 5) * 0.61) % period + period) % period;
            if (t < leg) {
                x = anchor + range - BOT_SPEED * t;
            } else if (t < leg + BOT_TURN) {
                x = anchor - range;
                face = t < leg + BOT_TURN / 2 ? -1 : 1;
            } else if (t < 2 * leg + BOT_TURN) {
                x = anchor - range + BOT_SPEED * (t - leg - BOT_TURN);
                face = 1;
            } else {
                x = anchor + range;
                face = t < 2 * leg + BOT_TURN * 1.5 ? 1 : -1;
            }
        } else if (kind === 'hopper') {
            x = anchor + range * Math.sin(time * 0.9 + seed);
            const t = ((time + (index % 3) * 0.47) % HOP_PERIOD + HOP_PERIOD) % HOP_PERIOD;
            const u = t / (HOP_PERIOD * HOP_AIR);
            lift = u < 1 ? HOP_HEIGHT * 4 * u * (1 - u) : 0;
            face = Math.cos(time * 0.9 + seed) >= 0 ? 1 : -1;
        } else if (range > 0) {
            const rate = 1.08 + (index % 4) * 0.07;
            x = anchor + range * Math.sin(time * rate + seed);
            face = Math.cos(time * rate + seed) >= 0 ? 1 : -1;
        }
        const ground = groundAt(course, x) ?? groundAt(course, anchor) ?? 0;
        return { x, y: ground - lift, kind, face, lift };
    }

    // Moving platforms { x, y, width, dx, dy, period, phase } ease back and
    // forth between (x, y) and (x + dx, y + dy). Returns the top-left corner.
    function moverPosition(mover, time) {
        const period = mover.period || 3;
        const k = 0.5 - 0.5 * Math.cos((time / period) * Math.PI * 2 + (mover.phase || 0));
        return { x: mover.x + (mover.dx || 0) * k, y: mover.y + (mover.dy || 0) * k };
    }

    function isMover(floor) {
        return floor !== null && typeof floor === 'object' && Number.isFinite(floor.period);
    }

    function signal(run, type, x = run.player.x, y = run.player.y, extra = null) {
        const event = { type, x, y };
        if (extra) Object.assign(event, extra);
        run.events.push(event);
    }

    function shake(run, power, x = run.player.x, y = run.player.y) {
        signal(run, 'shake', x, y, { power: clamp(power, 0, 1) });
    }

    // Where the hero's body centre is (collection and hits use it): BODY px
    // above the feet, turned with the hero inside a loop.
    function body(p) {
        const angle = p.loop ? p.angle || 0 : 0;
        return { x: p.x + BODY * Math.sin(angle), y: p.y - BODY * Math.cos(angle) };
    }

    // Slope (dy/dx) under x. At a kink such as a ramp's tip the gentler side
    // wins, so the tip's vertical drop never reads as a cliff-steep slope.
    function slopeOf(at, course, x) {
        const middle = at(course, x);
        const left = at(course, x - 6);
        const right = at(course, x + 6);
        if (middle === null) return 0;
        const before = left === null ? null : (middle - left) / 6;
        const after = right === null ? null : (right - middle) / 6;
        if (before === null) return after ?? 0;
        if (after === null) return before;
        if (Math.abs(after - before) > 0.5) return Math.abs(before) < Math.abs(after) ? before : after;
        return (before + after) / 2;
    }

    // If x is on the near-vertical face of a step in the trail, where its
    // foot and top are: { up (direction toward the top), top, topX, foot,
    // footX }. (Ramp tips are the ramps' own business.)
    function stepFace(course, x) {
        const left = groundAt(course, x - 1.5);
        const right = groundAt(course, x + 1.5);
        if (left === null || right === null || Math.abs(right - left) <= 6) return null;
        const up = right < left ? 1 : -1;
        let topX = x;
        let footX = x;
        for (let step = 0; step < 8; step++) {
            const a = groundAt(course, topX + up);
            const b = groundAt(course, topX + up * 2);
            if (a === null || b === null || Math.abs(b - a) <= 3) break;
            topX += up;
        }
        topX += up * 2;
        for (let step = 0; step < 8; step++) {
            const a = groundAt(course, footX - up);
            const b = groundAt(course, footX - up * 2);
            if (a === null || b === null || Math.abs(b - a) <= 3) break;
            footX -= up;
        }
        footX -= up * 2;
        const top = groundAt(course, topX);
        const foot = groundAt(course, footX);
        if (top === null || foot === null) return null;
        return { up, top, topX, foot, footX };
    }

    // Slope (dy/dx) of the surface just behind (side -1) or ahead (side +1) of x.
    function sideSlope(course, x, side) {
        const here = surfaceAt(course, x);
        const there = surfaceAt(course, x + side * 10);
        if (here === null || there === null) return null;
        return (there - here) / (side * 10);
    }

    function readControls(controls) {
        const c = controls || {};
        return {
            left: Boolean(c.left), right: Boolean(c.right), jump: Boolean(c.jump), jumpPressed: Boolean(c.jumpPressed),
            whirlPressed: Boolean(c.whirlPressed), whirl: Boolean(c.whirl), down: Boolean(c.down),
        };
    }

    function respawn(run, cause) {
        const mark = run.course.checkpoints[run.checkpoint];
        const x = mark ? mark.x + 16 : START;
        run.player = newPlayer(x, surfaceAt(run.course, x));
        run.player.shield = 0.95;
        run.focusY = run.player.y;
        signal(run, 'respawn', run.player.x, run.player.y, { cause });
    }

    function release(run) {
        const p = run.player;
        const charge = p.rev;
        const { rev, max } = tune(run);
        p.vx = p.face * (rev + (max * 0.95 - rev) * charge);
        p.revving = false;
        p.rev = 0;
        p.ball = true;
        p.skid = false;
        signal(run, 'release', p.x, p.y, { power: charge });
        shake(run, 0.2 + 0.45 * charge);
    }

    function groundRun(run, direction, input, downEdge) {
        const p = run.player;
        const limits = tune(run);
        const onTrail = p.floor === 'trail';
        // Ramps are launchers: they lift the hero without stealing speed, so
        // slope physics reads the trail underneath, not the ramp's top.
        const slope = onTrail ? slopeOf(groundAt, run.course, p.x) : 0;
        const sin = slope / Math.sqrt(1 + slope * slope);
        const moving = Math.sign(p.vx);

        if (run.finished) {
            // Past the finish line: brake into a skid and stop.
            p.ball = false;
            if (!p.skid && Math.abs(p.vx) >= SKID_MIN) {
                p.skid = true;
                signal(run, 'skid');
            }
            p.vx = approach(p.vx, 0, SKID_DECEL * STEP);
            if (Math.abs(p.vx) < SETTLE_SPEED) p.skid = false;
            return;
        }

        // A fresh press of down at speed curls into a rolling ball. Holding it
        // never re-curls once the roll has run out (no ball/run flicker).
        if (downEdge && !p.ball && Math.abs(p.vx) >= ROLL_START) {
            p.ball = true;
            p.skid = false;
            signal(run, 'ball');
        }
        if (p.ball) {
            p.vx += SLOPE_FORCE * ROLL_SLOPE * sin * STEP;
            const brake = direction !== 0 && direction !== moving ? ROLL_BRAKE : ROLL_FRICTION;
            p.vx = approach(p.vx, 0, brake * STEP);
            const speed = Math.abs(p.vx);
            if (speed < ROLL_MIN || (!input.down && direction === Math.sign(p.vx) && speed < limits.run * 0.8)) p.ball = false;
            return;
        }

        // Standing still on a gentle slope holds; steep slopes slide.
        if (Math.abs(p.vx) > 30 || Math.abs(sin) > SLOPE_HOLD) p.vx += SLOPE_FORCE * sin * STEP;
        if (direction === 0) {
            p.skid = false;
            p.vx = approach(p.vx, 0, FRICTION * STEP);
        } else if (p.vx * direction < 0) {
            if (!p.skid && Math.abs(p.vx) >= SKID_MIN) {
                p.skid = true;
                signal(run, 'skid');
            }
            p.vx = approach(p.vx, 0, SKID_DECEL * STEP);
        } else {
            p.skid = false;
            const uphill = Math.max(0, -sin * direction);
            const top = limits.run * (1 - UPHILL_DRAG * uphill);
            const speed = Math.abs(p.vx);
            const rate = speed >= top ? OVERSPEED_DECAY : speed < ACCEL_SPLIT ? ACCEL_LOW : ACCEL_HIGH;
            p.vx = approach(p.vx, direction * top, rate * STEP);
        }
    }

    function airMove(p, direction, runSpeed) {
        if (direction === 0) p.vx = approach(p.vx, 0, AIR_DRAG * STEP);
        else if (p.vx * direction < runSpeed) p.vx = approach(p.vx, direction * runSpeed, AIR_ACCEL * STEP);
    }

    // Anything that throws the hero into the air afresh (springs, ramps,
    // bounces off enemies) hands back the air whirl.
    function airborne(p) {
        p.floor = null;
        p.coyote = 0;
        p.jumpBuffer = 0;
        p.variableJump = false;
        p.skid = false;
        p.airWhirl = false;
    }

    // How hard a ramp throws a hero going vx px/s from a surface at y:
    // faster is higher, taller ramps throw harder (a RAMP_FULL px ramp
    // reaches RAMP_MAX), and nobody flies off the top of the world.
    function rampLift(ramp, vx, y) {
        const cap = RAMP_MAX * clamp(ramp.h / RAMP_FULL, 0.5, 1);
        const ceiling = Math.sqrt(2 * GRAVITY * Math.max(0, y - TOP_MARGIN));
        return Math.min(cap, RAMP_BASE + vx * RAMP_LIFT, ceiling);
    }

    function rampUnder(course, x) {
        for (const ramp of course.ramps ?? []) if (x >= ramp.x && x <= ramp.x + ramp.w) return ramp;
        return null;
    }

    // Running over a ramp's tip throws the hero up and forward: the faster
    // they hit it, the higher they fly (never off the top of the world).
    function rampLaunch(run, previousX) {
        const p = run.player;
        if (p.floor !== 'trail' || p.vx < RAMP_MIN_SPEED) return;
        for (const ramp of run.course.ramps ?? []) {
            const tip = ramp.x + ramp.w;
            if (previousX > tip || p.x < tip) continue;
            const top = surfaceAt(run.course, tip);
            if (top === null || Math.abs(p.y - top) > 12) continue;
            p.y = top;
            p.vy = -rampLift(ramp, p.vx, top);
            airborne(p);
            p.ball = false;
            const power = Math.min(1, p.vx / tune(run).max);
            signal(run, 'ramp', tip, top, { power });
            shake(run, 0.12 + 0.25 * power, tip, top);
            return;
        }
    }

    // Lands on (or keeps following) the trail, ramps, one-way ledges and
    // moving platforms.
    function settle(run, previousX, previousY) {
        const { player: p, course } = run;
        const was = p.floor;
        const reach = 6 + Math.abs(p.x - previousX) * 1.5;
        let floor = null;
        let surface = Infinity;

        const ground = surfaceAt(course, p.x);
        if (ground !== null) {
            if (was === 'trail') {
                if (ground - previousY <= reach) {
                    floor = 'trail';
                    surface = ground;
                }
            } else {
                const before = surfaceAt(course, previousX);
                const above = before === null ? previousY <= ground + POP_UP : previousY <= before + 2;
                if (above && p.y >= ground) {
                    floor = 'trail';
                    surface = ground;
                }
            }
        }

        if (floor === 'trail') {
            // Never left standing on a step's face: climb onto its top if the
            // feet are within POP_UP of it, else back to its foot; going down
            // one, drop off.
            const face = stepFace(course, p.x);
            if (face) {
                const heading = Math.sign(p.x - previousX) || p.face;
                if (heading === face.up && previousY - face.top <= POP_UP) {
                    p.x = face.topX;
                    surface = face.top;
                } else if (heading === face.up) {
                    p.x = face.footX;
                    surface = face.foot;
                    p.vx = 0;
                    p.ball = false;
                } else {
                    floor = null;
                    surface = Infinity;
                }
            }
        }

        if (was === 'trail' && floor === 'trail' && Math.abs(p.vx) > 400) {
            // Fast over a crest: the ground drops away and the hero sails off.
            const side = Math.sign(p.vx);
            const behind = sideSlope(course, previousX, -side);
            const ahead = sideSlope(course, p.x, side);
            // (Wall faces are no crest: a drop-off ahead like a ramp's tip is
            // the ramp's or the edge's business, a step climbed behind is not
            // a slope to fly off.)
            const slopes = behind !== null && ahead !== null && Math.abs(ahead) < 1.5 && Math.abs(behind) < 1.2;
            if (slopes && p.vx * (ahead - behind) > CREST_POP) {
                floor = null;
                surface = Infinity;
                p.vy = p.vx * behind;
                p.y = previousY + p.vy * STEP;
            }
        } else if (was === 'trail' && floor === null && p.vy >= 0) {
            // Running off a lip carries the slope's climb or dive into the air.
            const behind = sideSlope(course, previousX, -Math.sign(p.vx || 1));
            if (behind !== null && Math.abs(behind) < 1.2) p.vy = clamp(p.vx * behind, -600, MAX_FALL);
        }

        for (const ledge of course.ledges) {
            if (p.x < ledge.x || p.x > ledge.x + ledge.width || ledge.y >= surface) continue;
            if (was !== ledge && (previousY > ledge.y + 2 || p.y < ledge.y || p.vy < 0)) continue;
            floor = ledge;
            surface = ledge.y;
        }
        for (const mover of course.movers ?? []) {
            const now = moverPosition(mover, run.time);
            if (p.x < now.x || p.x > now.x + mover.width || now.y >= surface) continue;
            if (was !== mover) {
                const then = moverPosition(mover, run.time - STEP);
                if (previousY > then.y + 2 || p.y < now.y || p.vy < 0) continue;
            }
            floor = mover;
            surface = now.y;
        }

        if (floor !== null) {
            if (was === null) {
                p.chain = 0;
                if (p.vy > 170) signal(run, 'land', p.x, surface, { power: Math.min(1, p.vy / MAX_FALL) });
                if (floor === 'trail' && p.vy > 0) {
                    // Landing on a slope turns some of the fall into speed
                    // along it (or bleeds speed landing against it).
                    const angle = Math.atan(slopeOf(groundAt, course, p.x));
                    const { max } = tune(run);
                    p.vx = clamp(p.vx + p.vy * Math.sin(angle) * Math.cos(angle), -max, max);
                }
                if (p.vy > 1000) shake(run, 0.15, p.x, surface);
                p.ball = false;
                p.airWhirl = false;
                if (p.hurtTime > 0 && p.ko === 0 && p.hurtTime < HURT_TIME - 0.15) p.hurtTime = 0;
            }
            p.y = surface;
            p.vy = 0;
            p.variableJump = false;
            p.netBounce = false;
        }
        p.floor = floor;
    }

    function move(run, input) {
        const { player: p, course } = run;
        const limits = tune(run);
        const hurt = p.hurtTime > 0 || run.finished;
        const direction = hurt ? 0 : Number(input.right) - Number(input.left);
        const downEdge = input.down && !p.downHeld;
        p.downHeld = input.down;

        // Standing on a moving platform carries the hero with it.
        if (isMover(p.floor)) {
            const now = moverPosition(p.floor, run.time);
            const then = moverPosition(p.floor, run.time - STEP);
            p.x += now.x - then.x;
            p.y = now.y;
        }

        const grounded = p.floor !== null;
        p.coyote = grounded ? COYOTE : Math.max(0, p.coyote - STEP);
        p.jumpBuffer = input.jumpPressed && !hurt ? JUMP_BUFFER : Math.max(0, p.jumpBuffer - STEP);

        if (!hurt && p.whirl === 0 && direction !== 0 && (!grounded || p.revving || p.vx * direction >= 0 || Math.abs(p.vx) < 60)) {
            p.face = direction;
        }

        // Rev-Whirl: nearly stopped on the ground, hold whirl (or press and
        // hold down) to charge, let go to blast off as a rolling spin ball.
        let released = false;
        if (p.revving) {
            if (!grounded || hurt || input.jumpPressed) {
                p.revving = false;
                p.rev = 0;
            } else if (input.whirl || input.down) {
                p.rev = Math.min(1, p.rev + STEP / REV_TIME);
            } else {
                release(run);
                released = true;
            }
        } else if (grounded && !hurt && p.whirl === 0 && Math.abs(p.vx) < REV_READY && (input.whirlPressed || input.whirl || downEdge)) {
            p.revving = true;
            p.rev = 0;
            p.ball = false;
            p.skid = false;
            signal(run, 'rev');
        }

        // Tapping whirl on the move is a whirl dash. In the air it works once
        // per airtime and only checks the fall: it never lifts the hero.
        const canWhirl = grounded || !p.airWhirl;
        if (input.whirlPressed && canWhirl && !p.revving && !released && !hurt && p.whirl === 0 && p.wind >= WHIRL_COST) {
            const heading = direction || p.face;
            p.wind -= WHIRL_COST;
            p.whirl = WHIRL_TIME;
            p.face = heading;
            p.vx = heading * Math.min(limits.max, Math.max(limits.whirl, Math.max(0, p.vx * heading) + 160));
            if (!grounded) {
                p.vy = Math.min(p.vy, WHIRL_FLOAT);
                p.airWhirl = true;
            }
            p.ball = false;
            p.skid = false;
            signal(run, 'whirl', p.x, p.y - BODY);
        }

        if (p.revving) p.vx = approach(p.vx, 0, SKID_DECEL * STEP);
        else if (p.whirl > 0) { /* the dash holds its speed */ }
        else if (grounded && run.finished) groundRun(run, 0, input, false);
        else if (hurt) {
            if (grounded) p.vx = approach(p.vx, 0, FRICTION * STEP);
        } else if (grounded) groundRun(run, direction, input, downEdge);
        else airMove(p, direction, limits.run);
        p.vx = clamp(p.vx, -limits.max, limits.max);

        if (!hurt && !p.revving && p.jumpBuffer > 0 && p.coyote > 0) {
            // Jumping off a ramp's slope gets the ramp's throw too, so an
            // early jump never does worse than running off the tip.
            const ramp = p.floor === 'trail' && p.vx > RAMP_MIN_SPEED ? rampUnder(course, p.x) : null;
            const lift = ramp ? rampLift(ramp, p.vx, p.y) : 0;
            p.vy = -Math.max(JUMP_SPEED, lift);
            airborne(p);
            p.variableJump = true;
            p.ball = true;
            signal(run, 'jump');
            if (lift > JUMP_SPEED) {
                p.variableJump = false;
                signal(run, 'ramp', p.x, p.y, { power: Math.min(1, p.vx / limits.max) });
            }
        }
        if (p.variableJump && !input.jump && p.vy < -JUMP_CUT) {
            p.vy = -JUMP_CUT;
            p.variableJump = false;
        }

        const previousX = p.x;
        const previousY = p.y;

        // Horizontal move. A surface far above the feet (a step, a ramp's
        // back face, the side of a trail after a pit) is a wall, except that
        // a hero just below its lip pops up onto it.
        let x = clamp(p.x + p.vx * STEP, 25, course.length - 20);
        // A step's face is a few px wide: look just past it for its top.
        const probe = surfaceAt(course, x + Math.sign(x - p.x) * 4);
        const ahead = probe === null ? surfaceAt(course, x) : Math.min(probe, surfaceAt(course, x) ?? probe);
        const limit = 6 + Math.abs(x - p.x) * 1.5;
        if (ahead !== null && surfaceAt(course, x) !== null && p.y - ahead > limit + 4) {
            const here = surfaceAt(course, p.x);
            const outside = here === null || p.y - here <= limit;
            const lip = p.y - ahead <= POP_UP && p.vy >= -100;
            if (outside && !lip) {
                // Flung up out of a safety net, the hero slides up the pit's
                // wall and carries on over the lip once clear of it.
                if (!p.netBounce) {
                    if (Math.abs(p.vx) > 300) signal(run, 'bump', p.x, p.y - BODY);
                    p.vx = 0;
                    p.ball = false;
                }
                x = p.x;
            }
        }
        p.x = x;
        rampLaunch(run, previousX);

        const flying = p.floor === null;
        p.vy = Math.min(MAX_FALL, p.vy + GRAVITY * (p.whirl > 0 && flying ? WHIRL_GRAVITY : 1) * STEP);
        p.y += p.vy * STEP;
        if (p.y < CEILING && p.vy < 0) {
            p.y = CEILING;
            p.vy = 0;
        }
        settle(run, previousX, previousY);
        if (p.floor === null && p.vy > 0 && run.nets?.length) catchNet(run, previousY);
    }

    // The floor a hero bouncing out of `net` at x can land on going `side`
    // (+1 right, -1 left): the trail past the pit's lip, or a ledge in the
    // pit (stepping stones, a gem ledge). Returns { distance, y } for the
    // nearest, or null.
    function netFloor(run, net, x, side) {
        const { course } = run;
        const lipY = Math.min(groundAt(course, net.x) ?? net.y, groundAt(course, net.x + net.w) ?? net.y);
        let best = null;
        const consider = (from, to, y) => {
            if (side > 0 ? to < x + NET_LAND : from > x - NET_LAND) return;
            const near = side > 0 ? Math.max(from, x) : Math.min(to, x);
            const distance = Math.abs(near - x);
            if (!best || distance < best.distance) best = { distance, y };
        };
        const right = net.x + net.w;
        consider(right, Infinity, Math.min(groundAt(course, right) ?? net.y, groundAt(course, right + NET_LAND) ?? net.y));
        consider(-Infinity, net.x, Math.min(groundAt(course, net.x) ?? net.y, groundAt(course, net.x - NET_LAND) ?? net.y));
        for (const ledge of course.ledges) {
            if (ledge.x >= right || ledge.x + ledge.width <= net.x || ledge.y >= net.y - 10 || ledge.y < lipY - 40) continue;
            consider(ledge.x, ledge.x + ledge.width, ledge.y);
        }
        return best;
    }

    // Little Devil: landing in a pit's safety net flings the hero back up,
    // high over the nearest floor ahead (or, if that is out of reach, the
    // nearest behind), to come down NET_LAND px onto it. Never a fall.
    function catchNet(run, previousY) {
        const p = run.player;
        const net = run.nets.find((entry) => p.x >= entry.x && p.x <= entry.x + entry.w && previousY <= entry.y && p.y >= entry.y);
        if (!net) return;
        const heading = Math.abs(p.vx) >= 60 ? Math.sign(p.vx) : p.face < 0 ? -1 : 1;
        const reach = tune(run).run;
        const plan = (side) => {
            const floor = netFloor(run, net, p.x, side);
            if (!floor) return null;
            const rise = Math.sqrt(2 * GRAVITY * (net.y - floor.y + NET_APEX));
            const airtime = (rise + Math.sqrt(2 * GRAVITY * NET_APEX)) / GRAVITY;
            return { side, rise, speed: (floor.distance + NET_LAND) / airtime };
        };
        const ahead = plan(heading);
        const behind = plan(-heading);
        let pick = ahead && ahead.speed <= reach ? ahead : behind && behind.speed <= reach ? behind : null;
        // Nothing in reach (a very wide pit): head for the nearer side; the
        // next bounce lands closer.
        pick ??= [ahead, behind].filter(Boolean).sort((a, b) => a.speed - b.speed)[0]
            ?? { side: heading, rise: Math.sqrt(2 * GRAVITY * (NET_DROP + NET_APEX)), speed: 0 };
        airborne(p);
        Object.assign(p, {
            y: net.y, vy: -pick.rise, vx: pick.side * Math.min(reach, pick.speed), ball: true, whirl: 0,
            revving: false, rev: 0, netBounce: true,
        });
        if (p.hurtTime === 0) p.face = pick.side;
        signal(run, 'net', p.x, net.y);
    }

    function loopSpeed(loop, ring) {
        const drop = ring.r * (1 - Math.cos(loop.theta));
        return Math.sqrt(Math.max(LOOP_MIN * LOOP_MIN, loop.entry * loop.entry - 2 * LOOP_GRAVITY * drop));
    }

    function placeInLoop(p, ring) {
        const { theta } = p.loop;
        const speed = loopSpeed(p.loop, ring);
        p.loop.speed = speed;
        p.x = ring.x + ring.r * Math.sin(theta);
        p.y = ring.y - ring.r + ring.r * Math.cos(theta);
        p.vx = speed * Math.cos(theta);
        p.vy = -speed * Math.sin(theta);
        // Canvas rotation for the hero, kept in (-π, π]: feet point away from
        // the loop's centre, so it is upside down (±π) at the top.
        p.angle = Math.atan2(-Math.sin(theta), Math.cos(theta));
    }

    function enterLoop(run, index, theta, entry) {
        const p = run.player;
        const ring = run.course.loops[index];
        const { max } = tune(run);
        p.loop = { index, theta, entry: Math.min(max, entry), speed: entry, ball: p.ball, jump: false };
        p.skid = false;
        p.floor = 'trail';
        p.whirl = 0;
        p.airWhirl = false;
        p.variableJump = false;
        placeInLoop(p, ring);
        signal(run, 'loop', ring.x, ring.y - ring.r, { power: Math.min(1, p.loop.entry / max) });
    }

    // Scripted loop: the hero travels the circle, slowed a little by gravity
    // on the way up, and leaves at the base at the speed they came in with.
    // A jump pressed on the way down comes out as a jump at the exit.
    function advanceLoop(run, input) {
        const { player: p, course } = run;
        const ring = course.loops[p.loop.index];
        p.loop.theta += loopSpeed(p.loop, ring) * STEP / ring.r;
        if (input.jumpPressed && p.loop.theta > Math.PI * 2 - LOOP_LATE_JUMP) p.loop.jump = true;
        if (p.loop.theta < Math.PI * 2) {
            placeInLoop(p, ring);
            return;
        }
        const { entry, theta, ball, jump, index } = p.loop;
        p.loop = null;
        p.loopExit = index;
        p.x = Math.min(course.length - 20, ring.x + (theta - Math.PI * 2) * ring.r);
        p.y = surfaceAt(course, p.x) ?? ring.y;
        p.vx = entry;
        p.vy = 0;
        p.angle = 0;
        p.floor = 'trail';
        p.ball = ball;
        p.coyote = COYOTE;
        if (jump) p.jumpBuffer = JUMP_BUFFER;
    }

    // An airborne hero flying right into a loop meets its far wall from the
    // inside and is carried round from there. Too slow and the wall just
    // stops them (they drop to the trail inside), so nobody flies through it.
    function catchLoop(run) {
        const { player: p, course } = run;
        if (p.floor !== null || p.loop || p.ko > 0) return;
        const loops = course.loops ?? [];
        for (let index = 0; index < loops.length; index++) {
            const ring = loops[index];
            if (index === p.loopExit) continue;
            if (p.x <= ring.x || p.x > ring.x + ring.r + Math.abs(p.vx) * STEP + 4) continue;
            const cy = ring.y - ring.r;
            const dx = p.x - ring.x;
            const dy = p.y - cy;
            const distance = Math.hypot(dx, dy);
            if (distance < ring.r) continue;
            if (Math.hypot(p.prevX - ring.x, p.prevY - cy) >= ring.r) continue;
            const theta = Math.atan2(dx, dy);
            const along = p.vx * Math.cos(theta) - p.vy * Math.sin(theta);
            // Meeting the wall low down or side-on, the speed turns to run
            // along it; only up in the ceiling part does a hero bounce off.
            const limits = tune(run);
            if (p.vx >= limits.loopAir && (along >= LOOP_MIN || theta < Math.PI * 0.7)) {
                const speed = clamp(Math.max(along, 0.8 * Math.hypot(p.vx, p.vy)), LOOP_MIN, limits.max);
                const entry = Math.sqrt(speed * speed + 2 * LOOP_GRAVITY * ring.r * (1 - Math.cos(theta)));
                enterLoop(run, index, theta, entry);
                return;
            }
            // Bounce off the inside of the wall.
            const nx = dx / distance;
            const ny = dy / distance;
            const outward = p.vx * nx + p.vy * ny;
            if (outward > 0) {
                p.vx -= 1.4 * outward * nx;
                p.vy -= 1.4 * outward * ny;
            }
            p.x = ring.x + nx * (ring.r - 1);
            p.y = cy + ny * (ring.r - 1);
            p.whirl = 0;
            signal(run, 'bump', p.x, p.y - BODY);
            return;
        }
    }

    function useTrailFeatures(run, previousX) {
        const { player: p, course } = run;
        if (p.floor !== 'trail' || run.finished) return;

        for (const spring of course.springs) {
            if (Math.abs(p.x - spring.x) > 24 || p.springCooldown > 0) continue;
            const ceiling = Math.sqrt(2 * GRAVITY * Math.max(0, spring.y - TOP_MARGIN));
            p.vy = -Math.min(spring.power ?? SPRING_POWER, ceiling);
            airborne(p);
            p.ball = false;
            p.revving = false;
            p.rev = 0;
            p.whirl = 0;
            p.springCooldown = 0.35;
            signal(run, 'spring', spring.x, spring.y);
            return;
        }

        if (p.surge === 0 && !p.revving) {
            for (const pad of course.pads) {
                if (p.x < pad || p.x > pad + 70) continue;
                const heading = Math.abs(p.vx) >= 60 ? Math.sign(p.vx) : p.face;
                p.vx = heading * Math.min(tune(run).max, Math.max(tune(run).boost, Math.abs(p.vx)));
                p.wind = Math.min(1, p.wind + 0.3);
                p.surge = 0.65;
                p.skid = false;
                signal(run, 'boost');
                break;
            }
        }

        if (p.vx < tune(run).loop) return;
        for (let index = 0; index < (course.loops ?? []).length; index++) {
            const ring = course.loops[index];
            if (previousX >= ring.x || p.x < ring.x || Math.abs(p.y - ring.y) > 16) continue;
            enterLoop(run, index, (p.x - ring.x) / ring.r, p.vx);
            return;
        }
    }

    function collect(run) {
        const { course, player: p } = run;
        if (p.ko > 0) return;
        const center = body(p);
        const seeds = course.seeds;
        // Seeds are sorted by x: start from the first one in reach.
        let low = 0;
        let high = seeds.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (seeds[middle].x < center.x - 34) low = middle + 1;
            else high = middle;
        }
        for (let index = low; index < seeds.length; index++) {
            const seed = seeds[index];
            if (seed.x > center.x + 34) break;
            if (Math.abs(seed.y - center.y) > 34 || run.seeds.has(index)) continue;
            run.seeds.add(index);
            run.seedCount++;
            p.wind = Math.min(1, p.wind + 0.045);
            signal(run, 'seed', seed.x, seed.y);
        }
        for (let index = 0; index < course.gems.length; index++) {
            const gem = course.gems[index];
            const flag = 1 << index;
            if (Math.abs(gem.x - center.x) > 36 || Math.abs(gem.y - center.y) > 36 || (run.gemMask & flag)) continue;
            run.gemMask |= flag;
            p.wind = 1;
            signal(run, 'gem', gem.x, gem.y);
        }
    }

    // Seeds knocked loose by a hit fly off, bounce along the ground and can be
    // grabbed back after LOOSE_GRAB seconds, until they fade at seed.life.
    // Big Devil sprays them high and mostly behind the hero's heading;
    // Little Devil fans its few out round the hero, easy to sweep back up.
    function scatter(run, count, x, y, heading) {
        const spray = tune(run).spray;
        for (let index = 0; index < count; index++) {
            if (spray) {
                // Spread evenly across the fan whatever the count, heights
                // shuffled so the fountain reads as a burst, not a line; the
                // seeds thrown furthest back fly highest.
                const across = (index + 0.5) / count;
                const up = 0.5 * (1 - across) + 0.5 * ((index * 0.618034 + 0.25) % 1);
                run.loose.push({
                    x, y, vx: heading * (SPRAY_BACK + (SPRAY_ON - SPRAY_BACK) * across),
                    vy: -(SPRAY_LOW + (SPRAY_HIGH - SPRAY_LOW) * up), age: 0, life: SPRAY_LIFE,
                });
                continue;
            }
            const outer = index < 10;
            const slot = (index % 10 + 0.5) / 10;
            const angle = -Math.PI * (0.1 + 0.8 * slot);
            const speed = outer ? 360 : 240;
            run.loose.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 60, age: 0, life: LOOSE_LIFE });
        }
    }

    function updateLoose(run) {
        const { loose, course, player: p } = run;
        if (!loose.length) return;
        const center = body(p);
        const bottom = deathY(course);
        for (let index = loose.length - 1; index >= 0; index--) {
            const seed = loose[index];
            seed.age += STEP;
            const previousX = seed.x;
            const previousY = seed.y;
            seed.vy = Math.min(900, seed.vy + LOOSE_GRAVITY * STEP);
            seed.x += seed.vx * STEP;
            seed.y += seed.vy * STEP;
            const ground = surfaceAt(course, seed.x);
            if (ground !== null && seed.y >= ground - 8) {
                const before = surfaceAt(course, previousX);
                if (before !== null && previousY <= before - 8 + 1) {
                    seed.y = ground - 8;
                    seed.vy = seed.vy > 120 ? -seed.vy * LOOSE_BOUNCE : 0;
                    seed.vx *= 0.82;
                } else {
                    seed.x = previousX;
                    seed.vx = -seed.vx * 0.5;
                }
            }
            for (const ledge of course.ledges) {
                if (seed.vy <= 0 || seed.x < ledge.x || seed.x > ledge.x + ledge.width) continue;
                if (previousY <= ledge.y - 8 && seed.y >= ledge.y - 8) {
                    seed.y = ledge.y - 8;
                    seed.vy = seed.vy > 120 ? -seed.vy * LOOSE_BOUNCE : 0;
                    seed.vx *= 0.82;
                }
            }
            if (seed.age >= (seed.life ?? LOOSE_LIFE) || seed.y > bottom) {
                loose.splice(index, 1);
            } else if (p.ko === 0 && seed.age >= LOOSE_GRAB && Math.abs(seed.x - center.x) <= 32 && Math.abs(seed.y - center.y) <= 34) {
                loose.splice(index, 1);
                run.seedCount++;
                signal(run, 'seed', seed.x, seed.y);
            }
        }
    }

    // A hit knocks the hero back and scatters half the seeds they hold (at
    // most SCATTER_MAX, or 3 for a Little Devil), so a kid keeps most of a
    // big haul. A hit with none knocks them out: a short tumble, then back
    // to the last checkpoint.
    function hit(run, fromX) {
        const p = run.player;
        const center = body(p);
        const away = p.x <= fromX ? -1 : 1;
        const heading = Math.abs(p.vx) >= 60 ? Math.sign(p.vx) : p.face < 0 ? -1 : 1;
        const reset = {
            floor: null, coyote: 0, jumpBuffer: 0, variableJump: false, ball: false, whirl: 0,
            revving: false, rev: 0, skid: false, airWhirl: false,
        };
        if (run.seedCount <= 0) {
            Object.assign(p, reset, { vx: away * 220, vy: -560, hurtTime: KO_TIME, ko: KO_TIME, shield: KO_TIME + 1 });
            signal(run, 'hurt', center.x, center.y, { ko: true });
            shake(run, 0.5, center.x, center.y);
            return;
        }
        const count = Math.min(tune(run).scatter, Math.max(1, Math.ceil(run.seedCount / 2)));
        run.seedCount -= count;
        scatter(run, count, center.x, center.y, heading);
        Object.assign(p, reset, { vx: away * 340, vy: -460, hurtTime: HURT_TIME, shield: HIT_SHIELD });
        signal(run, 'hurt', center.x, center.y, { ko: false });
        signal(run, 'scatter', center.x, center.y, { count, left: run.seedCount });
        shake(run, 0.45, center.x, center.y);
    }

    function meetPuffs(run, input) {
        const { course, player: p } = run;
        if (p.loop || p.ko > 0 || run.finished) return;
        for (let index = 0; index < course.puffs.length; index++) {
            if (run.popped.has(index)) continue;
            const puff = puffPosition(course, index, run.enemyTime ?? run.time);
            if (Math.abs(p.x - puff.x) > 38 || p.y < puff.y - 38 || p.y > puff.y + 54) continue;
            const stomp = p.vy > 0 && p.prevY <= puff.y - 27;
            if (p.ball || p.whirl > 0 || p.revving || stomp) {
                run.popped.add(index);
                // Pops strung together without touching down build a chain
                // (the art and audio can climb with it).
                p.chain = p.floor === null ? (p.chain || 0) + 1 : 1;
                if (p.floor === null && p.vy > -300) {
                    p.vy = input.jump ? -620 : -520;
                    p.variableJump = false;
                    p.airWhirl = false;
                }
                signal(run, 'pop', puff.x, puff.y - 18, { kind: puff.kind, chain: p.chain });
            } else if (p.shield === 0 && p.hurtTime === 0) {
                hit(run, puff.x);
                return;
            }
        }
    }

    // ------------------------------------------------------------- camera

    // Vertical camera focus with a dead zone: small hops leave the camera
    // still, big climbs and falls drag it along, and standing on ground
    // slowly re-centres it.
    function follow(run) {
        const { player: p } = run;
        if (!Number.isFinite(run.focusY)) run.focusY = p.y;
        if (p.loop) return;
        if (p.y < run.focusY - FOCUS_UP) run.focusY = p.y + FOCUS_UP;
        else if (p.y > run.focusY + FOCUS_DOWN) run.focusY = p.y - FOCUS_DOWN;
        if (p.floor !== null) run.focusY = approach(run.focusY, p.y, FOCUS_SETTLE * STEP);
    }

    // How far from the trailing edge of the view the hero sits: far enough
    // back that LOOK_AHEAD seconds of course ahead stay in view.
    function framing(speed, viewWidth) {
        return clamp(viewWidth - LOOK_AHEAD * speed, viewWidth * FRAME_NEAR, viewWidth * FRAME_FAR);
    }

    // The first solid surface under the hero within FLOOR_LOOK px, or null.
    function floorBelow(course, p, time) {
        let below = Infinity;
        const ground = surfaceAt(course, p.x);
        if (ground !== null && ground > p.y + 4) below = ground;
        for (const ledge of course.ledges) {
            if (p.x >= ledge.x && p.x <= ledge.x + ledge.width && ledge.y > p.y + 4 && ledge.y < below) below = ledge.y;
        }
        for (const mover of course.movers ?? []) {
            const at = moverPosition(mover, time);
            if (p.x >= at.x && p.x <= at.x + mover.width && at.y > p.y + 4 && at.y < below) below = at.y;
        }
        return below - p.y <= FLOOR_LOOK ? below : null;
    }

    function cameraY(run, viewHeight) {
        const { player: p, course } = run;
        const height = course.height ?? VIEW_HEIGHT;
        if (height <= viewHeight) return 0;
        const focus = Number.isFinite(run.focusY) ? run.focusY : p.y;
        let y = focus - viewHeight * 0.66;
        if (!p.loop) {
            // Keep the ground under a high route in view, as long as the
            // hero's head still fits.
            const below = floorBelow(course, p, run.time);
            if (below !== null) y = Math.max(y, Math.min(below + FLOOR_MARGIN - viewHeight, p.y - HEAD_ROOM));
            y = Math.min(y, p.y - HEAD_ROOM);
        }
        return clamp(y, 0, height - viewHeight);
    }

    // What the camera follows: { x, speed, side } plus, in a loop or in the
    // last LOOP_LEAD s before one, `loop`: that loop's radius.
    function cameraAnchor(run) {
        const { player: p, course } = run;
        const ring = p.loop ? course.loops[p.loop.index] : null;
        const velocity = ring ? p.loop.entry : p.vx;
        const side = Math.abs(velocity) >= 60 ? Math.sign(velocity) : p.face < 0 ? -1 : 1;
        let loop = ring ? { r: ring.r } : null;
        if (!loop && p.vx > 0 && p.loopExit < 0) {
            for (const next of course.loops ?? []) {
                const ahead = next.x - p.x;
                if (ahead >= 0 && ahead <= p.vx * LOOP_LEAD) loop = { r: next.r };
            }
        }
        return { x: ring ? ring.x : p.x, speed: Math.abs(velocity), side, loop };
    }

    // How far from the trailing edge the anchor sits: the speed framing, or
    // in (and coming up to) a loop far enough in that the loop's back rim
    // stays LOOP_MARGIN of the view in from the edge.
    function anchorBack(anchor, viewWidth) {
        const back = framing(anchor.speed, viewWidth);
        if (!anchor.loop || anchor.side < 0) return back;
        return Math.min(viewWidth * 0.5, Math.max(back, anchor.loop.r + LOOP_MARGIN * viewWidth));
    }

    // Where the camera wants to be right now: { x, y } of the view's top-left
    // corner in world space. Inside a loop it holds still on the loop.
    function cameraTarget(run, viewWidth = 960, viewHeight = VIEW_HEIGHT) {
        const anchor = cameraAnchor(run);
        const back = anchorBack(anchor, viewWidth);
        const screen = anchor.side > 0 ? back : viewWidth - back;
        const x = clamp(anchor.x - screen, 0, Math.max(0, run.course.length - viewWidth));
        return { x, y: cameraY(run, viewHeight) };
    }

    // A smoothed camera for game.js. It eases where the hero sits in the view
    // (not the camera's position), so the view never lags behind a fast hero
    // and the runway ahead opens up smoothly with speed. Pass the previous
    // result (or null) and the frame time in seconds; returns { x, y, ... }.
    function followCamera(camera, run, viewWidth = 960, viewHeight = VIEW_HEIGHT, dt = 1 / 60) {
        const anchor = cameraAnchor(run);
        const back = anchorBack(anchor, viewWidth);
        const targetY = cameraY(run, viewHeight);
        const fresh = !camera || !Number.isFinite(camera.x) || camera.width !== viewWidth
            || Math.abs(anchor.x - camera.anchor) > viewWidth || Math.abs(targetY - camera.y) > viewHeight;
        const state = fresh ? { back, side: anchor.side, y: targetY } : camera;
        const ease = (rate) => 1 - Math.exp(-Math.max(0, dt) * rate);
        // Speeding up opens the runway quickly; slowing down closes it gently,
        // a loop a little faster so its back rim never touches the edge.
        state.back += (back - state.back) * ease(back < state.back ? 4 : anchor.loop ? LOOP_EASE : 2);
        state.side += (anchor.side - state.side) * ease(3);
        state.y += (targetY - state.y) * ease(7);
        const screen = viewWidth / 2 - state.side * (viewWidth / 2 - state.back);
        state.x = clamp(anchor.x - screen, 0, Math.max(0, run.course.length - viewWidth));
        state.anchor = anchor.x;
        state.width = viewWidth;
        return state;
    }

    // The world-space view for a canvas of pixelWidth x pixelHeight: the full
    // VIEW_HEIGHT of world tall, zoomed out on narrow (portrait) screens so
    // at least MIN_VIEW_WIDTH px of world stay visible. Height then grows
    // past VIEW_HEIGHT and the caller letterboxes or shows the extra.
    function viewSize(pixelWidth, pixelHeight) {
        const scale = Math.min(pixelHeight / VIEW_HEIGHT, pixelWidth / MIN_VIEW_WIDTH);
        return { scale, width: pixelWidth / scale, height: pixelHeight / scale };
    }

    // ------------------------------------------------------------- update

    function finalize(run) {
        const { player: p, course } = run;
        const grounded = p.floor !== null;
        if (!p.loop) {
            // Ease the body's tilt: toward the slope on the trail, upright on
            // ledges, platforms and in the air (never a one-frame snap).
            // (Never steeper than MAX_TILT: anything steeper is a wall face.)
            const target = p.floor === 'trail' ? clamp(Math.atan(slopeOf(surfaceAt, course, p.x)), -MAX_TILT, MAX_TILT) : 0;
            const rate = grounded ? 30 : 12;
            p.angle += (target - p.angle) * (1 - Math.exp(-STEP * rate));
            if (Math.abs(p.angle) < 1e-4) p.angle = 0;
        }
        p.speed = p.loop ? p.loop.speed : grounded ? Math.abs(p.vx) : Math.min(tune(run).max, Math.hypot(p.vx, p.vy));
        let state;
        if (run.settled) state = 'victory';
        else if (p.hurtTime > 0) state = 'hurt';
        else if (p.loop) state = 'loop';
        else if (p.revving) state = 'rev';
        else if (p.whirl > 0) state = 'dash';
        else if (p.ball) state = 'ball';
        else if (!grounded) state = p.vy < 0 ? 'jump' : 'fall';
        else if (p.skid) state = 'skid';
        else if (Math.abs(p.vx) > SETTLE_SPEED) state = 'run';
        else state = 'idle';
        p.idleTime = state === 'idle' ? p.idleTime + STEP : 0;
        p.state = state;
    }

    function tickTimers(p) {
        p.prevX = p.x;
        p.prevY = p.y;
        p.whirl = Math.max(0, p.whirl - STEP);
        p.surge = Math.max(0, p.surge - STEP);
        p.shield = Math.max(0, p.shield - STEP);
        p.hurtTime = Math.max(0, p.hurtTime - STEP);
        p.springCooldown = Math.max(0, p.springCooldown - STEP);
        p.wind = Math.min(1, p.wind + (p.floor !== null ? 0.40 : 0.25) * STEP);
    }

    // After the finish line: no input, no hazards, no timer. The hero lands,
    // skids to a stop and strikes the victory pose (run.settled).
    function runOut(run) {
        if (run.settled) return;
        const p = run.player;
        tickTimers(p);
        p.whirl = 0;
        if (p.loop) advanceLoop(run, NO_INPUT);
        else move(run, NO_INPUT);
        if (p.y > deathY(run.course)) {
            Object.assign(p, { x: run.course.finish, y: run.course.finishY, vx: 0, vy: 0, floor: 'trail' });
        }
        if (p.floor !== null && !p.loop && Math.abs(p.vx) < SETTLE_SPEED) {
            p.vx = 0;
            p.skid = false;
            run.settled = true;
        }
        follow(run);
        finalize(run);
    }

    function update(run, controls) {
        if (run.finished) {
            runOut(run);
            return;
        }
        const input = readControls(controls);
        run.started ||= input.left || input.right || input.jumpPressed || input.whirlPressed || input.whirl || input.down;
        if (!run.started) {
            run.player.idleTime += STEP;
            return;
        }
        run.time += STEP;
        run.enemyTime = run.time * tune(run).enemies;

        let p = run.player;
        tickTimers(p);
        if (p.ko > 0) {
            p.ko = Math.max(0, p.ko - STEP);
            if (p.ko === 0) {
                respawn(run, 'hit');
                finalize(run);
                return;
            }
        }

        if (p.loop) {
            advanceLoop(run, input);
            p.downHeld = input.down;
        } else {
            move(run, input);
            if (p.y > deathY(run.course)) {
                respawn(run, p.ko > 0 ? 'hit' : 'fall');
                finalize(run);
                return;
            }
            catchLoop(run);
            if (!p.loop) useTrailFeatures(run, p.prevX);
        }
        if (!p.loop && p.loopExit >= 0) {
            const ring = run.course.loops[p.loopExit];
            if (!ring || p.x > ring.x + ring.r + 8 || p.x < ring.x - ring.r) p.loopExit = -1;
        }
        collect(run);
        updateLoose(run);
        meetPuffs(run, input);

        p = run.player;
        const { course } = run;
        if (p.ko === 0) {
            for (let index = run.checkpoint + 1; index < course.checkpoints.length; index++) {
                const mark = course.checkpoints[index];
                if (p.x >= mark.x - 14 && p.x <= mark.x + 110 && p.y <= mark.y + 15) {
                    run.checkpoint = index;
                    signal(run, 'checkpoint', mark.x, mark.y - 58);
                }
            }
        }

        if (!p.loop && p.ko === 0 && p.x >= course.finish && p.y <= course.finishY + 10) {
            run.finished = true;
            Object.assign(p, { ball: false, whirl: 0, revving: false, rev: 0, hurtTime: 0 });
            signal(run, 'finish', course.finish, course.finishY - 90);
        }
        follow(run);
        finalize(run);
    }

    // What this engine does, for the menus (game.js): play modes (Little and
    // Big Devil), Rev-Whirl, loops, launch ramps and Little Devil's nets.
    const features = Object.freeze(['modes', 'rev', 'loops', 'ramps', 'nets']);

    const api = {
        STEP, VIEW_HEIGHT, WHIRL_COST, RUN_SPEED, MAX_SPEED, JUMP_SPEED, GRAVITY, REV_TIME, LOOP_ENTRY,
        SPRING_POWER, MIN_VIEW_WIDTH, LOOK_AHEAD, BODY, HOP_HEIGHT, AIR_ACCEL, CEILING, MODES, features,
        bitCount, createRun, update, puffPosition, moverPosition, cameraTarget, followCamera, viewSize,
    };
    Object.assign(R, api);
    if (typeof module !== 'undefined' && module.exports) module.exports = R;
})();
