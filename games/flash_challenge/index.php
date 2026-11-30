<?php
declare(strict_types=1);

require_once __DIR__ . '/../../core/session_boot.php';

header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

$game = '/games/flash_challenge/';
$signin = '/login.php?redirect=' . rawurlencode($game);
if (empty($_SESSION['user_id'])) {
    header('Location: ' . $signin, true, 302);
    exit;
}

$offline = ($_GET['offline'] ?? '') === '1';
$account = $csrf = '';
if (!$offline) {
    require_once __DIR__ . '/../../core/bootstrap.php';
    try {
        $user = (new Auth($db))->getCurrentUser();
        if (!$user) {
            header('Location: ' . $signin . '&session_expired=1', true, 302);
            exit;
        }
        $account = (string) (int) $user['id'];
        $csrf = htmlspecialchars((string) $user['csrf_token'], ENT_QUOTES | ENT_SUBSTITUTE);
    } catch (Throwable $error) {
        error_log('Flash Challenge page: ' . $error->getMessage());
        header('Location: ' . $signin, true, 302);
        exit;
    }
}
session_write_close();
$version = '2.0.0';
$assets = $game . 'assets/';
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#101824">
    <meta name="description" content="One daily question, thirty seconds, and a family leaderboard. Warm up with offline Flash Challenge practice rounds.">
    <meta name="flash-token" content="<?= $csrf ?>">
    <title>Flash Challenge · Relatives Arcade</title>
    <link rel="icon" type="image/png" href="<?= $assets ?>img/flash-192.png">
    <link rel="apple-touch-icon" href="<?= $assets ?>img/flash-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>css/flash.css?v=<?= $version ?>">
    <?php foreach (['model', 'practice', 'voice', 'share', 'flash'] as $script): ?>
    <script defer src="<?= $assets ?>js/<?= $script ?>.js?v=<?= $version ?>"></script>
    <?php endforeach; ?>
