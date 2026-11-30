const NeonEngine = (() => {
    const DIRECTIONS = { up: [-1, 0], left: [0, -1], down: [1, 0], right: [0, 1] };
    const DIRECTION_NAMES = Object.keys(DIRECTIONS);
    const REVERSE = { up: 'down', left: 'right', down: 'up', right: 'left' };
    const SENTINEL_COLORS = ['#ff688b', '#ad87ff', '#54dfff', '#ffb468'];
    const TAG_SCORES = [200, 400, 800, 1600];
    const STEP = 1000 / 60;
    const MOVE_SCALE = 480;
    const MAX_LIVES = 3;
    const MAX_LEVEL = 100;
    const MAX_SCORE = 999999;
    const BOOST_TIME = 2000;
    const RECHARGE_TIME = 5000;

    let state = 'idle';
    let pausedState;
    let frame;
    let lastFrame;
    let accumulator;
    let maze, config, pellets, player, sentinels, onFinish;
    let queuedDirection;
    let score, level, lives, runSparks, mazeSparks, sparksLeft;
    let runTime, levelTime, releaseTime, transitionTime;
    let pulse, tags, boostTime;

    function init(canvas, finish) {
        onFinish = finish;
        NeonRenderer.init(canvas, render);
    }

    function begin() {
        stopLoop();
        score = 0;
        lives = MAX_LIVES;
        runSparks = 0;
        runTime = 0;
        NeonUI.showScreen('game');
        NeonUI.updateScore(score);
        NeonUI.updateLives(lives, MAX_LIVES);
        loadLevel(1);
    }

    function loadLevel(number) {
        level = number;
        maze = NeonLevels.getMaze(number);
        config = NeonLevels.getLevelConfig(number);
        pellets = maze.map(row => row.map(tile => tile === 1 || tile === 2 ? tile : 0));
        mazeSparks = NeonLevels.countDots(maze);
        sparksLeft = mazeSparks;
        levelTime = 0;
        NeonRenderer.setMaze(maze);
        NeonUI.updateLevel(level, NeonLevels.getName(level));
        NeonUI.updateProgress(0, mazeSparks);
        ready();
    }

    function actor(position) {
        return { ...position, direction: null, progress: 0, moving: false };
    }

    function ready() {
        stopLoop();
        state = 'ready';
        player = actor(NeonLevels.findPlayer(maze));
        sentinels = NeonLevels.findSentinels(maze).map((home, index) => ({
            ...actor(home),
            home,
            color: SENTINEL_COLORS[index % SENTINEL_COLORS.length],
            mode: 'patrol',
            modeTime: config.chaseInterval * (.45 + Math.random() * .55),
            returnTime: 0,
            releaseDelay: index * 1500
        }));
        queuedDirection = null;
        releaseTime = 0;
        pulse = 0;
        boostTime = 0;
        NeonRenderer.clearEffects();
        NeonUI.showPulse(false);
        NeonUI.updateBoost('Ready');
        NeonUI.setMessage('ready');
        render();
    }

    function steer(direction) {
        if (state === 'ready' && canMove(player.row, player.col, direction)) {
            state = 'playing';
            NeonUI.setMessage(null);
            startLoop();
        }
        if (state === 'playing') queuedDirection = direction;
        return state === 'playing' || state === 'ready';
    }

    function boost() {
        if (state !== 'ready' && state !== 'playing') return false;
        if (boostTime === 0) {
            boostTime = BOOST_TIME + RECHARGE_TIME;
            NeonUI.updateBoost('Active');
            NeonAudio.boost();
        }
        return true;
    }

    function pause(moveFocus = true) {
        if (!['playing', 'ready', 'respawning'].includes(state)) return false;
        pausedState = state;
        state = 'paused';
        stopLoop();
        NeonUI.showScreen('pause', moveFocus);
        return true;
    }

    function resume() {
        if (state !== 'paused') return false;
        state = pausedState;
        NeonUI.showScreen('game');
        render();
        if (state !== 'ready') startLoop();
        return true;
    }

    function home() {
        stopLoop();
        state = 'idle';
        NeonUI.showScreen('start');
        NeonUI.updateLevel(1, NeonLevels.getName(1));
        NeonUI.updateProgress(0, 0);
        NeonUI.updateBoost('Ready');
    }

    function end() {
        if (state !== 'paused') return;
        if (runTime > 0) finish();
        else home();
    }

    function startLoop() {
        lastFrame = performance.now();
        accumulator = 0;
        frame = requestAnimationFrame(tick);
    }

    function stopLoop() {
        cancelAnimationFrame(frame);
        frame = null;
    }

    function tick(now) {
        frame = null;
        const elapsed = Math.min(80, Math.max(0, now - lastFrame));
        lastFrame = now;
        if (state === 'playing') {
            accumulator += elapsed;
            while (accumulator >= STEP && state === 'playing') {
                update(STEP);
                accumulator -= STEP;
            }
        } else if (state === 'respawning' || state === 'cleared') {
            transitionTime -= elapsed;
            if (transitionTime <= 0) {
                if (state === 'respawning') ready();
                else if (level === MAX_LEVEL) finish(true);
                else {
                    NeonUI.showScreen('game');
                    loadLevel(level + 1);
                }
            }
        }

        render();
        if (['playing', 'respawning', 'cleared'].includes(state)) frame = requestAnimationFrame(tick);
    }

    function update(dt) {
        runTime += dt;
        levelTime += dt;
        releaseTime += dt;
        updatePower(dt);
        updatePlayer(dt);
        if (state !== 'playing') return;
        sentinels.forEach((sentinel, index) => updateSentinel(sentinel, index, dt));
        checkCollisions();
        NeonRenderer.updateEffects();
    }

    function canMove(row, col, direction) {
        if (!direction) return false;
        const [dr, dc] = DIRECTIONS[direction];
        return Boolean(maze[row + dr]?.[col + dc]);
    }

    function advance(entity, direction, speed, dt) {
        if (!entity.moving) {
            if (!direction) return false;
            entity.direction = direction;
            entity.progress = 0;
            entity.moving = true;
        }
        entity.progress += speed * dt / MOVE_SCALE;
        if (entity.progress < 1) return false;

        const [dr, dc] = DIRECTIONS[entity.direction];
        entity.row += dr;
        entity.col += dc;
        entity.progress = 0;
        entity.moving = false;
        return true;
    }

    function position(entity) {
        const [dr, dc] = DIRECTIONS[entity.direction] || [0, 0];
        return { row: entity.row + dr * entity.progress, col: entity.col + dc * entity.progress };
    }

    function boosted() {
        return boostTime > RECHARGE_TIME;
    }

    function updatePlayer(dt) {
        let direction = null;
        if (!player.moving) {
            // Keep a turn buffered until its junction, even if a wall blocks it now.
            if (canMove(player.row, player.col, queuedDirection)) {
                direction = queuedDirection;
                queuedDirection = null;
            } else if (canMove(player.row, player.col, player.direction)) {
                direction = player.direction;
            }
        }
        const arrived = advance(player, direction, config.playerSpeed * (boosted() ? 2.2 : 1), dt);
        if (player.moving && Math.random() < .45) {
            NeonRenderer.effect('trail', position(player), pulse > 0 ? '#c791ff' : '#ceff53');
        }
        if (arrived) collect();
    }

    function addScore(points) {
        score = Math.min(MAX_SCORE, score + points);
        NeonUI.updateScore(score);
    }

    function collect() {
        const tile = pellets[player.row][player.col];
        if (!tile) return;
        pellets[player.row][player.col] = 0;
        runSparks++;
        sparksLeft--;
        NeonUI.updateProgress(mazeSparks - sparksLeft, mazeSparks);

        if (tile === 2) {
            addScore(50);
            pulse = config.pulseDuration;
            tags = 0;
            NeonUI.showPulse(true);
            NeonUI.updatePulse(1);
            NeonRenderer.effect('burst', player, '#c791ff', 14);
            NeonAudio.power();
        } else {
            addScore(10);
            NeonRenderer.effect('collect', player, '#ffdf97');
            NeonAudio.dot(runSparks);
        }
        if (sparksLeft === 0) clearLevel();
    }

    function updatePower(dt) {
        if (pulse > 0) {
            pulse = Math.max(0, pulse - dt);
            if (pulse === 0) NeonUI.showPulse(false);
            else NeonUI.updatePulse(pulse / config.pulseDuration);
        }
        if (boostTime > 0) {
            const wasBoosted = boosted();
            boostTime = Math.max(0, boostTime - dt);
            if (boostTime === 0) NeonUI.updateBoost('Ready');
            else if (wasBoosted && !boosted()) NeonUI.updateBoost('Recharging');
        }
    }

    function updateSentinel(sentinel, index, dt) {
        if (releaseTime < sentinel.releaseDelay) return;
        if (sentinel.returnTime > 0) {
            sentinel.returnTime = Math.max(0, sentinel.returnTime - dt);
            if (sentinel.returnTime === 0) Object.assign(sentinel, actor(sentinel.home));
            return;
        }
        if (pulse === 0) {
            sentinel.modeTime -= dt;
            if (sentinel.modeTime <= 0) {
                sentinel.mode = sentinel.mode === 'chase' ? 'scatter' : 'chase';
                sentinel.modeTime = sentinel.mode === 'chase' ? config.chaseInterval : config.scatterDuration;
            }
        }
        const direction = sentinel.moving ? null : chooseDirection(sentinel, index);
        advance(sentinel, direction, config.sentinelSpeed * (pulse > 0 ? .5 : 1), dt);
    }

    function chooseDirection(sentinel, index) {
        let turns = DIRECTION_NAMES.filter(direction => canMove(sentinel.row, sentinel.col, direction));
        if (turns.length > 1) turns = turns.filter(direction => direction !== REVERSE[sentinel.direction]);
        if (turns.length < 2) return turns[0];
        if (pulse > 0) {
            return turns.reduce((best, direction) => (
                distanceAfter(sentinel, direction, player) > distanceAfter(sentinel, best, player) ? direction : best
            ));
        }
        if (sentinel.mode === 'patrol') return turns[Math.floor(Math.random() * turns.length)];

        const row = index % 4 < 2 ? 1 : maze.length - 2;
        const col = index % 2 === 0 ? 1 : maze[0].length - 2;
        const target = sentinel.mode === 'chase' ? player : { row, col };
        return route(sentinel, target, turns);
    }

    function distanceAfter(from, direction, target) {
        const [dr, dc] = DIRECTIONS[direction];
        return Math.abs(target.row - from.row - dr) + Math.abs(target.col - from.col - dc);
    }

    function route(from, target, turns) {
        const width = maze[0].length;
        const visited = new Uint8Array(width * maze.length);
        const queue = [{ row: from.row, col: from.col, first: null }];
        visited[from.row * width + from.col] = 1;
        for (let i = 0; i < queue.length; i++) {
            const node = queue[i];
            if (node.first && node.row === target.row && node.col === target.col) return node.first;
            for (const direction of node.first ? DIRECTION_NAMES : turns) {
                if (!canMove(node.row, node.col, direction)) continue;
                const [dr, dc] = DIRECTIONS[direction];
                const row = node.row + dr;
                const col = node.col + dc;
                const key = row * width + col;
                if (visited[key]) continue;
                visited[key] = 1;
                queue.push({ row, col, first: node.first || direction });
            }
        }
        return turns.reduce((best, direction) => (
            distanceAfter(from, direction, target) < distanceAfter(from, best, target) ? direction : best
        ));
    }

    function checkCollisions() {
        const at = position(player);
        for (const sentinel of sentinels) {
            if (sentinel.returnTime > 0 || releaseTime < sentinel.releaseDelay) continue;
            const other = position(sentinel);
            if (Math.hypot(at.row - other.row, at.col - other.col) >= .57) continue;
            if (pulse > 0) {
                const points = TAG_SCORES[Math.min(tags, TAG_SCORES.length - 1)];
                tags++;
                addScore(points);
                sentinel.returnTime = 3000;
                NeonRenderer.scoreEffect(other, '+' + points + (tags > 1 ? '  ×' + tags : ''));
                NeonRenderer.effect('burst', other, sentinel.color, 12);
                NeonAudio.tag();
            } else {
                lives--;
                NeonUI.updateLives(lives, MAX_LIVES);
                NeonRenderer.effect('burst', at, '#ff688b', 18);
                NeonAudio.death();
                if (lives === 0) finish();
                else {
                    state = 'respawning';
                    transitionTime = 950;
                    NeonUI.setMessage('respawn');
                }
                return;
            }
        }
    }

    function clearLevel() {
        state = 'cleared';
        transitionTime = 1800;
        const timeBonus = Math.max(0, Math.min(config.timeBonusMax, Math.floor((60000 - levelTime) / 1000) * config.timeBonusPerSec));
        addScore(config.levelBonus + timeBonus);
        NeonAudio.levelUp();
        NeonUI.showLevelComplete(level, config.levelBonus, timeBonus, level === MAX_LEVEL ? null : NeonLevels.getName(level + 1));
    }

    function finish(allCleared = false) {
        state = 'results';
        stopLoop();
        NeonUI.setMessage(null);
        onFinish({ score, level, dots: runSparks, duration: Math.round(runTime), allCleared });
    }

    function render() {
        if (!player || state === 'idle') return;
        NeonRenderer.draw(pellets, { ...position(player), direction: player.direction }, sentinels
            .filter(sentinel => sentinel.returnTime === 0)
            .map(sentinel => ({ ...position(sentinel), color: sentinel.color, waiting: releaseTime < sentinel.releaseDelay })), {
            time: runTime,
            pulse: pulse > 0,
            boosted: boosted(),
            ready: state === 'ready',
            hit: state === 'respawning' || (state === 'results' && lives === 0)
        });
    }

    return { init, begin, steer, boost, pause, resume, home, end, getState: () => state };
})();
