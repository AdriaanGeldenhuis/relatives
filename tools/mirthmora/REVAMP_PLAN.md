# MIRTHMORA revamp plan: smooth, readable specials, and moves that feel good

Status: decisions made (see section 8). Phase 1 is live (2026-12-04). Phases 2 and 3 are built on the working branch `claude/amazing-darwin-ddwv55`; they go live only after the maintainer has played them on a phone.

## 1. What is wrong today (measured, not guessed)

Measured on a local build in Chromium, emulating a Pixel 7 (412 × 915 CSS px, DPR 2.625).

| # | Problem | Evidence in code / measurement |
|---|---------|--------------------------------|
| 1 | **Special gems are unreadable.** A special is drawn as a normal gem with a 40 px badge stuck in its top-right corner. That badge is the "small icon above the block" in the report. Nothing shows that it clears a line or explodes. | `board/Scene.ts` `addTile()`: icon at offset (15, -14), size 40, on a 68 px gem. |
| 2 | **Specials fire too fast to see.** The line-clear (Lightning) effect lasts 108 ms, about 6 frames, and only 69 ms in long cascades. The bomb lasts 178 ms. The engine already clears lines and blasts areas, but the player never sees it happen. | `Scene.ts` `cast()` → `spellDuration()`; `duration(…, true)` × 0.64 when cascade ≥ 3. |
| 3 | **You cannot fire a special yourself.** Swapping a special with a plain gem is rejected unless it also makes a match. That feels broken. | `core/BoardEngine.ts` `swap()`: accepted only if `free \|\| combo \|\| matched`; `comboFor()` returns nothing for special + plain gem, except Rainbow. |
| 4 | **The board is blurry.** The canvas is 576 × 576 and stretched to about 990 real pixels, so every gem is upscaled 1.7×. | `board/index.ts`: `width = cols * CELL`, CSS `width: 100% !important`. Measured canvas 576×576, shown at 377 CSS px × DPR 2.625. |
| 5 | **Moves feel stiff, not smooth.** Each step is short (swap 103 ms, clear 113 ms, refill 126 ms) but they run strictly one after another. Cleared cells sit empty, then new gems fade in from one cell away instead of falling in from the top. Nothing accelerates, nothing bounces when it lands, and every column moves at the same moment. | `Scene.ts` `MOTION`, `playFall()`, `playRefill()`. A move locked the board for 0.9–1.6 s on level 1. |
| 6 | **The board gets less than half the screen.** On level 2, about 410 px of title, level bar, two goal cards and Lumi's text sit above the board. The Realm Shift bar and the site's bottom menu sit below it. | Board top at y = 350–410 CSS px of 915. |
| 7 | **Rewards feel small.** "+250" is 20 px text, cascade words ("MAGICAL!") are small, and each cleared gem gives about 7 small sparks. | `Scene.ts` `playClear()`, `effects.ts`. |

What is good and stays: the deterministic engine (60 tests, 264 boards proven winnable without boosters), 90 levels, three worlds, offline saves, and the sharp 192 px gem art.

## 2. Goal

- Within the first 60 seconds, a new player makes an Arrow, fires it, watches the whole row break, and wants one more level.
- Every move feels instant and bouncy at 60 fps on a mid-range Android phone (Galaxy A series).
- Anyone can tell an Arrow from a Bomb without reading anything.

## 3. Phase 1: smooth (presentation only, no rule changes)

1. **Sharp board.** Render the Phaser canvas at the device pixel ratio (capped at 2.5, or 1.5 on low quality) and zoom the camera so game coordinates stay the same. Repaint the special and obstacle textures at 256 px.
2. **New motion system** (`board/Scene.ts`, `board/effects.ts`):
   - Swap: about 140 ms with a slight overshoot. An invalid swap wobbles back.
   - Clear: each gem pops (grows to 115 %, flashes white, shrinks to nothing) and throws shards in its own colour.
   - Gravity: gems accelerate as they fall, squash and bounce a little when they land, and each column starts 15–20 ms after the one before. New gems appear above the board and fall in through a mask, instead of fading in mid-board.
   - Overlap: the fall starts while the clear finishes, so the board never sits still with holes.
   - Targets: a simple move unlocks within 500 ms and a 3-wave cascade within 1.4 s. No animation shorter than 90 ms, so the eye can follow.
