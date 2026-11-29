# Relatives for iPhone

This folder holds the iOS app. Today it holds only the plan; the Xcode project is created in
Phase 1.

Start with [PLAN.md](PLAN.md).

| File | What it is |
|---|---|
| [PLAN.md](PLAN.md) | The order of work, phase by phase, with what "done" means for each |
| [docs/01-ANDROID-PARITY.md](docs/01-ANDROID-PARITY.md) | Every behaviour of the Android app and the iOS answer to it |
| [docs/02-ARCHITECTURE.md](docs/02-ARCHITECTURE.md) | Xcode settings, the file tree, and the design of each part |
| [docs/03-SERVER-CHANGES.md](docs/03-SERVER-CHANGES.md) | The PHP, SQL and page changes iOS needs, with file and line |
| [docs/04-APP-STORE.md](docs/04-APP-STORE.md) | Apple accounts, keys, listing, privacy answers and review |
| [docs/05-TEST-CHECKLIST.md](docs/05-TEST-CHECKLIST.md) | What to test in each phase |

## Where the facts come from

- The Android app and the server were read at commit `54ba652` on `main` (Android 1.9.6). File and
  line references point there.
- Apple's and Firebase's rules were checked against their own documentation on 29 November 2026.
  They change; re-check anything that matters before you rely on it.
- Nothing here has been compiled or run on an iPhone yet. Points that need a device to settle are
  marked "to confirm" or "measure", and each has a line in the test checklist.

`App Files/APP_ANALYSIS_AND_IOS_GUIDE.md` is an older iOS note. It describes an earlier Android app
(notification polling, a different service and user agent) and is replaced by this folder.

## Rules for this folder

1. **It must never be served by the website.** A push to `main` copies the repository to the web
   server. `ios/.htaccess` and the root `.htaccess` block this folder, the same way `App Files` is
   blocked. Better still, exclude it from the copy: add `--exclude='/ios/'` to the `rsync` in
   `.github/workflows/main.yml`.
2. **No keys in Git.** `.p8` files, certificates and provisioning profiles are ignored by
   `ios/.gitignore`. The server-side Apple key lives above `public_html`.
3. **`Relatives/Resources/tracking-bridge.js` is a copy** of
   `App Files/app/src/main/assets/tracking-bridge.js`. Change both together or neither.
4. **Scripts here are checked by the deploy workflow.** It runs `node --check` on every tracked
   `.js` file, so the bundled scripts must be plain valid JavaScript.
5. **Server before app.** Each app phase names the server group it needs. Deploy that group first,
   as the Android release notes do.
