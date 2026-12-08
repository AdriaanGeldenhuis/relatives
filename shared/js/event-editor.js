'use strict';

(() => {
    const lookup = id => document.getElementById(id);
    const { today, shiftDate, checklist, composeNotes, backdropClick } = window.RelativesPlanner;
    const maxSteps = 100;

    function selectValue(id, value, fallback) {
        const input = lookup(id);
        input.querySelector('[data-previous-value]')?.remove();
        const desired = String(value ?? fallback);
        if (desired && ![...input.options].some(option => option.value === desired)) {
            const option = new Option(fallback, desired);
            option.dataset.previousValue = '';
            input.add(option);
        }
        input.value = desired;
    }

    function createEditor({ types, getDate, save, onSaved, onConflict, show }) {
        const dialog = lookup('eventEditor');
        const form = lookup('eventForm');
        const steps = lookup('eventChecklistItems');
        const addStep = lookup('eventChecklistAdd');
        let original = null;
        let sourceNote = null;
        let previousDate = '';
        let defaultColor = '';
        let openedNotes = '';
        let openedLayout = '';
        let openedState = '';
        lookup('eventChecklistField').hidden = false;

        function stepRows() {
            return [...steps.querySelectorAll('.event-checklist-row')];
        }

        function updateSteps() {
            const rows = stepRows();
            let total = 0;
            let done = 0;
            rows.forEach((row, index) => {
                const text = row.querySelector('.event-step-text').value.trim();
                const box = row.querySelector('.event-step-done');
                row.querySelector('.event-step-text').setAttribute('aria-label', `Step ${index + 1}`);
                box.setAttribute('aria-label', text ? `${text} done` : `Step ${index + 1} done`);
                row.classList.toggle('is-done', box.checked);
                if (!text) return;
                total++;
                if (box.checked) done++;
            });
            lookup('eventChecklistCount').textContent = total ? `${done} of ${total} done` : '';
            addStep.disabled = rows.length >= maxSteps;
        }

        function makeStep({ text = '', done = false } = {}) {
            const row = document.createElement('li');
            row.className = 'event-checklist-row';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.className = 'event-step-done';
            box.checked = done;
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'form-control event-step-text';
            input.maxLength = 200;
            input.placeholder = 'Add a step';
            input.enterKeyHint = 'next';
            input.autocomplete = 'off';
            input.value = text;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'event-step-remove';
            remove.setAttribute('aria-label', 'Remove step');
            remove.textContent = '×';
            row.append(box, input, remove);
            return row;
        }

        function insertSteps(entries, after = null) {
            const room = maxSteps - stepRows().length;
            const rows = entries.slice(0, Math.max(0, room)).map(makeStep);
            if (!rows.length) return null;
            if (after) after.after(...rows);
            else steps.append(...rows);
            updateSteps();
            return rows.at(-1);
        }

        function focusStep(row, atEnd = true) {
            const input = row?.querySelector('.event-step-text');
            if (!input) return;
            input.focus();
            const position = atEnd ? input.value.length : 0;
            input.setSelectionRange(position, position);
        }

        function stepsFromForm() {
            return stepRows().map(row => ({
                text: row.querySelector('.event-step-text').value.replace(/\s+/g, ' ').trim(),
                done: row.querySelector('.event-step-done').checked
            })).filter(step => step.text);
        }

        function notesFromForm() {
            const notes = composeNotes(lookup('eventNotes').value, stepsFromForm());
            // An untouched checklist keeps the saved text exactly, so a repeat series is not rewritten.
            return notes === openedLayout ? openedNotes : notes;
        }

        // Everything the form would save, to tell whether the person changed anything.
        function formState() {
            const data = new FormData(form);
            data.set('notes', notesFromForm());
            return JSON.stringify([...data]);
        }

        // Closing keeps unsaved changes unless the person chooses to discard them.
        function mayClose() {
            if (dialog.dataset.saving === '1') return false;
            return !dialog.open || formState() === openedState || confirm('Discard your changes to this event?');
        }

        addStep.addEventListener('click', () => focusStep(insertSteps([{}], stepRows().at(-1))));
        steps.addEventListener('input', updateSteps);
        steps.addEventListener('change', updateSteps);
        steps.addEventListener('click', event => {
            const remove = event.target.closest('.event-step-remove');
            if (!remove) return;
            const row = remove.closest('.event-checklist-row');
            const next = row.nextElementSibling || row.previousElementSibling;
            row.remove();
            updateSteps();
            if (next) focusStep(next);
            else addStep.focus();
        });
        steps.addEventListener('keydown', event => {
            const input = event.target;
            if (!input.matches('.event-step-text') || event.isComposing || event.keyCode === 229) return;
            const row = input.closest('.event-checklist-row');
            if (event.key === 'Enter') {
                event.preventDefault();
                const next = row.nextElementSibling;
                if (!input.value.trim() && !next) {
                    // Enter on an empty last step leaves the checklist, as in Notes.
                    row.remove();
                    updateSteps();
                    addStep.focus();
                    return;
                }
                focusStep(insertSteps([{}], row) || row);
            } else if (event.key === 'Backspace' && !input.value && input.selectionStart === 0) {
                const previous = row.previousElementSibling;
                if (!previous && !row.nextElementSibling) return;
                event.preventDefault();
                row.remove();
                updateSteps();
                focusStep(previous || steps.firstElementChild);
            } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.altKey) {
                event.preventDefault();
                const sibling = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
                if (!sibling) return;
                if (event.key === 'ArrowUp') sibling.before(row);
                else sibling.after(row);
                updateSteps();
                focusStep(row);
            }
        });
        steps.addEventListener('paste', event => {
            const input = event.target;
            if (!input.matches('.event-step-text')) return;
            const text = event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n') || '';
            const lines = text.split('\n').filter(line => line.trim());
            if (lines.length < 2) return;
            // A pasted list becomes one step per line; Notes checklist syntax keeps its ticks.
            event.preventDefault();
            const pasted = lines.map(line => {
                const parsed = checklist(line).items[0];
                return parsed ? { text: parsed.text, done: parsed.done } : { text: line.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/u, '').trim() };
            });
            const row = input.closest('.event-checklist-row');
            const first = pasted.shift();
            const before = input.value.slice(0, input.selectionStart);
            const after = input.value.slice(input.selectionEnd);
            input.value = (before + first.text).slice(0, 200);
            if (!before && first.done !== undefined) row.querySelector('.event-step-done').checked = first.done;
            if (after) pasted.push({ text: after.trim() });
            focusStep(insertSteps(pasted, row) || row);
        });

        function syncTimeFields() {
            const allDay = lookup('eventAllDay').checked;
            lookup('eventTimeFields').hidden = allDay;
            for (const id of ['eventStart', 'eventEnd']) lookup(id).required = !allDay;
            lookup('eventFocus').disabled = allDay;
        }

        function setError(message) {
            const error = lookup('eventFormError');
            error.textContent = message;
            error.hidden = !message;
            if (message) error.scrollIntoView({ block: 'nearest' });
        }

        function open(event = null, { duplicate = false, note = null, title = '' } = {}) {
            form.reset();
            original = duplicate ? null : event;
            sourceNote = note;
            const { date, time } = today();
            const color = types[event?.kind]?.color || types.event.color;
            defaultColor = color;
            const startDate = event?.starts_at.slice(0, 10) || getDate();
            const startTime = event?.starts_at.slice(11, 16) || (date === startDate ? time : '09:00');
            const startHour = Number(startTime.slice(0, 2));
            const keepEnd = event && (!duplicate || event.all_day || event.ends_at?.slice(0, 16) > event.starts_at.slice(0, 16));
            let endDate = (keepEnd && event.ends_at?.slice(0, 10)) || startDate;
            if (!keepEnd && startHour === 23) endDate = shiftDate(startDate, 1);
            if (event?.all_day && event.ends_at?.slice(11, 19) === '00:00:00' && endDate > startDate) {
                endDate = shiftDate(endDate, -1);
            }

            lookup('eventEditorHeading').textContent = duplicate ? 'Duplicate event' : event ? 'Edit event' : 'Add event';
            const initialTitle = event?.title || title || note?.title || '';
            lookup('eventTitle').value = Array.from(initialTitle).slice(0, duplicate ? 193 : 200).join('') + (duplicate ? ' (copy)' : '');
            lookup('eventDate').value = startDate;
            previousDate = startDate;
            lookup('eventEndDate').value = endDate;
            lookup('eventEndDate').min = startDate;
            lookup('eventStart').value = startTime;
            lookup('eventEnd').value = keepEnd ? (event.ends_at || event.starts_at).slice(11, 16) :
                String((startHour + 1) % 24).padStart(2, '0') + startTime.slice(2);
            lookup('eventAllDay').checked = Boolean(event?.all_day);
            lookup('eventFocus').checked = Boolean(event?.focus_mode);
            lookup('eventPriority').value = event?.priority || 'medium';
            lookup('eventLocation').value = event?.location || '';
            openedNotes = String(event?.notes ?? event?.description ?? '');
            const plan = checklist(openedNotes);
            openedLayout = duplicate ? null : composeNotes(plan.text, plan.items);
            lookup('eventNotes').value = plan.text;
            // A duplicate starts with every step open again.
            steps.replaceChildren(...plan.items.slice(0, maxSteps).map(item => makeStep({ text: item.text, done: !duplicate && item.done })));
            updateSteps();
            selectValue('eventType', event?.kind || 'event', 'Other');
            selectValue('eventAssign', event?.assigned_to || '', event?.assigned_to_name || 'Previous assignee');
            selectValue('eventRepeat', duplicate ? '' : event?.repeat_rule || '', 'Existing repeat interval');
            lookup('eventReminder').value = event?.reminder_minutes || '';
            lookup('eventColor').value = /^#[\da-f]{6}$/i.test(event?.color) ? event.color : color;
            lookup('eventRepeat').disabled = Boolean(original?.recurrence_parent_id);
            const hint = lookup('eventRepeatHint');
            hint.textContent = original?.recurrence_parent_id
                ? 'Changes affect only this occurrence. Edit the original event to change the repeat.'
                : 'Changes to the original event also update its future pending occurrences.';
            hint.hidden = !(original?.recurrence_parent_id || original?.repeat_rule);
            lookup('eventOptions').open = Boolean(event?.repeat_rule || event?.focus_mode || event?.reminder_minutes);
            const source = lookup('eventSourceNote');
            source.hidden = !note;
            if (note) {
                const link = source.querySelector('a');
                link.textContent = note.title;
                link.href = '/notes/?note=' + encodeURIComponent(note.id);
            }
            setError('');
            syncTimeFields();
            openedState = formState();
            show(dialog.id);
        }

        lookup('eventDate').addEventListener('change', event => {
            const end = lookup('eventEndDate');
            const date = event.target.value;
            if (!date) return;
            const days = (Date.parse(date) - Date.parse(previousDate)) / 86400000;
            end.value = Number.isFinite(days) && end.value && end.value >= previousDate ? shiftDate(end.value, days) : date;
            end.min = date;
            previousDate = date;
        });
        lookup('eventAllDay').addEventListener('change', syncTimeFields);
        lookup('eventType').addEventListener('change', event => {
            const type = event.target.value;
            const color = lookup('eventColor');
            if (color.value.toLowerCase() === defaultColor.toLowerCase()) color.value = types[type]?.color || types.event.color;
            defaultColor = types[type]?.color || types.event.color;
            if (!original && ['birthday', 'anniversary', 'holiday'].includes(type)) {
                lookup('eventAllDay').checked = true;
                if (type !== 'holiday' && !lookup('eventRepeat').value) lookup('eventRepeat').value = 'yearly';
                syncTimeFields();
            }
        });
        dialog.addEventListener('click', event => {
            const backdrop = backdropClick(event, dialog);
            if (!backdrop && !event.target.closest('[data-close-event-editor]')) return;
            // The page's own backdrop handling must not close the editor behind this check.
            event.stopPropagation();
            if (mayClose()) dialog.close();
        });
        dialog.addEventListener('cancel', event => {
            if (!mayClose()) event.preventDefault();
        });
        dialog.addEventListener('relatives:close-request', event => {
            if (!mayClose()) event.preventDefault();
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (dialog.dataset.saving === '1') return;
            const data = new FormData(form);
            data.set('notes', notesFromForm());
            const isEdit = Boolean(original);
            const submit = event.submitter || form.querySelector('[type="submit"]');
            if (isEdit) {
                data.set('event_id', original.id);
                data.set('version', original.version);
            } else if (sourceNote) {
                data.set('note_id', sourceNote.id);
            }
            dialog.dataset.saving = '1';
            submit.disabled = true;
            setError('');
            try {
                const result = await save(isEdit ? 'update' : 'add', data);
                dialog.close();
                await onSaved(result, isEdit);
            } catch (error) {
                setError(error.message);
                if (error.status === 409) await onConflict();
            } finally {
                dialog.dataset.saving = '';
                submit.disabled = false;
            }
        });
        return { open };
    }

    window.RelativesPlanner.createEditor = createEditor;
})();
