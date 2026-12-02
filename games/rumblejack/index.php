<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=%2Fgames%2Frumblejack%2F', true, 302);
    exit;
}

// ?offline=1 is the copy sw.js saves for play without a connection. It never
// touches the database and carries no account, name or token: the page falls
// back to the last player saved on the device.
$offlineShell = ($_GET['offline'] ?? '') === '1';
$accountId = '';
$playerName = '';
$csrfToken = '';

if (!$offlineShell) {
    require_once __DIR__ . '/../../core/bootstrap.php';

    try {
        $user = (new Auth($db))->getCurrentUser();
        if (!$user) {
            header('Location: /login.php?session_expired=1', true, 302);
            exit;
        }
        $accountId = (string) (int) $user['id'];
        $playerName = (string) ($user['name'] ?? '');
        $csrfToken = (string) ($user['csrf_token'] ?? '');
    } catch (Throwable $error) {
        error_log('Rumblejack: ' . $error->getMessage());
        header('Location: /login.php?error=1', true, 302);
        exit;
    }
}

session_write_close();

$game = '/games/rumblejack/';
// Bump with every asset change: sw.js precaches these exact ?v= URLs, and the
// CDN and browsers keep each ?v= URL for up to a year, so a version that has
// already been served (2.0.0 shipped; 2.1.0 and 2.2.0 were served from the
// branch, with earlier scripts and stylesheets) can never be reused for new
// content.
$version = '2.3.0';
$scripts = ['levels', 'scoring', 'engine', 'sprites', 'renderer', 'audio', 'storage', 'sync', 'input', 'ui', 'game'];
$homeLink = $offlineShell ? '/home/' : '/games/';
$homeLabel = $offlineShell ? 'Home' : 'Family Arcade';
$e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$letters = static function (string $word, int $offset): string {
    $out = '';
    foreach (str_split($word) as $index => $letter) {
        $out .= '<span style="--i:' . ($offset + $index) . '">' . $letter . '</span>';
    }
    return $out;
};
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#161120">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="description" content="Race, spin and whirl through wild worlds with Rumblejack, the Tasmanian devil. Bring the skyseeds home and wake the windmills.">
    <meta name="rumblejack-token" content="<?= $e($csrfToken) ?>">
    <title>Rumblejack · Skyseed Rush</title>
    <link rel="icon" href="/favicon.png" type="image/png">
    <link rel="apple-touch-icon" href="<?= $game ?>img/icon-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="preload" href="/games/snake/assets/fonts/barlow-condensed-900-italic.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="<?= $game ?>css/rumblejack.css?v=<?= $version ?>">
    <?php foreach ($scripts as $script): ?>
        <script defer src="<?= $game ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-account="<?= $e($accountId) ?>" data-player-name="<?= $e($playerName) ?>" data-offline="<?= $offlineShell ? 'true' : 'false' ?>" data-version="<?= $version ?>">
    <div id="app" class="app" data-screen="title">
        <canvas id="stage" class="stage" width="960" height="540" role="img" aria-label="Rumblejack">Your browser needs Canvas support to play Rumblejack.</canvas>
        <div class="stage-shade" aria-hidden="true"></div>

        <!-- In-game HUD -->
        <div id="hud" class="hud" hidden>
            <div class="hud-cluster hud-left">
                <div id="hud-seeds" class="hud-pill hud-seeds">
                    <span class="seed-icon" aria-hidden="true"></span>
                    <strong id="seed-stat">0</strong>
                    <span class="sr-only">skyseeds</span>
                </div>
                <div id="gem-pips" class="hud-pill hud-gems" role="img" aria-label="0 of 3 wind gems">
                    <span class="pip" aria-hidden="true"></span><span class="pip" aria-hidden="true"></span><span class="pip" aria-hidden="true"></span>
                </div>
            </div>
            <div class="hud-cluster hud-center">
                <div class="hud-pill hud-time"><span class="sr-only">Time</span><strong id="time-stat">0:00.0</strong></div>
                <div class="route" aria-hidden="true">
                    <span class="route-track"><span id="route-fill" class="route-fill"></span></span>
                    <span id="route-runner" class="route-runner"><span class="route-hero"></span></span>
                    <span class="route-flag"></span>
                </div>
            </div>
            <div class="hud-cluster hud-right">
                <div id="whirl-meter" class="hud-pill whirl-meter" role="meter" aria-label="Whirl power" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" data-ready="true">
                    <span class="whirl-label" aria-hidden="true">Whirl</span>
                    <span class="whirl-track" aria-hidden="true"><span id="whirl-fill" class="whirl-fill"></span></span>
                </div>
                <button id="pause-button" type="button" class="hud-button" aria-label="Pause" aria-keyshortcuts="Escape P" title="Pause (Esc)"><span class="pause-icon" aria-hidden="true"></span></button>
            </div>
        </div>
        <p id="notice" class="run-notice" role="status" hidden></p>
        <p id="hint" class="run-hint" role="status" hidden></p>
        <div id="touch-root" class="touch-root" aria-label="Touch controls"></div>

        <!-- Title -->
        <section id="screen-title" class="screen screen-title" data-layer="base" aria-labelledby="game-title">
            <a class="corner-button home-link" href="<?= $homeLink ?>" data-nav-skip><span class="back-arrow" aria-hidden="true"></span><?= $homeLabel ?></a>
            <div class="title-stack">
                <h1 id="game-title" class="logo">
                    <span class="sr-only">Rumblejack: Skyseed Rush</span>
                    <span class="logo-word logo-top" aria-hidden="true"><?= $letters('RUMBLE', 0) ?></span>
                    <span class="logo-word logo-bottom" aria-hidden="true"><?= $letters('JACK', 6) ?><i class="logo-seed"></i></span>
                    <span class="logo-ribbon" aria-hidden="true">Skyseed Rush</span>
                </h1>
                <div class="title-menu">
                    <button id="play-button" type="button" class="btn btn-primary btn-play" data-autofocus disabled>
                        <span class="play-icon" aria-hidden="true"></span><span id="play-label">Play</span>
                    </button>
                    <div class="title-row">
                        <button id="settings-button" type="button" class="btn btn-secondary btn-small" aria-haspopup="dialog"><span class="gear-icon" aria-hidden="true"></span>Settings</button>
                        <button id="howto-button" type="button" class="btn btn-secondary btn-small" aria-haspopup="dialog"><span class="help-icon" aria-hidden="true">?</span>How to play</button>
                    </div>
                </div>
                <p class="press-start" aria-hidden="true"><span class="for-touch">Tap to play</span><span class="for-keys">Press Enter</span><span class="for-pad">Press <b class="pad-a">A</b></span></p>
                <noscript><p class="title-warning">Turn on JavaScript to play Rumblejack.</p></noscript>
                <p id="game-unavailable" class="title-warning" hidden>Rumblejack needs a browser with Canvas support.</p>
            </div>
            <div class="title-chips">
                <p id="player-line" class="chip player-line"<?= $playerName === '' ? ' hidden' : '' ?>>Playing as <strong id="player-name"><?= $e($playerName) ?></strong></p>
                <p id="offline-chip" class="chip offline-chip" data-ready="<?= $offlineShell ? 'true' : 'false' ?>"<?= $offlineShell ? '' : ' hidden' ?>><?= $offlineShell ? '✓ Ready for offline' : 'Open once online to save it for your trip' ?></p>
                <p id="pending-line" class="chip pending-line" role="status" hidden></p>
            </div>
        </section>

        <!-- Difficulty -->
        <section id="screen-difficulty" class="screen screen-difficulty" data-layer="base" aria-labelledby="difficulty-title" hidden>
            <header class="screen-bar">
                <button type="button" class="corner-button" data-action="back"><span class="back-arrow" aria-hidden="true"></span>Back</button>
                <h2 id="difficulty-title" class="screen-heading">Pick your devil</h2>
                <span class="bar-spacer" aria-hidden="true"></span>
            </header>
            <div class="difficulty-cards" role="group" aria-labelledby="difficulty-title">
                <button type="button" class="mode-card mode-little" data-mode="little" aria-pressed="false" aria-describedby="little-copy">
                    <span class="mode-art" aria-hidden="true"><canvas class="mode-hero" width="240" height="240"></canvas><span class="mode-portrait"></span><i class="mode-star s1"></i><i class="mode-star s2"></i><i class="mode-star s3"></i><i class="mode-size">Little</i></span>
                    <span class="mode-name">Little Devil</span>
                    <span class="mode-age">Ages 4–7</span>
                    <span id="little-copy" class="mode-copy">A slower run, safety nets over the pits, and bumps cost fewer seeds.</span>
                </button>
                <button type="button" class="mode-card mode-big" data-mode="big" aria-pressed="false" aria-describedby="big-copy" data-autofocus>
                    <span class="mode-art" aria-hidden="true"><canvas class="mode-hero" width="240" height="240"></canvas><span class="mode-portrait"></span><i class="mode-streak k1"></i><i class="mode-streak k2"></i><i class="mode-streak k3"></i><i class="mode-size">Big</i></span>
                    <span class="mode-name">Big Devil</span>
                    <span class="mode-age">Full speed</span>
                    <span id="big-copy" class="mode-copy">The real rush at full speed: no nets, and every second counts.</span>
                </button>
            </div>
            <p class="screen-note">You can change this any time in Settings.</p>
        </section>

        <!-- World map -->
        <section id="screen-map" class="screen screen-map" data-layer="base" aria-labelledby="map-title" hidden>
            <header class="screen-bar">
                <button type="button" class="corner-button" data-action="back"><span class="back-arrow" aria-hidden="true"></span>Title</button>
                <h2 id="map-title" class="screen-heading">World map</h2>
                <div class="bar-tools">
                    <p class="chip gem-total"><span class="gem-icon" aria-hidden="true"></span><span id="total-gems">0 / 9</span><span class="sr-only">wind gems found</span></p>
                    <button type="button" class="round-button" data-action="settings" aria-label="Settings" aria-haspopup="dialog"><span class="gear-icon" aria-hidden="true"></span></button>
                </div>
            </header>
            <div class="map-body">
                <div class="map-sea">
                    <div id="map-board" class="map-board" role="group" aria-label="Worlds and stages">
                        <svg id="map-art" class="map-art" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"></svg>
                        <div id="map-nodes" class="map-nodes"></div>
                        <span id="map-hero" class="map-hero" aria-hidden="true"><span class="map-hero-face"></span></span>
                    </div>
                </div>
                <aside id="stage-card" class="stage-card" aria-labelledby="stage-name">
                    <p id="stage-world" class="stage-world"></p>
                    <h3 id="stage-name" class="stage-name"></h3>
                    <div class="stage-art-wrap"><canvas id="stage-art" class="stage-art" width="360" height="150" aria-hidden="true"></canvas><span id="stage-lock" class="stage-lock" hidden><span class="lock-icon" aria-hidden="true"></span></span></div>
                    <dl class="stage-stats">
                        <div><dt>Best time</dt><dd id="stage-time">—</dd></div>
                        <div><dt>Best score</dt><dd id="stage-score">—</dd></div>
                        <div><dt>Wind gems</dt><dd id="stage-gems"><span class="pips"></span><span class="gem-text"></span></dd></div>
                    </dl>
                    <p id="stage-note" class="stage-note"></p>
                    <button id="stage-play" type="button" class="btn btn-primary btn-go"><span class="play-icon" aria-hidden="true"></span><span class="lock-icon" aria-hidden="true"></span><span id="stage-play-label">Play</span></button>
                </aside>
            </div>
        </section>

        <!-- Act title card -->
        <section id="screen-intro" class="screen screen-intro" data-layer="base" aria-labelledby="intro-title" hidden>
            <div class="intro-band" aria-hidden="true"><span class="intro-stripe a"></span><span class="intro-stripe b"></span></div>
            <div class="intro-copy">
                <p id="intro-world" class="intro-world"></p>
                <h2 id="intro-title" class="intro-title"><span id="intro-name"></span> <span class="intro-dot" aria-hidden="true">·</span> <span id="intro-act" class="intro-act"></span></h2>
            </div>
        </section>
        <p id="go-banner" class="go-banner" aria-hidden="true" hidden>GO!</p>

        <!-- Pause -->
        <section id="screen-pause" class="screen screen-overlay screen-pause" data-layer="overlay" role="dialog" aria-modal="true" aria-labelledby="pause-title" hidden>
            <div class="panel pause-panel">
                <h2 id="pause-title" class="panel-heading">Paused</h2>
                <p id="pause-course" class="panel-kicker"></p>
                <div class="menu-stack">
                    <button id="resume-button" type="button" class="btn btn-primary" data-autofocus><span class="play-icon" aria-hidden="true"></span>Resume</button>
                    <button id="restart-button" type="button" class="btn btn-secondary">Restart</button>
                    <button id="leave-button" type="button" class="btn btn-secondary" data-action="map">World map</button>
                    <button type="button" class="btn btn-secondary" data-action="settings" aria-haspopup="dialog">Settings</button>
                </div>
                <div class="quick-toggles" role="group" aria-label="Sound">
                    <button type="button" class="toggle-chip" data-setting="music" aria-pressed="true"><span class="note-icon" aria-hidden="true"></span>Music</button>
                    <button type="button" class="toggle-chip" data-setting="sfx" aria-pressed="true"><span class="speaker-icon" aria-hidden="true"></span>Sound FX</button>
                </div>
            </div>
        </section>

        <!-- Results -->
        <section id="screen-results" class="screen screen-overlay screen-results" data-layer="overlay" role="dialog" aria-modal="true" aria-labelledby="result-title" hidden>
            <div id="results" class="panel results-panel" tabindex="-1">
                <p id="result-course" class="panel-kicker"></p>
                <h2 id="result-title" class="results-title">Course clear!</h2>
                <dl class="tally">
                    <div class="tally-row" data-row="clear"><dt>Clear bonus</dt><dd><span class="tally-detail"></span><strong>0</strong></dd></div>
                    <div class="tally-row" data-row="seeds"><dt><span class="seed-icon" aria-hidden="true"></span>Skyseeds</dt><dd><span class="tally-detail" id="result-seeds"></span><strong>0</strong></dd></div>
                    <div class="tally-row" data-row="gems"><dt><span class="gem-icon" aria-hidden="true"></span>Wind gems</dt><dd><span class="tally-detail" id="result-gems"></span><strong>0</strong></dd></div>
                    <div class="tally-row" data-row="time"><dt><span class="clock-icon" aria-hidden="true"></span>Time bonus</dt><dd><span class="tally-detail" id="result-time"></span><strong>0</strong></dd></div>
                    <div id="result-score-row" class="tally-total" data-row="total"><dt>Total</dt><dd id="result-score">0</dd></div>
                </dl>
                <div class="result-stamps">
                    <span class="result-hero" aria-hidden="true">
                        <canvas class="result-hero-art" width="320" height="320"></canvas>
                        <span class="result-hero-face"></span>
                        <i class="confetti" style="--c:#dcf976;--x:-74%;--d:0s"></i><i class="confetti" style="--c:#ff8fa3;--x:-58%;--d:-.7s"></i><i class="confetti" style="--c:#ffd277;--x:-40%;--d:-1.4s"></i><i class="confetti" style="--c:#79f0d8;--x:40%;--d:-.35s"></i><i class="confetti" style="--c:#fff4de;--x:58%;--d:-1.1s"></i><i class="confetti" style="--c:#8fb6ff;--x:74%;--d:-1.8s"></i><i class="confetti" style="--c:#ffd277;--x:-66%;--d:-2.2s"></i><i class="confetti" style="--c:#dcf976;--x:66%;--d:-.9s"></i>
                    </span>
                    <span id="result-medal" class="medal" hidden><span class="medal-disc" aria-hidden="true"></span><span class="medal-name"></span></span>
                    <span id="result-best" class="stamp" hidden>New best!</span>
                </div>
                <p id="result-sync" class="result-sync" role="status" hidden></p>
                <p id="result-announce" class="sr-only" aria-live="polite"></p>
                <div class="result-actions">
                    <button id="next-button" type="button" class="btn btn-primary" data-autofocus>Next stage</button>
                    <button id="replay-button" type="button" class="btn btn-secondary">Replay</button>
                    <button id="courses-button" type="button" class="btn btn-secondary" data-action="map">Map</button>
                </div>
                <p class="skip-hint" aria-hidden="true"><span class="for-touch">Tap to skip</span><span class="for-keys">Enter to skip</span><span class="for-pad"><b class="pad-a">A</b> to skip</span></p>
            </div>
        </section>

        <!-- Settings -->
        <section id="screen-settings" class="screen screen-overlay screen-settings" data-layer="overlay" role="dialog" aria-modal="true" aria-labelledby="settings-title" hidden>
            <div class="panel panel-framed settings-panel">
                <header class="panel-bar">
                    <h2 id="settings-title" class="panel-heading">Settings</h2>
                    <button type="button" class="round-button close-button" data-action="back" aria-label="Close settings"><span aria-hidden="true">×</span></button>
                </header>
                <div class="panel-body settings-grid">
                    <div class="settings-list">
                        <div class="setting-row">
                            <span class="setting-label" id="music-label"><span class="note-icon" aria-hidden="true"></span>Music</span>
                            <button type="button" class="switch" data-setting="music" aria-labelledby="music-label" aria-pressed="true" data-autofocus><span class="switch-knob" aria-hidden="true"></span><span class="switch-text" aria-hidden="true"></span></button>
                        </div>
                        <div class="setting-row">
                            <span class="setting-label" id="sfx-label"><span class="speaker-icon" aria-hidden="true"></span>Sound effects</span>
                            <button type="button" class="switch" data-setting="sfx" aria-labelledby="sfx-label" aria-pressed="true"><span class="switch-knob" aria-hidden="true"></span><span class="switch-text" aria-hidden="true"></span></button>
                        </div>
                        <div class="setting-row" data-needs="modes">
                            <span class="setting-label" id="difficulty-label">Difficulty</span>
                            <div class="segmented" role="group" aria-labelledby="difficulty-label">
                                <button type="button" data-difficulty="little" aria-pressed="false">Little Devil</button>
                                <button type="button" data-difficulty="big" aria-pressed="true">Big Devil</button>
                            </div>
                        </div>
                        <div class="setting-row">
                            <span class="setting-label" id="effects-label">Reduced effects<small>Less shaking and flashing</small></span>
                            <button type="button" class="switch" data-setting="reducedEffects" aria-labelledby="effects-label" aria-pressed="false"><span class="switch-knob" aria-hidden="true"></span><span class="switch-text" aria-hidden="true"></span></button>
                        </div>
                        <div class="setting-row" id="fullscreen-row" hidden>
                            <span class="setting-label" id="fullscreen-label">Full screen</span>
                            <button type="button" class="switch" data-setting="fullscreen" aria-labelledby="fullscreen-label" aria-pressed="false"><span class="switch-knob" aria-hidden="true"></span><span class="switch-text" aria-hidden="true"></span></button>
                        </div>
                    </div>
                    <section class="controls-guide" aria-labelledby="controls-title">
                        <h3 id="controls-title" class="guide-heading">Controls <span class="guide-device"><span class="for-keys">Keyboard</span><span class="for-touch">Touch</span><span class="for-pad">Gamepad</span></span></h3>
                        <table class="guide-table">
                            <thead class="sr-only"><tr><th scope="col">Action</th><th scope="col" class="for-keys">Keyboard</th><th scope="col" class="for-pad">Gamepad</th><th scope="col" class="for-touch">Touch</th></tr></thead>
                            <tbody>
                                <tr><th scope="row">Run</th><td class="for-keys"><kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd></td><td class="for-pad">Stick or D-pad</td><td class="for-touch"><b class="pad-chip">◀</b><b class="pad-chip">▶</b></td></tr>
                                <tr><th scope="row">Jump</th><td class="for-keys"><kbd>Space</kbd> or <kbd>↑</kbd></td><td class="for-pad"><b class="pad-a">A</b></td><td class="for-touch"><b class="pad-chip chip-jump">Jump</b></td></tr>
                                <tr><th scope="row">Whirl</th><td class="for-keys"><kbd>X</kbd> or <kbd>Shift</kbd></td><td class="for-pad"><b class="pad-a pad-x">X</b> or <b class="pad-a pad-b">B</b></td><td class="for-touch"><b class="pad-chip chip-whirl">Whirl</b></td></tr>
                                <tr data-needs="rev"><th scope="row">Rev-Whirl</th><td class="for-keys">Hold <kbd>↓</kbd> or <kbd>X</kbd></td><td class="for-pad">Hold <b class="pad-a pad-x">X</b></td><td class="for-touch">Hold <b class="pad-chip chip-whirl">Whirl</b></td></tr>
                                <tr><th scope="row">Pause</th><td class="for-keys"><kbd>Esc</kbd> or <kbd>P</kbd></td><td class="for-pad"><b class="pad-chip">Start</b></td><td class="for-touch"><b class="pad-chip"><span class="pause-icon small" aria-hidden="true"></span><span class="sr-only">Pause button</span></b></td></tr>
                            </tbody>
                        </table>
                    </section>
                </div>
                <footer class="panel-foot">
                    <a class="btn btn-ghost btn-small home-button" href="<?= $homeLink ?>"><span class="back-arrow" aria-hidden="true"></span>Back to <?= $homeLabel ?></a>
                    <button type="button" class="btn btn-primary" data-action="back">Done</button>
                </footer>
            </div>
        </section>

        <!-- How to play -->
        <section id="screen-howto" class="screen screen-overlay screen-howto" data-layer="overlay" role="dialog" aria-modal="true" aria-labelledby="howto-title" hidden>
            <div class="panel panel-framed howto-panel">
                <header class="panel-bar">
                    <h2 id="howto-title" class="panel-heading">How to play</h2>
                    <p class="howto-lead">Race to the windmill!</p>
                    <button type="button" class="round-button close-button" data-action="back" aria-label="Close how to play"><span aria-hidden="true">×</span></button>
                </header>
                <div class="panel-body">
                    <ul class="howto-cards">
                        <li class="howto-card" style="--tone:#9be15d">
                            <svg class="howto-art art-run" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/><path class="ill-track" d="M0 80h160"/>
                                <g class="ill-lines"><path d="M14 44h26M8 56h22M18 32h16"/></g>
                                <g class="ill-bob"><use href="#rj-hero" x="56" y="26" width="52" height="52"/></g>
                                <path class="ill-arrow" d="M122 52h24l-9-9m9 9l-9 9"/>
                            </svg>
                            <h3>Run!</h3>
                            <p class="howto-tip">Hold to go fast</p>
                            <p class="howto-keys"><span class="for-touch"><b class="pad-chip">◀</b><b class="pad-chip">▶</b></span><span class="for-keys"><kbd>←</kbd><kbd>→</kbd></span><span class="for-pad">Stick</span></p>
                        </li>
                        <li class="howto-card" style="--tone:#ffd277">
                            <svg class="howto-art art-jump" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/>
                                <path class="ill-dash" d="M24 72C44 6 92 6 114 64"/>
                                <g class="ill-puff"><path d="M98 78c-8-18 12-22 16-10 8-8 18 2 10 10z"/></g>
                                <g class="ill-hop"><use href="#rj-hero" x="4" y="38" width="40" height="40"/></g>
                            </svg>
                            <h3>Jump!</h3>
                            <p class="howto-tip">Bounce on puffs</p>
                            <p class="howto-keys"><span class="for-touch"><b class="pad-chip chip-jump">Jump</b></span><span class="for-keys"><kbd>Space</kbd></span><span class="for-pad"><b class="pad-a">A</b></span></p>
                        </li>
                        <li class="howto-card" style="--tone:#79f0d8">
                            <svg class="howto-art art-whirl" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/>
                                <g class="ill-puff late"><path d="M112 78c-8-18 12-22 16-10 8-8 18 2 10 10z"/></g>
                                <g class="ill-zip">
                                    <path class="ill-swirl" d="M10 52h22M4 62h20M14 42h14"/>
                                    <g class="ill-spin"><use href="#rj-hero" x="38" y="30" width="46" height="46"/><circle class="ill-ring" cx="61" cy="53" r="27"/></g>
                                </g>
                            </svg>
                            <h3>Whirl!</h3>
                            <p class="howto-tip">Blast through</p>
                            <p class="howto-keys"><span class="for-touch"><b class="pad-chip chip-whirl">Whirl</b></span><span class="for-keys"><kbd>X</kbd></span><span class="for-pad"><b class="pad-a pad-x">X</b></span></p>
                        </li>
                        <li class="howto-card" style="--tone:#ff9fb0">
                            <svg class="howto-art art-seeds" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/>
                                <g class="ill-seedring">
                                    <circle class="ill-seed s1" cx="80" cy="50" r="6"/><circle class="ill-seed s2" cx="80" cy="50" r="6"/><circle class="ill-seed s3" cx="80" cy="50" r="6"/><circle class="ill-seed s4" cx="80" cy="50" r="6"/><circle class="ill-seed s5" cx="80" cy="50" r="6"/>
                                </g>
                                <g class="ill-bob"><use href="#rj-hero" x="57" y="28" width="46" height="46"/></g>
                            </svg>
                            <h3>Skyseeds!</h3>
                            <p class="howto-tip">Bumped? Grab them back</p>
                        </li>
                        <li class="howto-card" style="--tone:#ff8fa3" data-needs="rev">
                            <svg class="howto-art art-rev" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/>
                                <g class="ill-dust"><path d="M30 74l-10-6M32 68l-12-12M38 64l-6-16"/></g>
                                <g class="ill-spin fast"><use href="#rj-hero" x="38" y="32" width="44" height="44"/></g>
                                <path class="ill-arrow" d="M96 54h44l-9-9m9 9l-9 9"/>
                            </svg>
                            <h3>Rev up!</h3>
                            <p class="howto-tip">Stand still, hold, let go</p>
                            <p class="howto-keys"><span class="for-touch">Hold <b class="pad-chip chip-whirl">Whirl</b></span><span class="for-keys">Hold <kbd>X</kbd></span><span class="for-pad">Hold <b class="pad-a pad-x">X</b></span></p>
                        </li>
                        <li class="howto-card" style="--tone:#8fb6ff" data-needs="loops">
                            <svg class="howto-art art-loop" viewBox="0 0 160 96" aria-hidden="true">
                                <path class="ill-ground" d="M0 78h160v18H0z"/>
                                <path class="ill-loop" d="M10 76h56c26 0 30-58 0-58s-26 58 0 58h86"/>
                                <g class="ill-looper"><use href="#rj-hero" x="-12" y="-12" width="24" height="24"/></g>
                            </svg>
                            <h3>Loops!</h3>
                            <p class="howto-tip">Go fast to loop</p>
                        </li>
                    </ul>
                </div>
                <footer class="panel-foot panel-foot-center"><button type="button" class="btn btn-primary" data-action="back" data-autofocus>Got it!</button></footer>
            </div>
        </section>

        <svg class="svg-defs" width="0" height="0" aria-hidden="true" focusable="false">
            <defs>
                <clipPath id="rj-hero-clip"><circle cx="20" cy="20" r="17.5"/></clipPath>
                <symbol id="rj-hero" viewBox="0 0 40 40">
                    <circle cx="20" cy="20" r="18.5" fill="#3a2756" stroke="#120a1d" stroke-width="3"/>
                    <image href="/games/rumblejack/img/icon-192.png" x="-3" y="-1" width="46" height="46" clip-path="url(#rj-hero-clip)"/>
                    <circle cx="20" cy="20" r="18.5" fill="none" stroke="#120a1d" stroke-width="3"/>
                </symbol>
            </defs>
        </svg>

        <div id="wipe" class="wipe" aria-hidden="true"></div>
        <p id="announcer" class="sr-only" aria-live="polite"></p>
    </div>

    <template id="node-template">
        <button type="button" class="map-node" tabindex="-1">
            <span class="node-disc"><span class="node-label"></span><span class="node-lock lock-icon" aria-hidden="true"></span></span>
            <span class="node-pips" aria-hidden="true"></span>
            <span class="node-time" aria-hidden="true"></span>
        </button>
    </template>
</body>
</html>
