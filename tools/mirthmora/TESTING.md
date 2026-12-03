# Testing

Install dependencies with `npm ci`. For an initial browser setup run `npx playwright install chromium` if compatible Chromium is unavailable.

- `npm run typecheck` and `npm test` exercise the rules and local persistence in isolation.
- `npm run validate:levels` checks authored data, prepared seeds, and stable IDs.
- `npm run simulate -- --runs 10000 --verify-content` proves booster-free wins across the campaign and replay catalog, then exercises repeatable strategies and captures diagnostic seeds.
- `MIRTHMORA_RELATIVES=1 npm run test:e2e` exercises the deployed route, touch, keyboard, the editor, interrupted saves, and offline recovery, including Endless Trail. The suite uses the Canvas fallback for consistent software-rendered results. Set `MIRTHMORA_TEST_WEBGL=1` and use one worker to exercise WebGL.
- `MIRTHMORA_RELATIVES=1 MIRTHMORA_FULL_CAMPAIGN=1 npm run test:e2e -- tests/e2e/full-campaign.e2e.ts` replays all 90 campaign levels offline and checks the nine restorations, rewards, and Expedition unlock.
- `MIRTHMORA_RELATIVES=1 npm run build && npm run verify:build` checks the static payload for the Family Arcade route.

## Ultra automated verification

- 60 Vitest tests passed. The seeded solver proved booster-free wins on all 264 configured boards and the stress run verified 10,000 seeded resolutions. The longest cascade contained 11 waves.
- The 16 focused Chromium tests passed. A separate software WebGL check verified both new live maps and confirmed that the expanded scenery loads when a map opens and is available offline after that visit.
- The scoped offline campaign replay completed all 90 levels and nine restorations, checked the rewards and unlocks, and reopened the restored worlds after reload.
- The compressed core offline payload measured 3.54 MiB against an 8 MiB budget. The build staged a scoped service worker and the HTML shell for the Relatives route.

## Human release checks

Moderate ten first-time play sessions. At least eight players should make a match within 20 seconds unaided and explain the goal. At least eight should predict the direction their first Realm Shift applies. Complete each new campaign level without boosters or extra moves and review retries and remaining moves.

Measure ten-minute Relatives sessions on a Galaxy A54 and iPhone SE (3rd generation). Record FPS, frame times, touch feedback, one-wave turn latency, safe areas, and audio interruptions. Target 60 FPS, touch feedback p95 within 50 ms, and one-wave turns p95 within 500 ms. Verify a readable 30 FPS mode and six distinguishable gem silhouettes at 320 CSS pixels. Verify the Family Arcade card, signed-in launch, and scoped offline update on each deployed stage.
