# Testing

Install dependencies with `npm ci`. For an initial browser setup run `npx playwright install chromium` if compatible Chromium is unavailable.

- `npm run typecheck` and `npm test` exercise the rules and local persistence in isolation.
- `npm run validate:levels` checks authored data, prepared seeds, and stable IDs.
- `npm run simulate -- --runs 10000 --verify-content` proves booster-free wins across the campaign and replay catalog, then exercises repeatable strategies and captures diagnostic seeds.
- `npm run test:e2e` exercises touch, keyboard, recovery, rewards, navigation, the editor, and offline behavior in Chromium. It uses the Canvas fallback for consistent software-rendered CI runs. Use `MIRTHMORA_TEST_WEBGL=1 npm run test:e2e -- --workers=1` for the WebGL path.
- `MIRTHMORA_FULL_CAMPAIGN=1 npm run test:e2e -- tests/e2e/full-campaign.e2e.ts` plays all 30 levels using the recorded solution traces and verifies all three restorations and the Expedition unlock in the browser.
- `npm run build && npm run verify:build` checks the deployable static payload.

## Launch build verification

- 52 Vitest tests and 9 Chromium tests passed, including the complete offline campaign, three restorations, and the Expedition unlock.
- Seeded verification proved booster-free wins on all 162 configured boards. The 10,000-resolution stress run reached a longest cascade of 11 waves.
- A separate WebGL browser check verified a playable board and the live forest. Offline checks also finished a three-board Expedition and replayed a daily without duplicating its Gold reward.
- The compressed offline payload measured 1.33 MiB against an 8 MiB budget. The Android and iOS copies of the entry page and service worker matched the web build after Capacitor sync.

## Release checks on physical devices

A human release pass includes a booster-free completion of each level, watching new players learn Realm Shift, and evaluation of six gem silhouettes in grayscale at 320 CSS pixels. Measure 10-minute play sessions on a Galaxy A54 and iPhone SE (3rd generation). Record FPS, frame-time distribution, touch-feedback latency, safe areas, and interruptions. Targets are 60 FPS on A54, at least 95% of gameplay frames at or below 20 ms, touch feedback p95 at or below 50 ms, and a readable 30 FPS graphics mode.

Moderated playtesting, physical-device measurements, and signed native builds remain open release checks.
