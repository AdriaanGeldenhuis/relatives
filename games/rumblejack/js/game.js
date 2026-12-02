'use strict';

// Rumblejack: the run loop, camera and screen effects, progress and unlocks,
// settings, music and the offline / upload status. js/ui.js owns the screens
// and calls back through the `host` object below; the engine, renderer and
// audio are feature-detected so older or newer versions still run.

// Dynamic resolution: when play frames run long, draw fewer pixels. Kept free
// of the page (Rumblejack.createResolutionGovernor) so tests can drive it.
//
// Frame times snap to whole display refreshes (16.7, 33.3, 50 ms), so each
// window of about a second and a half is judged three ways: its trimmed mean,
// the share of frames that missed a 60 Hz refresh (over 25 ms) and the share
// that missed two (over 42 ms). The limits sit between refreshes, so timer
// jitter never flips a frame from one side to the other.
//   - Two slow windows in a row step the scale down a level (1, .75, .5;
//     touch screens stop at .75, where art is still sharp). A very slow
//     window (mean over 38 ms) drops two levels at once, so a slow device
//     pays for one cache rebuild instead of two.
//   - Every change rebuilds the renderer's caches (a visible hitch on a slow
//     device), so changes favour natural breaks: the act card (the run is
//     drawn behind it, and one clearly slow window there is enough), a
//     respawn or a pause (which take a step already leaning due). The scale
//     never steps back up during a run; steps up wait for the start of a
//     run, after a whole run that was smooth. The scale reached is kept for
//     the next visit (game.js), so a slow device pays for it once.
//   - A step that did not help (a screen held at 30 Hz, or a device slowed by
//     something other than pixels) waits about six seconds before the next.
//     When two steps in a row did not help, the next run goes back to where
//     the misses began and the scale is left alone for three runs, then
//     judged afresh: nothing is locked for good.
(() => {
    const R = (globalThis.Rumblejack ??= {});
    const LEVELS = [1, .75, .5];
    const WINDOW_MS = 1500;
    const WINDOW_FRAMES = 20;

    function summarize(samples) {
        const sorted = samples.slice().sort((a, b) => a - b);
        const trim = Math.floor(sorted.length * .1);
        const kept = sorted.slice(trim, sorted.length - trim);
        const mean = kept.reduce((sum, value) => sum + value, 0) / Math.max(1, kept.length);
        const share = (limit) => samples.filter((value) => value > limit).length / samples.length;
        return { mean, slow: share(25), verySlow: share(42), median: sorted[Math.floor(sorted.length / 2)] };
    }

    function createResolutionGovernor(options = {}) {
        const floor = LEVELS.includes(options.floor) ? options.floor : .5;
        const levels = LEVELS.filter((level) => level >= floor);
        const snap = (value) => levels.find((level) => level <= value + 1e-6) ?? floor;
        let scale = snap(Number.isFinite(options.scale) ? options.scale : 1);
        let samples = [];
        let time = 0;
        let slowStreak = 0;
        let skip = 0;
        let probe = null;
        let wait = 0;
        let misses = 0;
        let missedFrom = null;
        let revertTo = null;
        let leaveRuns = 0;
        let stepped = false;
        let intro = { samples: [], time: 0, done: false };
        let windows = 0;
        let fastWindows = 0;
        let fastRuns = 0;
        // Levels found too slow this session: stepping back up to one of
        // them takes three smooth runs in a row rather than one.
        const slowAt = new Set();
        let last = null;

        function change(next, reason) {
            const from = scale;
            scale = next;
            samples = [];
            time = 0;
            slowStreak = 0;
            return { scale, from, reason };
        }

        // `steep`: the mean above which two levels go at once (play frames
        // cost more than the act card's, so the card's limit is lower).
        function stepDown(window, reason, steep = 38) {
            const index = levels.indexOf(scale);
            const drop = window && window.mean > steep ? 2 : 1;
            const next = levels[Math.min(levels.length - 1, index + drop)];
            if (next === undefined || next >= scale) return null;
            slowAt.add(scale);
            // Play windows after the step are judged against the one before it
            // (act-card frames cost less than play, so they are no yardstick).
            probe = reason === 'intro' ? null : { ...(window ?? last), from: scale };
            skip = 1;
            stepped = true;
            return change(next, reason);
        }

        return {
            get scale() { return scale; },
            get floor() { return floor; },
            // True while steps down are on hold (after a step that did not help).
            get held() { return wait > 0 || leaveRuns > 0 || revertTo !== null; },
            get last() { return last; },
            // One play frame of `ms` milliseconds. Returns { scale, from,
            // reason } when the scale should change now, else null.
            frame(ms) {
                if (!(ms > 0) || !Number.isFinite(ms)) return null;
                samples.push(ms);
                time += ms;
                if (time < WINDOW_MS || samples.length < WINDOW_FRAMES) return null;
                const window = summarize(samples);
                samples = [];
                time = 0;
                // The window after a change pays for the rebuilt caches.
                if (skip > 0) {
                    skip--;
                    return null;
                }
                last = window;
                windows++;
                const slow = window.mean > 20 || window.slow > .35;
                if (!slow && window.mean < 17.8 && window.slow < .1) fastWindows++;
                if (wait > 0) wait--;
                if (probe) {
                    const gain = window.mean <= probe.mean * .92 || window.slow <= probe.slow - .12 || window.verySlow <= probe.verySlow - .15;
                    if (gain) {
                        misses = 0;
                        missedFrom = null;
                    } else {
                        if (misses === 0) missedFrom = probe.from;
                        misses++;
                        wait = 4;
                        if (misses >= 2) revertTo = missedFrom;
                    }
                    probe = null;
                }
                if (!slow) {
                    slowStreak = 0;
                    return null;
                }
                slowStreak++;
                if (wait > 0 || leaveRuns > 0 || revertTo !== null || scale <= floor || slowStreak < 2) return null;
                return stepDown(window, 'slow');
            },
            // A frame of the act card, with the run drawn behind it: one
            // window there, and a clearly slow device steps down at once,
            // hidden by the card.
            intro(ms) {
                if (intro.done || !(ms > 0) || !Number.isFinite(ms)) return null;
                intro.samples.push(ms);
                intro.time += ms;
                if (intro.time < 1200 || intro.samples.length < 15) return null;
                intro.done = true;
                const window = summarize(intro.samples);
                last = window;
                if (leaveRuns > 0 || revertTo !== null || scale <= floor || !(window.mean > 26 || window.slow > .5)) return null;
                return stepDown(window, 'intro', 30);
            },
            // Frames that are not play (a pause, a menu): the half-made
            // window is dropped, the streak is kept.
            idle() {
                samples = [];
                time = 0;
            },
            // A respawn or a pause: a good moment for a step already leaning due.
            pause() {
                if (wait > 0 || leaveRuns > 0 || revertTo !== null || scale <= floor || slowStreak < 1) return null;
                return stepDown(last, 'break');
            },
            // The start of a run (behind the act card): steps up a level after
            // a whole smooth run, then starts the run's bookkeeping afresh.
            beginRun() {
                let result = null;
                const smooth = windows >= 5 && !stepped && fastWindows / windows >= .8;
                fastRuns = smooth ? fastRuns + 1 : windows >= 5 || stepped ? 0 : fastRuns;
                const index = levels.indexOf(scale);
                if (revertTo !== null) {
                    // Fewer pixels did not help: back to where that began.
                    if (revertTo > scale) result = change(snap(revertTo), 'revert');
                    revertTo = null;
                    leaveRuns = 3;
                } else if (leaveRuns > 0) {
                    leaveRuns--;
                } else if (index > 0 && fastRuns >= (slowAt.has(levels[index - 1]) ? 3 : 1)) {
                    fastRuns = 0;
                    result = change(levels[index - 1], 'smooth');
                }
                samples = [];
                time = 0;
                intro = { samples: [], time: 0, done: false };
                slowStreak = 0;
                skip = 0;
                probe = null;
                wait = 0;
                misses = 0;
                missedFrom = null;
                stepped = false;
                windows = 0;
                fastWindows = 0;
                return result;
            },
        };
    }

    R.createResolutionGovernor = createResolutionGovernor;
})();

