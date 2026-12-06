<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=' . urlencode($_SERVER['REQUEST_URI']));
    exit;
}

$offlineShell = ($_GET['offline'] ?? '') === '1';
$userId = $offlineShell ? '' : (string) (int) $_SESSION['user_id'];
session_write_close();

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

$assets = '/games/snake/assets';
$version = '5.0';

function snakeIcon(string $name): string
{
    static $paths = [
        'back' => '<path d="m12 6-6 6 6 6M6 12h13"/>',
        'arcade' => '<path d="M7 3h10l4 4v10l-4 4H7l-4-4V7l4-4Z"/><path d="M8 8h8v4h-7v4h7"/><circle cx="17" cy="16" r=".7" fill="currentColor"/>',
        'sound' => '<path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
        'mute' => '<path d="M11 5 6 9H3v6h3l5 4V5Zm5 5 5 5m0-5-5 5"/>',
        'sliders' => '<path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
        'arena' => '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/><path d="m9 12 3-3 3 3-3 3-3-3Z"/>',
        'expand' => '<path d="M14 4h6v6M20 4l-6 6M10 20H4v-6m0 6 6-6"/>',
        'shrink' => '<path d="M20 10h-6V4m0 6 6-6M4 14h6v6m0-6-6 6"/>',
        'play' => '<path d="m9 5 11 7-11 7V5Z" fill="currentColor" stroke-linejoin="round"/>',
        'pause' => '<path d="M9 5v14m6-14v14" stroke-width="2.8"/>',
        'up' => '<path d="m6 14 6-6 6 6"/>',
        'down' => '<path d="m6 10 6 6 6-6"/>',
        'left' => '<path d="m14 6-6 6 6 6"/>',
        'right' => '<path d="m10 6 6 6-6 6"/>',
        'score' => '<path d="M3 18h18M6 14v-3m6 3V6m6 8v-5"/>',
        'speed' => '<path d="m13 2-8 12h6l-1 8 9-12h-6l1-8Z"/>',
        'length' => '<rect x="3" y="9" width="5" height="6" rx="1"/><rect x="8" y="9" width="5" height="6" rx="1"/><rect x="13" y="8" width="8" height="8" rx="2"/>',
        'layers' => '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
        'wrap' => '<path d="M20 11a8 8 0 1 0-4 8m4-13v5h-5"/>',
        'timer' => '<circle cx="12" cy="13" r="8"/><path d="M10 2h4m-2 7v4l3 2m3-8 2-2"/>',
        'trophy' => '<path d="M8 21h8m-4-4v4m-5-6a5 5 0 0 0 10 0V4H7v11Zm0-9H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4"/>',
        'keyboard' => '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 14h.01M10 14h4m4 0h.01"/>',
        'close' => '<path d="m6 6 12 12M6 18 18 6"/>',
        'apple' => '<path d="M12 7.5c-1.6-1.1-5.2-1.4-6.6 1.7-1.3 2.9-.2 8 2.3 10.3 1.3 1.2 2.7.9 4.3.2 1.6.7 3 1 4.3-.2 2.5-2.3 3.6-7.4 2.3-10.3-1.4-3.1-5-2.8-6.6-1.7Z"/><path d="M12 7.5c0-2.1.9-3.6 2.7-4.5"/>',
        'star' => '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
        'map' => '<path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5V4l-6 2.5L9 4Zm0 0v13m6-10.5v13"/>',
        'crown' => '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8Z"/>',
        'basket' => '<path d="M4 10h16l-1.5 9h-13L4 10Zm3 0 3-6m7 6-3-6M9 14v2m6-2v2"/>',
        'repeat' => '<path d="m17 2 3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3m13-3v2a4 4 0 0 1-4 4H4"/>',
        'lock' => '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
        'music' => '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
        'vibrate' => '<rect x="8" y="3" width="8" height="18" rx="2"/><path d="M4 8v8m16-8v8M1.5 10v4m21-4v4"/>',
        'medal' => '<circle cx="12" cy="15" r="6"/><path d="m8 3 2.5 6M16 3l-2.5 6M12 12.5l.9 1.8 2 .3-1.4 1.4.3 2-1.8-.9-1.8.9.3-2-1.4-1.4 2-.3.9-1.8Z"/>',
    ];

    return '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $paths[$name] . '</svg>';
}

