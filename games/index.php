<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/session_boot.php';

if (empty($_SESSION['user_id'])) {
    header('Location: /login.php?redirect=%2Fgames%2F', true, 302);
    exit;
}
require_once __DIR__ . '/../core/bootstrap.php';

$user = (new Auth($db))->getCurrentUser();
if (!$user) {
    header('Location: /login.php?session_expired=1');
    exit;
}

header('Cache-Control: private, no-store');
$userId = (int)$user['id'];
$familyId = (int)$user['family_id'];

$games = [
    'mirthmora' => [
        'name' => 'MIRTHMORA', 'path' => 'mirthmora', 'type' => 'Match-3 adventure · Offline', 'modes' => 'solo offline',
        'copy' => 'Turn gravity, rescue magical creatures across 90 levels, and see how far you can go in Endless Trail.',
        'art' => '/games/mirthmora/art/forest.webp', 'size' => [1536, 1024]
    ],
    'who-did-that' => [
        'name' => 'Who Did That?', 'path' => 'who_did_that', 'type' => 'Family guessing game', 'modes' => 'family',
        'copy' => 'Guess who did it, then find out what really happened.',
        'art' => '/games/who_did_that/cover.webp', 'size' => [1200, 800]
    ],
    'rumblejack' => [
        'name' => 'Rumblejack', 'path' => 'rumblejack', 'type' => 'Speed platformer · Offline', 'modes' => 'solo offline',
        'copy' => 'Race, loop and whirl through a whole island — even on a plane.',
        'art' => '/games/rumblejack/img/cover.webp', 'size' => [1672, 941]
    ],
    'flash' => [
        'name' => 'Flash Challenge', 'path' => 'flash_challenge', 'type' => 'Daily trivia', 'modes' => 'solo',
        'copy' => 'Race the clock in a new 30-second quiz every day.',
        'art' => '/games/assets/flash-stage.webp', 'size' => [1200, 800]
    ],
    'snake' => [
        'name' => 'Snake Arcade', 'path' => 'snake', 'type' => 'Arcade · Offline', 'modes' => 'solo offline',
        'copy' => 'Chase golden fruit in Classic, Zen, the Daily Sprint or 8-stage Adventure.',
        'art' => '/games/snake/assets/img/snake-cabinet-v1.webp', 'size' => [1440, 960]
    ],
    'neon' => [
        'name' => 'Neon Nibbler', 'path' => 'neon_nibbler', 'type' => 'Maze chase · Offline', 'modes' => 'solo offline',
        'copy' => 'Boost through a neon maze, collect sparks and dodge sentinels.',
        'art' => '/games/neon_nibbler/assets/img/maze-cover.webp', 'size' => [1536, 1024]
    ],
    'blockforge' => [
        'name' => 'BlockForge', 'path' => 'blockforge', 'type' => 'Block puzzle · Offline', 'modes' => 'solo family offline',
        'copy' => 'Clear lines in solo play, a daily puzzle or the family board.',
        'art' => '/games/blockforge/assets/img/foundry-cover.webp', 'size' => [1536, 1024]
    ],
    '30seconds' => [
        'name' => '30 Seconds Party', 'path' => '30_seconds_offline', 'type' => 'Team game · Offline', 'modes' => 'family offline',
        'copy' => 'Pass the phone and race the buzzer with five clues per turn.',
        'art' => '/games/30_seconds_offline/assets/img/buzzer-party.webp', 'size' => [1400, 933]
    ],
    'memory' => [
        'name' => 'Memory Match', 'path' => 'mahjong_solitaire', 'type' => 'Tile puzzle', 'modes' => 'solo',
        'copy' => 'Pair porcelain tiles and clear a layered stack in three layouts.',
        'art' => '/games/mahjong_solitaire/assets/img/porcelain-cover.webp', 'size' => [1536, 1024]
    ]
];
$scoreSources = [
    // Rumblejack stores each player's adventure total in score; played_at is local time.
    'rumblejack' => ['rumblejack_scores', 'played_at', 'flagged = 0'],
    'flash' => ['flash_attempts', 'challenge_date', '1 = 1'],
    'snake' => ['snake_scores', 'created_at', 'flagged = 0'],
    'neon' => ['neon_scores', 'created_at', 'flagged = 0'],
    'blockforge' => ['blockforge_scores', 'created_at', '1 = 1']
];
$tabs = ['all' => 'All games'] + array_intersect_key(array_map(static fn(array $game): string => $game['name'], $games), $scoreSources);
$familyScores = array_fill_keys(array_keys($tabs), []);
$globalScores = $familyScores;
$combinedParts = [];
$unavailableGames = [];
$stats = ['Recorded plays' => 0, 'Plays today' => 0, 'Combined personal bests' => 0, 'Best Snake score' => 0];
$flashPlayedToday = false;
$personalBests = [];
$today = new DateTimeImmutable('today');
$tomorrow = $today->modify('+1 day');
$utc = new DateTimeZone('UTC');
$utcScoreWindow = [$today->setTimezone($utc)->format('Y-m-d H:i:s'), $tomorrow->setTimezone($utc)->format('Y-m-d H:i:s')];

