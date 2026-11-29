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
        zen: { title: 'Zen', pace: 190, wraps: true }
    };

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
            const empty = [];
            const preferred = [];

            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLUMNS; x++) {
                    if (occupied.has(cellNumber(x, y))) continue;

                    const cell = { x, y };
                    empty.push(cell);
                    // Give players a readable first target and room to turn after eating it.
                    const distance = Math.abs(x - head.x) + Math.abs(y - head.y);
                    const goodOpening = x >= 17 && x <= 20 && y >= 5 && y <= 11;
                    const goodSpacing = this.mode === 'zen' ? distance >= 3 : distance >= 7;
                    if (opening ? goodOpening : goodSpacing) preferred.push(cell);
                }
            }

            const candidates = preferred.length ? preferred : empty;
            return candidates[Math.floor(this.random() * candidates.length)] ?? null;
        }
    }

    return { COLUMNS, ROWS, CLASSIC_PACE, MODES, Run };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SnakeEngine;
