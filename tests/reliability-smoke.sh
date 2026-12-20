#!/usr/bin/env bash
set -euo pipefail

db_container=${1:?Pass the disposable MariaDB container ID}
db_port=${2:-3307}
smoke_root=$(mktemp -d)
smoke_server=
cleanup() {
    if [[ $? != 0 && -f $smoke_root/server.log ]]; then tail -30 "$smoke_root/server.log" >&2; fi
    if [[ -n $smoke_server ]]; then kill "$smoke_server" 2>/dev/null || true; fi
    rm -rf "$smoke_root"
}
trap cleanup EXIT

sql() {
    docker exec -i -e MYSQL_PWD=release-fixture "$db_container" mariadb -uroot relatives_release_ci "$@"
}
sql < tests/reliability-fixture.sql
for migration in 001_tracking_tables 002_place_state 003_tracking_reliability 004_tracking_evidence 005_family_live_sessions 006_live_invites 007_phone_health; do
    sql < "tracking/migrations/$migration.sql"
done
sql < migrations/app-reliability-v1.sql
sql < migrations/app-reliability-v1.sql
sql < migrations/app-crash-reports-v1.sql
sql < migrations/app-crash-reports-v1.sql
sql < migrations/chat-receipts-v1.sql
sql < migrations/chat-receipts-v1.sql
sql < migrations/notification-settings-v1.sql
sql < migrations/notification-settings-v1.sql
sql < migrations/content-safety-v1.sql
sql < migrations/content-safety-v1.sql
sql < migrations/privacy-requests-v1.sql
sql < migrations/privacy-requests-v1.sql
fixture_hash=$(php -r 'echo password_hash("local-fixture-only", PASSWORD_BCRYPT);')
sql <<SQL
SET time_zone = '+02:00';
INSERT INTO families (id,name,trial_ends_at) VALUES
    (1,'Fixture family',NOW()+INTERVAL 2 DAY),(2,'Other family',NOW()+INTERVAL 2 DAY);
INSERT INTO users (id,family_id,role,full_name,email,password_hash) VALUES
    (1,1,'owner','Fixture sender','sender@example.invalid','$fixture_hash'),
    (2,1,'member','Fixture recipient','recipient@example.invalid','$fixture_hash'),
    (3,2,'owner','Other family','other@example.invalid','$fixture_hash');
INSERT INTO fcm_tokens (user_id,token) VALUES (2,'fixture-token');
INSERT INTO events (id,family_id,user_id,title,starts_at,kind,reminder_minutes)
    VALUES (10,1,2,'Fixture reminder',NOW()+INTERVAL 20 MINUTE,'event',30);
SQL

git archive "${RELATIVES_SMOKE_TREE:-HEAD}" | tar -xf - -C "$smoke_root"
mkdir "$smoke_root/logs"
cat >"$smoke_root/.env" <<ENV
DB_HOST=127.0.0.1;port=$db_port
DB_NAME=relatives_release_ci
DB_USER=root
DB_PASS=release-fixture
APP_URL=http://localhost:8098
APP_ENV=development
CRON_TICK_KEY=fixture-tick-key-0123456789abcdef0123456789
ENV
php -S 127.0.0.1:8098 -t "$smoke_root" >"$smoke_root/server.log" 2>&1 &
smoke_server=$!
base=http://localhost:8098
for wait_step in {1..15}; do
    if curl -fsS "$base/login.php" >/dev/null 2>&1; then break; fi
    sleep 1
done

for actor in sender recipient other; do
    code=$(curl -fsS -o /dev/null -w '%{http_code}' -c "$smoke_root/$actor.cookie" \
        --data-urlencode "email=$actor@example.invalid" --data-urlencode password=local-fixture-only "$base/login.php")
    [[ $code == 303 ]]
done
csrf=$(curl -fsS -b "$smoke_root/sender.cookie" "$base/messages/" |
    sed -n 's/.*id="sendBtn" data-csrf="\([a-f0-9]*\)".*/\1/p')
[[ -n $csrf ]]
chat_csrf() {
    curl -fsS -b "$smoke_root/$1.cookie" "$base/messages/" |
        sed -n 's/.*id="sendBtn" data-csrf="\([a-f0-9]*\)".*/\1/p'
}

send_message() {
    curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $csrf" \
        --data-urlencode client_message_id=476aaf03-256c-4f5b-a59d-0cb2c1478921 \
        --data-urlencode 'content=Fixture message' "$base/messages/api/send.php" |
        php -r '$r=json_decode(stream_get_contents(STDIN), true); if (!$r["success"]) exit(1); echo $r["message_id"];'
}
id=$(send_message)
[[ $id =~ ^[0-9]+$ && $(send_message) == "$id" ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE user_id=2 AND type='message'") == 1 ]]
[[ $(sql -Nse 'SELECT COUNT(*) FROM push_deliveries') == 1 ]]

delta() {
    curl -fsS -b "$smoke_root/$1.cookie" "$base/messages/api/fetch.php?cursor=$2"
}
delta recipient 0 | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit(($r["count"] === 1 && $r["cursor"] === "1") ? 0 : 1);'
chat_receipt() {
    sql -Nse "SELECT CONCAT(delivered_upto, ':', read_upto) FROM message_receipts WHERE family_id=1 AND user_id=2"
}
[[ $(chat_receipt) == "$id:0" ]]
delta other 0 | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["count"] === 0 ? 0 : 1);'
[[ $(sql -Nse "SELECT action_url FROM notifications WHERE user_id=2 AND type='message'") == "/messages/?message=$id" ]]
read_chat() {
    curl -fsS -b "$smoke_root/$1.cookie" -H "X-CSRF-Token: $2" -H 'Content-Type: application/json' \
        --data "{\"message_ids\":[\"$id\"]}" "$base/messages/api/read.php"
}
read_chat other "$(chat_csrf other)" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["success"] && !$r["message_ids"] ? 0 : 1);'
recipient_csrf=$(chat_csrf recipient)
read_chat recipient "$recipient_csrf" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["marked_count"] === 1 && $r["notifications_read"] === 1 ? 0 : 1);'
read_chat recipient "$recipient_csrf" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["marked_count"] === 0 && $r["notifications_read"] === 0 ? 0 : 1);'
[[ $(sql -Nse "SELECT COUNT(*) FROM message_reads WHERE message_id=$id AND user_id=2") == 1 ]]
[[ $(chat_receipt) == "$id:$id" ]]
curl -fsS -b "$smoke_root/sender.cookie" "$base/messages/api/fetch.php?typing=1" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    exit(array_column($r["receipts"], "read", "user_id") === [2 => $argv[1]] ? 0 : 1);' "$id"
[[ $(sql -Nse 'SELECT COUNT(*) FROM message_receipts WHERE family_id=2') == 0 ]]
sql -e 'UPDATE push_deliveries SET next_at=NOW()'
php "$smoke_root/cron/push-deliveries.php"
[[ $(sql -Nse 'SELECT reason FROM push_deliveries') == already_read ]]
# Chat edit, delete, pin, bulk, upload and status changes are refused without this chat's token.
chat_action() {
    local token=()
    [[ -z ${3:-} ]] || token=(-H "X-CSRF-Token: $3")
    curl -sS -b "$smoke_root/sender.cookie" -o "$smoke_root/chat-action.json" -w '%{http_code}' "${token[@]}" \
        -H 'Content-Type: application/json' --data "$2" "$base/messages/api/$1.php"
}
forged="{\"action\":\"delete\",\"message_id\":$id,\"message_ids\":[$id],\"content\":\"Forged\",\"status\":\"read\"}"
for endpoint in edit delete pin bulk status upload; do
    [[ $(chat_action "$endpoint" "$forged") == 403 && $(chat_action "$endpoint" "$forged" "$recipient_csrf") == 403 ]]