(() => {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const R = globalThis.Rumblejack;
    const $ = (id) => document.getElementById(id);
    const app = $('app');
    const canvas = $('stage');
    const ctx = canvas?.getContext?.('2d', { alpha: false });
    if (!ctx || !R?.ui || !R.courses || !R.storage) {
        const warning = $('game-unavailable');
        if (warning) warning.hidden = false;
        return;
    }

    const { courses, STEP, VIEW_HEIGHT, WHIRL_COST, bitCount, createRun, update, burst, advanceParticles, drawRun, drawCard, createAudio, storage } = R;
    const { medalFor, shade } = R.ui;
    const page = document.body.dataset;
    const offlineShell = page.offline === 'true';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const coarsePointer = matchMedia('(any-pointer: coarse)');
    const touchScreen = matchMedia('(pointer: coarse)');
    const portrait = matchMedia('(orientation: portrait)');
    const standalone = matchMedia('(display-mode: standalone)');
    // At least this much course stays in view across the screen, so narrow
    // screens zoom out instead of hiding the runway ahead (engine.js agrees).
    const MIN_VIEW_WIDTH = Number.isFinite(R.MIN_VIEW_WIDTH) ? R.MIN_VIEW_WIDTH : 880;
    // Canvas backing-store budget: drawing cost follows pixel count, so the
    // canvas is capped (and scaled up by CSS) rather than matching 2x screens.
    const MAX_PIXELS = 2.2e6;
    const MAX_PIXELS_TOUCH = 1.3e6;
    const TOUCH_RATIO_CAP = 1.5;
    // The animated title scene costs about 30 ms per megapixel each frame in
    // software rendering (28 ms at 1280x720, measured), so it gets a smaller
    // canvas and is redrawn at most TITLE_FPS times a second.
    const MAX_TITLE_PIXELS = .75e6;
    const TITLE_FPS = 30;
    // Lowest ground the courses run on: on touch screens this line is kept
    // just above the thumb buttons.
    const FLOOR_LINE = 382;
    const MAX_TOUCH_EXTRA = 170;
    // Boxier touch screens (a 4:3 tablet) zoom out further, to this much
    // world across at 4:3, so a fast hero still sees about 0.6 s of course
    // ahead. The height that brings in is shown rather than letterboxed: the
    // camera frames the run above the buttons and a strip under them shows
    // what lies below. From an aspect of 1.6 up (phones held sideways) the
    // usual MIN_VIEW_WIDTH holds.
    const TOUCH_WIDE_VIEW = 1080;
    const MAX_TOUCH_EXTRA_WIDE = 300;
    // The finish: the windmill and the settled hero are eased to about this
    // far across the screen over VICTORY_EASE seconds.
    const VICTORY_SPOT = .5;
    const VICTORY_EASE = .5;
    // World height the renderer paints a view for; a taller screen (a narrow
    // portrait window) is letterboxed rather than shown half drawn.
    const MAX_VIEW_HEIGHT = VIEW_HEIGHT + MAX_TOUCH_EXTRA;
    const HIT_STOP = .06;
    // After the finish line the hero skids to a stop and poses: the results
    // come once they have settled (and held the pose a moment), never sooner
    // than CELEBRATE and never later than RUN_OUT seconds after the line.
    const CELEBRATE = .9;
    const VICTORY_HOLD = .5;
    const RUN_OUT = 1.5;
    // A hint stays up at least this long once shown, so slow readers finish it.
    const HINT_MIN = 2.5;
    const SKY = { fernfall: '#362762', emberglass: '#2d2047', cloudcap: '#464083' };
    const WORLD_INFO = [
        { id: 'fernfall', title: 'Fernfall Forest', color: '#8fd16a', deep: '#3d7a4a', kind: 0 },
        { id: 'emberglass', title: 'Emberglass Caverns', color: '#ff9a5c', deep: '#8e3b3f', kind: 1 },
        { id: 'cloudcap', title: 'Cloudcap Cliffs', color: '#8fb6ff', deep: '#4a5aa8', kind: 2 },
        { id: 'kelp', title: 'Kelp Coast', color: '#3fd9c1', deep: '#17706c', kind: 3, soon: true },
        { id: 'storm', title: 'Storm Engine', color: '#c08cff', deep: '#5a3a8a', kind: 4, soon: true },
    ];
    const syncText = {
        queued: 'Saved — uploads when you’re online',
        uploaded: 'Uploaded to the family board',
        failed: 'Couldn’t save this score on this device',
        kept: 'Score saved on this device',
        covered: 'Your best score on this stage is already waiting to upload',
        full: 'Too many scores are waiting — go online to upload them first',
    };
    const notices = { checkpoint: ['Checkpoint!', 1.2], gem: ['Wind gem!', 1.2], loop: ['Loop-de-loop!', 1], net: ['Boing! Safety net!', 1.1] };
    // Back at a checkpoint: what to say depends on what sent the hero there.
    const respawnNotices = { fall: ['Try that jump again!', 1.6], hit: ['Oof! Hold skyseeds to stay safe!', 2] };

    storage.init(page.account, page.playerName);
    const features = probeEngine();
    const settings = readSettings();
    const audio = createAudio(settings.music || settings.sfx);
    const worlds = buildWorlds();
    const stages = worlds.flatMap((world) => world.stages);
    let records = readRecords();
    let ui = null;
    let mode = 'idle';
    let backdrop = 'title';
    let current = null;
    let run = null;
    let particles = [];
    let clock = null;
    let accumulator = 0;
    let visualTime = 0;
    let celebrate = 0;
    let pendingResults = null;
    let hitStop = 0;
    let shakePower = 0;
    let settledAt = null;
    let hint = { text: null, since: 0 };
    let camera = { x: 0, y: 0 };
    // The engine's smoothed camera state (Rumblejack.followCamera), when it has one.
    let follow = null;
    let nativeCamera = false;
    let letterbox = 0;
    let dpr = 1;
    let cssWidth = 960;
    let cssHeight = 540;
    let scale = 1;
    let viewWidth = 960;
    let viewHeight = VIEW_HEIGHT;
    let needsPaint = true;
    let touchTarget = 0;
    let touchExtra = 0;
    // 0..1: how far the boxy-screen zoom-out (touchViewWidth) has eased in.
    let wideBlend = 0;
    let touchBand = 0;
    let touchLeft = 0;
    // How much of the move-pad clearance applies: all of it while slow (and
    // at the start line), none at full speed, eased so a sudden stop never
    // jolts the view.
    let padEase = 1;
    // The hint bubble's box in the app's frame (measured once per hint), and
    // whether it is faded because the hero is behind it.
    let hintBox = null;
    let hintFaded = false;
    let coverCache = null;
    let titlePaintedAt = -1;
    const extendedCourses = new WeakMap();
    const groundShades = new Map();
    // The resolution this device settled on, kept between visits so a slow
    // device does not pay for the same steps down every time it plays.
    const QUALITY_KEY = 'relatives:rumblejack:render-scale';
    const quality = R.createResolutionGovernor({ floor: coarsePointer.matches ? .75 : .5, scale: readQuality() });
    canvas.dataset.scale = String(quality.scale);
    let musicName = null;
    // Music held where it is (paused), to carry on from there on resume.
    let musicHeld = false;
    let autoFullscreen = false;
    let leavingFullscreen = false;
    let playedOnce = false;
    let titleSceneBroken = false;
    let titleRun = null;
    let resultRun = null;
    let resultStored = false;
    const uploaded = new Set();
    const refused = new Set();
    const hintElement = $('hint');
    const cover = new Image();
    cover.decoding = 'async';
    cover.src = '/games/rumblejack/img/cover.webp';

    // --- helpers ----------------------------------------------------------------

    function clamp(value, low, high) {
        return Math.min(high, Math.max(low, value));
    }

    function random(index, offset = 0) {
        const value = Math.sin(index * 78.233 + offset * 41.37) * 43758.5453;
        return value - Math.floor(value);
    }

    function setText(element, value) {
        const text = String(value);
        if (element && element.textContent !== text) element.textContent = text;
    }

    // Stage ids are permanent; scoring.js owns the mapping, with the same
    // fallback here so the courses stay playable if it failed to load.
    function stageIdFor(course) {
        try {
            const id = R.scoring?.stageIdFor?.(course);
            if (typeof id === 'string' && id) return id;
        } catch {
            // Use the fallback below.
        }
        return course.stage || `${course.id}-1`;
    }

    function scoreFor(stageId, seeds, gems, timeMs) {
        try {
            const score = R.scoring?.runScore?.(stageId, seeds, gems, timeMs);
            return Number.isSafeInteger(score) && score >= 0 ? score : null;
        } catch {
            return null;
        }
    }

    // Splits a score into the lines of the results tally by asking the scoring
    // rule for each part on its own; the clear bonus takes up any remainder.
    function scoreParts(stageId, seeds, gems, timeMs, total) {
        if (total === null) return null;
        try {
            const base = scoreFor(stageId, 0, 0, Infinity);
            const seedPoints = scoreFor(stageId, seeds, 0, Infinity) - base;
            const gemPoints = scoreFor(stageId, 0, gems, Infinity) - base;
            const timePoints = scoreFor(stageId, 0, 0, timeMs) - base;
            const clear = total - seedPoints - gemPoints - timePoints;
            const parts = { clear, seeds: seedPoints, gems: gemPoints, time: timePoints };
            return Object.values(parts).every((value) => Number.isSafeInteger(value) && value >= 0) ? parts : null;
        } catch {
            return null;
        }
    }

    // What the engine can do, so the menus never promise more: 'modes' (Little
    // Devil really plays differently), 'rev' (Rev-Whirl) and 'loops'. Declared
    // lists win; otherwise a quick headless run tells.
    function probeEngine() {
        const found = new Set();
        const declared = R.features ?? R.engineFeatures;
        if (Array.isArray(declared)) declared.forEach((name) => found.add(String(name)));
        else if (declared && typeof declared === 'object') Object.entries(declared).forEach(([name, on]) => on && found.add(name));
        if (R.MODES || R.modes) found.add('modes');
        try {
            const little = createRun(courses[0], { mode: 'little' });
            const big = createRun(courses[0], { mode: 'big' });
            if ([little.mode, little.options?.mode, little.difficulty].includes('little')) found.add('modes');
            if (!found.has('modes')) {
                const hold = { left: false, right: true, up: false, down: false, jump: false, whirl: false, jumpPressed: false, whirlPressed: false, pausePressed: false };
                for (let step = 0; step < 90; step++) {
                    update(little, hold);
                    update(big, hold);
                }
                if (Math.abs(little.player.x - big.player.x) > .5) found.add('modes');
            }
            if ('rev' in big.player) found.add('rev');
        } catch {
            // An engine that cannot be probed is treated as the classic one.
        }
        if (courses.some((course) => Array.isArray(course.loops) && course.loops.length)) found.add('loops');
        return found;
    }

    function playMode() {
        return features.has('modes') ? settings.difficulty ?? 'big' : 'big';
    }

    function sameName(a, b) {
        const key = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');
        return key(a) === key(b);
    }

    function seedCount(target) {
        return Number.isFinite(target.seedCount) ? target.seedCount : target.seeds.size;
    }

    // --- settings -----------------------------------------------------------------

    function readSettings() {
        const saved = storage.load().settings;
        const sound = saved.sound !== false;
        return {
            music: typeof saved.music === 'boolean' ? saved.music : sound,
            sfx: typeof saved.sfx === 'boolean' ? saved.sfx : sound,
            difficulty: saved.difficulty === 'little' || saved.difficulty === 'big' ? saved.difficulty : null,
            reducedEffects: typeof saved.reducedEffects === 'boolean' ? saved.reducedEffects : null,
        };
    }

    function reduced() {
        return settings.reducedEffects ?? reducedMotion.matches;
    }

    // The menus (CSS), the sprites and the renderer all follow one switch:
    // no full-screen streaks or flashes, gentler motion, no camera shake.
    function applyReduced() {
        const on = reduced();
        app.toggleAttribute('data-reduced', on);
        if (on) shakePower = 0;
        try { R.setReducedMotion?.(on); } catch { /* Drawing keeps its defaults. */ }
        needsPaint = true;
    }

    function setSetting(key, value) {
        if (!['music', 'sfx', 'difficulty', 'reducedEffects'].includes(key)) return;
        settings[key] = value;
        const data = storage.load();
        data.settings[key] = value;
        if (key === 'music' || key === 'sfx') {
            data.settings.music = settings.music;
            data.settings.sfx = settings.sfx;
            data.settings.sound = Boolean(settings.music || settings.sfx);
        }
        storage.save(data);
        if (key === 'music' || key === 'sfx') {
            audio.toggle(Boolean(settings.music || settings.sfx));
            applyMusic(false);
        }
        if (key === 'reducedEffects') applyReduced();
    }

    // --- worlds and progress -------------------------------------------------------

    function normalizeStage(world, stage, index) {
        const course = stage.course;
        const act = stage.act ?? index + 1;
        const isBoss = String(act).toLowerCase() === 'boss';
        const courseIndex = courses.indexOf(course);
        const id = typeof stage.id === 'string' && stage.id ? stage.id : stageIdFor(course);
        const ownTitle = stage.title || course.title || '';
        // A stage named after its own world (Cloudcap Cliffs in Cloudcap
        // Cliffs) is shown as the world and its act instead.
        const named = Boolean(ownTitle) && !sameName(ownTitle, world.title);
        return {
            key: id,
            id,
            act: isBoss ? 'boss' : act,
            isBoss,
            actLabel: isBoss ? 'Boss' : `Act ${act}`,
            title: named ? ownTitle : world.title,
            named,
            teaser: stage.teaser || course.teaser || '',
            course,
            courseIndex,
            tune: courseIndex >= 0 && courseIndex < 3 ? courseIndex : null,
            music: isBoss ? 'boss' : world.music,
            gemTotal: course.gems?.length ?? 3,
            world,
        };
    }

    // Rumblejack.worlds (from the content work) when it exists, else the five
    // worlds of the adventure with the three built courses as their Act 1s.
    function buildWorlds() {
        const source = Array.isArray(R.worlds) && R.worlds.length ? R.worlds : null;
        const list = (source ?? WORLD_INFO).map((entry, index) => {
            const info = WORLD_INFO.find((known) => known.id === entry.id) ?? WORLD_INFO[index] ?? {};
            const world = {
                id: String(entry.id ?? `world-${index + 1}`),
                index: Number.isFinite(entry.index) ? entry.index : index + 1,
                title: entry.title ?? info.title ?? `World ${index + 1}`,
                color: entry.color ?? info.color ?? '#dcf976',
                deep: entry.deep ?? (entry.color ? shade(entry.color, -.45) : info.deep),
                kind: info.kind ?? index % 5,
                music: entry.music ?? entry.id ?? info.id,
                stages: [],
            };
            let raw = [];
            if (source) raw = Array.isArray(entry.stages) ? entry.stages.filter((stage) => stage && typeof stage.course === 'object') : [];
            else if (!entry.soon && courses[index]) raw = [{ id: stageIdFor(courses[index]), act: 1, course: courses[index] }];
            world.stages = raw.map((stage, stageIndex) => normalizeStage(world, stage, stageIndex));
            world.soon = entry.soon === true || entry.comingSoon === true || world.stages.length === 0;
            return world;
        });
        return list;
    }

    function readRecords() {
        const saved = storage.load().stages;
        return new Map(stages.map((stage) => {
            const entry = saved[stage.id];
            return [stage.id, { timeMs: entry?.timeMs > 0 ? entry.timeMs : 0, gems: entry?.gems ?? 0, score: entry?.bestScore ?? 0 }];
        }));
    }

    // Keeps the better of what this page knows and what the device has saved
    // (another tab, or a save that only lives in memory for this visit).
    function refreshRecords() {
        const saved = readRecords();
        for (const [id, fresh] of saved) {
            const known = records.get(id) ?? { timeMs: 0, gems: 0, score: 0 };
            const time = Math.min(fresh.timeMs || Infinity, known.timeMs || Infinity);
            records.set(id, { timeMs: Number.isFinite(time) ? time : 0, gems: fresh.gems | known.gems, score: Math.max(fresh.score, known.score) });
        }
    }

    function recordOf(stage) {
        return records.get(stage.id) ?? { timeMs: 0, gems: 0, score: 0 };
    }

    // A world's first stage opens once the previous world's first stage is
    // cleared; later stages in a world open one after another.
    function applyProgress() {
        worlds.forEach((world, worldIndex) => {
            world.stages.forEach((stage, index) => {
                const record = recordOf(stage);
                const previous = index > 0 ? world.stages[index - 1] : worldIndex > 0 ? worlds[worldIndex - 1].stages[0] : null;
                stage.record = record;
                stage.cleared = record.timeMs > 0;
                stage.unlocked = worldIndex === 0 && index === 0 ? true : Boolean(previous && recordOf(previous).timeMs > 0);
                stage.lockText = previous ? `Clear ${previous.title}${index > 0 ? ` ${previous.actLabel}` : ''} to unlock.` : 'Locked';
                stage.gemCount = bitCount(record.gems);
                stage.medal = stage.cleared ? medalFor(record.score) ?? 'bronze' : null;
            });
            world.unlocked = world.stages.some((stage) => stage.unlocked);
        });
        return worlds;
    }

    // The map remembers which stages it has shown open, so a newly opened
    // stage or world gets its unlock moment exactly once.
    function mapSeen() {
        const seen = storage.load().map?.seen;
        return Array.isArray(seen) ? new Set(seen.filter((key) => typeof key === 'string')) : null;
    }

    function markMapSeen(keys) {
        const data = storage.load();
        const map = data.map && typeof data.map === 'object' ? data.map : {};
        const seen = new Set(Array.isArray(map.seen) ? map.seen : []);
        const before = seen.size;
        keys.forEach((key) => seen.add(key));
        if (seen.size === before && Array.isArray(map.seen)) return;
        data.map = { ...map, seen: [...seen] };
        storage.save(data);
    }

    function nextStage() {
        if (!current) return null;
        applyProgress();
        const index = stages.indexOf(current);
        const next = stages[index + 1];
        return next?.unlocked ? next : null;
    }

    function gemTotals() {
        applyProgress();
        return {
            found: stages.reduce((sum, stage) => sum + stage.gemCount, 0),
            total: stages.reduce((sum, stage) => sum + stage.gemTotal, 0),
        };
    }

    // --- audio ----------------------------------------------------------------------

    // Engine events carry extras (power, count, cause...) the effects use.
    function sfx(type, event) {
        if (!settings.sfx) return;
        try { audio.sound(type, event); } catch { /* Sound is optional. */ }
    }

    function fallbackTune() {
        return current && musicName === current.music ? current.tune : null;
    }

    function applyMusic(restart = false) {
        const on = Boolean(settings.music && musicName);
        if (typeof audio.music === 'function') {
            try {
                if (on && !musicHeld) audio.music(musicName, restart ? { restart: true } : undefined);
                // Paused: the tune keeps its place for the resume.
                else if (on) audio.play(false);
                else audio.music(null);
            } catch {
                // Music is optional.
            }
            return;
        }
        audio.play(on && !musicHeld && fallbackTune() !== null, restart);
    }

    function setMusic(name, restart = false) {
        if (name === musicName && !restart && !musicHeld) return;
        musicName = name;
        musicHeld = false;
        applyMusic(restart);
    }

    function holdMusic() {
        if (musicHeld) return;
        musicHeld = true;
        applyMusic(false);
    }

    // Browsers only start sound inside a user gesture (and touch screens only
    // on the tap's end), and can suspend it again later, so every gesture
    // nudges it awake. It costs nothing once it is running.
    function wakeAudio() {
        if (!settings.music && !settings.sfx) return;
        try { audio.wake(); } catch { /* Sound is optional. */ }
    }

    // --- input ------------------------------------------------------------------------

    // A small stand-in for js/input.js, so the game never fails without it.
    function fallbackInput({ touchRoot, isPlaying, onDeviceChange }) {
        const keys = {
            ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowDown: 'down', KeyS: 'down',
            Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyX: 'whirl', ShiftLeft: 'whirl', ShiftRight: 'whirl',
            Escape: 'pause', KeyP: 'pause',
        };
        const held = new Map();
        const edges = { jump: false, whirl: false, pause: false };
        const api = { lastDevice: touchScreen.matches ? 'touch' : 'keyboard' };
        const device = (name) => {
            if (api.lastDevice === name) return;
            api.lastDevice = name;
            onDeviceChange?.(name);
        };
        const hold = (source, action) => {
            if (held.has(source)) return;
            if (action in edges) edges[action] = true;
            held.set(source, action);
        };
        const pad = document.createElement('div');
        pad.className = 'touch-pad';
        pad.innerHTML = '<div class="touch-group"><button type="button" class="touch-button touch-arrow" data-input="left" aria-label="Run left">◀</button>'
            + '<button type="button" class="touch-button touch-arrow" data-input="right" aria-label="Run right">▶</button></div>'
            + '<div class="touch-group"><button type="button" class="touch-button touch-whirl" data-input="whirl">Whirl</button>'
            + '<button type="button" class="touch-button touch-jump" data-input="jump">Jump</button></div>';
        const buttons = [...pad.querySelectorAll('[data-input]')];
        for (const button of buttons) {
            button.addEventListener('pointerdown', (event) => {
                if (!isPlaying() || event.button !== 0) return;
                event.preventDefault();
                device('touch');
                button.setPointerCapture?.(event.pointerId);
                hold(`pointer-${event.pointerId}`, button.dataset.input);
                button.dataset.pressed = '';
            });
            for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
                button.addEventListener(name, (event) => {
                    held.delete(`pointer-${event.pointerId}`);
                    if (![...held.values()].includes(button.dataset.input)) button.removeAttribute('data-pressed');
                });
            }
        }
        const keydown = (event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || !keys[event.code] || !isPlaying()) return;
            if (event.code === 'Space' && event.target instanceof Element && event.target.closest('button, a')) return;
            event.preventDefault();
            device('keyboard');
            if (!event.repeat) hold(event.code, keys[event.code]);
        };
        const keyup = (event) => held.delete(event.code);
        document.addEventListener('keydown', keydown);
        document.addEventListener('keyup', keyup);
        return Object.assign(api, {
            controls() {
                const actions = new Set(held.values());
                const result = {
                    left: actions.has('left'), right: actions.has('right'), up: false, down: actions.has('down'),
                    jump: actions.has('jump'), whirl: actions.has('whirl'),
                    jumpPressed: edges.jump, whirlPressed: edges.whirl, pausePressed: edges.pause,
                };
                edges.jump = false;
                edges.whirl = false;
                edges.pause = false;
                return result;
            },
            clear() {
                held.clear();
                edges.jump = false;
                edges.whirl = false;
                edges.pause = false;
                buttons.forEach((button) => button.removeAttribute('data-pressed'));
            },
            setTouchVisible(show) {
                if (show && !pad.isConnected) touchRoot.append(pad);
                else if (!show && pad.isConnected) pad.remove();
            },
            destroy() {
                document.removeEventListener('keydown', keydown);
                document.removeEventListener('keyup', keyup);
                pad.remove();
            },
        });
    }

    function createInput() {
        // ui.js handles menu keys itself; the input module sends gamepad menu
        // actions and everything played.
        const options = {
            root: app,
            touchRoot: $('touch-root'),
            keyboardMenus: false,
            onMenuAction: (action, info) => ui?.menuAction(action, info) ?? false,
            onDeviceChange: () => syncTouch(),
            isPlaying: () => mode === 'playing' && ui?.screen === 'playing',
        };
        if (typeof R.input?.create === 'function') {
            try {
                const created = R.input.create(options);
                if (created && typeof created.controls === 'function') return created;
            } catch (error) {
                console.warn('Rumblejack: using the built-in controls', error);
            }
        }
        return fallbackInput(options);
    }

    const input = createInput();
    const touchCapable = () => navigator.maxTouchPoints > 0 || coarsePointer.matches;

    function touchMode() {
        const last = input.lastDevice;
        if (last === 'touch') return true;
        if (last === 'keyboard' || last === 'gamepad' || last === 'mouse') return false;
        return touchCapable();
    }

    function syncTouch() {
        const show = Boolean(ui && ui.screen === 'playing' && mode === 'playing' && touchMode());
        // Paused, the pads hide but a thumb still on one stays held for the resume.
        try { input.setTouchVisible?.(show, { keepHeld: mode === 'paused' }); } catch { /* Controls stay as they are. */ }
        if (app.hasAttribute('data-touch-visible') !== show) hintBox = null;
        app.toggleAttribute('data-touch-visible', show);
        app.toggleAttribute('data-touch', touchCapable());
        // Prompts and control hints follow what the player last used.
        const device = input.lastDevice === 'gamepad' ? 'gamepad' : touchMode() ? 'touch' : 'keyboard';
        if (app.dataset.device !== device) app.dataset.device = device;
        touchTarget = backdrop === 'run' && touchMode() ? touchReserve() : 0;
    }

    function readControls() {
        const raw = input.controls() ?? {};
        return {
            left: Boolean(raw.left), right: Boolean(raw.right), up: Boolean(raw.up), down: Boolean(raw.down),
            jump: Boolean(raw.jump), whirl: Boolean(raw.whirl),
            jumpPressed: Boolean(raw.jumpPressed), whirlPressed: Boolean(raw.whirlPressed), pausePressed: Boolean(raw.pausePressed),
        };
    }

    // --- canvas sizing and camera ----------------------------------------------------

    function renderRatio() {
        const coarse = coarsePointer.matches;
        const device = window.devicePixelRatio || 1;
        const pixels = Math.min(coarse ? MAX_PIXELS_TOUCH : MAX_PIXELS, backdrop === 'title' ? MAX_TITLE_PIXELS : Infinity);
        const budget = Math.sqrt(pixels / Math.max(1, cssWidth * cssHeight));
        return Math.max(.5, Math.min(device, coarse ? TOUCH_RATIO_CAP : 2, budget) * quality.scale);
    }

    function sizeCanvas() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        cssWidth = width;
        cssHeight = height;
        hintBox = null;
        measureTouch();
        touchTarget = backdrop === 'run' && touchMode() ? touchReserve() : 0;
        snapTouchFrame();
        applyResolution();
    }

    // `keepCamera`: a resolution step keeps the camera where it is (the view
    // shows the same world, only with fewer pixels); a resize starts it afresh.
    function applyResolution(keepCamera = false) {
        const ratio = renderRatio();
        const pixelWidth = Math.max(1, Math.round(cssWidth * ratio));
        const pixelHeight = Math.max(1, Math.round(cssHeight * ratio));
        if (pixelWidth !== canvas.width || pixelHeight !== canvas.height) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
            coverCache = null;
        }
        dpr = pixelWidth / cssWidth;
        computeView();
        if (run) aimCamera(0, !keepCamera);
        needsPaint = true;
        paint();
    }

    // World units shown on screen: the full VIEW_HEIGHT of world, zoomed out
    // on narrow screens so at least MIN_VIEW_WIDTH of course stays in view
    // (Rumblejack.viewSize). On touch screens the view also takes touchExtra
    // more world units below, so the running lane sits above the thumb
    // buttons instead of under them. A screen taller than that is letterboxed.
    function computeView() {
        let fit = Math.min(canvas.height / VIEW_HEIGHT, canvas.width / MIN_VIEW_WIDTH);
        if (typeof R.viewSize === 'function') {
            try {
                const size = R.viewSize(canvas.width, canvas.height);
                if (Number.isFinite(size?.scale) && size.scale > 0) fit = size.scale;
            } catch {
                // Keep the fit above.
            }
        }
        // Touch play on a boxy screen: wider still (see TOUCH_WIDE_VIEW).
        const wide = MIN_VIEW_WIDTH + (touchViewWidth() - MIN_VIEW_WIDTH) * wideBlend;
        if (wide > MIN_VIEW_WIDTH + .5) fit = Math.min(fit, canvas.width / wide);
        scale = Math.min(fit, canvas.height / (VIEW_HEIGHT + touchExtra));
        viewWidth = canvas.width / scale;
        // With touch framing the whole height is shown (the renderer draws
        // views up to 2.5 x VIEW_HEIGHT); otherwise a taller window is letterboxed.
        const tallest = touchExtra > 0 ? VIEW_HEIGHT * 2.4 : Math.max(MAX_VIEW_HEIGHT, VIEW_HEIGHT + touchExtra);
        viewHeight = Math.min(canvas.height / scale, tallest);
        letterbox = Math.max(0, Math.floor((canvas.height - viewHeight * scale) / 2));
    }

    // Where the touch buttons are, in the app's own (possibly turned) frame.
    function rectInApp(element) {
        let left = 0;
        let top = 0;
        for (let node = element; node && node !== app; node = node.offsetParent) {
            left += node.offsetLeft;
            top += node.offsetTop;
        }
        return { left, top, width: element.offsetWidth, height: element.offsetHeight };
    }

    function measureTouch() {
        let top = Infinity;
        let right = 0;
        for (const button of app.querySelectorAll('#touch-root button')) {
            const rect = rectInApp(button);
            if (!rect.width || !rect.height) continue;
            top = Math.min(top, rect.top);
            if (rect.left + rect.width / 2 < cssWidth / 2) right = Math.max(right, rect.left + rect.width);
        }
        touchBand = Number.isFinite(top) ? clamp(cssHeight - top, 0, cssHeight * .45) : 0;
        touchLeft = right;
        if (touchTarget) touchTarget = touchReserve();
    }

    // Extra world height that puts the lowest ground near the top of the
    // buttons (they may overlap it a little: idle buttons are see-through).
    function touchReserve() {
        if (!touchBand || !cssHeight) return 0;
        const fit = Math.min(cssHeight / VIEW_HEIGHT, (cssHeight - touchBand * .8) / FLOOR_LINE);
        const extra = clamp(cssHeight / fit - VIEW_HEIGHT, 0, MAX_TOUCH_EXTRA);
        // A screen too boxy to be filled by VIEW_HEIGHT at its view width (a
        // tablet) shows more than that tall: the frame the camera keeps the
        // run in ends a little under the top of the buttons, so the running
        // lane stays above them however tall the view is.
        const k = Math.min(cssHeight / VIEW_HEIGHT, cssWidth / touchViewWidth());
        if (cssHeight / k <= VIEW_HEIGHT + extra + .5) return extra;
        return clamp(touchBand * .85 / k, extra, MAX_TOUCH_EXTRA_WIDE);
    }

    // World units across a touch screen: MIN_VIEW_WIDTH from an aspect of
    // 1.6 up, rising to TOUCH_WIDE_VIEW at 4:3.
    function touchViewWidth() {
        const aspect = cssWidth / Math.max(1, cssHeight);
        const boxy = clamp((1.6 - aspect) / (1.6 - 4 / 3), 0, 1);
        return MIN_VIEW_WIDTH + boxy * (TOUCH_WIDE_VIEW - MIN_VIEW_WIDTH);
    }

    // Height of the view the camera frames the run in: everything above the
    // thumb buttons. The touchExtra world units below show what lies under.
    function frameHeight() {
        return Math.max(1, viewHeight - touchExtra);
    }

    // Keeps the hero clear of the move buttons (the start line included).
    // At speed the hero runs well above the buttons, so the clearance eases
    // away and the engine's framing gives the runway ahead back.
    function clearOfPad(x) {
        if (!(touchExtra > 0 && touchLeft > 0) || !run) return x;
        return Math.min(x, run.player.x - padEase * (touchLeft + 34) / (scale / dpr));
    }

    function padTarget() {
        const speed = Math.abs(run?.player?.vx ?? 0);
        return 1 - padRoom() * clamp((speed - 450) / 500, 0, 1);
    }

    // How much of the pad clearance may ease off at speed: only where the
    // running lane (the camera keeps the hero about two thirds down its
    // frame) sits well above the buttons, as on a tablet. On a phone the lane
    // runs just over them, where a thumb on ▶ would hide a hero passing by.
    function padRoom() {
        if (!(touchExtra > 0) || !touchBand) return 0;
        const lane = (letterbox + frameHeight() * .66 * scale) / dpr;
        return clamp((cssHeight - touchBand - lane - 60) / 80, 0, 1);
    }

    // After the line: the windmill and the settled hero eased toward the
    // middle of the screen (cut straight there with reduced motion).
    function victoryX(x) {
        if (!run?.finished || !Number.isFinite(run.course.finish)) return x;
        const mill = run.course.finish - 108;
        const goal = clamp((mill + run.player.x) / 2 - viewWidth * VICTORY_SPOT, 0, Math.max(0, run.course.length - viewWidth));
        const blend = reduced() ? 1 : (() => {
            const t = clamp(celebrate / VICTORY_EASE, 0, 1);
            return t * t * (3 - 2 * t);
        })();
        return x + (goal - x) * blend;
    }

    // Moves the camera one frame on: the engine's smoothed follow camera when
    // it has one (it widens the runway ahead with speed, holds still in loops
    // and follows height on tall courses), else the original eased camera.
    // `snap` starts the follow afresh (a new run, a respawn, a resize).
    function aimCamera(elapsed, snap = false) {
        const pad = padTarget();
        padEase = snap ? pad : padEase + (pad - padEase) * (1 - Math.exp(-elapsed * (pad > padEase ? 2.5 : 4)));
        if (typeof R.followCamera === 'function') {
            try {
                follow = R.followCamera(snap ? null : follow, run, viewWidth, frameHeight(), elapsed);
                if (follow && Number.isFinite(follow.x) && Number.isFinite(follow.y)) {
                    nativeCamera = true;
                    camera = { x: victoryX(clearOfPad(follow.x)), y: follow.y };
                    return;
                }
            } catch {
                // Fall back to the camera below.
            }
            follow = null;
        }
        const goal = cameraGoal();
        if (snap) {
            camera = goal;
            return;
        }
        camera.x += (goal.x - camera.x) * (1 - Math.exp(-elapsed * 10));
        camera.y += (goal.y - camera.y) * (1 - Math.exp(-elapsed * 7));
    }

    // The engine's camera target when it has one (it follows height too), else
    // the original side-scrolling camera with the world's floor on the screen's.
    function cameraGoal() {
        const floor = run.course.height ?? VIEW_HEIGHT;
        let goal = null;
        if (typeof R.cameraTarget === 'function') {
            try {
                const target = R.cameraTarget(run, viewWidth, frameHeight());
                if (target && Number.isFinite(target.x)) goal = { x: target.x, y: Number.isFinite(target.y) ? target.y : floor - viewHeight + touchExtra };
            } catch {
                // Fall back to the camera below.
            }
        }
        nativeCamera = Boolean(goal);
        if (!goal) {
            const p = run.player;
            const lead = clamp(p.vx * .12, -viewWidth * .10, viewWidth * .13);
            goal = {
                x: clamp(p.x - viewWidth * .35 + lead, 0, Math.max(0, run.course.length - viewWidth)),
                y: floor - viewHeight + touchExtra,
            };
        }
        goal.x = victoryX(clearOfPad(goal.x));
        return goal;
    }

    // Eases the touch framing in and out (a keyboard plugged in mid-run, or a
    // first touch), so the view never jumps.
    function easeTouchFrame(elapsed) {
        const wide = touchTarget > 0 ? 1 : 0;
        if (Math.abs(touchTarget - touchExtra) < .5 && Math.abs(wide - wideBlend) < .002) {
            if (touchExtra === touchTarget && wideBlend === wide) return;
            snapTouchFrame();
        } else {
            const ease = 1 - Math.exp(-elapsed * 5);
            touchExtra += (touchTarget - touchExtra) * ease;
            wideBlend += (wide - wideBlend) * ease;
        }
        computeView();
    }

    function snapTouchFrame() {
        touchExtra = touchTarget;
        wideBlend = touchTarget > 0 ? 1 : 0;
    }

    function readQuality() {
        try {
            const value = Number(globalThis.localStorage?.getItem(QUALITY_KEY));
            return value > 0 && value <= 1 ? value : 1;
        } catch {
            return 1;
        }
    }

    // A resolution step from the governor (see createResolutionGovernor).
    function applyQuality(step) {
        if (!step) return;
        canvas.dataset.scale = String(step.scale);
        try { globalThis.localStorage?.setItem(QUALITY_KEY, String(step.scale)); } catch { /* Kept for this visit only. */ }
        applyResolution(true);
    }

    function trackFrame(elapsed) {
        applyQuality(quality.frame(elapsed * 1000));
    }

    // Screen shake from the engine's 'shake' events (power 0..1): a short,
    // decaying jolt of the whole view. Never with reduced motion.
    function shake(power) {
        if (reduced() || !(power > 0)) return;
        shakePower = Math.min(1, Math.max(shakePower, power));
    }

    function shakeOffset() {
        if (shakePower <= 0) return [0, 0];
        const amount = shakePower * 10;
        return [(Math.random() * 2 - 1) * amount, (Math.random() * 2 - 1) * amount * .6];
    }

    // --- drawing -----------------------------------------------------------------------

    function paintRun() {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = SKY[run.course.id] ?? '#2d2047';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const [sx, sy] = shakeOffset();
        const margin = 24;
        const left = camera.x - margin;
        const shown = left < 0 ? withStartGround(run) : run;
        ctx.setTransform(scale, 0, 0, scale, Math.round((sx - margin) * scale), Math.round(letterbox + sy * scale));
        if (nativeCamera) {
            drawRun(ctx, shown, viewWidth + margin * 2, left, visualTime, particles, camera.y);
        } else {
            if (camera.y !== 0) ctx.translate(0, -camera.y);
            drawRun(ctx, shown, viewWidth + margin * 2, left, visualTime, particles);
        }
        const floor = run.course.height ?? VIEW_HEIGHT;
        const bottom = camera.y + viewHeight + 8;
        if (bottom > floor + 9) {
            ctx.save();
            if (nativeCamera) ctx.translate(0, -camera.y);
            paintUnderground(shown.course, left, viewWidth + margin * 2, floor, bottom);
            ctx.restore();
        }
        if (letterbox > 0) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = '#120a1d';
            ctx.fillRect(0, 0, canvas.width, letterbox);
            ctx.fillRect(0, canvas.height - letterbox, canvas.width, letterbox);
        }
    }

    // The course drawn with its first stretch of ground carried on to the
    // left, for when the camera shows the start line away from the screen edge.
    function withStartGround(target) {
        let course = extendedCourses.get(target.course);
        if (course === undefined) {
            const first = target.course.trails?.[0];
            course = Array.isArray(first) && first[0]?.[0] <= 0
                ? Object.create(target.course, { trails: { value: [[[-1200, first[0][1]], ...first], ...target.course.trails.slice(1)] } })
                : null;
            extendedCourses.set(target.course, course);
        }
        return course ? Object.create(target, { course: { value: course } }) : target;
    }

    // Below the world's floor (seen when touch framing widens the view): the
    // soil carries on under the ground and the gaps stay dark pits.
    function paintUnderground(course, left, width, floor, bottom) {
        const shades = groundShadesFor(course);
        ctx.save();
        ctx.translate(-left, 0);
        const pit = ctx.createLinearGradient(0, floor, 0, bottom);
        pit.addColorStop(0, shades.pit);
        pit.addColorStop(1, '#0b0612');
        ctx.fillStyle = pit;
        ctx.fillRect(left, floor - 1, width, bottom - floor + 1);
        const soil = ctx.createLinearGradient(0, floor, 0, bottom);
        soil.addColorStop(0, shades.soil);
        soil.addColorStop(1, '#0d0816');
        ctx.fillStyle = soil;
        for (const trail of course.trails ?? []) {
            const start = trail[0][0] - 23;
            const end = trail.at(-1)[0] + 18;
            if (end < left || start > left + width) continue;
            ctx.fillRect(start, floor - 1, end - start, bottom - floor + 1);
        }
        ctx.restore();
    }

    // The renderer's own colours at the bottom of the world, read once per
    // course from a tiny off-screen drawing (soil under a trail, and a pit).
    function groundShadesFor(course) {
        let shades = groundShades.get(course.id);
        if (shades) return shades;
        shades = { soil: '#202937', pit: '#120a1d' };
        try {
            const probe = document.createElement('canvas');
            probe.width = 4;
            probe.height = 4;
            const art = probe.getContext('2d', { willReadFrequently: true });
            const sample = (x) => {
                const fake = createRun(course, { mode: playMode() });
                fake.player.x = -99999;
                // The view as it stands at the bottom of a tall world.
                const floor = course.height ?? VIEW_HEIGHT;
                art.setTransform(1, 0, 0, 1, 0, -(VIEW_HEIGHT - 3));
                drawRun(art, fake, 4, x - 2, 0, [], Math.max(0, floor - VIEW_HEIGHT));
                const [r, g, b] = art.getImageData(2, 1, 1, 1).data;
                return `rgb(${r}, ${g}, ${b})`;
            };
            const [first, second] = course.trails ?? [];
            if (first) shades.soil = sample((first[0][0] + first.at(-1)[0]) / 2);
            if (first && second) shades.pit = sample((first.at(-1)[0] + second[0][0]) / 2);
        } catch {
            // Keep the fallback colours.
        }
        groundShades.set(course.id, shades);
        return shades;
    }

    function drawSeed(x, y, size, phase) {
        const flap = .3 * Math.sin(phase * 2.6);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(size, size);
        ctx.fillStyle = '#ffbd5133';
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffe79a';
        ctx.beginPath();
        ctx.ellipse(-9, -6, 9, 3.2, .54 + flap, 0, Math.PI * 2);
        ctx.ellipse(9, -6, 9, 3.2, -.58 - flap, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9e5528';
        ctx.beginPath();
        ctx.ellipse(0, 0, 7.7, 9.9, .3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffbf4d';
        ctx.beginPath();
        ctx.ellipse(0, -2, 7, 8.1, .3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // The cover drawn once at the size it is shown (a little larger, to pan),
    // so each title frame is a plain copy instead of a full-image rescale.
    function coverLayer() {
        if (!cover.complete || !cover.naturalWidth) return null;
        const key = `${canvas.width}x${canvas.height}`;
        if (coverCache?.key === key) return coverCache;
        const fit = Math.max(canvas.width / cover.naturalWidth, canvas.height / cover.naturalHeight) * 1.1;
        const layer = document.createElement('canvas');
        layer.width = Math.ceil(cover.naturalWidth * fit);
        layer.height = Math.ceil(cover.naturalHeight * fit);
        try {
            const art = layer.getContext('2d', { alpha: false });
            art.imageSmoothingQuality = 'high';
            art.drawImage(cover, 0, 0, layer.width, layer.height);
        } catch {
            return null;
        }
        coverCache = { key, layer };
        return coverCache;
    }

    // The hero's head in the cover art, as fractions of the image.
    const COVER_FACE = { left: .53, top: .1, right: .92, bottom: .66 };

    // The title backdrop: the art team's animated scene when the renderer has
    // one, else the cover art drifting slowly with skyseeds and wind on top.
    function paintTitle() {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (typeof R.drawTitleScene === 'function' && !titleSceneBroken) {
            try {
                R.drawTitleScene(ctx, cssWidth, cssHeight, visualTime);
                return;
            } catch (error) {
                titleSceneBroken = true;
                console.warn('Rumblejack: title scene failed', error);
            }
        }
        const t = reduced() ? 0 : visualTime;
        const cached = coverLayer();
        let face = null;
        if (cached) {
            const { layer } = cached;
            const x = Math.round(clamp(canvas.width * .66 - layer.width * (.64 + Math.sin(t * .08) * .025), canvas.width - layer.width, 0));
            const y = Math.round(clamp((canvas.height - layer.height) * (.5 + Math.sin(t * .11) * .35), canvas.height - layer.height, 0));
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(layer, x, y);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            face = {
                left: (x + layer.width * COVER_FACE.left) / dpr,
                top: (y + layer.height * COVER_FACE.top) / dpr,
                right: (x + layer.width * COVER_FACE.right) / dpr,
                bottom: (y + layer.height * COVER_FACE.bottom) / dpr,
            };
        } else {
            titleRun ??= createRun(courses[0]);
            titleRun.player.x = -9999;
            const ratio = cssHeight / VIEW_HEIGHT;
            const width = cssWidth / ratio;
            const pan = (t * 38) % Math.max(1, courses[0].length - width - 200);
            ctx.setTransform(dpr * ratio, 0, 0, dpr * ratio, 0, 0);
            drawRun(ctx, titleRun, width, pan, t, []);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        // Wind ribbons and drifting skyseeds.
        ctx.lineCap = 'round';
        for (let index = 0; index < 4; index++) {
            const phase = t * (.5 + index * .13) + index * 1.7;
            const y = cssHeight * (.28 + index * .16) + Math.sin(phase) * 18;
            const x = ((t * (90 + index * 30) + index * 400) % (cssWidth + 600)) - 300;
            ctx.strokeStyle = `rgba(150, 245, 223, ${.18 + .1 * Math.sin(phase * 1.3)})`;
            ctx.lineWidth = 3 + index % 2;
            ctx.beginPath();
            ctx.moveTo(x - 220, y + 20);
            ctx.bezierCurveTo(x - 120, y - 30, x - 40, y + 30, x + 80, y - 10);
            ctx.stroke();
        }
        const count = Math.round(clamp(cssWidth / 90, 8, 16));
        for (let index = 0; index < count; index++) {
            const speed = 14 + random(index, 1) * 26;
            const span = cssWidth + 160;
            const x = ((random(index, 2) * span - t * speed) % span + span) % span - 80;
            const rise = cssHeight + 120;
            const y = ((random(index, 3) * rise - t * speed * .55) % rise + rise) % rise - 60 + Math.sin(t * 1.3 + index) * 10;
            // Seeds fade out as they drift over the hero's face.
            let alpha = 1;
            if (face) {
                const inside = Math.min(x - face.left, face.right - x, y - face.top, face.bottom - y);
                alpha = clamp(1 - (inside + 30) / 40, 0, 1);
            }
            if (alpha <= 0) continue;
            ctx.globalAlpha = alpha;
            drawSeed(x, y, .55 + random(index, 4) * .7, t * 4 + index);
        }
        ctx.globalAlpha = 1;
    }

    // The title, the map (drawn by the page, over the last frame) or the run
    // behind the menus; each has its own canvas budget.
    function setBackdrop(name) {
        if (backdrop === name) return;
        backdrop = name;
        needsPaint = true;
        if (cssWidth && cssHeight) applyResolution();
    }

    function paint() {
        if (backdrop === 'title') {
            titlePaintedAt = visualTime;
            paintTitle();
        } else if (backdrop === 'run' && run) paintRun();
        needsPaint = false;
    }

    // Stage card pictures: the course preview, or a teaser for worlds still
    // being built.
    function drawStageArt(target, stage, world) {
        if (target.width !== 720) {
            target.width = 720;
            target.height = 300;
        }
        if (stage && stage.courseIndex >= 0) {
            try {
                drawCard(target, stage.course, stage.courseIndex);
                return;
            } catch {
                // Newer courses may have no card view yet: draw the teaser.
            }
        }
        const art = target.getContext('2d');
        const { width, height } = target;
        art.setTransform(1, 0, 0, 1, 0, 0);
        const sky = art.createLinearGradient(0, 0, 0, height);
        sky.addColorStop(0, shade(world.color, -.72));
        sky.addColorStop(1, shade(world.color, -.35));
        art.fillStyle = sky;
        art.fillRect(0, 0, width, height);
        art.fillStyle = shade(world.color, -.6);
        art.beginPath();
        art.moveTo(0, height);
        for (let x = 0; x <= width; x += 40) art.lineTo(x, height * .62 + Math.sin(x * .02 + world.index) * 24);
        art.lineTo(width, height);
        art.fill();
        if (world.kind === 3) {
            art.strokeStyle = '#ffffff40';
            art.lineWidth = 8;
            for (let row = 0; row < 3; row++) {
                art.beginPath();
                for (let x = 0; x <= width; x += 20) art.lineTo(x, height * (.75 + row * .08) + Math.sin(x * .05 + row) * 8);
                art.stroke();
            }
        } else {
            art.fillStyle = '#ffe066aa';
            art.beginPath();
            art.moveTo(width * .7, 30);
            art.lineTo(width * .64, 130);
            art.lineTo(width * .69, 130);
            art.lineTo(width * .62, 230);
            art.lineTo(width * .76, 110);
            art.lineTo(width * .71, 110);
            art.closePath();
            art.fill();
        }
        art.font = 'italic 900 170px "Barlow Condensed", Impact, sans-serif';
        art.textAlign = 'center';
        art.textBaseline = 'middle';
        art.lineWidth = 14;
        art.strokeStyle = '#120a1d';
        art.strokeText('?', width * .34, height * .52);
        art.fillStyle = world.color;
        art.fillText('?', width * .34, height * .52);
    }

    function drawHero(target, options) {
        if (typeof R.drawHero !== 'function') return false;
        try {
            const art = target.getContext('2d');
            art.setTransform(1, 0, 0, 1, 0, 0);
            art.clearRect(0, 0, target.width, target.height);
            R.drawHero(art, target.width / 2, target.height * .82, { state: 'idle', face: 1, time: 0, rev: 0, angle: 0, ...options });
            return true;
        } catch {
            return false;
        }
    }

    // --- run lifecycle -------------------------------------------------------------------

    function beginStage(stage) {
        // Only this course's cached art is worth keeping now.
        try { R.releaseCaches?.(stage.course); } catch { /* The renderer manages its own memory. */ }
        current = stage;
        // Behind the act card: the one place the resolution steps back up.
        const step = quality.beginRun();
        if (step) {
            canvas.dataset.scale = String(step.scale);
            try { globalThis.localStorage?.setItem(QUALITY_KEY, String(step.scale)); } catch { /* Kept for this visit only. */ }
        }
        run = createRun(stage.course, { mode: playMode() });
        particles = [];
        accumulator = 0;
        hitStop = 0;
        shakePower = 0;
        celebrate = 0;
        settledAt = null;
        hint = { text: null, since: 0 };
        pendingResults = null;
        setBackdrop('run');
        touchTarget = touchMode() ? touchReserve() : 0;
        snapTouchFrame();
        if (step) applyResolution();
        computeView();
        aimCamera(0, true);
        mode = 'intro';
        input.clear?.();
        canvas.setAttribute('aria-label', `${stage.title} playfield`);
        updateHUD();
        needsPaint = true;
    }

    function endRun() {
        run = null;
        follow = null;
        mode = 'idle';
        touchTarget = 0;
        snapTouchFrame();
        computeView();
        hitStop = 0;
        shakePower = 0;
        input.clear?.();
        canvas.setAttribute('aria-label', 'Rumblejack');
    }

    function requestPause() {
        if (mode === 'playing' && ui?.screen === 'playing') void ui.go('pause');
    }

    // The engine's events become sounds, particles, shake and HUD messages.
    // The engine sends its own 'shake' events (hits, hard landings, ramps,
    // loops, Rev-Whirl launches), so nothing here doubles them.
    function handleEvents() {
        for (const event of run.events) {
            sfx(event.type, event);
            try { burst(particles, event, reduced()); } catch { /* Unknown effects draw nothing. */ }
            switch (event.type) {
                case 'respawn': {
                    // A natural break: a resolution step leaning due goes now.
                    applyQuality(quality.pause());
                    aimCamera(0, true);
                    const [text, seconds] = respawnNotices[event.cause] ?? respawnNotices.fall;
                    ui.hud.notice(text, seconds);
                    break;
                }
                case 'shake':
                    shake(Number.isFinite(event.power) ? event.power : .5);
                    break;
                case 'hurt':
                case 'bump':
                    hitStop = HIT_STOP;
                    break;
                case 'boss-hit':
                case 'bossHit':
                case 'bosshit':
                    hitStop = HIT_STOP;
                    shake(.7);
                    break;
                case 'scatter':
                    ui.hud.scatter(Number.isFinite(event.count) ? event.count : 0, Number.isFinite(event.left) ? event.left : seedCount(run));
                    break;
                default:
                    break;
            }
            const notice = notices[event.type];
            if (notice) ui.hud.notice(...notice);
        }
        run.events.length = 0;
    }

    function updateHUD() {
        if (!run) return;
        const p = run.player;
        const seeds = seedCount(run);
        ui?.hud.update({
            seeds,
            // Holding no seeds means the next bump sends the hero back: a
            // gentle warning once the run is under way.
            empty: seeds === 0 && run.time > 1 && !run.finished,
            gems: bitCount(run.gemMask),
            gemTotal: run.course.gems.length,
            time: run.time,
            progress: p.x / (run.course.finish || run.course.length || 1),
            wind: p.wind ?? 0,
            ready: (p.wind ?? 0) >= WHIRL_COST,
        });
        if (mode === 'playing') updateHint(p);
    }

    // The hint for where the hero is, kept up HINT_MIN seconds once shown
    // even when a fast hero has already run past its stretch of course.
    function updateHint(p) {
        const tip = run.course.hints?.find(([from, to]) => p.x >= from && p.x <= to);
        const text = tip ? ((playMode() === 'little' && tip[3]) || tip[2]) : null;
        if (text && text !== hint.text) {
            hint = { text, since: visualTime };
            hintBox = null;
        }
        else if (!text && hint.text && visualTime - hint.since >= HINT_MIN) hint = { text: null, since: 0 };
        ui?.hud.hint(hint.text);
    }

    // The hint bubble fades to see-through while the hero is behind it (a
    // spring or loop can carry him up into it), and comes back once clear.
    function fadeHint() {
        const element = hintElement;
        const shown = Boolean(element && !element.hidden && hint.text && mode === 'playing' && run);
        let fade = false;
        if (shown) {
            if (!hintBox) {
                const box = rectInApp(element);
                // Centred with `translate: -50% 0` (rumblejack.css), which the offsets leave out.
                const left = box.left - box.width / 2;
                hintBox = { left, top: box.top, right: left + box.width, bottom: box.top + box.height };
            }
            const p = run.player;
            const k = scale / dpr;
            // The hero's body: about 60 x 84 world units above his feet.
            const left = (p.x - 30 - camera.x) * k;
            const top = (letterbox + (p.y - 84 - camera.y) * scale) / dpr;
            const width = 60 * k;
            const height = 84 * k;
            const across = Math.min(left + width, hintBox.right) - Math.max(left, hintBox.left);
            const down = Math.min(top + height, hintBox.bottom) - Math.max(top, hintBox.top);
            const covered = across > 0 && down > 0 ? (across * down) / (width * height) : 0;
            fade = hintFaded ? covered > .05 : covered > .15;
        }
        if (fade !== hintFaded && element) {
            hintFaded = fade;
            element.toggleAttribute('data-faded', fade);
        }
    }

    function simulate(elapsed) {
        if (hitStop > 0) {
            hitStop -= elapsed;
            return;
        }
        accumulator += elapsed;
        while (accumulator >= STEP && !run.finished) {
            // Held whirl or down charges a Rev-Whirl; edges jump and dash.
            const controls = readControls();
            if (controls.pausePressed) {
                accumulator = 0;
                requestPause();
                return;
            }
            update(run, controls);
            accumulator -= STEP;
            if (run.events.length) handleEvents();
            if (hitStop > 0) {
                accumulator = 0;
                break;
            }
        }
        if (run.finished) finishRun();
    }

    // The run-out after the finish line: no input, the engine lands the hero,
    // skids them to a stop and strikes the victory pose (run.settled).
    function runOut(elapsed) {
        accumulator += elapsed;
        while (accumulator >= STEP && !run.settled) {
            update(run, {});
            accumulator -= STEP;
            if (run.events.length) handleEvents();
        }
        if (run.settled) accumulator = 0;
        if (run.settled && settledAt === null) settledAt = celebrate;
    }

    function resultsDue() {
        const posed = settledAt === null ? Infinity : settledAt + VICTORY_HOLD;
        return celebrate >= Math.min(RUN_OUT, Math.max(CELEBRATE, posed));
    }

    // --- results ----------------------------------------------------------------------------

    function setResultSync(text) {
        ui?.setResultSync(text);
        if (pendingResults) pendingResults.sync = text;
    }

    function refreshResultSync() {
        if (!resultRun) return;
        if (uploaded.has(resultRun)) setResultSync(syncText.uploaded);
        else if (refused.has(resultRun)) setResultSync(syncText.kept);
        else if (storage.hasQueued(resultRun)) setResultSync(resultStored ? syncText.queued : syncText.failed);
        // Another tab can upload the run first: once it leaves the queue unseen, it went up.
        else setResultSync(resultStored ? syncText.uploaded : syncText.failed);
    }

    // Saves the cleared run's bests and queues it for the family scoreboard.
    function saveRun() {
        const stageId = current.id;
        const timeMs = Math.max(1, Math.round(run.time * 1000));
        const seeds = seedCount(run);
        const gems = bitCount(run.gemMask);
        const score = scoreFor(stageId, seeds, gems, timeMs);
        refreshRecords();
        const record = recordOf(current);
        const best = record.timeMs === 0 || timeMs < record.timeMs;
        const outcome = storage.recordStage(stageId, { timeMs, gems: run.gemMask, score });
        records.set(stageId, {
            timeMs: best ? timeMs : record.timeMs,
            gems: record.gems | run.gemMask,
            score: score === null ? record.score : Math.max(record.score, score),
        });

        let sync = '';
        resultRun = null;
        resultStored = false;
        if (storage.player()) {
            const queued = storage.queueRun({
                stage_id: stageId,
                seeds,
                gems,
                time_ms: timeMs,
                played_at: Date.now(),
                mode: run.mode === 'little' || run.mode === 'big' ? run.mode : playMode(),
                ...(score === null ? {} : { score }),
            });
            if (queued.error === 'queue_full') {
                // Not queued at all, so nothing later should report it as uploaded.
                sync = queued.covered ? syncText.covered : syncText.full;
            } else {
                resultRun = queued.uuid ?? null;
                resultStored = queued.ok;
                sync = queued.ok ? syncText.queued : syncText.failed;
            }
            updatePending();
            void R.sync?.flush?.();
        } else {
            // No player known on this device: bests last for this visit only.
            sync = outcome.stored === 'device' ? syncText.kept : '';
        }
        return { best, bestScore: Boolean(outcome.bestScore && outcome.previous.bestScore > 0), score, sync, seeds, gems, timeMs };
    }

    // The seed count that earns full seed points (the stage table's cap), else
    // every seed on the course.
    function seedCap(stageId) {
        const cap = R.scoring?.STAGES?.[stageId]?.maxSeeds;
        return Number.isInteger(cap) && cap > 0 ? cap : run.course.seeds.length;
    }

    function finishRun() {
        const saved = saveRun();
        const next = nextStage();
        const last = !next && stages.indexOf(current) === stages.length - 1;
        pendingResults = {
            stage: current,
            kicker: `${current.title} · ${current.actLabel}`,
            title: last ? 'Windmills awake!' : current.isBoss ? 'Boss beaten!' : 'Course clear!',
            seeds: saved.seeds,
            maxSeeds: seedCap(current.id),
            gems: saved.gems,
            gemTotal: run.course.gems.length,
            time: run.time,
            parts: scoreParts(current.id, saved.seeds, saved.gems, saved.timeMs, saved.score),
            total: saved.score,
            best: { time: saved.best, score: saved.bestScore },
            medal: saved.score === null ? null : medalFor(saved.score) ?? 'bronze',
            sync: saved.sync,
            next,
        };
        mode = 'celebrating';
        celebrate = 0;
        settledAt = null;
        accumulator = 0;
        input.clear?.();
        ui.hud.clearMessages();
        // The results jingle, named now: right after the finish sting the
        // audio holds it back until the sting has rung out, and the results
        // screen asking for the same tune later does not start it again.
        setMusic('results');
        syncTouch();
    }

    // --- frame loop -------------------------------------------------------------------------

    function frame(timestamp) {
        requestAnimationFrame(frame);
        const elapsed = clock === null ? 0 : Math.min(.066, (timestamp - clock) / 1000);
        clock = timestamp;
        visualTime += elapsed;
        if (document.hidden) return;

        if (mode === 'playing') simulate(elapsed);
        if (mode === 'celebrating') {
            celebrate += elapsed;
            runOut(elapsed);
            if (resultsDue() && pendingResults) {
                const data = pendingResults;
                mode = 'done';
                void ui.go('results', data);
            }
        }
        if (typeof audio.music !== 'function' && settings.music && (mode === 'intro' || mode === 'playing')) {
            const tune = fallbackTune();
            if (tune !== null) audio.tick(tune);
        }

        const live = mode === 'intro' || mode === 'playing' || mode === 'celebrating';
        if (run && live) {
            easeTouchFrame(elapsed);
            aimCamera(elapsed);
            advanceParticles(particles, elapsed);
            shakePower = Math.max(0, shakePower - elapsed * 2.6);
            updateHUD();
            fadeHint();
        }
        // The title keeps moving unless an overlay (settings, how to play)
        // covers it; a paused or finished run is drawn once.
        const covered = Boolean(app.dataset.under);
        const animating = (backdrop === 'title' && !covered) || (backdrop === 'run' && live);
        const due = backdrop !== 'title' || visualTime - titlePaintedAt >= 1 / TITLE_FPS - .004;
        if (needsPaint || (animating && due)) paint();
        // Resolution steps follow how play runs; the title has its own budget.
        if (animating && backdrop === 'run' && mode === 'playing') trackFrame(elapsed);
        else if (animating && backdrop === 'run' && mode === 'intro') applyQuality(quality.intro(elapsed * 1000));
        else quality.idle();
    }

    // --- the screens' host -------------------------------------------------------------------

    function onScreen(next, previous, detail) {
        switch (next) {
            case 'title':
            case 'difficulty':
                endRun();
                if (next === 'title' && previous !== 'boot') {
                    // Back at the title: no course art is needed any more.
                    try { R.releaseCaches?.(null); } catch { /* The renderer manages its own memory. */ }
                }
                setBackdrop('title');
                setMusic('title');
                updatePlayer();
                break;
            case 'map':
                endRun();
                setBackdrop('none');
                setMusic('map');
                break;
            case 'intro':
                beginStage(detail.stage);
                setMusic(detail.stage.music, true);
                break;
            case 'playing':
                if (previous === 'intro' && mode === 'intro') {
                    mode = 'playing';
                    input.clear?.();
                    clock = null;
                    if (document.hidden) requestPause();
                } else if (mode === 'paused') {
                    mode = 'playing';
                    // Keys and fingers held through the pause keep the hero
                    // going; only presses not yet read are dropped.
                    input.clear?.({ keepHeld: true });
                    accumulator = 0;
                    wakeAudio();
                    // Carries on from where the pause left the tune.
                    setMusic(current?.music ?? null);
                }
                break;
            case 'pause':
                if (mode === 'playing') {
                    mode = 'paused';
                    input.clear?.({ keepHeld: true });
                    holdMusic();
                    // Behind the pause panel a resolution step costs nothing.
                    applyQuality(quality.pause());
                    ui.hud.clearMessages();
                    setText($('pause-course'), current ? `${current.title} · ${current.actLabel}` : '');
                    needsPaint = true;
                }
                break;
            case 'results':
                // Already named at the finish line, so it plays exactly once.
                setMusic('results');
                needsPaint = true;
                break;
            default:
                break;
        }
        syncTouch();
    }

    const host = {
        app,
        canvas,
        reduced,
        rotated: () => portrait.matches && touchScreen.matches,
        settings: () => ({ ...settings, reducedEffects: reduced() }),
        setSetting,
        worlds: () => {
            refreshRecords();
            return applyProgress();
        },
        gemTotals,
        nextStage,
        mapSeen,
        markMapSeen,
        hasModes: () => features.has('modes'),
        currentStage: () => current,
        onScreen,
        requestPause,
        sound: sfx,
        drawStageArt,
        drawHero,
        firstInteraction() {
            wakeAudio();
            applyMusic(false);
        },
        autoFullscreen() {
            if (playedOnce) return;
            playedOnce = true;
            if (!touchScreen.matches) return;
            if (standalone.matches) {
                screen.orientation?.lock?.('landscape').catch(() => {});
                return;
            }
            void enterFullscreen(true);
        },
        fullscreen: {
            supported: () => Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen),
            active: () => Boolean(document.fullscreenElement),
            async toggle() {
                if (document.fullscreenElement) await leaveFullscreen();
                else await enterFullscreen(false);
            },
        },
    };

    // --- full screen -----------------------------------------------------------------------------

    // The whole page goes full screen (a fullscreen root keeps the CSS quarter
    // turn working), then asks for landscape. Every step is best effort.
    async function enterFullscreen(auto) {
        if (!document.fullscreenEnabled || typeof document.documentElement.requestFullscreen !== 'function') return false;
        try {
            await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch {
            return false;
        }
        autoFullscreen = auto;
        if (touchScreen.matches) {
            try { await screen.orientation?.lock?.('landscape'); } catch { /* The CSS turn covers it. */ }
        }
        return true;
    }

    async function leaveFullscreen() {
        if (!document.fullscreenElement) return;
        leavingFullscreen = true;
        await document.exitFullscreen().catch(() => { leavingFullscreen = false; });
    }

    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) {
            // Leaving the automatic full screen another way (a back gesture,
            // say) pauses rather than playing on in a new layout.
            const unexpected = autoFullscreen && !leavingFullscreen;
            autoFullscreen = false;
            leavingFullscreen = false;
            try { screen.orientation?.unlock?.(); } catch { /* No lock was held. */ }
            if (unexpected) requestPause();
        }
        ui?.syncSettings();
    });

    // --- title status chips ---------------------------------------------------------------------

    function updatePlayer() {
        const name = storage.player()?.name ?? '';
        setText($('player-name'), name);
        $('player-line').hidden = !name;
    }

    function updatePending(count = storage.pendingCount()) {
        setText($('pending-line'), count === 1 ? '1 score waiting to upload' : `${count} scores waiting to upload`);
        $('pending-line').hidden = count === 0;
    }

    function setOfflineReady(ready) {
        const chip = $('offline-chip');
        chip.hidden = false;
        chip.dataset.ready = String(ready);
        setText(chip, ready === 'pending' ? 'Saving for your trip…' : ready ? '✓ Ready for offline' : 'Open once online to save it for your trip');
    }

    // The cache exists from the moment an install starts, so also look for the
    // offline shell, which only lands once every file was saved.
    async function checkOfflineReady() {
        const cacheName = `rumblejack-${page.version}`;
        try {
            const ready = await caches.has(cacheName) && Boolean(await caches.match('/games/rumblejack/?offline=1', { cacheName }));
            setOfflineReady(ready);
        } catch {
            setOfflineReady(false);
        }
    }

    function onSyncChange(report) {
        report.accepted.forEach((id) => uploaded.add(id));
        report.rejected.forEach((id) => refused.add(id));
        updatePending(report.pending);
        refreshResultSync();
    }

    // The installed copy of the game lives in the service worker's cache. The
    // offline shell is that copy, so reaching it proves the game is saved.
    function registerOffline() {
        if (offlineShell) {
            setOfflineReady(true);
            return;
        }
        if (!('serviceWorker' in navigator) || typeof caches === 'undefined') return;
        setOfflineReady('pending');
        const watch = (worker) => worker?.addEventListener('statechange', () => {
            if (worker.state === 'activated' || worker.state === 'redundant') void checkOfflineReady();
        });
        navigator.serviceWorker.register('/games/rumblejack/sw.js', { updateViaCache: 'none' }).then((registration) => {
            watch(registration.installing);
            registration.addEventListener('updatefound', () => watch(registration.installing));
        }).catch(() => setOfflineReady(false));
        navigator.serviceWorker.addEventListener('controllerchange', () => void checkOfflineReady());
        navigator.serviceWorker.ready.then(checkOfflineReady).catch(() => {});
        // Ask the browser to keep queued scores through storage pressure.
        navigator.storage?.persisted?.()
            .then((persisted) => persisted || navigator.storage.persist?.())
            .catch(() => {});
    }

    // --- start ---------------------------------------------------------------------------------

    ui = R.ui.create(host);

    document.addEventListener('visibilitychange', () => { if (document.hidden) requestPause(); });
    window.addEventListener('blur', requestPause);
    window.addEventListener('storage', (event) => {
        if (event.key === null || storage.isSaveKey(event.key)) {
            refreshRecords();
            ui.refreshMap();
        }
        if (event.key === null || storage.isQueueKey(event.key)) {
            updatePending();
            refreshResultSync();
        }
    });
    reducedMotion.addEventListener?.('change', applyReduced);
    // Sound can only start inside a gesture: each one makes sure it is awake.
    for (const type of ['pointerup', 'keydown', 'click', 'touchend']) {
        document.addEventListener(type, wakeAudio, { capture: true, passive: true });
    }
    coarsePointer.addEventListener?.('change', syncTouch);
    new ResizeObserver(sizeCanvas).observe(canvas);
    if (typeof R.drawTitleScene === 'function') app.setAttribute('data-canvas-logo', '');

    // Parts of the menus that teach moves this engine lacks stay hidden.
    app.querySelectorAll('[data-needs]').forEach((element) => {
        element.hidden = !features.has(element.dataset.needs);
    });
    // A first visit (or a save from before the map) has seen what is open now.
    if (!mapSeen()) markMapSeen(applyProgress().flatMap((world) => world.stages).filter((stage) => stage.unlocked).map((stage) => stage.key));

    applyReduced();
    syncTouch();
    sizeCanvas();
    onScreen('title', 'boot', {});
    updatePlayer();
    updatePending();
    registerOffline();
    void R.sync?.start({ onChange: onSyncChange });
    requestAnimationFrame(frame);
    $('play-button').disabled = false;
    // Keyboard and gamepad players start on Play; touch players just tap.
    if (!touchMode() && ui.screen === 'title') ui.focusTitle();
})();
