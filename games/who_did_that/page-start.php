<?php
declare(strict_types=1);

if (!isset($backPath, $backLabel, $heroLabel)) {
    http_response_code(404);
    exit;
}

$pageTitle = 'Who Did That?';
$stylesheet = WHO_DID_THAT_HOME . 'game.css?build=' . filemtime(__DIR__ . '/game.css');
$scriptVersion = filemtime(__DIR__ . '/game.js');

if (!empty($isDemo)) {
    $publicStylesheet = $stylesheet;
    require __DIR__ . '/../../shared/components/public-head.php';
    ?>
    <body class="family-public" data-family-theme>
    <?php require __DIR__ . '/../../shared/components/site-navigation.php'; ?>
<?php } else {
    $pageCSS = [$stylesheet];
    $pageJS = [WHO_DID_THAT_HOME . 'game.js'];
    $pageJSVersion = $scriptVersion;
    require __DIR__ . '/../../shared/components/header.php';
} ?>

<main class="wdt" id="main-content">
    <nav class="wdt-back" aria-label="Game navigation">
        <a href="<?= $backPath ?>"><?= $backLabel ?></a>
    </nav>
    <header class="wdt-hero">
        <p><?= $heroLabel ?></p>
        <h1>Who Did <em>That?</em></h1>
    </header>