done
[[ $(sql -Nse "SELECT CONCAT(content, ':', edit_count, ':', deleted_at IS NULL) FROM messages WHERE id=$id") == 'Fixture message:0:1' ]]
[[ $(chat_action edit "{\"message_id\":$id,\"content\":\"Edited fixture message\"}" "$csrf") == 200 ]]
delta recipient 1 | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["messages"][0]["content"] === "Edited fixture message" ? 0 : 1);'
# Pinning is switched off on the server; the token only has to get the request that far.
[[ $(chat_action pin "{\"message_id\":$id}" "$csrf") == 200 ]]
grep -q 'Pin feature not yet enabled' "$smoke_root/chat-action.json"
[[ $(chat_action bulk "{\"action\":\"mark_read\",\"message_ids\":[$id]}" "$csrf") == 200 ]]
php -r '$r=json_decode(file_get_contents($argv[1]), true); exit($r["success"] && $r["message_ids"] === [$argv[2]] ? 0 : 1);' \
    "$smoke_root/chat-action.json" "$id"
[[ $(chat_action delete "{\"message_id\":$id}" "$csrf") == 200 ]]
delta recipient 2 | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit(count($r["removed"]) === 1 ? 0 : 1);'

{
    printf 'INSERT INTO messages (id,family_id,user_id,content) VALUES '
    for entry in {1001..1140}; do
        printf "(%s,1,1,'History %s')," "$entry" "$entry"
    done
    printf "(1141,2,3,'Another family');\n"
} | sql
history_page() {
    curl -fsS -b "$smoke_root/recipient.cookie" "$base/messages/api/fetch.php?$1"
}
history_page 'message=1060' | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    exit(array_column($r["messages"],"id") === range(1035,1085) && $r["has_older"] && $r["has_newer"] && $r["focused"] ? 0 : 1);'
history_page 'before=1035' | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    exit(array_column($r["messages"],"id") === range(1001,1034) && !$r["has_older"] ? 0 : 1);'
history_page 'after=1085' | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    exit(array_column($r["messages"],"id") === range(1086,1135) && $r["has_newer"] ? 0 : 1);'
history_page 'message=1141' | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    exit(!$r["focused"] && end($r["messages"])["id"] === 1140 ? 0 : 1);'

printf 'fixture chat file\n' >"$smoke_root/chat-file.txt"
receipt_id=1bdbe898-a1b4-418c-906c-c880ffd8dc07
curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $csrf" \
    -F "client_message_id=$receipt_id" -F "media[]=@$smoke_root/chat-file.txt;filename=Family trip plan.txt" \
    "$base/messages/api/send.php" >"$smoke_root/chat-file.json"
