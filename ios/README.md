# Relatives for iPhone

This folder holds the iOS app and its plan. Phases 1 (the web shell), 2 (the page bridge) and 4
(push notifications) are in place; Phases 5 (location sharing, also in the background) and 6
(Wake and family live) wait for their phone tests. Phase 3 is the TestFlight upload you do in
Xcode. See
[PLAN.md](PLAN.md) for the phases still to come.

| File | What it is |
|---|---|
| [PLAN.md](PLAN.md) | The order of work, phase by phase, with what "done" means for each |
| [docs/01-ANDROID-PARITY.md](docs/01-ANDROID-PARITY.md) | Every behaviour of the Android app and the iOS answer to it |
| [docs/02-ARCHITECTURE.md](docs/02-ARCHITECTURE.md) | Xcode settings, the file tree, and the design of each part |
| [docs/03-SERVER-CHANGES.md](docs/03-SERVER-CHANGES.md) | The PHP, SQL and page changes iOS needs, with file and line |
| [docs/04-APP-STORE.md](docs/04-APP-STORE.md) | Apple accounts, keys, listing, privacy answers and review |
| [docs/05-TEST-CHECKLIST.md](docs/05-TEST-CHECKLIST.md) | What to test in each phase |
| [docs/06-TESTFLIGHT.md](docs/06-TESTFLIGHT.md) | Archiving, uploading and installing a TestFlight build |

## Open and run

You need a Mac with the current Xcode (see the App Store file, section 1).

1. Pull the branch and open `ios/Relatives.xcodeproj`.
2. Select the **Relatives** project in the navigator. For the **Relatives** target, then for the
   **RelativesTests** target: Signing & Capabilities → Team → your team. The simulator runs
   without a team; a real iPhone needs one. Xcode writes your Team ID into
   `project.pbxproj`. It is not a secret; commit it.
3. The first time, Xcode downloads the Firebase package (a few minutes). Choose an iPhone
   simulator (or your iPhone) in the toolbar and press **Run** (⌘R). The app opens the Relatives
   login page. Push needs `GoogleService-Info.plist` in `ios/Relatives/` (PLAN.md, Phase 4); the
   app runs without it.
4. **Product → Test** (⌘U) runs the unit tests in `RelativesTests`.
5. If the build fails, copy the error from the Issue navigator (⌘5) exactly as Xcode shows it.
   The same build runs on GitHub for every push (Actions → "iOS build and tests"); check that it
   is green for the commit you pulled.

To put a build on your phone through TestFlight, follow [docs/06-TESTFLIGHT.md](docs/06-TESTFLIGHT.md).

On a real iPhone, the first run asks you to trust the developer: Settings → General → VPN &
Device Management → your Apple ID → Trust.

To inspect the pages inside the app (debug builds only): on the Mac, Safari → Settings →
Advanced → "Show features for web developers"; then Safari → Develop → your iPhone or simulator →
the Relatives page.

## What is here

```
ios/
├── Relatives.xcodeproj/        project, shared scheme
├── Relatives/
│   ├── App/                    AppDelegate, SceneDelegate, AppEnvironment, AppServices
│   ├── Web/                    the web view screen, navigation rules, cookie sync, downloads,
│   │                           status bar colour, offline screen
│   ├── Bridge/                 window.RelativesNative / window.TrackingBridge, page location
│   ├── Tracking/               sharing engine, location provider, permissions, battery, Core
│   │                           Motion, zone monitor, background work, sharing rules (policy,
│   │                           motion, clock, live lease, zones), upload queue and sender
│   ├── Push/                   Firebase registration, alert rules, taps and Mark as read,
│   │                           receipts, notification permission
│   ├── Storage/                Keychain (session, installation id), preferences, fingerprint
│   ├── Network/                API client without cookie jar or redirects, network monitor
│   ├── Resources/              assets (icon, colours), strings, privacy manifest
│   ├── Relatives.entitlements  push (aps-environment)
│   ├── GoogleService-Info.plist   you add it from the Firebase console (Phase 4)
│   └── Info.plist
├── RelativesTests/             unit tests for the URL, policy, cookie, file-name, bridge, push and
│                               tracking rules (the tracking ones are ported from the Android tests)
└── tools/check-bridge-script.py   checks the embedded bridge script against the Android one
```

The project uses Xcode's synchronized folders: a Swift file added inside `Relatives/` or
`RelativesTests/` becomes part of its target without editing the project file.

## Where the facts come from

- The Android app and the server were read at commit `54ba652` on `main` (Android 1.9.6). File and
  line references point there.
- Apple's and Firebase's rules were checked against their own documentation on 29 November 2026.
  They change; re-check anything that matters before you rely on it.
- The Swift code is written without a Mac. Every push that touches `ios/` is compiled and
  unit-tested on a GitHub macOS runner (repository → Actions → "iOS build and tests"); a green run
  means it builds. Behaviour on a device still needs the test checklist: points that need a phone
  to settle are marked "to confirm" or "measure".

`App Files/APP_ANALYSIS_AND_IOS_GUIDE.md` is an older iOS note. It describes an earlier Android app
(notification polling, a different service and user agent) and is replaced by this folder.

## Rules for this folder

1. **It must never be served by the website.** A push to `main` copies the repository to the web
   server. `ios/.htaccess` and the root `.htaccess` block this folder, the same way `App Files` is
   blocked. Better still, exclude it from the copy: add `--exclude='/ios/'` to the `rsync` in
   `.github/workflows/main.yml`.
2. **No keys in Git.** `.p8` files, certificates and provisioning profiles are ignored by
   `ios/.gitignore`. The server-side Apple key lives above `public_html`.
3. **`Relatives/Bridge/BridgeScripts.swift` embeds a copy** of
   `App Files/app/src/main/assets/tracking-bridge.js`. Change both together or neither, then run
   `python3 ios/tools/check-bridge-script.py` from the repository root.
4. **Page scripts are Swift string literals, not `.js` files**, so Xcode always puts them in the
   app. Test a changed script under Node before embedding it.
5. **Server before app.** Each app phase names the server group it needs. Deploy that group first,
   as the Android release notes do.
