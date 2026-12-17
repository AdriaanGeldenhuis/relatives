import WebKit

/// The scripts the app adds to every page, as raw string literals so they always reach the app
/// bundle (Xcode can treat `.js` files as sources and not copy them). Tested under Node with the
/// unchanged Android bridge script before being embedded here.
enum BridgeScripts {
    /// Defines `window.RelativesNative`, the port the site's pages already use on Android.
    static let nativePort = #"""
(function () {
    'use strict';
    // The app's message port for the site's own pages. The app checks every message again.
    if (window.top !== window || window.RelativesNative) return;
    if (!/^https:\/\/(www\.)?relatives\.co\.za$/.test(location.origin)) return;
    var handlers = window.webkit && window.webkit.messageHandlers;
    var handler = handlers && handlers.relatives;
    if (!handler) return;

    var port = {
        onmessage: null,
        postMessage: function (command) { handler.postMessage(String(command)); }
    };
    Object.defineProperty(window, 'RelativesNative', { value: port });
    // The app answers with one JSON string, like the Android reply proxy.
    Object.defineProperty(window, '__relativesNativeReply', {
        value: function (json) {
            if (typeof port.onmessage === 'function') port.onmessage({ data: json });
        }
    });
}());
"""#

    /// Exact copy of `App Files/app/src/main/assets/tracking-bridge.js`. It builds `window.TrackingBridge`
    /// on top of the port. Keep the two identical; `ios/tools/check-bridge-script.py` compares them.
    static let trackingBridge = #"""
(function () {
    'use strict';
    if (window.top !== window || !window.RelativesNative) return;

    const port = window.RelativesNative;
    const snapshot = { mode: 'loading', age: Infinity, receivedAt: 0, family: '[]', remoteWake: true, autoJoin: 'unknown' };
    // The Android screens the app can open to let this phone start sharing by itself.
    const autoStartFixes = ['background_location', 'battery', 'notifications', 'location_off'];
    let lastRequest = -Infinity;

    function send(command) {
        port.postMessage(command);
    }

    function requestState() {
        const now = performance.now();
        if (now - lastRequest < 750) return;
        lastRequest = now;
        send('state');
    }

    let locationReply;

    function prepareLocation(type) {
        return new Promise(resolve => {
            if (locationReply) {
                resolve(false);
                return;
            }

            const timeout = setTimeout(() => {
                locationReply = undefined;
                resolve(false);
            }, 3000);
            locationReply = {
                type,
                finish(allowed) {
                    clearTimeout(timeout);
                    locationReply = undefined;
                    resolve(allowed);
                }
            };
            try {
                send(type);
            } catch {
                locationReply.finish(false);
            }
        });
    }

    port.onmessage = function (event) {
        const data = JSON.parse(event.data);
        if (data.type === 'state') {
            snapshot.mode = data.mode;
            snapshot.age = data.cacheAge;
            snapshot.receivedAt = performance.now();
            snapshot.family = data.family;
            snapshot.remoteWake = data.remoteWake !== false;
            snapshot.autoJoin = typeof data.autoJoin === 'string' ? data.autoJoin : 'unknown';
            window.dispatchEvent(new CustomEvent('relativestrackingstate', { detail: snapshot.mode }));
        } else if (data.type === 'tracking_health') {
            window.dispatchEvent(new CustomEvent('relativestrackinghealth', { detail: data }));
        } else if (data.type === 'notification_status') {
            window.dispatchEvent(new CustomEvent('relativesnotificationstatus', { detail: data }));
        } else if (locationReply && data.type === locationReply.type) {
            locationReply.finish(data.allowed === true);
        }
    };

    window.TrackingBridge = Object.freeze({
        getTrackingMode: function () {
            requestState();
            return snapshot.mode;
        },
        isTrackingEnabled: function () {
            requestState();
            return ['enabled', 'battery_saver', 'approximate'].includes(snapshot.mode);
        },
        getFamilyCacheAgeMillis: function () {
            requestState();
            return snapshot.age + performance.now() - snapshot.receivedAt;
        },
        getCachedFamily: function () { return snapshot.family; },
        startTracking: function () { send('start'); },
        stopTracking: function () { send('stop'); },
        wakeAllDevices: function () { send('refresh_device'); },
        refreshMyLocation: function () { send('refresh_device'); },
        joinLiveTracking: function () { send('join_live_tracking'); },
        setKeepScreenOn: function (on) { send(on ? 'keep_screen_on' : 'keep_screen_off'); },
        hasRemoteWake: function () { return snapshot.remoteWake; },
        claimFamilyPolling: function () { send('web_family_polling'); },
        requestTrackingHealth: function () { send('tracking_health'); },
        openAppSettings: function () { send('app_settings'); },
        // off | location_off | notifications | background_location | battery | ready
        getAutoJoin: function () {
            requestState();
            return snapshot.autoJoin;
        },
        fixAutoStart: function (reason) {
            send('fix_auto_start:' + (autoStartFixes.includes(reason) ? reason : 'settings'));
        },
        refreshTrackingPolicy: function () { send('refresh_tracking_policy'); },
        onTrackingScreenVisible: function () { send('map_visible'); },
        onTrackingScreenHidden: function () { send('map_hidden'); },
        requestNotificationPermission: function () { send('notifications'); },
        requestNotificationStatus: function () { send('notification_status'); },
        openNotificationSettings: function () { send('notification_settings'); },
        prepareNavigation: () => prepareLocation('navigation'),
        prepareWeatherLocation: () => prepareLocation('weather_location')
    });
}());
"""#

    /// Sends `navigator.geolocation` requests to the app, which applies the Android rules
    /// (see `GeolocationBridge`). Installed in every frame; the app answers only the main frame.
    static let geolocationShim = #"""
(function () {
    'use strict';
    // Page location requests go to the app, which applies the same rules as the Android app.
    var handlers = window.webkit && window.webkit.messageHandlers;
    var handler = handlers && handlers.relativesGeo;
    var geolocation = navigator.geolocation;
    if (!handler || !geolocation || window.__relativesGeoReply) return;

    var nextId = 1;
    var requests = Object.create(null);

    function positionError(code, message) {
        return Object.freeze({
            code: code,
            message: message || '',
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3
        });
    }

    function makePosition(p) {
        var coords = Object.freeze({
            latitude: p.latitude,
            longitude: p.longitude,
            accuracy: p.accuracy,
            altitude: p.altitude,
            altitudeAccuracy: p.altitudeAccuracy,
            heading: p.heading,
            speed: p.speed
        });
        return Object.freeze({ coords: coords, timestamp: p.timestamp });
    }

    // The timeout counts from when the app has permission, as the standard says.
    function armTimer(id) {
        var request = requests[id];
        if (!request) return;
        clearTimeout(request.timer);
        var timeout = request.timeout;
        if (typeof timeout !== 'number' || !isFinite(timeout) || timeout < 0) return;
        request.timer = setTimeout(function () {
            var current = requests[id];
            if (!current) return;
            if (!current.watch) {
                delete requests[id];
                handler.postMessage({ action: 'clear', id: id });
            }
            if (typeof current.error === 'function') current.error(positionError(3, 'Timeout expired'));
        }, timeout);
    }

    function start(watch, success, error, options) {
        if (typeof success !== 'function') throw new TypeError('A success callback is required.');
        options = options || {};
        var id = nextId++;
        var maximumAge = typeof options.maximumAge === 'number' && options.maximumAge > 0
            ? Math.min(options.maximumAge, 31536000000) : 0;
        requests[id] = { watch: watch, success: success, error: error, timeout: options.timeout, timer: null };
        handler.postMessage({
            action: watch ? 'watch' : 'get',
            id: id,
            highAccuracy: options.enableHighAccuracy === true,
            maximumAge: maximumAge
        });
        return id;
    }

    Object.defineProperty(window, '__relativesGeoReply', {
        value: function (id, result) {
            var request = requests[id];
            if (!request || !result) return;
            if (result.granted) {
                armTimer(id);
            } else if (result.position) {
                if (request.watch) {
                    armTimer(id);
                } else {
                    clearTimeout(request.timer);
                    delete requests[id];
                }
                request.success(makePosition(result.position));
            } else {
                clearTimeout(request.timer);
                delete requests[id];
                if (typeof request.error === 'function') request.error(positionError(result.code || 2, result.message));
            }
        }
    });

    geolocation.getCurrentPosition = function (success, error, options) {
        start(false, success, error, options);
    };
    geolocation.watchPosition = function (success, error, options) {
        return start(true, success, error, options);
    };
    geolocation.clearWatch = function (id) {
        var request = requests[id];
        if (!request) return;
        clearTimeout(request.timer);
        delete requests[id];
        handler.postMessage({ action: 'clear', id: id });
    };
}());
"""#

    /// Added at document start, in this order: the port, then the bridge that needs it.
    static func userScripts() -> [WKUserScript] {
        [
            WKUserScript(source: nativePort, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page),
            WKUserScript(source: trackingBridge, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page),
            WKUserScript(source: geolocationShim, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page),
        ]
    }
}
