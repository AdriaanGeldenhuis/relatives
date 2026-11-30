<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=' . urlencode('/games/neon_nibbler/'), true, 302);
    exit;
}

$accountId = (int) $_SESSION['user_id'];
$offlineShell = ($_GET['offline'] ?? '') === '1';
$bestScore = 0;
$bestLevel = 0;

if (!$offlineShell) {
    require_once __DIR__ . '/../../core/bootstrap.php';

    try {
        $auth = new Auth($db);
        $user = $auth->getCurrentUser();
        if (!$user) {
            header('Location: /login.php?session_expired=1', true, 302);
            exit;
        }
    } catch (Exception $error) {
        error_log('Neon Nibbler: ' . $error->getMessage());
        header('Location: /login.php?error=1', true, 302);
        exit;
    }

    try {
        $stmt = $db->prepare('SELECT MAX(score) AS best_score, MAX(level_reached) AS best_level FROM neon_scores WHERE user_id = ?');
        $stmt->execute([$accountId]);
        $best = $stmt->fetch(PDO::FETCH_ASSOC);
        $bestScore = (int) ($best['best_score'] ?? 0);
        $bestLevel = (int) ($best['best_level'] ?? 0);
    } catch (PDOException $error) {
        // The first submitted score can create the table on older installs.
    }
}