read -r attachment_message attachment_url < <(php -r '
    $r=json_decode(file_get_contents($argv[1]), true); $file=$r["sent_message"]["attachments"][0] ?? [];
    if (($file["name"] ?? "") !== "Family trip plan.txt") exit(1);
    echo "$r[message_id] $file[path]\n";
' "$smoke_root/chat-file.json")
curl -fsS -b "$smoke_root/recipient.cookie" -D "$smoke_root/chat-file.headers" \
    -H 'Range: bytes=1-4' "$base$attachment_url" >"$smoke_root/chat-file.range"
grep -q ' 206 ' "$smoke_root/chat-file.headers"
grep -qi 'filename="Family trip plan.txt"' "$smoke_root/chat-file.headers"
[[ $(cat "$smoke_root/chat-file.range") == ixtu ]]
[[ $(curl -sS -b "$smoke_root/other.cookie" -o /dev/null -w '%{http_code}' "$base$attachment_url") == 404 ]]
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$base$attachment_url") == 401 ]]
curl -fsS -b "$smoke_root/sender.cookie" "$base/messages/api/fetch.php?pending=$receipt_id" |
    php -r '$data=json_decode(stream_get_contents(STDIN), true); exit($data["acknowledged"]==[$argv[1]] ? 0 : 1);' "$receipt_id"
history_page "pending=$receipt_id" |
    php -r '$data=json_decode(stream_get_contents(STDIN), true); exit($data["acknowledged"]===[] ? 0 : 1);'
curl -fsS -b "$smoke_root/recipient.cookie" -G --data-urlencode 'query=FAMILY TRIP' "$base/messages/api/search.php" |
    php -r '$data=json_decode(stream_get_contents(STDIN), true); exit($data["total"]===1 && $data["results"][0]["id"]===$argv[1] ? 0 : 1);' "$attachment_message"
sql -e 'UPDATE fcm_tokens SET wake_session_hash=(SELECT session_token FROM sessions WHERE user_id=2 ORDER BY id DESC LIMIT 1) WHERE user_id=2'
alert_receipt=$(sql -Nse "SELECT d.receipt FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id
    WHERE n.user_id=2 AND n.action_url='/messages/?message=$attachment_message' AND d.channel='fcm'")
[[ $alert_receipt =~ ^[a-f0-9]{32}$ ]]
sql -e 'UPDATE message_receipts SET delivered_upto=0, read_upto=0 WHERE user_id=2'
[[ $(curl -sS -b "$smoke_root/recipient.cookie" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    --data "{\"receipt\":\"$alert_receipt\"}" "$base/api/push/receipt.php") == 204 ]]
[[ $(chat_receipt) == "$attachment_message:0" ]]
mark_alert() {
    curl -sS -b "$smoke_root/$1.cookie" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
        --data "{\"receipt\":\"$alert_receipt\",\"action\":\"mark_read\"}" "$base/api/push/receipt.php"
}
[[ $(mark_alert other) == 404 && $(mark_alert recipient) == 204 && $(mark_alert recipient) == 204 ]]
[[ $(sql -Nse "SELECT is_read FROM notifications WHERE user_id=2 AND action_url='/messages/?message=$attachment_message'") == 1 ]]
[[ $(chat_receipt) == "$attachment_message:$attachment_message" ]]
sql -e "UPDATE messages SET deleted_at=NOW() WHERE id=$attachment_message"
[[ $(curl -sS -b "$smoke_root/recipient.cookie" -o /dev/null -w '%{http_code}' "$base$attachment_url") == 404 ]]

curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
    --data '{"typing":true}' "$base/messages/api/typing.php" >/dev/null
history_page 'typing=1' | php -r '$data=json_decode(stream_get_contents(STDIN), true); exit($data["typing"][0]["id"] === 1 ? 0 : 1);'
curl -fsS -b "$smoke_root/other.cookie" "$base/messages/api/fetch.php?typing=1" |
    php -r '$data=json_decode(stream_get_contents(STDIN), true); exit($data["typing"]===[] ? 0 : 1);'

php "$smoke_root/cron/notification-reminders.php"
php "$smoke_root/cron/notification-reminders.php"
[[ $(sql -Nse 'SELECT COUNT(*) FROM scheduled_deliveries') == 1 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE user_id=2 AND type='calendar'") == 1 ]]
printf 'Authenticated chat, history, attachments, typing, push queue and reminder checks passed.\n'

# Notifications: the previews setting, one quiet period for every kind, alert text and folded inbox cards.
recipient_csrf=$(chat_csrf recipient)
preferences() {
    curl -sS -b "$smoke_root/recipient.cookie" -H "X-CSRF-Token: $recipient_csrf" "$@" "$base/notifications/api/preferences.php"
}
preferences -G --data action=get |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["show_previews"] === true && $r["previews_available"] === true ? 0 : 1);'
[[ $(curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/recipient.cookie" --data action=update_previews \
    --data show_previews=0 "$base/notifications/api/preferences.php") == 403 ]]
[[ -z $(sql -Nse 'SELECT show_previews FROM notification_settings WHERE user_id=2') ]]
preferences --data action=update_previews --data show_previews=0 | grep -q '"success":true'
[[ $(sql -Nse 'SELECT show_previews FROM notification_settings WHERE user_id=2') == 0 ]]
preferences --data action=update_quiet_hours --data enabled=1 --data start=22:30 --data end=06:15 | grep -q '"success":true'
[[ $(sql -Nse "SELECT COUNT(*) FROM notification_preferences WHERE user_id=2 AND quiet_hours_enabled=1
    AND quiet_hours_start='22:30:00' AND quiet_hours_end='06:15:00'") == 8 ]]
[[ $(preferences -o /dev/null -w '%{http_code}' --data action=update_quiet_hours --data enabled=1 \
    --data start=07:00 --data end=07:00) == 400 ]]
php -r 'require $argv[1];
    $chat = ["message_id" => 5, "sender_id" => 1];
    $shown = PushOutbox::alert("message", "Fixture sender", $chat, "Fixture sender", "Dinner at 6?", true);
    $hidden = PushOutbox::alert("message", "Fixture sender", $chat, "Fixture sender", "Dinner at 6?", false);
    $list = PushOutbox::alert("shopping", "Fixture sender", [], "Shopping List Updated", "Fixture sender added Milk to Groceries", true);
    $react = PushOutbox::alert("message", "Fixture sender", ["message_id" => 5, "reactor_id" => 1, "emoji" => "👍"], "Message Reaction", "x", true);
    exit($shown === ["title" => "Fixture sender", "body" => "Dinner at 6?"]
        && $hidden === ["title" => "Fixture sender", "body" => "New message"]
        && $list === ["title" => "Shopping List Updated", "body" => "Fixture sender added Milk to Groceries"]
        && $react === ["title" => "Fixture sender", "body" => "Reacted 👍 to your message"] ? 0 : 1);' \
    "$smoke_root/core/PushOutbox.php"
sql -e "SET time_zone='+02:00'; INSERT INTO notifications (user_id, from_user_id, type, category, title, message, data_json, action_url)
    VALUES (2, 1, 'message', 'message', 'Fixture sender', 'Folded one', '{\"message_id\":901,\"sender_id\":1}', '/messages/'),
           (2, 1, 'message', 'message', 'Fixture sender', 'Folded two', '{\"message_id\":902,\"sender_id\":1}', '/messages/')"
read -r fold_one fold_two < <(sql -Nse "SELECT GROUP_CONCAT(id ORDER BY id SEPARATOR ' ') FROM notifications
    WHERE user_id=2 AND message IN ('Folded one', 'Folded two')")
curl -fsS -b "$smoke_root/recipient.cookie" "$base/notifications/?ajax=1" | php -r '
    preg_match_all("/data-notification-ids=\"([0-9,]+)\"/", stream_get_contents(STDIN), $cards);
    $holding = array_filter($cards[1], fn($ids) => array_intersect([$argv[1], $argv[2]], explode(",", $ids)));
    exit(count($holding) === 1 && !array_diff([$argv[1], $argv[2]], explode(",", reset($holding))) ? 0 : 1);' "$fold_one" "$fold_two"
inbox() {
    curl -sS -b "$smoke_root/recipient.cookie" -H "X-CSRF-Token: $recipient_csrf" "$@" "$base/notifications/"
}
[[ $(curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/recipient.cookie" --data action=mark_read \
    --data "notification_ids=$fold_one,$fold_two" "$base/notifications/") == 403 ]]
inbox --data action=mark_read --data "notification_ids=$fold_one,$fold_two" | grep -q '"success":true'
[[ $(sql -Nse "SELECT SUM(is_read) FROM notifications WHERE id IN ($fold_one, $fold_two)") == 2 ]]
inbox --data action=delete_notification --data "notification_ids=$fold_one,$fold_two,1x" | grep -q '"success":false'
inbox --data action=delete_notification --data "notification_ids=$fold_one,$fold_two" | grep -q '"success":true'
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE id IN ($fold_one, $fold_two)") == 0 ]]
printf 'Notification settings, alert text and inbox checks passed.\n'

# Use the legacy attachment column width to exercise the seven-photo save and reopen flow.
base64 -d >"$smoke_root/fixture.png" <<'PNG'
iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGN0YShnYGBgYmBgYGBgAAAIuwC/5jqQFAAAAABJRU5ErkJggg==
PNG
photo_fields=()
for photo in {1..7}; do
    photo_fields+=(-F "images[]=@$smoke_root/fixture.png;type=image/png")
done
body=$'## Materials\n- Paint\n- [ ] Measure the fence\n1. Order supplies'
curl -fsS -b "$smoke_root/sender.cookie" -F "csrf_token=$csrf" -F action=create_note \
    -F 'title=Fixture photo note' -F "body=$body" -F photo_count=7 "${photo_fields[@]}" "$base/notes/" >"$smoke_root/note.json"
read -r note_id version image < <(php -r '
    $note = json_decode(file_get_contents($argv[1]), true)["note"] ?? null;
    if (!$note || count($note["images"]) !== 7) exit(1);
    echo "$note[id] $note[version] {$note["images"][0]}\n";
' "$smoke_root/note.json")
[[ $(curl -fsS -b "$smoke_root/recipient.cookie" -o /dev/null -w '%{http_code}' "$base$image") == 200 ]]
[[ $(curl -sS -b "$smoke_root/other.cookie" -o /dev/null -w '%{http_code}' "$base$image") == 404 ]]
curl -fsS -b "$smoke_root/sender.cookie" --data-urlencode "csrf_token=$csrf" \
    --data-urlencode action=update_note --data-urlencode "note_id=$note_id" --data-urlencode "version=$version" \
    --data-urlencode 'title=Fixture photo note edited' --data-urlencode "body=$body" \
    --data-urlencode "remove_images[]=$image" "$base/notes/" >"$smoke_root/note-edit.json"
php -r '
    $note = json_decode(file_get_contents($argv[1]), true)["note"] ?? null;
    exit($note && count($note["images"]) === 6 && $note["body"] === $argv[2] ? 0 : 1);
' "$smoke_root/note-edit.json" "$body"
[[ $(curl -sS -b "$smoke_root/sender.cookie" -o /dev/null -w '%{http_code}' "$base$image") == 404 ]]
printf 'Notes photo save, family access and removal checks passed.\n'

# Track the same phone through an authenticated Wake, a poor fix and a crossing.
# The fixture has no Firebase credentials, so the active service's authenticated
# pending-request endpoint is the delivery fallback exercised here.
phone=5b092341-4e7f-4ced-b750-0c385aca6321
sql -e "UPDATE fcm_tokens SET installation_id='$phone', wake_capability='silent_ready',
    wake_session_hash=(SELECT session_token FROM sessions WHERE user_id=2 ORDER BY id DESC LIMIT 1)
    WHERE user_id=2"
sql -e "INSERT INTO tracking_geofences (family_id,name,center_lat,center_lng,radius_m)
    VALUES (1,'Fixture Home',-26.2006,28.0,50);
    INSERT INTO tracking_alert_rules (family_id) VALUES (1);"

track() {
    local recorded_ms
    recorded_ms=$(php -r 'echo (int) floor(microtime(true) * 1000);')
    curl -fsS -b "$smoke_root/recipient.cookie" -H 'Content-Type: application/json'         --data "{\"lat\":$1,\"lng\":28.0,\"accuracy_m\":$2,\"recorded_at_ms\":$recorded_ms,\"platform\":\"android\",\"device_id\":\"$phone\",\"client_event_id\":\"$3\"}"         "$base/tracking/api/location.php"
}
track -26.2000 10 initial | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["advanced_current"] ? 0 : 1);'
curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json'     --data '{"mode":"manual","client_request_id":"ee545bd0-4425-437f-a14d-ffa485b0aca5"}'     "$base/tracking/api/wake_devices.php" >"$smoke_root/wake.json"
wave=$(php -r '$r=json_decode(file_get_contents($argv[1]), true); echo $r["data"]["request_id"] ?? "";' "$smoke_root/wake.json")
[[ $wave =~ ^[a-f0-9-]{36}$ ]]
curl -fsS -b "$smoke_root/recipient.cookie" "$base/tracking/api/wake_pending.php?device_id=$phone" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit(($r["data"]["request_id"] ?? null) === $argv[1] ? 0 : 1);' "$wave"
[[ $(curl -sS -b "$smoke_root/other.cookie" -o /dev/null -w '%{http_code}' "$base/tracking/api/wake_status.php?request_id=$wave") == 404 ]]

# A rough fix whose circle covers the good pin only confirms it; one two kilometres off is kept aside.
track -26.2050 700 coarse | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["selection"] === "confirm" ? 0 : 1);'
track -26.2200 700 coarse-far | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["selection"] === "hold_coarse" ? 0 : 1);'
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/current.php" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); foreach ($r["data"] as $m) if ($m["user_id"]===2) exit(abs($m["lat"] + 26.2) < 0.00001 && $m["accuracy_m"]===10 ? 0 : 1); exit(1);'
track -26.2006 10 entered | php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["advanced_current"] ? 0 : 1);'
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/wake_status.php?request_id=$wave" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["targets"][0]["state"] === "refreshed" ? 0 : 1);'
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE type='tracking' AND message LIKE 'Fixture recipient entered Fixture Home at %'") == 1 ]]
event=$(sql -Nse "SELECT id FROM tracking_events WHERE event_type='enter_geofence'")
[[ $event =~ ^[0-9]+$ ]]
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/app/events.php?event=$event" >"$smoke_root/location-event.html"
grep -q 'Fixture Home' "$smoke_root/location-event.html"
[[ $(curl -sS -b "$smoke_root/other.cookie" -o /dev/null -w '%{http_code}' "$base/tracking/app/events.php?event=$event") == 404 ]]
printf 'Authenticated silent Wake, pin quality and named geofence event checks passed.\n'

viewer=ebf030bb-f838-4b8e-9ceb-b99062e0bbef
live_view() {
    curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $csrf" -H 'Content-Type: application/json' \
        --data "{\"action\":\"$1\",\"viewer_id\":\"$viewer\"}" "$base/tracking/api/live_session.php"
}
live_session=$(live_view view |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); echo $r["data"]["session"]["id"] ?? "";')
[[ $live_session =~ ^[a-f0-9-]{36}$ ]]
[[ $(curl -sS -b "$smoke_root/sender.cookie" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    --data "{\"action\":\"view\",\"viewer_id\":\"$viewer\"}" "$base/tracking/api/live_session.php") == 403 ]]
curl -fsS -b "$smoke_root/recipient.cookie" "$base/tracking/api/session_status.php" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); exit($r["data"]["live_session"]["id"] === $argv[1] ? 0 : 1);' "$live_session"
live_pulse() {
    curl -fsS -b "$smoke_root/recipient.cookie" -H 'Content-Type: application/json' \
        --data "{\"locations\":[],\"live_pulse\":{\"session_id\":\"$live_session\",\"device_id\":\"$phone\"}}" \
        "$base/tracking/api/batch.php"
}
live_pulse | php -r '
    $r=json_decode(stream_get_contents(STDIN), true)["data"];
    exit($r["live_session"]["pulse_ms"] === 30000 && $r["live_session"]["sample_ms"] === 5000 && $r["stored"] === 0
        && $r["family_live"]["id"] === $argv[1] && $r["family_live"]["joinable"] === true ? 0 : 1);' "$live_session"
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/current.php" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    foreach ($r["data"] as $m) if ($m["user_id"] === 2) exit($m["live_phone"]["state"] === "live" && $m["has_location"] ? 0 : 1);
    exit(1);'
# The phone acknowledges its start push and says why Android would not start it; the map and
# Tracking settings read that, and only the phone's own sign-in may send it.
receipt() {
    curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/$1.cookie" -H 'Content-Type: application/json' \
        --data "$2" "$base/tracking/api/phone_receipt.php"
}
receipt_body="{\"type\":\"family_live_start\",\"device_id\":\"$phone\",\"session_id\":\"$live_session\",\"priority\":\"normal\",\"result\":\"open_required\",\"reason\":\"battery\"}"
[[ $(receipt recipient "$receipt_body") == 200 ]]
[[ $(receipt sender "$receipt_body") == 404 ]]
[[ $(receipt recipient "{\"type\":\"family_live_start\",\"device_id\":\"$phone\",\"session_id\":\"$live_session\",\"priority\":\"urgent\",\"result\":\"joining\"}") == 422 ]]
[[ $(curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/recipient.cookie" --data "$receipt_body" "$base/tracking/api/phone_receipt.php") == 415 ]]
[[ $(sql -Nse "SELECT CONCAT(reason, ':', received_ms IS NOT NULL) FROM tracking_live_phones WHERE device_id='$phone'") == battery:1 ]]
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/current.php" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    foreach ($r["data"] as $m) if ($m["user_id"] === 2)
        exit($m["phone_health"]["auto_start"] === "battery" && $m["live_phone"]["answered"] === true ? 0 : 1);
    exit(1);'
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/phone_health.php" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true)["data"];
    foreach ($r["phones"] as $m) if ($m["user_id"] === 2)
        exit($m["phone"]["push_priority"] === "normal" && $m["phone"]["push_result"] === "open_required"
            && $m["phone"]["auto_start"] === "battery" && !isset($m["phone"]["device_id"]) && $m["phone"]["can_test"] === false ? 0 : 1);
    exit(1);'
curl -fsS -b "$smoke_root/other.cookie" "$base/tracking/api/phone_health.php" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true)["data"];
    exit(array_column($r["phones"], "user_id") === [3] && $r["phones"][0]["phone"] === null ? 0 : 1);'
phone_test() {
    curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/$1.cookie" -H 'Content-Type: application/json' "${@:3}" \
        --data "{\"action\":\"test\",\"user_id\":$2}" "$base/tracking/api/phone_health.php"
}
[[ $(phone_test sender 2) == 403 ]]
[[ $(phone_test sender 2 -H "X-CSRF-Token: $csrf") == 409 ]]
sql -e "UPDATE fcm_tokens SET device_type='android', device_info='{\"family_live\":true,\"revive\":true}' WHERE user_id=2"
[[ $(phone_test sender 2 -H "X-CSRF-Token: $csrf") == 200 ]]
[[ $(phone_test sender 2 -H "X-CSRF-Token: $csrf") == 429 ]]
other_csrf=$(chat_csrf other)
[[ $(phone_test other 2 -H "X-CSRF-Token: $other_csrf") == 409 ]]
printf 'Push receipt, phone health and phone test checks passed.\n'

live_view leave >/dev/null
live_pulse | php -r '
    $r=json_decode(stream_get_contents(STDIN), true)["data"];
    exit($r["live_session"]["id"] === $argv[1] && $r["live_session"]["remaining_ms"] >= 45000
        && $r["family_live"]["remaining_ms"] <= 30000 && $r["family_live"]["joinable"] === false ? 0 : 1);' "$live_session"
sql -e 'UPDATE tracking_live_sessions SET expires_ms = 0'
live_pulse | php -r '
    $r=json_decode(stream_get_contents(STDIN), true)["data"];
    exit($r["live_session"] === null && array_key_exists("family_live", $r) && $r["family_live"] === null ? 0 : 1);'
sql -e 'UPDATE tracking_current SET seen_ms = NULL, updated_at = NOW() - INTERVAL 10 MINUTE WHERE user_id = 2'
curl -fsS -b "$smoke_root/recipient.cookie" -H 'Content-Type: application/json' \
    --data "{\"locations\":[],\"check_in\":{\"device_id\":\"$phone\"}}" "$base/tracking/api/batch.php" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true)["data"]; exit($r["checked_in"] === true && $r["stored"] === 0 ? 0 : 1);'
curl -fsS -b "$smoke_root/sender.cookie" "$base/tracking/api/current.php" | php -r '
    $r=json_decode(stream_get_contents(STDIN), true);
    foreach ($r["data"] as $m) if ($m["user_id"] === 2)
        exit(is_int($m["seen_at_ms"]) && $m["seen_at_ms"] >= (time() - 10) * 1000 && $m["received_at_ms"] <= (time() - 500) * 1000 ? 0 : 1);
    exit(1);'
# A push whose first send failed is tried again after the next upload, without the scheduled job.
sql <<SQL
SET time_zone = '+02:00';
INSERT INTO notifications (user_id, from_user_id, type, category, title, message, action_url, data_json, created_at)
    VALUES (2, 1, 'shopping', 'shopping', 'Fixture retry', 'Retry me', '/shopping/', '{}', NOW());
INSERT INTO push_deliveries (notification_id, user_id, channel, device_id, receipt, attempts, next_at, expires_at)
    SELECT LAST_INSERT_ID(), 2, 'fcm', MIN(id), REPEAT('a', 32), 1, NOW() - INTERVAL 5 SECOND, NOW() + INTERVAL 10 MINUTE
    FROM fcm_tokens WHERE user_id = 2;
SQL
curl -fsS -o /dev/null -b "$smoke_root/recipient.cookie" -H 'Content-Type: application/json' \
    --data "{\"locations\":[],\"check_in\":{\"device_id\":\"$phone\"}}" "$base/tracking/api/batch.php"
retried=
for wait_step in {1..10}; do
    retried=$(sql -N -e "SET time_zone = '+02:00'; SELECT CONCAT(attempts, ':', state = 'pending' AND next_at > NOW())
        FROM push_deliveries WHERE receipt = REPEAT('a', 32)")
    if [[ $retried == 2:1 ]]; then break; fi
    sleep 0.5
done
[[ $retried == 2:1 ]]
printf 'Authenticated family live start, pulse, presence, leave, check-in and push retry checks passed.\n'

# Where cron cannot run every minute, cron/tick.php runs the minute jobs, at most once a minute.
tick_key=fixture-tick-key-0123456789abcdef0123456789
tick() { curl -sS -o /dev/null -w '%{http_code}' "$base/cron/tick.php$1"; }
reminded() { sql -Nse "SELECT reminder_sent_at IS NOT NULL FROM events WHERE id = $1"; }
add_reminder() {
    sql -e "SET time_zone = '+02:00'; INSERT INTO events (id,family_id,user_id,title,starts_at,kind,reminder_minutes)
        VALUES ($1,1,2,'Fixture tick reminder',NOW()+INTERVAL 20 MINUTE,'event',30)"
}
add_reminder 11
[[ $(tick '') == 404 && $(tick '?key=wrong') == 404 && $(tick "?key=${tick_key}x") == 404 && $(reminded 11) == 0 ]]
[[ -z $(curl -sS -D - -o /dev/null "$base/cron/tick.php?key=$tick_key" | grep -i '^set-cookie') ]]
# A signed-in person who opens the URL stays signed in.
[[ $(curl -sS -b "$smoke_root/recipient.cookie" -o /dev/null -w '%{http_code}' "$base/cron/tick.php") == 404 ]]
curl -fsS -b "$smoke_root/recipient.cookie" "$base/messages/api/fetch.php?typing=1" >/dev/null
[[ $(reminded 11) == 1 ]]
add_reminder 12
sql -e "UPDATE scheduled_job_status SET last_started_at = last_started_at - INTERVAL 30 SECOND WHERE job_name = 'minute-tick'"
[[ $(tick "?key=$tick_key") == 204 && $(reminded 12) == 0 ]]
sql -e "UPDATE scheduled_job_status SET last_started_at = last_started_at - INTERVAL 2 MINUTE WHERE job_name = 'minute-tick'"
[[ $(tick "?key=$tick_key") == 204 && $(reminded 12) == 1 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM scheduled_job_status WHERE last_success_at >= last_started_at
    AND job_name IN ('push-deliveries', 'calendar-reminders', 'weather-notifications', 'tracking-watchdog')") == 4 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM scheduled_job_status WHERE job_name = 'minute-tick-url' AND last_success_at IS NOT NULL") == 1 ]]
[[ $(sql -Nse "SELECT COUNT(*) FROM notifications WHERE user_id = 2 AND type = 'calendar'") == 3 ]]
php "$smoke_root/cron/minute-jobs.php" >/dev/null
printf 'Minute job URL, key, once-a-minute and single cron line checks passed.\n'

# The Android app sends its crash and ANR reports; a repeat is stored once.
crash() {
    curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/${3:-recipient}.cookie" -H "Content-Type: ${2:-application/json}" \
        --data "$1" "$base/api/app/crash-report.php"
}
now_ms=$(($(date +%s) * 1000))
report='{"installation_id":"3b241101-e2bb-4255-8caf-4136c566a962","app_version":"1.9.7","version_code":17,"sdk":34,'
report+='"device":"samsung SM-S918B","reports":[{"kind":"crash","occurred_ms":'$now_ms',"description":"[main] java.lang.'
report+='IllegalStateException: fixture","trace":"at za.co.relatives.app.Fixture"},{"kind":"anr","occurred_ms":'$now_ms'}]}'
[[ $(crash "$report") == 204 && $(crash "$report") == 204 && $(crash "$report" text/plain) == 415 ]]
[[ $(crash "$report" application/json nobody) == 401 ]]
[[ $(crash '{"installation_id":"3b241101-e2bb","reports":[{"kind":"other","occurred_ms":'$now_ms'}]}') == 422 ]]
[[ $(crash '{"installation_id":"3b241101-e2bb","reports":[{"kind":"crash","occurred_ms":1000}]}') == 422 ]]
# A bad report is skipped without losing the rest, and a report keeps the version that crashed.
mixed='{"installation_id":"3b241101-e2bb-4255-8caf-4136c566a962","app_version":"1.9.7","version_code":17,"reports":['
mixed+='{"kind":"native","occurred_ms":'$now_ms',"app_version":"1.9.6","version_code":16},{"kind":"crash","occurred_ms":1000}]}'
[[ $(crash "$mixed") == 204 ]]
[[ $(sql -Nse "SELECT CONCAT(COUNT(*), ':', SUM(kind = 'anr' AND trace IS NULL), ':', MIN(family_id), ':', MAX(device))
    FROM app_crash_reports WHERE user_id = 2") == '3:1:1:samsung SM-S918B' ]]
[[ $(sql -Nse "SELECT GROUP_CONCAT(kind, '=', app_version, '/', version_code ORDER BY kind)
    FROM app_crash_reports WHERE user_id = 2") == 'anr=1.9.7/17,crash=1.9.7/17,native=1.9.6/16' ]]
printf 'App crash report checks passed.\n'

# A family member reports another member's chat message; the Relatives team removes it from the queue.
report_message() {
    local actor=$1 token=$2 body=$3
    curl -sS -o "$smoke_root/report.json" -w '%{http_code}' -b "$smoke_root/$actor.cookie" -H "X-CSRF-Token: $token" \
        -H 'Content-Type: application/json' --data "$body" "$base/messages/api/report.php"
}
reported=$(curl -fsS -b "$smoke_root/sender.cookie" -H "X-CSRF-Token: $(chat_csrf sender)" \
    --data-urlencode client_message_id=5e0c2f3a-8f0e-4c53-9a43-7d5d1a2b9c10 \
    --data-urlencode 'content=Reported fixture message' "$base/messages/api/send.php" |
    php -r '$r=json_decode(stream_get_contents(STDIN), true); if (!$r["success"]) exit(1); echo $r["message_id"];')
recipient_csrf=$(chat_csrf recipient)
complaint="{\"message_id\":$reported,\"reason\":\"harassment\",\"details\":\"Fixture note\"}"
[[ $(report_message nobody "$recipient_csrf" "$complaint") == 401 ]]
[[ $(report_message recipient wrong-token "$complaint") == 403 ]]
[[ $(report_message recipient "$recipient_csrf" "{\"message_id\":$reported,\"reason\":\"made-up\"}") == 400 ]]
[[ $(report_message sender "$(chat_csrf sender)" "$complaint") == 400 ]]
[[ $(report_message other "$(chat_csrf other)" "$complaint") == 404 ]]
[[ $(sql -Nse 'SELECT COUNT(*) FROM content_reports') == 0 ]]
[[ $(report_message recipient "$recipient_csrf" "$complaint") == 200 && $(report_message recipient "$recipient_csrf" "$complaint") == 200 ]]
[[ $(sql -Nse "SELECT CONCAT_WS('|', COUNT(*), MIN(family_id), MIN(reporter_id), MIN(author_id), MIN(reason), MIN(details),
    MIN(content_text), MIN(status)) FROM content_reports WHERE content_type = 'message' AND content_id = $reported") \
    == '1|1|2|1|harassment|Fixture note|Reported fixture message|open' ]]

# Only a platform administrator (an admin of family 1) sees the queue.
[[ $(curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/other.cookie" "$base/admin/content-reports.php") == 403 ]]
sql -e "UPDATE users SET role = 'admin' WHERE id = 2"
curl -fsS -b "$smoke_root/recipient.cookie" "$base/admin/content-reports.php" >"$smoke_root/queue.html"
grep -Fq 'Reported fixture message' "$smoke_root/queue.html"
grep -Fq 'Bullying or harassment' "$smoke_root/queue.html"
queue_csrf=$(sed -n 's/.*name="csrf_token" value="\([a-f0-9]*\)".*/\1/p' "$smoke_root/queue.html" | head -1)
report_id=$(sql -Nse "SELECT id FROM content_reports WHERE content_id = $reported")
[[ $(curl -sS -o /dev/null -w '%{http_code}' -b "$smoke_root/recipient.cookie" --data-urlencode "csrf_token=$queue_csrf" \
    --data-urlencode "report_id=$report_id" --data-urlencode decision=remove "$base/admin/content-reports.php") == 303 ]]
[[ $(sql -Nse "SELECT CONCAT(status, ':', operator_id, ':', reviewed_at IS NOT NULL) FROM content_reports WHERE id = $report_id") == 'removed:2:1' ]]
[[ $(sql -Nse "SELECT deleted_at IS NOT NULL FROM messages WHERE id = $reported") == 1 ]]
sql -e "UPDATE users SET role = 'member' WHERE id = 2"
printf 'Chat report and review queue checks passed.\n'

# The voice assistant endpoints forward to an AI provider, so they need a signed-in account.
for endpoint in voice-chat voice-intent; do
    [[ $(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data '{"transcript":"hello"}' \
        "$base/api/$endpoint.php") == 401 ]]
done
printf 'Voice assistant sign-in checks passed.\n'

# A member asks for their account to be deleted and a platform administrator completes it:
# the account and its personal data go, the family's shared items stay, a last member takes the family along.
deletion_page() { curl -sS -o "$smoke_root/deletion.html" -w '%{http_code}' -b "$smoke_root/$1.cookie" "${@:2}"; }
page_csrf() { sed -n 's/.*name="csrf_token" value="\([a-f0-9]*\)".*/\1/p' "$smoke_root/deletion.html" | head -1; }
delete_account() {
    deletion_page recipient --data-urlencode "csrf_token=$queue_csrf" --data-urlencode action=delete "$@" "$base/admin/account-deletion.php"
}
count() { sql -Nse "SELECT COUNT(*) FROM $1"; }
leaver_file=/uploads/messages/2026/01/msg_00000000000000000000000000000005.jpg
other_file=/uploads/messages/2026/01/msg_00000000000000000000000000000003.jpg
sender_file=/uploads/messages/2026/01/msg_00000000000000000000000000000001.jpg
mkdir -p "$smoke_root/uploads/messages/2026/01" "$smoke_root/saves/3/avatar" "$smoke_root/saves/5/avatar"
touch "$smoke_root$leaver_file" "$smoke_root$other_file" "$smoke_root$sender_file" \
    "$smoke_root/saves/3/avatar/avatar.webp" "$smoke_root/saves/5/avatar/avatar.webp"
sql <<SQL
INSERT INTO users (id,family_id,role,full_name,email,password_hash) VALUES
    (5,1,'member','Fixture leaver','leaver@example.invalid','$fixture_hash');
INSERT INTO messages (id,family_id,user_id,message_type,content,media_path) VALUES
    (9001,1,5,'image','Leaver photo','$leaver_file'), (9002,1,1,'image','Sender photo','$sender_file'),
    (9003,2,3,'image','Other family photo','$other_file');
INSERT INTO message_search_index (message_id,family_id,search_content) VALUES (9001,1,'Leaver photo'), (9002,1,'Sender photo');
INSERT INTO message_reactions (message_id,user_id,emoji) VALUES (9002,5,'+'), (9001,1,'+');
INSERT INTO notes (id,family_id,user_id,title,body) VALUES (9001,1,5,'Leaver note','Stays'), (9002,2,3,'Other note','Goes');
INSERT INTO notifications (user_id,from_user_id,type,title,message) VALUES (1,5,'message','Fixture leaver','Leaver photo');
INSERT INTO fcm_tokens (user_id,token) VALUES (5,'leaver-token');
SQL
curl -fsS -o /dev/null -c "$smoke_root/leaver.cookie" --data-urlencode email=leaver@example.invalid \
    --data-urlencode password=local-fixture-only "$base/login.php"
for actor in leaver other; do
    [[ $(deletion_page "$actor" "$base/legal/delete-account.php") == 200 ]]
    token=$(page_csrf)
    [[ $(deletion_page "$actor" --data-urlencode "csrf_token=$token" --data-urlencode password=wrong --data-urlencode confirm=on \
        "$base/legal/delete-account.php") == 403 ]]
    [[ $(deletion_page "$actor" --data-urlencode "csrf_token=$token" --data-urlencode password=local-fixture-only \
        --data-urlencode confirm=on "$base/legal/delete-account.php") == 303 ]]
done
[[ $(count 'account_deletion_requests WHERE user_id IN (3, 5)') == 2 ]]

# Only a platform administrator can open the queue or delete.
[[ $(deletion_page sender "$base/admin/account-deletion.php") == 403 ]]
sql -e "UPDATE users SET role = 'admin' WHERE id = 2"
[[ $(deletion_page recipient "$base/admin/account-deletion.php") == 200 ]]
grep -Fq 'leaver@example.invalid' "$smoke_root/deletion.html"
grep -Fq 'Last member of the family' "$smoke_root/deletion.html"
queue_csrf=$(page_csrf)
[[ $(deletion_page recipient --data-urlencode csrf_token=wrong --data-urlencode action=delete --data-urlencode user_id=5 \
    --data-urlencode confirm=1 "$base/admin/account-deletion.php") == 403 ]]
[[ $(delete_account --data-urlencode user_id=5) == 303 ]]                               # not confirmed
[[ $(delete_account --data-urlencode user_id=1 --data-urlencode confirm=1) == 303 ]]    # never asked
[[ $(delete_account --data-urlencode user_id=2 --data-urlencode confirm=1) == 303 ]]    # the administrator's own account
[[ $(count 'users WHERE id IN (1, 2, 3, 5)') == 4 && $(count 'messages WHERE id IN (9001, 9002, 9003)') == 3 ]]

# A member of a family that stays.
[[ $(delete_account --data-urlencode user_id=5 --data-urlencode confirm=1) == 303 ]]
[[ $(count 'users WHERE id = 5') == 0 && $(count 'account_deletion_requests WHERE user_id = 5') == 0 ]]
[[ $(count 'messages WHERE user_id = 5') == 0 && $(count 'message_search_index WHERE message_id = 9001') == 0 ]]
[[ $(count 'message_reactions WHERE user_id = 5 OR message_id = 9001') == 0 && $(count 'fcm_tokens WHERE user_id = 5') == 0 ]]
[[ $(count 'notifications WHERE user_id = 5 OR from_user_id = 5') == 0 && $(count 'sessions WHERE user_id = 5') == 0 ]]
[[ $(sql -Nse "SELECT CONCAT_WS('|', title, IFNULL(user_id, 'nobody')) FROM notes WHERE id = 9001") == 'Leaver note|nobody' ]]
[[ $(sql -Nse "SELECT CONCAT(status, ':', operator_id) FROM account_deletion_outcomes WHERE user_id = 5") == 'completed:2' ]]
[[ $(count 'messages WHERE id = 9002') == 1 && $(count 'users WHERE family_id = 1') == 2 && $(count 'families') == 2 ]]
[[ ! -e $smoke_root$leaver_file && ! -e $smoke_root/saves/5 && -e $smoke_root$sender_file && -e $smoke_root$other_file ]]
[[ $(deletion_page leaver "$base/legal/delete-account.php") == 200 ]] && grep -Fq 'Sign in to request deletion' "$smoke_root/deletion.html"
[[ $(curl -sS -o /dev/null -w '%{http_code}' --data-urlencode email=leaver@example.invalid \
    --data-urlencode password=local-fixture-only "$base/login.php") != 303 ]]
curl -fsS -b "$smoke_root/sender.cookie" "$base/messages/api/fetch.php?typing=1" >/dev/null

# The last member of a family: the family goes too.
[[ $(delete_account --data-urlencode user_id=3 --data-urlencode confirm=1) == 303 ]]
[[ $(count 'users WHERE id = 3') == 0 && $(count 'families WHERE id = 2') == 0 ]]
[[ $(count 'messages WHERE family_id = 2') == 0 && $(count 'notes WHERE family_id = 2') == 0 ]]
[[ ! -e $smoke_root$other_file && ! -e $smoke_root/saves/3 && -e $smoke_root$sender_file ]]
[[ $(count 'users WHERE family_id = 1') == 2 && $(count 'notes WHERE id = 9001') == 1 && $(count 'messages WHERE id = 9002') == 1 ]]
[[ $(deletion_page recipient "$base/admin/account-deletion.php") == 200 ]]
grep -Fq 'Completed deletions' "$smoke_root/deletion.html" && ! grep -Fq 'other@example.invalid' "$smoke_root/deletion.html"

# The owner of the platform family is not deleted from this page: an administrator would become its owner.
sql -e 'INSERT INTO account_deletion_requests (user_id) VALUES (1)'
[[ $(delete_account --data-urlencode user_id=1 --data-urlencode confirm=1) == 303 && $(count 'users WHERE id = 1') == 1 ]]
sql -e "DELETE FROM account_deletion_requests WHERE user_id = 1; UPDATE users SET role = 'member' WHERE id = 2"
printf 'Account deletion request, queue and completion checks passed.\n'