</head>
<body data-account="<?= $account ?>" data-offline="<?= $offline ? 'true' : 'false' ?>" data-view="lobby">
    <header class="flash-header">
        <div class="frame navigation">
            <div class="nav-start">
                <a class="back-link" href="/games/"><span aria-hidden="true">←</span> All games</a>
                <button class="brand" type="button" id="lobby-link" aria-label="Flash Challenge lobby"><span class="bolt-mark" aria-hidden="true"></span><span>Flash Challenge</span></button>
            </div>
            <div class="nav-actions">
                <button class="button compact" type="button" id="open-ranks">Ranks</button>
                <button class="button compact" type="button" id="open-history">History</button>
                <button class="button compact option-button" type="button" id="open-options" aria-label="Options"><span aria-hidden="true"></span></button>
            </div>
        </div>
    </header>

    <main class="frame">
        <section id="screen-lobby" class="flash-screen" aria-labelledby="flash-title">
            <div class="flash-hero">
                <div class="hero-art"><img src="/games/assets/flash-stage.webp" width="1200" height="800" alt="" fetchpriority="high" draggable="false"></div>
                <div class="hero-copy">
                    <p class="kicker"><span></span> Daily trivia</p>
                    <h1 id="flash-title" tabindex="-1">Flash <em>Challenge</em></h1>
                    <p class="hero-lede">One question. Thirty seconds.</p>
                    <div class="hero-controls">
                        <button type="button" id="start-daily" class="button primary" disabled><span id="daily-action">Start today’s challenge</span><i class="chevron" aria-hidden="true"></i></button>
                        <button type="button" id="start-practice" class="button secondary">Practice</button>
                    </div>
                    <p id="daily-status" class="small" role="status">Checking today’s question…</p>
                    <button type="button" class="button text-button" id="reload-daily" hidden>Check connection <i class="chevron" aria-hidden="true"></i></button>
                </div>
            </div>
            <div class="lobby-strip" aria-label="Challenge information">
                <div><span class="strip-label">Today’s category</span><strong id="daily-category">—</strong><small id="daily-date"></small></div>
                <div><span class="strip-label">Your streak</span><strong id="lobby-streak">—</strong><small id="family-count"></small></div>
                <div><span class="strip-label">Practice best</span><strong id="practice-best">—</strong><small>Saved on this device</small></div>
            </div>
        </section>

        <section id="screen-round" class="flash-screen stage-grid" aria-labelledby="question" hidden>
            <aside class="panel clock-panel" aria-label="Round timer">
                <p id="round-mode" class="kicker"></p>
                <div class="clock" id="clock">
                    <div class="clock-face"><strong id="seconds" role="timer" aria-label="Seconds left">30</strong><span>Seconds left</span></div>
                </div>
            </aside>
            <article class="panel question-panel">
                <div class="question-meta"><span id="question-category" class="category"></span><span id="question-difficulty" class="small"></span></div>
                <h1 id="question" tabindex="-1"></h1>
                <p id="format-hint" class="muted"></p>
                <form id="answer-form" class="answer-form">
                    <label for="answer">Your answer</label>
                    <input id="answer" name="answer" placeholder="Type your answer" maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="send">
                    <div class="answer-actions">
                        <button type="submit" class="button primary" id="lock-answer" disabled>Lock answer <i class="chevron" aria-hidden="true"></i></button>
                        <button type="button" id="mic" class="button secondary" aria-pressed="false" hidden>Use mic</button>
                    </div>
                    <p class="small muted" id="answer-status" role="status">Your draft is submitted when the clock hits zero.</p>
                </form>
            </article>
        </section>

        <section id="screen-pending" class="flash-screen pending-panel panel" aria-labelledby="pending-title" hidden>
            <span class="bolt-mark" aria-hidden="true"></span>
            <h1 id="pending-title" tabindex="-1">Checking your answer…</h1>
            <p id="pending-message" class="muted" role="status"></p>
            <div class="button-row">
                <button type="button" id="retry-submit" class="button primary" hidden>Check result</button>
                <button type="button" id="pending-lobby" class="button secondary" hidden>Back to lobby</button>
                <a class="button secondary" href="<?= $signin ?>" id="sign-in-again" hidden>Sign in</a>
            </div>
        </section>

        <section id="screen-result" class="flash-screen result-grid" aria-labelledby="result-title" hidden>
            <div class="panel result-scorecard" id="result-scorecard">
                <p id="result-mode" class="kicker"></p>
                <h1 id="result-title" tabindex="-1"></h1>
                <div class="score-total"><strong id="score-total">0</strong><span> / 120 points</span></div>
                <p class="result-detail" id="result-reason"></p>
                <dl class="score-breakdown">
                    <div><dt>Answer</dt><dd id="score-base">0</dd></div>
                    <div><dt>Speed bonus</dt><dd id="score-bonus">0</dd></div>
                    <div><dt>Time</dt><dd id="score-time">0.0s</dd></div>
                </dl>
                <p class="record-banner" id="result-best" hidden></p>
            </div>
            <div class="panel result-review">
                <p class="kicker" id="result-category"></p>
                <h2 id="result-question"></h2>
                <dl class="answer-review">
                    <div><dt>Your answer</dt><dd id="your-answer"></dd></div>
                    <div><dt>Accepted answer</dt><dd id="accepted-answer"></dd></div>
                </dl>
                <p class="muted small" id="result-ranks" hidden></p>
                <div class="button-row">
                    <button type="button" id="result-share" class="button primary">Share result</button>
                    <button type="button" id="practice-again" class="button primary" hidden>Next practice question <i class="chevron" aria-hidden="true"></i></button>
                    <button type="button" id="result-rank-button" class="button secondary">View ranks</button>
                    <button type="button" id="result-home" class="button secondary">Lobby</button>
                </div>
                <p id="next-daily" class="small muted" hidden></p>
            </div>
        </section>
    </main>

    <dialog id="options-dialog" class="dialog" aria-labelledby="options-title">
        <div class="dialog-header"><h2 id="options-title">How to play</h2><form method="dialog"><button type="submit" class="button close" aria-label="Close options" autofocus>×</button></form></div>
        <ol class="rules">
            <li>The ranked question is revealed when your 30 seconds start. You get one ranked attempt each day.</li>
            <li>Type or dictate an answer. Lock it in early for up to 20 extra points, or let the clock submit your draft at zero.</li>
            <li>Practice questions work offline and keep their own best score. The next ranked question opens at midnight in South Africa.</li>
        </ol>
        <label class="setting-row">Sound and vibration <input type="checkbox" id="setting-sound"></label>
        <label class="setting-row">Daylight theme <input type="checkbox" id="setting-theme"></label>
    </dialog>

    <dialog id="ranks-dialog" class="dialog data-dialog" aria-labelledby="ranks-title">
        <div class="dialog-header"><h2 id="ranks-title">Leaderboards</h2><form method="dialog"><button type="submit" class="button close" aria-label="Close leaderboards" autofocus>×</button></form></div>
        <div class="choice-row" role="group" aria-label="Rankings">
            <button type="button" data-ranks="solo" aria-pressed="true">Personal</button>
            <button type="button" data-ranks="family" aria-pressed="false">Family</button>
            <button type="button" data-ranks="global" aria-pressed="false">Global</button>
        </div>
        <p id="ranks-status" class="small muted" role="status"></p>
        <div id="ranks-content"></div>
    </dialog>

    <dialog id="history-dialog" class="dialog data-dialog" aria-labelledby="history-title">
        <div class="dialog-header"><h2 id="history-title">Last 14 days</h2><form method="dialog"><button type="submit" class="button close" aria-label="Close history" autofocus>×</button></form></div>
        <p id="history-status" class="small muted" role="status"></p>
        <ol id="history-calendar" class="calendar" aria-label="Days played"></ol>
        <ol id="history-results" class="data-list"></ol>
    </dialog>

    <dialog id="share-dialog" class="dialog share-dialog" aria-labelledby="share-title">
        <div class="dialog-header"><h2 id="share-title">Share your score</h2><form method="dialog"><button type="submit" class="button close" aria-label="Close sharing" autofocus>×</button></form></div>
        <canvas id="share-canvas" width="720" height="425" role="img" aria-label="Flash Challenge score card"></canvas>
        <div class="button-row">
            <button type="button" class="button primary" id="download-score">Save image</button>
            <button type="button" class="button secondary" id="copy-score">Copy score</button>
        </div>
        <p class="small muted" id="share-status" role="status"></p>
    </dialog>
</body>
</html>
