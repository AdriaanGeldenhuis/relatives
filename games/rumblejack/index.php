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
// already shipped (2.0.0 did, with the earlier game.js and stylesheet) can
// never be reused for new content.
$version = '2.1.0';
$scripts = ['levels', 'scoring', 'engine', 'renderer', 'audio', 'storage', 'sync', 'game'];
$e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#161120">
    <meta name="description" content="Race through three wild courses with Rumblejack, the Tasmanian devil. Whirl, bounce and bring the windmills back to life.">
    <meta name="rumblejack-token" content="<?= $e($csrfToken) ?>">
    <title>Rumblejack · Skyseed Rush</title>
    <link rel="icon" href="/favicon.png" type="image/png">
    <link rel="apple-touch-icon" href="<?= $game ?>img/icon-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $game ?>css/rumblejack.css?v=<?= $version ?>">
    <?php foreach ($scripts as $script): ?>
        <script defer src="<?= $game ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-account="<?= $e($accountId) ?>" data-player-name="<?= $e($playerName) ?>" data-offline="<?= $offlineShell ? 'true' : 'false' ?>" data-version="<?= $version ?>">
    <header class="topbar">
        <?php if ($offlineShell): ?>
        <a class="arcade-link" href="/home/"><span aria-hidden="true">←</span> Home</a>
        <?php else: ?>
        <a class="arcade-link" href="/games/"><span aria-hidden="true">←</span> Family Arcade</a>
        <?php endif; ?>
        <div class="toolbar">
            <button id="help-button" type="button" class="tool-button" aria-haspopup="dialog"><span class="help-icon" aria-hidden="true">?</span> How to play</button>
            <button id="sound-button" type="button" class="tool-button" aria-label="Sound" aria-pressed="true">Sound <strong id="sound-state">On</strong></button>
        </div>
    </header>

    <main class="game-main">
        <section id="menu" aria-labelledby="game-title">
            <div class="hero">
                <img class="hero-art" src="<?= $game ?>img/cover.webp" alt="" width="1672" height="941" fetchpriority="high" draggable="false">
                <div class="hero-copy">
                    <p class="subtitle"><span class="seed-icon" aria-hidden="true"></span> Skyseed Rush</p>
                    <h1 id="game-title" aria-label="Rumblejack"><span>Rumble</span><em>jack</em></h1>
                    <p class="hero-story">A wild wind scattered the skyseeds. Race, bounce and whirl them back to the windmills!</p>
                    <button type="button" id="play-button" class="primary-button" disabled><span class="play-icon" aria-hidden="true"></span><span id="play-label">Play adventure</span></button>
                    <noscript><p>Enable JavaScript to play Rumblejack.</p></noscript>
                    <p id="game-unavailable" hidden>Rumblejack needs a browser with Canvas support.</p>
                </div>
            </div>

            <div class="menu-status">
                <p id="player-line" class="player-line"<?= $playerName === '' ? ' hidden' : '' ?>>Playing as <strong id="player-name"><?= $e($playerName) ?></strong></p>
                <p id="offline-chip" class="offline-chip" data-ready="<?= $offlineShell ? 'true' : 'false' ?>"<?= $offlineShell ? '' : ' hidden' ?>><?= $offlineShell ? '✓ Ready for offline' : 'Open once online to save it for your trip' ?></p>
                <p id="pending-line" class="pending-line" role="status" hidden></p>
            </div>

            <div class="control-legend keyboard-guide" aria-label="Keyboard controls">
                <div><span>Run</span><kbd>←</kbd><kbd>→</kbd><small>or</small><kbd>A</kbd><kbd>D</kbd></div>
                <div><span>Jump</span><kbd>Space</kbd></div>
                <div><span>Whirl</span><kbd>X</kbd><small>or</small><kbd>Shift</kbd></div>
            </div>
            <p class="control-legend touch-guide">Use the on-screen arrows, jump and whirl buttons during a run.</p>

            <section class="course-list" aria-labelledby="courses-title">
                <div class="list-heading">
                    <h2 id="courses-title">Pick a course</h2>
                    <p class="gem-count"><span class="gem-icon" aria-hidden="true"></span><span id="total-gems">0 / 9</span> wind gems</p>
                </div>
                <div id="courses" class="courses"></div>
            </section>
        </section>

        <section id="run" class="run" aria-label="Rumblejack playfield" hidden>
            <div class="run-bar">
                <div class="live-course"><span id="course-number" class="course-number"></span><strong id="course-name"></strong></div>
                <div class="run-stats">
                    <div class="stat"><span class="seed-icon" aria-hidden="true"></span><span class="sr-only">Skyseeds</span><strong id="seed-stat">0</strong></div>
                    <div class="stat"><span class="gem-icon" aria-hidden="true"></span><span class="sr-only">Wind gems</span><strong id="gem-stat">0/3</strong></div>
                    <div class="stat time-stat"><span class="sr-only">Time</span><strong id="time-stat">0:00.0</strong></div>
                    <div class="whirl-stat"><label for="whirl-meter">Whirl</label><progress id="whirl-meter" value="1" max="1" data-ready="true"></progress></div>
                </div>
                <div class="run-actions">
                    <button type="button" class="icon-button expand-button" id="expand-button" aria-label="Full screen" aria-pressed="false" title="Full screen"><span class="expand-icon" aria-hidden="true"></span></button>
                    <button type="button" class="icon-button" id="pause-button" aria-label="Pause" aria-keyshortcuts="Escape P" title="Pause (Esc)"><span class="pause-icon" aria-hidden="true"></span></button>
                </div>
            </div>
            <progress class="route-meter" id="route-meter" value="0" max="1" aria-label="Course progress"></progress>
            <div class="board">
                <canvas id="field" width="960" height="450" tabindex="0" aria-label="Rumblejack course" aria-describedby="run-controls">Your browser needs Canvas support to play Rumblejack.</canvas>
                <p id="hint" class="course-hint" role="status" hidden></p>
                <p id="notice" class="course-notice" role="status" hidden></p>
                <section id="paused" class="overlay" aria-labelledby="pause-title" hidden>
                    <div class="overlay-panel">
                        <h2 id="pause-title">Taking a breather?</h2>
                        <div class="overlay-actions">
                            <button id="resume-button" type="button" class="primary-button">Keep running</button>
                            <button id="restart-button" type="button" class="secondary-button">Restart course</button>
                            <button id="leave-button" type="button" class="secondary-button">Back to courses</button>
                        </div>
                    </div>
                </section>
                <section id="results" class="overlay" aria-labelledby="result-title" hidden>
                    <div class="overlay-panel result-panel">
                        <p class="result-course" id="result-course"></p>
                        <h2 id="result-title">Course clear!</h2>
                        <dl class="results-grid">
                            <div><dt>Skyseeds</dt><dd id="result-seeds"></dd></div>
                            <div><dt>Wind gems</dt><dd id="result-gems"></dd></div>
                            <div><dt>Time</dt><dd id="result-time"></dd></div>
                            <div id="result-score-row" class="result-score" hidden><dt>Score</dt><dd id="result-score"></dd></div>
                        </dl>
                        <p id="result-best" class="result-best" hidden>New best time!</p>
                        <p id="result-sync" class="result-sync" role="status" hidden></p>
                        <div class="overlay-actions">
                            <button id="next-button" type="button" class="primary-button">Next course</button>
                            <button id="replay-button" type="button" class="secondary-button">Run it again</button>
                            <button id="courses-button" type="button" class="secondary-button">Back to courses</button>
                        </div>
                    </div>
                </section>
            </div>
            <div class="touch-controls" id="touch-controls" aria-label="Touch controls">
                <div class="touch-pair">
                    <button type="button" data-input="left" class="touch-button touch-arrow" aria-label="Run left">←</button>
                    <button type="button" data-input="right" class="touch-button touch-arrow" aria-label="Run right">→</button>
                </div>
                <div class="touch-pair">
                    <button type="button" data-input="jump" class="touch-button touch-jump">Jump</button>
                    <button type="button" data-input="whirl" class="touch-button touch-whirl">Whirl</button>
                </div>
            </div>
            <p id="run-controls" class="run-controls">Move <kbd>←</kbd> <kbd>→</kbd> <span>·</span> Jump <kbd>Space</kbd> <span>·</span> Whirl <kbd>X</kbd> <span>·</span> Pause <kbd>Esc</kbd></p>
        </section>
    </main>

    <template id="course-template">
        <button type="button" class="course-card">
            <canvas class="course-art" width="360" height="136" aria-hidden="true"></canvas>
            <span class="card-body">
                <strong class="card-title"></strong>
                <span class="card-meta"></span>
                <span class="card-gems" aria-hidden="true"></span>
            </span>
        </button>
    </template>

    <dialog id="help" aria-labelledby="help-title">
        <div class="help-heading"><h2 id="help-title">How to play</h2><form method="dialog"><button type="submit" class="icon-button close-button" aria-label="Close" autofocus>×</button></form></div>
        <p>Reach the windmill at the end of each course. Follow the skyseeds and look high and low for three hidden wind gems.</p>
        <dl class="help-list">
            <div><dt>Run</dt><dd>Hold <kbd>←</kbd> or <kbd>→</kbd> to build speed. You can also use <kbd>A</kbd> and <kbd>D</kbd>.</dd></div>
            <div><dt>Jump</dt><dd>Tap <kbd>Space</kbd> for a hop or hold it for a higher jump. Spring pads launch you even higher.</dd></div>
            <div><dt>Whirl</dt><dd>Press <kbd>X</kbd> or <kbd>Shift</kbd> to zip ahead through bramble puffs. Your whirl refills as you run.</dd></div>
            <div><dt>Try again</dt><dd>Miss a jump? You’ll pop back at your checkpoint with the skyseeds and gems you found.</dd></div>
        </dl>
        <p class="touch-guide">On a touch screen, use the buttons below the course.</p>
    </dialog>
</body>
</html>
