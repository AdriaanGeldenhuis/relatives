'use strict';

// Stage table and run score shared by the game, the offline queue and the
// leaderboard. games/rumblejack/stages.json holds the same table for the
// server, and games/rumblejack/api/scoring.php computes the same score, so a
// change here must be made in both (tests/rumblejack-scoring.test.cjs checks).
(() => {
    const Rumblejack = (globalThis.Rumblejack ??= {});

    // Stage IDs are permanent: saved progress and recorded scores refer to them.
    // maxSeeds and gems are what the course holds. parMs is 1.3x the golden
    // Big Devil autopilot clear (tests/rumblejack-autopilot.cjs), to the
    // nearest 500 ms. minMs is 90% of the time to run from the start to the
    // finish line at top speed the whole way, rounded down to 100 ms: a clear
    // faster than that is recorded but kept off the leaderboards.
    // tests/rumblejack-scoring.test.cjs recomputes all of these from the
    // courses and the engine.
    const STAGES = Object.freeze({
        'fernfall-1': Object.freeze({ world: 1, act: 1, maxSeeds: 510, gems: 3, parMs: 64500, minMs: 26900 }),
        'emberglass-1': Object.freeze({ world: 2, act: 1, maxSeeds: 648, gems: 3, parMs: 79000, minMs: 32300 }),
        'cloudcap-1': Object.freeze({ world: 3, act: 1, maxSeeds: 658, gems: 3, parMs: 80000, minMs: 32800 }),
        'fernfall-2': Object.freeze({ world: 1, act: 2, maxSeeds: 613, gems: 3, parMs: 79000, minMs: 32300 }),
        'emberglass-2': Object.freeze({ world: 2, act: 2, maxSeeds: 544, gems: 3, parMs: 73500, minMs: 29800 }),
        'cloudcap-2': Object.freeze({ world: 3, act: 2, maxSeeds: 644, gems: 3, parMs: 81000, minMs: 32900 }),
    });

    const BASE_POINTS = 600;
    const SEED_POINTS = 500;
    const GEM_POINTS = 450;
    const TIME_POINTS = 450;
    const MAX_RUN_SCORE = 2000;

    function clamp(value, low, high) {
        return Math.min(Math.max(value, low), high);
    }

    function whole(value) {
        return Number.isFinite(value) ? Math.trunc(value) : 0;
    }

    function stageIdFor(course) {
        if (course && typeof course.stage === 'string' && course.stage !== '') return course.stage;
        return `${course.id}-1`;
    }

    // Points for one cleared stage: 600 for the clear, up to 500 for seeds, up
    // to 450 for gems and up to 450 for time. A clear at or under par earns the
    // full time points, which fall to nothing at twice par.
    function runScore(stageId, seeds, gems, timeMs) {
        if (typeof stageId !== 'string' || !Object.hasOwn(STAGES, stageId)) return 0;
        const stage = STAGES[stageId];
        const seedPoints = Math.round(SEED_POINTS * clamp(whole(seeds), 0, stage.maxSeeds) / stage.maxSeeds);
        const gemPoints = stage.gems > 0 ? Math.round(GEM_POINTS * clamp(whole(gems), 0, stage.gems) / stage.gems) : 0;
        const time = Number.isFinite(timeMs) ? Math.trunc(timeMs) : Infinity;
        const timePoints = Math.round(TIME_POINTS * clamp((2 * stage.parMs - time) / stage.parMs, 0, 1));
        return Math.min(MAX_RUN_SCORE, BASE_POINTS + seedPoints + gemPoints + timePoints);
    }

    const scoring = { STAGES, MAX_RUN_SCORE, runScore, stageIdFor };
    Rumblejack.scoring = scoring;
    if (typeof module !== 'undefined' && module.exports) module.exports = scoring;
})();
