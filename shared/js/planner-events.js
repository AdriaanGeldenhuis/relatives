'use strict';

window.RelativesPlanner = (() => {
    const timeZone = 'Africa/Johannesburg';
    const zoneClock = new Intl.DateTimeFormat('en-GB', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const eventSignal = 'relatives.planner.events';
    const noteSignal = 'relatives.planner.notes';
    // Same syntax as Notes checklists and schedule/planner.php: "- [ ] step" and "- [x] done step".
    const taskPattern = /^([ \t]*[-*][ \t]+\[)([ xX]?)(\](?:[ \t]+(.*))?)$/u;

    function notesOf(event) {
        return String(event?.notes ?? event?.description ?? '');
    }

    function checklist(notes) {
        const text = [];
        const items = [];
        String(notes ?? '').replace(/\r\n?/g, '\n').split('\n').forEach((line, index) => {
            const match = taskPattern.exec(line);
            if (!match) {
                text.push(line);
                return;
            }
            const raw = match[4] ?? '';
            const label = raw.trim();
            if (label) items.push({ line: index, text: label, raw, done: /x/i.test(match[2]) });
        });
        return { text: text.join('\n').trim(), items, done: items.filter(item => item.done).length, total: items.length };
    }

    function composeNotes(text, items) {
        const steps = items.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}`).join('\n');
        return [String(text ?? '').replace(/\r\n?/g, '\n').trim(), steps].filter(Boolean).join('\n\n');
    }

    function today() {
        const parts = Object.fromEntries(zoneClock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
        return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
    }

    function shiftDate(date, days) {
        const midday = new Date(date + 'T12:00:00Z');
        midday.setUTCDate(midday.getUTCDate() + days);
        return midday.toISOString().slice(0, 10);
    }

    function onDay(event, date) {
        return event.starts_at < shiftDate(date, 1)
            && (event.starts_at.slice(0, 10) >= date || (event.ends_at || '') > date + ' 00:00:00');
    }

    function timeOnDay(event, date) {
        if (event.all_day) return 'All day';
        const starts = event.starts_at;
        const ends = event.ends_at;
        const start = starts.slice(0, 10) < date ? '00:00' : starts.slice(11, 16);
        if (!ends || ends <= starts) return start;
        const end = ends.slice(0, 10) > date ? '24:00' : ends.slice(11, 16);
        return start + '–' + end;
    }

    function broadcast(key) {
        try {
            localStorage.setItem(key, Date.now() + ':' + Math.random());
        } catch {
            // Other views can still refresh when reopened.
        }
    }

    // Fetch with a time limit, so a stalled mobile connection never leaves a button waiting forever,
    // and with messages a person can act on instead of the browser's "Failed to fetch".
    async function plannerFetch(url, options = {}, { write = false } = {}) {
        const controller = new AbortController();
        const outer = options.signal;
        const abort = () => controller.abort();
        if (outer?.aborted) controller.abort();
        outer?.addEventListener('abort', abort, { once: true });
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, 25000);
        try {
            return await fetch(url, { ...options, signal: controller.signal });
        } catch (error) {
            if (timedOut) {
                throw new Error(write ? 'The server took too long to answer. Reload to check whether your change was saved.'
                    : 'The server took too long to answer. Try again.');
            }
            if (error.name === 'AbortError') throw error;
            throw new Error(navigator.onLine === false ? 'You are offline. Check your connection and try again.'
                : 'Could not reach the server. Check your connection and try again.');
        } finally {
            clearTimeout(timer);
            outer?.removeEventListener('abort', abort);
        }
    }

    async function request(csrf, action, values = {}, method = 'POST') {
        const payload = values instanceof FormData ? values : new URLSearchParams(values);
        payload.set('action', action);
        let url = '/schedule/api/events.php';
        const options = { method };
        if (method === 'GET') {
            url += '?' + payload;
        } else {
            payload.set('csrf_token', csrf);
            options.body = payload;
        }
        const response = await plannerFetch(url, options, { write: method !== 'GET' });
        if (response.status === 401) throw new Error('Your session expired. Sign in again before saving.');
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.success) {
            const error = new Error(result?.message || result?.error || 'Could not reach the server. Try again.');
            error.status = response.status;
            throw error;
        }
        if (method !== 'GET') {
            if (!['link_note', 'unlink_note'].includes(action)) broadcast(eventSignal);
            if (result.note_linked || ['link_note', 'unlink_note'].includes(action)) broadcast(noteSignal);
        }
        return result;
    }

    // Stand-ins for /shared/js/event-editor.js and /shared/js/event-view.js when the browser could not
    // load one of them, so the rest of the page keeps working and says what to do.
    const reloadHint = 'Part of this page did not load. Reload the page and try again.';

    function missingEditor(addUrl = () => null) {
        return {
            open(event) {
                // Adding still works on the plain form page; editing needs the editor script.
                const url = event ? null : addUrl();
                if (url) location.assign(url);
                return false;
            }
        };
    }

    function missingViewer(notify) {
        return {
            open() {
                notify(reloadHint, 'error');
                return true;
            },
            refresh() {},
            close() {},
            reloadLinkedNotes() {},
            isOpen: false,
            openedId: null
        };
    }

    // ── Dialogs: closing by backdrop, by request, and with the phone's back button ──
    let pressTarget = null;
    document.addEventListener('pointerdown', event => { pressTarget = event.target; }, true);

    // A click on a dialog's backdrop closes it only when the press began there too,
    // so selecting text and letting go outside the dialog keeps it open.
    function backdropClick(event, dialog) {
        return event.target === dialog && pressTarget === dialog;
    }

    // Asks a dialog to close. It stays open while saving, or when a listener cancels
    // "relatives:close-request" (for example to keep unsaved changes).
    function requestClose(dialog) {
        if (!dialog.open) return true;
        if (dialog.dataset.saving === '1') return false;
        if (!dialog.dispatchEvent(new Event('relatives:close-request', { cancelable: true }))) return false;
        dialog.close();
        return true;
    }

    let settleHistory = callback => callback();

    // Runs after the history entry of a dialog that just closed has been left.
    function afterDialogHistory(callback) {
        settleHistory(callback);
    }

    // Android's back button and the back gesture go back in the page history. While planner dialogs
    // are open, each holds a history entry, so back closes the top dialog instead of leaving the page.
    // Call before the page adds its own popstate listener.
    function backClosesDialogs() {
        if (settleHistory !== afterDialogHistory.idle) return;
        const held = [];
        const settled = [];
        let pendingBacks = 0;
        let tokens = 0;
        const marker = () => history.state?.relativesDialog ?? null;
        const isStale = () => marker() !== null && !held.some(dialog => dialog.dataset.historyToken === marker());
        const goBack = () => {
            pendingBacks++;
            history.back();
        };
        settleHistory = callback => {
            if (pendingBacks) settled.push(callback);
            else callback();
        };

        function hold(dialog) {
            const token = String(++tokens);
            dialog.dataset.historyToken = token;
            held.push(dialog);
            settleHistory(() => {
                if (dialog.open && dialog.dataset.historyToken === token) {
                    history.pushState({ relativesDialog: token }, '', location.href);
                }
            });
        }

        function release(dialog) {
            held.splice(held.indexOf(dialog), 1);
            const token = dialog.dataset.historyToken;
            delete dialog.dataset.historyToken;
            if (dialog.dataset.closedByBack) {
                delete dialog.dataset.closedByBack;
                return;
            }
            // Closed on screen: leave its history entry when that entry is the current one.
            settleHistory(() => {
                if (marker() === token) goBack();
            });
        }

        const watch = dialog => {
            const holding = held.includes(dialog);
            if (dialog.open && !holding) hold(dialog);
            else if (!dialog.open && holding) release(dialog);
        };
        new MutationObserver(records => {
            for (const { target } of records) {
                if (target instanceof HTMLDialogElement && target.classList.contains('planner-modal')) watch(target);
            }
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
        document.querySelectorAll('dialog.planner-modal[open]').forEach(watch);

        window.addEventListener('popstate', event => {
            if (pendingBacks) {
                // Our own step back after a dialog closed on screen.
                event.stopImmediatePropagation();
                pendingBacks--;
                if (pendingBacks) return;
                if (isStale()) {
                    goBack();
                    return;
                }
                settled.splice(0).forEach(callback => callback());
                return;
            }
            const top = held.at(-1);
            if (top && marker() !== top.dataset.historyToken) {
                // Back was pressed: close the top dialog, or keep it and its entry when it may not close.
                event.stopImmediatePropagation();
                top.dataset.closedByBack = '1';
                if (!requestClose(top)) {
                    delete top.dataset.closedByBack;
                    history.pushState({ relativesDialog: top.dataset.historyToken }, '', location.href);
                }
            } else if (isStale()) {
                // The entry of a dialog that is gone: step past it.
                event.stopImmediatePropagation();
                goBack();
            }
        });
    }
    afterDialogHistory.idle = settleHistory;

    function setTask(csrf, event, item, done) {
        return request(csrf, 'set_task', {
            event_id: event.id, line: item.line, text: item.raw, checked: done ? '1' : '0'
        });
    }

    return {
        today, shiftDate, onDay, timeOnDay, request, broadcast, eventSignal, noteSignal, fetch: plannerFetch,
        notesOf, checklist, composeNotes, setTask, reloadHint, missingEditor, missingViewer,
        backdropClick, requestClose, backClosesDialogs, afterDialogHistory
    };
})();
