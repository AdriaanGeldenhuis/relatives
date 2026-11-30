<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=' . urlencode('/games/mahjong_solitaire/'), true, 302);
    exit;
}

$offline = ($_GET['offline'] ?? '') === '1';
$account = '';
if (!$offline) {
    require_once __DIR__ . '/../../core/bootstrap.php';
    try {
        $user = (new Auth($db))->getCurrentUser();
        if (!$user) {
            header('Location: /login.php?session_expired=1', true, 302);
            exit;
        }
        $account = (string) (int) $user['id'];
    } catch (Exception $error) {
        error_log('Memory Match: ' . $error->getMessage());
        header('Location: /login.php?error=1', true, 302);
        exit;
    }
}

session_write_close();
$game = '/games/mahjong_solitaire/';
$assets = $game . 'assets/';
$version = '2.0';
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#173a2f">
    <meta name="description" content="Pair porcelain tiles and clear the stack in Memory Match. Choose one of three layouts and play with or without a clock.">
    <title>Memory Match · Relatives Arcade</title>
    <link rel="icon" type="image/png" href="<?= $assets ?>img/memory-192.png">
    <link rel="apple-touch-icon" href="<?= $assets ?>img/memory-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>css/game.css?v=<?= $version ?>">
    <?php foreach (['layouts', 'engine', 'audio', 'glyphs', 'renderer', 'game'] as $script): ?>
    <script defer src="<?= $assets ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-account="<?= $account ?>" data-offline="<?= $offline ? 'true' : 'false' ?>" data-view="menu">
    <header id="lobby-header" class="site-header">
        <div class="header-inner page-width">
            <div class="header-brand">
                <a class="back-link" href="/games/"><span aria-hidden="true">←</span> All games</a>
                <span class="arcade-brand"><span class="tile-mark" aria-hidden="true"></span> Relatives Arcade</span>
            </div>
            <div class="header-actions">
                <button type="button" id="btn-help" class="button header-button" aria-haspopup="dialog">How to play</button>
                <button type="button" id="btn-settings" class="button header-button" aria-haspopup="dialog">Settings</button>
            </div>
        </div>
    </header>

    <main>
        <div id="screen-menu" class="page-width cabinet">
            <section class="cover" aria-labelledby="game-title">
                <div class="cover-copy">
                    <p class="eyebrow"><span aria-hidden="true"></span> Layered tile puzzle</p>
                    <h1 id="game-title">Memory <em>Match</em></h1>
                    <p class="cover-description">Find matching pairs and uncover the stack, one layer at a time.</p>
                    <p class="cover-rule">A tile is free when it has nothing on top and at least one open side.</p>
                </div>
                <div class="cover-image">
                    <img src="<?= $assets ?>img/porcelain-cover.webp" width="1536" height="1024" fetchpriority="high" alt="" draggable="false">
                </div>
            </section>

            <section class="layout-section" aria-labelledby="layouts-title">
                <div class="section-heading">
                    <h2 id="layouts-title">Choose a layout</h2>
                    <div class="pace-toggle" role="group" aria-label="Round timer">
                        <button type="button" data-timed="true" aria-pressed="true">Timed</button>
                        <button type="button" data-timed="false" aria-pressed="false">Untimed</button>
                    </div>
                </div>
                <div class="layout-grid">
                    <?php foreach (['simple' => 'Easy', 'medium' => 'Medium', 'turtle' => 'Classic'] as $key => $name): ?>
                    <button type="button" class="layout-card" data-layout="<?= $key ?>">
                        <span class="layout-mark <?= $key ?>-mark" aria-hidden="true"><i></i><i></i><i></i></span>
                        <span class="layout-copy"><strong><?= $name ?></strong><small data-detail></small><small class="layout-best" data-record hidden></small></span>
                        <span class="chevron" aria-hidden="true"></span>
                    </button>
                    <?php endforeach; ?>
                </div>
            </section>
        </div>

        <section id="screen-game" class="game-view" aria-label="Memory Match round" hidden>
            <div class="run-shell">
                <header class="run-header">
                    <div class="run-brand"><span class="tile-mark" aria-hidden="true"></span><span>Memory Match</span></div>
                    <strong id="round-title" class="round-title"></strong>
                    <button type="button" class="button pause-button" id="btn-pause" aria-label="Pause round" aria-keyshortcuts="Escape P" title="Pause round"><span class="pause-mark" aria-hidden="true"></span><span class="pause-label">Pause</span></button>
                </header>

                <div class="board-group">
                    <div id="board-table" class="table">
                        <div id="tile-stack" class="tile-stack" role="group" aria-label="Tile stack"></div>
                        <p id="empty-message" class="empty-message" hidden>Board cleared</p>
                    </div>
                    <p id="board-message" class="board-message" role="status">Select two matching free tiles.</p>
                </div>

                <aside class="run-side" aria-label="Round stats and tools">
                    <section class="score-panel" aria-label="Round stats">
                        <div class="pair-progress">
                            <div><label for="pair-meter" class="stat-label">Pairs cleared</label><strong id="hud-pairs">0 / 18</strong></div>
                            <progress id="pair-meter" value="0" max="18"></progress>
                        </div>
                        <div class="stat-grid">
                            <div><span class="stat-label">Moves</span><strong id="hud-moves">0</strong></div>
                            <div><span class="stat-label">Free pairs</span><strong id="hud-available">0</strong></div>
                            <div id="timer-box" class="clock-stat"><span id="time-label" class="stat-label">Time left</span><strong id="hud-timer" role="timer">3:00</strong></div>
                        </div>
                    </section>

                    <section class="tool-panel" aria-label="Puzzle tools">
                        <button type="button" class="button tool-button" id="btn-hint" aria-keyshortcuts="H"><span class="tool-mark hint-mark" aria-hidden="true">?</span><span>Hint</span><small id="hint-count"></small></button>
                        <button type="button" class="button tool-button" id="btn-undo" aria-keyshortcuts="U"><span class="tool-mark" aria-hidden="true">↶</span><span>Undo</span></button>
                        <button type="button" class="button tool-button" id="btn-shuffle" aria-keyshortcuts="S"><span class="tool-mark shuffle-mark" aria-hidden="true"></span><span>Shuffle</span><small id="shuffle-count"></small></button>
                        <p class="keyboard-tip">Use arrow keys to move and Space or Enter to select.</p>
                    </section>
                </aside>
            </div>
        </section>
    </main>

    <dialog id="overlay-help" class="dialog" aria-labelledby="help-title">
        <div class="dialog-header"><h2 id="help-title">How to play</h2><form method="dialog"><button type="submit" class="button close-button" aria-label="Close instructions" autofocus>×</button></form></div>
        <ol class="instructions">
            <li><strong>Find two identical symbols.</strong><p>You can pick a tile if its top and either side are clear.</p></li>
            <li><strong>Clear the stack.</strong><p>Matching tiles disappear and may free tiles beneath them. Timed rounds start with your first move or assist.</p></li>
            <li><strong>Use the tools.</strong><p>Hint highlights a free pair. Undo restores your last pair. Shuffle rearranges the remaining tiles if you get stuck.</p></li>
        </ol>
    </dialog>

    <dialog id="overlay-settings" class="dialog" aria-labelledby="settings-title">
        <div class="dialog-header"><h2 id="settings-title">Settings</h2><form method="dialog"><button type="submit" class="button close-button" aria-label="Close settings" autofocus>×</button></form></div>
        <div class="setting-row"><label for="setting-theme">Table theme</label><select id="setting-theme"><option value="jade">Jade</option><option value="bamboo">Bamboo</option><option value="night">Night</option></select></div>
        <label class="setting-row">Sound <input type="checkbox" id="setting-sound"></label>
        <label class="setting-row">Show clock <input type="checkbox" id="setting-timer"></label>
        <label class="setting-row">Highlight free tiles <input type="checkbox" id="setting-highlight"></label>
        <p class="setting-note">Choose Untimed on the layout screen to play without a time limit.</p>
    </dialog>

    <dialog id="overlay-pause" class="dialog round-dialog" aria-labelledby="pause-title">
        <h2 id="pause-title">Round paused</h2>
        <div class="dialog-actions">
            <button type="button" id="btn-resume" class="button primary" autofocus>Resume</button>
            <button type="button" id="btn-restart" class="button secondary">Restart level</button>
            <button type="button" id="btn-quit" class="button secondary">Choose layout</button>
        </div>
    </dialog>

    <dialog id="overlay-results" class="dialog round-dialog" aria-labelledby="results-title">
        <span id="result-mark" class="result-mark" aria-hidden="true"></span>
        <p id="result-round" class="eyebrow"></p>
        <h2 id="results-title">Board cleared</h2>
        <p id="result-record" class="result-record" hidden>New personal best</p>
        <dl class="result-stats">
            <div><dt>Time</dt><dd id="results-time">0:00</dd></div>
            <div><dt>Moves</dt><dd id="results-moves">0</dd></div>
            <div><dt>Accuracy</dt><dd id="results-accuracy">0%</dd></div>
        </dl>
        <p id="results-message" class="results-message"></p>
        <div class="dialog-actions">
            <button type="button" id="btn-next-level" class="button primary">Next level</button>
            <button type="button" id="btn-play-again" class="button secondary">Play again</button>
            <button type="button" id="btn-menu" class="button secondary">Choose layout</button>
        </div>
    </dialog>
</body>
</html>
