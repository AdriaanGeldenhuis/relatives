# MIRTHMORA

*Match. Unleash. Transform.*

## Relatives Family Arcade

Relatives serves the game at `/games/mirthmora/`. Its PHP entry uses the existing Relatives session. Saves stay on the device, and the scoped service worker allows offline play after a signed-in visit.

From `tools/mirthmora`, run `npm ci`, `MIRTHMORA_RELATIVES=1 npm run build`, and `node tools/stage-relatives.mjs ../../games/mirthmora` to prepare the game for a local PHP server. The Relatives deploy workflow builds and stages it automatically on `main`.

MIRTHMORA is a mobile-first match-3 adventure. Chain special gems, turn gravity with Realm Shift, and spend earned Stars to restore nine landmarks across Enchanted Forest, Frozen Kingdom, and Ocean of Secrets.

## Getting started

Use Node.js 22 or later and npm. Install dependencies with `npm ci` and start the local game with `npm run dev`. Vite serves the game on port 3000.

Choose **Play Adventure** and swipe or tap two adjacent gems. With a keyboard, move between cells with the arrow keys and select with Enter. **Hint** previews a useful move and **How to Play** explains specials and Realm Shift. The first landmark opens after level 3. Endless Trail opens after level 10, free gravity selection begins at level 16, and Expeditions and Frozen Kingdom open after level 30. Ocean of Secrets follows Frozen Kingdom after level 60. Find the level editor under **Settings** in the development build.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check application, engine, tools, and tests |
| `npm test` | Run Vitest |
| `npm run test:e2e` | Run Playwright browser tests |
| `npm run validate:levels` | Check level and pack definitions |
| `npm run simulate` | Run the deterministic gameplay simulator |
| `npm run build` | Build the static app and offline manifest into `dist/` |
| `npm run verify:build` | Check the size and contents of the production build |
| `npm run preview` | Serve the production build locally |
| `npm run native:sync` | Build and sync the Android and iOS assets |

For static deployment, run `npm run build` and serve `dist/` over HTTPS. Installable offline play uses the production service worker. Allow the first online load to finish before going offline. The browser's site data is the local player save. See [Architecture](ARCHITECTURE.md) and [Testing](TESTING.md) for development details.

Run `npm run native:sync`, then use `npx cap open android` in Android Studio or `npx cap open ios` on a Mac with Xcode. The Android project uses Android SDK 36. Native packages bundle their offline assets. Signing and store submission use the platform SDKs and developer credentials.
