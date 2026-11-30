const MahjongEngine = (() => {
    function shuffled(items, random) {
        const copy = [...items];
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }

    function geometry(tiles) {
        return new Map(tiles.map(tile => {
            const above = [], left = [], right = [];
            for (const other of tiles) {
                const dx = other.x - tile.x;
                if (Math.abs(other.y - tile.y) >= 1) continue;
                if (other.z > tile.z && Math.abs(dx) < 1) above.push(other.id);
                if (other.z === tile.z && dx === -1) left.push(other.id);
                if (other.z === tile.z && dx === 1) right.push(other.id);
            }
            return [tile.id, { above, left, right }];
        }));
    }

    function free(id, remaining, geometry) {
        if (!remaining.has(id)) return false;
        const { above, left, right } = geometry.get(id);
        return !above.some(other => remaining.has(other)) &&
            (!left.some(other => remaining.has(other)) || !right.some(other => remaining.has(other)));
    }

    function plan(tiles, rules, random) {
        // Pair exposed positions first, then put matching faces onto that legal removal order.
        const order = [...tiles].sort((a, b) => b.z - a.z);
        for (let attempt = 0; attempt < 12; attempt++) {
            const remaining = new Set(order.map(tile => tile.id));
            const pairs = [];
            while (remaining.size) {
                const open = order.filter(tile => free(tile.id, remaining, rules));
                if (open.length < 2) break;
                const choice = attempt === 11 ? open : shuffled(open, random);
                const [a, b] = choice;
                pairs.push([a.id, b.id]);
                remaining.delete(a.id);
                remaining.delete(b.id);
            }
            if (!remaining.size) return pairs;
        }
        return null;
    }

    class Round {
        constructor(key, level, timed, random = Math.random) {
            this.layout = MahjongLayouts.getLayout(key, level);
            this.random = random;
            this.timed = timed;
            this.tiles = this.layout.positions.map(tile => ({ ...tile }));
            this.total = this.tiles.length;
            this.remaining = new Set(this.tiles.map(tile => tile.id));
            this.rules = geometry(this.tiles);
            this.byId = new Map(this.tiles.map(tile => [tile.id, tile]));
            const faces = Array.from({ length: this.total / 2 }, (_, index) => this.layout.symbols[index % this.layout.symbols.length]);
            this.deal(faces, plan(this.tiles, this.rules, random));
            this.phase = 'ready';
            this.selected = null;
            this.hinted = [];
            this.elapsed = 0;
            this.moves = 0;
            this.attemptsMatched = 0;
            this.hints = this.layout.hints;
            this.shuffles = this.layout.shuffles;
            this.assists = 0;
            this.streak = 0;
            this.history = [];
            this.refresh();
        }

        deal(faces, pairs) {
            this.solution = pairs;
            const labels = shuffled(faces, this.random);
            pairs.forEach(([a, b], index) => {
                this.byId.get(a).symbol = labels[index];
                this.byId.get(b).symbol = labels[index];
            });
        }

        refresh() {
            this.available = new Set(this.tiles.filter(tile => free(tile.id, this.remaining, this.rules)).map(tile => tile.id));
            const groups = new Map();
            for (const id of this.available) {
                const symbol = this.byId.get(id).symbol;
                if (!groups.has(symbol)) groups.set(symbol, []);
                groups.get(symbol).push(id);
            }
            this.matches = 0;
            this.firstMatch = null;
            for (const group of groups.values()) {
                if (group.length < 2) continue;
                this.matches += group.length * (group.length - 1) / 2;
                if (!this.firstMatch) this.firstMatch = group.slice(0, 2);
            }
            const planned = this.solution.find(pair => pair.every(id => this.available.has(id)));
            if (planned) this.firstMatch = planned;
        }

        tick(now) {
            if (this.phase !== 'running') return;
            this.elapsed += Math.max(0, now - this.lastTick);
            this.lastTick = now;
            if (this.timed && this.elapsed >= this.layout.limit) {
                this.elapsed = this.layout.limit;
                this.phase = 'expired';
            }
        }

        startClock(now) {
            this.phase = 'running';
            this.lastTick = now;
        }

        canPlay() { return this.phase === 'ready' || this.phase === 'running'; }

        pick(id, now) {
            this.tick(now);
            if (!this.canPlay() || !this.remaining.has(id)) return null;
            if (!this.available.has(id)) return { type: 'blocked', ids: [id] };
            if (this.phase === 'ready') this.startClock(now);
            this.hinted = this.hinted.includes(id) ? this.hinted : [];
            const first = this.selected;
            if (first === null || first === id) {
                this.selected = first === id ? null : id;
                return { type: this.selected === null ? 'deselected' : 'selected', ids: [id] };
            }
            this.selected = null;
            this.hinted = [];
            this.moves++;
            const pair = [first, id];
            if (this.byId.get(first).symbol !== this.byId.get(id).symbol) {
                this.streak = 0;
                return { type: 'mismatch', ids: pair };
            }
            this.attemptsMatched++;
            this.streak++;
            for (const tile of pair) this.remaining.delete(tile);
            this.history.push(pair);
            this.refresh();
            if (this.remaining.size === 0) this.phase = 'won';
            else if (this.matches === 0) this.phase = 'stuck';
            return { type: 'match', ids: pair };
        }

        hint(now) {
            this.tick(now);
            if (!this.canPlay() || !this.firstMatch || this.hints <= 0) return false;
            if (this.hinted.length) return true;
            if (this.phase === 'ready') this.startClock(now);
            this.hints--;
            this.assists++;
            this.selected = null;
            this.hinted = [...this.firstMatch];
            return true;
        }

        undo(now) {
            this.tick(now);
            if (this.phase !== 'running' && this.phase !== 'stuck') return false;
            const last = this.history.pop();
            if (!last) return false;
            for (const id of last) this.remaining.add(id);
            this.assists++;
            this.selected = null;
            this.hinted = [];
            this.streak = 0;
            this.refresh();
            this.startClock(now);
            return true;
        }

        shuffle(now) {
            this.tick(now);
            if ((!this.canPlay() && this.phase !== 'stuck') || this.shuffles <= 0) return null;
            const active = this.tiles.filter(tile => this.remaining.has(tile.id));
            const groups = new Map();
            for (const tile of active) groups.set(tile.symbol, (groups.get(tile.symbol) || 0) + 1);
            const faces = [];
            for (const [symbol, count] of groups) for (let i = 0; i < count / 2; i++) faces.push(symbol);
            let pairs = plan(active, this.rules, this.random);
            const restacked = !pairs;
            if (restacked) {
                // A player's choices can leave a shape with just one open tile. Preserve the pairs in a fresh stack.
                const cols = Math.min(12, Math.ceil(Math.sqrt(active.length * 1.25)));
                active.forEach((tile, index) => Object.assign(tile, { x: index % cols, y: Math.floor(index / cols), z: 0 }));
                this.tiles = active;
                this.rules = geometry(active);
                this.byId = new Map(active.map(tile => [tile.id, tile]));
                pairs = plan(active, this.rules, this.random);
            }
            this.deal(faces, pairs);
            this.shuffles--;
            this.assists++;
            this.history = [];
            this.selected = null;
            this.hinted = [];
            this.streak = 0;
            this.refresh();
            this.startClock(now);
            return { restacked };
        }

        pause(now) {
            this.tick(now);
            if (!this.canPlay() && this.phase !== 'stuck') return false;
            this.prePause = this.phase;
            this.phase = 'paused';
            return true;
        }

        resume(now) {
            if (this.phase !== 'paused') return false;
            this.phase = this.prePause;
            this.lastTick = now;
            return true;
        }
    }

    return { Round, plan, geometry, free };
})();
