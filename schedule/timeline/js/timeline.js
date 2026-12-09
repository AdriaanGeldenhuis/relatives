'use strict';

(() => {
    const { events, date, csrf } = JSON.parse(document.getElementById('timelineData').textContent);
    const details = new Map(events.map(event => [event.id, event]));
    const dialog = document.getElementById('timelineEventDialog');
    const planner = window.RelativesPlanner;
    planner.backClosesDialogs();
    const stepList = document.getElementById('timelineChecklistItems');
    // Steps ticked here; the page reloads with the saved notes when the dialog closes.
    const ticked = new Map();
    let openedId = null;
    let refreshOnClose = false;
    const nowLine = document.getElementById('timelineNow');
    const jump = document.getElementById('timelineJumpNow');

    function drawClock() {
        if (document.hidden) return;
        const { date: today, time } = planner.today();
        const [hour, minute] = time.split(':').map(Number);
        const minutes = hour * 60 + minute;
        const { start, end } = nowLine.dataset;
        nowLine.hidden = today !== date || minutes < Number(start) || minutes >= Number(end);
        jump.hidden = nowLine.hidden;
        if (!nowLine.hidden) nowLine.style.top = ((minutes - start) / (end - start) * 100) + '%';
    }

    if (nowLine) {
        drawClock();
        jump.addEventListener('click', () => {
            nowLine.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        setInterval(drawClock, 15000);
        document.addEventListener('visibilitychange', drawClock);
    }

    const tickKey = (item, step) => `${item.id}:${step.line}:${step.raw}`;

    function notice(message) {
        const output = document.getElementById('timelineNotice');
        output.textContent = message;
        output.hidden = !message;
    }

    function stepsOf(item) {
        const plan = planner.checklist(item.notes);
        for (const step of plan.items) {
            if (ticked.has(tickKey(item, step))) step.done = ticked.get(tickKey(item, step));
        }
        plan.done = plan.items.filter(step => step.done).length;
        return plan;
    }

    function renderChecklist(item) {
        const plan = stepsOf(item);
        document.getElementById('timelineEventNotes').textContent = plan.text;
        document.getElementById('timelineChecklist').hidden = !plan.total;
        stepList.replaceChildren(...plan.items.map((step, index) => {
            const row = document.createElement('li');
            row.className = step.done ? 'is-done' : '';
            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = step.done;
            box.dataset.timelineStep = index;
            const text = document.createElement('span');
            text.textContent = step.text;
            label.append(box, text);
            row.append(label);
            return row;
        }));
        document.getElementById('timelineChecklistCount').textContent = `${plan.done} of ${plan.total} done`;
        const progress = document.getElementById('timelineChecklistProgress');
        progress.max = Math.max(1, plan.total);
        progress.value = plan.done;
    }

    async function tick(box) {
        const item = details.get(openedId);
        const step = item && stepsOf(item).items[Number(box.dataset.timelineStep)];
        if (!step) return;
        const done = box.checked;
        const index = box.dataset.timelineStep;
        box.disabled = true;
        notice('');
        try {
            await planner.setTask(csrf, item, step, done);
            ticked.set(tickKey(item, step), done);
            refreshOnClose = true;
        } catch (error) {
            notice(error.message);
        }
        if (openedId !== item.id || !dialog.open) return;
        renderChecklist(item);
        stepList.querySelector(`[data-timeline-step="${index}"]`)?.focus({ preventScroll: true });
    }

    stepList.addEventListener('change', event => {
        if (event.target.matches('[data-timeline-step]')) tick(event.target);
    });

    document.addEventListener('click', event => {
        const trigger = event.target.closest('[data-timeline-event]');
        if (!trigger) return;
        const item = details.get(trigger.dataset.timelineEvent);
        if (!item) return;
        openedId = item.id;
        notice('');
        document.getElementById('timelineEventTitle').textContent = item.title;
        const status = item.status === 'done' ? 'Completed' : item.status === 'in_progress' ? 'In progress' : 'Open';
        const fields = { Time: item.time, Type: item.kind, Status: status, 'Assigned to': item.assigned };
        const values = document.createDocumentFragment();
        for (const [name, text] of Object.entries(fields)) {
            if (!text) continue;
            const label = document.createElement('dt');
            const value = document.createElement('dd');
            label.textContent = name;
            value.textContent = text;
            values.append(label, value);
        }
        document.getElementById('timelineEventData').replaceChildren(values);
        renderChecklist(item);
        document.getElementById('timelineScheduleLink').href = '/schedule/?' + new URLSearchParams({ date, event: item.id });
        document.getElementById('timelineCalendarLink').href = '/calendar/?' + new URLSearchParams({ date, event: item.id });
        dialog.showModal();
    });

    document.getElementById('timelineClose').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (planner.backdropClick(event, dialog)) dialog.close();
    });
    function refreshTimeline() {
        if (dialog.open) refreshOnClose = true;
        else location.reload();
    }
    window.addEventListener('storage', event => {
        if (event.key === planner.eventSignal) refreshTimeline();
    });
    window.addEventListener('relatives:event-saved', refreshTimeline);
    window.addEventListener('pageshow', event => { if (event.persisted) refreshTimeline(); });
    dialog.addEventListener('close', () => {
        if (refreshOnClose) planner.afterDialogHistory(() => location.reload());
    });
})();
