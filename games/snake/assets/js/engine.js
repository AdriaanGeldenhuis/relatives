const SnakeEngine = (() => {
    const COLUMNS = 25;
    const ROWS = 16;
    const CLASSIC_PACE = 150;
    const POINTS_PER_FRUIT = 10;
    const BONUS_POINTS = 50;
    // A golden fruit stays for about this long, counted in moves at the pace it appeared.
    const BONUS_TIME = 6500;
    const STAGE_GOAL = 10;
    const STAGE_POINTS = 50;
    const START = [{ x: 8, y: 8 }, { x: 7, y: 8 }, { x: 6, y: 8 }];
    const FRUIT_KINDS = ['apple', 'orange', 'cherry', 'grape', 'berry', 'lemon'];
    const VECTORS = {
        up: { x: 0, y: -1 },
        right: { x: 1, y: 0 },
        down: { x: 0, y: 1 },
        left: { x: -1, y: 0 }
    };
    const OPPOSITE = { up: 'down', right: 'left', down: 'up', left: 'right' };
    const MODES = {
        classic: { title: 'Classic', pace: CLASSIC_PACE, wraps: false },
        zen: { title: 'Zen', pace: 190, wraps: true, steady: true },
        sprint: { title: 'Daily Sprint', pace: 130, wraps: false, duration: 60_000 },
        adventure: { title: 'Adventure', pace: 160, wraps: true, stages: true }
    };
    // Adventure layouts: # is a wall. Open edges wrap to the opposite side.
    const STAGES = [
        {
            name: 'Pillars',
            map: [
                '.........................',
                '.........................',
                '...##...............##...',
                '...##......###......##...',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '...##......###......##...',
                '...##...............##...',
                '.........................',
                '.........................'
            ]
        },
        {
            name: 'Gates',
            map: [
                '##########.....##########',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '##########.....##########'
            ]
        },
        {
            name: 'Twin Rails',
            map: [
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '....#################....',
                '.........................',
                '.........................',
                '##.....................##',
                '##.....................##',
                '.........................',
                '.........................',
                '....#################....',
                '.........................',
                '.........................',
                '.........................',
                '.........................'
            ]
        },
        {
            name: 'Brackets',
            map: [
                '.........................',
                '.........................',
                '..######.........######..',
                '..#...................#..',
                '..#...................#..',
                '..#.........#.........#..',
                '............#............',
                '.........................',
                '.........................',
                '.........................',
                '..#.........#.........#..',
                '..#.........#.........#..',
                '..#...................#..',
                '..######.........######..',
                '.........................',
                '.........................'
            ]
        },
        {
            name: 'Columns',
            map: [
                '#########################',
                '#...........#...........#',
                '#...........#...........#',
                '#....#......#......#....#',
                '#....#......#......#....#',
                '#....#......#......#....#',
                '.........................',
                '.........................',
                '.........................',
                '.........................',
                '#....#......#......#....#',
                '#....#......#......#....#',
                '#....#......#......#....#',
                '#...........#...........#',
                '#...........#...........#',
                '#########################'
            ]
        },
        {
            name: 'Corridors',
            map: [
                '##########.....##########',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '##########.....##########',
                '#.......................#',
                '#.......................#',
                '#...........#...........#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '##########.....##########',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '##########.....##########'
            ]
        },
        {
            name: 'Vault',
            map: [
                '.........................',
                '...####...........####...',
                '.........................',
                '.........................',
                '#.........#######.......#',
                '#.........#.....#.......#',
                '#.........#.....#.......#',
                '#.......................#',
                '#.......................#',
                '#.......................#',
                '#.........#.....#.......#',
                '#.........#######.......#',
                '.........................',
                '.........................',
                '...####...........####...',
                '.........................'
            ]
        },
        {
            name: 'Labyrinth',
            map: [
                '###########...###########',
                '#.......................#',
                '#.......................#',
                '#...######..#..######...#',
                '#...#.......#.......#...#',
                '#...#.......#.......#...#',
                '#...........#....#......#',
                '.........................',
                '.........................',
                '.........................',
                '#...#.......#....#..#...#',
                '#...#.......#.......#...#',
                '#...######..#..######...#',
                '#.......................#',
                '#.......................#',
                '###########...###########'
            ]
        }
    ];
    const STAGE_WALLS = STAGES.map(({ map }) => {
        const walls = [];
        map.forEach((row, y) => [...row].forEach((tile, x) => {
            if (tile === '#') walls.push(cellNumber(x, y));
        }));
        return walls;
    });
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
        constructor(mode, random = Math.random, bonusRandom = Math.random) {
            this.mode = mode;
            this.random = random;
            this.bonusRandom = bonusRandom;
            this.score = 0;
            this.eaten = 0;
            this.bonusEaten = 0;
            this.steps = 0;
            this.stage = MODES[mode].stages ? 1 : 0;
            this.walls = new Set();
            this.nextBonusAt = 4 + Math.floor(this.bonusRandom() * 3);
            this.resetBoard();
        }

        resetBoard() {
            if (this.stage) this.walls = new Set(STAGE_WALLS[this.stage - 1]);
            this.segments = START.map(cell => ({ ...cell }));
            this.previous = this.segments;
            this.direction = 'right';
            this.turns = [];
            this.stageEaten = 0;
            this.bonus = null;
            this.collision = null;
            this.fruit = this.spawnFruit(true);
        }

        get delay() {
            const mode = MODES[this.mode];
            if (mode.steady) return mode.pace;
            if (mode.stages) return Math.max(96, mode.pace - (this.stage - 1) * 8);

            const speedUps = Math.floor(this.eaten / 3);
            return Math.max(65, mode.pace - speedUps * 5);
        }

        get stageName() {
            return this.stage ? STAGES[this.stage - 1].name : '';
        }

        nextStage() {
            if (!this.stage || this.stage >= STAGES.length) return false;

            this.stage++;
            this.resetBoard();
            this.nextBonusAt = this.eaten + 3 + Math.floor(this.bonusRandom() * 4);
            return true;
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
            if (this.walls.has(cellNumber(x, y))) {
                this.collision = { x, y };
                return 'wall';
            }

            const grows = this.fruit?.x === x && this.fruit.y === y;
            const treat = this.bonus?.x === x && this.bonus.y === y;
            // A moving tail vacates its cell on this tick.
            const occupiedLength = this.segments.length - Number(!grows);
            for (let i = 0; i < occupiedLength; i++) {
                if (this.segments[i].x === x && this.segments[i].y === y) {
                    this.collision = { x, y };
                    return 'body';
                }
            }

            this.steps++;
            this.previous = this.segments;
            this.segments = [{ x, y }, ...this.segments];
            if (!grows) this.segments.pop();

            let outcome = 'move';
            if (treat) {
                this.score += BONUS_POINTS;
                this.bonusEaten++;
                this.bonus = null;
                outcome = 'bonus';
            } else if (this.bonus && --this.bonus.ttl <= 0) {
                this.bonus = null;
            }
            if (!grows) return outcome;

            this.score += POINTS_PER_FRUIT;
            this.eaten++;
            if (this.stage && ++this.stageEaten >= STAGE_GOAL) {
                this.score += STAGE_POINTS;
                this.fruit = this.bonus = null;
                return this.stage >= STAGES.length ? 'win' : 'stage';
            }

            this.fruit = this.spawnFruit();
            if (!this.fruit && this.bonus) {
                // The golden fruit gives up the last free tile.
                this.bonus = null;
                this.fruit = this.spawnFruit();
            }
            if (!this.fruit) return 'win';
            if (!this.bonus && this.eaten >= this.nextBonusAt) this.spawnBonus();
            return 'fruit';
        }

        spawnBonus() {
            const head = this.segments[0];
            const blocked = new Set([...this.walls, ...this.segments.map(({ x, y }) => cellNumber(x, y))]);
            if (this.fruit) blocked.add(cellNumber(this.fruit.x, this.fruit.y));
            const cells = [];
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLUMNS; x++) {
                    if (!blocked.has(cellNumber(x, y)) && Math.abs(x - head.x) + Math.abs(y - head.y) >= 5) cells.push({ x, y });
                }
            }

            this.nextBonusAt = this.eaten + 6 + Math.floor(this.bonusRandom() * 4);
            if (cells.length < 8) return null;

            const cell = cells[Math.floor(this.bonusRandom() * cells.length)];
            const life = Math.max(24, Math.round(BONUS_TIME / this.delay));
            this.bonus = { x: cell.x, y: cell.y, ttl: life, life };
            return this.bonus;
        }

        label(cell) {
            if (cell) cell.kind = FRUIT_KINDS[(cell.x * 7 + cell.y * 13 + this.eaten * 5) % FRUIT_KINDS.length];
            return cell ?? null;
        }

        spawnFruit(opening = false) {
            const head = this.segments[0];
            const occupied = new Set(this.segments.map(({ x, y }) => cellNumber(x, y)));
            if (this.bonus) occupied.add(cellNumber(this.bonus.x, this.bonus.y));
            const isSprint = this.mode === 'sprint';
            const spacing = this.mode === 'zen' ? 3 : this.stage ? 5 : 7;
            const empty = [];
            const preferred = [];

            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLUMNS; x++) {
                    if (this.walls.has(cellNumber(x, y))) continue;
                    const blocked = occupied.has(cellNumber(x, y));
                    if (blocked && !isSprint) continue;

                    const cell = { x, y };
                    if (!blocked) empty.push(cell);
                    // Give players a readable first target and room to turn after eating it.
                    const distance = Math.abs(x - head.x) + Math.abs(y - head.y);
                    const goodOpening = x >= 17 && x <= 20 && y >= 5 && y <= 11;
                    if (opening ? goodOpening : distance >= spacing) preferred.push(cell);
                }
            }

            if (isSprint) {
                // Keep the seeded target independent of the route unless the snake occupies that tile.
                const start = Math.floor(this.random() * preferred.length);
                for (let i = 0; i < preferred.length; i++) {
                    const cell = preferred[(start + i) % preferred.length];
                    if (!occupied.has(cellNumber(cell.x, cell.y))) return this.label(cell);
                }
                return this.label(empty[Math.floor(this.random() * empty.length)]);
            }

            const candidates = preferred.length ? preferred : empty;
            return this.label(candidates[Math.floor(this.random() * candidates.length)]);
        }
    }

    return {
        COLUMNS, ROWS, CLASSIC_PACE, POINTS_PER_FRUIT, BONUS_POINTS, STAGE_GOAL, STAGE_POINTS, FRUIT_KINDS,
        MODES, STAGES, Run, dailyDate, dailyRandom, swipeDirection
    };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SnakeEngine;
