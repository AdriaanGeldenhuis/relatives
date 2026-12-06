(() => {
    const {
        Run, MODES, STAGES, STAGE_GOAL, CLASSIC_PACE, POINTS_PER_FRUIT, BONUS_POINTS, STAGE_POINTS,
        dailyDate, dailyRandom, swipeDirection
    } = SnakeEngine;
    const byId = id => document.getElementById(id);
    const arcade = byId('arcade');
    const cabinet = byId('cabinet');
    const canvas = byId('game-canvas');
    const playfield = byId('playfield');
    const focusButton = byId('focus-btn');
    const pad = byId('direction-pad');
    const sprintClock = byId('sprint-clock');
    const sprintTime = byId('sprint-time');
    const sprintMeter = byId('sprint-meter');
    const stageMeter = byId('stage-meter');
    const board = new SnakeRenderer.Board(canvas);
    const preview = new SnakeRenderer.Board(byId('skin-preview'), 12, 3);
    const dialog = byId('customize-dialog');
    const modeButtons = [...document.querySelectorAll('.mode-button')];
    const directionButtons = [...document.querySelectorAll('.direction')];
    const themeButtons = [...document.querySelectorAll('#theme-options button')];
    const scopeButtons = [...document.querySelectorAll('[data-scope]')];
    const trophyItems = [...document.querySelectorAll('[data-achievement]')];
    const rankRange = byId('rank-range');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const portraitQuery = matchMedia('(max-width: 760px) and (orientation: portrait)');
    const compactQuery = matchMedia('(max-width: 760px)');
    const playerId = SnakeStorage.init(document.body.dataset.userId);
    const fromOfflineShell = document.body.dataset.offlineShell === 'true';
    const keyDirections = {
        arrowup: 'up', w: 'up', arrowright: 'right', d: 'right',
        arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left'
    };
    const physicalDirections = { KeyW: 'up', KeyD: 'right', KeyS: 'down', KeyA: 'left' };
    // The portrait board is the landscape board turned a quarter turn anticlockwise.
    const screenToBoard = { up: 'right', down: 'left', left: 'up', right: 'down' };
    const screens = { idle: 'start-screen', ready: 'ready-screen', paused: 'pause-screen', over: 'gameover-screen' };
    const arenaLabels = { idle: 'Ready', ready: 'Get ready', playing: 'In play', paused: 'Paused', crash: 'Run ended', over: 'Run ended' };
    const resultDetails = {
        wall: 'You hit a wall.', body: 'You ran into your tail.', win: 'You filled every tile.', time: 'You survived the full minute.'
    };
    const resultTitles = { win: 'Arena cleared', time: 'Sprint complete' };
    const modeDescriptions = {
        classic: 'Eat. Grow. Stay alive.',
        zen: 'Wrap the edges. Find your rhythm.',
        sprint: 'Chase a new daily best in 60 seconds.',
        adventure: 'Clear 8 stages of walls and portals.'
    };
    const syncLabels = {
        online: 'Online', offline: 'Offline', syncing: 'Syncing', pending: 'Sync pending',
        local: 'Local play', session: 'Sign in to sync'
    };
    const resultMessages = {
        synced: 'Ranked score synced.',
        queued: 'Saved on this device. Sync pending.',
        personal: 'Saved to your personal scores.'
    };
    const swatches = [
        ['Blue', '#2f80ed'], ['Coral', '#eb5757'], ['Sky', '#56ccf2'], ['Ocean', '#2d9cdb'], ['Jade', '#27ae60'],
        ['Gold', '#f2c94c'], ['Orange', '#f2994a'], ['Purple', '#9b51e0'], ['Lilac', '#bb6bd9'], ['Mint', '#6fcf97'],
        ['Emerald', '#219653'], ['Red', '#e74c3c'], ['Charcoal', '#333333'], ['Silver', '#bdbdbd'], ['White', '#ffffff'],
        ['Cyan', '#00c2ff'], ['Pink', '#ff00a8'], ['Neon green', '#00ff85'], ['Honey', '#ffd166'], ['Salmon', '#ff6b6b']
    ];

    let mode = 'classic';
    let run = new Run(mode);
    let state = 'idle';
    let animationFrame = 0;
    let readyQueue = [];
    let readyStep = null;
    let lastFrame = 0;
    let moveElapsed = 0;
    let remaining = 0;
    let playTime = 0;
    let sprintDate = '';
    let progress = 1;
    let startedAt = null;
    let pickup = null;
    let gesture = null;
    let padGesture = null;
    let scope = 'family';
    let rankData = null;
    let rankLoad = 0;
    let previousSyncStatus = null;
    let soundEnabled = SnakeStorage.read('snake_sound') !== 'off';
    let musicEnabled = SnakeStorage.read('snake_music') === 'on';
    let hapticsEnabled = SnakeStorage.read('snake_haptics') !== 'off';
    let theme = SnakeStorage.read('snake_theme') || 'neon';
    let colors = SnakeStorage.getSnakeColors();
    let face = SnakeStorage.read('snake_custom_face') || '';
    let returnToResume = false;
    let portrait = false;
    let crash = null;
    let streak = 0;
    let lastFruitAt = 0;
    let startBest = 0;
    let bestAnnounced = false;
    let topSpeedAnnounced = false;
    let stagesCleared = 0;
    let runTrophies = [];
    let toastQueue = [];
    let toastTimer = 0;

    function scoreText(score) {
        return String(score).padStart(3, '0');
    }

    function clockText(milliseconds) {
        const seconds = Math.floor(milliseconds / 1000);
        return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }

    function announce(message) {
        byId('game-announcement').textContent = message;
    }

    function buzz(pattern) {
        if (!hapticsEnabled || !navigator.vibrate) return;
        try {
            navigator.vibrate(pattern);
        } catch {
            // Vibration is optional.
        }
    }

    function draw(time = performance.now()) {
        board.render(run, progress, time, {
            fruit: pickup ?? run.fruit,
            reduced: motion.matches,
            dead: crash?.dead ?? false,
            deadSince: crash?.at ?? 0
        });
    }

    function bestKey() {
        return mode === 'sprint' ? 'sprint_' + sprintDate : mode;
    }

    function updateStats() {
        const displayedScore = scoreText(run.score - (pickup?.points ?? 0));
        byId('current-score').textContent = displayedScore;
        byId('focus-score').textContent = displayedScore;
        byId('best-score').textContent = scoreText(SnakeStorage.getBestScore(bestKey()));
        byId('snake-length').textContent = String(run.segments.length - Number(Boolean(pickup))).padStart(2, '0');
        byId('snake-speed').textContent = (CLASSIC_PACE / run.delay).toFixed(2) + '×';
        if (mode === 'adventure') {
            byId('stage-number').textContent = String(run.stage);
            byId('stage-fruit').textContent = String(run.stageEaten - Number(Boolean(pickup) && run.stageEaten > 0));
        }
    }

    function updateClock() {
        if (mode !== 'sprint') return;

        const seconds = Math.ceil(remaining / 1000);
        const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        if (sprintTime.textContent !== text) sprintTime.textContent = text;
        sprintClock.classList.toggle('is-low', seconds <= 10);
        sprintMeter.style.setProperty('--time-left', String(remaining / MODES.sprint.duration));
        sprintMeter.classList.toggle('is-low', seconds <= 10);
    }

    function setState(next) {
        state = next;
        arcade.dataset.state = next;
        byId('arena-label').textContent = arenaLabels[next];
        for (const [screen, id] of Object.entries(screens)) byId(id).hidden = next !== screen;

        const steering = next === 'playing' || next === 'ready';
        byId('pause-btn').disabled = !steering;
        sprintMeter.hidden = mode !== 'sprint' || next === 'idle';
        directionButtons.forEach(button => { button.disabled = !steering; });
        modeButtons.forEach(button => { button.disabled = next !== 'idle' && next !== 'over'; });
        if (next === 'playing') {
            SnakeAudio.setTempo(CLASSIC_PACE / run.delay);
            SnakeAudio.startMusic();
        } else {
            SnakeAudio.stopMusic();
        }
    }

    function resetRun() {
        sprintDate = mode === 'sprint' ? dailyDate() : '';
        run = sprintDate
            ? new Run(mode, dailyRandom(sprintDate), dailyRandom(sprintDate + ':bonus'))
            : new Run(mode);
        moveElapsed = 0;
        remaining = MODES[mode].duration ?? 0;
        playTime = 0;
        progress = 1;
        pickup = crash = null;
        streak = 0;
        stagesCleared = 0;
        runTrophies = [];
        bestAnnounced = topSpeedAnnounced = false;
        startBest = SnakeStorage.getBestScore(bestKey());
        board.reset();
        draw();
        updateStats();
        updateClock();
    }

    function chooseMode(next) {
        if (mode === next) return;

        mode = next;
        arcade.dataset.mode = mode;
        playfield.dataset.mode = mode;
        byId('cover-mode').textContent = mode === 'sprint' ? MODES[mode].title : MODES[mode].title + ' mode';
        byId('cover-description').textContent = modeDescriptions[mode];
        byId('best-label').textContent = mode === 'sprint' ? 'Daily best' : 'Personal best';
        sprintClock.hidden = mode !== 'sprint';
        stageMeter.hidden = mode !== 'adventure';
        modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
        resetRun();
        setState('idle');
    }

    function toggleFocus(active = arcade.dataset.focus !== 'true') {
        arcade.dataset.focus = String(active);
        document.body.classList.toggle('focus-play', active);
        focusButton.setAttribute('aria-pressed', String(active));
        focusButton.querySelector('[data-enter-focus]').hidden = active;
        focusButton.querySelector('[data-exit-focus]').hidden = !active;
        focusButton.querySelector('.focus-label').textContent = active ? 'Exit focus' : 'Focus';
        focusButton.title = active ? 'Exit focus (F)' : 'Focus view (F)';
        if (state === 'playing' || state === 'ready') canvas.focus({ preventScroll: true });
        else focusButton.focus({ preventScroll: true });
    }

    function enableAudio() {
        if (soundEnabled || musicEnabled) SnakeAudio.unlock();
    }

    function updateSound() {
        const button = byId('sound-btn');
        button.setAttribute('aria-pressed', String(soundEnabled));
        button.querySelector('[data-sound-on]').hidden = !soundEnabled;
        button.querySelector('[data-sound-off]').hidden = soundEnabled;
        SnakeAudio.setSound(soundEnabled);
        SnakeAudio.setMusic(musicEnabled);
        byId('music-toggle').checked = musicEnabled;
        byId('haptics-toggle').checked = hapticsEnabled;
    }

    function stopLoop() {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
    }

    function releaseInput() {
        gesture = padGesture = null;
        directionButtons.forEach(button => button.classList.remove('pressed'));
    }

    function startLoop() {
        cancelAnimationFrame(animationFrame);
        lastFrame = performance.now();
        animationFrame = requestAnimationFrame(loop);
    }

    // Each step shows a label for a while; an optional enter() runs as the step begins.
    function ready(steps) {
        readyQueue = steps.slice();
        readyStep = null;
        setState('ready');
        nextReadyStep(performance.now());
        canvas.focus({ preventScroll: true });
        startLoop();
    }

    function nextReadyStep(time) {
        readyStep = readyQueue.shift() || null;
        if (!readyStep) return;
        readyStep.until = time + readyStep.duration;
        readyStep.enter?.();
        const label = byId('ready-label');
        label.textContent = readyStep.label;
        label.dataset.kind = readyStep.kind || '';
        label.classList.remove('pop');
        void label.offsetWidth;
        label.classList.add('pop');
        if (readyStep.announce !== false) announce(readyStep.label);
        if (readyStep.sound) SnakeAudio.play(readyStep.sound);
    }

    function countdown() {
        if (motion.matches) return [{ label: 'Get ready', duration: 700 }];
        return ['3', '2', '1'].map(label => ({ label, duration: 430, sound: 'count', kind: 'count', announce: label === '3' }));
    }

    function revealCabinet() {
        if (!compactQuery.matches || arcade.dataset.focus === 'true') return;
        const box = cabinet.getBoundingClientRect();
        if (box.top < 0 || box.bottom > window.innerHeight) {
            cabinet.scrollIntoView({ block: box.height > window.innerHeight ? 'start' : 'nearest', behavior: motion.matches ? 'auto' : 'smooth' });
        }
    }

    function start() {
        enableAudio();
        stopLoop();
        releaseInput();
        resetRun();
        startedAt = new Date();
        revealCabinet();
        ready(countdown());
    }

    function pause(moveFocus = true) {
        if (state !== 'ready' && state !== 'playing') return;

        stopLoop();
        releaseInput();
        run.turns.length = 0;
        // A stage change in progress finishes before the pause takes effect.
        readyQueue.forEach(step => step.enter?.());
        readyQueue = [];
        readyStep = null;
        setState('paused');
        SnakeAudio.play('pause');
        announce('Game paused.');
        if (moveFocus) byId('resume-btn').focus({ preventScroll: true });
    }

    function resume() {
        if (state !== 'paused') return;

        enableAudio();
        ready([{ label: 'Ready', duration: 650 }]);
    }

    function runSummary(outcome) {
        return {
            mode,
            score: run.score,
            eaten: run.eaten,
            bonus: run.bonusEaten,
            length: run.segments.length,
            topSpeed: mode === 'classic' && run.delay <= 65,
            stagesCleared,
            time: playTime,
            cleared: outcome === 'win' && mode !== 'adventure'
        };
    }

    function unlockTrophies(ids) {
        for (const id of ids) {
            const item = trophyItems.find(entry => entry.dataset.achievement === id);
            const name = item?.querySelector('strong')?.textContent || 'Trophy';
            runTrophies.push(name);
            toast(name);
        }
        if (ids.length) renderTrophies();
    }

    function checkTrophies() {
        unlockTrophies(SnakeProgress.check(runSummary(null)));
    }

    function toast(name) {
        toastQueue.push(name);
        if (!toastTimer) showNextToast();
    }

    function showNextToast() {
        const stack = byId('toast-stack');
        const name = toastQueue.shift();
        if (!name) {
            toastTimer = 0;
            return;
        }
        const item = document.createElement('p');
        item.className = 'toast';
        const label = document.createElement('span');
        label.textContent = 'Trophy unlocked';
        const title = document.createElement('strong');
        title.textContent = name;
        item.append(label, title);
        stack.replaceChildren(item);
        SnakeAudio.play('trophy');
        announce('Trophy unlocked: ' + name + '.');
        toastTimer = setTimeout(() => {
            item.classList.add('leaving');
            toastTimer = setTimeout(() => {
                item.remove();
                showNextToast();
            }, 260);
        }, 2300);
    }

    function renderTrophies() {
        const data = SnakeProgress.load();
        let count = 0;
        for (const item of trophyItems) {
            const unlocked = Boolean(data.unlocked[item.dataset.achievement]);
            count += Number(unlocked);
            item.dataset.unlocked = String(unlocked);
            item.querySelector('.trophy-state').textContent = unlocked ? 'Unlocked' : 'Locked';
        }
        byId('trophy-count').textContent = String(count);
        byId('life-runs').textContent = data.runs.toLocaleString();
        byId('life-fruit').textContent = data.fruit.toLocaleString();
        byId('life-golden').textContent = data.bonus.toLocaleString();
        byId('life-longest').textContent = data.longest.toLocaleString();
    }

    function finish(outcome) {
        const finished = run;
        const endTime = new Date();
        const wasRanked = mode === 'classic';
        const now = performance.now();
        const dead = outcome === 'wall' || outcome === 'body';
        releaseInput();
        progress = 1;
        crash = { outcome, dead, at: now, revealAt: now + (motion.matches ? 300 : dead ? 1150 : 1700) };
        setState('crash');
        if (dead) {
            board.crash(run.collision, now, motion.matches);
            SnakeAudio.play('crash');
            buzz([70, 40, 110]);
        } else {
            board.celebrate(now, motion.matches);
            board.callout(outcome === 'time' ? 'TIME!' : mode === 'adventure' ? 'COMPLETE!' : 'CLEARED!', '#ffd23a');
            SnakeAudio.play('win');
            buzz([30, 40, 30, 40, 80]);
        }
        startLoop();

        const newBest = SnakeStorage.saveBestScore(bestKey(), run.score);
        unlockTrophies(SnakeProgress.finishRun(runSummary(outcome)));
        renderTrophies();
        const adventureDone = mode === 'adventure' && outcome === 'win';
        byId('record-label').hidden = !newBest;
        byId('result-title').textContent = adventureDone ? 'Adventure complete' : resultTitles[outcome] ?? 'Run complete';
        byId('result-detail').textContent = adventureDone ? 'You cleared all 8 stages.' : resultDetails[outcome];
        byId('final-score').textContent = scoreText(run.score);
        byId('final-score').setAttribute('aria-label', 'Final score ' + run.score);
        byId('result-fruit').textContent = String(run.eaten);
        byId('result-golden').textContent = String(run.bonusEaten);
        byId('result-length').textContent = String(run.segments.length);
        byId('result-time').textContent = clockText(playTime);
        byId('result-stage-row').hidden = mode !== 'adventure';
        byId('result-stage').textContent = run.stage + '/' + STAGES.length;
        const trophyList = byId('result-trophies');
        trophyList.replaceChildren(...runTrophies.map(name => {
            const item = document.createElement('li');
            item.textContent = name;
            return item;
        }));
        trophyList.hidden = runTrophies.length === 0;
        byId('score-status').textContent = wasRanked ? 'Saving score…' : resultMessages.personal;
        updateStats();
        announce(byId('result-detail').textContent + ' Final score ' + run.score + (newBest ? '. New personal best.' : '.'));

        if (wasRanked) {
            const record = SnakeStorage.createScoreRecord(run.score, startedAt, endTime);
            SnakeAPI.submitScoreWithFallback(record).then(status => {
                if (run === finished) byId('score-status').textContent = resultMessages[status];
            }).catch(() => {
                if (run === finished) byId('score-status').textContent = resultMessages.queued;
            });
        }
    }

    function revealResult() {
        if (state !== 'crash') return;
        setState('over');
        if (!board.busy) stopLoop();
        byId('playagain-btn').focus({ preventScroll: true });
        if (!byId('record-label').hidden) SnakeAudio.play('record');
    }

    function showPickup(time) {
        if (!pickup) return;
        const eaten = pickup;
        pickup = null;
        streak = time - lastFruitAt < 4200 ? streak + 1 : 0;
        lastFruitAt = time;
        board.fruitEaten(eaten, time, POINTS_PER_FRUIT, run.steps);
        updateStats();
        SnakeAudio.play('fruit', streak);
        SnakeAudio.setTempo(CLASSIC_PACE / run.delay);
        buzz(12);
        celebrateMilestones();
        checkTrophies();
    }

    function celebrateMilestones() {
        if (!bestAnnounced && startBest > 0 && run.score > startBest) {
            bestAnnounced = true;
            board.callout('NEW BEST!', '#ffd23a');
            SnakeAudio.play('record');
            announce('New personal best.');
        } else if (!topSpeedAnnounced && mode !== 'zen' && mode !== 'adventure' && run.delay <= 65) {
            topSpeedAnnounced = true;
            board.callout('TOP SPEED!');
        }
    }

    function clearStage(time) {
        showPickup(time);
        stagesCleared = run.stage;
        checkTrophies();
        SnakeAudio.play('stage');
        buzz([25, 35, 25]);
        progress = 1;
        const next = run.stage + 1;
        const name = STAGES[next - 1].name;
        ready([
            { label: 'Stage clear · +' + STAGE_POINTS, duration: 1150, kind: 'bonus' },
            {
                label: 'Stage ' + next + ' · ' + name, duration: 1500, kind: 'stage',
                enter: () => {
                    run.nextStage();
                    board.reset();
                    progress = 1;
                    moveElapsed = 0;
                    pickup = null;
                    updateStats();
                }
            }
        ]);
    }

    function loop(time) {
        let elapsed = Math.max(0, time - lastFrame);
        lastFrame = time;

        if (state === 'crash') {
            draw(time);
            if (time >= crash.revealAt) revealResult();
            if (state === 'crash' || board.busy) animationFrame = requestAnimationFrame(loop);
            else stopLoop();
            return;
        }
        if (state === 'over') {
            draw(time);
            animationFrame = board.busy ? requestAnimationFrame(loop) : 0;
            return;
        }

        if (state === 'ready' && readyStep && time >= readyStep.until) {
            const overshoot = time - readyStep.until;
            nextReadyStep(time);
            if (!readyStep) {
                elapsed = Math.min(elapsed, overshoot);
                setState('playing');
                announce('Go.');
                SnakeAudio.play('go');
                if (!motion.matches) board.callout('GO!');
            }
        }
        if (state === 'playing') {
            if (mode === 'sprint') {
                elapsed = Math.min(remaining, elapsed);
                remaining -= elapsed;
                updateClock();
            }
            playTime += Math.min(100, elapsed);

            moveElapsed += Math.min(100, elapsed);
            while (moveElapsed >= run.delay) {
                showPickup(time);
                moveElapsed -= run.delay;
                const fruit = run.fruit;
                const bonus = run.bonus;
                const outcome = run.step();
                if (outcome === 'wall' || outcome === 'body') {
                    finish(outcome);
                    return;
                }
                if (outcome === 'fruit' || outcome === 'stage' || outcome === 'win') pickup = { ...fruit, points: POINTS_PER_FRUIT + (run.stage && outcome !== 'fruit' ? STAGE_POINTS : 0) };
                if (outcome === 'win') {
                    if (mode === 'adventure') stagesCleared = run.stage;
                    showPickup(time);
                    finish('win');
                    return;
                }
                if (outcome === 'stage') {
                    // ready() keeps the animation loop running through the stage change.
                    clearStage(time);
                    draw(time);
                    return;
                }
                if (outcome === 'bonus') {
                    board.bonusEaten(bonus, time, BONUS_POINTS);
                    SnakeAudio.play('bonus');
                    buzz([20, 30, 40]);
                    announce('Golden fruit, plus ' + BONUS_POINTS + '.');
                    updateStats();
                    celebrateMilestones();
                    checkTrophies();
                } else if (bonus && !run.bonus) {
                    board.bonusExpired(bonus);
                    SnakeAudio.play('bonusExpire');
                }
                if (!bonus && run.bonus) {
                    SnakeAudio.play('bonusSpawn');
                    announce('A golden fruit appeared.');
                }
            }
            if (mode === 'sprint' && remaining === 0) {
                showPickup(time);
                finish('time');
                return;
            }
            progress = Math.min(1, moveElapsed / run.delay);
            // Keep the fruit visible until the head reaches it on the animated step.
            if (motion.matches || theme === 'classic' || progress >= .62) showPickup(time);
        }

        draw(time);
        animationFrame = requestAnimationFrame(loop);
    }

    function turn(screenDirection) {
        if (state !== 'playing' && state !== 'ready') return;
        const direction = portrait ? screenToBoard[screenDirection] : screenDirection;
        if (run.turn(direction)) {
            const button = directionButtons.find(item => item.dataset.direction === screenDirection);
            button.classList.add('pressed');
            setTimeout(() => button.classList.remove('pressed'), 90);
        }
    }

    function handleKey(event) {
        if (dialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.target.closest?.('select, input, textarea, [contenteditable]')) return;
        const key = event.key.toLowerCase();
        const interactive = event.target.closest?.('button, a');
        const direction = Object.hasOwn(keyDirections, key) ? keyDirections[key] : physicalDirections[event.code];

        if (direction && (state === 'playing' || state === 'ready')) {
            event.preventDefault();
            if (!event.repeat) turn(direction);
            return;
        }
        if (state === 'crash' && (key === ' ' || key === 'enter' || key === 'escape')) {
            event.preventDefault();
            revealResult();
            return;
        }
        if (event.repeat || (interactive && (key === ' ' || key === 'enter'))) return;

        if (key === 'f') {
            event.preventDefault();
            toggleFocus();
        } else if (key === 'escape' && arcade.dataset.focus === 'true' && state !== 'ready' && state !== 'playing') {
            event.preventDefault();
            toggleFocus(false);
        } else if ((key === ' ' || key === 'enter') && (state === 'idle' || state === 'over')) {
            event.preventDefault();
            start();
        } else if (key === 'p' || key === 'escape' || key === ' ') {
            if (state === 'ready' || state === 'playing') {
                event.preventDefault();
                pause();
            } else if (state === 'paused' && key !== 'escape') {
                event.preventDefault();
                resume();
            }
        } else if (key === 'r' && (state === 'paused' || state === 'over' || state === 'crash')) {
            start();
        }
    }

    function setupSteering() {
        window.addEventListener('keydown', handleKey);
        for (const button of directionButtons) {
            button.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                turn(button.dataset.direction);
                if (event.pointerType === 'touch' && event.isPrimary) {
                    padGesture = { id: event.pointerId, button };
                    pad.setPointerCapture?.(event.pointerId);
                }
            });
            button.addEventListener('click', event => {
                if (event.detail === 0) turn(button.dataset.direction);
            });
        }
        pad.addEventListener('pointermove', event => {
            if (padGesture?.id !== event.pointerId) return;
            const button = document.elementFromPoint(event.clientX, event.clientY)?.closest('.direction');
            if (!button || !pad.contains(button) || button === padGesture.button) return;

            turn(button.dataset.direction);
            padGesture.button = button;
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            pad.addEventListener(name, event => {
                if (padGesture?.id === event.pointerId) padGesture = null;
            });
        }
        canvas.addEventListener('pointerdown', event => {
            if (state === 'crash') {
                revealResult();
                return;
            }
            if (event.pointerType === 'mouse' || !event.isPrimary || !['playing', 'ready'].includes(state)) return;
            gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (gesture?.id !== event.pointerId) return;

            const dx = event.clientX - gesture.x;
            const dy = event.clientY - gesture.y;
            const threshold = Math.max(10, Math.min(19, Math.min(canvas.clientWidth, canvas.clientHeight) * .05));
            const direction = swipeDirection(dx, dy, threshold);
            if (!direction) return;

            turn(direction);
            gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(name, event => {
                if (gesture?.id === event.pointerId) gesture = null;
            });
        }
    }

    function renderRanks() {
        const list = byId('rank-list');
        const message = byId('rank-message');
        const entries = rankData?.data[scope + '_' + rankRange.value + '_top'] || [];
        list.replaceChildren();
        list.hidden = entries.length === 0;
        list.tabIndex = entries.length > 4 ? 0 : -1;
        message.hidden = entries.length > 0 && !rankData.stale;
        message.classList.toggle('cached', entries.length > 0);

        if (!entries.length) {
            message.textContent = rankData
                ? 'No scores yet. Play Classic to set the first!'
                : SnakeAPI.isOnline() ? 'Scores are unavailable right now.' : 'Rankings are available online.';
            return;
        }
        if (rankData.stale) message.textContent = 'Last synced scores';

        entries.forEach((entry, index) => {
            const row = document.createElement('li');
            const rank = document.createElement('span');
            const name = document.createElement('span');
            const score = document.createElement('span');
            rank.className = 'rank-number';
            name.className = 'rank-name';
            score.className = 'rank-score';
            rank.textContent = String(index + 1);
            name.textContent = entry.display_name || 'Player';
            name.title = name.textContent;
            score.textContent = scoreText(entry.score);

            if (String(entry.user_id) === playerId) {
                row.classList.add('you');
                const label = document.createElement('span');
                label.className = 'rank-you';
                label.textContent = ' (you)';
                name.append(label);
            }
            row.append(rank, name, score);
            list.append(row);
        });
    }

    async function loadRanks(refresh = false) {
        const load = ++rankLoad;
        const range = rankRange.value;
        if (rankData?.data.range !== range) {
            rankData = null;
            byId('rank-list').hidden = true;
            const message = byId('rank-message');
            message.classList.remove('cached');
            message.hidden = false;
            message.textContent = 'Loading scores…';
        }

        const result = await SnakeAPI.getLeaderboards(range, refresh);
        if (load !== rankLoad) return;

        rankData = result;
        if (result) SnakeStorage.saveBestScore('classic', result.data.solo_personal_best);
        if (state === 'idle' && mode === 'classic') startBest = SnakeStorage.getBestScore('classic');
        updateStats();
        renderRanks();
    }

    function updateSync(status) {
        byId('sync-indicator').dataset.status = status;
        byId('sync-label').textContent = syncLabels[status];
        byId('sync-indicator').title = syncLabels[status];
        if (status === 'online' && ['offline', 'syncing', 'pending'].includes(previousSyncStatus)) loadRanks(true);
        if (status === 'offline' && previousSyncStatus) loadRanks();
        previousSyncStatus = status;
    }

    function updateSkin() {
        playfield.dataset.theme = theme;
        byId('preview-wrap').dataset.theme = theme;
        themeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === theme)));
        board.setSkin(theme, colors, face);
        preview.setSkin(theme, colors, face);
        draw();
        if (dialog.open) drawPreview();
    }

    function drawPreview() {
        preview.resize();
        const segments = [{ x: 8, y: 1 }, { x: 7, y: 1 }, { x: 6, y: 1 }, { x: 5, y: 1 },
            { x: 4, y: 1 }, { x: 3, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 1 }];
        preview.render({ mode: 'classic', segments, previous: segments, direction: 'right', fruit: { x: 10, y: 1, kind: 'apple' } },
            1, performance.now() + 5000, { reduced: true });
    }

    function setupCustomization() {
        if (!Object.hasOwn(SnakeRenderer.THEMES, theme)) theme = 'neon';
        const faceSelect = byId('face-select');
        faceSelect.value = face;
        face = faceSelect.value;

        const colorOptions = byId('color-options');
        const legacy = colors.filter(color => !swatches.some(item => item[1] === color));
        const colorButtons = [...swatches, ...legacy.map(color => [color, color])].map(([label, color]) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.style.setProperty('--swatch', color);
            button.setAttribute('aria-label', label);
            button.title = label;
            button.dataset.color = color;
            button.addEventListener('click', () => {
                colors = colors.includes(color) ? colors.filter(value => value !== color) : [...colors, color].slice(0, 24);
                saveColors();
            });
            return button;
        });

        function updateColorButtons() {
            for (const button of colorButtons) {
                const index = colors.indexOf(button.dataset.color);
                button.setAttribute('aria-pressed', String(index >= 0));
                button.textContent = index >= 0 ? String(index + 1) : '';
            }
        }

        function saveColors() {
            SnakeStorage.write('snake_custom_colors', JSON.stringify(colors));
            updateColorButtons();
            updateSkin();
        }

        colorOptions.replaceChildren(...colorButtons);
        updateColorButtons();

        for (const button of themeButtons) {
            button.addEventListener('click', () => {
                theme = button.dataset.theme;
                SnakeStorage.write('snake_theme', theme);
                updateSkin();
            });
        }
        faceSelect.addEventListener('change', () => {
            face = faceSelect.value;
            SnakeStorage.write('snake_custom_face', face);
            updateSkin();
        });
        byId('reset-colors').addEventListener('click', () => {
            colors = [];
            saveColors();
        });
        byId('music-toggle').addEventListener('change', event => {
            musicEnabled = event.target.checked;
            SnakeStorage.write('snake_music', musicEnabled ? 'on' : 'off');
            updateSound();
            if (musicEnabled) SnakeAudio.unlock();
        });
        byId('haptics-row').hidden = !navigator.vibrate;
        byId('haptics-toggle').addEventListener('change', event => {
            hapticsEnabled = event.target.checked;
            SnakeStorage.write('snake_haptics', hapticsEnabled ? 'on' : 'off');
            buzz(20);
        });

        function openCustomization() {
            returnToResume = state === 'ready' || state === 'playing';
            if (returnToResume) pause(false);
            dialog.showModal();
            drawPreview();
        }

        byId('customize-btn').addEventListener('click', openCustomization);
        dialog.addEventListener('close', () => {
            if (returnToResume) byId('resume-btn').focus({ preventScroll: true });
            if (location.hash === '#customize') history.replaceState(null, '', location.pathname + location.search);
        });
        updateSkin();
        if (location.hash === '#customize') openCustomization();
    }

    function applyOrientation() {
        portrait = portraitQuery.matches;
        const orient = portrait ? 'portrait' : 'landscape';
        playfield.dataset.orient = orient;
        arcade.dataset.orient = orient;
        board.setOrientation(portrait);
        resize();
    }

    byId('start-btn').addEventListener('click', start);
    byId('playagain-btn').addEventListener('click', start);
    byId('restart-btn').addEventListener('click', start);
    byId('pause-btn').addEventListener('click', () => pause());
    byId('resume-btn').addEventListener('click', resume);
    focusButton.addEventListener('click', () => toggleFocus());
    function returnToMenu() {
        if (arcade.dataset.focus === 'true') toggleFocus(false);
        stopLoop();
        resetRun();
        setState('idle');
        byId('start-btn').focus({ preventScroll: true });
    }
    byId('quit-btn').addEventListener('click', returnToMenu);
    byId('result-menu-btn').addEventListener('click', returnToMenu);
    byId('sound-btn').addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        SnakeStorage.write('snake_sound', soundEnabled ? 'on' : 'off');
        updateSound();
        if (soundEnabled) enableAudio();
    });
    modeButtons.forEach(button => button.addEventListener('click', () => chooseMode(button.dataset.mode)));
    scopeButtons.forEach(button => button.addEventListener('click', () => {
        scope = button.dataset.scope;
        scopeButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
        if (rankData) renderRanks();
    }));
    rankRange.addEventListener('change', () => loadRanks());
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) return;
        pause();
        revealResult();
    });
    window.addEventListener('blur', () => pause());
    window.addEventListener('storage', event => {
        if (event.key?.startsWith('snake_player_' + playerId + '_best_')) updateStats();
        if (event.key?.startsWith('snake_player_' + playerId + '_progress')) renderTrophies();
    });

    function resize() {
        board.resize();
        draw();
        if (dialog.open) drawPreview();
    }
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(playfield);
    else window.addEventListener('resize', resize);
    if (portraitQuery.addEventListener) portraitQuery.addEventListener('change', applyOrientation);
    else portraitQuery.addListener?.(applyOrientation);

    setupSteering();
    setupCustomization();
    updateSound();
    applyOrientation();
    resetRun();
    renderTrophies();
    SnakeAPI.init(playerId, fromOfflineShell, updateSync);
    loadRanks();
    if (document.fonts?.ready) document.fonts.ready.then(() => draw());

    if ('serviceWorker' in navigator && !fromOfflineShell) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/games/snake/sw.js').catch(() => {});
        });
    }
})();
