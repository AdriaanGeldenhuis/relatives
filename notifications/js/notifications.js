'use strict';

(() => {
    const inbox = () => document.getElementById('notificationsContent');
    const preferences = document.getElementById('preferencesModal');
    const preferencesContent = document.getElementById('preferencesContent');
    const clearDialog = document.getElementById('clearConfirmModal');
    const preferencesUrl = '/notifications/api/preferences.php';
    const UNDO_MS = 5000;
    let navigation;
    let toast;

    /** A short status line; with an action it offers a button such as Undo. */
    function showToast(message, { error = false, action = null, duration = Math.max(3500, message.length * 55) } = {}) {
        toast?.remove();
        const status = document.createElement('div');
        status.className = error ? 'notif-toast toast-error' : 'notif-toast';
        status.setAttribute('role', 'status');
        const text = document.createElement('span');
        text.textContent = message;
        status.append(text);
        if (action) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'notif-toast-action';
            button.textContent = action.label;
            button.addEventListener('click', () => {
                status.remove();
                action.run();
            });
            status.append(button);
        }
        const dialog = document.querySelector('.notifications-dialog[open]');
        (dialog || document.body).append(status);
        toast = status;
        setTimeout(() => status.remove(), duration);
    }

    // ---------------------------------------------------------------- inbox

    function showCurrentChip(root) {
        const strip = root.querySelector('.notifications-filters');
        const current = strip?.querySelector('[aria-current="page"]');
        if (!strip || !current) return;
        const left = current.offsetLeft - strip.offsetLeft;
        if (left < strip.scrollLeft || left + current.offsetWidth > strip.scrollLeft + strip.clientWidth) {
            strip.scrollLeft = Math.max(0, left - 16);
        }
    }

    async function loadInbox(url = location.href, { push = false, focusFilter = false, historyNavigation = false, quiet = false } = {}) {
        const target = new URL(url, location.href);
        const fragment = new URL(target);
        fragment.searchParams.set('ajax', '1');
        navigation?.controller.abort();
        const controller = new AbortController();
        const request = { controller, target, push, focusFilter, historyNavigation };
        navigation = request;
        inbox().setAttribute('aria-busy', 'true');

        try {
            const response = await fetch(fragment, { signal: controller.signal });
            if (!response.ok || response.redirected) throw new Error('Inbox unavailable');
            const template = document.createElement('template');
            template.innerHTML = await response.text();
            const next = template.content.firstElementChild;
            if (navigation !== request) return;
            if (next?.id !== 'notificationsContent') throw new Error('Invalid inbox response');
            if (quiet && inbox().innerHTML === next.innerHTML && inbox().dataset.unread === next.dataset.unread) return;
            const active = document.activeElement;
            const action = active?.dataset.notificationAction;
            const item = active?.closest('[data-notification-ids]');
            const chips = inbox().querySelector('.notifications-filters')?.scrollLeft || 0;
            for (const ids of pendingDeletes) {
                next.querySelector(`[data-notification-ids="${ids}"]`)?.setAttribute('hidden', '');
            }
            tidyDays(next);
            inbox().replaceWith(next);
            const strip = next.querySelector('.notifications-filters');
            if (strip) strip.scrollLeft = chips;
            if (!quiet) showCurrentChip(next);
            if (push) history.pushState(null, '', target);
            window.HeaderMenu?.updateNotificationBadge(next.dataset.unread);

            if (focusFilter || active?.dataset.notificationFilter) {
                const filter = active?.dataset.notificationFilter;
                const filterLink = !focusFilter && [...next.querySelectorAll('.notifications-filters [data-notification-filter]')]
                    .find(link => link.dataset.notificationFilter === filter);
                (filterLink || next.querySelector('.notifications-filters [aria-current="page"]'))?.focus({ preventScroll: true });
            } else if (action && !active.isConnected) {
                const replacement = item
                    ? next.querySelector(`[data-notification-ids="${item.dataset.notificationIds}"]`)
                    : next;
                (replacement?.querySelector(`[data-notification-action="${action}"]`)
                    || replacement?.querySelector('.notification-actions button')
                    || next.querySelector('.notifications-filters [aria-current="page"]'))?.focus({ preventScroll: true });
            }
        } catch (error) {
            if (error.name !== 'AbortError') {
                if (push || historyNavigation) location.assign(target);
                else if (!quiet) showToast('Could not refresh notifications.', { error: true });
            }
        } finally {
            if (navigation === request) {
                navigation = null;
                inbox().removeAttribute('aria-busy');
            }
        }
    }

    function refreshInbox() {
        return navigation ? loadInbox(navigation.target, navigation) : loadInbox();
    }

    async function post(url, action, values = {}, keepalive = false) {
        const response = await fetch(url, { method: 'POST', keepalive, headers: { 'X-CSRF-Token': preferences.dataset.csrf }, body: new URLSearchParams({ action, ...values }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || 'Request failed');
        return result;
    }

    /** Hide a day's heading once every card under it is gone. */
    function tidyDays(root = inbox()) {
        for (const day of root.querySelectorAll('.notification-day')) {
            day.hidden = !day.querySelector('.notification-item:not([hidden])');
        }
    }

    function markItemRead(item) {
        if (!item?.hasAttribute('data-unread')) return false;
        item.removeAttribute('data-unread');
        item.querySelector('.notification-unread-dot')?.remove();
        item.querySelector('[data-notification-action="mark_read"]')?.remove();
        return true;
    }

    async function markRead(item) {
        const ids = item.dataset.notificationIds;
        const focusNext = item.contains(document.activeElement);
        markItemRead(item);
        if (focusNext) item.querySelector('[data-notification-action="delete_notification"]')?.focus();
        try {
            await post('/notifications/', 'mark_read', { notification_ids: ids });
        } catch {
            showToast('Could not mark it as read. Try again.', { error: true });
        }
        refreshInbox();
    }

    async function updateInbox(control, action) {
        control.disabled = true;
        try {
            await post('/notifications/', action);
            if (action === 'clear_all') clearDialog.close();
            await refreshInbox();
        } catch {
            showToast('Could not update notifications. Try again.', { error: true });
        } finally {
            control.disabled = false;
        }
    }

    // Deleting hides the card at once and offers Undo; the delete is sent when the
    // Undo window ends, or straight away if the page is left before then.
    const pendingDeletes = new Set();
    let deleteTimer;

    function deleteItem(item) {
        const ids = item.dataset.notificationIds;
        if (!ids || pendingDeletes.has(ids)) return;
        const next = item.nextElementSibling || item.closest('.notification-day')?.nextElementSibling;
        pendingDeletes.add(ids);
        item.classList.add('is-leaving');
        setTimeout(() => {
            if (!pendingDeletes.has(ids)) return;
            item.hidden = true;
            tidyDays();
        }, 180);
        if (item.contains(document.activeElement)) {
            (next?.querySelector?.('[data-notification-action]') || inbox().querySelector('.notifications-filters [aria-current="page"]'))
                ?.focus({ preventScroll: true });
        }
        clearTimeout(deleteTimer);
        deleteTimer = setTimeout(() => commitDeletes(), UNDO_MS);
        const count = pendingDeletes.size;
        showToast(count === 1 ? 'Notification deleted.' : `${count} notifications deleted.`, {
            action: { label: 'Undo', run: undoDeletes },
            duration: UNDO_MS
        });
    }

    function undoDeletes() {
        clearTimeout(deleteTimer);
        for (const ids of pendingDeletes) {
            const item = inbox().querySelector(`[data-notification-ids="${ids}"]`);
            if (!item) continue;
            item.hidden = false;
            item.classList.remove('is-leaving');
            item.querySelector('.notification-card')?.style.removeProperty('transform');
        }
        pendingDeletes.clear();
        tidyDays();
    }

    async function commitDeletes(keepalive = false) {
        clearTimeout(deleteTimer);
        if (!pendingDeletes.size) return;
        const ids = [...pendingDeletes].join(',');
        try {
            await post('/notifications/', 'delete_notification', { notification_ids: ids }, keepalive);
        } catch {
            if (!keepalive) showToast('Could not delete. Try again.', { error: true });
        } finally {
            pendingDeletes.clear();
        }
        if (!keepalive) refreshInbox();
    }

    window.addEventListener('pagehide', () => commitDeletes(true));

    // Swipe a card sideways to delete it (touch screens).
    let swipe = null;
    let swallowClick = false;

    document.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'touch' || event.target.closest('button')) return;
        const card = event.target.closest('.notification-card');
        if (!card || !inbox().contains(card)) return;
        swipe = { card, id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, active: false };
    });

    document.addEventListener('pointermove', event => {
        if (!swipe || event.pointerId !== swipe.id) return;
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        if (!swipe.active) {
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
                swipe = null;
                return;
            }
            if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            swipe.active = true;
            swipe.card.classList.add('is-swiping');
        }
        swipe.dx = dx;
        swipe.card.style.transform = `translateX(${dx}px)`;
        swipe.card.parentElement.dataset.swipe = dx > 0 ? 'right' : 'left';
    });

    function endSwipe(event, cancelled) {
        if (!swipe || event.pointerId !== swipe.id) return;
        const { card, dx, active } = swipe;
        swipe = null;
        if (!active) return;
        swallowClick = true;
        setTimeout(() => { swallowClick = false; }, 350);
        card.classList.remove('is-swiping');
        if (!cancelled && Math.abs(dx) > Math.min(140, card.offsetWidth * 0.35)) {
            card.style.transform = `translateX(${dx > 0 ? '' : '-'}110%)`;
            deleteItem(card.closest('.notification-item'));
        } else {
            card.style.removeProperty('transform');
        }
    }

    document.addEventListener('pointerup', event => endSwipe(event, false));
    document.addEventListener('pointercancel', event => endSwipe(event, true));
    document.addEventListener('click', event => {
        if (!swallowClick) return;
        event.preventDefault();
        event.stopPropagation();
    }, true);

    // ------------------------------------------------------------- settings

    const categories = [
        ['message', '💬', 'Messages', 'Chat messages and reactions'],
        ['shopping', '🛒', 'Shopping', 'Items added or assigned to you, shared lists'],
        ['calendar', '📅', 'Calendar', 'New events, reminders, birthdays'],
        ['schedule', '⏰', 'Schedule', 'Tasks due and alarms'],
        ['tracking', '📍', 'Location', 'Arrivals, departures, low battery, SOS'],
        ['weather', '🌤️', 'Weather', 'Daily update and weather alerts'],
        ['note', '📝', 'Notes', 'New, shared and mentioned notes'],
        ['system', '⚙️', 'Family & app', 'New members, Who Did That? rounds, tests']
    ];
    const options = [['push_enabled', '📱', 'Phone alert'], ['sound_enabled', '🔊', 'Sound'], ['vibrate_enabled', '📳', 'Vibrate']];
    const deliveryStates = {
        delivered: () => 'received on the device',
        accepted: () => 'accepted by the push service',
        pending: () => 'waiting to be sent',
        skipped: reason => ({
            disabled: 'not sent because phone alerts are off for Weather',
            expired: 'expired before it could be sent',
            device_removed: 'not sent because the device signed out',
            already_read: 'not sent because it was already read'
        })[reason] || 'not sent',
        failed: reason => ({
            invalid_token: 'failed because the device is no longer registered',
            configuration: 'failed because the push service is not set up correctly',
            rejected: 'rejected by the push service'
        })[reason] || 'failed after several attempts'
    };

    function plural(count, word) {
        return `${count} ${word}${count === 1 ? '' : 's'}`;
    }

    function renderWeatherStatus(status) {
        const panel = document.getElementById('weatherStatus');
        if (!panel) return;
        panel.replaceChildren();
        if (!status) {
            panel.hidden = true;
            return;
        }
        const add = (text, warning = false) => {
            const item = document.createElement('li');
            item.textContent = text;
            if (warning) item.className = 'weather-status-warning';
            panel.append(item);
        };
        panel.hidden = false;
        add(status.scheduled ? `Next update ${status.next}.` : 'Daily weather is off. Turn it on and save to get a daily update.');
        if (status.last_sent) add(`Last update ${status.last_sent}.`);
        if (!status.category_enabled) add('Weather notifications are turned off, so no update is created.', true);
        else if (!status.push_enabled) add('Phone alerts are off for Weather, so updates appear only in this inbox.', true);
        if (status.quiet) add('Your update time falls within your quiet hours, so it arrives without sound.');
        const phones = status.devices?.fcm || 0;
        const browsers = status.devices?.web || 0;
        if (phones + browsers === 0) {
            add('No phone or browser is set up for push. Open the Relatives app on your phone, stay signed in and allow notifications.', true);
        } else {
            add('Push goes to ' + [phones && plural(phones, 'phone'), browsers && plural(browsers, 'browser')].filter(Boolean).join(' and ') + '.');
        }
        if (status.delivery) {
            const devices = status.delivery.devices || [];
            const outcome = devices.length
                ? devices.map(device => `${device.channel === 'web' ? 'browser' : 'phone'} ${(deliveryStates[device.state] || (() => device.state))(device.reason)}`).join('; ')
                : 'no device was set up for push at the time';
            const failed = devices.length === 0 || devices.every(device => ['skipped', 'failed'].includes(device.state));
            add(`Last weather alert (${status.delivery.at}): ${outcome}.`, failed);
        }
    }

    async function refreshWeatherStatus() {
        try {
            const response = await fetch(preferencesUrl + '?action=get', { cache: 'no-store' });
            const data = await response.json();
            if (response.ok && data.success) renderWeatherStatus(data.weather_status);
        } catch {
            // The status panel keeps its previous content.
        }
    }

    const clock = (value, fallback) => /^\d{2}:\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 5) : fallback;

    /** Grey out what a switched-off kind or phone alert cannot use. */
    function syncCategory(row) {
        const enabled = row.querySelector('input[name="enabled"]').checked;
        const push = row.querySelector('input[name="push_enabled"]');
        row.toggleAttribute('data-off', !enabled);
        push.disabled = !enabled;
        for (const name of ['sound_enabled', 'vibrate_enabled']) {
            row.querySelector(`input[name="${name}"]`).disabled = !enabled || !push.checked;
        }
    }

    function syncQuiet() {
        const on = preferencesContent.querySelector('[data-setting="quiet"]')?.checked;
        const times = preferencesContent.querySelector('.pref-quiet-times');
        if (!times) return;
        times.toggleAttribute('data-off', !on);
        times.querySelectorAll('input').forEach(input => { input.disabled = !on; });
    }

    function renderPreferences(data) {
        const values = new Map(data.preferences.map(pref => [pref.category, pref]));
        const flag = (category, name, fallback = 1) => Number(values.get(category)?.[name] ?? fallback);
        // Quiet hours are one setting for everything; show the first kind that has them on.
        const quietFrom = categories.find(([category]) => flag(category, 'quiet_hours_enabled', 0))?.[0] || 'message';
        const quietOn = categories.some(([category]) => flag(category, 'quiet_hours_enabled', 0));
        const quietStart = clock(values.get(quietFrom)?.quiet_hours_start, '22:00');
        const quietEnd = clock(values.get(quietFrom)?.quiet_hours_end, '07:00');
        const mixed = new Set(categories.map(([category]) => [
            flag(category, 'quiet_hours_enabled', 0),
            clock(values.get(category)?.quiet_hours_start, '22:00'),
            clock(values.get(category)?.quiet_hours_end, '07:00')
        ].join())).size > 1;
        // Without a saved schedule nothing is sent, so show the update as off.
        const weather = data.weather_schedule || { enabled: 0, notification_time: '07:00:00', include_forecast: 1 };
        const time = clock(weather.notification_time, '07:00');
        const toggle = (name, label, checked) => `
            <label class="pref-toggle">
                <input type="checkbox" name="${name}" ${Number(checked) ? 'checked' : ''}>
                <span>${label}</span>
            </label>`;
        const previews = data.previews_available === false ? '' : `
            <label class="pref-switch">
                <span class="pref-icon" aria-hidden="true">👁️</span>
                <span class="pref-text"><strong>Show previews</strong>
                    <small>Alerts show the message and what happened. When off they show only who it is from, like “Sam · New message”.</small></span>
                <input type="checkbox" role="switch" data-setting="show_previews" ${data.show_previews === false ? '' : 'checked'}>
            </label>`;

        preferencesContent.innerHTML = `
            <section class="pref-section" aria-labelledby="prefAlertsTitle">
                <h3 id="prefAlertsTitle">Alerts</h3>
                ${previews}
                <label class="pref-switch">
                    <span class="pref-icon" aria-hidden="true">🌙</span>
                    <span class="pref-text"><strong>Quiet hours</strong>
                        <small>Alerts still arrive, but silently. Reminders, alarms and SOS alerts still ring.</small></span>
                    <input type="checkbox" role="switch" data-setting="quiet" ${quietOn ? 'checked' : ''}>
                </label>
                <div class="pref-quiet-times">
                    <label>From <input type="time" data-setting="quiet_start" value="${quietStart}"></label>
                    <label>To <input type="time" data-setting="quiet_end" value="${quietEnd}"></label>
                </div>
                ${mixed ? '<p class="pref-hint" id="prefQuietMixed">Your kinds of notification had different quiet hours. A change here gives them all the same quiet hours.</p>' : ''}
            </section>

            <section class="pref-section" aria-labelledby="prefKindsTitle">
                <h3 id="prefKindsTitle">Notify me about</h3>
                <p class="pref-hint">Switch a kind off to stop it completely. Without a phone alert it still appears in this inbox.</p>
                <ul class="pref-list">
                    ${categories.map(([category, icon, title, detail]) => `
                        <li class="pref-category" data-category-row="${category}">
                            <label class="pref-switch">
                                <span class="pref-icon" aria-hidden="true">${icon}</span>
                                <span class="pref-text"><strong>${title}</strong><small>${detail}</small></span>
                                <input type="checkbox" role="switch" name="enabled" data-category="${category}" ${flag(category, 'enabled') ? 'checked' : ''}>
                            </label>
                            <div class="pref-options" role="group" aria-label="${title} alerts">
                                ${options.map(([name, emoji, label]) => `
                                    <label class="pref-chip">
                                        <input type="checkbox" name="${name}" data-category="${category}" ${flag(category, name) ? 'checked' : ''}>
                                        <span><span aria-hidden="true">${emoji}</span> ${label}</span>
                                    </label>`).join('')}
                            </div>
                        </li>`).join('')}
                </ul>
            </section>

            <form id="notificationWeatherForm" class="pref-section" aria-labelledby="prefWeatherTitle">
                <h3 id="prefWeatherTitle">Daily weather update</h3>
                <div class="weather-schedule-form">
                    ${toggle('enabled', 'Send a daily weather update', weather.enabled)}
                    <label class="form-group">Time <input type="time" name="time" value="${time}" required></label>
                    ${toggle('include_forecast', 'Include today’s forecast', weather.include_forecast)}
                </div>
                <ul id="weatherStatus" class="weather-status" aria-live="polite" hidden></ul>
                <div class="preferences-actions">
                    <button type="submit" class="btn btn-primary">Save weather update</button>
                    <button type="button" class="btn" data-notification-action="test_weather">Send weather now</button>
                </div>
            </form>

            <section class="pref-section" aria-labelledby="prefDevicesTitle">
                <h3 id="prefDevicesTitle">Phones and browsers</h3>
                <p class="pref-hint">Alerts go to every phone with the Relatives app signed in and every browser where you allowed them.</p>
                <div class="preferences-actions">
                    <button type="button" class="btn" data-notification-action="test">Send a test alert</button>
                    <a class="btn" href="/profile/notifications.php#deviceAlerts">Set up this device</a>
                </div>
            </section>`;
        preferencesContent.querySelectorAll('.pref-category').forEach(syncCategory);
        syncQuiet();
        renderWeatherStatus(data.weather_status);
    }

    async function showPreferences() {
        if (preferences.open) return;
        preferencesContent.textContent = 'Loading settings…';
        preferences.showModal();
        try {
            const response = await fetch(preferencesUrl + '?action=get', { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok || !data.success) throw new Error('Settings unavailable');
            renderPreferences(data);
        } catch {
            preferencesContent.textContent = 'Could not load settings. Close settings and try again.';
        }
    }

    async function saveQuietHours(control) {
        const field = name => preferencesContent.querySelector(`[data-setting="${name}"]`);
        const enabled = field('quiet').checked;
        const start = field('quiet_start').value;
        const end = field('quiet_end').value;
        if (!start || !end) return;
        if (enabled && start === end) {
            showToast('Choose a different start and end time.', { error: true });
            return;
        }
        syncQuiet();
        control.disabled = true;
        try {
            const result = await post(preferencesUrl, 'update_quiet_hours', { enabled: enabled ? '1' : '0', start, end });
            field('quiet_start').defaultValue = start;
            field('quiet_end').defaultValue = end;
            field('quiet').defaultChecked = enabled;
            document.getElementById('prefQuietMixed')?.remove();
            showToast(enabled ? `Quiet from ${start} to ${end}.` : 'Quiet hours off.');
            renderWeatherStatus(result.data?.weather_status);
        } catch (error) {
            field('quiet').checked = field('quiet').defaultChecked;
            field('quiet_start').value = field('quiet_start').defaultValue;
            field('quiet_end').value = field('quiet_end').defaultValue;
            syncQuiet();
            showToast(error.message === 'Request failed' ? 'Could not save quiet hours.' : error.message, { error: true });
        } finally {
            control.disabled = false;
            syncQuiet();
        }
    }

    preferences.addEventListener('change', async event => {
        const control = event.target;
        const setting = control.dataset.setting;
        if (setting === 'show_previews') {
            control.disabled = true;
            try {
                await post(preferencesUrl, 'update_previews', { show_previews: control.checked ? '1' : '0' });
                showToast(control.checked ? 'Alerts will show previews.' : 'Alerts will show only who it is from.');
            } catch (error) {
                control.checked = !control.checked;
                showToast(error.message === 'Request failed' ? 'Could not save the setting.' : error.message, { error: true });
            } finally {
                control.disabled = false;
            }
            return;
        }
        if (setting === 'quiet' || setting === 'quiet_start' || setting === 'quiet_end') {
            saveQuietHours(control);
            return;
        }
        if (!control.matches('input[data-category]')) return;
        const row = control.closest('.pref-category');
        control.disabled = true;
        try {
            await post(preferencesUrl, 'update', {
                category: control.dataset.category,
                settings: JSON.stringify({ [control.name]: Number(control.checked) })
            });
            showToast('Saved.', { duration: 1500 });
            if (control.dataset.category === 'weather') refreshWeatherStatus();
        } catch {
            control.checked = !control.checked;
            showToast('Could not save the setting.', { error: true });
        } finally {
            control.disabled = false;
            if (row) syncCategory(row);
        }
    });

    preferences.addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.target;
        const submit = event.submitter || form.querySelector('[type="submit"]');
        if (submit.disabled) return;
        submit.disabled = true;
        try {
            const result = await post(preferencesUrl, 'update_weather_schedule', {
                time: form.elements.time.value,
                enabled: Number(form.elements.enabled.checked),
                include_forecast: Number(form.elements.include_forecast.checked)
            });
            renderWeatherStatus(result.weather_status);
            showToast('Daily weather update saved.');
        } catch (error) {
            showToast(error.message === 'Request failed' ? 'Could not save the weather update.' : error.message, { error: true });
        } finally {
            submit.disabled = false;
        }
    });

    async function sendTest(button, action) {
        button.disabled = true;
        try {
            const result = await post(preferencesUrl, action);
            showToast(result.message || 'Test sent.', { error: result.data?.devices === 0 });
            await refreshInbox();
            // Give the push service a moment, then show what happened to the alert.
            if (action === 'test_weather') setTimeout(refreshWeatherStatus, 4000);
        } catch (error) {
            showToast(error.message || 'Could not send the test.', { error: true });
        } finally {
            button.disabled = false;
        }
    }

    // --------------------------------------------------------------- clicks

    document.addEventListener('click', async event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const filter = event.target.closest('[data-notification-filter]');
        if (filter) {
            event.preventDefault();
            if (filter.href !== location.href) {
                commitDeletes();
                loadInbox(filter.href, { push: true, focusFilter: true });
            }
            return;
        }
        const control = event.target.closest('[data-notification-action]');
        if (!control) return;
        const action = control.dataset.notificationAction;
        const item = control.closest('[data-notification-ids]');
        switch (action) {
            case 'preferences': showPreferences(); break;
            case 'confirm_clear': clearDialog.showModal(); break;
            case 'close': control.closest('dialog').close(); break;
            case 'open':
                // The link opens the page; the card is read from now on.
                if (markItemRead(item)) {
                    post('/notifications/', 'mark_read', { notification_ids: item.dataset.notificationIds }, true).catch(() => {});
                }
                break;
            case 'test':
            case 'test_weather': sendTest(control, action); break;
            case 'mark_read': markRead(item); break;
            case 'delete_notification': deleteItem(item); break;
            case 'mark_all_read':
            case 'clear_all': updateInbox(control, action); break;
        }
    });

    window.addEventListener('popstate', () => {
        commitDeletes();
        loadInbox(location.href, { focusFilter: true, historyNavigation: true });
    });

    function refreshIfVisible() {
        if (!document.hidden && !navigation && !swipe && !pendingDeletes.size
            && !document.querySelector('.notifications-dialog[open]')) {
            loadInbox(location.href, { quiet: true });
        }
    }
    window.addEventListener('relativesnotification', refreshIfVisible);
    window.addEventListener('online', refreshIfVisible);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) commitDeletes(true);
        else refreshIfVisible();
    });
    setInterval(refreshIfVisible, 5000);
    showCurrentChip(inbox());
})();
