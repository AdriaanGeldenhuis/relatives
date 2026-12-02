<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../core/bootstrap.php';

$counts = $db->query('SELECT
    (SELECT COUNT(DISTINCT r.family_id)
     FROM who_did_that_rounds r
     WHERE EXISTS (SELECT 1 FROM who_did_that_guesses g WHERE g.round_id = r.id AND g.user_id <> r.author_id))
        AS families_with_an_answer,
    (SELECT COUNT(DISTINCT g.user_id)
     FROM who_did_that_guesses g
     JOIN who_did_that_rounds played ON played.id = g.round_id
     WHERE EXISTS (SELECT 1 FROM who_did_that_rounds authored
                   WHERE authored.author_id = g.user_id AND authored.family_id = played.family_id
                     AND authored.created_at > g.created_at)) AS guessers_who_published')->fetch();

printf("Families with a round answered by another account: %d\n", $counts['families_with_an_answer']);
printf("Guessers who later published a round: %d\n", $counts['guessers_who_published']);
