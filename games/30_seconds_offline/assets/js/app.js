(() => {
    const page = document.body.dataset;
    const GAME = '/games/30_seconds_offline/';
    const CLUES = GAME + 'prompts/prompts.json?v=' + page.version;
    const $ = id => document.getElementById(id);
    const text = (id, content) => {
        const node = $(id);
        if (node.textContent !== String(content)) node.textContent = content;
    };
    const element = (tag, className, content) => {
        const node = document.createElement(tag);
        node.className = className;
        if (content !== undefined) node.textContent = content;
        return node;
    };
    const points = number => number + (number === 1 ? ' point' : ' points');

    function renderScores(id, teams, currentId) {
        $(id).replaceChildren(...PartyGame.ranked(teams).map(team => {
            const row = element('li', 'score-row');
            row.dataset.team = team.id % 6;
            row.dataset.current = team.id === currentId;
            const swatch = element('span', 'team-swatch');
            swatch.setAttribute('aria-hidden', 'true');
            row.append(swatch, element('strong', 'score-name', team.name), element('span', 'score-number', team.score));
            return row;
        }));
    }

    if (page.entry === 'viewer') {
        const present = code => {
            const data = PartyGame.parseSnapshot(code);
            $('viewer-scores').hidden = !data;
            if (!data) text('viewer-status', 'That link or code didn’t contain a scoreboard.');
            else {
                const played = data.turns + (data.turns === 1 ? ' turn played' : ' turns played');
                text('viewer-status', (data.done ? 'Final scores · ' : 'Snapshot · ') + played);
                renderScores('viewer-scores', data.teams);
            }
        };
        const code = new URLSearchParams(location.search).get('state');
        if (code !== null) present(code);
        $('viewer-form').addEventListener('submit', event => {
            event.preventDefault();
            const value = $('viewer-code').value.trim();
            let code = value;
            try { code = new URL(value).searchParams.get('state'); } catch { /* A pasted state code works too. */ }
            present(code);
        });
        return;
    }

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const keys = PartyGame.KEYS;
    const memory = new Map();
    const localOnly = new Set();
    const names = [
        'The Wafflers', 'Brain Freeze', 'Sofa Athletes', 'The Snack Pack', 'Loose Marbles', 'The Side-Eyes',
        'Clue Cousins', 'The Giggle Fit', 'The Last Brain Cell', 'Fast & Curious', 'Waffle On', 'Panic & the Disco',
        'The Braai Bunch', 'Mildly Competitive', 'Biscuit Detectives', 'The Gravy Train', 'The Wrong Answers',
        'The Rubber Chickens', 'Guessing for Snacks', 'Nacho Average Team', 'The Hiccup Club', 'The Drama Llamas',
        'Trolley Dash', 'Plot Twist', 'Uneven Odds', 'Clueless by Choice', 'The Squawkers', 'Bea’s Knees'
    ];
    const reactions = [
        'A dramatic rehearsal.', 'One point. One legend.', 'The room is warming up.',
        'Proper game-show material.', 'So close the buzzer got nervous.', 'Clean sweep! Somebody check their pockets.'
    ];
    const labels = { open: 'Unscored', pass: 'Passed', correct: 'Guessed', strike: 'Clue slip' };
    const stored = parse(read(keys.settings), {});
    const preferences = {
        sound: stored?.sound !== false,
        theme: stored?.theme === 'light' ? 'light' : 'dark',
        voice: stored?.voice === true
    };
    const form = $('party-form');
    const replacement = $('replace-dialog');
    const clues = $('clue-tabs');
    const voice = new PartyVoice.Listener(onVoice, message => {
        $('mic-status').hidden = false;
        text('mic-status', message);
    });
    let rawMatch = read(keys.match);
    let match = PartyGame.hydrate(parse(rawMatch));
    let pools;
    let loading = false;
    let deckError = false;
    let clockInterval;
    let lastSecond = PartyGame.SECONDS;
    let animations;
    let pendingStart;

    const tabs = Array.from({ length: 5 }, (_, index) => {
        const button = element('button', 'clue-tab', index + 1);
        button.type = 'button';
        button.addEventListener('click', () => move(now => PartyGame.focus(match, index, now)));
        clues.append(button);
        return button;
    });
    const reviewRows = Array.from({ length: 5 }, (_, index) => {
        const row = element('li', 'review-clue');
        const copy = element('div', '');
        const name = element('strong', '');
        const status = element('small', '');
        copy.append(name, status);
        const toggles = ['correct', 'strike'].map(key => {
            const button = element('button', 'button review-toggle', key === 'correct' ? '✓' : '×');
            button.dataset.status = key;
            button.type = 'button';
            button.addEventListener('click', () => {
                if (adoptUpdate() || !PartyGame.adjust(match, index, key)) return;
                saveMatch();
                renderReview();
            });
            return button;
        });
        row.append(copy, ...toggles);
        $('review-clues').append(row);
        return { name, status, toggles };
    });

    applyPreferences();
    form.elements.target.value = stored?.targetScore ?? PartyGame.DEFAULTS.targetScore;
    form.elements.rounds.value = stored?.maxRounds ?? PartyGame.DEFAULTS.maxRounds;
    $('strict-clues').checked = stored?.strictMode === true;
    const selectedDeck = Object.hasOwn(PartyGame.DECKS, stored?.deck) ? stored.deck : 'mix';
    form.elements.deck.value = selectedDeck;
    form.elements.condition.value = stored?.endCondition === 'rounds' ? 'rounds' : 'score';
    updateFormat();

    function read(key) {
        if (localOnly.has(key)) return memory.get(key) ?? null;
        try { return localStorage.getItem(key); } catch { return memory.get(key) ?? null; }
    }

    function parse(raw, fallback = null) {
        try { return JSON.parse(raw) ?? fallback; } catch { return fallback; }
    }

    function write(key, value) {
        const raw = JSON.stringify(value);
        memory.set(key, raw);
        try {
            localStorage.setItem(key, raw);
            localOnly.delete(key);
        } catch { localOnly.add(key); }
        return raw;
    }

    function saveMatch() {
        rawMatch = write(keys.match, match);
        if (match.status === 'completed') write(keys.history, PartyGame.remember(history(), match));
    }

    function history() {
        const items = parse(read(keys.history), []);
        return Array.isArray(items) ? items.filter(item => item && Array.isArray(item.teams)) : [];
    }

    function adoptUpdate() {
        const latest = read(keys.match);
        if (latest === rawMatch) return false;
        rawMatch = latest;
        match = PartyGame.hydrate(parse(rawMatch));
        if (page.screen === 'home') home();
        else if (page.screen !== 'setup') showMatch();
        return true;
    }

    function show(screen, focusId) {
        const previous = page.screen;
        if (previous === 'play' && screen !== 'play') {
            clearInterval(clockInterval);
            clockInterval = undefined;
            voice.stop();
        }
        if (previous === 'results' && screen !== 'results') PartyShare.stopConfetti();
        page.screen = screen;
        for (const section of document.querySelectorAll('main > .screen')) section.hidden = section.id !== 'screen-' + screen;
        if (previous !== screen) {
            const route = { home: '', setup: 'lobby.php', ready: 'scoreboard.php', play: 'turn.php', review: 'turn.php', results: 'results.php' }[screen];
            if (location.pathname !== GAME + route) window.history.replaceState(null, '', GAME + route);
            window.scrollTo(0, 0);
            if (focusId) $(focusId).focus({ preventScroll: true });
        }
    }

    function home() {
        const button = $('resume-party');
        button.hidden = !match;
        text('resume-party', match?.status === 'completed' ? 'Last match' : 'Resume match');
        show('home', 'new-party');
    }

    function setup(deck) {
        if (deck) form.elements.deck.value = deck;
        if (!$('team-fields').children.length) {
            addTeam({ name: names[0] });
            addTeam({ name: names[1] });
        }
        show('setup', 'setup-title');
    }

    function addTeam(team, focus = false) {
        const container = $('team-fields');
        if (container.children.length >= 6) return;
        const card = $('team-template').content.firstElementChild.cloneNode(true);
        const name = card.querySelector('[data-field="name"]');
        name.value = team?.name ?? randomName();
        card.querySelector('[data-field="first"]').value = team?.players?.[0] ?? '';
        card.querySelector('[data-field="second"]').value = team?.players?.[1] ?? '';
        card.querySelector('.remove-team').addEventListener('click', () => {
            if (container.children.length <= 2) return;
            card.remove();
            updateTeams();
            $('add-team').focus();
        });
        container.append(card);
        updateTeams();
        if (focus) name.focus();
    }

    function updateTeams() {
        const cards = [...$('team-fields').children];
        cards.forEach((card, index) => {
            card.dataset.team = index;
            card.querySelector('.team-label').textContent = 'Team ' + (index + 1);
            const remove = card.querySelector('.remove-team');
            remove.hidden = cards.length <= 2;
            remove.setAttribute('aria-label', 'Remove team ' + (index + 1));
        });
        $('add-team').disabled = cards.length >= 6;
    }

    function randomName(excluded = []) {
        const taken = new Set([...excluded, ...Array.from($('team-fields').querySelectorAll('[data-field="name"]'), input => input.value)]);
        const open = names.filter(name => !taken.has(name));
        return open[Math.floor(Math.random() * open.length)];
    }

    function updateFormat() {
        const rounds = form.elements.condition.value === 'rounds';
        $('target-row').hidden = form.elements.target.disabled = rounds;
        $('rounds-row').hidden = form.elements.rounds.disabled = !rounds;
        text('condition-tip', rounds ? 'Every team plays this many turns. The highest score wins.' :
            'Finish the round when a team reaches the target so every team gets the same number of turns.');
    }

    function newMatch(teams, options) {
        match = PartyGame.create(teams, options);
        saveMatch();
        write(keys.settings, { ...match.settings, ...preferences });
        showMatch();
    }

    function submitSetup(event) {
        event.preventDefault();
        adoptUpdate();
        const teams = [...$('team-fields').children].map((card, index) => {
            const field = key => card.querySelector('[data-field="' + key + '"]').value.trim();
            return { name: field('name') || 'Team ' + (index + 1), players: [field('first') || 'Player 1', field('second') || 'Player 2'] };
        });
        const options = {
            deck: form.elements.deck.value, endCondition: form.elements.condition.value,
            targetScore: form.elements.target.valueAsNumber, maxRounds: form.elements.rounds.valueAsNumber,
            strictMode: $('strict-clues').checked
        };
        if (match?.status === 'active') {
            pendingStart = { teams, options };
            replacement.showModal();
        } else newMatch(teams, options);
    }

    async function loadDeck() {
        if (loading || pools) return;
        loading = true;
        deckError = false;
        deckStatus();
        try {
            const response = await fetch(CLUES);
            if (!response.ok) throw new Error('Deck unavailable');
            pools = PartyGame.decks(await response.json());
        } catch {
            deckError = true;
        } finally {
            loading = false;
            deckStatus();
        }
    }

    function deckStatus() {
        const prepared = Boolean(pools || match?.currentTurn?.phase === 'ready');
        $('start-clock').disabled = !prepared;
        $('retry-deck').hidden = !deckError;
        text('reveal-note', prepared ? 'The clock starts as soon as the first word appears.' :
            deckError ? 'The deck couldn’t load. Reload it to start.' : 'Loading the deck…');
    }

    function showMatch(animate = false) {
        if (!match) { home(); return; }
        if (PartyGame.tick(match, Date.now()) || PartyGame.complete(match, Date.now())) saveMatch();
        const phase = match.currentTurn?.phase;
        if (match.status === 'completed') showResults(animate);
        else if (phase === 'playing') showPlay();
        else if (phase === 'review') {
            renderReview();
            show('review', 'review-title');
        } else showReady();
    }

    function showReady() {
        const { team, index, round, explainer, guesser } = PartyGame.next(match);
        const deck = PartyGame.DECKS[match.settings.deck].name;
        text('round-line', 'Round ' + round + ' · Team ' + (index + 1) + ' of ' + match.teams.length + ' · ' + deck);
        text('ready-title', explainer);
        text('handoff-hint', team.name + ' is up. Keep the screen to yourself until the buzzer.');
        text('explainer-name', explainer);
        text('guesser-name', guesser);
        const format = match.settings.endCondition === 'rounds' ?
            match.settings.maxRounds + (match.settings.maxRounds === 1 ? ' round per team' : ' rounds per team') :
            'Target ' + points(match.settings.targetScore);
        text('match-format', format);
        renderScores('ready-scores', match.teams, team.id);
        const previous = match.turnHistory.at(-1);
        $('last-turn').hidden = !previous;
        if (previous) {
            text('last-points', '+' + previous.correct);
            text('last-turn-text', previous.teamName + ' scored ' + points(previous.correct) + ' last turn.');
        }
        deckStatus();
        show('ready', 'ready-title');
    }

    function startTurn() {
        if (adoptUpdate() || (!pools && match.currentTurn?.phase !== 'ready')) return;
        PartyAudio.wake();
        if (!PartyGame.begin(match, pools, Date.now())) return;
        saveMatch();
        PartyAudio.play('start');
        showPlay();
        if (preferences.voice) voice.start();
    }

    function showPlay() {
        const comingIn = page.screen !== 'play';
        const { team, round } = PartyGame.next(match);
        text('play-team', team.name + ' · Round ' + round);
        renderClue(comingIn);
        show('play', 'clue-word');
        if (comingIn) {
            $('mic-status').hidden = true;
            lastSecond = Math.ceil((match.currentTurn.deadline - Date.now()) / 1000);
            clockInterval = setInterval(updateClock, 65);
        }
        updateClock();
    }

    function updateClock() {
        if (page.screen !== 'play' || match?.currentTurn?.phase !== 'playing') return;
        const now = Date.now();
        if (now >= match.currentTurn.deadline) {
            if (adoptUpdate()) return;
            if (PartyGame.tick(match, now)) {
                saveMatch();
                PartyAudio.play('buzzer');
                navigator.vibrate?.([30, 40, 70]);
                showMatch();
            }
            return;
        }
        const duration = PartyGame.SECONDS * 1000;
        const remaining = Math.min(duration, match.currentTurn.deadline - now);
        const seconds = Math.ceil(remaining / 1000);
        $('clock-face').style.setProperty('--progress', remaining / duration);
        $('clock-face').dataset.urgent = seconds <= 5;
        if (seconds !== lastSecond && seconds <= 5) PartyAudio.play('tick');
        lastSecond = seconds;
        text('timer-seconds', seconds);
    }

    function renderClue(entering = false) {
        const turn = match.currentTurn;
        const focus = turn.focusedIndex;
        const clue = turn.items[focus].text;
        const deck = match.settings.deck;
        const changed = $('clue-word').textContent !== clue;
        text('clue-label', 'Clue ' + (focus + 1) + ' of 5');
        text('clue-word', clue);
        text('clue-suit', PartyGame.DECKS[deck].symbol);
        $('clue-card').dataset.deck = deck;
        if (!reducedMotion.matches && (changed || entering)) {
            animations?.cancel();
            animations = $('clue-card').animate([
                { transform: 'translateY(4px) scale(.977)', opacity: .84 },
                { transform: 'translateY(0) scale(1)', opacity: 1 }
            ], { duration: 145, easing: 'ease-out' });
        }
        tabs.forEach((tab, index) => {
            const item = turn.items[index];
            tab.dataset.status = item.status;
            tab.disabled = item.status === 'correct' || item.status === 'strike';
            tab.setAttribute('aria-pressed', index === focus);
            tab.setAttribute('aria-label', 'Clue ' + (index + 1) + ', ' + labels[item.status]);
            tab.textContent = (index + 1) + (item.status === 'correct' ? ' ✓' : item.status === 'pass' ? ' ·' : item.status === 'strike' ? ' ×' : '');
        });
        text('live-score', turn.items.filter(item => item.status === 'correct').length);
        $('undo-clue').disabled = !turn.actions.length;
    }

    function move(action, sound) {
        if (page.screen !== 'play' || adoptUpdate() || match?.currentTurn?.phase !== 'playing') return;
        const changed = action(Date.now());
        const reviewing = match.currentTurn.phase === 'review';
        if (changed || reviewing) saveMatch();
        if (reviewing) {
            PartyAudio.play(match.currentTurn.reason === 'time' ? 'buzzer' : changed && sound ? sound : 'pass');
            showMatch();
        } else if (changed) {
            if (sound) PartyAudio.play(sound);
            renderClue();
        }
    }

    function onVoice(transcript) {
        if (page.screen !== 'play' || match?.currentTurn?.phase !== 'playing') return;
        const turn = match.currentTurn;
        const result = PartyVoice.interpret(transcript, turn.items[turn.focusedIndex].text, match.settings.strictMode);
        if ('index' in result) move(now => PartyGame.focus(match, result.index, now));
        else if (result.heard) move(now => PartyGame.heard(match, now));
    }

    function renderReview() {
        const turn = match.currentTurn;
        const tally = turn.items.filter(item => item.status === 'correct').length;
        text('review-team', PartyGame.next(match).team.name + ' · Turn review');
        const sweep = turn.reason === 'complete' && tally === 5;
        text('review-title', turn.reason === 'time' ? 'Time’s up!' : sweep ? 'Clean sweep!' : 'That’s a wrap!');
        text('review-reaction', sweep ? 'Somebody check their pockets.' : reactions[tally]);
        text('round-score', tally + ' / 5');
        text('review-announcer', points(tally) + ' for this turn');
        const bank = $('bank-turn');
        bank.firstChild.nodeValue = 'Bank ' + points(tally) + ' ';
        turn.items.forEach((item, index) => {
            const { name, status, toggles } = reviewRows[index];
            name.textContent = item.text;
            status.textContent = labels[item.status] + (item.heard ? ' · Check mic flag' : '');
            toggles.forEach(button => {
                const correct = button.dataset.status === 'correct';
                button.setAttribute('aria-label', (correct ? 'Guessed: ' : 'Clue slip: ') + item.text);
                button.setAttribute('aria-pressed', item.status === button.dataset.status);
            });
        });
    }

    function showResults(animate) {
        const champions = PartyGame.winners(match.teams);
        const shared = champions.length > 1;
        text('results-title', shared ? 'It’s a tie!' : champions[0].name + ' win!');
        text('winner-copy', shared ? champions.map(team => team.name).join(' and ') + ' share the win. Expect a rematch.' :
            'Bragging rights secured. At least until the next round.');
        text('winning-score', champions[0].score);
        renderScores('final-scores', match.teams);
        const best = PartyGame.bestTurn(match);
        $('best-turn').hidden = !best;
        if (best) {
            text('best-score', best.correct + '/5');
            text('best-summary', 'Best turn · ' + best.explainer + ' for ' + best.teamName);
        }
        text('card-status', '');
        show('results', 'results-title');
        if (animate) {
            PartyShare.celebrate($('party-confetti'));
            PartyAudio.play('win');
        }
    }

    function openHistory() {
        const rows = history().map(item => {
            const row = element('li', 'history-entry');
            const leaders = Array.isArray(item.winners) ? item.winners : [];
            const time = new Date(item.date);
            row.append(element('strong', '', leaders.length > 1 ? 'Tie · ' + leaders.join(' & ') : (leaders[0] || 'Finished match')),
                element('span', 'small muted', item.teams.map(team => team.name + ' ' + team.score).join(' · ')));
            if (Number.isFinite(time.getTime())) row.append(element('span', 'small muted', time.toLocaleDateString()));
            return row;
        });
        $('history-list').replaceChildren(...(rows.length ? rows : [element('li', 'history-entry', 'Play a match to start your history.')]));
        $('history-dialog').showModal();
    }

    function shareScores() {
        if (!match) return;
        const link = new URL(GAME + 'view.php', location.origin);
        link.searchParams.set('state', PartyGame.snapshot(match));
        $('share-link').value = link.href;
        $('share-qr').hidden = !PartyShare.qr($('share-qr'), link.href);
        text('share-status', '');
        $('share-dialog').showModal();
    }

    function applyPreferences() {
        page.theme = preferences.theme;
        PartyAudio.setEnabled(preferences.sound);
        $('setting-sound').checked = preferences.sound;
        $('setting-theme').checked = preferences.theme === 'light';
        $('setting-voice').disabled = !PartyVoice.available;
        $('setting-voice').checked = PartyVoice.available && preferences.voice;
        if (!PartyVoice.available) text('voice-help', 'Voice commands are unavailable in this browser. Tap the clue buttons to play.');
    }

    $('party-home').addEventListener('click', event => { event.preventDefault(); home(); });
    $('new-party').addEventListener('click', () => setup());
    $('resume-party').addEventListener('click', () => showMatch());
    for (const button of document.querySelectorAll('[data-deck-link]')) {
        button.addEventListener('click', () => setup(button.dataset.deckLink));
    }
    $('add-team').addEventListener('click', () => addTeam(null, true));
    $('shuffle-names').addEventListener('click', () => {
        const assigned = [];
        for (const input of $('team-fields').querySelectorAll('[data-field="name"]')) {
            input.value = randomName(assigned);
            assigned.push(input.value);
        }
    });
    for (const input of form.elements.condition) input.addEventListener('change', updateFormat);
    form.addEventListener('submit', submitSetup);
    $('replace-match').addEventListener('click', () => {
        const requested = pendingStart;
        replacement.close();
        if (requested) newMatch(requested.teams, requested.options);
    });
    replacement.addEventListener('close', () => { pendingStart = undefined; });
    $('start-clock').addEventListener('click', startTurn);
    $('retry-deck').addEventListener('click', loadDeck);
    $('pass-clue').addEventListener('click', () => move(now => PartyGame.mark(match, 'pass', now), 'pass'));
    $('correct-clue').addEventListener('click', () => move(now => PartyGame.mark(match, 'correct', now), 'correct'));
    $('undo-clue').addEventListener('click', () => move(now => PartyGame.undo(match, now), 'undo'));
    $('finish-turn').addEventListener('click', () => move(now => PartyGame.finish(match, now), 'pass'));
    $('bank-turn').addEventListener('click', () => {
        if (adoptUpdate() || !PartyGame.bank(match, Date.now())) return;
        PartyAudio.wake();
        saveMatch();
        showMatch(match.status === 'completed');
    });
    $('rematch').addEventListener('click', () => {
        if (match?.status === 'completed') newMatch(match.teams, match.settings);
    });
    $('open-rules').addEventListener('click', () => $('rules-dialog').showModal());
    $('open-settings').addEventListener('click', () => $('settings-dialog').showModal());
    $('open-history').addEventListener('click', openHistory);
    $('ready-share').addEventListener('click', shareScores);
    $('final-share').addEventListener('click', shareScores);
    $('settings-dialog').addEventListener('change', () => {
        preferences.sound = $('setting-sound').checked;
        preferences.theme = $('setting-theme').checked ? 'light' : 'dark';
        const wasListening = preferences.voice;
        preferences.voice = $('setting-voice').checked;
        applyPreferences();
        write(keys.settings, { ...parse(read(keys.settings), {}), ...preferences });
        if (preferences.sound) PartyAudio.wake();
        if (page.screen !== 'play' || wasListening === preferences.voice) return;
        if (preferences.voice) voice.start();
        else { voice.stop(); $('mic-status').hidden = true; }
    });
    $('copy-scores').addEventListener('click', async () => {
        const field = $('share-link');
        try {
            await navigator.clipboard.writeText(field.value);
            text('share-status', 'Score link copied.');
        } catch {
            field.focus();
            field.select();
            text('share-status', 'Copy the selected score link.');
        }
    });
    $('share-card').addEventListener('click', async () => {
        const button = $('share-card');
        button.disabled = true;
        try { text('card-status', await PartyShare.share(match)); }
        catch { text('card-status', 'The results image couldn’t be shared.'); }
        finally { button.disabled = false; }
    });
    window.addEventListener('storage', event => {
        if (event.key === keys.match) adoptUpdate();
    });
    document.addEventListener('visibilitychange', () => {
        if (page.screen !== 'play') return;
        if (document.hidden) voice.stop();
        else updateClock();
    });
    document.addEventListener('keydown', event => {
        if (page.screen !== 'play' || event.repeat || event.altKey || event.metaKey || event.ctrlKey ||
            document.querySelector('dialog[open]') || event.target.closest('input, select, textarea, a')) return;
        const key = event.key.toLowerCase();
        if (key === 'arrowright' || (key === ' ' && !event.target.closest('button'))) {
            event.preventDefault();
            move(now => PartyGame.mark(match, 'correct', now), 'correct');
        } else if (key === 'arrowleft') {
            event.preventDefault();
            move(now => PartyGame.mark(match, 'pass', now), 'pass');
        } else if (key === 'u') {
            event.preventDefault();
            move(now => PartyGame.undo(match, now), 'undo');
        } else if (/^[1-5]$/.test(key)) {
            event.preventDefault();
            move(now => PartyGame.focus(match, Number(key) - 1, now));
        }
    });

    if (match && JSON.stringify(match) !== rawMatch) saveMatch();
    let entry = page.entry;
    if (page.offline === 'true') {
        const route = location.pathname.slice(GAME.length);
        entry = ({ 'lobby.php': 'setup', 'turn.php': 'match', 'scoreboard.php': 'match', 'results.php': 'results' })[route] ?? 'home';
    }
    if (entry === 'setup') setup();
    else if (entry !== 'home' && match) showMatch();
    else home();
    loadDeck();
    if ('serviceWorker' in navigator && page.offline !== 'true') {
        navigator.serviceWorker.register(GAME + 'sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
})();
