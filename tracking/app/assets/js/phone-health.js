/**
 * Tracking settings: the family's phones. Shows whether each phone can start location sharing
 * by itself, when it was last heard from and how it answered its last push, and lets a family
 * member send one test push to a phone. Data: /tracking/api/phone_health.php.
 */
(function () {
    'use strict';

    var list = document.getElementById('phoneHealthList');
    if (!list) return;
    var note = document.getElementById('phoneHealthNote');
    var config = window.TrackingConfig || {};
    var api = (config.apiBase || '/tracking/api') + '/phone_health.php';
    var TEST_WAIT_MS = 20000;
    var clockOffset = 0;      // server clock minus this device's clock
    var test = null;          // { userId, testMs, deadline, message, done }
    var refreshTimer = null;
    var loading = false;
    var lastData = null;
    var quietMs = 25 * 60 * 1000;   // the server's own figure replaces this once loaded

    // [badge class, badge text, what to do on that phone]
    var VERDICTS = {
        ready: ['ok', 'Starts by itself', ''],
        background_location: ['fix', 'Only while Relatives is open',
            'On that phone, set Location for Relatives to “Allow all the time”. Until then it cannot join the live map or send zone alerts while the app is closed.'],
        battery: ['warn', 'May start late',
            'On that phone, set Battery for Relatives to “Unrestricted”. Battery saving stops location sharing after a while and can hold back the push that restarts it.'],
        notifications: ['fix', 'Needs notifications on',
            'Turn notifications for Relatives back on: location sharing needs its notification to run.'],
        location_off: ['fix', 'Needs location on',
            'Location is switched off on that phone, or Relatives has no location permission.'],
        off: ['off', 'Sharing is paused on that phone', 'Open Relatives → Tracking on that phone and turn sharing on.']
    };
    var RESULTS = {
        alive: 'Sharing is running.',
        revived: 'Sharing had stopped and was started again.',
        joining: 'It joined the live map.',
        open_required: 'The phone answered but could not start sharing by itself.'
    };

    // Some makes of phone close background apps with a setting of their own, which Android's
    // "Unrestricted" battery setting does not cover and the app cannot read. Menu names differ a
    // little between models, so each tip also says what to search for.
    var MAKER_TIPS = [
        [/^(honor|huawei)\b/i, 'Honor and Huawei phones close background apps unless told not to. On that phone open Settings, '
            + 'search for “launch”, open App launch (Launch manager on newer phones), find Relatives, switch off '
            + '“Manage automatically” and leave Auto-launch, Secondary launch and Run in background switched on.'],
        [/^samsung\b/i, 'On a Samsung phone open Settings → Battery → Background usage limits → Never sleeping apps and add '
            + 'Relatives. When Samsung offers to put Relatives to sleep because it runs in the background, choose not to.'],
        [/^(xiaomi|redmi|poco)\b/i, 'On a Xiaomi, Redmi or POCO phone open Settings → Apps → Manage apps → Relatives, switch '
            + 'Autostart on and set Battery saver to “No restrictions”.'],
        [/^(oppo|realme|oneplus)\b/i, 'On an OPPO, realme or OnePlus phone open Settings → Apps → Relatives → Battery usage and '
            + 'allow background activity and auto-launch.'],
        [/^(vivo|iqoo)\b/i, 'On a vivo phone open Settings → Battery → Background power consumption and allow Relatives, and '
            + 'allow it under Autostart.']
    ];
    // These makes stop apps even when Android reports that everything is allowed.
    var STRICT_MAKERS = /^(honor|huawei|xiaomi|redmi|poco|oppo|realme|vivo|iqoo)\b/i;

    function makerTip(phone) {
        var maker = phone && typeof phone.maker === 'string' ? phone.maker.trim() : '';
        for (var i = 0; i < MAKER_TIPS.length; i++) {
            if (MAKER_TIPS[i][0].test(maker)) return MAKER_TIPS[i][1];
        }
        return '';
    }

    function serverNow() {
        return Date.now() + clockOffset;
    }

    function ago(ms) {
        if (!ms) return 'never';
        var seconds = Math.max(0, (serverNow() - ms) / 1000);
        if (seconds < 60) return Math.floor(seconds) + ' s ago';
        if (seconds < 3600) return Math.floor(seconds / 60) + ' min ago';
        if (seconds < 86400) return Math.floor(seconds / 3600) + ' h ago';
        return Math.floor(seconds / 86400) + ' d ago';
    }

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function verdictFor(member) {
        var phone = member.phone;
        if (!member.location_sharing) return ['off', 'Sharing is off', 'This person turned location sharing off in their account.'];
        if (!phone) return ['off', 'No phone signed in', 'Sign in to the Relatives app on their phone and turn on location sharing.'];
        if (!phone.reports) {
            if (phone.capability === 'paused') return VERDICTS.off;
            return ['off', 'Not reported', 'Update the Relatives app on that phone to see whether it can start by itself.'];
        }
        if (phone.auto_start === 'ready') return quietVerdict(phone) || VERDICTS.ready;
        return Object.prototype.hasOwnProperty.call(VERDICTS, phone.auto_start) ? VERDICTS[phone.auto_start]
            : ['off', 'Not reported', 'Open Relatives on that phone once so it can report its settings.'];
    }

    // A phone whose settings allow it to start by itself, yet has gone quiet: say so instead of
    // showing it as healthy. A sharing phone checks in at least every ten minutes.
    function quietVerdict(phone) {
        var heard = phone.heard_ms || phone.health_ms || 0;
        if (serverNow() - heard < quietMs) return null;
        var asked = phone.revives > 0 && phone.revive_ms && phone.revive_ms >= heard;
        if (asked && phone.push_ms && phone.push_ms >= phone.revive_ms && phone.push_result === 'open_required') {
            return ['warn', 'Answers, needs opening',
                'This phone answers, but Android will not let it start sharing by itself. Open Relatives on that phone once.'];
        }
        if (asked) {
            return ['warn', 'Not reachable right now',
                'Asked to start again ' + (phone.revives === 1 ? 'once' : phone.revives + ' times') + ', last ' + ago(phone.revive_ms)
                + ', with no reply. It may be switched off, out of signal, or held asleep by its battery settings. '
                + 'Opening Relatives on that phone brings it back.'];
        }
        // Nothing has been asked of it yet (the watchdog is off, or its turn has not come).
        // Android's Doze can delay one check-in, so wait for a second before saying anything.
        if (serverNow() - heard < quietMs * 2) return null;
        return ['warn', 'No recent check-in', 'Not heard from for longer than expected. Use “Test this phone”, or open Relatives on that phone once.'];
    }

    function pushLine(phone) {
        if (!phone.push_ms) return phone.reports ? 'No push answered yet' : '';
        var text = 'Last push answered ' + ago(phone.push_ms);
        if (phone.push_priority === 'normal') text += ', delivered late (lowered priority)';
        return text + '. ' + (RESULTS[phone.push_result] || '');
    }

    function row(member) {
        var phone = member.phone;
        var verdict = verdictFor(member);
        var item = element('div', 'phone-health-row');
        var head = element('div', 'phone-health-head');
        head.appendChild(element('span', 'phone-health-name', member.name || 'Family member'));
        head.appendChild(element('span', 'phone-health-badge ' + verdict[0], verdict[1]));
        item.appendChild(head);
        if (verdict[2]) item.appendChild(element('p', 'phone-health-fix', verdict[2]));
        if (!phone || !member.location_sharing) return item;
        // The maker's own setting: always for makes that stop apps silently, otherwise once the
        // phone shows the symptom (gone quiet, or its pushes arrive late).
        var tip = makerTip(phone);
        if (tip && (verdict[0] === 'warn' || phone.push_priority === 'normal' || STRICT_MAKERS.test(phone.maker.trim()))) {
            item.appendChild(element('p', 'phone-health-fix', tip));
        }

        var facts = element('ul', 'phone-health-facts');
        facts.appendChild(element('li', '', 'Last heard from ' + ago(phone.heard_ms)));
        var push = pushLine(phone);
        if (push) facts.appendChild(element('li', '', push));
        var about = [];
        if (phone.maker) about.push(phone.maker);
        if (phone.os_version) about.push(phone.os_version);
        if (phone.app_version) about.push('App ' + phone.app_version);
        if (phone.phones > 1) about.push(phone.phones + ' phones signed in');
        if (about.length) facts.appendChild(element('li', '', about.join(' · ')));
        item.appendChild(facts);

        if (phone.can_test) {
            var actions = element('div', 'phone-health-actions');
            var button = element('button', 'phone-health-test', 'Test this phone');
            button.type = 'button';
            var running = test && test.userId === member.user_id;
            button.disabled = !!(test && !test.done);
            button.addEventListener('click', function () { startTest(member.user_id); });
            actions.appendChild(button);
            var result = element('span', 'phone-health-result', running ? test.message : '');
            result.setAttribute('role', 'status');
            actions.appendChild(result);
            item.appendChild(actions);
        }
        return item;
    }

    function render(data) {
        list.textContent = '';
        if (!data.available) {
            list.appendChild(element('p', 'phone-health-empty', 'Phone status is not available on this server yet.'));
            return;
        }
        if (!data.tracking_on) {
            list.appendChild(element('p', 'phone-health-empty', 'Family tracking is off.'));
            return;
        }
        if (data.watchdog && data.watchdog.quiet_ms > 0) quietMs = data.watchdog.quiet_ms;
        data.phones.forEach(function (member) { list.appendChild(row(member)); });
        if (note) {
            var watchdog = data.watchdog;
            note.hidden = !watchdog;
            if (watchdog) {
                note.textContent = !watchdog.enabled ? 'Automatic restart of quiet phones is switched off.'
                    : 'A phone that goes quiet for ' + Math.round(watchdog.quiet_ms / 60000) + ' minutes is asked to start again'
                        + (watchdog.last_run_ms ? ' (last checked ' + ago(watchdog.last_run_ms) + ').' : '.');
            }
        }
    }

    function finishTest(message) {
        if (!test) return;
        test.message = message;
        test.done = true;
    }

    // Only a push answered after the test was sent counts: testMs is set once the server sent it.
    function judgeTest(data) {
        if (!test || test.done || !test.testMs) return;
        var member = data.phones.filter(function (item) { return item.user_id === test.userId; })[0];
        var phone = member && member.phone;
        if (phone && phone.push_ms && phone.push_ms >= test.testMs) {
            var seconds = Math.max(1, Math.round((phone.push_ms - test.testMs) / 1000));
            var late = phone.push_priority === 'normal' ? ' It arrived at lowered priority, which cannot start a stopped phone.' : '';
            finishTest('Answered in ' + seconds + ' s. ' + (RESULTS[phone.push_result] || '') + late);
        } else if (Date.now() >= test.deadline) {
            finishTest('No answer in ' + TEST_WAIT_MS / 1000 + ' seconds. The push did not reach the phone: it may be off, '
                + 'without data, or held asleep by its battery settings.' + (makerTip(phone) ? ' See the note above for this make of phone.' : ''));
        }
    }

    function load() {
        if (loading || document.hidden) return;
        loading = true;
        fetch(api, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
            .then(function (response) { return response.ok ? response.json() : Promise.reject(response.status); })
            .then(function (body) {
                if (!body || !body.success || !body.data) return Promise.reject(0);
                clockOffset = (body.data.server_time_ms || Date.now()) - Date.now();
                lastData = body.data;
                judgeTest(lastData);
                render(lastData);
            })
            .catch(function () {
                if (!list.querySelector('.phone-health-row')) {
                    list.textContent = '';
                    list.appendChild(element('p', 'phone-health-empty', 'Could not load phone status. Check your connection.'));
                }
            })
            .then(function () {
                loading = false;
                schedule();
            });
    }

    function schedule() {
        clearTimeout(refreshTimer);
        if (document.hidden) return;
        refreshTimer = setTimeout(load, test && !test.done ? 2000 : 30000);
    }

    function startTest(userId) {
        if (test && !test.done) return;
        test = { userId: userId, testMs: 0, deadline: Date.now() + TEST_WAIT_MS, message: 'Sending…', done: false };
        fetch(api, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': config.csrf || '' },
            body: JSON.stringify({ action: 'test', user_id: userId })
        }).then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (body) {
                if (response.status === 429) return finishTest('Wait a minute before testing this phone again.');
                if (response.status === 409) return finishTest('This phone cannot be tested until its app is updated.');
                if (!response.ok || !body.success) return finishTest('The test could not be sent. Reload this page and try again.');
                if (!body.data.sent) return finishTest('The push could not be sent just now. Try again in a minute.');
                test.testMs = body.data.test_ms;
                test.deadline = Date.now() + TEST_WAIT_MS;
                test.message = 'Sent. Waiting for the phone to answer…';
            });
        }).catch(function () {
            finishTest('The test could not be sent. Check your connection.');
        }).then(function () {
            if (lastData) render(lastData);
            clearTimeout(refreshTimer);
            load();
        });
        if (lastData) render(lastData);
    }

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) clearTimeout(refreshTimer);
        else load();
    });
    load();
})();
