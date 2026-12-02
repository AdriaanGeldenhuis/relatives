'use strict';

// Rumblejack course data. Courses are laid out by the Track builder below,
// section by section, and normalised by makeCourse into what the engine,
// renderer and menus read:
//   trails    ground polylines [[x, y], ...]; gaps between trails are pits
//   ramps     { x, w, h, y, top }: a wedge from the trail at x up to h px
//             tall at x + w (its tip, where it drops back to the trail)
//   loops     { x, y, r, seeds }: stands on the trail at x (y = ground there),
//             circle centre (x, y - r)
//   ledges    { x, y, width }: one-way platforms
//   movers    { x, y, width, dx, dy, period, phase }: lifts easing between
//             (x, y) and (x + dx, y + dy); Rumblejack.moverPosition(m, t)
//   puffs     [anchor, range, kind?] enemies; kind 'puff' (bramble puff,
//             drifts ±range, 0 = still), 'bot' (wind-up Bluster-bot walking
//             anchor ± range), 'hopper' (Bluster-bot bouncing on a spring);
//             Rumblejack.puffPosition(course, i, t) gives { x, y, kind, face, lift }
//   springs   { x, y, power }, pads (wind gusts) [x], checkpoints { x, y },
//             seeds { x, y } sorted by x, gems { x, y }, hints [from, to,
//             text, littleText?] (littleText: Little Devil's wording, if any),
//             finish, finishY, length, height (world height), deathY
globalThis.Rumblejack = (() => {
    const VIEW = 450;
    const SPRING_POWER = 960;
    const LOOP_SEEDS = 12;
    // A hero's body centre sits this far above the feet; loop seed rings and
    // flight arcs use it so seeds trace the path Rumblejack's body takes.
    const BODY = 24;
    // The engine's air physics, for tracing seed arcs along real flights.
    const GRAVITY = 1700;
    const RUN_SPEED = 800;
    const AIR_ACCEL = 1500;
    const JUMP = 700;
    const CEILING = 56;

    // Height of the trail (the solid ground polylines) at x, or null over a pit.
    function groundAt(course, x) {
        for (const trail of course.trails) {
            if (x < trail[0][0] || x > trail.at(-1)[0]) continue;
            // Binary search for the segment holding x.
            let low = 1;
            let high = trail.length - 1;
            while (low < high) {
                const middle = (low + high) >> 1;
                if (trail[middle][0] < x) low = middle + 1;
                else high = middle;
            }
            const [left, top] = trail[low - 1];
            const [right, bottom] = trail[low];
            return right === left ? bottom : top + (bottom - top) * (x - left) / (right - left);
        }
        return null;
    }

    // A ramp is a solid launch wedge sitting on the trail: its top rises from
    // the trail at ramp.x to ramp.h px above the trail at ramp.x + ramp.w, then
    // drops straight back down to the trail (the tip). Ramps sit on straight
    // trail segments, so the top is a straight line.
    function rampAt(course, x) {
        if (!course.ramps) return null;
        for (const ramp of course.ramps) {
            if (x < ramp.x || x > ramp.x + ramp.w) continue;
            const ground = groundAt(course, x);
            return ground === null ? null : ground - ramp.h * (x - ramp.x) / ramp.w;
        }
        return null;
    }

    // The solid surface the hero runs on: the trail, raised by any ramp.
    function surfaceAt(course, x) {
        const ground = groundAt(course, x);
        if (ground === null) return null;
        const ramp = rampAt(course, x);
        return ramp === null ? ground : Math.min(ground, ramp);
    }

    function list(value) {
        return Array.isArray(value) ? value : [];
    }

    // Traces a flight from feet (x, y) with velocity (vx, vy), holding the
    // run direction like a player would, until the feet come down on the
    // trail or a ledge. Returns body-centre points every 1/120 s.
    function trace(course, x, y, vx, vy) {
        const points = [];
        const dt = 1 / 120;
        for (let step = 0; step < 600; step++) {
            if (vx < RUN_SPEED) vx = Math.min(RUN_SPEED, vx + AIR_ACCEL * dt);
            const nextX = x + vx * dt;
            vy += GRAVITY * dt;
            const nextY = y + vy * dt;
            if (vy > 0) {
                const ground = surfaceAt(course, nextX);
                if (ground !== null && nextY >= ground && y <= ground + 2) break;
                if (course.ledges.some((l) => nextX >= l.x && nextX <= l.x + l.width && y <= l.y && nextY >= l.y)) break;
                if (nextY > course.height) break;
            }
            x = nextX;
            y = nextY;
            if (y < CEILING && vy < 0) {
                y = CEILING;
                vy = 0;
            }
            points.push([x, y - BODY]);
        }
        return points;
    }

    function makeCourse(course) {
        course.height = Number.isFinite(course.height) && course.height > VIEW ? course.height : VIEW;
        course.deathY = course.height + 76;
        course.hints = list(course.hints);
        course.puffs = list(course.puffs);
        course.pads = list(course.pads);
        course.ramps = list(course.ramps).map((ramp) => {
            const [x, w, h] = Array.isArray(ramp) ? ramp : [ramp.x, ramp.w, ramp.h];
            return { x, w, h };
        });
        for (const ramp of course.ramps) {
            ramp.y = groundAt(course, ramp.x);
            ramp.top = groundAt(course, ramp.x + ramp.w) - ramp.h;
        }
        course.loops = list(course.loops).map((loop) => {
            const [x, r, seeds = LOOP_SEEDS] = Array.isArray(loop) ? loop : [loop.x, loop.r, loop.seeds];
            return { x, y: groundAt(course, x), r, seeds };
        });
        course.ledges = list(course.ledges).map((ledge) => (Array.isArray(ledge) ? { x: ledge[0], y: ledge[1], width: ledge[2] } : ledge));
        course.movers = list(course.movers).map((mover) => {
            const [x, y, width, dx, dy, period, phase = 0] = Array.isArray(mover) ? mover
                : [mover.x, mover.y, mover.width, mover.dx, mover.dy, mover.period, mover.phase];
            return { x, y, width, dx, dy, period, phase };
        });

        const seeds = [];
        for (const [start, count, spacing] of list(course.rows)) {
            for (let index = 0; index < count; index++) {
                const x = start + index * spacing;
                const ground = surfaceAt(course, x);
                if (ground !== null) seeds.push({ x, y: ground - 30 });
            }
        }
        for (const [start, end, from, to, height, count] of list(course.arcs)) {
            for (let index = 0; index < count; index++) {
                const t = index / (count - 1);
                seeds.push({ x: start + (end - start) * t, y: from + (to - from) * t - 4 * height * t * (1 - t) });
            }
        }
        for (const [start, y, count, spacing] of list(course.high)) {
            for (let index = 0; index < count; index++) seeds.push({ x: start + index * spacing, y });
        }
        for (const [x, y] of list(course.dots)) seeds.push({ x, y });
        // Seed arcs along real flights: [x, vx, vy, count, y?] from the feet
        // at (x, y or the surface there), spread evenly over the airtime.
        for (const [x, vx, vy, count, y = surfaceAt(course, x)] of list(course.flights)) {
            const points = trace(course, x, y, vx, vy);
            for (let index = 0; index < count && points.length > 4; index++) {
                const [px, py] = points[Math.round((points.length - 1) * (index + 1) / (count + 1))];
                seeds.push({ x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10 });
            }
        }
        // A ring of seeds traces the body's path round every loop.
        for (const loop of course.loops) {
            const radius = loop.r - BODY;
            for (let index = 0; index < loop.seeds; index++) {
                const angle = Math.PI * 2 * index / loop.seeds;
                seeds.push({
                    x: Math.round((loop.x + radius * Math.sin(angle)) * 10) / 10,
                    y: Math.round((loop.y - loop.r + radius * Math.cos(angle)) * 10) / 10,
                });
            }
        }

        course.seeds = seeds.sort((a, b) => a.x - b.x || a.y - b.y);
        course.gems = course.gems.map((gem) => (Array.isArray(gem) ? { x: gem[0], y: gem[1] } : gem));
        course.springs = list(course.springs).map((spring) => {
            const [x, power = SPRING_POWER] = Array.isArray(spring) ? spring : [spring];
            return { x, y: groundAt(course, x), power };
        });
        course.checkpoints = list(course.checkpoints).map((x) => ({ x, y: groundAt(course, x) }));
        course.finishY = groundAt(course, course.finish);
        course.length = course.trails.at(-1).at(-1)[0];
        return course;
    }

    // ------------------------------------------------------------ builder
    //
    // Courses are laid left to right by a cursor (x, y = trail height there).
    // Each section method lays its ground and places what belongs to it, with
    // the spacing rules the fairness tests check built in: every hazard has a
    // run-up, every loop exit and checkpoint has clear runway after it.
    class Track {
        constructor(y) {
            this.x = 0;
            this.y = y;
            this.trails = [[[0, y]]];
            this.data = {
                ramps: [], loops: [], ledges: [], movers: [], rows: [], high: [], dots: [], flights: [],
                gems: [], springs: [], pads: [], puffs: [], checkpoints: [], hints: [],
            };
        }

        // Ground: a straight run of len px climbing or dropping dy.
        run(len, dy = 0) {
            this.x += len;
            this.y += dy;
            this.trails.at(-1).push([Math.round(this.x), Math.round(this.y)]);
            return this;
        }

        // A pit w px wide; the far side sits dy lower (or higher if negative).
        gap(w, dy = 0) {
            this.x += w;
            this.y += dy;
            this.trails.push([[Math.round(this.x), Math.round(this.y)]]);
            return this;
        }

        // A row of seeds over the ground from x, every spacing px.
        row(x, length, spacing = 70) {
            const count = Math.max(1, Math.floor(length / spacing) + 1);
            this.data.rows.push([Math.round(x), count, spacing]);
            return this;
        }

        // Seeds along the flight of a jump (or any launch) from x.
        flight(x, vx, vy, count, y) {
            this.data.flights.push(y === undefined ? [Math.round(x), vx, vy, count] : [Math.round(x), vx, vy, count, y]);
            return this;
        }

        // A hint shown while the hero is between from and to; `little` is the
        // Little Devil wording where it differs (nets catch every fall).
        hint(from, to, text, little) {
            this.data.hints.push(little ? [Math.round(from), Math.round(to), text, little] : [Math.round(from), Math.round(to), text]);
            return this;
        }

        enemy(x, range = 0, kind = 'puff') {
            this.data.puffs.push(kind === 'puff' ? [Math.round(x), range] : [Math.round(x), range, kind]);
            return this;
        }

        checkpoint(x = this.x) {
            this.data.checkpoints.push(Math.round(x));
            return this;
        }

        gem(x, y) {
            this.data.gems.push([Math.round(x), Math.round(y)]);
            return this;
        }

        ledge(x, y, width, seeds = true) {
            this.data.ledges.push([Math.round(x), Math.round(y), Math.round(width)]);
            if (seeds && width >= 140) {
                const count = Math.floor((width - 80) / 64) + 1;
                this.data.high.push([Math.round(x + 40), Math.round(y - 30), count, 64]);
            }
            return this;
        }

        // ---- sections

        // Flat ground with a seed row.
        flat(len, seeds = true) {
            if (seeds && len >= 240) this.row(this.x + 80, len - 160);
            return this.run(len);
        }

        // A straight climb or descent with seeds along it.
        slope(len, dy, seeds = true) {
            if (seeds && len >= 240) this.row(this.x + 80, len - 160);
            return this.run(len, dy);
        }

        // Rolling hills: `bumps` rises of `amp` px over len px.
        hills(len, amp, bumps = 2, seeds = true) {
            if (seeds) this.row(this.x + 60, len - 120, 76);
            const span = len / bumps;
            const base = this.y;
            for (let index = 0; index < bumps; index++) {
                for (const [at, lift] of [[0.25, 0.55], [0.5, 1], [0.75, 0.55], [1, 0]]) {
                    this.trails.at(-1).push([Math.round(this.x + span * at), Math.round(base - amp * lift)]);
                }
                this.x += span;
            }
            this.y = base;
            return this;
        }

        // A downhill dropping `drop` px over len px, with kicker bumps that
        // throw a fast hero into short hops.
        downhill(len, drop, kickers = 2, seeds = true) {
            if (seeds) this.row(this.x + 80, len - 160, 80);
            const parts = kickers + 1;
            const span = len / parts;
            for (let index = 0; index < parts; index++) {
                const fall = drop / parts;
                if (index < kickers) {
                    this.run(span * 0.74, fall * 1.0);
                    this.run(span * 0.14, -fall * 0.12);
                    this.run(span * 0.12, fall * 0.12);
                } else {
                    this.run(span * 0.6, fall * 0.75);
                    this.run(span * 0.4, fall * 0.25);
                }
            }
            return this;
        }

        // A pit w px wide with a run-up and landing; seeds trace the jump.
        pit(w, { dy = 0, lead = 480, land = 520, seeds = true } = {}) {
            this.flat(lead, seeds);
            const edge = this.x;
            this.flight(edge - 150, RUN_SPEED, -JUMP, 8);
            this.gap(w, dy);
            return this.flat(land, seeds);
        }

        // Steps the trail up `rise` px at a time: each step is a short wall
        // to jump up (a bump, not a fall, for anyone who misses it).
        steps(count, rise, tread = 760) {
            for (let index = 0; index < count; index++) {
                this.flight(this.x - 150, RUN_SPEED, -JUMP, 6);
                this.run(3, -rise);
                this.flat(tread);
            }
            return this;
        }

        // Drops the trail down cliffs of `fall` px.
        drops(count, fall, tread = 420) {
            for (let index = 0; index < count; index++) {
                this.flight(this.x - 20, RUN_SPEED, 0, 5);
                this.run(4, fall);
                this.flat(tread);
            }
            return this;
        }

        // A stretch with an enemy in the middle and a seed arc over it.
        foe(kind = 'puff', range = 0, { lead = 520, after = 640 } = {}) {
            const reach = range;
            this.flat(lead + reach, false);
            const x = this.x;
            this.enemy(x, range, kind);
            this.flight(x - 320, RUN_SPEED, -JUMP, 7);
            this.row(x - lead - reach + 60, lead - 260, 70);
            this.flat(after + reach, false);
            this.row(x + reach + 240, after - 300, 70);
            return this;
        }

        // A flat run with a line of seeds up in the air: jump to grab them.
        skyline(len, rise = 120) {
            const count = Math.floor((len - 260) / 64) + 1;
            this.data.high.push([Math.round(this.x + 130), Math.round(this.y - rise), count, 64]);
            return this.run(len);
        }

        // A wind gust, a loop and a long, clear runway after it (1.25 s at
        // the exit speed) so nobody leaves a loop straight into trouble.
        loop(r = 115, { gust = true, runout = 1350 } = {}) {
            if (gust) this.data.pads.push(Math.round(this.x + 60));
            this.flat(360 + r, false);
            this.data.loops.push([Math.round(this.x), r]);
            this.row(this.x + r + 160, runout - 260, 66);
            return this.run(r + runout);
        }

        // A launch ramp (w long, h tall) over a pit gapW wide, landing on a
        // long clear stretch. A gust before it makes sure of the speed.
        rampJump(w, h, gapW, { land = 1900, dy = 0, gust = true, lead = 640, speed = 980 } = {}) {
            if (gust) this.data.pads.push(Math.round(this.x + 80));
            this.flat(lead, false);
            this.data.ramps.push([Math.round(this.x), w, h]);
            this.run(w);
            const tip = this.x;
            const vy = -Math.min(1000 * Math.max(0.5, Math.min(1, h / 90)), 120 + speed * 0.8);
            this.flight(tip, speed, vy, 11, this.y - h);
            if (gapW > 0) this.gap(gapW, dy);
            this.flat(land, false);
            return tip;
        }

        // The big one: a ramp at the bottom of a downhill throws the hero
        // across a valley to a ledge-high landing. The valley is no pit:
        // anyone who misses the launch lands in it and climbs out by steps.
        // Returns the ramp tip's x.
        skyLaunch(w, h, { valley = 920, depth = 130, rise = 40, land = 2200, speed = 1200 } = {}) {
            this.data.pads.push(Math.round(this.x + 40));
            this.flat(260, false);
            this.data.ramps.push([Math.round(this.x), w, h]);
            this.run(w);
            const tip = this.x;
            const vy = -Math.min(1000 * Math.max(0.5, Math.min(1, h / 90)), 120 + speed * 0.8);
            this.flight(tip, speed, vy, 12, this.y - h);
            const climb = depth + rise;
            const wall = climb / 3;
            const tread = (valley - 260 - 380) / 2;
            this.run(260, depth);
            this.flat(380, false);
            for (let index = 0; index < 3; index++) {
                this.run(3, -wall);
                if (index < 2) this.run(tread - 3);
            }
            return this.flat(land, false), tip;
        }

        // A spring up to a high route of ledges over the trail (rise px up),
        // ending in a drop back to the trail. Returns the route's end x.
        springRoute(rise, lengths, { gapW = 170, gem = true } = {}) {
            this.flat(420, true);
            const spring = this.x;
            this.data.springs.push(Math.round(spring));
            let x = spring + 230;
            const top = this.y - rise;
            lengths.forEach((width, index) => {
                const y = top - (index % 2) * 26;
                this.ledge(x, y, width);
                if (index < lengths.length - 1) this.flight(x + width - 100, RUN_SPEED, -JUMP, 5, y);
                x += width + gapW;
            });
            const end = x - gapW;
            // The gem waits at the far end of the last ledge: stay up high.
            if (gem) this.gem(end - 50, top - ((lengths.length - 1) % 2) * 26 - 36);
            // The trail below runs on under the route and past where the hero
            // drops back down.
            this.flat(end - this.x + 700, false);
            this.row(spring + 300, end - spring - 300, 90);
            return end;
        }

        // Stepping stones over a pit: one-way ledges level with the trail,
        // spaced for a jump at running speed from each stone's edge.
        stones(count, { stone = 700, gapW = 220, lead = 460, land = 560 } = {}) {
            this.flat(lead);
            const y = this.y;
            this.flight(this.x - 110, RUN_SPEED, -JUMP, 6);
            let x = this.x + gapW;
            for (let index = 0; index < count; index++) {
                this.ledge(x, y, stone);
                this.flight(x + stone - 110, RUN_SPEED, -JUMP, 6, y);
                x += stone + gapW;
            }
            this.gap(x - this.x);
            return this.flat(land);
        }

        // A row of pits between short islands.
        islands(count, { gapW = 240, tread = 620, dy = 0 } = {}) {
            for (let index = 0; index < count; index++) {
                this.flight(this.x - 140, RUN_SPEED, -JUMP, 7);
                this.gap(gapW, dy);
                this.flat(tread);
            }
            return this;
        }

        // A wide pit with a low ledge inside holding a gem: drop in for it and
        // jump out, or leap the whole pit.
        pitGem(w = 440, depth = 60, { lead = 520, land = 560 } = {}) {
            this.flat(lead);
            const edge = this.x;
            this.flight(edge - 130, RUN_SPEED, -JUMP, 8);
            this.ledge(edge + 100, this.y + depth, w - 130, false);
            this.gem(edge + w / 2, this.y + depth - 40);
            this.gap(w);
            return this.flat(land);
        }

        // A lift (moving platform) riding up to a secret ledge with a gem.
        // Runners pass under both; jump onto the lift to ride it.
        lift(rise, { width = 150, period = 3.4, ledgeW = 380, after = 700 } = {}) {
            const x = this.x + 300;
            const low = this.y - 46;
            rise = Math.min(rise, low - 190);
            this.data.movers.push([x, low, width, 0, -rise, period, 0]);
            const top = low - rise + 6;
            this.ledge(x + width + 24, top, ledgeW);
            this.gem(x + width + 24 + ledgeW - 70, top - 60);
            this.flat(300 + width + ledgeW + after);
            return this;
        }

        build(meta) {
            const height = meta.height ?? VIEW;
            for (const trail of this.trails) {
                for (const [x, y] of trail) {
                    if (y < 150 || y > height - 50) throw new RangeError(`${meta.id}: trail y ${y} at x ${x} is outside the world`);
                }
            }
            return makeCourse({ ...meta, trails: this.trails, ...this.data });
        }
    }

    // ------------------------------------------------------------ courses

    // Fernfall Run: the tutorial showcase. Teaches running, jumping, popping
    // puffs and Bluster-bots, then loops, springs, ramps, steps and a huge
    // downhill. The world is taller than one screen (the camera follows).
    function fernfall() {
        const t = new Track(440);
        t.hint(0, 1450, 'Hold → to run. Rumblejack loves to go FAST!');
        t.flat(1350);
        t.hills(1100, 46, 2);
        // The jump hint stays up until the hero is over the gap.
        const gapEnd = t.x + 520 + 220;
        t.hint(1500, gapEnd, 'Press Jump to leap over the gap!');
        t.pit(220, { lead: 520 });
        t.hint(gapEnd + 10, 4750, 'Jump into bramble puffs: your spin ball pops them!');
        t.flat(400);
        t.foe('puff', 0, { lead: 700 });
        t.checkpoint(t.x - 300);
        t.skyline(900, 118);
        t.foe('puff', 70, { lead: 480, after: 420 });
        t.hills(800, 50, 1);
        // (Ends just short of the loop's back rim, so it never comes back
        // mid-loop.)
        t.hint(t.x - 1000, t.x + 350, 'Hit the wind gust at full speed and race round the loop!');
        t.loop(115);
        t.hint(t.x - 1200, t.x + 400, 'Bounce on the spring to find the high fern path!');
        const route = t.springRoute(190, [900, 520, 480]);
        t.checkpoint(route + 300);
        t.flat(520);
        t.hint(t.x - 900, t.x + 650, 'Bluster-bots! Spin-jump to pop them!');
        t.foe('bot', 110, { lead: 640 });
        t.foe('bot', 120);
        t.pit(260);
        t.hint(t.x - 300, t.x + 1100, 'Whirl or Rev-Whirl into the ramp to fly extra high!');
        const tip = t.rampJump(200, 85, 0, { land: 1500, gust: false, lead: 700, speed: 800 });
        t.ledge(tip + 620, 110, 460);
        t.gem(tip + 1010, 60);
        t.checkpoint(t.x - 900);
        t.hint(t.x - 500, t.x + 1000, 'Hoppers bounce! Run under them or spin-jump into them!');
        t.foe('hopper', 0, { lead: 560 });
        t.steps(3, 60);
        t.hint(t.x - 400, t.x + 1300, 'Big downhill! Hold → and hang on!');
        t.downhill(1700, 330, 1);
        const sky = t.skyLaunch(220, 90, { depth: 110 });
        t.gem(sky + 700, t.y + 40 - 90 - 294 - 24);
        t.checkpoint(t.x - 1300);
        t.foe('hopper', 0);
        t.foe('bot', 100);
        t.loop(120);
        t.checkpoint(t.x - 600);
        t.steps(3, 60);
        t.foe('puff', 60);
        t.rampJump(160, 60, 380, { land: 1200 });
        t.flat(500);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'fernfall', stage: 'fernfall-1', theme: 'fernfall', title: 'Fernfall Run', teaser: 'Loops, launch ramps and a huge downhill',
            height: 760, finish,
        });
    }

    // Emberglass Cavern: down through glowing crystal caves over lava pits:
    // stepping stones, cliffs, a lift to a secret ledge, a loop in the deep
    // and a climb back out.
    function emberglass() {
        const t = new Track(330);
        t.hint(0, 1500, 'Deep cave gaps ahead! Leap over every one.', 'Cave gaps ahead! Jump them, or bounce out of the net.');
        t.flat(1000);
        t.hills(900, 40, 2);
        t.pit(240);
        t.foe('bot', 100);
        t.hint(t.x - 600, t.x + 1000, 'Hop across the crystal stones!');
        t.stones(2);
        t.checkpoint(t.x - 300);
        t.skyline(800, 122);
        t.springRoute(150, [760, 520, 560]);
        t.flat(300);
        t.drops(2, 90);
        t.foe('bot', 100, { lead: 420 });
        t.foe('hopper', 0, { after: 760 });
        // A checkpoint right before the gem pit: dropping in for the crystal
        // and missing the jump out costs a second, not the whole cave.
        t.checkpoint(t.x - 460);
        t.hint(t.x - 700, t.x + 900, 'A crystal hides down in that pit...');
        t.pitGem(440);
        t.loop(110);
        t.checkpoint(t.x - 900);
        t.steps(2, 60);
        t.foe('puff', 80);
        t.foe('bot', 120);
        t.rampJump(170, 70, 420, { land: 1700 });
        t.checkpoint(t.x - 1150);
        t.stones(3);
        t.flat(300);
        t.downhill(1700, 260, 1);
        t.foe('bot', 110);
        t.foe('hopper', 0);
        t.loop(115);
        t.checkpoint(t.x - 700);
        t.hint(t.x - 500, t.x + 1100, 'Jump on the lift and ride it up!');
        t.lift(230);
        t.foe('bot', 90, { lead: 400 });
        t.steps(3, 60);
        t.skyline(800, 120);
        t.checkpoint(t.x - 500);
        t.flat(700);
        t.foe('puff', 70);
        t.pit(300);
        t.rampJump(160, 60, 400, { land: 1200 });
        t.flat(400);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'emberglass', stage: 'emberglass-1', theme: 'emberglass', title: 'Emberglass Cavern', teaser: 'Glowing crystals and secret high paths',
            height: 760, finish,
        });
    }

    // Cloudcap Cliffs: a climb from the low cloud line up to the windmill on
    // the cap: island hops, springs, lifts, two loops and big ramp leaps.
    function cloudcap() {
        const t = new Track(640);
        t.hint(0, 1500, 'Cloud islands! Jump from edge to edge.');
        t.flat(1000);
        t.islands(3);
        t.checkpoint(t.x - 300);
        t.steps(2, 60);
        t.foe('bot', 110);
        t.springRoute(200, [700, 520, 600]);
        // Checkpoints sit within a few seconds of every pit.
        t.checkpoint(t.x - 500);
        t.pit(300);
        t.rampJump(180, 80, 480, { land: 1800 });
        t.checkpoint(t.x - 1150);
        t.foe('hopper', 0);
        t.foe('puff', 80);
        t.loop(115);
        t.checkpoint(t.x - 700);
        t.steps(3, 60);
        t.skyline(800, 120);
        t.hint(t.x - 300, t.x + 1100, 'A cloud lift! Hop on for a secret gem.');
        t.lift(250);
        t.checkpoint(t.x - 600);
        t.foe('puff', 60, { lead: 420 });
        t.islands(2, { gapW: 280, tread: 660 });
        t.foe('bot', 110);
        t.foe('bot', 120);
        t.checkpoint(t.x + 60);
        t.hint(t.x + 200, t.x + 1800, 'Whirl down the hill for a giant sky launch!');
        t.flat(1000);
        t.downhill(1600, 200, 1);
        const sky = t.skyLaunch(220, 90);
        t.gem(sky + 700, t.y + 40 - 90 - 294 - 24);
        t.loop(120);
        t.checkpoint(t.x - 500);
        t.springRoute(200, [620, 560, 600], { gem: false });
        t.stones(2);
        t.checkpoint(t.x + 100);
        t.steps(2, 60);
        t.foe('hopper', 0);
        t.rampJump(160, 60, 400, { land: 1200 });
        t.flat(400);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'cloudcap', stage: 'cloudcap-1', theme: 'cloudcap', title: 'Cloudcap Cliffs', teaser: 'Sky islands and the fastest finish',
            height: 760, finish,
        });
    }

    // ------------------------------------------------------- Act 2 courses
    //
    // Each world's second act shares its world's look (id and theme) and
    // remixes the sections: fewer hints, longer combos, new set pieces.

    // Fernfall Treetops: an early loop, stepping stones, a high fern path,
    // a ramp leap, a lift to a hidden ledge and a sky launch to the finish.
    function fernfall2() {
        const t = new Track(420);
        t.hint(0, 1300, 'Act 2! The forest is faster now. Hold → and go!');
        t.flat(1200);
        t.hills(1000, 46, 2);
        t.pit(240, { lead: 480 });
        t.foe('puff', 0, { lead: 600 });
        t.checkpoint(t.x - 300);
        t.hint(t.x - 900, t.x + 350, 'Two loops in this act! Hit the gust and hold →!');
        t.loop(115);
        t.hint(t.x - 100, t.x + 1300, 'Stepping stones! Jump from the end of each one.');
        t.stones(2);
        t.skyline(800, 120);
        t.foe('bot', 110);
        t.springRoute(200, [620, 520, 600]);
        t.checkpoint(t.x - 400);
        t.steps(2, 60);
        t.foe('hopper', 0, { lead: 560 });
        t.rampJump(180, 80, 420, { land: 1700 });
        t.checkpoint(t.x - 1150);
        t.downhill(1600, 240, 1);
        t.foe('bot', 120);
        t.hint(t.x - 300, t.x + 1100, 'A leafy lift! Ride it up to a secret ledge.');
        t.lift(230);
        t.foe('puff', 70, { lead: 420 });
        t.loop(120);
        t.checkpoint(t.x - 600);
        t.flat(500);
        t.islands(2, { gapW: 260, tread: 640 });
        t.foe('hopper', 0);
        t.hint(t.x, t.x + 1500, 'Sky launch! Keep holding → off the big ramp!');
        const sky = t.skyLaunch(220, 90);
        t.gem(sky + 700, t.y + 40 - 90 - 294 - 24);
        t.checkpoint(t.x - 1300);
        t.foe('bot', 100);
        t.foe('puff', 60);
        t.hills(900, 50, 2);
        t.steps(2, 60);
        t.checkpoint(t.x - 500);
        t.foe('hopper', 0);
        t.springRoute(170, [560, 520], { gem: false });
        t.checkpoint(t.x - 500);
        t.pit(280);
        t.rampJump(160, 60, 380, { land: 1200 });
        t.flat(500);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'fernfall', stage: 'fernfall-2', theme: 'fernfall', title: 'Fernfall Treetops',
            teaser: 'Two loops, a secret lift and a sky launch', height: 760, finish,
        });
    }

    // Glowstone Deeps: cliffs down into the deep caves, long stepping stones,
    // a crystal pit, a lift and two loops, then a ramp leap back up.
    function emberglass2() {
        const t = new Track(300);
        t.hint(0, 1300, 'Act 2! Down into the glowing deeps!');
        t.flat(1100);
        t.drops(2, 80);
        t.foe('puff', 50);
        t.pit(260);
        t.checkpoint(t.x - 300);
        t.loop(110);
        t.hint(t.x - 100, t.x + 1300, 'Three crystal stones this time!');
        t.stones(3, { stone: 640 });
        t.checkpoint(t.x - 200);
        t.skyline(800, 120);
        t.foe('bot', 110);
        t.springRoute(160, [700, 560, 520]);
        t.flat(300);
        t.drops(1, 100);
        t.foe('hopper', 0, { after: 760 });
        t.checkpoint(t.x - 460);
        t.pitGem(440);
        t.loop(115);
        t.checkpoint(t.x - 900);
        t.foe('bot', 120);
        t.rampJump(170, 70, 420, { land: 1700 });
        t.checkpoint(t.x - 1150);
        t.steps(2, 60);
        t.foe('puff', 80);
        t.hint(t.x - 300, t.x + 1100, 'Glowstone lift! Ride it up for a crystal.');
        t.lift(230);
        t.checkpoint(t.x - 600);
        t.foe('bot', 90, { lead: 400 });
        t.islands(2, { gapW: 240, tread: 640 });
        t.foe('hopper', 0);
        t.checkpoint(t.x - 300);
        t.hint(t.x + 600, t.x + 2100, 'Down the hill and off the big ramp!');
        t.flat(600);
        t.downhill(1500, 160, 1);
        t.skyLaunch(220, 90, { depth: 100 });
        t.checkpoint(t.x - 1300);
        t.foe('bot', 100);
        t.hills(900, 40, 2);
        t.rampJump(160, 60, 400, { land: 1200 });
        t.flat(400);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'emberglass', stage: 'emberglass-2', theme: 'emberglass', title: 'Glowstone Deeps',
            teaser: 'Cliff drops, crystal stones and two loops', height: 760, finish,
        });
    }

    // Windmill Heights: island hops and spring paths up the cliffs, a loop,
    // a lift, a giant sky launch into a second loop and a final leap.
    function cloudcap2() {
        const t = new Track(600);
        t.hint(0, 1300, 'Act 2! Hop the clouds up to the windmills!');
        t.flat(1100);
        t.islands(2, { gapW: 260 });
        t.checkpoint(t.x - 300);
        t.steps(2, 60);
        t.foe('hopper', 0);
        t.loop(115);
        t.checkpoint(t.x - 700);
        t.springRoute(200, [600, 520, 620]);
        t.checkpoint(t.x - 600);
        t.foe('bot', 110);
        // (Room after the bot to land a jump over it before the pit.)
        t.pit(300, { lead: 1000 });
        t.rampJump(170, 75, 440, { land: 1700 });
        t.checkpoint(t.x - 1150);
        t.foe('puff', 70);
        t.hint(t.x - 300, t.x + 1100, 'Cloud lift! Hop on and ride it up.');
        t.lift(230);
        t.foe('bot', 100, { lead: 420 });
        t.checkpoint(t.x - 300);
        t.hills(1000, 50, 2);
        t.foe('puff', 0);
        t.flat(800);
        t.downhill(1500, 100, 1);
        const sky = t.skyLaunch(220, 90, { depth: 110 });
        t.gem(sky + 700, t.y + 40 - 90 - 294 - 24);
        t.loop(120);
        t.checkpoint(t.x - 1000);
        t.islands(2, { gapW: 280, tread: 660 });
        t.foe('bot', 120);
        t.stones(2);
        t.checkpoint(t.x + 100);
        t.steps(2, 60);
        t.foe('puff', 60);
        t.springRoute(180, [560, 520, 600], { gem: false });
        t.checkpoint(t.x - 500);
        t.foe('hopper', 0);
        t.pit(300, { lead: 1000 });
        t.rampJump(160, 60, 400, { land: 1200 });
        t.flat(400);
        const finish = t.x;
        t.flat(1100, false);
        return t.build({
            id: 'cloudcap', stage: 'cloudcap-2', theme: 'cloudcap', title: 'Windmill Heights',
            teaser: 'Island hops, a sky launch and two loops', height: 760, finish,
        });
    }

    // Act 1s first (the title screen and the menus' tunes use them), then
    // the Act 2s.
    const courses = [fernfall(), emberglass(), cloudcap(), fernfall2(), emberglass2(), cloudcap2()];

    // The adventure's worlds and their stages, in order, for the map
    // (game.js). Stage ids are permanent: saves and scores refer to them.
    const act = (course, number) => ({ id: course.stage, act: number, course });
    const worlds = [
        { id: 'fernfall', stages: [act(courses[0], 1), act(courses[3], 2)] },
        { id: 'emberglass', stages: [act(courses[1], 1), act(courses[4], 2)] },
        { id: 'cloudcap', stages: [act(courses[2], 1), act(courses[5], 2)] },
        { id: 'kelp', soon: true, stages: [] },
        { id: 'storm', soon: true, stages: [] },
    ];

    // The air physics the seed arcs were traced with (tests check these
    // match the engine's).
    const flightPhysics = { GRAVITY, RUN_SPEED, AIR_ACCEL, JUMP_SPEED: JUMP, CEILING, BODY };
    const api = { courses, worlds, groundAt, surfaceAt, rampAt, makeCourse, Track, flightPhysics };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return api;
})();