function gamesRows(PDO $db, string $sql, array $parameters = []): array
{
    $stmt = $db->prepare($sql);
    $stmt->execute($parameters);
    return $stmt->fetchAll(PDO::FETCH_ASSOC);
}

function familyGameRanks(PDO $db, string $bestScores, int $familyId): array
{
    return gamesRows($db, "
        SELECT u.id, u.full_name AS name, SUM(s.best) AS points
        FROM ($bestScores) s JOIN users u ON u.id = s.user_id
        WHERE s.family_id = ?
        GROUP BY u.id, u.full_name
        ORDER BY points DESC, u.full_name, u.id LIMIT 5", [$familyId]);
}

function globalGameRanks(PDO $db, string $bestScores): array
{
    return gamesRows($db, "
        SELECT f.id, f.name, SUM(s.best) AS points, COUNT(DISTINCT s.user_id) AS members
        FROM ($bestScores) s JOIN families f ON f.id = s.family_id
        GROUP BY f.id, f.name
        ORDER BY points DESC, f.name, f.id LIMIT 10");
}

foreach ($scoreSources as $game => [$table, $dateColumn, $eligible]) {
    try {
        // BlockForge writes UTC into a DATETIME. Flash dates and the other score queries use local dates.
        [$start, $end] = $game === 'blockforge' ? $utcScoreWindow : [$today->format('Y-m-d'), $tomorrow->format('Y-m-d')];
        $personal = gamesRows($db, "
            SELECT COUNT(*) AS plays, MAX(score) AS best,
                COUNT(CASE WHEN $dateColumn >= ? AND $dateColumn < ? THEN 1 END) AS today
            FROM $table WHERE user_id = ? AND $eligible", [$start, $end, $userId])[0];
        if ($personal['best'] !== null) $personalBests[$game] = (int)$personal['best'];
        $stats['Recorded plays'] += (int)$personal['plays'];
        $stats['Plays today'] += (int)$personal['today'];
        $stats['Combined personal bests'] += (int)$personal['best'];
        if ($game === 'flash') {
            $flashPlayedToday = (int)$personal['today'] > 0;
        } elseif ($game === 'snake') {
            $stats['Best Snake score'] = (int)$personal['best'];
        }

        $best = "SELECT family_id, user_id, MAX(score) AS best FROM $table
            WHERE family_id IS NOT NULL AND $eligible GROUP BY family_id, user_id";
        $familyScores[$game] = familyGameRanks($db, $best, $familyId);
        $globalScores[$game] = globalGameRanks($db, $best);
        $combinedParts[] = $best;
    } catch (PDOException $e) {
        $unavailableGames[$game] = true;
        error_log("Games scores ($game): " . $e->getMessage());
    }
}
if ($combinedParts) {
    $combined = implode(' UNION ALL ', $combinedParts);
    try {
        $familyScores['all'] = familyGameRanks($db, $combined, $familyId);
        $globalScores['all'] = globalGameRanks($db, $combined);
    } catch (PDOException $e) {
        $unavailableGames['all'] = true;
        error_log('Combined games scores: ' . $e->getMessage());
    }
} else {
    $unavailableGames['all'] = true;
}

$pageTitle = 'Games';
$pageCSS = ['/games/css/games.css?build=' . filemtime(__DIR__ . '/css/games.css')];
$pageJS = ['/games/js/games.js'];
$pageJSVersion = filemtime(__DIR__ . '/js/games.js');
require_once __DIR__ . '/../shared/components/header.php';
?>

<main class="family-main games-main">
    <header class="arcade-hero" data-scene>
        <div class="arcade-hero-art" aria-hidden="true">
            <img class="scene-art" src="/games/assets/arcade-controls.webp" width="1536" height="1024" alt="" fetchpriority="high" draggable="false">
        </div>
        <span class="scene-light" aria-hidden="true"></span>
        <div class="arcade-hero-copy">
            <h1>Family <em>Arcade</em></h1>
            <p class="arcade-daily"><span class="arcade-bolt" aria-hidden="true"></span> Flash Challenge <span><?= $flashPlayedToday ? 'Played today' : 'Daily trivia · 30 seconds' ?></span></p>
            <div class="arcade-hero-actions">
                <a href="/games/flash_challenge/" class="arcade-button arcade-primary"><?= $flashPlayedToday ? 'See today’s result' : 'Play today’s challenge' ?> <span class="arcade-chevron" aria-hidden="true"></span></a>
                <a href="#leaderboards" class="arcade-button arcade-hero-secondary">Leaderboards</a>
            </div>
        </div>
    </header>

    <section id="allGames" class="games-section" aria-labelledby="gamesHeading">
        <div class="games-heading">
            <h2 class="arcade-heading" id="gamesHeading">Pick a game</h2>
            <div class="arcade-controls" id="arcadeControls" hidden>
                <button type="button" class="arcade-button games-surprise" id="gamesSurprise"><span class="arcade-die" aria-hidden="true"></span> Surprise me</button>
                <button type="button" class="arcade-button arcade-mode" id="arcadeMode" role="switch" aria-checked="true" aria-label="Game mode">
                    <span class="mode-indicator" aria-hidden="true"></span> Game mode <strong id="arcadeModeValue" aria-hidden="true">On</strong>
                </button>
            </div>
        </div>
        <div class="games-filters" id="gamesModes" role="group" aria-label="Filter games" hidden>
            <?php foreach (['all' => 'All games', 'solo' => 'Solo', 'family' => 'Family', 'offline' => 'Offline'] as $mode => $label): ?>
                <button type="button" data-mode="<?= $mode ?>" aria-pressed="<?= $mode === 'all' ? 'true' : 'false' ?>"><?= $label ?></button>
            <?php endforeach; ?>
        </div>
        <p class="games-sr-only" id="gamesBrowseStatus" role="status"></p>
        <div class="games-grid">
            <?php foreach ($games as $key => $game): ?>
                <article class="game-cabinet" data-game="<?= $key ?>" data-play-modes="<?= $game['modes'] ?>" data-scene>
                    <a class="game-card" href="/games/<?= $game['path'] ?>/" aria-labelledby="game-<?= $key ?>">
                        <img class="scene-art" src="<?= $game['art'] ?>" width="<?= $game['size'][0] ?>" height="<?= $game['size'][1] ?>"
                             alt="" loading="<?= in_array($key, ['who-did-that', 'rumblejack', 'flash'], true) ? 'eager' : 'lazy' ?>" decoding="async" draggable="false">
                        <span class="scene-light" aria-hidden="true"></span>
                        <span class="scene-effect" aria-hidden="true"></span>
                        <span class="game-type"><?= $game['type'] ?></span>
                        <div class="game-card-copy">
                            <h3 id="game-<?= $key ?>"><?= $game['name'] ?></h3>
                            <p><?= $game['copy'] ?></p>
                            <div class="game-card-actions">
                                <span class="game-best">
                                    <?php if ($key === 'flash' && $flashPlayedToday): ?>
                                        Played today
                                    <?php elseif (isset($personalBests[$key])): ?>
                                        Your best <strong><?= number_format($personalBests[$key]) ?></strong>
                                    <?php endif; ?>
                                </span>
                                <span class="game-launch">Play <span class="arcade-chevron" aria-hidden="true"></span></span>
                            </div>
                        </div>
                    </a>
                    <button type="button" class="game-preview" aria-label="Preview <?= $game['name'] ?>" aria-haspopup="dialog" data-preview hidden>
                        <span class="preview-mark" aria-hidden="true"></span><span>Preview</span>
                    </button>
                </article>
            <?php endforeach; ?>
        </div>
    </section>

    <dialog class="preview-dialog" id="gamesPreview" aria-labelledby="previewTitle">
        <div class="preview-scene" id="previewScene" data-scene>
            <img class="scene-art" id="previewImage" alt="" draggable="false">
            <span class="scene-light" aria-hidden="true"></span>
            <span class="scene-effect" aria-hidden="true"></span>
            <span id="previewType" class="game-type"></span>
            <form method="dialog"><button type="submit" class="arcade-button preview-close" aria-label="Close preview" autofocus>×</button></form>
        </div>
        <div class="preview-copy">
            <h2 id="previewTitle"></h2>
            <p id="previewDescription"></p>
            <div class="preview-actions">
                <a class="arcade-button arcade-primary" id="previewPlay">Play <span class="arcade-chevron" aria-hidden="true"></span></a>
                <div class="preview-nav" role="group" aria-label="Browse game previews">
                    <button type="button" class="arcade-button" id="previewPrevious" aria-label="Previous game"><span class="arcade-chevron previous-chevron" aria-hidden="true"></span></button>
                    <button type="button" class="arcade-button" id="previewNext" aria-label="Next game"><span class="arcade-chevron" aria-hidden="true"></span></button>
                </div>
            </div>
        </div>
        <p class="games-sr-only" id="previewStatus" role="status"></p>
    </dialog>

    <details class="games-personal">
        <summary>Your game stats</summary>
        <dl class="games-stats">
            <?php foreach ($stats as $label => $value): ?>
                <div><dt><?= $label ?></dt><dd><?= number_format($value) ?></dd></div>
            <?php endforeach; ?>
        </dl>
    </details>

    <section id="leaderboards" class="games-section" aria-labelledby="leaderboardsTitle">
        <h2 class="arcade-heading" id="leaderboardsTitle">Leaderboards</h2>
        <div class="games-board-tools" id="gamesBoardTools" hidden>
            <div class="games-filters" role="group" aria-label="Leaderboard scope">
                <button type="button" data-board="familyLeaderboard" aria-pressed="true">Your family</button>
                <button type="button" data-board="globalLeaderboard" aria-pressed="false">All families</button>
            </div>
            <label>Game
                <select id="gamesRankingGame">
                    <?php foreach ($tabs as $key => $label): ?>
                        <option value="<?= $key ?>"><?= $label ?></option>
                    <?php endforeach; ?>
                </select>
            </label>
        </div>
        <div class="games-boards">
            <?php
            $boards = [
                ['familyLeaderboard', 'Family leaderboard', $familyScores, $userId, 'You', 'Play a ranked game to put your family on the board.'],
                ['globalLeaderboard', 'Global family rankings', $globalScores, $familyId, 'Your family', 'No family scores are available for this game yet.']
            ];
            foreach ($boards as [$boardId, $title, $board, $currentId, $marker, $emptyText]):
            ?>
                <section class="games-board" id="<?= $boardId ?>" data-score-board aria-labelledby="<?= $boardId ?>Title">
                    <h3 id="<?= $boardId ?>Title"><?= $title ?></h3>
                    <?php foreach ($board as $key => $rows): ?>
                        <div data-ranks="<?= $key ?>" <?= $key !== 'all' ? 'hidden' : '' ?>>
                            <?php if ($rows): ?>
                                <ol class="games-ranks">
                                    <?php foreach ($rows as $index => $row): ?>
                                        <?php $current = (int)$row['id'] === $currentId; ?>
                                        <li class="<?= $current ? 'is-current' : '' ?>">
                                            <span class="game-rank" aria-label="Rank <?= $index + 1 ?>"><?= $index + 1 ?></span>
                                            <div class="games-rank-name">
                                                <strong><?= htmlspecialchars($row['name'], ENT_QUOTES | ENT_SUBSTITUTE) ?></strong>
                                                <?php if ($current): ?><small><?= $marker ?></small><?php endif; ?>
                                                <?php if (isset($row['members'])): ?>
                                                    <?php $count = (int)$row['members']; ?>
                                                    <small><?= $count ?> <?= $count === 1 ? 'scoring member' : 'scoring members' ?></small>
                                                <?php endif; ?>
                                            </div>
                                            <span class="games-score"><?= number_format((int)$row['points']) ?> <small>pts</small></span>
                                        </li>
                                    <?php endforeach; ?>
                                </ol>
                            <?php else: ?>
                                <p class="games-empty"><?= isset($unavailableGames[$key]) ? 'These rankings are temporarily unavailable.' : $emptyText ?></p>
                            <?php endif; ?>
                        </div>
                    <?php endforeach; ?>
                </section>
            <?php endforeach; ?>
        </div>
        <p class="games-sr-only" id="gamesRankingStatus" role="status"></p>
    </section>
</main>

<?php require_once __DIR__ . '/../shared/components/footer.php'; ?>
