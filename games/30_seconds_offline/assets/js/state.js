const PartyGame = (() => {
    const SECONDS = 30;
    const KEYS = {
        match: 'thirty_seconds_current_match',
        history: 'thirty_seconds_match_history',
        settings: 'thirty_seconds_settings'
    };
    const DECKS = {
        mix: { name: 'Party Mix', symbol: '✦' },
        chaos: { name: 'Chaos', symbol: '↯' },
        family: { name: 'Family', symbol: '★' }
    };
    const DEFAULTS = { deck: 'mix', endCondition: 'score', targetScore: 15, maxRounds: 3, strictMode: false };
    const integer = (input, fallback, min, max) => Number.isInteger(Number(input)) ?
        Math.min(max, Math.max(min, Number(input))) : fallback;

    function settings(input = {}) {
        return {
            deck: Object.hasOwn(DECKS, input.deck) ? input.deck : DEFAULTS.deck,
            endCondition: input.endCondition === 'rounds' ? 'rounds' : DEFAULTS.endCondition,
            targetScore: integer(input.targetScore, DEFAULTS.targetScore, 5, 100),
            maxRounds: integer(input.maxRounds, DEFAULTS.maxRounds, 1, 30),
            strictMode: input.strictMode === true,
            turnDuration: SECONDS
        };
    }

    function create(teams, options, now = Date.now()) {
        return {
            v: 2, id: globalThis.crypto?.randomUUID?.() ?? now + '-' + Math.random().toString(36).slice(2),
            createdAt: new Date(now).toISOString(), status: 'active',
            teams: teams.map((team, id) => ({ id, name: team.name, players: [...team.players], score: 0 })),
            settings: settings(options), bags: {}, currentTurnIndex: 0, currentTurn: null, turnHistory: []
        };
    }

    function hydrate(match) {
        if (!match?.id || !Array.isArray(match.teams) || match.teams.length < 2 ||
            !match.teams.every(team => typeof team?.name === 'string' && Array.isArray(team.players) && team.players.length === 2) ||
            !Array.isArray(match.turnHistory) || !Number.isInteger(match.currentTurnIndex) || match.currentTurnIndex < 0) return null;
        if (match.v === 2) return match;
        // Keep scores, player names, and the current card from the previous release.
        match.v = 2;
        match.status = match.status === 'completed' ? 'completed' : 'active';
        match.settings = settings(match.settings ?? {});
        match.bags = {};
        const turn = match.currentTurn;
        if (turn && Array.isArray(turn.items) && turn.items.length === 5) {
            const started = Date.parse(turn.startedAt);
            turn.phase = Number.isFinite(started) ? 'playing' : 'ready';
            turn.deadline = Number.isFinite(started) ? started + SECONDS * 1000 : null;
            turn.focusedIndex = integer(turn.focusedIndex, 0, 0, 4);
            turn.actions = (turn.actions || []).filter(action => ['correct', 'strike'].includes(action.type))
                .map(action => ({ index: action.index, previous: 'open' }));
            for (const item of turn.items) item.status = item.status === 'struck' ? 'strike' : item.status === 'correct' ? 'correct' : 'open';
            if (!focusable(turn.items[turn.focusedIndex])) {
                const open = turn.items.findIndex(focusable);
                if (open >= 0) turn.focusedIndex = open;
                else review(match, 'complete', Date.now());
            }
        } else match.currentTurn = null;
        return match;
    }

    function shuffle(items, random) {
        const list = [...items];
        for (let i = list.length - 1; i > 0; i--) {
            const other = Math.floor(random() * (i + 1));
            [list[i], list[other]] = [list[other], list[i]];
        }
        return list;
    }

    function unique(items) {
        return [...new Map(items.map(item => [item.toLocaleLowerCase(), item])).values()];
    }

    function decks(source) {
        const chaos = unique(source.chaos);
        const funny = new Set(chaos.map(item => item.toLocaleLowerCase()));
        const regular = unique(source.prompts.flatMap(card => card.items)).filter(word => !funny.has(word.toLocaleLowerCase()));
        const family = unique(source.prompts.filter(card => card.category === 'kids').flatMap(card => card.items));
        if ([chaos, regular, family].some(list => list.length < 5)) throw new Error('Party deck is incomplete.');
        return { chaos, regular, family };
    }

    function deal(match, pools, random) {
        const key = match.settings.deck;
        const sources = key === 'mix' ? ['regular', 'regular', 'regular', 'regular', 'chaos'] : Array(5).fill(key);
        const words = [];
        for (const pool of sources) {
            let bag = (match.bags[pool] ??= []);
            let index = bag.findIndex(word => !words.includes(word));
            if (index < 0) {
                bag = match.bags[pool] = shuffle(pools[pool], random);
                index = bag.findIndex(word => !words.includes(word));
            }
            words.push(bag.splice(index, 1)[0]);
        }
        return shuffle(words, random);
    }

    function next(match) {
        const count = match.teams.length;
        const index = match.currentTurnIndex % count;
        const cycle = Math.floor(match.currentTurnIndex / count);
        const team = match.teams[index];
        return { team, index, round: cycle + 1, explainer: team.players[cycle % 2], guesser: team.players[1 - cycle % 2] };
    }

    function begin(match, pools, now, random = Math.random) {
        if (match.status !== 'active' || (match.currentTurn && match.currentTurn.phase !== 'ready')) return false;
        const player = next(match);
        match.currentTurn ??= {
            teamId: player.team.id, explainer: player.explainer, guesser: player.guesser,
            items: deal(match, pools, random).map(text => ({ text, status: 'open' })),
            focusedIndex: 0, actions: []
        };
        Object.assign(match.currentTurn, { phase: 'playing', startedAt: new Date(now).toISOString(), deadline: now + SECONDS * 1000 });
        return true;
    }

    function review(match, reason, now) {
        const turn = match.currentTurn;
        if (turn?.phase !== 'playing') return false;
        turn.phase = 'review';
        turn.reason = reason;
        turn.endedAt = new Date(Math.min(now, turn.deadline)).toISOString();
        return true;
    }

    function tick(match, now) {
        const turn = match?.currentTurn;
        return turn?.phase === 'playing' && now >= turn.deadline && review(match, 'time', now);
    }

    function finish(match, now) {
        return tick(match, now) || review(match, 'early', now);
    }

    function focusable(item) { return item.status === 'open' || item.status === 'pass'; }

    function focus(match, index, now) {
        if (tick(match, now)) return false;
        const turn = match?.currentTurn;
        if (turn?.phase !== 'playing' || !turn.items[index] || !focusable(turn.items[index])) return false;
        turn.focusedIndex = index;
        return true;
    }

    function mark(match, action, now) {
        if (tick(match, now)) return false;
        const turn = match?.currentTurn;
        if (turn?.phase !== 'playing' || !['correct', 'pass'].includes(action)) return false;
        const index = turn.focusedIndex;
        const item = turn.items[index];
        if (!focusable(item)) return false;
        if (item.status !== action) turn.actions.push({ index, previous: item.status });
        item.status = action;

        const order = Array.from({ length: turn.items.length }, (_, offset) => (index + offset + 1) % turn.items.length);
        const nextIndex = order.find(i => turn.items[i].status === 'open') ?? order.find(i => focusable(turn.items[i]));
        if (nextIndex === undefined) review(match, 'complete', now);
        else turn.focusedIndex = nextIndex;
        return true;
    }

    function undo(match, now) {
        if (tick(match, now)) return false;
        const turn = match?.currentTurn;
        if (turn?.phase !== 'playing') return false;
        const action = turn.actions.pop();
        if (!action) return false;
        turn.items[action.index].status = action.previous;
        turn.focusedIndex = action.index;
        return true;
    }

    function heard(match, now) {
        if (tick(match, now)) return false;
        const turn = match?.currentTurn;
        if (turn?.phase !== 'playing') return false;
        const item = turn.items[turn.focusedIndex];
        if (item.heard) return false;
        item.heard = true;
        return true;
    }

    function adjust(match, index, status) {
        const turn = match?.currentTurn;
        if (turn?.phase !== 'review' || !turn.items[index] || !['correct', 'strike'].includes(status)) return false;
        const item = turn.items[index];
        item.status = item.status === status ? 'open' : status;
        return true;
    }

    function bank(match, now) {
        const turn = match?.currentTurn;
        if (turn?.phase !== 'review' || match.status !== 'active') return false;
        const { team } = next(match);
        const result = {
            turnIndex: match.currentTurnIndex, teamId: team.id, teamName: team.name,
            explainer: turn.explainer, guesser: turn.guesser,
            startedAt: turn.startedAt, endedAt: turn.endedAt,
            correct: turn.items.filter(item => item.status === 'correct').length,
            items: turn.items.map(({ text, status }) => ({ text, status }))
        };
        team.score += result.correct;
        match.turnHistory.push(result);
        match.currentTurnIndex++;
        match.currentTurn = null;
        complete(match, now);
        return true;
    }

    function complete(match, now) {
        if (match.status !== 'active' || match.currentTurn || match.currentTurnIndex % match.teams.length !== 0) return false;
        const over = match.settings.endCondition === 'rounds' ?
            match.currentTurnIndex >= match.teams.length * match.settings.maxRounds :
            match.teams.some(team => team.score >= match.settings.targetScore);
        if (!over) return false;
        match.status = 'completed';
        match.completedAt = new Date(now).toISOString();
        return true;
    }

    function ranked(teams) { return [...teams].sort((a, b) => b.score - a.score); }

    function winners(teams) {
        const scores = ranked(teams);
        return scores.filter(team => team.score === scores[0].score);
    }

    function bestTurn(match) {
        return match.turnHistory.reduce((best, turn) => !best || turn.correct > best.correct ? turn : best, null);
    }

    function summary(match) {
        return {
            id: match.id, date: match.completedAt, teams: match.teams.map(({ name, score }) => ({ name, score })),
            winners: winners(match.teams).map(team => team.name), totalTurns: match.turnHistory.length
        };
    }

    function remember(history, match) {
        return [summary(match), ...history.filter(item => item.id !== match.id)].slice(0, 20);
    }

    function snapshot(match) {
        const data = {
            v: 2, t: match.teams.map(team => ({ n: team.name, s: team.score })),
            r: match.currentTurnIndex, done: match.status === 'completed'
        };
        const bytes = new TextEncoder().encode(JSON.stringify(data));
        return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function parseSnapshot(code) {
        if (typeof code !== 'string' || !code || code.length > 12500) return null;
        try {
            const bytes = atob(code.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/'));
            let data;
            try {
                data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes, byte => byte.charCodeAt(0))));
            } catch {
                data = JSON.parse(bytes);
            }
            if (![1, 2].includes(data?.v) || !Array.isArray(data.t) || data.t.length < 2 || data.t.length > 100 ||
                !data.t.every(team => team && typeof team.n === 'string' && team.n.length < 201 &&
                    Number.isInteger(team.s) && team.s >= 0 && team.s < 100000)) return null;
            return {
                teams: data.t.map((team, id) => ({ id, name: team.n, score: team.s })),
                turns: integer(data.r ?? data.ti, 0, 0, 100000), done: data.done === true
            };
        } catch {
            return null;
        }
    }

    return { SECONDS, KEYS, DECKS, DEFAULTS, create, hydrate, decks, next, begin, tick, finish,
        focus, mark, undo, heard, adjust, bank, complete, ranked, winners, bestTurn, remember, snapshot, parseSnapshot };
})();
