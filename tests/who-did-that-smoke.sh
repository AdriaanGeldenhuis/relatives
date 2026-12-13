#!/usr/bin/env bash
set -euo pipefail

db_container=${1:?Pass the disposable MariaDB container ID}
db_port=${2:-3307}
smoke_root=$(mktemp -d)
smoke_server=
base=http://localhost:8099
rounds=/games/who_did_that/
demo=${rounds}demo.php
editor=${rounds}create.php
password=local-fixture-only
signup_fields=(--data-urlencode "password=$password" --data-urlencode "confirm_password=$password"
    --data-urlencode birth_day=1 --data-urlencode birth_month=6 --data-urlencode birth_year=1990
    --data-urlencode accept_terms=1)

cleanup() {
    if [[ $? != 0 && -f $smoke_root/server.log ]]; then tail -25 "$smoke_root/server.log" >&2; fi
    if [[ -n $smoke_server ]]; then kill "$smoke_server" 2>/dev/null || true; fi
    rm -rf "$smoke_root"
}
trap cleanup EXIT

sql() {
    docker exec -i -e MYSQL_PWD=release-fixture "$db_container" mariadb -uroot relatives_who_did_that_test "$@"
}

request() {
    local actor=$1 path=$2
    shift 2
    curl --silent --show-error --max-time 15 -b "$smoke_root/$actor.cookie" -c "$smoke_root/$actor.cookie" \
        -D "$smoke_root/$actor.headers" -o "$smoke_root/$actor.html" -w '%{http_code}' "$@" "$base$path"
}

expect() {
    local expected=$1 actor=$2 path=$3 status
    shift 3
    status=$(request "$actor" "$path" "$@")
    if [[ $status != "$expected" ]]; then
        printf '%s %s returned %s, expected %s\n' "$actor" "$path" "$status" "$expected" >&2
        return 1
    fi
}

contains() { grep -Fq -- "$2" "$smoke_root/$1.html"; }
excludes() { ! contains "$1" "$2"; }
location() { sed -n 's/^[Ll]ocation: //p' "$smoke_root/$1.headers" | tr -d '\r'; }
field() { sed -n "s/.*name=\"$2\"[^>]* value=\"\([^\"]*\)\".*/\1/p" "$smoke_root/$1.html" | head -1; }
encode() { php -r 'echo rawurlencode($argv[1]);' "$1"; }
option_of() {
    sed -n "s/.*name=\"option\" value=\"\([123]\)\" class=\"wdt-answer\">$2<.*/\1/p" "$smoke_root/$1.html"
}

sign_in() {
    local actor=$1 email=$2 destination=$3
    expect 303 "$actor" /login.php --data-urlencode "email=$email@example.invalid" \
        --data-urlencode "password=$password" --data-urlencode "redirect=$destination"
    [[ $(location "$actor") == "$destination" ]]
}

round_data() {
    local token=$1 key=$2 question=$3 correct=$4 story=$5
    publish_fields=(--data-urlencode "csrf_token=$token" --data-urlencode "submission_key=$key"
        --data-urlencode "question=$question" --data-urlencode 'choices[1]=Mum' --data-urlencode 'choices[2]=Grandpa'
        --data-urlencode 'choices[3]=Jo <3' --data-urlencode "correct_option=$correct" --data-urlencode "story=$story")
}

sql < tests/reliability-fixture.sql
for migration in 001_tracking_tables 002_place_state 003_tracking_reliability; do
    sql < "tracking/migrations/$migration.sql"
done
sql < migrations/app-reliability-v1.sql
sql < migrations/who-did-that-v1.sql
sql < migrations/who-did-that-v1.sql
sql < migrations/signup-consent-v1.sql
sql < migrations/signup-consent-v1.sql

git archive "${RELATIVES_SMOKE_TREE:-HEAD}" | tar -xf - -C "$smoke_root"
mkdir "$smoke_root/logs"
cat >"$smoke_root/.env" <<ENV
DB_HOST=127.0.0.1;port=$db_port
DB_NAME=relatives_who_did_that_test
DB_USER=root
DB_PASS=release-fixture
APP_URL=$base
APP_ENV=development
ENV
PHP_CLI_SERVER_WORKERS=4 php -S 127.0.0.1:8099 -t "$smoke_root" >"$smoke_root/server.log" 2>&1 &
smoke_server=$!
curl --fail --silent --show-error --retry 12 --retry-delay 1 --retry-connrefused "$base$demo" >/dev/null

