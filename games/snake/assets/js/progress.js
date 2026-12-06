const SnakeProgress = (() => {
    // Each test gets the current run and the lifetime totals saved before it.
    const ACHIEVEMENTS = {
        'first-bite': run => run.eaten >= 1,
        growing: run => run.length >= 15,
        serpent: run => run.length >= 40,
        century: run => run.score >= 100,
        'high-roller': run => run.score >= 300,
        'golden-touch': run => run.bonus >= 1,
        'gold-rush': run => run.bonus >= 3,
        'top-speed': run => run.mode === 'classic' && run.topSpeed,
        'zen-master': run => run.mode === 'zen' && run.eaten >= 50,
        sprinter: run => run.mode === 'sprint' && run.score >= 150,
        explorer: run => run.mode === 'adventure' && run.stagesCleared >= 3,
        legend: run => run.mode === 'adventure' && run.stagesCleared >= 8,
        marathon: run => run.time >= 180_000,
        collector: (run, totals) => totals.fruit + run.eaten >= 500,
        regular: (run, totals) => totals.runs + Number(Boolean(run.finished)) >= 25,
        perfect: run => run.cleared
    };
    const EMPTY = { runs: 0, fruit: 0, bonus: 0, longest: 0, time: 0, unlocked: {} };

    function load() {
        const saved = SnakeStorage.getProfile('progress', null);
        if (!saved || typeof saved !== 'object') return structuredCloneSafe(EMPTY);
        return {
            runs: Number(saved.runs) || 0,
            fruit: Number(saved.fruit) || 0,
            bonus: Number(saved.bonus) || 0,
            longest: Number(saved.longest) || 0,
            time: Number(saved.time) || 0,
            unlocked: saved.unlocked && typeof saved.unlocked === 'object' ? saved.unlocked : {}
        };
    }

    function structuredCloneSafe(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function save(data) {
        SnakeStorage.setProfile('progress', data);
    }

    function unlockNew(data, run) {
        const fresh = [];
        for (const [id, test] of Object.entries(ACHIEVEMENTS)) {
            if (data.unlocked[id]) continue;
            if (test(run, data)) {
                data.unlocked[id] = new Date().toISOString();
                fresh.push(id);
            }
        }
        return fresh;
    }

    // Live checks during a run: totals are only added when the run ends.
    function check(run) {
        const data = load();
        const fresh = unlockNew(data, run);
        if (fresh.length) save(data);
        return fresh;
    }

    function finishRun(run) {
        const data = load();
        const fresh = unlockNew(data, { ...run, finished: true });
        data.runs++;
        data.fruit += run.eaten;
        data.bonus += run.bonus;
        data.longest = Math.max(data.longest, run.length);
        data.time += Math.round(run.time);
        save(data);
        return fresh;
    }

    return { ids: Object.keys(ACHIEVEMENTS), load, check, finishRun };
})();
