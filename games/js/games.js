'use strict';

(() => {
    const byId = id => document.getElementById(id);
    const modes = byId('gamesModes');
    const modeButtons = modes.querySelectorAll('[data-mode]');
    const cards = Array.from(document.querySelectorAll('[data-play-modes]'));
    const visibleCards = () => cards.filter(card => !card.hidden);
    const surprise = byId('gamesSurprise');
    const modeSwitch = byId('arcadeMode');
    const modeKey = 'relatives.arcade.game-mode';
    const browseStatus = byId('gamesBrowseStatus');
    const preview = byId('gamesPreview');
    const previewScene = byId('previewScene');
    const previewPlay = byId('previewPlay');
    const previewPrevious = byId('previewPrevious');
    const previewNext = byId('previewNext');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const sceneResets = [...document.querySelectorAll('[data-scene]')].map(trackScene);
    let previousPick;
    let openCard;

    function storedMode() {
        try { return localStorage.getItem(modeKey) !== 'off'; }
        catch { return true; }
    }

    function setArcadeMode(on) {
        document.body.dataset.arcadeMode = on ? 'on' : 'off';
        modeSwitch.setAttribute('aria-checked', String(on));
        byId('arcadeModeValue').textContent = on ? 'On' : 'Off';
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', on ? '#111726' : '#f6f3ec');
        if (!on) sceneResets.forEach(reset => reset());
    }

    function trackScene(scene) {
        let frame = 0;
        let point;
        scene.addEventListener('pointermove', event => {
            if (event.pointerType === 'touch' || reducedMotion.matches || document.body.dataset.arcadeMode !== 'on') return;
            point = [event.clientX, event.clientY];
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                const rect = scene.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                const x = Math.min(1, Math.max(0, (point[0] - rect.left) / rect.width));
                const y = Math.min(1, Math.max(0, (point[1] - rect.top) / rect.height));
                scene.style.setProperty('--scene-x', (100 * x).toFixed(1) + '%');
                scene.style.setProperty('--scene-y', (100 * y).toFixed(1) + '%');
                scene.style.setProperty('--scene-dx', (12 * (.5 - x)).toFixed(1) + 'px');
                scene.style.setProperty('--scene-dy', (10 * (.5 - y)).toFixed(1) + 'px');
                scene.dataset.lit = '';
            });
        }, { passive: true });
        function reset() {
            cancelAnimationFrame(frame);
            frame = 0;
            delete scene.dataset.lit;
            for (const property of ['--scene-x', '--scene-y', '--scene-dx', '--scene-dy']) scene.style.removeProperty(property);
        }
        scene.addEventListener('pointerleave', reset);
        scene.addEventListener('pointercancel', reset);
        return reset;
    }

    modes.hidden = false;
    byId('arcadeControls').hidden = false;
    setArcadeMode(storedMode());
    modeSwitch.addEventListener('click', () => {
        const on = document.body.dataset.arcadeMode === 'off';
        setArcadeMode(on);
        try { localStorage.setItem(modeKey, on ? 'on' : 'off'); } catch { /* Mode still works for this visit. */ }
    });
    window.addEventListener('storage', event => {
        if (event.key === modeKey) setArcadeMode(storedMode());
    });
    reducedMotion.addEventListener?.('change', () => sceneResets.forEach(reset => reset()));

    modes.addEventListener('click', event => {
        const button = event.target.closest('[data-mode]');
        if (!button || button.getAttribute('aria-pressed') === 'true') return;
        const mode = button.dataset.mode;
        for (const control of modeButtons) control.setAttribute('aria-pressed', String(control === button));
        for (const card of cards) card.hidden = mode !== 'all' && !card.dataset.playModes.split(' ').includes(mode);
        const count = visibleCards().length;
        browseStatus.textContent = `${count} ${count === 1 ? 'game' : 'games'} shown.`;
    });

    function showPreview(card) {
        const name = card.querySelector('h3').textContent;
        const art = card.querySelector('img');
        openCard = card;
        previewScene.dataset.game = card.dataset.game;
        byId('previewImage').src = art.currentSrc || art.src;
        byId('previewTitle').textContent = name;
        byId('previewType').textContent = card.querySelector('.game-type').textContent;
        byId('previewDescription').textContent = card.querySelector('p').textContent;
        previewPlay.href = card.querySelector('.game-card').href;
        previewPlay.firstChild.nodeValue = 'Play ' + name + ' ';
        previewPrevious.disabled = previewNext.disabled = visibleCards().length < 2;
        if (!preview.open) preview.showModal();
        else byId('previewStatus').textContent = name;
    }

    function stepPreview(direction) {
        const list = visibleCards();
        const index = list.indexOf(openCard);
        if (list.length < 2 || index < 0) return;
        showPreview(list[(index + direction + list.length) % list.length]);
    }

    if (typeof preview.showModal === 'function') {
        for (const card of cards) {
            const button = card.querySelector('[data-preview]');
            button.hidden = false;
            button.addEventListener('click', () => showPreview(card));
        }
        previewPrevious.addEventListener('click', () => stepPreview(-1));
        previewNext.addEventListener('click', () => stepPreview(1));
        preview.addEventListener('keydown', event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            stepPreview(event.key === 'ArrowLeft' ? -1 : 1);
        });
        preview.addEventListener('click', event => {
            if (event.target !== preview) return;
            const rect = preview.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom) preview.close();
        });
        preview.addEventListener('close', () => { byId('previewStatus').textContent = ''; });
        surprise.addEventListener('click', () => {
            const visible = visibleCards();
            if (!visible.length) return;
            const choices = visible.length > 1 ? visible.filter(card => card !== previousPick) : visible;
            previousPick = choices[Math.floor(Math.random() * choices.length)];
            showPreview(previousPick);
        });
    } else surprise.hidden = true;

    const tools = byId('gamesBoardTools');
    const scopes = [...tools.querySelectorAll('[data-board]')];
    const rankingGame = byId('gamesRankingGame');
    const boards = document.querySelectorAll('[data-score-board]');
    const rankingStatus = byId('gamesRankingStatus');
    let scope = 'familyLeaderboard';

    function showLeaderboard(announce = false) {
        for (const button of scopes) button.setAttribute('aria-pressed', String(button.dataset.board === scope));
        for (const board of boards) {
            board.hidden = board.id !== scope;
            for (const ranks of board.querySelectorAll('[data-ranks]')) ranks.hidden = ranks.dataset.ranks !== rankingGame.value;
            if (announce && !board.hidden) {
                const title = board.querySelector('h3').textContent;
                rankingStatus.textContent = `${title} for ${rankingGame.selectedOptions[0].textContent}.`;
            }
        }
    }

    function openLinkedBoard() {
        const target = location.hash.slice(1);
        if (!scopes.some(button => button.dataset.board === target)) return;
        scope = target;
        showLeaderboard();
        byId(scope).scrollIntoView({ block: 'start' });
    }

    tools.hidden = false;
    showLeaderboard();
    openLinkedBoard();
    window.addEventListener('hashchange', openLinkedBoard);
    for (const button of scopes) {
        button.addEventListener('click', () => {
            scope = button.dataset.board;
            showLeaderboard(true);
        });
    }
    rankingGame.addEventListener('change', () => showLeaderboard(true));
})();
