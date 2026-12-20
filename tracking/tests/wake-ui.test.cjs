const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const page = fs.readFileSync(new URL('../app/index.php', `file://${__filename}`), 'utf8');
const handler = page.slice(page.indexOf('    var wakeFab ='), page.indexOf('    // ── TRACKING INTEGRATION'));
const liveHandler = page.slice(page.indexOf('    function liveViewerOptions'), page.indexOf('    function startPolling()'));

const autoJoinSteps = page.slice(page.indexOf('    var AUTO_JOIN_STEPS = {'), page.indexOf('    var webPollOwner'));
const sharingButton = page.slice(page.indexOf('    function updateNativeSharingButton(nextMode) {'), page.indexOf('    function trackingSetupState(mode) {'));

const statusText = page.slice(page.indexOf('    // ── PHONE STATUS TEXT'), page.indexOf('    function updateLocationAges()'));

// The status lines of one member row, as the map shows them `sinceOpen` ms after it was opened.
function phoneStatus(member, { sinceOpen = 10_000, live = true } = {}) {
    const now = 1_000_000;
    const context = vm.createContext({
        liveViewer: { started: 0 }, performance: { now: () => sinceOpen },
        serverNow: () => now, liveLeaseActive: () => live,
        captureTime: item => item.recorded_at_ms || 0,
        positionFresh: item => !!item.has_location && now - (item.recorded_at_ms || 0) < 20_000,
        needsAppUpdate: () => false, getStatusClass: () => 'idle',
        formatTimeAgo(timestamp) {
            const seconds = Math.max(0, (now - timestamp) / 1000);
            return seconds < 60 ? Math.floor(seconds) + 's ago' : Math.floor(seconds / 60) + 'm ago';
        },
    });
    vm.runInContext(statusText, context);
    const row = { location_sharing: true, has_location: true, recorded_at_ms: now - 7 * 3600_000, ...member };
    return { phone: context.livePhoneText(row), age: context.memberAgeText(row) };
}

function harness(replies, { nativeMode = 'enabled', own = null } = {}) {
    let clock = 0;
    let localWakes = 0;
    let mapReads = 0;
    let busy = false;
    const requests = [];
    const wakeFab = {
        setAttribute: () => { busy = true; },
        removeAttribute: () => { busy = false; },
        addEventListener() {},
    };
    const context = vm.createContext({
        window: { TrackingConfig: { apiBase: '/tracking/api', wakeCsrf: 'csrf', userId: 1 } },
        document: { hidden: false, getElementById: () => wakeFab },
        nativeBridge: { getTrackingMode: () => nativeMode, refreshMyLocation() { localWakes++; } },
        isNativeApp: true,
        _members: own ? [own] : [],
        mapPolicy: { mode: 1 },
        AbortController, crypto: webcrypto, performance: { now: () => clock }, encodeURIComponent,
        setTimeout() {}, clearTimeout() {}, clearFamilySnapshot() {},
        serverNow: () => 100_000 + clock, captureTime: member => member.recorded_at_ms,
        fetchMembers() { mapReads++; },
        fetch: async (path, options) => {
            requests.push([path, options?.body ? JSON.parse(options.body) : null]);
            const [status, body] = replies.shift();
            return { status, ok: status < 400, json: async () => body };
        }
    });
    vm.runInContext(handler, context);
    return { context, requests, busy: () => busy, localWakes: () => localWakes, mapReads: () => mapReads,
        advance(ms) { clock += ms; } };
}

