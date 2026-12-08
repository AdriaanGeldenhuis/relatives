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
        const response = await fetch(url, options);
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

    function setTask(csrf, event, item, done) {
        return request(csrf, 'set_task', {
            event_id: event.id, line: item.line, text: item.raw, checked: done ? '1' : '0'
        });
    }

    return {
        today, shiftDate, onDay, timeOnDay, request, broadcast, eventSignal, noteSignal,
        notesOf, checklist, composeNotes, setTask, reloadHint, missingEditor, missingViewer
    };
})();