3. **Input feel.** While you drag, the gem follows your finger (drag preview) and snaps back if you let go early. The selected gem pulses gently.
4. **Performance guard.** Limit sparks by quality setting, skip redraws when idle, and check the cost of the blurred fixed top bar during play. Add a `?fps=1` overlay so frame rate can be checked on a real phone.
5. **Board-first game screen** (`ui/screens.ts`, `ui/style.css`):
   - One compact top bar: Pause · moves left as a big number · goals as icon chips with counters · score with a 3-star ring.
   - Hide the site's bottom menu and the big level title while playing. The level name shows for about 1.5 s as an intro banner.
   - Lumi's tutorial text becomes a speech bubble over the board that points at the gems and hides itself.
   - Realm Shift becomes a round charge button next to the boosters.
   - On phones the board uses the full screen width (at most 24 px of side padding). The top bar stays at the top and the controls stay at the bottom; the board and Lumi's bubble sit centred in the space between, so tall phones have no detached empty band. The whole game screen fits without scrolling at 320 × 568, 360 × 640, 390 × 844 and 412 × 915. (A square 8 × 8 board on a 412 × 915 screen can never fill 60 % of the height, so the earlier 60 % target was wrong.)

## 4. Phase 2: specials you can read and love

Internal IDs stay the same (`lightning-row`, `lightning-column`, `bomb`, `butterfly`, `rainbow`), so saves and level files stay valid. Only the looks, names and effects change.

| How you make it | New name | How it looks on the board | What it does (engine, unchanged) |
|-----------------|----------|---------------------------|----------------------------------|
| 4 in a line | **Arrow** | The gem with a big glowing double arrow ⟷ or ↕ across it, gently pulsing | Clears its whole row or column, in the direction of the arrow |
| T or L shape | **Bomb** | A round bomb in the gem's colour with a lit, sparking fuse; it wobbles | Blows up a 5 × 5 area |
| 2 × 2 square | **Butterfly** | The gem with flapping wings | Flies to the most useful goal tile |
| 5 in a line | **Rainbow Orb** | A spinning rainbow orb filling the cell | Removes every gem of one colour |

**Firing effects (each at least 350 ms, so you see it):**

- Arrow: two arrows shoot out both ways along the line, and gems shatter one after another as an arrow passes (about 25 ms per cell). The line glows and the screen shakes lightly.
- Bomb: the fuse burns for about 120 ms, then a flash, a shockwave ring and gems blown outward, with camera shake, a strong vibration and a boom.
- Butterfly: flies in an arc to its target, leaving a trail, then sparkles on hit.
- Rainbow Orb: lifts, sends beams to every gem of that colour, and they pop in sequence.
- Combos (already in the engine) each get a big moment: Arrow + Arrow is a giant cross. Arrow + Bomb fires 3-wide arrows. Bomb + Bomb is a 7 × 7 blast. Rainbow + Arrow turns every gem of a colour into an Arrow and fires them one by one. Rainbow + Rainbow wipes the board in slow motion.

**Creation moment.** When you make a special, the matched gems slide into its cell, it spins in with a flash, and a label ("ARROW!", "BOMB!") appears. This teaches the rule without extra text.

**Rule change (needs approval): swipe a special to fire it.** Swiping a special in any direction fires it and counts as a move, even when it makes no match. In `BoardEngine.swap()`, accept any swap that involves a special and start the cascade with that special's effect. Add unit tests, then rerun the simulator: levels can only get easier, never impossible.

**Teaching.** How to Play becomes one animated mini-board card per special. The first time each special appears, Lumi says, for example, "Swipe the Arrow to break the whole row!"

## 5. Phase 3: reasons to keep playing

