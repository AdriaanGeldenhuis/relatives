# Phase 9 code review and automated tests

A record of the review done before the first TestFlight round: what was checked, what was found,
what was changed, and what only a real iPhone can show.

How it was done: four independent read-only reviews, each of one area (tracking engine; web shell,
bridge and push; subscriptions end to end; server changes for Android and browser regressions).
Every finding was then checked against the code before anything was changed. 32 findings came
back; none allowed reading another family's data, uploading after sharing was stopped, or getting
a plan without a verified purchase.

---

## 1. Automated tests run

| Test | Where | Result |
|---|---|---|
| `php -l` on every PHP file, `node --check` on every script | local, as the deploy workflow does | pass |
| `node --test tracking/tests/wake-ui.test.cjs`, `tests/*.cjs` | local | pass |
| `php tracking/tests/reliability.php` (MariaDB 10.11) | local | pass, with the new twin-registration case |
| `bash tests/reliability-smoke.sh` (chat, notes, Wake, family live over HTTP) | local, against the changed tree | pass |
| App Store token, status and answer rules; activation, renewal, expiry, moving between families | local scripts with a throwaway key | pass |
| Subscription endpoints over HTTP (notifications, activation, limits) | local copy of the site | pass |
| iOS build and unit tests | GitHub Actions (`ios.yml`) | see the run for this commit |

Not possible here: anything that needs Apple (sandbox purchases, real notifications, APNs) or a
phone (Core Location, background launches, the web view). Those are in section 4.

---

## 2. Fixed

### Subscriptions

| Finding | Change |
|---|---|
| A subscription stayed bound to the first family for ever. An Apple Account keeps one original transaction id for the group, so buying again for another family was refused **after payment**, and the app finished the transaction | `activateSubscription`: when Apple's newest transaction carries this family's token, the row moves to this family and the family that held it loses the plan. One purchase still serves one family |
| Temporary answers from Apple (its "not found, try again" codes, a cut-off body) counted as a final refusal, so the app finished a paid transaction | `AppleAppStoreVerifier::answerKind`: those answers are "unavailable" (retry). The app also never finishes a transaction that StoreKit still counts as current when the server says "not verified" (`StoreManager.settle`) |
| A notification whose re-check failed was marked handled | It now answers 503 and stays unprocessed, so Apple sends it again |
| Anyone could make the notifications URL store rows, start sessions and call Apple | No work and nothing stored unless the request names a subscription the server holds; one Apple call per subscription per 30 seconds; the empty session is dropped. `start-from-native.php`: 20 attempts per family per ten minutes, then 429 |
| The "hourly" job checked each subscription every two hours, and stopped following a lapsed one after 30 days although Apple retries a payment for 60 | Due again after 50 minutes; followed for 65 days |
| The sandbox family list applied only at the first activation | Checked at every renewal too (`allowedFor`) |
| `details.php` returned the database's error text | A fixed error code; the detail stays in the log |

### Server

| Finding | Change |
|---|---|
| The same installation id registered as both `android` and `ios` made every later family live start fail with a duplicate-key error | `register.php` removes the twin row; `FamilyLive` lists a phone once. Test added to `reliability.php` (it fails without the fix) |
| The privacy and location policies said the iPhone app collects in the background only with Always Allow. With While Using it keeps sharing after you leave the app, until the app is closed | Both texts corrected; Apple's push service added to the list of recipients |
| The notification settings script no longer recognised an Android build that sends `RelativesAndroidApp` | The Android test is as it was before |
| The Universal Links script read `.env` more strictly than the site | Same rules as `core/bootstrap.php` |

### Tracking engine

| Finding | Change |
|---|---|
| After the family's tracking was switched off and on again, sharing came back only at the next cold start | The app resumes sharing when it is opened (`appOpened`, Android `onResume`), and re-reads the policy whenever the map is shown (Android `refreshVisibleTrackingPolicy`) |
| A launch before the first unlock after a restart was taken for a first launch: the session was cached as signed out for the life of the process and the queue stayed closed | A locked Keychain is "not an answer": nothing is cleared, written or cached; the queue reopens; sharing is retried when the phone is unlocked |
| Family zones registered with iOS were removed at every launch, before the server had listed them again | Zones are left alone until the list has loaded in this process |
| One-off position requests cancelled each other: a check-in or zone probe during a Wake made the Wake answer `no_fix` | Requests wait side by side; each gets its own answer |
| With While Using, a background launch still "started" the engine: Wake waited 25 s for nothing and live sessions were joined without a position | Sharing waits until the app is opened, so Wake and live start answer `open_required` as designed. The running stream is also never restarted in the background with While Using, which would have ended sharing silently |
| Live sessions uploaded about twice as often as the server asked | Live fixes are kept a sample apart (`liveSampleGate`) |
| Background time limits could be overrun (push handler up to about 57 s, refresh task after expiry) | The push handler answers by 25 s; the refresh task ends at expiry; a live-start push that is not for this phone holds no time |
| The explanation for declining Always said location is shared "while you use the app" | Now: "sharing stops when the app is closed and starts again when you open it" |
| The check-in fallback could queue a fix under a newer consent; `stop()` left iOS's relaunch services registered when the engine had never started; a replaced live loop could strand a waiter; the HTTP session was created lazily from several tasks | Each fixed |

### Web shell and push

| Finding | Change |
|---|---|
| The "digits only" checks let one trailing line break through (not exploitable) | `matchesFully` everywhere a value is checked |
| A frame inside a page could cancel the page's location request; the microphone decision looked at the page's origin only | Both now require the main frame (the site has no frames today) |
| A failed export sheet left downloads disabled until relaunch | The sheet's failure is noticed and the export ends |
| A download decided at the response stage was compared with the wrong page | The loaded page is used |

---

## 3. Left as it is, on purpose

- **A first purchase without a family token is refused.** Purchases started outside the app (offer
  codes, promoted purchases, win-back offers) carry no token, and accepting them would let anyone
  claim a guessed transaction id. Do not switch those on in App Store Connect for now.
- **Notifications are not signature-checked.** They are a hint; the state always comes from Apple.
  With the changes above a forged call can only cause one re-check per subscription per 30 seconds.
- **The legal pages name both stores**, also when opened from the purchase screen. Legal documents
  may.
- **The Google Play hourly job** has the same two-hour gap. It is in production and was not touched.
- **`start-from-native.php` has no CSRF token** (the apps send none). Only the family owner can call
  it and the store must confirm the purchase for that family.
- **The login page has no attempt limit.** Outside this work; worth doing on its own.

---

## 4. Only a real iPhone can show

These are in `05-TEST-CHECKLIST.md` under "Phase 9 — After the review". The ones that matter most:

1. **App-Bound Domains** (Phase 8): the bridge, the session copy at launch, a chat download, and
   Home offline. If the session cookie could not be read, the app would treat it as a sign-out.
2. **Restart the phone and do not open the app**: after the first unlock, sharing resumes at the
   next movement (Always).
3. **While Using**: sharing continues with the blue indicator after leaving the app; a Wake while
   the app is closed reports "open the app"; opening the app resumes sharing.
4. **Family tracking Off, then On**: each iPhone resumes when its app is opened, without a new
   disclosure.
5. **Zones**: an arrival or departure alert still comes after the app was ended and relaunched.
6. **A Wake while the phone is still** is answered with a position, not "no fix".
7. **Sandbox**: buy for one family, let it lapse, buy again for a second family with the same Apple
   Account; the plan moves.
8. Firebase accepts both push shapes: the `validate_only` send in `03-SERVER-CHANGES.md` (B2),
   before merging to `main`.