$achievements = [
    'first-bite' => ['First bite', 'Eat your first fruit.', 'apple'],
    'growing' => ['Growing up', 'Reach a length of 15.', 'length'],
    'serpent' => ['Serpent', 'Reach a length of 40.', 'length'],
    'century' => ['Century', 'Score 100 in one run.', 'score'],
    'high-roller' => ['High roller', 'Score 300 in one run.', 'score'],
    'golden-touch' => ['Golden touch', 'Eat a golden fruit.', 'star'],
    'gold-rush' => ['Gold rush', 'Eat 3 golden fruit in one run.', 'star'],
    'top-speed' => ['Top speed', 'Reach full speed in Classic.', 'speed'],
    'zen-master' => ['Zen master', 'Eat 50 fruit in one Zen run.', 'wrap'],
    'sprinter' => ['Sprinter', 'Score 150 in a Daily Sprint.', 'timer'],
    'explorer' => ['Explorer', 'Clear 3 Adventure stages in one run.', 'map'],
    'legend' => ['Legend', 'Clear all 8 Adventure stages.', 'crown'],
    'marathon' => ['Marathon', 'Survive 3 minutes in one run.', 'timer'],
    'collector' => ['Collector', 'Eat 500 fruit in total.', 'basket'],
    'regular' => ['Regular', 'Finish 25 runs.', 'repeat'],
    'perfect' => ['Perfect arena', 'Fill every tile in Classic or Zen.', 'trophy'],
];
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="theme-color" content="#0b1010">
    <meta name="description" content="Play Snake at the Relatives arcade. Chase golden fruit, clear Adventure stages and climb the Family and Global rankings.">
    <title>Snake Arcade · Relatives</title>
    <link rel="icon" href="<?= $assets ?>/img/snake-192.png" type="image/png">
    <link rel="apple-touch-icon" href="<?= $assets ?>/img/snake-192.png">
    <link rel="manifest" href="/games/snake/manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>/css/snake.css?v=<?= $version ?>">
    <script defer src="<?= $assets ?>/js/storage.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/api.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/audio.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/progress.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/engine.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/renderer.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>/js/snake.js?v=<?= $version ?>"></script>
