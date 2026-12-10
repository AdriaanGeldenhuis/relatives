'use strict';

// Shared event view for Schedule and Calendar. Markup: /shared/components/event-view.php.
(() => {
    const planner = window.RelativesPlanner;
    const lookup = id => document.getElementById(id);
    const dateText = new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const shortDate = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const dateValue = date => new Date(date + 'T12:00:00Z');
    const dayLabel = new Intl.DateTimeFormat('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    const repeats = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };
    const isRepeating = event => Boolean(event.repeat_rule || event.recurrence_rule || Number(event.recurrence_parent_id));
    let mover = null;

    /**
     * The "Move to another day" dialog, shared by the event view, bulk selection and carry-over.
     * One per page: later calls return the first one.
     * @param {object} options
     * @param {Function} options.api     (action, values, method) => Promise, the page's schedule API call.
     * @param {Function} options.onMoved Reloads the page's events after a move or its undo.
     * @param {Function} [options.notify] (text, type, action) shows a page message; action is { label, run } for Undo.
     */
    function createMover({ api, onMoved, notify = () => {} }) {
        if (mover) return mover;
        const dialog = lookup('eventMoveDialog');
        const list = lookup('eventMoveList');
        const targets = lookup('eventMoveTargets');
        const form = lookup('eventMoveForm');
        let events = [];
        let settings = {};
        let busy = false;

        const label = date => dayLabel.format(dateValue(date));
        const startDate = event => event.starts_at.slice(0, 10);
        const chosen = () => settings.choose
            ? events.filter((event, index) => list.querySelector(`[data-move-index="${index}"]`)?.checked) : events;

        function setError(message) {
            lookup('eventMoveError').textContent = message;
            lookup('eventMoveError').hidden = !message;
        }

        function button(text, values, done) {
            const element = document.createElement('button');
            element.type = 'button';
            element.className = 'planner-control';
            element.textContent = text;
            element.addEventListener('click', () => move(values, done));
            return element;
        }

        // Quick choices with the exact day in each label, so "tomorrow" is never ambiguous.
        function renderTargets() {
            const { date: today } = planner.today();
            const tomorrow = planner.shiftDate(today, 1);
            const selected = chosen();
            const onlyOn = date => selected.length > 0 && selected.every(event => startDate(event) === date);
            const choices = [];
            if (!onlyOn(today)) choices.push(button(`Today · ${label(today)}`, { date: today }, label(today)));
            if (!onlyOn(tomorrow)) choices.push(button(`Tomorrow · ${label(tomorrow)}`, { date: tomorrow }, label(tomorrow)));
            if (selected.length === 1) {
                const start = startDate(selected[0]);
                const next = planner.shiftDate(start, 1);
                if (next !== today && next !== tomorrow) choices.push(button(`Next day · ${label(next)}`, { days: 1 }, label(next)));
                const week = planner.shiftDate(start, 7);
                choices.push(button(`A week later · ${label(week)}`, { days: 7 }, label(week)));
            } else {
                choices.push(button('Each a week later', { days: 7 }, 'a week later'));
            }
            if (settings.preferred) choices.find(choice => choice.textContent.startsWith(settings.preferred))?.classList.add('is-suggested');
            targets.replaceChildren(...choices);
            const none = selected.length === 0;
            dialog.querySelectorAll('.event-move-targets button, #eventMoveForm button').forEach(element => {
                element.disabled = none || busy;
            });
        }

        /**
         * @param {object[]} list    Events to move (from the page's events).
         * @param {object} [options] { title, intro, choose (tick which to move), preferred ('Today' or 'Tomorrow'),
         *                            beforeRefresh (runs once moved, before the page reloads), done (after a move) }
         */
        function open(list_, options = {}) {
            events = list_.filter(Boolean);
            if (!events.length) return false;
            settings = options;
            setError('');
            const single = events.length === 1;
            lookup('eventMoveHeading').textContent = options.title || (single ? 'Move to another day' : `Move ${events.length} events`);
            lookup('eventMoveIntro').textContent = options.intro || (single ? `“${events[0].title}” · ${label(startDate(events[0]))}` : '');
            lookup('eventMoveIntro').hidden = !lookup('eventMoveIntro').textContent;
            lookup('eventMoveItems').hidden = !options.choose;
            list.replaceChildren(...(options.choose ? events.map((event, index) => {
                const row = document.createElement('li');
                const item = document.createElement('label');
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.checked = true;
                box.dataset.moveIndex = index;
                const text = document.createElement('span');
                text.textContent = `${event.title} · ${planner.timeOnDay(event, startDate(event))}`;
                item.append(box, text);
                row.append(item);
                return row;
            }) : []));
            const { date: today } = planner.today();
            lookup('eventMoveDate').value = planner.shiftDate(single ? startDate(events[0]) : today, 1);
            lookup('eventMoveHint').hidden = !events.some(isRepeating);
            renderTargets();
            if (!dialog.open) dialog.showModal();
            return true;
        }

        // From the dialog, or straight away (moveTo) for one-tap buttons such as "Today".
        async function move(values, done, selected = chosen(), inDialog = true) {
            if (busy || !selected.length) return false;
            busy = true;
            if (inDialog) {
                renderTargets();
                setError('');
                dialog.dataset.saving = '1';
            }
            try {
                const result = await api('move', { event_ids: JSON.stringify(selected.map(event => String(event.id))), ...values });
                if (inDialog) {
                    dialog.dataset.saving = '';
                    dialog.close();
                    settings.beforeRefresh?.();
                }
                await onMoved();
                if (inDialog) settings.done?.(result);
                if (!result.count) {
                    notify(selected.length === 1 ? 'It is already on that day.' : 'They are already on that day.');
                    return true;
                }
                const what = result.count === 1 ? `“${selected.find(event => String(event.id) === result.moved[0].id)?.title || 'Event'}”`
                    : `${result.count} events`;
                notify(`Moved ${what} to ${done}.`, 'success', {
                    label: 'Undo',
                    async run() {
                        await api('move', { shifts: JSON.stringify(result.moved.map(item => ({ id: item.id, days: -item.days }))) });
                        await onMoved();
                        notify('Move undone.', 'success');
                    }
                });
                return true;
            } catch (error) {
                if (inDialog) setError(error.message);
                else notify(error.message, 'error');
                return false;
            } finally {
                busy = false;
                if (inDialog) {
                    dialog.dataset.saving = '';
                    if (dialog.open) renderTargets();
                }
            }
        }

        list.addEventListener('change', renderTargets);
        form.addEventListener('submit', event => {
            event.preventDefault();
            const date = lookup('eventMoveDate').value;
            if (date) move({ date }, label(date));
        });
        dialog.addEventListener('click', event => {
            if (event.target === dialog) {
                event.stopPropagation();
                if (planner.backdropClick(event, dialog) && !busy) dialog.close();
            } else if (event.target.closest('[data-move-close]') && !busy) {
                dialog.close();
            }
        });
        dialog.addEventListener('cancel', event => {
            if (busy) event.preventDefault();
        });
        mover = { open, moveTo: (events_, values, done) => move(values, done, events_.filter(Boolean), false) };
        return mover;
    }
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
     * @param {object} [options.mover]     The page's createMover(), so its messages can offer Undo.
     */
    function createViewer({
        types, api, findEvent, editor, surface, onChanged, notify = () => {}, focus = null, onClose = () => {}, mover: pageMover = null
    }) {
        const dialog = lookup('eventViewer');
        const deleteDialog = lookup('eventDeleteDialog');
        const moves = pageMover || createMover({ api, onMoved: onChanged, notify });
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
            lookup('eventViewerMove').hidden = running;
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
            if (action === 'move') {
                // The event usually leaves the day on show, so the view closes once it has moved.
                moves.open([event], { beforeRefresh: () => dialog.close() });
                return;
            }
            if (action === 'delete' && isRepeating(event)) {
                lookup('eventDeleteText').textContent = `“${event.title}” repeats. Delete only this event, or this one and every later one?`;
                lookup('eventDeleteError').hidden = true;
                deleteDialog.showModal();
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

        // Deleting an event of a repeating series: only this one, or this one and all later ones.
        async function removeRepeating(scope) {
            const event = opened && findEvent(opened.id);
            if (!event || busy) return;
            busy = true;
            const buttons = deleteDialog.querySelectorAll('button');
            buttons.forEach(button => { button.disabled = true; });
            deleteDialog.dataset.saving = '1';
            try {
                const result = await api('delete', { event_id: event.id, scope });
                deleteDialog.dataset.saving = '';
                deleteDialog.close();
                dialog.close();
                if (await onChanged()) {
                    notify(scope === 'following' ? `Deleted ${result.count} ${result.count === 1 ? 'event' : 'events'}. The event no longer repeats after this.`
                        : 'Event deleted. The rest of the series stays.', 'success');
                }
            } catch (error) {
                lookup('eventDeleteError').textContent = error.message;
                lookup('eventDeleteError').hidden = false;
            } finally {
                busy = false;
                deleteDialog.dataset.saving = '';
                buttons.forEach(button => { button.disabled = false; });
            }
        }

        deleteDialog.addEventListener('click', event => {
            if (event.target === deleteDialog) {
                event.stopPropagation();
                if (planner.backdropClick(event, deleteDialog) && !busy) deleteDialog.close();
                return;
            }
            if (event.target.closest('[data-delete-close]') && !busy) deleteDialog.close();
            const scope = event.target.closest('[data-delete-scope]')?.dataset.deleteScope;
            if (scope) removeRepeating(scope);
        });
        deleteDialog.addEventListener('cancel', event => {
            if (busy) event.preventDefault();
        });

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
    window.RelativesPlanner.createMover = createMover;
})();
