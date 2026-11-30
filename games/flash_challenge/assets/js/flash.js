(() => {
    const byId = id => document.getElementById(id);
    const page = document.body.dataset;
    const token = document.querySelector('meta[name="flash-token"]').content;
    const dayKey = 'flash_v2_round_' + page.account;
    const bestKey = 'flash_v2_practice_best';
    const memory = new Map();
    const theme = read('flash_theme') === 'light' ? 'light' : 'dark';
    const preferences = { theme, sound: read('flash_v2_sound') !== false };
    const answer = byId('answer');
    const defaultAnswerNote = 'Your draft is submitted when the clock hits zero.';
    const modes = { daily: 'Ranked daily', practice: 'Practice' };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const rankControls = [...document.querySelectorAll('[data-ranks]')];
    let daily, live, result, pending;
    let loading = false;
    let starting = false;
    let submitting = false;
    let interval, lastSecond, resetAt;
    let rankData, rankMode = 'solo';
    let practiceOrder = [];

    function read(key) {
        if (memory.has(key)) return memory.get(key);
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    }

    function write(key, value) {
        memory.set(key, value);
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The current tab can keep playing. */ }
    }

    function text(id, value) {
        const node = byId(id);
        if (node.textContent !== String(value)) node.textContent = value;
    }

    function element(tag, className, label) {
        const node = document.createElement(tag);
        node.className = className;
        if (label !== undefined) node.textContent = label;
        return node;
    }

    function applyPreferences() {
        page.theme = preferences.theme;
        byId('setting-theme').checked = preferences.theme === 'light';
        byId('setting-sound').checked = preferences.sound;
    }

    function effect(name, vibration = 0) {
        if (!preferences.sound) return;
        FlashSound.play(name);
        if (vibration) navigator.vibrate?.(vibration);
    }

    function show(view) {
        const changing = page.view !== view;
        page.view = view;
        for (const scene of document.querySelectorAll('.flash-screen')) scene.hidden = scene.id !== 'screen-' + view;
        byId('lobby-link').disabled = view === 'round';
        byId('open-ranks').disabled = view === 'round';
        byId('open-history').disabled = view === 'round';
        if (!changing) return;
        window.scrollTo(0, 0);
        const titles = { lobby: 'flash-title', round: 'question', pending: 'pending-title', result: 'result-title' };
        byId(titles[view]).focus({ preventScroll: true });
    }

    async function request(endpoint, data) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 13000);
        try {
            const headers = { Accept: 'application/json' };
            const options = { headers, credentials: 'same-origin', cache: 'no-store', signal: controller.signal };
            if (data !== undefined) {
                headers['Content-Type'] = 'application/json';
                headers['X-CSRF-Token'] = token;
                options.method = 'POST';
                options.body = JSON.stringify(data);
            }
            const response = await fetch('/api/games/flash/' + endpoint, options);
            const body = await response.json().catch(() => ({}));
            if (!response.ok || !body.success) {
                throw Object.assign(new Error(body.error || 'Flash Challenge couldn’t connect.'), { status: response.status, code: body.code });
            }
            return body;
        } finally {
            clearTimeout(timeout);
        }
    }

    function updateLobby(message) {
        const unavailable = !token || !navigator.onLine;
        byId('start-daily').disabled = !daily || unavailable || loading || starting || submitting;
        byId('start-practice').disabled = starting || submitting;
        text('daily-action', daily?.attempt ? 'See today’s result' : daily?.round ? 'Resume ranked round' : 'Start today’s challenge');
        byId('reload-daily').hidden = loading || !navigator.onLine || Boolean(daily && !message && !unavailable);
        const best = read(bestKey);
        text('practice-best', Number.isInteger(best) ? best + ' points' : '—');
        if (message) text('daily-status', message);
        else if (!navigator.onLine) text('daily-status', 'Practice works offline. Reconnect for ranked play.');
        else if (!token) text('daily-status', 'Reload to reconnect to ranked play.');
        else if (loading || !daily) text('daily-status', 'Checking today’s question…');
        else if (daily) text('daily-status', daily.attempt ? 'Today’s ranked result is saved.' : 'One ranked attempt today. Practice works offline.');
        if (!daily) return;
        text('daily-category', daily.challenge.category || 'General');
        text('daily-date', FlashModel.dateLabel(daily.challenge.challenge_date));
        const streak = daily.user_status?.user_streak || 0;
        text('lobby-streak', streak + (streak === 1 ? ' day' : ' days'));
        const family = daily.family_status;
        text('family-count', family?.total_members ? family.members_played + ' of ' + family.total_members + ' family members played' : '');
    }

    function rememberDay(data) {
        daily = data.current_date === data.challenge.challenge_date ? data : null;
        resetAt = Date.now() + data.next_daily_ms - data.server_now_ms;
        updateLobby();
    }

    async function loadDaily(open = false) {
        if (loading) return;
        if (!token || !navigator.onLine) {
            updateLobby();
            return;
        }
        loading = true;
        updateLobby();
        try {
            const data = await request('get_daily.php');
            loading = false;
            rememberDay(data);
            if (open && page.view === 'lobby') resumeDaily(data);
        } catch (error) {
            loading = false;
            updateLobby(error.status === 401 ? 'Sign in again to see the ranked question.' : 'Today’s question is unavailable. Practice is ready.');
        }
    }

    function resumeDaily(data) {
        const date = data.challenge.challenge_date;
        const saved = read(dayKey);
        const matches = saved?.date === date && saved.started === data.round?.started_ms;
        if (data.attempt) {
            if (saved?.date === date) write(dayKey, null);
            showResult('daily', data.challenge, data.attempt, data.ranks);
        } else if (data.round) {
            if (data.round.locked || matches && saved.committed) {
                pending = { date, started: data.round.started_ms, answer: matches ? saved.answer : '' };
                sendPending();
            } else {
                const deadline = Date.now() + data.round.deadline_ms - data.server_now_ms;
                beginRound(new FlashModel.Round(data.challenge, 'daily', deadline, matches ? saved.answer : ''), data.round.started_ms);
            }
        }
    }

    async function startDaily() {
        if (!daily || starting || submitting) return;
        if (preferences.sound) FlashSound.wake();
        if (daily.attempt && Date.now() < resetAt) { resumeDaily(daily); return; }
        if (Date.now() >= resetAt) {
            await loadDaily(false);
            if (!daily || Date.now() >= resetAt) return;
            if (daily.attempt) { resumeDaily(daily); return; }
        }
        starting = true;
        updateLobby('Starting ranked round…');
        try {
            const data = await request('start_round.php', {});
            rememberDay(data);
            if (page.view === 'lobby') resumeDaily(data);
        } catch {
            updateLobby('Couldn’t start the round. Check your connection and try again.');
        } finally {
            starting = false;
            byId('start-daily').disabled = !daily || !navigator.onLine || submitting;
            byId('start-practice').disabled = submitting;
        }
    }

    function nextPractice() {
        if (starting || submitting) return;
        if (preferences.sound) FlashSound.wake();
        if (!practiceOrder.length) {
            practiceOrder = [...FlashPractice];
            for (let index = practiceOrder.length - 1; index > 0; index--) {
                const other = Math.floor(Math.random() * (index + 1));
                [practiceOrder[index], practiceOrder[other]] = [practiceOrder[other], practiceOrder[index]];
            }
        }
        beginRound(new FlashModel.Round(practiceOrder.pop(), 'practice', Date.now() + FlashModel.duration));
    }

    function beginRound(round, started) {
        live = round;
        live.started = started;
        const { challenge, kind } = round;
        text('round-mode', modes[kind]);
        text('question-category', challenge.category || 'General');
        const difficulty = Number(challenge.difficulty);
        text('question-difficulty', difficulty ? 'Difficulty ' + difficulty + '/5' : '');
        text('question', challenge.question);
        text('format-hint', challenge.format_hint || '');
        byId('format-hint').hidden = !challenge.format_hint;
        answer.value = round.answer;
        byId('lock-answer').disabled = !round.answer.trim();
        byId('mic').hidden = !FlashVoice.available || !navigator.onLine;
        updateMic('');
        text('seconds', Math.ceil(round.remaining(Date.now()) / 1000));
        lastSecond = null;
        show('round');
        if (matchMedia('(pointer: fine)').matches) answer.focus({ preventScroll: true });
        if (!reduced.matches) byId('question').animate([{ transform: 'translateY(3px)' }, { transform: 'none' }], { duration: 160 });
        if (round.remaining(Date.now()) > 27000) effect('start', 25);
        clearInterval(interval);
        interval = setInterval(tick, 65);
        tick();
    }

    function tick() {
        if (!live || live.closed) return;
        const left = live.remaining(Date.now());
        const s = Math.ceil(left / 1000);
        text('seconds', s);
        byId('clock').style.setProperty('--left', left / FlashModel.duration);
        byId('clock').dataset.urgent = s <= 5;
        if (lastSecond !== s && s > 0 && s <= 5) effect('tick', 20);
        lastSecond = s;
        if (!left) finishRound();
    }

    function updateDraft(value) {
        if (!live?.draft(value, Date.now())) { tick(); return; }
        byId('lock-answer').disabled = !value.trim();
        if (live.kind === 'daily') {
            write(dayKey, { date: live.challenge.challenge_date, started: live.started, answer: live.answer, committed: false });
        }
    }

    function finishRound() {
        const completed = live?.finish(Date.now());
        if (!completed) return;
        clearInterval(interval);
        FlashVoice.stop();
        const { challenge, kind, started } = live;
        if (kind === 'practice') {
            const grade = FlashModel.practiceGrade(challenge, completed.answer, completed.elapsed);
            const best = read(bestKey) || 0;
            grade.is_personal_best = grade.score > best;
            if (grade.is_personal_best) write(bestKey, grade.score);
            showResult(kind, challenge, grade, null, true);
            return;
        }
        if (completed.elapsed >= FlashModel.duration) effect('end', 35);
        pending = { date: challenge.challenge_date, started, answer: completed.answer };
        write(dayKey, { ...pending, committed: true });
        sendPending();
    }

    function pendingView(title, message, retry = false, login = false) {
        text('pending-title', title);
        text('pending-message', message);
        byId('retry-submit').hidden = !retry;
        byId('pending-lobby').hidden = !retry && !login;
        byId('sign-in-again').hidden = !login;
        show('pending');
    }

    async function sendPending() {
        if (!pending || submitting) return;
        const submission = pending;
        submitting = true;
        pendingView('Checking your answer…', 'Your ranked round is finished.');
        try {
            const data = await request('submit_attempt.php', { challenge_date: submission.date, answer_text: submission.answer });
            pending = null;
            write(dayKey, null);
            rememberDay(data);
            showResult('daily', data.challenge, data.attempt, data.ranks, true);
        } catch (error) {
            if (error.code === 'clock_running') {
                write(dayKey, { ...submission, committed: false });
                pending = null;
                show('lobby');
                await loadDaily(true);
            } else if (error.code === 'round_required' || error.status === 400) {
                pending = null;
                write(dayKey, null);
                pendingView('Round unavailable', error.message, false, false);
                byId('pending-lobby').hidden = false;
            } else if (error.status === 401 || error.status === 403) {
                pendingView('Reconnect to Flash', 'Sign in again to check your ranked result.', false, true);
            } else {
                pendingView('Check your connection', 'Your draft is saved on this device. Reconnect to check what reached the game.', true);
            }
        } finally {
            submitting = false;
            updateLobby();
        }
    }

    function updateMic(status) {
        const active = FlashVoice.active();
        byId('mic').setAttribute('aria-pressed', String(active));
        text('mic', active ? 'Stop mic' : 'Use mic');
        text('answer-status', status || defaultAnswerNote);
    }

    function showResult(kind, challenge, attempt, ranks, sound = false) {
        if (!attempt) return;
        const label = kind === 'daily' ? 'Ranked daily · ' + FlashModel.dateLabel(challenge.challenge_date) : 'Practice round';
        result = { attempt, label };
        text('result-mode', label);
        byId('result-scorecard').dataset.verdict = attempt.verdict;
        const titles = { correct: 'Correct!', partial: 'Close!', incorrect: 'Not quite.' };
        text('result-title', attempt.timed_out ? 'Time’s up!' : titles[attempt.verdict] || 'Round finished');
        text('score-total', attempt.score);
        text('result-reason', attempt.reason || '');
        text('score-base', attempt.base_score);
        text('score-bonus', '+' + attempt.speed_bonus);
        text('score-time', FlashModel.times(attempt.answered_in_ms));
        byId('result-best').hidden = !attempt.is_personal_best;
        text('result-best', kind === 'daily' ? 'New personal best' : 'New practice best');
        text('result-category', challenge.category || 'General');
        text('result-question', challenge.question);
        text('your-answer', attempt.answer_text || 'No answer');
        const variants = [...new Map((attempt.correct_answers || []).map(word => [String(word).toLowerCase(), word])).values()];
        text('accepted-answer', variants.slice(0, 3).join(' · ') || '—');
        const labels = [];
        if (ranks?.family_today_rank) labels.push('Family rank #' + ranks.family_today_rank);
        if (ranks?.global_today_rank) labels.push('Global rank #' + ranks.global_today_rank);
        byId('result-ranks').hidden = !labels.length;
        text('result-ranks', labels.join(' · '));
        byId('practice-again').hidden = kind === 'daily';
        byId('result-share').hidden = kind !== 'daily';
        byId('result-rank-button').hidden = kind !== 'daily';
        byId('next-daily').hidden = kind !== 'daily';
        if (sound) effect(attempt.verdict === 'correct' ? 'correct' : attempt.verdict === 'partial' ? 'close' : 'end', 35);
        show('result');
        updateReset();
    }

    function updateReset() {
        if (page.view !== 'result' || byId('next-daily').hidden || !resetAt) return;
        const remaining = Math.max(0, Math.ceil((resetAt - Date.now()) / 1000));
        const parts = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60];
        text('next-daily', remaining ? 'Next daily in ' + parts.map(value => String(value).padStart(2, '0')).join(':') :
            'The next daily is ready in the lobby.');
    }

    function toLobby() {
        if (page.view === 'round' || submitting) return;
        show('lobby');
        updateLobby();
        if (!daily || resetAt && Date.now() >= resetAt) loadDaily();
    }

    async function openRanks() {
        byId('ranks-dialog').showModal();
        byId('ranks-content').replaceChildren();
        rankData = null;
        text('ranks-status', 'Loading rankings…');
        try {
            rankData = await request('leaderboard.php');
            renderRanks();
        } catch {
            text('ranks-status', 'Rankings are available when you’re connected and signed in.');
        }
    }

    function renderRanks() {
        for (const control of rankControls) control.setAttribute('aria-pressed', String(control.dataset.ranks === rankMode));
        if (!rankData) return;
        const content = byId('ranks-content');
        text('ranks-status', FlashModel.dateLabel(rankData.challenge_date));
        if (rankMode === 'solo') {
            const { today, personal_best: best } = rankData.solo;
            const stats = element('dl', 'data-metrics');
            for (const [name, value] of [['Today', today?.score], ['Personal best', best?.score],
                ['Streak', best?.streak], ['Accuracy', best ? best.accuracy + '%' : '—']]) {
                const item = element('div', '');
                item.append(element('dt', '', name), element('dd', '', value ?? '—'));
                stats.append(item);
            }
            content.replaceChildren(stats);
            return;
        }
        const data = rankData[rankMode];
        if (!data.today_top.length) {
            content.replaceChildren(element('p', 'muted', 'No scores yet today.'));
            return;
        }
        const list = element('ol', 'data-list');
        for (const row of data.today_top) {
            const item = element('li', 'data-row');
            item.dataset.you = String(row.is_current_user);
            item.append(element('span', 'rank-number', row.rank), element('strong', '', row.display_name),
                element('span', '', row.score + ' pts'));
            list.append(item);
        }
        content.replaceChildren(list);
    }

    async function openHistory() {
        byId('history-dialog').showModal();
        byId('history-calendar').replaceChildren();
        byId('history-results').replaceChildren();
        text('history-status', 'Loading your rounds…');
        try {
            const data = await request('history.php?days=14');
            text('history-status', data.stats.days_played + ' played · ' + data.stats.current_streak + ' day streak');
            for (const day of data.streak_calendar) {
                const item = element('li', '');
                item.dataset.played = String(day.played);
                item.setAttribute('aria-label', FlashModel.dateLabel(day.date) + (day.played ? ', played' : ', unplayed'));
                item.append(element('span', '', day.day_name), element('strong', '', day.day_num));
                byId('history-calendar').append(item);
            }
            for (const round of data.user_results) {
                const item = element('li', 'data-row');
                item.append(element('span', 'rank-number', FlashModel.dateLabel(round.date, { day: 'numeric', month: 'short' })),
                    element('strong', '', round.category || 'Daily trivia'), element('span', '', round.score + ' pts'));
                byId('history-results').append(item);
            }
        } catch {
            text('history-status', 'History is available when you’re connected and signed in.');
        }
    }

    byId('start-daily').addEventListener('click', startDaily);
    for (const button of ['start-practice', 'practice-again']) byId(button).addEventListener('click', nextPractice);
    for (const button of ['lobby-link', 'result-home', 'pending-lobby']) byId(button).addEventListener('click', toLobby);
    byId('reload-daily').addEventListener('click', () => token ? loadDaily(true) : location.reload());
    byId('retry-submit').addEventListener('click', sendPending);
    for (const button of ['open-ranks', 'result-rank-button']) byId(button).addEventListener('click', openRanks);
    byId('open-history').addEventListener('click', openHistory);
    for (const control of rankControls) control.addEventListener('click', () => { rankMode = control.dataset.ranks; renderRanks(); });
    byId('open-options').addEventListener('click', () => byId('options-dialog').showModal());
    byId('options-dialog').addEventListener('change', () => {
        preferences.theme = byId('setting-theme').checked ? 'light' : 'dark';
        preferences.sound = byId('setting-sound').checked;
        applyPreferences();
        write('flash_theme', preferences.theme);
        write('flash_v2_sound', preferences.sound);
        if (preferences.sound) FlashSound.wake();
    });
    answer.addEventListener('input', () => {
        if (FlashVoice.active()) { FlashVoice.stop(); updateMic(''); }
        updateDraft(answer.value);
    });
    byId('answer-form').addEventListener('submit', event => {
        event.preventDefault();
        if (live?.answer.trim()) finishRound();
    });
    byId('mic').addEventListener('click', () => {
        if (!live || live.closed || !live.remaining(Date.now())) return;
        if (FlashVoice.active()) { FlashVoice.stop(); updateMic(''); return; }
        FlashVoice.start(spoken => {
            const value = spoken.trim().slice(0, 200);
            updateDraft(value);
            if (!live.closed) answer.value = value;
        }, updateMic);
    });
    byId('result-share').addEventListener('click', () => {
        if (!result) return;
        FlashShare.draw(byId('share-canvas'), result);
        text('share-status', '');
        byId('share-dialog').showModal();
    });
    byId('download-score').addEventListener('click', async () => {
        const saved = await FlashShare.save(byId('share-canvas'));
        text('share-status', saved ? 'Score image saved.' : 'Couldn’t save the image.');
    });
    byId('copy-score').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText('Flash Challenge · ' + result.label + ' · ' + result.attempt.score +
                '/120 points\nhttps://www.relatives.co.za/games/flash_challenge/');
            text('share-status', 'Score copied.');
        } catch { text('share-status', 'Clipboard unavailable. You can save the score image.'); }
    });
    window.addEventListener('online', () => {
        if (pending && page.view === 'pending') sendPending();
        else if (page.view === 'lobby') loadDaily(true);
        else if (page.view === 'round') byId('mic').hidden = !FlashVoice.available;
    });
    window.addEventListener('offline', () => {
        updateLobby();
        FlashVoice.stop();
        updateMic('');
        byId('mic').hidden = true;
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && FlashVoice.active()) { FlashVoice.stop(); updateMic(''); }
        if (!document.hidden) { tick(); updateReset(); }
    });
    setInterval(updateReset, 500);
    applyPreferences();
    updateLobby();
    loadDaily(true);
    if ('serviceWorker' in navigator && page.offline !== 'true') {
        navigator.serviceWorker.register('/games/flash_challenge/sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
})();