# Signed-out demo, create a family, then publish from a one-member hub.
expect 200 owner /
contains owner 'Try Who Did That?'
expect 200 owner "$demo"
contains owner 'Who tried to hatch an egg from the supermarket?'
excludes owner 'under his pillow'
expect 200 owner "$demo?guess=2"
contains owner 'It was Grandpa.'
contains owner 'He kept it under his pillow for three days.'
contains owner 'Make a round for your family'
contains owner '/register-create.php?game=who-did-that'
expect 200 owner '/register-create.php?game=who-did-that'
[[ $(field owner game) == who-did-that ]]
expect 200 owner /register-create.php --data-urlencode game=who-did-that --data-urlencode 'family_name=Test picnic family' \
    --data-urlencode 'full_name=Round Owner' --data-urlencode email=owner@example.invalid "${signup_fields[@]}"
contains owner 'Family Created!'
contains owner "/login.php?redirect=$(encode "$editor")"
[[ $(sql -N -e "SELECT GROUP_CONCAT(c.document, '=', c.version ORDER BY c.document) FROM user_consents c
    JOIN users u ON u.id = c.user_id WHERE u.email = 'owner@example.invalid'") =~ ^age=13\+,terms=[0-9-]{10}$ ]]

# Sign-up needs the consent tick and a date of birth of 13 or older. A date below 13 holds that browser.
adult=(--data-urlencode birth_day=1 --data-urlencode birth_month=6 --data-urlencode birth_year=1990)
gate_fields=(--data-urlencode 'family_name=Gate fixture family' --data-urlencode 'full_name=Gate Fixture'
    --data-urlencode email=gate@example.invalid --data-urlencode "password=$password"
    --data-urlencode "confirm_password=$password")
expect 200 gate /register-create.php "${gate_fields[@]}" "${adult[@]}"
contains gate 'Accept the Terms of Service and Privacy Policy to create an account'
expect 200 gate /register-create.php "${gate_fields[@]}" --data-urlencode accept_terms=1
contains gate 'Enter your date of birth'
expect 200 gate /register-create.php "${gate_fields[@]}" --data-urlencode accept_terms=1 --data-urlencode birth_day=1 \
    --data-urlencode birth_month=6 --data-urlencode "birth_year=$(( $(date +%Y) - 10 ))"
contains gate 'Relatives is for people aged 13 and older.'
excludes gate 'name="birth_year"'
expect 200 gate /register-create.php "${gate_fields[@]}" "${adult[@]}" --data-urlencode accept_terms=1
contains gate 'Relatives is for people aged 13 and older.'
expect 200 gate /register-join.php
excludes gate 'name="birth_year"'
[[ $(sql -N -e "SELECT COUNT(*) FROM users WHERE email = 'gate@example.invalid'") == 0 ]]
invite=$(sed -n 's/.*id="inviteCode">\([A-Z0-9]*\)<.*/\1/p' "$smoke_root/owner.html")
[[ $invite =~ ^[A-Z0-9]{8}$ ]]
sign_in owner owner "$editor"
expect 200 owner "$rounds"
contains owner 'Make a round'
[[ $(sql -Nse 'SELECT COUNT(*) FROM users') == 1 ]]
expect 200 owner "$editor"
owner_csrf=$(field owner csrf_token)
key=$(field owner submission_key)
[[ $owner_csrf =~ ^[a-f0-9]{64}$ && $key =~ ^[a-f0-9]{32}$ ]]
question='Who packed the <b>sandwich</b>?'
story='The picnic reveal: A <b>very</b> long lunch. 🧺'
round_data "$owner_csrf" "$key" "$question" 2 "$story"
first_publish_fields=("${publish_fields[@]}")
expect 403 owner "$editor" --data-urlencode "question=$question"
expect 422 owner "$editor" "${publish_fields[@]}" --data-urlencode 'choices[1]=Straße' --data-urlencode 'choices[2]=　STRASSE　'
contains owner 'Enter three different names'
expect 422 owner "$editor" "${publish_fields[@]}" --data 'question=%FF&correct_option=7' \
    --data-urlencode "choices[1]=$(printf '%041d' 0)" --data-urlencode "story=$(printf '%0601d' 0)"
contains owner 'Enter a question of up to 180 characters'
contains owner 'Enter three different names'
contains owner 'Mark the person who did it.'
contains owner 'Enter a reveal story of up to 600 characters'
[[ $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_rounds') == 0 ]]
expect 303 owner "$editor" "${publish_fields[@]}"
round_path=$(location owner)
public_id=${round_path##*=}
[[ $round_path == "${rounds}?round=$public_id" && $public_id =~ ^[a-f0-9]{32}$ ]]
expect 303 owner "$editor" "${publish_fields[@]}" --data-urlencode 'question=Changed retry text?'
[[ $(location owner) == "$round_path" && $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_rounds') == 1 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='who_did_that'") == 0 ]]
expect 200 owner "$round_path"
contains owner '0 relatives have guessed.'
contains owner 'Share round'
contains owner 'Invite and play'
contains owner "$base$round_path"
contains owner "$base/register-join.php?code=$invite&amp;round=$public_id"
contains owner '&lt;b&gt;sandwich&lt;/b&gt;'
excludes owner 'Changed retry text?'
excludes owner '<b>sandwich</b>'
expect 200 owner /games/
contains owner 'data-game="who-did-that" data-play-modes="family"'
for existing_game in rumblejack flash_challenge snake neon_nibbler blockforge 30_seconds_offline mahjong_solitaire; do
    contains owner "href=\"/games/$existing_game/\""
done
for existing_game in rumblejack flash_challenge snake neon_nibbler blockforge 30_seconds_offline mahjong_solitaire; do
    expect 200 owner "/games/$existing_game/"
    contains owner '<title>'
done

# The invite carries the exact round through a failed signup and a successful retry.
invite_path="/register-join.php?code=$invite&round=$public_id"
expect 200 player "$invite_path"
[[ $(field player round) == "$public_id" && $(field player invite_code) == "$invite" ]]
contains player "/login.php?redirect=$(encode "$round_path")"
excludes player 'picnic reveal'
join_fields=(--data-urlencode "round=$public_id" --data-urlencode "invite_code=$invite"
    --data-urlencode 'full_name=New Player' --data-urlencode email=player@example.invalid)
expect 200 player /register-join.php "${join_fields[@]}" "${signup_fields[@]}" --data-urlencode confirm_password=mismatch
contains player 'Passwords do not match'
[[ $(field player round) == "$public_id" ]]
expect 303 player /register-join.php "${join_fields[@]}" "${signup_fields[@]}"
[[ $(location player) == "$round_path" ]]
expect 200 player "$rounds"
contains player 'Ready to play'
expect 200 player "$round_path"
grep -iq '^cache-control: private, no-store' "$smoke_root/player.headers"
contains player '&lt;b&gt;sandwich&lt;/b&gt;'
contains player 'Jo &lt;3'
excludes player 'picnic reveal'
excludes player 'It was Grandpa.'
excludes player 'correct_option'
player_csrf=$(field player csrf_token)
right=$(option_of player Grandpa)
wrong=$(option_of player Mum)
[[ $right =~ ^[123]$ && $wrong =~ ^[123]$ && $right != "$wrong" ]]
expect 403 player "$round_path" --data 'action=guess&option=1'
expect 403 player "$round_path" --data "csrf_token=$player_csrf&action=delete"
expect 422 player "$round_path" --data "csrf_token=$player_csrf&action=guess&option=4"
excludes player 'picnic reveal'
expect 303 player "$round_path" --data "csrf_token=$player_csrf&action=guess&option=$wrong"
[[ $(location player) == "$round_path#reveal" ]]
expect 303 player "$round_path" --data "csrf_token=$player_csrf&action=guess&option=$right"
expect 200 player "$round_path"
contains player 'You guessed Mum.'
contains player 'It was Grandpa.'
contains player 'The picnic reveal: A &lt;b&gt;very&lt;/b&gt; long lunch.'
contains player 'Make the next round'
excludes player '<b>very</b>'
expect 200 player "$rounds"
contains player 'Answered'

# Ordinary signup stays on Home. The existing member can sign in from the shared round.
expect 302 admin_setup /register-join.php --data-urlencode "invite_code=$invite" --data-urlencode 'full_name=Family Admin' \
    --data-urlencode email=admin@example.invalid "${signup_fields[@]}"
[[ $(location admin_setup) == /home/?welcome=1 ]]
expect 302 admin "$round_path"
[[ $(location admin) == "/login.php?redirect=$(encode "$round_path")" ]]
excludes admin 'picnic reveal'
sign_in admin admin "$round_path"
expect 200 admin "$round_path"
[[ $(option_of admin Grandpa) == "$right" && $(option_of admin Mum) == "$wrong" ]]
admin_csrf=$(field admin csrf_token)
expect 303 admin "$round_path" --data "csrf_token=$admin_csrf&action=guess&option=$right"
expect 200 admin "$round_path"
contains admin 'You got it!'
contains admin 'It was Grandpa.'

expect 200 outsider /register-create.php --data-urlencode 'family_name=Other fixture family' \
    --data-urlencode 'full_name=Other Owner' --data-urlencode email=outsider@example.invalid "${signup_fields[@]}"
contains outsider 'href="/login.php" class="button button-lime auth-submit"'
expect 303 outsider /login.php --data-urlencode email=outsider@example.invalid --data-urlencode "password=$password"
[[ $(location outsider) == /home/ ]]
expect 200 outsider "$editor"
other_csrf=$(field outsider csrf_token)
expect 404 outsider "$round_path"
contains outsider 'This round is unavailable.'
excludes outsider 'sandwich'
expect 404 outsider "$round_path" --data "csrf_token=$other_csrf&action=guess&option=$right"
contains outsider 'This round is unavailable.'
expect 404 outsider "$round_path" --data "csrf_token=$other_csrf&action=delete"
contains outsider 'This round is unavailable.'
expect 404 outsider "${rounds}?round=00000000000000000000000000000000"
contains outsider 'This round is unavailable.'

# An old submission key still returns its original round after relatives join.
expect 303 owner "$editor" "${first_publish_fields[@]}"
[[ $(location owner) == "$round_path" ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='who_did_that'") == 0 ]]

# Add family members who disabled notifications or whose accounts are inactive, plus synthetic devices.
sql <<'SQL'
INSERT INTO users (family_id, role, full_name, email, password_hash, status)
    SELECT family_id, 'member', 'Muted Member', 'muted@example.invalid', password_hash, 'active'
    FROM users WHERE email='owner@example.invalid';
INSERT INTO users (family_id, role, full_name, email, password_hash, status)
    SELECT family_id, 'member', 'Inactive Member', 'inactive@example.invalid', password_hash, 'disabled'
    FROM users WHERE email='owner@example.invalid';
INSERT INTO fcm_tokens (user_id, token)
    SELECT id, CONCAT('who-did-that-fixture-', id) FROM users;
SQL
sign_in muted muted "$rounds"
expect 200 muted "$editor"
muted_csrf=$(field muted csrf_token)
expect 200 muted /notifications/api/preferences.php -H "X-CSRF-Token: $muted_csrf" \
    --data 'action=update&category=system' --data-urlencode 'settings={"enabled":false}'
contains muted '"success":true'
expect 200 admin /notifications/api/preferences.php -H "X-CSRF-Token: $admin_csrf" \
    --data 'action=update&category=system' --data-urlencode 'settings={"push_enabled":false}'
contains admin '"success":true'

# Two independent sign-ins submit the same new round. The family gets one notification per recipient.
expect 200 player "$editor"
round_data "$player_csrf" "$(field player submission_key)" 'Who beat everyone at bowls?' 1 'The team was surprised.'

# A failed notification write rolls back the round so the same draft can be retried.
sql -e "CREATE TRIGGER fixture_fail_notification BEFORE INSERT ON notifications FOR EACH ROW
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Fixture notification write failure'"
expect 503 player "$editor" "${publish_fields[@]}"
contains player 'Your answers are still here.'
contains player 'Who beat everyone at bowls?'
[[ $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_rounds') == 1 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='who_did_that'") == 0 ]]
sql -e 'DROP TRIGGER fixture_fail_notification'

sign_in player_retry player "$editor"
expect 200 player_retry "$editor"
retry_csrf=$(field player_retry csrf_token)
expect 303 player "$editor" "${publish_fields[@]}" &
publish_request=$!
expect 303 player_retry "$editor" "${publish_fields[@]}" --data-urlencode "csrf_token=$retry_csrf" &
retry_request=$!
wait "$publish_request"
wait "$retry_request"
second_path=$(location player)
second_id=${second_path##*=}
[[ $second_id =~ ^[a-f0-9]{32}$ && $(location player_retry) == "$second_path" ]]
[[ $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_rounds') == 2 ]]
recipients=$(sql -Nse "SELECT u.email FROM notifications n JOIN users u ON u.id=n.user_id
    WHERE n.type='who_did_that' AND n.category='system' AND n.action_url='$second_path'
      AND n.title='Who Did That?' AND n.message='A new family round is ready to play.'
      AND n.from_user_id IS NULL AND n.is_read=0 ORDER BY u.email")
[[ $recipients == $'admin@example.invalid\nowner@example.invalid' ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='who_did_that'") == 2 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id
        JOIN fcm_tokens f ON f.id=d.device_id AND f.user_id=d.user_id JOIN users u ON u.id=n.user_id
        WHERE n.type='who_did_that' AND n.action_url='$second_path' AND u.email='owner@example.invalid'
          AND d.channel='fcm' AND d.receipt REGEXP '^[a-f0-9]{32}$'") == 1 ]]
# A provider is not configured in the fixture. The outbox still enforces the push preference.
php "$smoke_root/cron/push-deliveries.php"
[[ $(sql -Nse "SELECT COUNT(*) FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id
        JOIN users u ON u.id=n.user_id WHERE n.type='who_did_that' AND u.email='admin@example.invalid'
          AND (d.state<>'skipped' OR COALESCE(d.reason, '')<>'disabled')") == 0 ]]
php -r 'require $argv[1];
    $alert = PushOutbox::alert("who_did_that", "Private name", ["test" => true], "Private question", "Private answer");
    exit($alert === ["title" => "Who Did That?", "body" => "A new family round is ready to play."] ? 0 : 1);' \
    "$smoke_root/core/PushOutbox.php"
expect 200 owner '/notifications/?filter=who_did_that'
contains owner 'A new family round is ready to play.'
contains owner 'Play round'
contains owner "href=\"$second_path\""
excludes owner 'Who beat everyone at bowls?'
excludes owner 'The team was surprised.'

expect 200 player "$rounds"
contains player 'You created'
[[ $(sed -n '/class="wdt-round-link"/p' "$smoke_root/player.html" | head -1) == *"$second_id"* ]]
expect 200 owner "$round_path"
contains owner '2 relatives have guessed.'

# Two authenticated sessions race to answer the new round.
sign_in owner_second owner "$second_path"
expect 200 owner_second "$second_path"
second_csrf=$(field owner_second csrf_token)
expect 303 owner "$second_path" --data "csrf_token=$owner_csrf&action=guess&option=1" &
first_request=$!
expect 303 owner_second "$second_path" --data "csrf_token=$second_csrf&action=guess&option=2" &
second_request=$!
wait "$first_request"
wait "$second_request"
[[ $(location owner) == "$second_path#reveal" && $(location owner_second) == "$second_path#reveal" ]]
saved=$(sql -Nse "SELECT chosen_option FROM who_did_that_guesses g JOIN who_did_that_rounds r ON r.id=g.round_id WHERE r.public_id='$second_id'")
[[ $saved =~ ^[12]$ ]]
expect 303 owner "$second_path" --data "csrf_token=$owner_csrf&action=guess&option=3"
expect 200 owner "$second_path"
contains owner 'The team was surprised.'
[[ $(sql -Nse "SELECT chosen_option FROM who_did_that_guesses g JOIN who_did_that_rounds r ON r.id=g.round_id WHERE r.public_id='$second_id'") == "$saved" ]]
[[ $(sql -Nse "SELECT n.is_read FROM notifications n JOIN users u ON u.id=n.user_id
    WHERE n.type='who_did_that' AND n.action_url='$second_path' AND u.email='owner@example.invalid'") == 1 ]]
sql -e "UPDATE push_deliveries d JOIN notifications n ON n.id=d.notification_id
    SET d.next_at=NOW() WHERE n.type='who_did_that' AND n.action_url='$second_path' AND d.state='pending'"
php "$smoke_root/cron/push-deliveries.php"
[[ $(sql -Nse "SELECT d.reason FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id
    JOIN users u ON u.id=n.user_id WHERE n.type='who_did_that' AND n.action_url='$second_path'
      AND u.email='owner@example.invalid'") == already_read ]]
report=$(php "$smoke_root/maintenance/who-did-that-report.php")
[[ $report == *'Families with a round answered by another account: 1'* ]]
[[ $report == *'Guessers who later published a round: 1'* ]]

expect 303 owner "$round_path" --data "csrf_token=$owner_csrf&action=delete"
[[ $(location owner) == "$rounds" ]]
expect 404 player "$round_path"
contains player 'This round is unavailable.'
expect 200 owner "$rounds"
excludes owner 'sandwich'
[[ $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_guesses') == 1 ]]
sql -e "UPDATE users SET role='admin' WHERE email='admin@example.invalid'"
expect 303 admin "$second_path" --data "csrf_token=$admin_csrf&action=delete"
expect 404 player "$second_path"
contains player 'This round is unavailable.'
[[ $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_rounds') == 0 && $(sql -Nse 'SELECT COUNT(*) FROM who_did_that_guesses') == 0 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='who_did_that'") == 0 ]]

printf 'Who Did That? authenticated smoke passed (migration twice, three journeys, private notifications, reveal privacy, guess retries, family access, deletion, pilot counts).\n'