</head>
<body data-user-id="<?= $userId ?>" data-offline-shell="<?= $offlineShell ? 'true' : 'false' ?>">
    <header class="site-header">
        <div class="header-inner">
            <div class="header-navigation">
                <a class="back-link" href="/games/"><?= snakeIcon('back') ?><span>All games</span></a>
                <div class="arcade-brand"><?= snakeIcon('arcade') ?><span>Relatives <strong>Arcade</strong></span></div>
            </div>
            <div class="header-actions">
                <span id="sync-indicator" class="connection" data-status="local" role="status">
                    <span class="connection-dot"></span><span id="sync-label">Loading</span>
                </span>
                <button id="sound-btn" class="icon-button sound-button" type="button" aria-label="Sound" aria-pressed="true" title="Toggle sound">
                    <span data-sound-on><?= snakeIcon('sound') ?></span>
                    <span data-sound-off hidden><?= snakeIcon('mute') ?></span>
                </button>
                <button id="customize-btn" class="icon-button customize-button" type="button" aria-label="Customize" aria-haspopup="dialog">
                    <?= snakeIcon('sliders') ?><span class="customize-label">Customize</span>
                </button>
            </div>
        </div>
    </header>

    <main id="arcade" class="arcade-layout" data-state="idle" data-mode="classic">
        <h1 class="sr-only">Snake Arcade</h1>

        <section id="cabinet" class="cabinet panel" aria-labelledby="arena-title">
            <div class="cabinet-header">
                <div class="arena-heading">
                    <h2 id="arena-title" class="section-label"><?= snakeIcon('arena') ?> Arena</h2>
                    <span class="arena-status"><span></span><span id="arena-label">Ready</span></span>
                </div>
                <div class="arena-actions">
                    <span class="focus-score">Score <strong id="focus-score">000</strong></span>
                    <span id="sprint-clock" class="sprint-clock" role="timer" aria-label="Sprint time remaining" hidden>
                        <?= snakeIcon('timer') ?><span id="sprint-time">1:00</span>
                    </span>
                    <span id="stage-meter" class="stage-meter" hidden>
                        <?= snakeIcon('map') ?><span>Stage <strong id="stage-number">1</strong>/8</span>
                        <span class="stage-fruit" aria-label="Fruit eaten this stage"><span id="stage-fruit">0</span>/10</span>
                    </span>
                    <button id="focus-btn" class="icon-button focus-button" type="button" aria-label="Focus view" aria-pressed="false" aria-keyshortcuts="F" title="Focus view (F)">
                        <span data-enter-focus><?= snakeIcon('expand') ?></span>
                        <span data-exit-focus hidden><?= snakeIcon('shrink') ?></span>
                        <span class="focus-label">Focus</span>
                    </button>
                </div>
            </div>

            <div class="playfield" id="playfield" data-theme="neon" data-mode="classic" data-orient="landscape">
                <canvas id="game-canvas" width="750" height="480" tabindex="-1" aria-label="Snake playfield" aria-describedby="game-controls">
                    Use a browser with Canvas support to play Snake.
                </canvas>

                <div id="start-screen" class="start-screen">
                    <img class="cover-art" src="<?= $assets ?>/img/snake-cabinet-v1.webp" width="1440" height="960" alt="" fetchpriority="high" draggable="false">
                    <div class="start-copy">
                        <p class="cover-kicker"><span></span> <span id="cover-mode">Classic mode</span></p>
                        <p class="cover-title" aria-hidden="true">SNAKE<span>.</span></p>
                        <p id="cover-description" class="cover-description">Eat. Grow. Stay alive.</p>
                        <ul class="cover-legend" aria-label="Scoring">
                            <li><span class="legend-fruit" aria-hidden="true"></span>Fruit <strong>+10</strong></li>
                            <li><span class="legend-golden" aria-hidden="true"></span>Golden <strong>+50</strong></li>
                        </ul>
                        <button id="start-btn" type="button" class="primary-button"><?= snakeIcon('play') ?> Play Snake</button>
                        <p class="start-key keyboard-hint">Press <kbd>Space</kbd> to start</p>
                    </div>
                </div>

                <div id="sprint-meter" class="sprint-meter" aria-hidden="true" hidden><span></span></div>

                <div id="ready-screen" class="ready-screen" aria-hidden="true" hidden>
                    <span id="ready-label">Get ready</span>
                </div>

                <div id="toast-stack" class="toast-stack" aria-hidden="true"></div>

                <section id="pause-screen" class="arena-overlay" aria-labelledby="paused-title" hidden>
                    <p class="overlay-icon"><?= snakeIcon('pause') ?></p>
                    <h2 id="paused-title">Paused</h2>
                    <button id="resume-btn" type="button" class="primary-button"><?= snakeIcon('play') ?> Resume</button>
                    <div class="overlay-actions">
                        <button id="restart-btn" type="button" class="text-button">Restart</button>
                        <button id="quit-btn" type="button" class="text-button">Main menu</button>
                    </div>
                </section>

                <section id="gameover-screen" class="arena-overlay" aria-labelledby="result-title" hidden>
                    <p id="record-label" class="result-record" hidden><?= snakeIcon('trophy') ?> New personal best</p>
                    <h2 id="result-title">Run complete</h2>
                    <p id="result-detail" class="result-detail"></p>
                    <p id="final-score" class="final-score" aria-label="Final score">000</p>
                    <dl class="result-stats">
                        <div><dt>Fruit</dt><dd id="result-fruit">0</dd></div>
                        <div><dt>Golden</dt><dd id="result-golden">0</dd></div>
                        <div><dt>Length</dt><dd id="result-length">3</dd></div>
                        <div><dt>Time</dt><dd id="result-time">0:00</dd></div>
                        <div id="result-stage-row" hidden><dt>Stage</dt><dd id="result-stage">1</dd></div>
                    </dl>
                    <ul id="result-trophies" class="result-trophies" aria-label="Trophies unlocked this run" hidden></ul>
                    <p id="score-status" class="score-status" role="status"></p>
                    <div class="overlay-actions result-actions">
                        <button id="playagain-btn" type="button" class="primary-button"><?= snakeIcon('play') ?> Play again</button>
                        <button id="result-menu-btn" type="button" class="text-button">Main menu</button>
                    </div>
                </section>
            </div>

            <div class="cabinet-controls" id="game-controls">
                <div class="steering-guide">
                    <span class="guide-icon"><?= snakeIcon('keyboard') ?></span>
                    <div class="keyboard-hint">
                        <span class="control-caption">Move</span>
                        <div class="keys" aria-label="Arrow keys or W A S D">
                            <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd><span>or</span><kbd>W A S D</kbd>
                        </div>
                    </div>
                    <div class="touch-hint">
                        <span class="control-caption">Move</span>
                        <span>Swipe or use the pad</span>
                    </div>
                </div>
                <div id="direction-pad" class="direction-pad" role="group" aria-label="Direction pad">
                    <button class="direction up" type="button" data-direction="up" aria-label="Move up" disabled><?= snakeIcon('up') ?></button>
                    <button class="direction left" type="button" data-direction="left" aria-label="Move left" disabled><?= snakeIcon('left') ?></button>
                    <span class="pad-center" aria-hidden="true"></span>
                    <button class="direction right" type="button" data-direction="right" aria-label="Move right" disabled><?= snakeIcon('right') ?></button>
                    <button class="direction down" type="button" data-direction="down" aria-label="Move down" disabled><?= snakeIcon('down') ?></button>
                </div>
                <button id="pause-btn" class="pause-button" type="button" aria-label="Pause" disabled>
                    <?= snakeIcon('pause') ?><span>Pause</span><kbd class="keyboard-hint">P</kbd>
                </button>
            </div>
        </section>

        <section class="run-panel panel" aria-labelledby="run-title">
            <h2 id="run-title" class="section-label"><?= snakeIcon('score') ?> Run stats</h2>
            <dl class="scoreboard">
                <div class="score-block current">
                    <dt>Score</dt>
                    <dd id="current-score">000</dd>
                </div>
                <div class="score-block">
                    <dt id="best-label">Personal best</dt>
                    <dd id="best-score">000</dd>
                </div>
            </dl>
            <dl class="run-metrics">
                <div>
                    <dt><?= snakeIcon('length') ?> Length</dt>
                    <dd id="snake-length">03</dd>
                </div>
                <div>
                    <dt><?= snakeIcon('speed') ?> Speed</dt>
                    <dd id="snake-speed">1.00×</dd>
                </div>
            </dl>
        </section>

        <section class="mode-panel panel" aria-labelledby="mode-title">
            <h2 id="mode-title" class="section-label"><?= snakeIcon('layers') ?> Game mode</h2>
            <div class="mode-options" role="group" aria-labelledby="mode-title">
                <button class="mode-button" type="button" data-mode="classic" aria-pressed="true">
                    <span class="mode-icon"><?= snakeIcon('speed') ?></span>
                    <span><strong>Classic</strong><small>Solid walls · Ranked</small></span>
                </button>
                <button class="mode-button" type="button" data-mode="zen" aria-pressed="false">
                    <span class="mode-icon"><?= snakeIcon('wrap') ?></span>
                    <span><strong>Zen</strong><small>Wrap edges · Practice</small></span>
                </button>
                <button class="mode-button" type="button" data-mode="sprint" aria-pressed="false">
                    <span class="mode-icon"><?= snakeIcon('timer') ?></span>
                    <span><strong>Daily Sprint</strong><small>60 seconds · Daily route</small></span>
                </button>
                <button class="mode-button" type="button" data-mode="adventure" aria-pressed="false">
                    <span class="mode-icon"><?= snakeIcon('map') ?></span>
                    <span><strong>Adventure</strong><small>8 stages · Walls &amp; portals</small></span>
                </button>
            </div>
        </section>

        <section id="rankings" class="rank-panel panel" aria-labelledby="ranks-title">
            <div class="rank-header">
                <h2 id="ranks-title" class="section-label"><?= snakeIcon('trophy') ?> Leaderboard</h2>
                <label class="range-select">
                    <span class="sr-only">Score period</span>
                    <select id="rank-range">
                        <option value="week">This week</option>
                        <option value="today">Today</option>
                    </select>
                </label>
            </div>
            <div class="rank-switch" role="group" aria-label="Leaderboard scope">
                <button type="button" data-scope="family" aria-pressed="true">Family</button>
                <button type="button" data-scope="global" aria-pressed="false">Global</button>
            </div>
            <p id="rank-message" class="rank-message" role="status">Loading scores…</p>
            <ol id="rank-list" class="rank-list" aria-label="Top scores" hidden></ol>
        </section>

        <section class="trophy-panel panel" aria-labelledby="trophy-title">
            <div class="trophy-header">
                <h2 id="trophy-title" class="section-label"><?= snakeIcon('medal') ?> Trophy case</h2>
                <p class="trophy-count"><strong id="trophy-count">0</strong> of <?= count($achievements) ?> unlocked</p>
            </div>
            <dl class="lifetime-stats">
                <div><dt>Runs</dt><dd id="life-runs">0</dd></div>
                <div><dt>Fruit eaten</dt><dd id="life-fruit">0</dd></div>
                <div><dt>Golden fruit</dt><dd id="life-golden">0</dd></div>
                <div><dt>Longest snake</dt><dd id="life-longest">0</dd></div>
            </dl>
            <ul id="trophy-list" class="trophy-list">
                <?php foreach ($achievements as $id => [$name, $description, $icon]): ?>
                <li data-achievement="<?= htmlspecialchars($id, ENT_QUOTES) ?>" data-unlocked="false">
                    <span class="trophy-icon"><?= snakeIcon($icon) ?><span class="trophy-lock"><?= snakeIcon('lock') ?></span></span>
                    <span class="trophy-text">
                        <strong><?= htmlspecialchars($name, ENT_QUOTES) ?></strong>
                        <small><?= htmlspecialchars($description, ENT_QUOTES) ?></small>
                    </span>
                    <span class="sr-only trophy-state">Locked</span>
                </li>
                <?php endforeach; ?>
            </ul>
        </section>
    </main>

    <footer class="site-footer">
        <p>+10 points per fruit<span></span>Golden fruit +50<span></span>Classic speeds up after every third fruit</p>
    </footer>

    <dialog id="customize-dialog" class="customize-dialog" aria-labelledby="customize-title">
        <div class="dialog-header">
            <h2 id="customize-title">Customize</h2>
            <form method="dialog">
                <button class="icon-button" value="close" aria-label="Close customization"><?= snakeIcon('close') ?></button>
            </form>
        </div>
        <div class="dialog-content">
            <fieldset>
                <legend>Arena theme</legend>
                <div id="theme-options" class="theme-options">
                    <button type="button" data-theme="neon" aria-pressed="true"><span></span> Neon</button>
                    <button type="button" data-theme="realistic" aria-pressed="false"><span></span> Meadow</button>
                    <button type="button" data-theme="casual" aria-pressed="false"><span></span> Candy</button>
                    <button type="button" data-theme="ocean" aria-pressed="false"><span></span> Ocean</button>
                    <button type="button" data-theme="lava" aria-pressed="false"><span></span> Lava</button>
                    <button type="button" data-theme="classic" aria-pressed="false"><span></span> LCD</button>
                </div>
            </fieldset>
            <fieldset>
                <legend>Snake pattern</legend>
                <p class="field-hint">Pick colors in the order you want them to repeat.</p>
                <div id="color-options" class="color-options"></div>
                <button id="reset-colors" type="button" class="text-button">Use theme colors</button>
            </fieldset>
            <fieldset>
                <legend>Snake face</legend>
                <label class="face-select">
                    <span class="sr-only">Snake face</span>
                    <select id="face-select">
                        <option value="">Default eyes</option>
                        <option>😀</option><option>😎</option><option>🥳</option><option>😍</option>
                        <option>🤖</option><option>😈</option><option>👽</option><option>🐸</option>
                        <option>🐵</option><option>🐱</option><option>🐶</option><option>🦊</option>
                        <option>🐼</option><option>🐯</option><option>🐲</option><option>💀</option>
                    </select>
                </label>
            </fieldset>
            <div id="preview-wrap" class="skin-preview" data-theme="neon">
                <canvas id="skin-preview" width="480" height="120" aria-label="Snake appearance preview"></canvas>
            </div>
            <fieldset>
                <legend>Sound and feel</legend>
                <label class="switch-row">
                    <span class="switch-label"><?= snakeIcon('music') ?> Music while playing</span>
                    <input id="music-toggle" type="checkbox" role="switch">
                </label>
                <label id="haptics-row" class="switch-row">
                    <span class="switch-label"><?= snakeIcon('vibrate') ?> Vibration</span>
                    <input id="haptics-toggle" type="checkbox" role="switch">
                </label>
            </fieldset>
        </div>
        <form method="dialog" class="dialog-actions">
            <button class="primary-button" value="done">Done</button>
        </form>
    </dialog>
    <span id="game-announcement" class="sr-only" role="status"></span>
</body>
</html>
