<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=' . urlencode('/games/blockforge/'), true, 302);
    exit;
}

$offline = ($_GET['offline'] ?? '') === '1';
$userId = '';
$familyId = '';
$best = 0;
if (!$offline) {
    require_once __DIR__ . '/../../core/bootstrap.php';
    $user = (new Auth($db))->getCurrentUser();
    if (!$user) {
        header('Location: /login.php?session_expired=1', true, 302);
        exit;
    }
    $userId = (int) $user['id'];
    $familyId = (int) $user['family_id'];
    try {
        $stmt = $db->prepare("SELECT MAX(score) FROM blockforge_scores WHERE user_id = ? AND mode = 'solo'");
        $stmt->execute([$userId]);
        $best = (int) $stmt->fetchColumn();
    } catch (PDOException $error) {
        error_log('BlockForge personal best: ' . $error->getMessage());
    }
}

session_write_close();
$game = '/games/blockforge/';
$assets = $game . 'assets/';
$version = '2.0';
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#10121a">
    <meta name="description" content="Stack, drop, and clear rows in BlockForge, a falling-block puzzle with solo, daily, and shared family play.">
    <title>BlockForge · Relatives Arcade</title>
    <link rel="icon" type="image/png" href="<?= $assets ?>img/forge-192.png">
    <link rel="apple-touch-icon" href="<?= $assets ?>img/forge-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>css/game.css?v=<?= $version ?>">
    <script type="application/json" id="forge-shapes"><?php readfile(__DIR__ . '/assets/shapes.json'); ?></script>
    <?php foreach (['pieces', 'storage', 'audio', 'particles', 'engine', 'renderer', 'input', 'api', 'ui', 'sharecard', 'game'] as $script): ?>
    <script defer src="<?= $assets ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-user="<?= $userId ?>" data-family="<?= $familyId ?>" data-best="<?= $best ?>" data-offline="<?= $offline ? 'true' : 'false' ?>" data-view="menu">
    <header id="lobby-header" class="site-header">
        <div class="header-inner">
            <div class="header-brand">
                <a href="/games/" class="back-link"><span aria-hidden="true">←</span> All games</a>
                <span class="brand"><span class="cube-mark" aria-hidden="true"></span> Relatives Arcade</span>
            </div>
            <div class="header-actions">
                <button type="button" class="button header-button" id="btn-leaderboard" aria-haspopup="dialog">Leaderboard</button>
                <button type="button" class="button header-button" id="btn-settings" aria-haspopup="dialog">Settings</button>
            </div>
        </div>
    </header>

    <main>
        <div id="screen-menu" class="cabinet page-width">
            <section class="cover" aria-labelledby="game-title">
                <img class="cover-art" src="<?= $assets ?>img/foundry-cover.webp" width="1536" height="1024" fetchpriority="high" alt="" draggable="false">
                <div class="cover-copy">
                    <p class="eyebrow"><span></span> Falling-block puzzle</p>
                    <h1 id="game-title">Block<span>Forge</span></h1>
                    <p class="cover-description">Build the stack. Clear full rows. See how long you can last.</p>
                    <button type="button" id="btn-solo" class="button primary start-button"><span class="play-symbol" aria-hidden="true"></span> Play Solo</button>
                    <p class="start-key keyboard-only"><kbd>Enter</kbd> to play</p>
                </div>
            </section>

            <div class="mode-grid">
                <button type="button" id="btn-daily" class="mode-card">
                    <span class="mode-symbol daily-symbol" aria-hidden="true">▦</span>
                    <span><strong>Daily Challenge</strong><small id="daily-hint">One timed run with the same pieces for everyone.</small></span>
                    <span class="mode-arrow" aria-hidden="true"></span>
                </button>
                <button type="button" id="btn-family" class="mode-card">
                    <span class="mode-symbol family-symbol" aria-hidden="true">◫</span>
                    <span><strong>Family Board</strong><small>Place up to three pieces on your family’s shared stack.</small></span>
                    <span class="mode-arrow" aria-hidden="true"></span>
                </button>
                <section class="record-card" aria-labelledby="record-title">
                    <h2 id="record-title">Solo best</h2>
                    <strong id="best-score"><?= number_format($best) ?></strong>
                </section>
            </div>
            <p id="menu-message" class="screen-message" role="status" hidden></p>
        </div>

        <section id="screen-game" class="game-view" aria-label="BlockForge run" hidden>
            <div class="run-shell">
                <header class="run-header">
                    <div class="run-brand"><span class="cube-mark" aria-hidden="true"></span><span>BlockForge</span></div>
                    <span id="run-mode" class="run-mode">Solo Endless</span>
                    <button type="button" class="button run-pause" id="ctrl-pause" aria-label="Pause run" aria-keyshortcuts="Escape P" title="Pause run"><span class="pause-symbol" aria-hidden="true"></span> <span>Pause</span></button>
                </header>

                <div class="run-layout">
                    <aside class="run-metrics" aria-label="Run stats">
                        <div class="run-score"><span class="stat-label">Score</span><strong id="hud-score">0000</strong></div>
                        <div class="run-stat"><span class="stat-label">Level</span><strong id="hud-level">01</strong></div>
                        <div class="run-stat"><span class="stat-label">Lines</span><strong id="hud-lines">00</strong></div>
                        <div id="timer-box" class="run-stat timed-stat" hidden><span class="stat-label">Time left</span><strong id="hud-timer">2:00</strong></div>
                        <div id="pieces-box" class="run-stat timed-stat" hidden><span class="stat-label">Pieces left</span><strong id="hud-pieces">3</strong></div>
                        <div id="combo-box" class="run-combo" hidden><span class="stat-label">Combo</span><strong id="hud-combo">×2</strong></div>
                    </aside>

                    <div class="board-viewport">
                        <div class="well">
                            <canvas id="game-canvas" tabindex="-1" aria-label="BlockForge playfield, 10 columns by 20 rows">Canvas support is required to play BlockForge.</canvas>
                            <div id="combo-popup" class="combo-popup" role="status" hidden></div>
                        </div>
                    </div>

                    <aside class="run-side" aria-labelledby="next-title">
                        <div class="next-panel">
                            <h2 id="next-title" class="stat-label">Up next</h2>
                            <ol class="next-list" aria-label="Upcoming pieces">
                                <li><canvas id="next-canvas-1" aria-hidden="true"></canvas></li>
                                <li><canvas id="next-canvas-2" aria-hidden="true"></canvas></li>
                                <li><canvas id="next-canvas-3" aria-hidden="true"></canvas></li>
                            </ol>
                        </div>
                        <dl class="key-guide keyboard-only">
                            <div><dt>Move</dt><dd><kbd>←</kbd> <kbd>→</kbd></dd></div>
                            <div><dt>Rotate</dt><dd><kbd>↑</kbd></dd></div>
                            <div><dt>Soft drop</dt><dd><kbd>↓</kbd></dd></div>
                            <div><dt>Hard drop</dt><dd><kbd>Space</kbd></dd></div>
                        </dl>
                    </aside>
                </div>

                <div id="touch-controls" class="touch-controls" aria-label="On-screen controls">
                    <button type="button" id="ctrl-left" class="control-button" aria-label="Move left"><span aria-hidden="true">←</span><small>Left</small></button>
                    <button type="button" id="ctrl-down" class="control-button" aria-label="Soft drop"><span aria-hidden="true">↓</span><small>Down</small></button>
                    <button type="button" id="ctrl-right" class="control-button" aria-label="Move right"><span aria-hidden="true">→</span><small>Right</small></button>
                    <button type="button" id="ctrl-rotate" class="control-button rotate-button" aria-label="Rotate"><span aria-hidden="true">↻</span><small>Rotate</small></button>
                    <button type="button" id="ctrl-drop" class="control-button drop-button" aria-label="Hard drop"><span aria-hidden="true">⤓</span><small>Drop</small></button>
                </div>
            </div>
        </section>

        <section id="screen-family" class="family-view page-width" aria-labelledby="family-title" hidden>
            <button type="button" class="button secondary family-back" id="btn-family-back"><span aria-hidden="true">←</span> Cabinet</button>
            <div class="family-layout">
                <div class="family-details">
                    <h1 id="family-title" tabindex="-1">Family Board</h1>
                    <p>Take turns on the same stack. Each turn gives you up to three pieces and 30 seconds.</p>
                    <dl class="family-stats">
                        <div><dt>Lines cleared</dt><dd id="family-lines">—</dd></div>
                        <div><dt>Members played</dt><dd id="family-members">—</dd></div>
                    </dl>
                    <p id="family-status" class="screen-message" role="status">Loading the family stack…</p>
                    <div class="family-actions">
                        <button type="button" class="button primary" id="btn-family-play" disabled>Take your turn</button>
                        <button type="button" class="button secondary" id="btn-family-refresh">Refresh board</button>
                    </div>
                </div>
                <div class="family-preview"><div class="well"><canvas id="family-canvas" aria-label="Your family’s shared stack"></canvas></div></div>
            </div>
        </section>
    </main>

    <dialog id="overlay-pause" class="dialog run-dialog" aria-labelledby="pause-title">
        <h2 id="pause-title">Run paused</h2>
        <div class="dialog-actions">
            <button type="button" class="button primary" id="btn-resume" autofocus>Resume</button>
            <button type="button" class="button secondary" id="btn-restart">Restart</button>
            <button type="button" class="button secondary" id="btn-finish">End run</button>
            <button type="button" class="button secondary" id="btn-quit">Cabinet</button>
        </div>
    </dialog>

    <dialog id="overlay-results" class="dialog run-dialog results-dialog" aria-labelledby="results-title">
        <h2 id="results-title">Run complete</h2>
        <p id="result-record" class="eyebrow" hidden>New personal best</p>
        <strong id="results-score" class="result-score">0</strong>
        <dl class="result-breakdown">
            <div><dt>Lines</dt><dd id="results-lines">0</dd></div>
            <div><dt>Level</dt><dd id="results-level">1</dd></div>
            <div><dt>Best combo</dt><dd id="results-combo">0</dd></div>
            <div><dt>Time</dt><dd id="results-duration">0:00</dd></div>
        </dl>
        <p id="results-status" class="screen-message" role="status"></p>
        <div class="dialog-actions">
            <button type="button" class="button primary" id="btn-play-again" autofocus>Play again</button>
            <button type="button" class="button secondary" id="btn-share">Share result</button>
            <button type="button" class="button secondary" id="btn-menu">Cabinet</button>
        </div>
    </dialog>

    <dialog id="overlay-settings" class="dialog" aria-labelledby="settings-title">
        <div class="dialog-heading"><h2 id="settings-title">Settings</h2><form method="dialog"><button type="submit" class="button close-button" aria-label="Close settings" autofocus>×</button></form></div>
        <div class="setting-row"><label for="setting-theme">Cabinet theme</label><select id="setting-theme"><option value="neon-dark">Foundry</option><option value="neon-light">Alloy</option><option value="synthwave">Afterglow</option></select></div>
        <label class="setting-row">Sound <input type="checkbox" id="setting-sound"></label>
        <label class="setting-row">Vibration <input type="checkbox" id="setting-haptics"></label>
        <label class="setting-row">On-screen controls <input type="checkbox" id="setting-controls"></label>
        <label class="setting-row">Landing preview <input type="checkbox" id="setting-ghost"></label>
        <p class="settings-hint">Swipe left or right to move, down to lower, or up to drop. Tap the board to rotate.</p>
    </dialog>

    <dialog id="overlay-leaderboard" class="dialog leaderboard-dialog" aria-labelledby="leaderboard-title">
        <div class="dialog-heading"><h2 id="leaderboard-title">Leaderboard</h2><form method="dialog"><button type="submit" class="button close-button" aria-label="Close leaderboard" autofocus>×</button></form></div>
        <div class="filters" role="group" aria-label="Game mode">
            <button type="button" class="filter" data-tab="solo" aria-pressed="true">Solo</button>
            <button type="button" class="filter" data-tab="daily" aria-pressed="false">Daily</button>
            <button type="button" class="filter" data-tab="family" aria-pressed="false">Family</button>
        </div>
        <div class="filters range-filter" role="group" aria-label="Score period">
            <button type="button" class="filter" data-range="today" aria-pressed="true">Today</button>
            <button type="button" class="filter" data-range="week" aria-pressed="false">Past 7 days</button>
            <button type="button" class="filter" data-range="all" aria-pressed="false">All time</button>
        </div>
        <p id="lb-status" class="screen-message" role="status"></p>
        <ol id="lb-list" class="leaderboard-list"></ol>
    </dialog>

    <canvas id="share-canvas" width="600" height="800" hidden></canvas>
</body>
</html>
