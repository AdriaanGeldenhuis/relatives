<?php
declare(strict_types=1);

$partyScreen ??= 'home';
$viewer = $partyScreen === 'viewer';
$offline = !$viewer && ($_GET['offline'] ?? '') === '1';
header('Cache-Control: private, no-store');
header('CDN-Cache-Control: no-store');

if (!$viewer) {
    require_once __DIR__ . '/../../core/session_boot.php';
    $route = '/games/30_seconds_offline/' . ($partyScreen === 'home' ? '' : basename($_SERVER['SCRIPT_NAME'] ?? 'index.php'));
    if (empty($_SESSION['user_id'])) {
        header('Location: /login.php?redirect=' . rawurlencode($route), true, 302);
        exit;
    }
    if (!$offline) {
        require_once __DIR__ . '/../../core/bootstrap.php';
        try {
            if (!(new Auth($db))->getCurrentUser()) {
                header('Location: /login.php?session_expired=1&redirect=' . rawurlencode($route), true, 302);
                exit;
            }
        } catch (Exception $error) {
            error_log('30 Seconds Party: ' . $error->getMessage());
            header('Location: /login.php?error=1', true, 302);
            exit;
        }
    }
    session_write_close();
}

$game = '/games/30_seconds_offline/';
$assets = $game . 'assets/';
$version = '2.0.0';
$decks = [
    'mix' => ['✦', 'Party Mix', 'Familiar words and one wild card.'],
    'chaos' => ['↯', 'Chaos', 'Try saying it with a straight face.'],
    'family' => ['★', 'Family', 'Clues for the whole room.'],
];
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#20122d">
    <meta name="description" content="Five clues, thirty seconds and a room full of guesses. Play 30 Seconds Party on one phone, with or without a connection.">
    <title><?= $viewer ? 'Score snapshot · 30 Seconds Party' : '30 Seconds Party · Relatives Arcade' ?></title>
    <link rel="icon" href="<?= $assets ?>img/party-192.png" type="image/png">
    <link rel="apple-touch-icon" href="<?= $assets ?>img/party-192.png">
    <link rel="manifest" href="<?= $game ?>manifest.json?v=<?= $version ?>">
    <link rel="stylesheet" href="<?= $assets ?>css/offline.css?v=<?= $version ?>">
    <?php if (!$viewer): ?>
    <script defer src="<?= $assets ?>vendor/qrcode.js?v=<?= $version ?>"></script>
    <?php endif; ?>
    <script defer src="<?= $assets ?>js/state.js?v=<?= $version ?>"></script>
    <?php if (!$viewer): ?>
    <script defer src="<?= $assets ?>js/audio.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>js/speech.js?v=<?= $version ?>"></script>
    <script defer src="<?= $assets ?>js/sharecard.js?v=<?= $version ?>"></script>
    <?php endif; ?>
    <script defer src="<?= $assets ?>js/app.js?v=<?= $version ?>"></script>
