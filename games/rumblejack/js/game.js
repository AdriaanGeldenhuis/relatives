'use strict';

(() => {
    const { courses, STEP, VIEW_HEIGHT, WHIRL_COST, bitCount, createRun, update, burst, advanceParticles, drawRun, drawCard, createAudio, storage } = Rumblejack;
    const $ = (id) => document.getElementById(id);
    const menu = $('menu');
    const cabinet = $('run');
    const field = $('field');
    const ctx = field.getContext('2d', { alpha: false });
    if (!ctx) {
        $('game-unavailable').hidden = false;
        return;
    }

    const page = document.body.dataset;
    const offlineShell = page.offline === 'true';
    const stageIds = courses.map(stageIdFor);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const coarsePointer = matchMedia('(any-pointer: coarse)');
    const touchScreen = matchMedia('(pointer: coarse)');
    const portrait = matchMedia('(orientation: portrait)');
    const syncText = {
        queued: 'Score saved — it will upload when you are online',
        uploaded: 'Score uploaded',
        failed: 'Couldn’t save this score on this device',
        kept: 'Score saved on this device',
        covered: 'Your best score on this course is already waiting to upload',
        full: 'Too many scores are waiting — go online to upload them first',
    };
    const help = $('help');
    const pausePanel = $('paused');
    const resultsPanel = $('results');
    const playButton = $('play-button');
    const pauseButton = $('pause-button');
    const expandButton = $('expand-button');
    const soundButton = $('sound-button');
    const nextButton = $('next-button');
    const seedStat = $('seed-stat');
    const gemStat = $('gem-stat');
    const timeStat = $('time-stat');
    const whirlMeter = $('whirl-meter');
    const routeMeter = $('route-meter');
    const notice = $('notice');
    const hint = $('hint');
    const touchButtons = [...document.querySelectorAll('[data-input]')];
    const inputs = new Map();
    const keys = {
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
        Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyX: 'whirl', ShiftLeft: 'whirl', ShiftRight: 'whirl',
    };
    const pressed = { jump: false, whirl: false };
    const messages = { checkpoint: ['Checkpoint!', 1.25], respawn: ['Try that jump again!', 1.4], gem: ['Wind gem found!', 1.15] };

    storage.init(page.account, page.playerName);
    let records = readRecords();
    let soundOn = storage.getSound();
    const audio = createAudio(soundOn);
    let state = 'menu';
    let courseIndex = 0;
    let run = null;
    let particles = [];
    let frameId = 0;
    let clock = null;
    let accumulator = 0;
    let visualTime = 0;
    let celebration = 0;
    let noticeUntil = 0;
    let camera = 0;
    let viewWidth = 960;
    let scale = 1;
    let returnFocus = playButton;
    let autoFullscreen = false;
    let leavingFullscreen = false;
    let landscapeLock = true;
    let resultRun = null;
    let resultStored = false;
    const uploaded = new Set();
    const refused = new Set();

    // Stage ids are permanent; scoring.js owns the mapping, with the same
    // fallback here so the courses stay playable if it failed to load.
    function stageIdFor(course) {
        try {
            const id = Rumblejack.scoring?.stageIdFor?.(course);
            if (typeof id === 'string' && id) return id;
        } catch {
            // Use the fallback below.
        }
        return course.stage || `${course.id}-1`;
    }

    function scoreFor(stageId, seeds, gems, timeMs) {
        try {
            const score = Rumblejack.scoring?.runScore?.(stageId, seeds, gems, timeMs);
            return Number.isSafeInteger(score) && score >= 0 ? score : null;
        } catch {
            return null;
        }
    }

    function readRecords() {
        const { stages } = storage.load();
        return stageIds.map((id) => {
            const stage = stages[id];
            return {
                time: stage?.timeMs > 0 ? stage.timeMs / 1000 : 0,
                gems: stage?.gems ?? 0,
                score: stage?.bestScore ?? 0,
            };
        });
    }

    function refreshRecords() {
        records = readRecords().map((saved, index) => {
            const current = records[index];
            const time = Math.min(saved.time || Infinity, current.time || Infinity);
            return {
                time: Number.isFinite(time) ? time : 0,
                gems: saved.gems | current.gems,
                score: Math.max(saved.score, current.score),
            };
        });
    }

    function formatTime(seconds) {
        const tenths = Math.floor(seconds * 10);
        const minutes = Math.floor(tenths / 600);
        return `${minutes}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
    }

    function setText(element, value) {
        const text = String(value);
        if (element.textContent !== text) element.textContent = text;
    }

    function focus(element) {
        element.focus({ preventScroll: true });
    }

    function unlocked(index) {
        return records.slice(0, index).every((record) => record.time > 0);
    }

    function adventureCourse() {
        const first = records.findIndex((record) => record.time === 0);
        return first === -1 ? 0 : first;
    }

    const cards = courses.map((course, index) => {
        const card = $('course-template').content.firstElementChild.cloneNode(true);
        const title = card.querySelector('.card-title');
        const meta = card.querySelector('.card-meta');
        const gemRow = card.querySelector('.card-gems');
        const gems = course.gems.map(() => {
            const icon = document.createElement('span');
            icon.className = 'gem-icon';
            gemRow.append(icon);
            return icon;
        });
        title.textContent = course.title;
        drawCard(card.querySelector('canvas'), course, index);
        card.addEventListener('click', () => startCourse(index, card));
        $('courses').append(card);
        return { card, meta, gems };
    });

    function updateMenu() {
        const cleared = records.filter((record) => record.time > 0).length;
        const found = records.reduce((sum, record) => sum + bitCount(record.gems), 0);
        setText($('total-gems'), `${found} / ${courses.reduce((sum, course) => sum + course.gems.length, 0)}`);
        setText($('play-label'), cleared === courses.length ? 'Play again' : cleared ? 'Keep exploring' : 'Play adventure');
        cards.forEach(({ card, meta, gems }, index) => {
            const record = records[index];
            card.disabled = !unlocked(index);
            meta.textContent = card.disabled ? `Clear ${courses[index - 1].title}` : record.time ? `Best ${formatTime(record.time)}` : courses[index].teaser;
            card.setAttribute('aria-label', `${courses[index].title}. ${meta.textContent}. ${bitCount(record.gems)} of ${gems.length} wind gems.`);
            gems.forEach((gem, bit) => gem.toggleAttribute('data-found', Boolean(record.gems & (1 << bit))));
        });
    }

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

    function setResultSync(text) {
        const line = $('result-sync');
        setText(line, text);
        line.hidden = !text;
    }

    function refreshResultSync() {
        if (!resultRun) return;
        if (uploaded.has(resultRun)) setResultSync(syncText.uploaded);
        else if (refused.has(resultRun)) setResultSync(syncText.kept);
        else if (storage.hasQueued(resultRun)) setResultSync(resultStored ? syncText.queued : syncText.failed);
        // Another tab can upload the run first: once it leaves the queue unseen, it went up.
        else setResultSync(resultStored ? syncText.uploaded : syncText.failed);
    }

    function onSyncChange(report) {
        report.accepted.forEach((id) => uploaded.add(id));
        report.rejected.forEach((id) => refused.add(id));
        updatePending(report.pending);
        refreshResultSync();
    }

    function flushScores() {
        void Rumblejack.sync?.flush();
    }

    function syncSound() {
        soundButton.setAttribute('aria-pressed', String(soundOn));
        setText($('sound-state'), soundOn ? 'On' : 'Off');
    }

    function syncTouchControls() {
        document.body.toggleAttribute('data-touch', navigator.maxTouchPoints > 0 || coarsePointer.matches);
    }

    function isExpanded() {
        return document.fullscreenElement === cabinet || cabinet.hasAttribute('data-focus');
    }

    function syncExpand() {
        const expanded = isExpanded();
        const label = expanded ? 'Exit full screen' : 'Full screen';
        expandButton.setAttribute('aria-pressed', String(expanded));
        expandButton.setAttribute('aria-label', label);
        expandButton.title = label;
    }

    function unlockOrientation() {
        try { screen.orientation?.unlock?.(); } catch { /* No lock was held. */ }
    }

    async function leaveFullscreen() {
        if (document.fullscreenElement !== cabinet) return;
        leavingFullscreen = true;
        await document.exitFullscreen().catch(() => { leavingFullscreen = false; });
    }

    async function exitExpand() {
        cabinet.removeAttribute('data-focus');
        await leaveFullscreen();
        unlockOrientation();
        syncExpand();
    }

    // Some browsers accept the lock a moment before the layout turns, and some
    // accept it without turning at all.
    function turnedLandscape() {
        return new Promise((resolve) => {
            const done = () => {
                clearTimeout(timer);
                portrait.removeEventListener('change', done);
                resolve();
            };
            const timer = setTimeout(done, 600);
            portrait.addEventListener('change', done);
        });
    }

    // Full screen for the run. On touch screens it also turns the screen to
    // landscape where the browser allows it. A fullscreen element cannot be
    // rotated, so when a portrait screen will not lock it steps back out and
    // the CSS turns the run instead. Every step is best effort.
    async function enterExpand(auto) {
        if (document.fullscreenElement === cabinet) return;
        // Once a portrait lock has failed, later runs go straight to the CSS turn.
        if (auto && !landscapeLock && portrait.matches) return;
        if (!document.fullscreenEnabled || typeof cabinet.requestFullscreen !== 'function') {
            if (!auto) cabinet.setAttribute('data-focus', '');
            return;
        }
        try {
            await cabinet.requestFullscreen({ navigationUI: 'hide' });
        } catch {
            if (!auto) cabinet.setAttribute('data-focus', '');
            return;
        }
        autoFullscreen = auto;
        if (cabinet.hidden) {
            await exitExpand();
            return;
        }
        if (!touchScreen.matches) return;
        try {
            if (typeof screen.orientation?.lock !== 'function') throw new Error('Orientation lock is unavailable');
            await screen.orientation.lock('landscape');
            if (portrait.matches) await turnedLandscape();
            if (portrait.matches) throw new Error('The screen stayed in portrait');
        } catch {
            landscapeLock = false;
            if (portrait.matches && document.fullscreenElement === cabinet) {
                await leaveFullscreen();
                if (!auto) cabinet.setAttribute('data-focus', '');
            }
        }
    }

    function setState(next) {
        state = next;
        cabinet.dataset.state = next;
        pausePanel.hidden = next !== 'paused';
        resultsPanel.hidden = next !== 'results';
        pauseButton.disabled = next !== 'playing';
        field.tabIndex = next === 'playing' ? 0 : -1;
        if (next !== 'playing') {
            notice.hidden = true;
            hint.hidden = true;
        }
    }

    function clearInput() {
        inputs.clear();
        pressed.jump = false;
        pressed.whirl = false;
        touchButtons.forEach((button) => button.removeAttribute('data-pressed'));
    }

    function hold(source, action) {
        if (inputs.has(source)) return;
        if (action === 'jump' || action === 'whirl') pressed[action] = true;
        inputs.set(source, action);
    }

    function controls() {
        const held = [...inputs.values()];
        const result = { left: held.includes('left'), right: held.includes('right'), jump: held.includes('jump'), jumpPressed: pressed.jump, whirlPressed: pressed.whirl };
        pressed.jump = false;
        pressed.whirl = false;
        return result;
    }

    function cameraTarget() {
        const lead = Math.max(-viewWidth * .10, Math.min(viewWidth * .13, run.player.vx * .12));
        return Math.max(0, Math.min(Math.max(0, run.course.length - viewWidth), run.player.x - viewWidth * .35 + lead));
    }

    function paint() {
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        drawRun(ctx, run, viewWidth, camera, visualTime, particles);
    }

    function sizeField() {
        if (cabinet.hidden || !run || !field.clientHeight) return;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const width = Math.round(field.clientWidth * ratio);
        const height = Math.round(field.clientHeight * ratio);
        if (width === field.width && height === field.height && scale !== 1) return;
        field.width = width;
        field.height = height;
        scale = height / VIEW_HEIGHT;
        viewWidth = width / scale;
        camera = cameraTarget();
        paint();
    }

    function updateHUD() {
        setText(seedStat, run.seeds.size);
        setText(gemStat, `${bitCount(run.gemMask)}/${run.course.gems.length}`);
        setText(timeStat, formatTime(run.time));
        routeMeter.value = Math.min(1, run.player.x / run.course.finish);
        whirlMeter.value = run.player.wind;
        const ready = String(run.player.wind >= WHIRL_COST);
        if (whirlMeter.dataset.ready !== ready) whirlMeter.dataset.ready = ready;
        if (state !== 'playing') return;
        const tip = run.course.hints.find(([from, to]) => run.player.x >= from && run.player.x <= to);
        if (tip) setText(hint, tip[2]);
        hint.hidden = !tip;
        notice.hidden = visualTime >= noticeUntil;
    }

    function showNotice(type) {
        const message = messages[type];
        if (!message) return;
        setText(notice, message[0]);
        noticeUntil = visualTime + message[1];
    }

    function handleEvents() {
        for (const event of run.events) {
            audio.sound(event.type);
            burst(particles, event, reducedMotion.matches);
            if (event.type === 'respawn') camera = cameraTarget();
            showNotice(event.type);
        }
        run.events.length = 0;
    }

    // Saves the cleared run's bests and queues it for the family scoreboard.
    function saveRun() {
        const stageId = stageIds[courseIndex];
        const timeMs = Math.max(1, Math.round(run.time * 1000));
        const gems = bitCount(run.gemMask);
        const score = scoreFor(stageId, run.seeds.size, gems, timeMs);
        refreshRecords();
        const record = records[courseIndex];
        const previousMs = Math.round(record.time * 1000);
        const best = previousMs === 0 || timeMs < previousMs;
        const outcome = storage.recordStage(stageId, { timeMs, gems: run.gemMask, score });
        if (best) record.time = timeMs / 1000;
        record.gems |= run.gemMask;
        if (score !== null) record.score = Math.max(record.score, score);

        resultRun = null;
        resultStored = false;
        if (storage.player()) {
            const queued = storage.queueRun({
                stage_id: stageId,
                seeds: run.seeds.size,
                gems,
                time_ms: timeMs,
                played_at: Date.now(),
                mode: 'big',
                ...(score === null ? {} : { score }),
            });
            if (queued.error === 'queue_full') {
                // Not queued at all, so nothing later should report it as uploaded.
                setResultSync(queued.covered ? syncText.covered : syncText.full);
            } else {
                resultRun = queued.uuid ?? null;
                resultStored = queued.ok;
                setResultSync(queued.ok ? syncText.queued : syncText.failed);
            }
            updatePending();
            flushScores();
        } else {
            // No player known on this device: bests last for this visit only.
            setResultSync(outcome.stored === 'device' ? syncText.kept : '');
        }
        return { best, bestScore: outcome.bestScore && outcome.previous.bestScore > 0, score };
    }

    function prepareResults() {
        const { best, bestScore, score } = saveRun();
        const final = courseIndex === courses.length - 1;
        setText($('result-course'), run.course.title);
        setText($('result-title'), final ? 'The windmills are awake!' : 'Course clear!');
        setText($('result-seeds'), `${run.seeds.size} / ${run.course.seeds.length}`);
        setText($('result-gems'), `${bitCount(run.gemMask)} / ${run.course.gems.length}`);
        setText($('result-time'), formatTime(run.time));
        setText($('result-score'), score === null ? '' : score.toLocaleString());
        $('result-score-row').hidden = score === null;
        setText($('result-best'), best && bestScore ? 'New best time and score!' : best ? 'New best time!' : 'New best score!');
        $('result-best').hidden = !best && !bestScore;
        $('courses-button').hidden = final;
        setText(nextButton, final ? 'Back to courses' : 'Next course');
        clearInput();
        audio.play(false);
        celebration = 0;
        setState('celebrating');
    }

    function frame(timestamp) {
        const elapsed = clock === null ? 0 : Math.min(.066, (timestamp - clock) / 1000);
        clock = timestamp;
        visualTime += elapsed;
        if (state === 'playing') {
            accumulator += elapsed;
            while (accumulator >= STEP && !run.finished) {
                update(run, controls());
                accumulator -= STEP;
            }
            handleEvents();
            if (run.finished) prepareResults();
            else audio.tick(courseIndex);
        }
        const target = cameraTarget();
        camera += (target - camera) * (1 - Math.exp(-elapsed * 10));
        advanceParticles(particles, elapsed);
        updateHUD();
        paint();
        if (state === 'celebrating') {
            celebration += elapsed;
            if (celebration >= .66) {
                setState('results');
                focus(nextButton);
                return;
            }
        }
        frameId = requestAnimationFrame(frame);
    }

    function startLoop() {
        cancelAnimationFrame(frameId);
        clock = null;
        accumulator = 0;
        frameId = requestAnimationFrame(frame);
    }

    function startCourse(index, trigger) {
        refreshRecords();
        if (!courses[index] || !unlocked(index)) return;
        if (trigger) returnFocus = trigger;
        courseIndex = index;
        run = createRun(courses[index]);
        particles = [];
        visualTime = 0;
        noticeUntil = 0;
        camera = 0;
        clearInput();
        setText($('course-number'), index + 1);
        setText($('course-name'), run.course.title);
        field.setAttribute('aria-label', `${run.course.title} playfield`);
        menu.hidden = true;
        cabinet.hidden = false;
        document.body.setAttribute('data-run', '');
        setState('playing');
        sizeField();
        updateHUD();
        window.scrollTo(0, 0);
        audio.wake();
        audio.play(true, true);
        focus(field);
        startLoop();
        if (touchScreen.matches && !isExpanded()) {
            void enterExpand(true).then(() => {
                syncExpand();
                sizeField();
                if (state === 'playing') focus(field);
            });
        }
    }

    function pause() {
        if (state !== 'playing') return;
        cancelAnimationFrame(frameId);
        setState('paused');
        clearInput();
        audio.play(false);
        focus($('resume-button'));
    }

    function resume() {
        if (state !== 'paused') return;
        setState('playing');
        audio.wake();
        audio.play(true);
        focus(field);
        startLoop();
    }

    async function showMenu() {
        cancelAnimationFrame(frameId);
        clearInput();
        audio.play(false);
        setState('menu');
        await exitExpand();
        cabinet.hidden = true;
        document.body.removeAttribute('data-run');
        menu.hidden = false;
        refreshRecords();
        updateMenu();
        const destination = returnFocus.disabled ? playButton : returnFocus;
        destination.scrollIntoView({ block: 'nearest' });
        focus(destination);
    }

    document.addEventListener('keydown', (event) => {
        if (help.open || event.altKey || event.ctrlKey || event.metaKey) return;
        if ((state === 'playing' || state === 'paused') && (event.code === 'Escape' || event.code === 'KeyP')) {
            event.preventDefault();
            if (!event.repeat) {
                if (state === 'playing') pause();
                else resume();
            }
            return;
        }
        if (state !== 'playing' || !keys[event.code]) return;
        if (event.code === 'Space' && event.target instanceof Element && event.target.closest('button, a')) return;
        event.preventDefault();
        if (!event.repeat) hold(event.code, keys[event.code]);
    });
    document.addEventListener('keyup', (event) => inputs.delete(event.code));

    for (const button of touchButtons) {
        button.addEventListener('pointerdown', (event) => {
            if (state !== 'playing' || event.button !== 0) return;
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            hold(`pointer-${event.pointerId}`, button.dataset.input);
            button.dataset.pressed = 'true';
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            button.addEventListener(name, (event) => {
                inputs.delete(`pointer-${event.pointerId}`);
                if (![...inputs.values()].includes(button.dataset.input)) button.removeAttribute('data-pressed');
            });
        }
    }

    playButton.addEventListener('click', () => startCourse(adventureCourse(), playButton));
    pauseButton.addEventListener('click', pause);
    $('resume-button').addEventListener('click', resume);
    $('restart-button').addEventListener('click', () => startCourse(courseIndex));
    $('replay-button').addEventListener('click', () => startCourse(courseIndex));
    $('leave-button').addEventListener('click', showMenu);
    $('courses-button').addEventListener('click', showMenu);
    nextButton.addEventListener('click', () => {
        if (courseIndex === courses.length - 1) void showMenu();
        else startCourse(courseIndex + 1);
    });
    $('help-button').addEventListener('click', () => {
        pause();
        help.showModal();
    });
    soundButton.addEventListener('click', (event) => {
        soundOn = !soundOn;
        storage.setSound(soundOn);
        audio.toggle(soundOn);
        syncSound();
        if (state === 'playing' && event.detail > 0) focus(field);
    });
    expandButton.addEventListener('click', async () => {
        if (isExpanded()) await exitExpand();
        else await enterExpand(false);
        syncExpand();
        sizeField();
        if (state === 'playing') focus(field);
    });
    document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement !== cabinet) {
            // Leaving a run's automatic full screen another way (a back
            // gesture, say) pauses rather than playing on in a new layout.
            const unexpected = autoFullscreen && !leavingFullscreen;
            autoFullscreen = false;
            leavingFullscreen = false;
            unlockOrientation();
            if (unexpected) pause();
        }
        syncExpand();
        sizeField();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    window.addEventListener('blur', pause);
    window.addEventListener('storage', (event) => {
        if (event.key === null || storage.isSaveKey(event.key)) {
            refreshRecords();
            updateMenu();
        }
        if (event.key === null || storage.isQueueKey(event.key)) {
            updatePending();
            refreshResultSync();
        }
    });
    const resize = new ResizeObserver(sizeField);
    resize.observe(field);
    coarsePointer.addEventListener('change', syncTouchControls);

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

    updateMenu();
    updatePlayer();
    updatePending();
    syncSound();
    syncTouchControls();
    registerOffline();
    void Rumblejack.sync?.start({ onChange: onSyncChange });
    playButton.disabled = false;
})();
