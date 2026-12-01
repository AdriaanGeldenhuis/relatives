'use strict';

(() => {
    const { groundAt } = Rumblejack;
    const STEP = 1 / 120;
    const VIEW_HEIGHT = 450;
    const START = 128;
    const RUN_SPEED = 550;
    const GRAVITY = 1670;
    const WHIRL_COST = 0.48;

    function approach(value, target, amount) {
        return value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);
    }

    function bitCount(mask) {
        return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1);
    }

    function newPlayer(x, y) {
        return {
            x, y, vx: 0, vy: 0, face: 1, floor: 'trail', coyote: 0, jumpBuffer: 0,
            variableJump: false, wind: 1, whirl: 0, surge: 0, shield: 0, springCooldown: 0,
        };
    }

    function createRun(course) {
        return {
            course,
            player: newPlayer(START, groundAt(course, START)),
            seeds: new Set(),
            gemMask: 0,
            popped: new Set(),
            checkpoint: -1,
            time: 0,
            started: false,
            finished: false,
            events: [],
        };
    }

    function puffPosition(course, index, time) {
        const [anchor, range] = course.puffs[index];
        const x = anchor + range * Math.sin(time * (1.08 + index * 0.07) + index * 1.8);
        return { x, y: groundAt(course, x) };
    }

    function signal(run, type, x = run.player.x, y = run.player.y) {
        run.events.push({ type, x, y });
    }

    function respawn(run) {
        const mark = run.course.checkpoints[run.checkpoint];
        const x = mark ? mark.x + 16 : START;
        run.player = newPlayer(x, groundAt(run.course, x));
        run.player.shield = 0.95;
        signal(run, 'respawn');
    }

    function land(run, previousX, previousY) {
        const { player, course } = run;
        if (player.vy < 0) return;

        const ground = groundAt(course, player.x);
        const lastGround = groundAt(course, previousX);
        const onSlope = player.floor === 'trail' && lastGround !== null && ground !== null;
        let floor = null;
        let surface = Infinity;
        if (ground !== null && (onSlope || (previousY <= ground + 7 && player.y >= ground))) {
            floor = 'trail';
            surface = ground;
        }
        for (const ledge of course.ledges) {
            if (player.x < ledge.x || player.x > ledge.x + ledge.width || ledge.y >= surface) continue;
            if (player.floor !== ledge && (previousY > ledge.y + 2 || player.y < ledge.y)) continue;
            floor = ledge;
            surface = ledge.y;
        }

        if (floor !== null) {
            if (player.floor === null && player.vy > 170) signal(run, 'land', player.x, surface);
            player.y = surface;
            player.vy = 0;
            player.variableJump = false;
        }
        player.floor = floor;
    }

    function updateMovement(run, controls) {
        const p = run.player;
        const direction = Number(controls.right) - Number(controls.left);
        const grounded = p.floor !== null;
        p.coyote = grounded ? 0.105 : Math.max(0, p.coyote - STEP);
        p.jumpBuffer = controls.jumpPressed ? 0.14 : Math.max(0, p.jumpBuffer - STEP);
        p.whirl = Math.max(0, p.whirl - STEP);
        p.surge = Math.max(0, p.surge - STEP);
        p.shield = Math.max(0, p.shield - STEP);
        p.springCooldown = Math.max(0, p.springCooldown - STEP);
        p.wind = Math.min(1, p.wind + (grounded ? 0.40 : 0.25) * STEP);

        if (p.whirl === 0 && direction !== 0) p.face = direction;
        if (controls.whirlPressed && p.wind >= WHIRL_COST && p.whirl === 0) {
            p.wind -= WHIRL_COST;
            p.whirl = 0.32;
            p.vx = p.face * 885;
            if (!grounded) p.vy = Math.min(p.vy, -62);
            signal(run, 'whirl', p.x, p.y - 21);
        }

        if (p.whirl === 0) {
            const target = direction * RUN_SPEED;
            const overspeed = direction * p.vx > RUN_SPEED;
            const acceleration = overspeed ? 490 : grounded ? 2350 : 1560;
            const friction = grounded ? 1780 : 440;
            p.vx = approach(p.vx, target, (direction ? acceleration : friction) * STEP);
        }

        if (p.jumpBuffer > 0 && p.coyote > 0) {
            p.vy = -646;
            p.floor = null;
            p.coyote = 0;
            p.jumpBuffer = 0;
            p.variableJump = true;
            signal(run, 'jump');
        }
        if (p.variableJump && !controls.jump && p.vy < -295) {
            p.vy = -295;
            p.variableJump = false;
        }

        const previousX = p.x;
        const previousY = p.y;
        p.vy = Math.min(950, p.vy + GRAVITY * (p.whirl > 0 && p.floor === null ? 0.45 : 1) * STEP);
        p.x = Math.min(run.course.length - 20, Math.max(25, p.x + p.vx * STEP));
        p.y += p.vy * STEP;
        land(run, previousX, previousY);
        return previousY;
    }

    function useTrailFeatures(run) {
        const { player: p, course } = run;
        if (p.floor !== 'trail') return;

        for (const spring of course.springs) {
            if (Math.abs(p.x - spring.x) > 22 || p.springCooldown > 0) continue;
            p.vy = -915;
            p.floor = null;
            p.coyote = 0;
            p.variableJump = false;
            p.springCooldown = 0.35;
            signal(run, 'spring', spring.x, spring.y);
            return;
        }

        if (p.surge > 0 || Math.abs(p.vx) < 90) return;
        for (const pad of course.pads) {
            if (p.x < pad || p.x > pad + 70) continue;
            p.vx = Math.sign(p.vx) * Math.max(755, Math.abs(p.vx));
            p.wind = Math.min(1, p.wind + 0.3);
            p.surge = 0.65;
            signal(run, 'boost');
            return;
        }
    }

    function collect(run) {
        const { course, player: p } = run;
        const center = p.y - 24;
        for (let index = 0; index < course.seeds.length; index++) {
            const seed = course.seeds[index];
            if (seed.x > p.x + 33) break;
            if (seed.x < p.x - 33 || Math.abs(seed.y - center) > 32 || run.seeds.has(index)) continue;
            run.seeds.add(index);
            p.wind = Math.min(1, p.wind + 0.045);
            signal(run, 'seed', seed.x, seed.y);
        }
        for (let index = 0; index < course.gems.length; index++) {
            const gem = course.gems[index];
            const flag = 1 << index;
            if (Math.abs(gem.x - p.x) > 36 || Math.abs(gem.y - center) > 36 || (run.gemMask & flag)) continue;
            run.gemMask |= flag;
            p.wind = 1;
            signal(run, 'gem', gem.x, gem.y);
        }
    }

    function meetPuffs(run, previousY) {
        const { course, player: p } = run;
        for (let index = 0; index < course.puffs.length; index++) {
            if (run.popped.has(index)) continue;
            const puff = puffPosition(course, index, run.time);
            if (Math.abs(p.x - puff.x) > 38 || p.y < puff.y - 38 || p.y > puff.y + 54) continue;
            const stomp = p.vy > 0 && previousY <= puff.y - 27;
            if (p.whirl > 0 || stomp) {
                run.popped.add(index);
                if (stomp) p.vy = -540;
                signal(run, 'pop', puff.x, puff.y - 18);
            } else if (p.shield === 0) {
                p.vx = p.x <= puff.x ? -320 : 320;
                p.vy = -395;
                p.floor = null;
                p.coyote = 0;
                p.variableJump = false;
                p.shield = 1.1;
                signal(run, 'bump', p.x, p.y - 22);
            }
        }
    }

    function update(run, controls) {
        if (run.finished) return;
        run.started ||= controls.left || controls.right || controls.jumpPressed || controls.whirlPressed;
        if (!run.started) return;
        run.time += STEP;

        const previousY = updateMovement(run, controls);
        if (run.player.y > VIEW_HEIGHT + 76) {
            respawn(run);
            return;
        }
        useTrailFeatures(run);
        collect(run);
        meetPuffs(run, previousY);

        const { player: p, course } = run;
        for (let index = run.checkpoint + 1; index < course.checkpoints.length; index++) {
            const mark = course.checkpoints[index];
            if (p.x >= mark.x - 14 && p.x <= mark.x + 110 && p.y <= mark.y + 15) {
                run.checkpoint = index;
                signal(run, 'checkpoint', mark.x, mark.y - 58);
            }
        }

        if (p.x >= course.finish && p.y <= course.finishY + 10) {
            run.finished = true;
            signal(run, 'finish', course.finish, course.finishY - 90);
        }
    }

    Object.assign(Rumblejack, { STEP, VIEW_HEIGHT, WHIRL_COST, bitCount, createRun, update, puffPosition });
})();