session_write_close();
$game = '/games/neon_nibbler/';
$assets = $game . 'assets/';
$version = '2.1';
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="description" content="Light up the maze in Neon Nibbler, a Relatives Arcade game. Collect sparks, outmaneuver Sentinels, and chase your personal best.">
    <meta name="theme-color" content="#090b13">
    <title>Neon Nibbler · Relatives Arcade</title>
    <link rel="icon" href="<?= $assets ?>img/nibbler-192.png" type="image/png">
    <link rel="apple-touch-icon" href="<?= $assets ?>img/nibbler-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>css/game.css?v=<?= $version ?>">
    <?php foreach (['levels', 'particles', 'audio', 'input', 'storage', 'api', 'ui', 'renderer', 'engine', 'game'] as $script): ?>
    <script defer src="<?= $assets ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-account-id="<?= $offlineShell ? '' : $accountId ?>" data-best-score="<?= $bestScore ?>" data-best-level="<?= $bestLevel ?>" data-offline="<?= $offlineShell ? 'true' : 'false' ?>">
    <header id="lobby-header" class="masthead">
        <div class="masthead-inner">
            <div class="masthead-nav">
                <a class="back-link" href="/games/"><span aria-hidden="true">←</span> All games</a>
                <span class="arcade-brand"><span class="arcade-mark" aria-hidden="true"></span><span>Relatives <strong>Arcade</strong></span></span>
            </div>
            <div class="masthead-actions">
                <button class="header-button" id="btn-help" type="button" aria-haspopup="dialog"><span class="help-icon" aria-hidden="true">?</span><span>How to play</span></button>
                <button class="header-button sound-button" id="btn-sound-toggle" type="button" aria-label="Sound" aria-pressed="true"><span class="sound-icon" aria-hidden="true">♪</span><span id="sound-label">Sound on</span></button>
            </div>
        </div>
    </header>

    <main id="game-wrapper" data-screen="start">
        <div id="game-lobby" class="arcade">
            <section class="cabinet" aria-label="Neon Nibbler cabinet">
                <div class="cabinet-bar">
                    <div class="arena-status"><span class="status-light" aria-hidden="true"></span>Ready to play</div>
                    <div class="maze-location"><span class="location-icon" aria-hidden="true"></span>Circuit Board</div>
                </div>

                <div class="arena">
                    <div id="screen-start" class="attract">
                        <img class="cover-art" src="<?= $assets ?>img/maze-cover.webp" width="1536" height="1024" fetchpriority="high" draggable="false" alt="">
                        <div class="start-content">
                            <p class="game-type"><span></span> Maze chase</p>
                            <h1>Neon<br><span>Nibbler<span class="title-stop">.</span></span></h1>
                            <p class="start-description">Collect every spark.<br> Outrun the Sentinels.</p>
                            <button class="button primary" id="btn-play" type="button" aria-keyshortcuts="Enter"><span class="play-icon" aria-hidden="true"></span> Start run</button>
                            <p class="start-shortcut keyboard-only">Press <kbd>Enter</kbd> to start</p>
                        </div>
                    </div>
                </div>

                <div class="cabinet-footer">
                    <div id="keyboard-guide" class="shortcut-bar keyboard-only">
                        <div><span>Move</span><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd><small>or</small><kbd>WASD</kbd></div>
                        <div><span>Boost</span><kbd>Space</kbd></div>
                        <div><span>Pause</span><kbd>Esc</kbd></div>
                    </div>
                    <div class="touch-only touch-hint">Start a run to play in landscape.</div>
                </div>
            </section>

            <aside class="sidebar" aria-label="Records and game guide">
                <section class="panel record-panel" aria-labelledby="record-title">
                    <div class="panel-heading"><h2 id="record-title">Personal best</h2><span class="record-emblem" aria-hidden="true">✦</span></div>
                    <p class="best-score" id="start-best-score"><?= str_pad((string) $bestScore, 5, '0', STR_PAD_LEFT) ?></p>
                    <p class="record-level"><span>Furthest level</span><strong id="start-best-level"><?= $bestLevel ? str_pad((string) $bestLevel, 2, '0', STR_PAD_LEFT) : '—' ?></strong></p>
                </section>

                <section class="panel guide-panel" aria-labelledby="guide-title">
                    <div class="panel-heading"><h2 id="guide-title">Field guide</h2></div>
                    <ul class="guide-list">
                        <li><span class="game-symbol spark-symbol" aria-hidden="true"></span><div><strong>Spark</strong><span>Collect them all to clear the maze</span></div><span class="guide-points">+10</span></li>
                        <li><span class="game-symbol pulse-symbol" aria-hidden="true"></span><div><strong>Power Pulse</strong><span>Makes Sentinels vulnerable</span></div><span class="guide-points">+50</span></li>
                        <li><span class="game-symbol sentinel-symbol" aria-hidden="true"></span><div><strong>Sentinel</strong><span>Dodge, or tag during a pulse</span></div></li>
                    </ul>
                </section>
            </aside>
        </div>

        <section id="play-view" class="play-view" aria-label="Neon Nibbler run" hidden>
            <div id="play-layout" class="play-layout">
                <div class="run-hud">
                    <div class="run-maze">
                        <span class="location-icon" aria-hidden="true"></span>
                        <div>
                            <strong id="maze-name">Circuit Board</strong>
                            <p id="arena-status" role="status">Steer to start</p>
                            <div id="pulse-timer" class="pulse-timer" role="status" hidden>
                                <span>Pulse active</span><div class="pulse-track" aria-hidden="true"><div id="pulse-timer-bar"></div></div>
                            </div>
                        </div>
                    </div>
                    <div class="hud-cell hud-score"><span>Score</span><strong id="hud-score-value">00000</strong></div>
                    <div class="hud-cell"><span>Level</span><strong id="hud-level-value">01</strong></div>
                    <div class="hud-cell"><span>Lives</span><span id="hud-lives" class="life-meter" role="img" aria-label="3 lives remaining"></span></div>
                    <div class="run-progress">
                        <div class="meter-row"><label for="spark-meter">Sparks</label><strong id="spark-count">—</strong></div>
                        <progress id="spark-meter" class="spark-meter" value="0" max="1" aria-valuetext="No active run"></progress>
                    </div>
                    <button class="pause-button" id="btn-pause" type="button" aria-label="Pause run" aria-keyshortcuts="Escape P" title="Pause run"><span class="pause-icon" aria-hidden="true"></span></button>
                </div>

                <div class="run-board">
                    <div id="screen-game" class="playfield" hidden>
                        <canvas id="game-canvas" tabindex="-1" aria-label="Neon Nibbler maze">Your browser needs Canvas support to play Neon Nibbler.</canvas>
                        <div id="respawn-message" class="playfield-message respawn-message" role="status" hidden>Life lost · Get ready</div>
                        <div id="score-effects" class="score-effects" aria-hidden="true"></div>
                    </div>

                    <div id="screen-pause" class="arena-overlay" role="region" aria-labelledby="pause-title" hidden>
                        <div class="overlay-card">
                            <h2 id="pause-title">Run paused</h2>
                            <div class="overlay-actions">
                                <button class="button primary" id="btn-resume" type="button"><span class="play-icon" aria-hidden="true"></span> Resume</button>
                                <button class="button secondary" id="btn-quit" type="button">End run</button>
                            </div>
                        </div>
                    </div>

                    <div id="screen-results" class="arena-overlay" role="region" aria-labelledby="results-title" hidden>
                        <div class="overlay-card results-card">
                            <h2 id="results-title">Run complete</h2>
                            <p id="result-new-best" class="new-best" hidden>New personal best</p>
                            <strong id="result-score" class="result-score" aria-label="Final score">00000</strong>
                            <dl class="result-grid">
                                <div><dt>Level</dt><dd id="result-level">01</dd></div>
                                <div><dt>Sparks</dt><dd id="result-dots">0</dd></div>
                                <div><dt>Time</dt><dd id="result-time">0:00</dd></div>
                            </dl>
                            <p id="result-sync-status" class="result-sync" role="status"></p>
                            <div class="overlay-actions">
                                <button class="button primary" id="btn-retry" type="button"><span class="play-icon" aria-hidden="true"></span> Play again</button>
                                <button class="button secondary" id="btn-home" type="button">Cabinet</button>
                            </div>
                        </div>
                    </div>

                    <div id="screen-level-complete" class="arena-overlay" role="status" hidden>
                        <div class="overlay-card level-card">
                            <p class="level-label" id="level-cleared"></p>
                            <h2>Maze cleared</h2>
                            <dl class="result-grid">
                                <div><dt>Clear bonus</dt><dd id="level-bonus-value"></dd></div>
                                <div><dt>Time bonus</dt><dd id="time-bonus-value"></dd></div>
                            </dl>
                            <p id="next-level-text" class="result-sync"></p>
                        </div>
                    </div>
                </div>

                <aside id="control-dock" class="control-dock" aria-label="Run controls">
                    <div id="joystick" class="joystick" role="group" aria-label="Steer with the joystick">
                        <span class="joystick-arrow" data-direction="up" aria-hidden="true">↑</span>
                        <span class="joystick-arrow" data-direction="left" aria-hidden="true">←</span>
                        <span class="joystick-arrow" data-direction="right" aria-hidden="true">→</span>
                        <span class="joystick-arrow" data-direction="down" aria-hidden="true">↓</span>
                        <span id="joystick-knob" class="joystick-knob" aria-hidden="true"></span>
                    </div>
                    <div class="control-shortcut keyboard-only"><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd><kbd>WASD</kbd></div>
                    <button id="btn-boost" class="boost-button" type="button" aria-keyshortcuts="Space">
                        <span class="boost-name"><span class="bolt-icon" aria-hidden="true"></span> Boost</span>
                        <span id="boost-status">Ready</span>
                    </button>
                    <p class="control-shortcut keyboard-only"><kbd>Space</kbd> to boost</p>
                </aside>
            </div>
        </section>
    </main>

    <dialog id="help-dialog" class="help-dialog" aria-labelledby="help-title">
        <div class="dialog-header"><h2 id="help-title">How to play</h2><form method="dialog"><button class="close-button" type="submit" aria-label="Close guide" autofocus>×</button></form></div>
        <p>Clear the maze by collecting every spark and Power Pulse. The Sentinels get faster with each level.</p>
        <dl class="help-list">
            <div><dt>Steer</dt><dd>Drag the joystick on the right or swipe the maze. On a keyboard, use the arrow keys or WASD.</dd></div>
            <div><dt>Boost</dt><dd>Press Space or tap Boost for a burst of speed. Give it a moment to recharge.</dd></div>
            <div><dt>Power Pulse</dt><dd>Grab a violet diamond to turn the tables. Tag vulnerable Sentinels for bonus points.</dd></div>
            <div><dt>Pause</dt><dd>Press Esc or P, or use the pause button above the maze.</dd></div>
        </dl>
        <div class="dialog-settings"><span>Cabinet theme</span><button id="btn-theme-toggle" class="button secondary" type="button" aria-label="Light cabinet theme" aria-pressed="false">Dark</button></div>
    </dialog>
</body>
</html>
