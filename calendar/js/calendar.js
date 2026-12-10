'use strict';

(() => {
    const $ = id => document.getElementById(id);
    const planner = window.RelativesPlanner;
    // Before this page's own popstate listener: the back button closes an open dialog first.
    planner.backClosesDialogs();
    const initial = JSON.parse($('calendarData').textContent);
    const { csrf, types, prefill } = initial;
    const state = { ...initial };
    const content = $('calendarContent');
    const dateDialog = $('calendarDateDialog');
    const filtersForm = $('calendarFilters');
    const dateText = new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const shortDate = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const monthText = new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    let navigation = null;
    let refreshQueued = false;
    let loadedAt = Date.now();
    let noticeTimer;
    let filterTimer;

    const dateValue = date => new Date(date + 'T12:00:00Z');
    const findEvent = id => state.events.find(event => String(event.id) === String(id));
    const scheduleUrl = date => '/schedule/?' + new URLSearchParams({ date });

    function filters() {
        return Object.fromEntries(['q', 'kind', 'assignee'].map(name => [name, filtersForm.elements[name].value.trim()])
            .filter(([, value]) => value !== ''));
    }

    function calendarUrl(date, view, ajax = false, event = null, terms = filters()) {
        const params = new URLSearchParams({ date, view });
        if (ajax) params.set('ajax', '1');
        for (const [key, value] of Object.entries(terms)) params.set(key, value);
        if (event) params.set('event', event);
        return '/calendar/?' + params;
    }

    // action: { label, run } adds a button, such as Undo after moving an event.
    function message(text, type = 'info', action = null) {
        const el = $('calendarNotice');
        clearTimeout(noticeTimer);
        el.replaceChildren(document.createTextNode(text));
        if (action) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'schedule-toast-action';
            button.textContent = action.label;
            button.addEventListener('click', async () => {
                button.disabled = true;
                el.hidden = true;
                try {
                    await action.run();
                } catch (error) {
                    message(error.message);
                }
            }, { once: true });
            el.append(' ', button);
        }
        el.hidden = !text;
        if (text) noticeTimer = setTimeout(() => { el.hidden = true; }, action ? 10000 : 7000);
    }

    // Mentions a clash with the same person's other plans.
    function savedMessage(text, result) {
        const first = result?.overlaps?.[0];
        if (!first) return text;
        const others = result.overlaps.length > 1 ? ` and ${result.overlaps.length - 1} more` : '';
        return `${text} It overlaps “${first.title}” (${first.starts_at.slice(11, 16)}–${first.ends_at.slice(11, 16)})${others}.`;
    }

    function api(action, values = {}, method = 'POST') {
        const payload = values instanceof FormData ? values : new URLSearchParams(values);
        if (method === 'POST') payload.set('surface', 'calendar');
        return planner.request(csrf, action, payload, method);
    }

    // The editor and event view load from their own files; if one did not load, the rest of Calendar still works.
    const editor = planner.createEditor?.({
        types, getDate: () => state.date, save: api,
        onConflict: () => reloadCalendar(),
        show: id => $(id).showModal(),
        async onSaved(result, editing) {
            const date = planner.onDay(result.event, state.date) ? state.date : result.event.starts_at.slice(0, 10);
            if (await loadCalendar(date, state.view)) message(savedMessage(editing ? 'Changes saved.' : 'Event added.', result));
        }
    }) ?? planner.missingEditor(() => document.querySelector('[data-calendar-add]')?.href);

    // Opening an event shows it like a note: details, checklist, linked notes and its actions.
    const viewer = planner.createViewer?.({
        types, api, findEvent, editor,
        surface: 'calendar',
        onChanged: () => reloadCalendar(),
        notify: message,
        onClose(closedId) {
            // Closing the event leaves the period in the address bar, so a reload does not reopen it.
            if (String(state.selectedEvent) === closedId) state.selectedEvent = null;
            planner.afterDialogHistory(() => {
                const url = new URL(location.href);
                if (!closedId || url.searchParams.get('event') !== closedId) return;
                url.searchParams.delete('event');
                history.replaceState(history.state, '', url.pathname + url.search);
            });
        }
    }) ?? planner.missingViewer(message);

    function paint() {
        const { date, view: currentView, filters: terms } = state;
        document.querySelectorAll('[data-calendar-view]').forEach(link => {
            const view = link.dataset.calendarView;
            link.href = calendarUrl(date, view, false, null, terms);
            if (view === currentView) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        });
        const previous = $('calendarPrevious');
        const next = $('calendarNext');
        previous.setAttribute('aria-label', 'Previous ' + currentView);
        next.setAttribute('aria-label', 'Next ' + currentView);
        previous.value = stepDate(date, currentView, -1);
        next.value = stepDate(date, currentView, 1);
        const dateForm = previous.form;
        dateForm.elements.view.value = currentView;
        dateForm.querySelectorAll('[data-date-filter]').forEach(input => input.remove());
        for (const [name, value] of Object.entries(terms)) {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = value;
            input.dataset.dateFilter = '';
            dateForm.append(input);
        }
        filtersForm.elements.date.value = date;
        filtersForm.elements.view.value = currentView;
        $('calendarScheduleLink').href = scheduleUrl(date);
        $('calendarPeriod').textContent = state.view === 'month' ? monthText.format(dateValue(date)) :
            state.view === 'week' ? shortDate.format(dateValue(state.first)) + ' – ' + shortDate.format(dateValue(planner.shiftDate(state.end, -1))) :
                dateText.format(dateValue(date));
    }

    async function loadCalendar(date, view, options = {}) {
        const { historyMode = 'push', focus = null, event = null } = options;
        const terms = filters();
        navigation?.controller.abort();
        const controller = new AbortController();
        const request = { date, view, controller };
        navigation = request;
        content.setAttribute('aria-busy', 'true');
        try {
            const response = await planner.fetch(calendarUrl(date, view, true, event, terms), { signal: controller.signal });
            if (response.status === 401) throw new Error('Sign in again to use Calendar.');
            if (!response.ok || response.redirected) throw new Error('Could not load the calendar.');
            const { html, ...next } = await response.json().catch(() => ({}));
            if (navigation !== request) return false;
            const changed = next.date !== state.date || next.view !== state.view;
            if (typeof html !== 'string' || !html.trim() || !Array.isArray(next.events)) {
                throw new Error('Could not update the calendar.');
            }
            Object.assign(state, next);
            loadedAt = Date.now();
            content.innerHTML = html;
            paint();
            if (historyMode === 'push') {
                const url = calendarUrl(state.date, state.view, false, state.selectedEvent, state.filters);
                if (changed) history.pushState(null, '', url);
                else if (location.pathname + location.search !== url) history.replaceState(null, '', url);
            }
            if (focus === 'period') $('calendarPeriod').focus({ preventScroll: true });
            if (focus === 'date') content.querySelector(`.calendar-cell-date[data-select-date="${state.date}"]`)?.focus({ preventScroll: true });
            if (next.notice) message(next.notice);
            if (event && next.selectedEvent) openEvent(next.selectedEvent, state.date);
            else viewer.refresh();
            return true;
        } catch (error) {
            if (error.name !== 'AbortError') {
                if (historyMode === 'pop') location.assign(calendarUrl(date, view, false, event, terms));
                else message(error.message || 'Could not update the calendar.');
            }
            return false;
        } finally {
            if (navigation === request) {
                navigation = null;
                content.removeAttribute('aria-busy');
                if (refreshQueued) {
                    refreshQueued = false;
                    reloadCalendar();
                }
            }
        }
    }

    function reloadCalendar() {
        return loadCalendar(navigation?.date || state.date, navigation?.view || state.view, { historyMode: 'none' });
    }

    function queueCalendarRefresh() {
        if (navigation) refreshQueued = true;
        else reloadCalendar();
    }

    function stepDate(date, view, direction) {
        if (view === 'month') {
            const first = dateValue(date.slice(0, 7) + '-01');
            first.setUTCMonth(first.getUTCMonth() + direction);
            const year = first.getUTCFullYear();
            const month = first.getUTCMonth();
            const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
            first.setUTCDate(Math.min(lastDay, Number(date.slice(-2))));
            return first.toISOString().slice(0, 10);
        }
        return planner.shiftDate(date, direction * (view === 'week' ? 7 : 1));
    }

    function shiftPeriod(direction) {
        const { date, view } = navigation || state;
        loadCalendar(stepDate(date, view, direction), view, { focus: 'period' });
    }

    function openEvent(id, date) {
        if (!viewer.open(id, date)) message('This event is no longer available.');
    }

    document.addEventListener('click', event => {
        const eventButton = event.target.closest('[data-cal-event]');
        const standardClick = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
        if (eventButton && standardClick) {
            event.preventDefault();
            openEvent(eventButton.dataset.calEvent, eventButton.dataset.calDate);
        }
        const day = event.target.closest('[data-select-date]');
        if (day && standardClick) {
            event.preventDefault();
            loadCalendar(day.dataset.selectDate, 'month', { focus: 'date' });
        }
        if (standardClick && event.target.closest('[data-calendar-add]')) {
            event.preventDefault();
            editor.open();
        }
        const view = event.target.closest('[data-calendar-view], [data-week-date], [data-planner-date]');
        if (view && standardClick) {
            event.preventDefault();
            loadCalendar(view.dataset.weekDate || view.dataset.plannerDate || state.date, view.dataset.calendarView || 'day', { focus: 'period' });
        }
        if (event.target.closest('[data-calendar-close]')) event.target.closest('dialog').close();
        if (planner.backdropClick(event, dateDialog)) dateDialog.close();
    });
    content.addEventListener('keydown', event => {
        const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        const date = event.target.dataset.selectDate;
        if (event.key === ' ' && event.target.matches('a[role="button"]')) {
            event.preventDefault();
            event.target.click();
        }
        if (date && steps[event.key]) {
            event.preventDefault();
            loadCalendar(planner.shiftDate(date, steps[event.key]), 'month', { focus: 'date' });
        }
    });

    function applyFilters() {
        const { date, view } = navigation || state;
        loadCalendar(date, view);
    }

    filtersForm.addEventListener('input', event => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(applyFilters, event.target.name === 'q' ? 180 : 0);
    });
    filtersForm.addEventListener('submit', event => {
        event.preventDefault();
        clearTimeout(filterTimer);
        applyFilters();
    });
    $('calendarPrevious').addEventListener('click', event => { event.preventDefault(); shiftPeriod(-1); });
    $('calendarNext').addEventListener('click', event => { event.preventDefault(); shiftPeriod(1); });
    $('calendarToday').addEventListener('click', event => {
        event.preventDefault();
        loadCalendar(planner.today().date, state.view, { focus: 'period' });
    });
    $('calendarPick').addEventListener('click', () => {
        $('calendarDateInput').value = state.date;
        dateDialog.showModal();
    });
    $('calendarDateForm').addEventListener('submit', event => {
        event.preventDefault();
        dateDialog.close();
        loadCalendar($('calendarDateInput').value, state.view, { focus: 'period' });
    });

    window.addEventListener('popstate', () => {
        const params = new URLSearchParams(location.search);
        clearTimeout(filterTimer);
        $('calendarSearch').value = params.get('q') || '';
        $('calendarKind').value = params.get('kind') || '';
        $('calendarAssignee').value = params.get('assignee') || '';
        viewer.close();
        loadCalendar(params.get('date') || planner.today().date, params.get('view') || 'month', {
            historyMode: 'pop', event: params.get('event'), focus: 'period'
        });
    });
    window.addEventListener('storage', event => {
        if (event.key === planner.eventSignal) queueCalendarRefresh();
        if (event.key === planner.noteSignal && viewer.isOpen) viewer.reloadLinkedNotes();
    });
    window.addEventListener('relatives:event-saved', queueCalendarRefresh);
    // Back in the app or this tab after a while, or back online: show what the family changed meanwhile.
    const refreshIfStale = () => {
        if (!document.hidden && Date.now() - loadedAt > 30000) queueCalendarRefresh();
    };
    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('relativesappresume', refreshIfStale);
    window.addEventListener('online', queueCalendarRefresh);
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            reloadCalendar();
            if (viewer.isOpen) viewer.reloadLinkedNotes();
        }
    });

    paint();
    history.replaceState(null, '', calendarUrl(state.date, state.view, false, state.selectedEvent, state.filters));
    if (initial.notice) message(initial.notice);
    if (initial.selectedEvent && findEvent(initial.selectedEvent)) {
        openEvent(initial.selectedEvent, state.date);
        if ($('calendarEventFallback')) $('calendarEventFallback').hidden = viewer.isOpen;
    }
    else if (prefill) editor.open(null, prefill);
    content.closest('.calendar-main').dataset.enhanced = 'true';
})();