</head>
<body data-entry="<?= $partyScreen ?>" data-offline="<?= $offline ? 'true' : 'false' ?>" data-version="<?= $version ?>" data-screen="<?= $viewer ? 'viewer' : 'home' ?>">
    <header class="site-bar">
        <div class="site-inner">
            <div class="site-links">
                <a class="back-hub" href="/games/"><span aria-hidden="true">←</span> All games</a>
                <a class="site-logo" id="party-home" href="<?= $game ?>" aria-label="30 Seconds Party lobby"><span class="logo-dial" aria-hidden="true">30</span><span>30 Seconds Party</span></a>
            </div>
            <?php if (!$viewer): ?>
            <div class="site-actions">
                <button type="button" id="open-rules" class="button header-button">How to play</button>
                <button type="button" id="open-settings" class="button header-button" aria-label="Settings"><span class="settings-icon" aria-hidden="true"></span><span class="settings-label">Settings</span></button>
            </div>
            <?php endif; ?>
        </div>
    </header>
    <main class="frame">
    <?php if ($viewer): ?>
        <section class="viewer-area panel" aria-labelledby="viewer-title">
            <p class="eyebrow">30 Seconds Party</p>
            <h1 class="screen-title" id="viewer-title">Score snapshot</h1>
            <p class="muted" id="viewer-status" role="status">Open a link from the host or paste a score code below.</p>
            <ol id="viewer-scores" class="scores" hidden></ol>
            <form id="viewer-form" class="viewer-form">
                <label for="viewer-code">Score link or code</label>
                <textarea id="viewer-code" rows="3" spellcheck="false" required maxlength="13000"></textarea>
                <button class="button primary" type="submit">Show scores</button>
            </form>
        </section>
    <?php else: ?>
        <section id="screen-home" class="screen" aria-labelledby="hero-title">
            <div class="hero">
                <div class="hero-copy">
                    <p class="eyebrow hero-eyebrow">Relatives Arcade <span aria-hidden="true">✦</span> Pass &amp; play</p>
                    <h1 id="hero-title">30 Seconds <em>Party!</em></h1>
                    <p class="hero-description">Five clues. Thirty seconds. One room yelling “I knew that!”</p>
                    <div class="hero-actions">
                        <button type="button" id="new-party" class="button primary big">Start a party <span aria-hidden="true">→</span></button>
                        <button type="button" id="resume-party" class="button secondary big" hidden>Resume match</button>
                    </div>
                    <p class="hero-meta">2–6 teams <span aria-hidden="true">·</span> One phone <span aria-hidden="true">·</span> Offline after first load</p>
                </div>
                <div class="hero-art"><img src="<?= $assets ?>img/buzzer-party.webp" width="1400" height="933" fetchpriority="high" alt="" draggable="false"></div>
            </div>
            <div class="shelf-heading"><h2>Pick your deck</h2><button type="button" id="open-history" class="button text-button">Match history <span aria-hidden="true" class="diagonal-arrow"></span></button></div>
            <div class="deck-shelf">
                <?php foreach ($decks as $key => [$icon, $name, $description]): ?>
                <button type="button" class="deck-card" data-deck-link="<?= $key ?>" data-deck="<?= $key ?>">
                    <span class="deck-icon" aria-hidden="true"><?= $icon ?></span>
                    <span><strong><?= $name ?></strong><small><?= $description ?></small></span>
                    <span class="diagonal-arrow" aria-hidden="true"></span>
                </button>
                <?php endforeach; ?>
            </div>
        </section>

        <section id="screen-setup" class="screen inner-screen" aria-labelledby="setup-title" hidden>
            <div class="screen-heading">
                <p class="eyebrow">Party setup</p>
                <h1 class="screen-title" id="setup-title" tabindex="-1">Get the gang together.</h1>
                <p class="muted">Two players per team. You’ll swap roles every round.</p>
            </div>
            <form id="party-form" class="form-grid">
                <section class="panel team-panel" aria-labelledby="team-title">
                    <div class="panel-heading"><h2 id="team-title">Teams</h2><button type="button" id="shuffle-names" class="button text-button">Shuffle names <span aria-hidden="true">⟳</span></button></div>
                    <div id="team-fields" class="team-fields"></div>
                    <button type="button" id="add-team" class="button secondary add-team">+ Add team</button>
                </section>
                <section class="panel rules-panel" aria-labelledby="format-title">
                    <h2 id="format-title">Match rules</h2>
                    <fieldset>
                        <legend>Deck</legend>
                        <div class="deck-picker">
                            <?php foreach ($decks as $key => [$icon, $name, $description]): ?>
                            <label class="choice deck-choice" data-deck="<?= $key ?>">
                                <input type="radio" name="deck" value="<?= $key ?>" <?= $key === 'mix' ? 'checked' : '' ?>>
                                <span aria-hidden="true"><?= $icon ?></span> <strong><?= $name ?></strong>
                            </label>
                            <?php endforeach; ?>
                        </div>
                    </fieldset>
                    <fieldset>
                        <legend>How to win</legend>
                        <div class="mode-picker">
                            <label class="choice"><input type="radio" name="condition" value="score" checked>Target score</label>
                            <label class="choice"><input type="radio" name="condition" value="rounds">Fixed rounds</label>
                        </div>
                    </fieldset>
                    <div class="number-row" id="target-row"><label for="target-score">Points to reach</label><input id="target-score" name="target" type="number" inputmode="numeric" min="5" max="100" value="15" required></div>
                    <div class="number-row" id="rounds-row" hidden><label for="round-count">Rounds per team</label><input id="round-count" name="rounds" type="number" inputmode="numeric" min="1" max="30" value="3" required disabled></div>
                    <p class="small muted" id="condition-tip">Finish the round when a team reaches the target so every team gets the same number of turns.</p>
                    <label class="check-row"><input id="strict-clues" type="checkbox"> Strict clues <span class="small muted">Every word in the answer is off-limits.</span></label>
                    <button type="submit" class="button primary big setup-submit">Start match <span aria-hidden="true">→</span></button>
                </section>
            </form>
        </section>

        <section id="screen-ready" class="screen inner-screen turn-grid" aria-labelledby="ready-title" hidden>
            <div id="ready-panel" class="handoff panel">
                <p id="round-line" class="eyebrow"></p>
                <p class="handoff-kicker">Pass the phone to</p>
                <h1 class="screen-title" id="ready-title" tabindex="-1"></h1>
                <p id="handoff-hint" class="handoff-copy"></p>
                <div class="role-pair">
                    <div><span>Gives clues</span><strong id="explainer-name"></strong></div>
                    <div><span>Guesses</span><strong id="guesser-name"></strong></div>
                </div>
                <button type="button" class="button primary big" id="start-clock">Reveal &amp; start <span aria-hidden="true">→</span></button>
                <p class="small" id="reveal-note" role="status">The clock starts as soon as the first word appears.</p>
                <button type="button" class="button secondary" id="retry-deck" hidden>Reload deck</button>
            </div>
            <aside class="panel standings" aria-labelledby="standings-title">
                <h2 id="standings-title">Scoreboard</h2>
                <p class="small muted" id="match-format"></p>
                <ol id="ready-scores" class="scores"></ol>
                <div id="last-turn" class="last-turn" hidden><span id="last-points" class="points-chip"></span><p id="last-turn-text"></p></div>
                <button type="button" class="button secondary" id="ready-share">Share scores <span aria-hidden="true" class="diagonal-arrow"></span></button>
            </aside>
        </section>

        <section id="screen-play" class="screen play-screen" aria-label="Active turn" hidden>
            <div class="play-clock panel">
                <p class="eyebrow" id="play-team"></p>
                <div class="clock" id="clock-face">
                    <div class="clock-readout"><strong id="timer-seconds" role="timer">30</strong><span>Seconds left</span></div>
                </div>
                <div class="play-tally"><strong id="live-score">0</strong><span> / 5 guessed</span></div>
            </div>
            <div class="play-stage">
                <div class="clue-stack">
                    <article class="clue-card" id="clue-card" data-deck="mix">
                        <p class="eyebrow" id="clue-label"></p>
                        <h1 id="clue-word" tabindex="-1" aria-live="polite"></h1>
                        <span class="clue-suit" id="clue-suit" aria-hidden="true">✦</span>
                    </article>
                </div>
                <div class="clue-tabs" id="clue-tabs" aria-label="Jump to clue"></div>
                <div class="judge-actions">
                    <button type="button" id="pass-clue" class="button pass-button"><span aria-hidden="true">→</span> Pass</button>
                    <button type="button" id="correct-clue" class="button correct-button"><span aria-hidden="true">✓</span> Got it!</button>
                </div>
                <div class="play-utilities">
                    <button type="button" id="undo-clue" class="button text-button"><span aria-hidden="true">↶</span> Undo</button>
                    <span class="mic-chip small" id="mic-status" role="status" hidden></span>
                    <button type="button" id="finish-turn" class="button text-button">End turn</button>
                </div>
            </div>
        </section>

        <section id="screen-review" class="screen inner-screen review-screen" aria-labelledby="review-title" hidden>
            <div class="review-banner panel">
                <div>
                    <p class="eyebrow" id="review-team"></p>
                    <h1 class="screen-title" id="review-title" tabindex="-1">Time’s up!</h1>
                    <p id="review-reaction"></p>
                </div>
                <strong class="review-score" id="round-score">0 / 5</strong>
            </div>
            <div class="panel review-panel">
                <p class="muted">Check the answers before you bank the points. Mark a clue slip with ×.</p>
                <ul id="review-clues" class="review-clues"></ul>
                <div class="review-footer">
                    <p id="review-announcer" class="small muted" aria-live="polite"></p>
                    <button type="button" id="bank-turn" class="button primary big">Bank points <span aria-hidden="true">→</span></button>
                </div>
            </div>
        </section>

        <section id="screen-results" class="screen inner-screen turn-grid" aria-labelledby="results-title" hidden>
            <div class="winner-panel panel">
                <p class="eyebrow">Final scores</p>
                <h1 class="screen-title" id="results-title" tabindex="-1"></h1>
                <p id="winner-copy"></p>
                <div class="winning-total"><strong id="winning-score"></strong><span>points</span></div>
                <div class="winner-actions">
                    <button type="button" id="rematch" class="button primary big">Run it back <span aria-hidden="true">→</span></button>
                    <button type="button" id="share-card" class="button secondary big">Share results <span aria-hidden="true" class="diagonal-arrow"></span></button>
                </div>
                <p id="card-status" class="small" role="status"></p>
            </div>
            <aside class="panel standings" aria-labelledby="final-title">
                <h2 id="final-title">Scoreboard</h2>
                <ol class="scores" id="final-scores"></ol>
                <div class="last-turn" id="best-turn" hidden><span class="points-chip" id="best-score"></span><p id="best-summary"></p></div>
                <button type="button" id="final-share" class="button secondary">Share scoreboard <span aria-hidden="true" class="diagonal-arrow"></span></button>
            </aside>
        </section>
    <?php endif; ?>
    </main>

    <?php if (!$viewer): ?>
    <template id="team-template">
        <div class="team-card">
            <label class="team-name"><span class="team-label"></span><input data-field="name" maxlength="32" placeholder="Team name" autocomplete="off"></label>
            <button type="button" class="button remove-team" aria-label="Remove team">×</button>
            <div class="player-fields">
                <label>Player 1 <input data-field="first" maxlength="24" placeholder="Player 1" autocomplete="off"></label>
                <label>Player 2 <input data-field="second" maxlength="24" placeholder="Player 2" autocomplete="off"></label>
            </div>
        </div>
    </template>

    <dialog class="dialog" id="rules-dialog" aria-labelledby="rules-title">
        <div class="dialog-header"><h2 id="rules-title">How to play</h2><form method="dialog"><button class="button close-dialog" aria-label="Close rules" autofocus>×</button></form></div>
        <ol class="instruction-list">
            <li><strong>Pass the phone.</strong> Only your team’s clue giver gets to see the five answers.</li>
            <li><strong>Race the clock.</strong> Describe each answer without saying it, spelling it or giving rhymes. Tap <b>Got it!</b> when your teammate guesses, or <b>Pass</b> to try another.</li>
            <li><strong>Bank your points.</strong> The room can fix scores after the buzzer. Every correct guess is one point. Next round, swap roles.</li>
        </ol>
        <p class="small muted keyboard-help">Keyboard shortcuts are Space or → for Got it, ← for Pass, U for Undo and 1–5 to jump to a clue.</p>
    </dialog>

    <dialog class="dialog" id="settings-dialog" aria-labelledby="settings-title">
        <div class="dialog-header"><h2 id="settings-title">Settings</h2><form method="dialog"><button class="button close-dialog" aria-label="Close settings" autofocus>×</button></form></div>
        <label class="setting"><span>Sound effects</span><input type="checkbox" id="setting-sound" checked></label>
        <label class="setting"><span>Daylight theme</span><input type="checkbox" id="setting-theme"></label>
        <label class="setting"><span>Voice commands</span><input type="checkbox" id="setting-voice"></label>
        <p class="small muted" id="voice-help">Say “number two” to switch clues. Your browser may use the internet for speech recognition. The mic can flag a word for review, and the room decides the score.</p>
    </dialog>

    <dialog class="dialog" id="history-dialog" aria-labelledby="history-title">
        <div class="dialog-header"><h2 id="history-title">Match history</h2><form method="dialog"><button class="button close-dialog" aria-label="Close match history" autofocus>×</button></form></div>
        <p class="small muted">The last 20 matches on this device.</p>
        <ol class="history-list" id="history-list"></ol>
    </dialog>

    <dialog class="dialog share-dialog" id="share-dialog" aria-labelledby="share-title">
        <div class="dialog-header"><h2 id="share-title">Share scores</h2><form method="dialog"><button class="button close-dialog" aria-label="Close sharing" autofocus>×</button></form></div>
        <p class="small muted">Scan or copy a snapshot of the current scoreboard.</p>
        <canvas id="share-qr" aria-label="QR code for the score snapshot" role="img" hidden></canvas>
        <label for="share-link">Score link</label>
        <input id="share-link" readonly>
        <button type="button" id="copy-scores" class="button primary">Copy link</button>
        <p id="share-status" class="small" role="status"></p>
    </dialog>

    <dialog class="dialog" id="replace-dialog" aria-labelledby="replace-title">
        <div class="dialog-header"><h2 id="replace-title">Start a new match?</h2><form method="dialog"><button class="button close-dialog" aria-label="Keep current match" autofocus>×</button></form></div>
        <p class="muted">Your unfinished match will be replaced.</p>
        <button type="button" id="replace-match" class="button primary">Start new match</button>
    </dialog>

    <canvas id="party-confetti" class="confetti" aria-hidden="true" hidden></canvas>
    <noscript><p class="frame">Enable JavaScript to play 30 Seconds Party.</p></noscript>
    <?php endif; ?>
</body>
</html>