test('manual Wake refreshes this sharing phone with no message even without remote targets', async () => {
    const ui = harness([[200, { success: true, data: { complete: true } }]]);
    await ui.context.refreshFamily('manual');
    assert.equal(ui.requests[0][1].mode, 'manual');
    assert.equal(ui.requests[0][1].refreshing_local, true);
    assert.equal(ui.localWakes(), 1);
    assert.equal(ui.busy(), true);
    await ui.context.refreshFamily('manual');
    assert.equal(ui.requests.length, 1);
    ui.context._members = [{ user_id: 1, recorded_at_ms: 100_001 }];
    await ui.context.checkWakeStatus();
    assert.equal(ui.busy(), false);
    assert.doesNotMatch(page, /id="wakeResult"|Sending Wake request|showToast\('Refreshing this phone/);
});

test('opening with a fresh own fix requests stale remote members once without reacquiring locally', async () => {
    const ui = harness([[200, { success: true, data: { complete: true } }]],
        { own: { user_id: 1, has_location: true, recorded_at_ms: 99_000 } });
    ui.context.automaticWakePending = true;
    ui.context.automaticallyRefreshFamily();
    await new Promise(resolve => setImmediate(resolve));
    ui.context.automaticWakePending = true;
    ui.context.automaticallyRefreshFamily();
    assert.equal(ui.requests[0][1].mode, 'automatic');
    assert.equal(ui.requests[0][1].refreshing_local, false);
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.localWakes(), 0);
});

test('the displayed map refreshes as a confirmed fix arrives', async () => {
    const request = { request_id: 'wake', remaining_ms: 50000, complete: false,
        targets: [{ user_id: 2, state: 'received' }] };
    const ui = harness([
        [200, { success: true, data: request }],
        [200, { success: true, data: { ...request, complete: true,
            targets: [{ user_id: 2, state: 'refreshed', recorded_at_ms: 100_123 }] } }],
    ], { nativeMode: 'paused' });
    await ui.context.refreshFamily('manual');
    assert.equal(ui.localWakes(), 0);
    assert.equal(ui.busy(), false);
    assert.equal(ui.mapReads(), 2);
});

test('a remote failure leaves the last shown location and ends quietly', async () => {
    const ui = harness([[503, {}]], { nativeMode: 'paused' });
    await ui.context.refreshFamily('manual');
    assert.equal(ui.busy(), false);
    assert.equal(ui.localWakes(), 0);
    assert.equal(ui.mapReads(), 1);
});

test('a sharing stationary browser checks in every 30 seconds until the viewer lease expires', async () => {
    let now = 0;
    let pending;
    const requests = [];
    const viewer = { id: 'viewer', lease: { id: 'family-session', pulse_ms: 30_000 }, expiresAt: 75_000 };
    const context = vm.createContext({
        isNativeApp: false, document: { hidden: false }, liveViewer: viewer, browserWatchId: 1,
        mapPolicy: { allowed: true }, browserDeviceId: 'web-device', latestPos: null, lastBrowserPulse: null,
        performance: { now: () => now },
        setTimeout(callback, delay) { pending = { callback, at: now + delay }; return pending; },
        async wakeRequest(path, options) { requests.push([now, path, JSON.parse(options.body)]); },
    });
    vm.runInContext(liveHandler, context);
    context.scheduleBrowserPulse(viewer);
    context.scheduleBrowserPulse(viewer);
    for (let i = 0; i < 4; i++) {
        now = pending.at;
        pending.callback();
    }
    assert.deepEqual(requests.map(request => request[0]), [0, 30_000, 60_000]);
    assert.deepEqual(requests[0].slice(1), ['/batch.php', {
        locations: [], live_pulse: { session_id: 'family-session', device_id: 'device' },
    }]);
});

test('a delayed start response releases a viewer after the Tracking screen has closed', async () => {
    const viewer = { id: 'viewer', lease: null };
    let finish;
    const requests = [];
    const context = vm.createContext({
        window: { TrackingConfig: { apiBase: '/tracking/api', wakeCsrf: 'csrf' } },
        document: { hidden: false }, liveViewer: viewer,
        wakeRequest: () => new Promise(resolve => { finish = resolve; }),
        async fetch(path, options) { requests.push([path, JSON.parse(options.body), options.keepalive]); },
    });
    vm.runInContext(liveHandler, context);
    const request = context.renewLiveViewer(viewer);
    context.liveViewer = null;
    finish({ session: { id: 'family-session' } });
    await request;
    assert.deepEqual(requests, [['/tracking/api/live_session.php', { viewer_id: 'viewer', action: 'leave' }, true]]);
});

test('an invited phone that has not answered says so, with the setting its owner must change', () => {
    const invited = { state: 'starting', last_seen_ms: null, answered: false, reason: null };
    assert.equal(phoneStatus({ live_phone: invited }).phone, 'Waking phone…');
    assert.equal(phoneStatus({ live_phone: invited }, { sinceOpen: 50_000 }).phone, 'Waiting · phone asleep or offline');
    assert.equal(phoneStatus({ live_phone: invited, phone_health: { auto_start: 'background_location' } }, { sinceOpen: 50_000 }).phone,
        'Waiting · set Location to Allow all the time');
    assert.equal(phoneStatus({ live_phone: invited, phone_health: { auto_start: 'ready' } }, { sinceOpen: 50_000 }).phone,
        'Waiting · phone asleep or offline');
    assert.equal(phoneStatus({ live_phone: { ...invited, answered: true } }, { sinceOpen: 50_000 }).phone,
        'Phone answered · getting position');
    assert.doesNotMatch(page, /'Waiting for phone'|'Starting'/);
});

test('a phone Android would not start names its own reason, ahead of an older report', () => {
    const blocked = { state: 'open_required', last_seen_ms: null, answered: true, reason: 'battery' };
    assert.equal(phoneStatus({ live_phone: blocked, phone_health: { auto_start: 'background_location' } }).phone,
        'Open Relatives on this phone · set Battery to Unrestricted');
    assert.equal(phoneStatus({ live_phone: { ...blocked, reason: null } }).phone, 'Open Relatives on this phone to join');
    // A reason the page does not know, or one that names an object property, adds nothing.
    assert.equal(phoneStatus({ live_phone: { ...blocked, reason: 'constructor' } }).phone, 'Open Relatives on this phone to join');
    assert.equal(phoneStatus({ live_phone: null, phone_health: { auto_start: 'off' } }).phone, 'Not joining · sharing is paused there');
    assert.equal(phoneStatus({ live_phone: null }).phone, 'Open Tracking to join');
    assert.equal(phoneStatus({ live_phone: blocked, location_sharing: false }).phone, '');
    assert.equal(phoneStatus({ live_phone: blocked }, { live: false }).phone, '');
});

test('a live phone that is standing still reads as live, not as a stale position', () => {
    const now = 1_000_000;
    const still = { state: 'live', last_seen_ms: now - 4000, phones: 1, live_phones: 1 };
    const resting = phoneStatus({ live_phone: still });
    assert.equal(resting.phone, 'Live · standing still, checked in 4s ago');
    assert.equal(resting.age, 'Position from 420m ago');
    const joining = phoneStatus({ live_phone: still, recorded_at_ms: now - 27_000 });
    assert.equal(joining.phone, 'Connected · position 27s ago');
    assert.equal(joining.age, 'Location 27s ago');
    assert.equal(phoneStatus({ live_phone: still, recorded_at_ms: now - 3000 }).phone, 'Live');
    assert.equal(phoneStatus({ live_phone: still, recorded_at_ms: now - 3000, approximate: true }).phone,
        'Live · no GPS fix on this phone yet');
    assert.equal(phoneStatus({ live_phone: { ...still, last_seen_ms: now - 90_000 } }).phone, 'Delayed · Phone checked in 1m ago');
    assert.equal(phoneStatus({ live_phone: { state: 'starting', last_seen_ms: null } }).age, 'Location 420m ago');
});

// The "Family phones" settings panel as it renders one reply of phone_health.php.
async function phonePanel(phones) {
    const now = 1_700_000_000_000;
    const node = () => ({
        className: '', textContent: '', children: [],
        appendChild(child) { this.children.push(child); return child; },
        setAttribute() {}, addEventListener() {}, querySelector: () => null,
    });
    const list = node();
    const context = vm.createContext({
        window: { TrackingConfig: { apiBase: '/tracking/api', csrf: 'csrf' } },
        document: {
            hidden: false, addEventListener() {}, createElement: node,
            getElementById: id => (id === 'phoneHealthList' ? list : null),
        },
        Date: class extends Date { static now() { return now; } },
        setTimeout() {}, clearTimeout() {},
        fetch: async () => ({ ok: true, json: async () => ({ success: true, data: {
            available: true, tracking_on: true, server_time_ms: now, phones,
            watchdog: { enabled: true, last_run_ms: now - 60_000, quiet_ms: 900_000 },
        } }) }),
    });
    vm.runInContext(fs.readFileSync(new URL('../app/assets/js/phone-health.js', `file://${__filename}`), 'utf8'), context);
    await new Promise(resolve => setImmediate(resolve));
    return { now, rows: list.children.map(row => ({
        badge: row.children[0].children[1].textContent,
        kind: row.children[0].children[1].className.split(' ').pop(),
        fix: row.children.filter(child => child.className === 'phone-health-fix').map(child => child.textContent).join(' '),
    })) };
}

test('the Family phones panel does not call a silent phone healthy', async () => {
    const now = 1_700_000_000_000;
    const phone = extra => ({ user_id: 1, name: 'Member', location_sharing: true, phone: {
        sharing: true, capability: 'silent_ready', reports: true, can_test: true, auto_start: 'ready',
        health_ms: now - 86_400_000, heard_ms: now - 60_000, push_ms: null, push_result: null,
        revive_ms: null, revives: 0, phones: 1, ...extra } });
    const { rows } = await phonePanel([
        phone({}),
        phone({ heard_ms: now - 86_400_000, revive_ms: now - 3_600_000, revives: 3 }),
        phone({ heard_ms: now - 86_400_000, revive_ms: now - 3_600_000, revives: 1,
            push_ms: now - 3_590_000, push_result: 'open_required' }),
        phone({ heard_ms: now - 7_200_000 }),
        // Quiet for one missed check-in and nothing asked of it yet: Doze delays, so say nothing.
        phone({ heard_ms: now - 1_000_000 }),
        // An answered restart request from before the phone was last heard from no longer counts.
        phone({ heard_ms: now - 600_000, revive_ms: now - 3_600_000, revives: 2 }),
        phone({ auto_start: 'battery', heard_ms: now - 86_400_000 }),
    ]);
    assert.deepEqual(rows.map(row => [row.kind, row.badge]), [
        ['ok', 'Starts by itself'], ['warn', 'Not reachable right now'], ['warn', 'Answers, needs opening'],
        ['warn', 'No recent check-in'], ['ok', 'Starts by itself'], ['ok', 'Starts by itself'],
        ['warn', 'May start late'],
    ]);
    assert.match(rows[1].fix, /^Asked to start again 3 times, last 1 h ago, with no reply\./);
    assert.match(rows[1].fix, /held asleep by its battery settings/);
    assert.equal(rows[0].fix, '');
});

test('the Family phones panel names the setting of the phone\'s own maker', async () => {
    const now = 1_700_000_000_000;
    const phone = extra => ({ user_id: 1, name: 'Member', location_sharing: true, phone: {
        sharing: true, capability: 'silent_ready', reports: true, can_test: true, auto_start: 'ready',
        health_ms: now - 60_000, heard_ms: now - 60_000, push_ms: null, push_result: null,
        revive_ms: null, revives: 0, phones: 1, ...extra } });
    const { rows } = await phonePanel([
        // These makes close background apps even when Android reports everything as allowed.
        phone({ maker: 'HONOR CRT-LX1' }),
        phone({ maker: 'samsung SM-A546E' }),
        phone({ maker: 'samsung SM-A546E', heard_ms: now - 86_400_000, revive_ms: now - 3_600_000, revives: 2 }),
        phone({ maker: 'samsung SM-A546E', push_ms: now - 30_000, push_result: 'alive', push_priority: 'normal' }),
        phone({ maker: 'Google Pixel 8', heard_ms: now - 86_400_000, revive_ms: now - 3_600_000, revives: 2 }),
        phone({ maker: null }),
    ]);
    assert.deepEqual(rows.map(row => row.badge), ['Starts by itself', 'Starts by itself', 'Not reachable right now',
        'Starts by itself', 'Not reachable right now', 'Starts by itself']);
    assert.match(rows[0].fix, /App launch .*Manage automatically/);
    assert.equal(rows[1].fix, '');
    assert.match(rows[2].fix, /with no reply\..*Never sleeping apps/);
    assert.match(rows[3].fix, /Never sleeping apps/);
    assert.doesNotMatch(rows[4].fix, /Samsung|Honor/);
    assert.equal(rows[5].fix, '');
});

// The sharing button of the map page as it runs inside an app whose bridge is `bridge`.
function sharingButton_(bridge, mode) {
    const element = () => ({ hidden: false, disabled: false, textContent: '', title: '', dataset: {} });
    const elements = { nativeLocationSharing: element(), refreshMyLocation: element(),
        finishTrackingSetup: element(), trackingStatus: element() };
    const context = vm.createContext({
        document: { getElementById: id => elements[id] || null },
        nativeBridge: bridge, activeNativeModes: ['enabled', 'battery_saver', 'approximate'], nativeTrackingStatus: '',
        localTrackingStatus: '', updateTrackingSetup() {},
    });
    vm.runInContext(autoJoinSteps + sharingButton, context);
    context.updateNativeSharingButton(mode);
    return elements;
}

test('a bridge older than 1.9.9 still gets its sharing button updated', () => {
    // Android 1.9.8 and the iPhone app have no getAutoJoin; the call used to throw part-way through.
    const old = { getTrackingMode: () => 'enabled' };
    const elements = sharingButton_(old, 'enabled');
    assert.equal(elements.nativeLocationSharing.textContent, 'Stop sharing');
    assert.equal(elements.finishTrackingSetup.hidden, true);
});

test('a 1.9.9 bridge shows Finish setup for the one setting that is missing', () => {
    const bridge = reason => ({ getTrackingMode: () => 'enabled', getAutoJoin: () => reason });
    let elements = sharingButton_(bridge('battery'), 'enabled');
    assert.equal(elements.finishTrackingSetup.hidden, false);
    assert.equal(elements.finishTrackingSetup.textContent, 'Finish setup · Allow background use');
    assert.equal(elements.finishTrackingSetup.dataset.reason, 'battery');
    elements = sharingButton_(bridge('ready'), 'enabled');
    assert.equal(elements.finishTrackingSetup.hidden, true);
    elements = sharingButton_(bridge('battery'), 'disabled');
    assert.equal(elements.finishTrackingSetup.hidden, true);
});

test('every inline script on the map page compiles', () => {
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
    assert.ok(scripts.length >= 3);
    for (const script of scripts) {
        // PHP echoes stand for literal values in the served page.
        assert.doesNotThrow(() => new vm.Script(script.replace(/<\?php[\s\S]*?\?>/g, '0')));
    }
});

test('the code slices these tests run are still present once and in order', () => {
    const markers = ['    // ── PHONE STATUS TEXT', '    function updateLocationAges()', '    var wakeFab =',
        '    // ── TRACKING INTEGRATION', '    function liveViewerOptions', '    function startPolling()'];
    for (const marker of ['    var AUTO_JOIN_STEPS = {', '    var webPollOwner', '    function updateNativeSharingButton(nextMode) {',
        '    function trackingSetupState(mode) {']) {
        assert.equal(page.indexOf(marker, page.indexOf(marker) + 1), -1, marker);
        assert.ok(page.indexOf(marker) > 0, marker);
    }
    let previous = -1;
    for (const marker of markers) {
        const at = page.indexOf(marker);
        assert.ok(at > previous, marker);
        assert.equal(page.indexOf(marker, at + 1), -1, marker);
        previous = at;
    }
});