1. **Finale.** When you win with moves left, each remaining move launches an Arrow onto the board and fires it: a big score rush and more stars. It uses the seeded RNG, so results stay deterministic. Recheck the star thresholds with the simulator.
2. **Combo meter and praise.** Show a cascade counter (×2, ×3 …) that rises in pitch, with big English words in the centre of the board ("Great!", "Awesome!", "Unstoppable!").
3. **Feedback budget.** A 40 ms pause on big combos, screen shake that scales with the blast, and a vibration pattern for each special. Check that vibration works inside the Relatives Android WebView shell.
4. **Level start.** Gems drop onto the board as a cascade, with a short goal banner ("Collect 9 Ruby Hearts").
5. **Near miss on defeat.** "Only 2 hearts to go!", plus the existing +5 moves offer for 150 Gold.
6. **Retune levels 1–10** (keeping their IDs): level 1 makes an Arrow within 2 moves, level 2 a Bomb, and level 4 the first combo. Rerun level validation and the simulator, regenerate `tools/level-winning-replays.json`, and check that saved in-progress runs of changed levels are handled.
7. **Balance after swipe-to-fire** (found while building Phase 2). Authored specials now chain on one swipe, so forest-09, forest-23, frozen-44, frozen-46 and frozen-51 can be won in 1 swap, and frozen-40, forest-05 and ocean-87 in 2. A few boards got harder for the simulator's bots, most of all trail-v1-iceglass-ravine (firing the lone Bomb looks better one move ahead than the Arrow + Bomb combo that wins). Retune these with the levels above.
8. **Sound.** Replace the thin tones for Arrow and Bomb with layered generated sounds (a whoosh and crack; a boom with deep bass). The sounds are still generated in code, so no licensing issues.

## 6. Phase 4 (optional): family play, needs a database

