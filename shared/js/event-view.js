'use strict';

// Shared event view for Schedule and Calendar. Markup: /shared/components/event-view.php.
(() => {
    const planner = window.RelativesPlanner;
    const lookup = id => document.getElementById(id);
    const dateText = new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const shortDate = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const dateValue = date => new Date(date + 'T12:00:00Z');
    const repeats = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };
    const priorities = { low: 'Low', high: 'High', urgent: 'Urgent' };
    const statuses = { done: 'Completed', in_progress: 'In progress' };

    /**
     * @param {object} options
     * @param {object} options.types       Event types from scheduleTypes().
     * @param {Function} options.api       (action, values, method) => Promise, the page's schedule API call.
     * @param {Function} options.findEvent id => the page's current copy of the event, or undefined.
     * @param {object} options.editor      The shared event editor (createEditor).
     * @param {string} options.surface     'schedule' or 'calendar': where this view lives.
     * @param {Function} options.onChanged Reloads the page's events; the page then calls refresh().
     * @param {Function} [options.notify]  Shows a page message after the view has closed.
     * @param {object} [options.focus]     Schedule focus timer: { canStart(event), isMine(event), start(event), resume() }.
     * @param {Function} [options.onClose] Runs after the view closes, with the closed event's id.
     */
    function createViewer({ types, api, findEvent, editor, surface, onChanged, notify = () => {}, focus = null, onClose = () => {} }) {
        const dialog = lookup('eventViewer');
        const list = lookup('eventViewerChecklistItems');
        const linkForm = lookup('eventViewerLinkForm');
        const pendingTicks = new Map();
        let opened = null;
        let busy = false;
        let relatedRequest = 0;

        const tickKey = (event, item) => `${event.id}:${item.line}:${item.raw}`;
        const runningFocus = event => Boolean(Number(event.focus_mode)) && event.status === 'in_progress';

        function setNotice(message) {
            const notice = lookup('eventViewerNotice');
            notice.textContent = message;
            notice.hidden = !message;
        }

        function chip(text, className) {
            const element = document.createElement('span');
            element.className = className;
            element.textContent = text;
            return element;
        }

        function renderDetails(event, date) {
            const startDate = event.starts_at.slice(0, 10);
            let lastDate = event.ends_at?.slice(0, 10) || startDate;
            if (lastDate > startDate && event.ends_at.endsWith('00:00:00')) lastDate = planner.shiftDate(lastDate, -1);
            const fields = [
                ['When', `${dateText.format(dateValue(date))} · ${planner.timeOnDay(event, date)}`],
                ['Started', startDate < date ? shortDate.format(dateValue(startDate)) : ''],
                ['Until', lastDate > date ? shortDate.format(dateValue(lastDate)) : ''],
                ['Assigned to', event.assigned_to_name],
                ['Location', event.location],
                ['Reminder', Number(event.reminder_minutes) ? `${event.reminder_minutes} minutes before` : ''],
                ['Repeats', repeats[event.repeat_rule] || event.repeat_rule],
                ['Focus rating', Number(event.productivity_rating) ? `${event.productivity_rating} out of 5` : ''],
                ['Added by', event.added_by_name]
            ];
            lookup('eventViewerDetails').replaceChildren(...fields.filter(([, value]) => value).flatMap(([name, value]) => {
                const term = document.createElement('dt');
                const detail = document.createElement('dd');
                term.textContent = name;
                detail.textContent = value;
                return [term, detail];
            }));
        }

        function renderChecklist(event, steps) {
            const section = lookup('eventViewerChecklist');
            section.hidden = !steps.total;
            if (!steps.total) {
                list.replaceChildren();
                return;
            }
            let done = 0;
            list.replaceChildren(...steps.items.map((item, index) => {
                const pending = pendingTicks.get(tickKey(event, item));
                const checked = pending ?? item.done;
                if (checked) done++;
                const row = document.createElement('li');
                row.className = checked ? 'is-done' : '';
                const label = document.createElement('label');
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.checked = checked;
                box.disabled = pending !== undefined;
                box.dataset.viewerStep = index;
                const text = document.createElement('span');
                text.textContent = item.text;
                label.append(box, text);
                row.append(label);
                return row;
            }));
            lookup('eventViewerChecklistCount').textContent = `${done} of ${steps.total} done`;
            const progress = lookup('eventViewerChecklistProgress');
            progress.max = steps.total;
            progress.value = done;
            lookup('eventViewerAllDone').hidden = done !== steps.total || event.status === 'done' || runningFocus(event);
        }

        function render(event) {
            const { date } = opened;
            const kind = types[event.kind] || types.other;
            const color = /^#[\da-f]{6}$/i.test(event.color || '') ? event.color : kind.color;
            dialog.style.setProperty('--event-accent', color);
            const chips = [chip(kind.name, 'planner-kind')];
            if (statuses[event.status]) chips.push(chip(statuses[event.status], 'event-viewer-status is-' + event.status));
            if (priorities[event.priority] && event.priority !== 'low') chips.push(chip(priorities[event.priority], 'planner-priority'));
            lookup('eventViewerChips').replaceChildren(...chips);
            lookup('eventViewerTitle').textContent = event.title;
            renderDetails(event, date);
            const steps = planner.checklist(planner.notesOf(event));
            lookup('eventViewerNotes').textContent = steps.text;
            lookup('eventViewerNotes').hidden = !steps.text;
            renderChecklist(event, steps);

            const running = runningFocus(event);
            const complete = lookup('eventViewerComplete');
            complete.textContent = event.status === 'done' ? 'Reopen' : 'Mark complete';
            complete.hidden = running;
            complete.classList.toggle('btn-primary', steps.total > 0 && steps.done === steps.total && event.status !== 'done');
            lookup('eventViewerEdit').hidden = running;
            lookup('eventViewerDelete').hidden = running;
            const focusButton = lookup('eventViewerFocus');
            focusButton.hidden = !focus || !(running ? focus.isMine(event) : focus.canStart(event));
            focusButton.textContent = running ? 'Open focus timer' : 'Start focus';

            lookup('eventViewerShare').textContent = navigator.share ? 'Share' : 'Copy link';
            const elsewhere = lookup('eventViewerElsewhere');
            const other = surface === 'calendar' ? 'schedule' : 'calendar';
            elsewhere.href = `/${other}/?` + new URLSearchParams({ date, event: event.id });
            elsewhere.textContent = other === 'calendar' ? 'Open in Calendar' : 'Open in Schedule';
            lookup('eventViewerNewNote').href = '/notes/?' + new URLSearchParams({ event: event.id, new: '1' });
        }

        async function loadRelated() {
            if (!opened || !dialog.open) return;
            const viewing = opened;
            const request = ++relatedRequest;
            const output = lookup('eventViewerNoteLinks');
            try {
                const { linked, available } = await api('get_event_notes', { event_id: viewing.id }, 'GET');
                if (relatedRequest !== request || opened !== viewing || !dialog.open) return;
                output.replaceChildren();
                if (!linked.length) {
                    const empty = document.createElement('p');
                    empty.className = 'event-viewer-empty';
                    empty.textContent = 'No linked notes yet.';
                    output.append(empty);
                }
                for (const note of linked) {
                    const line = document.createElement('div');
                    line.className = 'event-viewer-linked-note';
                    const link = document.createElement('a');
                    link.href = '/notes/?note=' + encodeURIComponent(note.id);
                    link.textContent = note.title;
                    const remove = document.createElement('button');
                    remove.type = 'button';
                    remove.className = 'planner-control';
                    remove.textContent = 'Unlink';
                    remove.setAttribute('aria-label', 'Unlink ' + note.title);
                    remove.addEventListener('click', () => changeLink(note.id, false));
                    line.append(link, remove);
                    output.append(line);
                }
                lookup('eventViewerNoteChoice').replaceChildren(new Option('Choose a note…', ''),
                    ...available.map(note => new Option(note.title, note.id)));
                linkForm.hidden = available.length === 0;
            } catch (error) {
                if (relatedRequest === request && opened === viewing) output.textContent = error.message;
            }
        }

        async function changeLink(noteId, link) {
            if (!opened || busy) return;
            busy = true;
            try {
                await api(link ? 'link_note' : 'unlink_note', { event_id: opened.id, note_id: noteId });
                setNotice(link ? 'Note linked.' : 'Note link removed.');
                await loadRelated();
            } catch (error) {
                setNotice(error.message);
            } finally {
                busy = false;
            }
        }

        function open(id, date = null) {
            const event = findEvent(id);
            if (!event) return false;
            opened = { id: String(event.id), date: date && planner.onDay(event, date) ? date : event.starts_at.slice(0, 10) };
            setNotice('');
            lookup('eventViewerNoteLinks').textContent = 'Loading linked notes…';
            linkForm.hidden = true;
            render(event);
            if (!dialog.open) dialog.showModal();
            dialog.scrollTop = 0;
            lookup('eventViewerTitle').focus({ preventScroll: true });
            loadRelated();
            return true;
        }

        // The page calls this after it reloads its events.
        function refresh() {
            if (!opened || !dialog.open) return;
            const event = findEvent(opened.id);
            if (!event) {
                dialog.close();
                notify('This event moved or is no longer available here.', 'error');
                return;
            }
            if (!planner.onDay(event, opened.date)) opened.date = event.starts_at.slice(0, 10);
            render(event);
        }

        async function share(event) {
            const url = new URL(`/${surface}/?` + new URLSearchParams({ event: event.id }), location.origin).href;
            try {
                if (navigator.share) {
                    const steps = planner.checklist(planner.notesOf(event));
                    const text = [`${dateText.format(dateValue(opened.date))} · ${planner.timeOnDay(event, opened.date)}`,
                        event.location, steps.text].filter(Boolean).join('\n');
                    await navigator.share({ title: event.title, text, url });
                    setNotice('Event shared.');
                } else {
                    await navigator.clipboard.writeText(url);
                    setNotice('Event link copied.');
                }
            } catch (error) {
                if (error.name !== 'AbortError') setNotice('Could not share this event.');
            }
        }

        async function act(action) {
            const event = opened && findEvent(opened.id);
            if (!event || busy) return;
            if (action === 'edit') {
                // The editor opens on top, as in Notes: saving or cancelling returns to this view.
                if (editor.open(event) === false) setNotice(planner.reloadHint);
                return;
            }
            if (action === 'duplicate') {
                if (editor.open(event, { duplicate: true }) === false) {
                    setNotice(planner.reloadHint);
                    return;
                }
                dialog.close();
                return;
            }
            if (action === 'share') {
                share(event);
                return;
            }
            if (action === 'focus') {
                dialog.close();
                if (runningFocus(event)) focus.resume();
                else focus.start(event);
                return;
            }
            if (action === 'delete' && !confirm(`Delete “${event.title}” from the family calendar and schedule?`)) return;
            busy = true;
            dialog.querySelectorAll('[data-viewer-action]').forEach(button => { button.disabled = true; });
            try {
                if (action === 'delete') {
                    await api('delete', { event_id: event.id });
                    dialog.close();
                    if (await onChanged()) notify('Event deleted.', 'success');
                } else if (action === 'complete') {
                    const done = event.status !== 'done';
                    await api('toggle', { event_id: event.id, status: done ? 'done' : 'pending' });
                    await onChanged();
                    setNotice(done ? 'Marked complete.' : 'Event reopened.');
                }
            } catch (error) {
                setNotice(error.message);
            } finally {
                busy = false;
                dialog.querySelectorAll('[data-viewer-action]').forEach(button => { button.disabled = false; });
            }
        }

        async function tick(box) {
            const event = opened && findEvent(opened.id);
            const item = event && planner.checklist(planner.notesOf(event)).items[Number(box.dataset.viewerStep)];
            if (!item) {
                box.checked = !box.checked;
                return;
            }
            const key = tickKey(event, item);
            const index = box.dataset.viewerStep;
            const keepFocus = document.activeElement === box;
            pendingTicks.set(key, box.checked);
            render(event);
            setNotice('');
            try {
                await api('set_task', { event_id: event.id, line: item.line, text: item.raw, checked: box.checked ? '1' : '0' });
                pendingTicks.delete(key);
                await onChanged();
            } catch (error) {
                pendingTicks.delete(key);
                setNotice(error.message);
                await onChanged();
            } finally {
                pendingTicks.delete(key);
                if (opened && dialog.open) {
                    const latest = findEvent(opened.id);
                    if (latest) render(latest);
                    if (keepFocus) list.querySelector(`[data-viewer-step="${index}"]`)?.focus({ preventScroll: true });
                }
            }
        }

        dialog.addEventListener('click', event => {
            if (event.target === dialog) {
                // Handled here, so the page's own backdrop handling does not close the view as well.
                event.stopPropagation();
                if (planner.backdropClick(event, dialog)) dialog.close();
                return;
            }
            if (event.target.closest('[data-viewer-close]')) {
                dialog.close();
                return;
            }
            const action = event.target.closest('[data-viewer-action]');
            if (action) act(action.dataset.viewerAction);
        });
        list.addEventListener('change', event => {
            if (event.target.matches('[data-viewer-step]')) tick(event.target);
        });
        linkForm.addEventListener('submit', event => {
            event.preventDefault();
            changeLink(lookup('eventViewerNoteChoice').value, true);
        });
        dialog.addEventListener('close', () => {
            if (dialog.open) return;
            const closedId = opened?.id ?? null;
            opened = null;
            relatedRequest++;
            onClose(closedId);
        });

        return {
            open,
            refresh,
            close: () => dialog.close(),
            // Linked notes changed elsewhere (another tab, or back from Notes).
            reloadLinkedNotes: loadRelated,
            get openedId() { return opened?.id ?? null; },
            get isOpen() { return dialog.open; }
        };
    }

    window.RelativesPlanner.createViewer = createViewer;
})();
