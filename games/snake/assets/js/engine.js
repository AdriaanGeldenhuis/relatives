const SnakeEngine = (() => {
    const COLUMNS = 25;
    const ROWS = 16;
    const CLASSIC_PACE = 150;
    const POINTS_PER_FRUIT = 10;
    const VECTORS = {
        up: { x: 0, y: -1 },
        right: { x: 1, y: 0 },
        down: { x: 0, y: 1 },
        left: { x: -1, y: 0 }
    };
    const OPPOSITE = { up: 'down', right: 'left', down: 'up', left: 'right' };
    const MODES = {
        classic: { title: 'Classic', pace: CLASSIC_PACE, wraps: false },
        zen: { title: 'Zen', pace: 190, wraps: true },
        sprint: { title: 'Daily Sprint', pace: 130, wraps: false, duration: 60_000 }
    };
    const dailyCalendar = new Intl.DateTimeFormat('en', {
        timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit'
    });

    function dailyDate(timestamp = Date.now()) {
        const parts = Object.fromEntries(dailyCalendar.formatToParts(timestamp).map(({ type, value }) => [type, value]));
        return [parts.year, parts.month, parts.day].join('-');
    }

    function dailyRandom(date) {
        let seed = 2166136261;
        for (const char of date) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
        return () => {
            seed = (seed + 0x6d2b79f5) | 0;
            let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
            value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
            return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
        };
    }

    function swipeDirection(dx, dy, threshold) {
        const widest = Math.max(Math.abs(dx), Math.abs(dy));
        const narrowest = Math.min(Math.abs(dx), Math.abs(dy));
        if (widest < threshold || (widest < threshold * 1.85 && widest < narrowest * 1.24)) return null;

        return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    }

    function cellNumber(x, y) {
        return y * COLUMNS + x;
    }

    function wrap(value, size) {
        return (value + size) % size;
    }

    class Run {
        constructor(mode, random = Math.random) {
            this.mode = mode;
            this.random = random;
            this.segments = [{ x: 8, y: 8 }, { x: 7, y: 8 }, { x: 6, y: 8 }];
            this.previous = this.segments;
            this.direction = 'right';
            this.turns = [];
            this.score = 0;
            this.fruit = this.spawnFruit(true);
            this.collision = null;
        }

        get delay() {
            const mode = MODES[this.mode];
            if (mode.wraps) return mode.pace;

            const speedUps = Math.floor(this.score / POINTS_PER_FRUIT / 3);
            return Math.max(65, mode.pace - speedUps * 5);
        }

        turn(direction) {
            const last = this.turns[this.turns.length - 1] || this.direction;
            if (!Object.hasOwn(VECTORS, direction) || direction === last || direction === OPPOSITE[last] || this.turns.length >= 2) {
                return false;
            }

            this.turns.push(direction);
            return true;
        }

        step() {
            this.direction = this.turns.shift() || this.direction;
            const vector = VECTORS[this.direction];
            let x = this.segments[0].x + vector.x;
            let y = this.segments[0].y + vector.y;

            if (MODES[this.mode].wraps) {
                x = wrap(x, COLUMNS);
                y = wrap(y, ROWS);
            } else if (x < 0 || x >= COLUMNS || y < 0 || y >= ROWS) {
                this.collision = { x, y };
                return 'wall';
            }

            const grows = this.fruit?.x === x && this.fruit.y === y;
            // A moving tail vacates its cell on this tick.
            const occupiedLength = this.segments.length - Number(!grows);
            for (let i = 0; i < occupiedLength; i++) {
                if (this.segments[i].x === x && this.segments[i].y === y) {
                    this.collision = { x, y };
                    return 'body';
                }
            }

            this.previous = this.segments;
            this.segments = [{ x, y }, ...this.segments];
            if (!grows) {
                this.segments.pop();
                return 'move';
            }

            this.score += POINTS_PER_FRUIT;
            this.fruit = this.spawnFruit();
            return this.fruit ? 'fruit' : 'win';
        }

        spawnFruit(opening = false) {
            const head = this.segments[0];
            const occupied = new Set(this.segments.map(({ x, y }) => cellNumber(x, y)));
            const isSprint = this.mode === 'sprint';
            const empty = [];
            const preferred = [];

            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLUMNS; x++) {
                    const blocked = occupied.has(cellNumber(x, y));
                    if (blocked && !isSprint) continue;

                    const cell = { x, y };
                    if (!blocked) empty.push(cell);
                    // Give players a readable first target and room to turn after eating it.
                    const distance = Math.abs(x - head.x) + Math.abs(y - head.y);
                    const goodOpening = x >= 17 && x <= 20 && y >= 5 && y <= 11;
                    const goodSpacing = this.mode === 'zen' ? distance >= 3 : distance >= 7;
                    if (opening ? goodOpening : goodSpacing) preferred.push(cell);
                }
            }

            if (isSprint) {
                // Keep the seeded target independent of the route unless the snake occupies that tile.
                const start = Math.floor(this.random() * preferred.length);
                for (let i = 0; i < preferred.length; i++) {
                    const cell = preferred[(start + i) % preferred.length];
                    if (!occupied.has(cellNumber(cell.x, cell.y))) return cell;
                }
                return empty[Math.floor(this.random() * empty.length)] ?? null;
            }

            const candidates = preferred.length ? preferred : empty;
            return candidates[Math.floor(this.random() * candidates.length)] ?? null;
        }
    }

    return { COLUMNS, ROWS, CLASSIC_PACE, POINTS_PER_FRUIT, MODES, Run, dailyDate, dailyRandom, swipeDirection };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SnakeEngine;