- A family leaderboard per level and a weekly "Family Cup", for example "Ouma beat your score on Level 12: 18 400".
- A push notification when someone beats your score, using the same path as the Who Did That? round notifications.
- Server: `games/mirthmora/api/score.php` (POST, CSRF, session auth, rate limit), `games/mirthmora/api/leaderboard.php` (GET), and `migrations/mirthmora-scores-v1.sql`, following the existing Rumblejack scores pattern.
- Trust limit: the PHP server cannot replay the TypeScript engine, so scores can only get plausibility checks (score ≤ the simulator's maximum for that level). That is acceptable for a family-only board, but it is not cheat-proof.

## 7. Release and checks for each phase

Work on a branch. Before a phase is offered for merge to `main`, which deploys live:

- [ ] `npm run typecheck`
- [ ] `npm test` (engine and storage)
- [ ] `npm run validate:levels`
- [ ] `npm run simulate -- --runs 10000 --verify-content`
- [ ] `MIRTHMORA_RELATIVES=1 npm run test:e2e` (update selectors for the new HUD)
- [ ] `MIRTHMORA_RELATIVES=1 npm run build && npm run verify:build` (payload budget of 8 MiB)
- [ ] Screenshots at 320 × 568, 390 × 844 and 412 × 915
- [ ] The maintainer plays it on their own phone with `?fps=1`

Acceptance targets:

- 60 fps during a 3-wave cascade on a Galaxy A series phone.
- A simple move unlocks within 500 ms.
- On phones the board uses the full width, sits centred between the top bar and the controls, and the game screen needs no scrolling at 320 × 568.
- Existing saves load and continue on every level.

## 8. Maintainer decisions (2026-12-03)

1. Swiping a special into any neighbour fires it and uses one move: **approved**, built in Phase 2.
2. Praise words: **English only**, no language setting. (Phase 3's Afrikaans option is dropped.)
3. Family leaderboard (Phase 4): **not now**; decide later.
4. First release: **Phase 1 only**. Phase 2 (Arrows and Bombs) follows as the next release.
5. Deployment: work on the branch `claude/amazing-darwin-ddwv55`. It is merged to `main` (live) only after the maintainer has played it on a phone and said so.

## 9. Maintainer decisions (2026-12-04)

1. **No level may get easier** than on the live Phase 1 build (commit 19985a9), on any board in any mode. Swipe-to-fire and chain reactions stay; the difficulty comes back by retuning level data (moves, targets, specials placed on the board), measured per board against 19985a9: the bots' win rate and moves left, the shortest win, the stars and the mastery goals.
2. **Phase 3 is approved** and is built together with Phase 2 on the working branch. The finale's extra score must not make stars or score mastery easier: star thresholds and score targets are raised to match.
Design choice (for the maintainer to confirm while playing): the Finale converts at most 12 gems into Arrows and fires them in one big wave; the snapshot keeps the moves the player had left, so "finish with N moves left" mastery is unchanged.

### Balance result on the working branch (measured 2026-12-04 with `npm run difficulty`)
Bots played every board on both builds (48 random, 12 greedy and 10 lookahead runs each); the live build is 19985a9. Per mode, nothing is easier on average:

| mode | win % live → now | moves left on wins | 2★ share of wins | 3★ share of wins | mastery runs |
|---|---|---|---|---|---|
| campaign (90) | 67.2 → 65.2 | 10.45 → 9.42 | 93.9 → 92.5 | 74.8 → 71.2 | 50.5 → 44.3 |
| daily (60) | 84.7 → 79.1 | 11.97 → 7.10 | 98.1 → 91.8 | 69.0 → 46.0 | - |
| expeditions (72) | 83.9 → 79.1 | 11.64 → 6.92 | 96.1 → 87.0 | 68.9 → 45.5 | - |
| trail (42) | 72.8 → 71.2 | 6.95 → 6.48 | 95.0 → 93.9 | 65.7 → 57.5 | - |

Board by board, 180 of 264 boards pass every check. Still open, for the maintainer to judge while playing:
- 12 campaign boards (forest-08, 22, 23, 25, 28, 30; frozen-34, 35, 38, 55; ocean-65, 79) and 8 Trail boards are easier to win for the smarter bots; cutting moves far enough to fix that makes them much harder for casual players first.
- Daily and expedition boards share star thresholds across variants with different seeds, so some variants are easier on stars and others harder; on the whole these modes are now harder than live.
- Level 1 keeps the live build's 100% win rate (12 moves, 11 Ruby Hearts); a player who follows Lumi finishes it faster than before because the lesson now makes an Arrow.
- Where the live build's fast players never earned stars (efficient play scored low before the finale), star thresholds match the live build's share of stars across all players instead of per player style, with 2 stars at most 85% of 3 stars: forest-04, 05, 21, 23, 28, 29. Elsewhere stars match per player style.
- A level won on the live build but not yet collected (the app closed during the win animation) is rated with the new thresholds when it reopens; the finale bonus it never had can cost it a star.

## 10. Stormspire Heights: world 4, levels 91 to 120 (2026-12-04)
The maintainer asked for more boards and a wilder game. A fourth world follows the Ocean: 30 new campaign boards in six chapters (Thunder Steps, Cloudbreak, Gale Gardens, Lightning Forge, Skyfall, Heart of the Storm). It adds no rules and no save fields, so RULES_VERSION and the save schema are unchanged; players who had finished level 90 now find level 91 open.
- Wild comes from content: fourteen board shapes (diamond, ring, hourglass, heart, islands, frame and more, some flipped or turned), Arrows, Bombs and Rainbow Orbs already on the board at the start, up to four Realm Shift directions, and gravity that falls down, up, left or right.
- Landmarks: Thunder Bell (level 95), Gale Garden (105) and Stormspire (120), costing 3, 7 and 15 stars like the other worlds.
- Difficulty (bots, 48 random, 12 greedy, 10 lookahead runs per board; see `npm run difficulty`): all 30 boards are won by the lookahead bot at 90 to 100% and by the greedy bot at 67 to 100% (delivery board Sidewinder is the exception: 8%). Random play wins 0 to 70%, below the Ocean average of 36% for most boards. Star thresholds are the 25th and 62nd percentile of winning scores, which already include the finale. Mastery goals were picked so that 5 to 40% of the greedy and lookahead wins reach them.
- Art: the world map and the six restoration scenes are generated in code as placeholders (flat shapes, glow and lightning). Replace `public/art/stormspire.webp` and `public/art/restoration/stormspire-{1,2,3}-{dormant,lit}.webp` with painted art at 1280x853 and 506x506 when it exists; nothing else changes.
- Not done: no tutorial text on level 91, and the 3D map scenery reuses the snowfield island with warm light.
