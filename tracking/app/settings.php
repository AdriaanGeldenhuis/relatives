<?php
/**
 * ============================================
 * FAMILY TRACKING - SETTINGS
 * Configure tracking behavior, alert rules,
 * map preferences, and data retention.
 * ============================================
 */
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

if (!isset($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=' . rawurlencode('/tracking/app/settings.php'));
    exit;
}

require_once __DIR__ . '/../../core/bootstrap.php';
require_once __DIR__ . '/../../core/native_app.php';
// Apple rejects apps whose screens name other platforms, so the iPhone app gets its own wording.
$iosApp = relatives_native_app() === 'ios';

$auth = new Auth($db);
$user = $auth->getCurrentUser();
if (!$user) {
    header('Location: /login.php?redirect=' . rawurlencode('/tracking/app/settings.php'));
    exit;
}

require_once __DIR__ . '/../core/bootstrap_tracking.php';

$trackingCache = new TrackingCache($cache);
$familyId = (int)$user['family_id'];
$isAdmin = in_array($user['role'], ['owner', 'admin']);

// Load settings and alert rules
$settingsRepo = new SettingsRepo($db, $trackingCache);
$settings = $settingsRepo->get($familyId);

$alertsRepo = new AlertsRepo($db, $trackingCache);
$alertRules = $alertsRepo->get($familyId);
// For the "Test this phone" button (tracking/api/phone_health.php).
$phoneCsrf = CSRF::generate();

$pageTitle = 'Tracking Settings';
$pageCSS = ['/tracking/app/assets/css/tracking.css?build=' . filemtime(__DIR__ . '/assets/css/tracking.css')];
require_once __DIR__ . '/../../shared/components/header.php';
?>

<div class="settings-container tracking-settings">

    <a href="/tracking/app/" class="tracking-back">Back to Map</a>

    <div class="tracking-content-header app-hero">
        <div>
            <h1 class="tracking-content-title">Settings</h1>
            <p class="tracking-content-subtitle">Configure tracking behavior for your family.</p>
        </div>
        <?php renderFamilyAppArt('tracking', true); ?>
    </div>

    <?php if (!$isAdmin): ?>
    <div class="settings-readonly-notice">
        Only family owners and admins can modify tracking settings. You are viewing read-only.
    </div>
    <?php endif; ?>

    <section class="settings-card" id="trackingDeviceHealth" hidden>
        <h2 class="settings-card-title">This phone</h2>
        <dl>
            <div><dt>Location sharing</dt><dd id="trackingHealthLocation"></dd></div>
            <div><dt>Background geofence detection</dt><dd id="trackingHealthBackground"></dd></div>
            <div><dt>Phone geofence alerts</dt><dd id="trackingHealthAlerts"></dd></div>
            <div id="trackingHealthAutoJoinRow" hidden>
                <dt>Joins when family open the map</dt><dd id="trackingHealthAutoJoin"></dd>
            </div>
        </dl>
        <button type="button" class="tracking-add-btn" id="trackingHealthAppSettings" hidden>Open phone settings</button>
        <a href="/profile/notifications.php">Notification preferences</a>
    </section>
    <script>
    window.addEventListener('relativestrackinghealth', function(event) {
        var status = event.detail;
        var locationLabels = {
            enabled: 'Active with Precise location',
            battery_saver: 'Active · saving battery (battery below 20%)',
            approximate: 'Active with Approximate location',
            providers_disabled: 'Location is turned off on this phone',
            no_permission: 'Location permission is required',
            notifications_disabled: 'The sharing indicator is blocked',
            family_off: 'Family tracking is off',
            account_off: 'Sharing is off in Privacy & Security',
            paused: 'Paused',
            disabled: 'Off',
            signed_out: 'Sign in to share',
        };
        document.getElementById('trackingHealthLocation').textContent = locationLabels[status.location] || 'Checking';
<?php if ($iosApp): ?>
        document.getElementById('trackingHealthBackground').textContent = status.background
            ? 'Background detection available' : 'Requires Precise Location, Always Allow, and Background App Refresh';
        document.getElementById('trackingHealthAlerts').textContent = status.geofenceAlerts ? 'Available' : 'Notifications are off in Settings';
<?php else: ?>
        document.getElementById('trackingHealthBackground').textContent = status.background
            ? 'Android background detection available' : 'Requires Precise location, Allow all the time, and Google Play services';
        document.getElementById('trackingHealthAlerts').textContent = status.geofenceAlerts ? 'Available' : 'Blocked in Android settings';
<?php endif; ?>
        // Android only: whether this phone can join the live map while Relatives is closed.
        var autoJoinLabels = {
            ready: 'Yes, even when Relatives is closed',
            background_location: 'Only while Relatives is open. Set Location to Allow all the time',
            battery: 'Can be late or missed. Set Battery to Unrestricted',
            notifications: 'No. Allow notifications for Relatives',
            location_off: 'No. Turn Location on for this phone',
            off: 'Turn on location sharing first',
        };
        var autoJoin = autoJoinLabels[status.autoJoin];
        document.getElementById('trackingHealthAutoJoinRow').hidden = !autoJoin;
        document.getElementById('trackingHealthAutoJoin').textContent = autoJoin || '';
        // App 1.9.9 and newer open the exact system screen; older apps open the app's settings page.
        var fixable = status.autoJoin === 'background_location' || status.autoJoin === 'battery';
        var fixButton = document.getElementById('trackingHealthAppSettings');
        fixButton.hidden = !fixable;
        fixButton.dataset.fix = fixable ? status.autoJoin : '';
        fixButton.textContent = !window.TrackingBridge?.fixAutoStart ? 'Open phone settings'
            : (status.autoJoin === 'battery' ? 'Allow background use' : 'Allow all the time');
        document.getElementById('trackingDeviceHealth').hidden = false;
    });
    document.getElementById('trackingHealthAppSettings').addEventListener('click', function() {
        if (window.TrackingBridge?.fixAutoStart && this.dataset.fix) {
            window.TrackingBridge.fixAutoStart(this.dataset.fix);
        } else {
            window.TrackingBridge?.openAppSettings?.();
        }
    });
    function refreshTrackingHealth() {
        if (!document.hidden) window.TrackingBridge?.requestTrackingHealth?.();
    }
    refreshTrackingHealth();
    document.addEventListener('visibilitychange', refreshTrackingHealth);
    </script>

    <section class="settings-card phone-health" id="phones">
        <h2 class="settings-card-title">Family phones</h2>
        <p class="phone-health-intro">A phone joins the live map and sends zone alerts without being opened
            only when it can start sharing by itself. This shows what each phone last reported.</p>
        <div id="phoneHealthList" class="phone-health-list" aria-live="polite">
            <p class="phone-health-empty">Loading…</p>
        </div>
        <p class="phone-health-note" id="phoneHealthNote" hidden></p>
    </section>

    <form id="settingsForm" autocomplete="off">

        <!-- Tracking Mode -->
        <div class="settings-card">
            <h3 class="settings-card-title">
                <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                Tracking Mode
            </h3>

            <div class="form-group">
                <label class="form-label">Mode
                    <span class="form-label-desc">Normal is real time while someone has the map open, and one position about every 10 minutes otherwise. Active also follows walking and driving with the map closed, which uses more battery.</span>
                </label>
                <select class="form-select" name="mode" id="settingMode" <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <option value="0" <?php echo $settings['mode'] == 0 ? 'selected' : ''; ?>>Off - No tracking</option>
                    <option value="1" <?php echo $settings['mode'] == 1 ? 'selected' : ''; ?>>Normal - Live on the map, saves battery</option>
                    <option value="2" <?php echo $settings['mode'] == 2 ? 'selected' : ''; ?>>Active - Follows movement all day</option>
                </select>
            </div>
        </div>

        <?php $nativePolicy = TrackingPolicy::native($settings, true); ?>
        <?php if ($nativePolicy['allowed']): ?>
        <?php if ((int) $nativePolicy['mode'] === 2): ?>
        <p class="form-label-desc"><?= $iosApp ? 'Base app intervals:' : 'Base Android intervals:' ?>
            <?= $nativePolicy['moving_interval'] ?> seconds moving,
            <?= $nativePolicy['idle_interval'] ?> seconds stationary.
            Confirmed driving and geofence checks can sample faster. A battery below 20% extends the intervals.
        </p>
        <?php else: ?>
        <p class="form-label-desc">With the map closed, each phone sends one position every
            <?= (int) round($nativePolicy['idle_interval'] / 60) ?> minutes and does not follow movement.
            Opening the map starts real-time sharing on every phone; it stops again shortly after the last person leaves the map.
        </p>
        <?php endif; ?>
        <?php endif; ?>

        <!-- Intervals & Thresholds -->
        <div class="settings-card">
            <h3 class="settings-card-title">
                <svg viewBox="0 0 24 24"><line x1="4" y1="21" x2="4" y2="14"></line><line x1="4" y1="10" x2="4" y2="3"></line><line x1="12" y1="21" x2="12" y2="12"></line><line x1="12" y1="8" x2="12" y2="3"></line><line x1="20" y1="21" x2="20" y2="16"></line><line x1="20" y1="12" x2="20" y2="3"></line><line x1="1" y1="14" x2="7" y2="14"></line><line x1="9" y1="8" x2="15" y2="8"></line><line x1="17" y1="16" x2="23" y2="16"></line></svg>
                Intervals &amp; Thresholds
            </h3>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Moving interval (sec)
                        <span class="form-label-desc">Active mode only: it uses half this interval, with a 15-second minimum</span>
                    </label>
                    <input type="number" class="form-input" name="moving_interval_seconds"
                           value="<?php echo (int)$settings['moving_interval_seconds']; ?>"
                           min="5" max="600" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Idle Interval (sec)
                        <span class="form-label-desc">Update frequency when stationary</span>
                    </label>
                    <input type="number" class="form-input" name="idle_interval_seconds"
                           value="<?php echo (int)$settings['idle_interval_seconds']; ?>"
                           min="30" max="3600" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Speed Threshold (m/s)
                        <span class="form-label-desc">Minimum speed to consider "moving"</span>
                    </label>
                    <input type="number" class="form-input" name="speed_threshold_mps"
                           value="<?php echo (float)$settings['speed_threshold_mps']; ?>"
                           min="0.1" max="10" step="0.1" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Distance Threshold (m)
                        <span class="form-label-desc">Minimum distance change to record</span>
                    </label>
                    <input type="number" class="form-input" name="distance_threshold_m"
                           value="<?php echo (int)$settings['distance_threshold_m']; ?>"
                           min="5" max="500" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Min Accuracy (m)
                        <span class="form-label-desc">Readings outside this threshold show as approximate</span>
                    </label>
                    <input type="number" class="form-input" name="min_accuracy_m"
                           value="<?php echo (int)$settings['min_accuracy_m']; ?>"
                           min="10" max="500" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Rate Limit (sec)
                        <span class="form-label-desc">Minimum time between API calls</span>
                    </label>
                    <input type="number" class="form-input" name="rate_limit_seconds"
                           value="<?php echo (int)$settings['rate_limit_seconds']; ?>"
                           min="1" max="60" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Session TTL (sec)
                        <span class="form-label-desc">How long before a session expires</span>
                    </label>
                    <input type="number" class="form-input" name="session_ttl_seconds"
                           value="<?php echo (int)$settings['session_ttl_seconds']; ?>"
                           min="60" max="3600" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Keepalive Interval (sec)
                        <span class="form-label-desc">Ping frequency to maintain session</span>
                    </label>
                    <input type="number" class="form-input" name="keepalive_interval_seconds"
                           value="<?php echo (int)$settings['keepalive_interval_seconds']; ?>"
                           min="10" max="300" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Dedupe Radius (m)
                        <span class="form-label-desc">Ignore points within this distance</span>
                    </label>
                    <input type="number" class="form-input" name="dedupe_radius_m"
                           value="<?php echo (int)$settings['dedupe_radius_m']; ?>"
                           min="1" max="100" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Dedupe Time (sec)
                        <span class="form-label-desc">Ignore points within this time window</span>
                    </label>
                    <input type="number" class="form-input" name="dedupe_time_seconds"
                           value="<?php echo (int)$settings['dedupe_time_seconds']; ?>"
                           min="5" max="300" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>
        </div>

        <!-- Display Preferences -->
        <div class="settings-card">
            <h3 class="settings-card-title">
                <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="21" x2="9" y2="9"></line></svg>
                Display Preferences
            </h3>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Units</label>
                    <select class="form-select" name="units" <?php echo $isAdmin ? '' : 'disabled'; ?>>
                        <option value="metric" <?php echo $settings['units'] === 'metric' ? 'selected' : ''; ?>>Metric (km, m/s)</option>
                        <option value="imperial" <?php echo $settings['units'] === 'imperial' ? 'selected' : ''; ?>>Imperial (mi, mph)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Map Style</label>
                    <select class="form-select" name="map_style" <?php echo $isAdmin ? '' : 'disabled'; ?>>
                        <option value="streets" <?php echo $settings['map_style'] === 'streets' ? 'selected' : ''; ?>>Streets</option>
                        <option value="dark" <?php echo $settings['map_style'] === 'dark' ? 'selected' : ''; ?>>Dark</option>
                        <option value="satellite" <?php echo $settings['map_style'] === 'satellite' ? 'selected' : ''; ?>>Satellite</option>
                        <option value="light" <?php echo $settings['map_style'] === 'light' ? 'selected' : ''; ?>>Light</option>
                    </select>
                </div>
            </div>
        </div>

        <!-- Data Retention -->
        <div class="settings-card">
            <h3 class="settings-card-title">
                <svg viewBox="0 0 24 24"><polyline points="22 12 16 12 14 15 10 9 8 12 2 12"></polyline><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path></svg>
                Data Retention
            </h3>

            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Location History (days)
                        <span class="form-label-desc">How long to keep location trail data</span>
                    </label>
                    <input type="number" class="form-input" name="history_retention_days"
                           value="<?php echo (int)$settings['history_retention_days']; ?>"
                           min="1" max="365" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Events Retention (days)
                        <span class="form-label-desc">How long to keep event logs</span>
                    </label>
                    <input type="number" class="form-input" name="events_retention_days"
                           value="<?php echo (int)$settings['events_retention_days']; ?>"
                           min="1" max="365" <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>
        </div>

        <!-- Alert Rules -->
        <div class="settings-card">
            <h3 class="settings-card-title">
                <svg viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
                Alert Rules
            </h3>

            <div class="form-toggle-row">
                <div>
                    <div class="form-toggle-label">Alerts Enabled</div>
                    <div class="form-toggle-desc">Master switch for all tracking alerts</div>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" name="alert_enabled" <?php echo $alertRules['enabled'] ? 'checked' : ''; ?> <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <div class="form-toggle-row">
                <div>
                    <div class="form-toggle-label">Arrive at Place</div>
                    <div class="form-toggle-desc">Notify when a member arrives at a saved place</div>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" name="arrive_place_enabled" <?php echo $alertRules['arrive_place_enabled'] ? 'checked' : ''; ?> <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <div class="form-toggle-row">
                <div>
                    <div class="form-toggle-label">Leave Place</div>
                    <div class="form-toggle-desc">Notify when a member leaves a saved place</div>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" name="leave_place_enabled" <?php echo $alertRules['leave_place_enabled'] ? 'checked' : ''; ?> <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <div class="form-toggle-row">
                <div>
                    <div class="form-toggle-label">Enter Geofence</div>
                    <div class="form-toggle-desc">Notify when a member enters a geofence zone</div>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" name="enter_geofence_enabled" <?php echo $alertRules['enter_geofence_enabled'] ? 'checked' : ''; ?> <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <div class="form-toggle-row">
                <div>
                    <div class="form-toggle-label">Exit Geofence</div>
                    <div class="form-toggle-desc">Notify when a member exits a geofence zone</div>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" name="exit_geofence_enabled" <?php echo $alertRules['exit_geofence_enabled'] ? 'checked' : ''; ?> <?php echo $isAdmin ? '' : 'disabled'; ?>>
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <div class="form-row" style="margin-top:16px">
                <div class="form-group">
                    <label class="form-label">Quiet Hours Start
                        <span class="form-label-desc">Pause phone alerts from this time</span>
                    </label>
                    <input type="time" class="form-input" name="quiet_hours_start"
                           value="<?php echo e($alertRules['quiet_hours_start'] ?? ''); ?>"
                           <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
                <div class="form-group">
                    <label class="form-label">Quiet Hours End
                        <span class="form-label-desc">Resume phone alerts at this time</span>
                    </label>
                    <input type="time" class="form-input" name="quiet_hours_end"
                           value="<?php echo e($alertRules['quiet_hours_end'] ?? ''); ?>"
                           <?php echo $isAdmin ? '' : 'readonly'; ?>>
                </div>
            </div>
        </div>

        <!-- Save Button -->
        <?php if ($isAdmin): ?>
        <button type="submit" class="settings-save-btn" id="saveSettingsBtn">Save Settings</button>
        <?php endif; ?>

    </form>

</div>

<script>
    window.TrackingConfig = window.TrackingConfig || {};
    window.TrackingConfig.apiBase = '/tracking/api';
    window.TrackingConfig.familyId = <?php echo $familyId; ?>;
    window.TrackingConfig.isAdmin = <?php echo json_encode($isAdmin); ?>;
    window.TrackingConfig.csrf = <?php echo json_encode($phoneCsrf); ?>;
</script>

<?php
$pageJS = ['/tracking/app/assets/js/phone-health.js'];
$pageJSVersion = filemtime(__DIR__ . '/assets/js/phone-health.js');
require_once __DIR__ . '/../../shared/components/footer.php';
?>

<script>
(function() {
    'use strict';

    var form = document.getElementById('settingsForm');
    var saveBtn = document.getElementById('saveSettingsBtn');

    if (!form || !saveBtn) return;

    form.addEventListener('submit', function(e) {
        e.preventDefault();
        if (!window.TrackingConfig.isAdmin) return;

        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';

        // Collect settings values
        var settingsPayload = {};
        var settingsFields = [
            'mode', 'moving_interval_seconds', 'idle_interval_seconds',
            'speed_threshold_mps', 'distance_threshold_m', 'min_accuracy_m',
            'rate_limit_seconds', 'session_ttl_seconds', 'keepalive_interval_seconds',
            'dedupe_radius_m', 'dedupe_time_seconds',
            'units', 'map_style',
            'history_retention_days', 'events_retention_days'
        ];

        var invalidField = null;
        settingsFields.forEach(function(field) {
            var el = form.querySelector('[name="' + field + '"]');
            if (!el) return;
            var val = el.value;
            if (el.type === 'number') {
                var n = parseFloat(val);
                // A cleared numeric field parses to NaN, which JSON.stringify
                // serialises as null — the server then wrote NULL into a
                // NOT NULL column. Skip empty optional fields; flag genuinely
                // invalid ones instead of corrupting settings.
                if (val === '' || val === null) return;
                if (!isFinite(n)) { invalidField = field; return; }
                val = n;
            }
            settingsPayload[field] = val;
        });

        if (invalidField) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Settings';
            showToast('Invalid value for ' + invalidField, 'error');
            return;
        }

        // Collect alert rules
        var alertsPayload = {
            enabled: form.querySelector('[name="alert_enabled"]').checked ? 1 : 0,
            arrive_place_enabled: form.querySelector('[name="arrive_place_enabled"]').checked ? 1 : 0,
            leave_place_enabled: form.querySelector('[name="leave_place_enabled"]').checked ? 1 : 0,
            enter_geofence_enabled: form.querySelector('[name="enter_geofence_enabled"]').checked ? 1 : 0,
            exit_geofence_enabled: form.querySelector('[name="exit_geofence_enabled"]').checked ? 1 : 0,
            quiet_hours_start: form.querySelector('[name="quiet_hours_start"]').value || null,
            quiet_hours_end: form.querySelector('[name="quiet_hours_end"]').value || null
        };

        // Save both in parallel
        var base = window.TrackingConfig.apiBase;

        Promise.all([
            fetch(base + '/settings_save.php', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settingsPayload)
            }).then(function(r) { return r.json(); }),

            fetch(base + '/alerts_rules_save.php', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(alertsPayload)
            }).then(function(r) { return r.json(); })
        ])
        .then(function(results) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Settings';

            var allOk = results.every(function(r) { return r.success; });
            if (allOk) {
                showToast('Settings saved successfully', 'success');
            } else {
                var errors = results.filter(function(r) { return !r.success; }).map(function(r) { return r.error || 'Unknown error'; });
                showToast('Error: ' + errors.join(', '), 'error');
            }
        })
        .catch(function(err) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Settings';
            showToast('Network error. Please try again.', 'error');
        });
    });

    function showToast(message, type) {
        var existing = document.querySelector('.tracking-toast');
        if (existing) existing.remove();

        var toast = document.createElement('div');
        toast.className = 'tracking-toast ' + (type || 'info');
        toast.textContent = message;
        document.body.appendChild(toast);

        requestAnimationFrame(function() {
            toast.classList.add('show');
        });

        setTimeout(function() {
            toast.classList.remove('show');
            setTimeout(function() { toast.remove(); }, 400);
        }, 3000);
    }

})();
</script>
