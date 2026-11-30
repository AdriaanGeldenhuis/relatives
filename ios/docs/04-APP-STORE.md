# App Store: accounts, keys, listing, privacy and review

Everything that happens outside Xcode and outside the code.

The rules quoted here were read from Apple's pages on 29 November 2026 (Review Guidelines dated
16 October 2026). Apple changes them often; where a step differs from what you see, trust Apple's
current page.

---

## 1. What you need

### Mac and Xcode

| Item | Requirement |
|---|---|
| Mac | Apple silicon. Xcode 27 does not install on Intel Macs |
| macOS | 26.6 (Tahoe) or later for Xcode 27 |
| Xcode | 27.2 is current. Uploads must be built with Xcode 26 or later today. From April 2027 they must be built with the iOS 27 SDK |
| iPhone | iOS 17 or later; two phones from Phase 6 |

### Apple Developer Program

- 99 USD a year, charged in local currency.
- **Individual:** sells under your own legal name. Quick to set up.
- **Organisation:** sells under the company name. Needs a registered legal entity, a D-U-N-S
  number, an email address on the company domain and a website. Takes longer.
- Guideline 5.1.1(ix) says apps that "require sensitive user information should be submitted by a
  legal entity … and not by an individual developer". Apple does not say whether it applies this
  to family location sharing. If Relatives is run by a company, enrol as that company and the
  question never comes up.

### Accounts, IDs and keys

| Item | Where it comes from | Where it goes | Secret? |
|---|---|---|---|
| Team ID | Developer account → Membership details | Firebase (with the APNs key); `apple-app-site-association` | No |
| App ID `za.co.relatives.app` | Certificates, Identifiers & Profiles → Identifiers. Enable Push Notifications and Associated Domains; In-App Purchase is on by default | Xcode target | No |
| APNs key (`.p8`) + Key ID | Certificates, Identifiers & Profiles → Keys | Firebase console → Project settings → Cloud Messaging → APNs authentication key | **Yes** |
| In-App Purchase key (`.p8`) + Key ID + Issuer ID | App Store Connect → Users and Access → Integrations → In-App Purchase | Server: file above `public_html`; ids in `.env` (`APPLE_KEY_ID`, `APPLE_ISSUER_ID`, `APPLE_PRIVATE_KEY_PATH`) | **Yes** |
| `GoogleService-Info.plist` | Firebase console → project `relatives-6f029` → Add app → iOS | `ios/Relatives/` | No. It holds identifiers, not secrets; the Android `google-services.json` is already in the repository on the same terms |
| Sandbox tester Apple IDs | App Store Connect → Users and Access → Sandbox | Test iPhones | Keep private |
| Review demo account | A Relatives account you create | Review notes | Keep private |

Each `.p8` file can be downloaded once. Store both in your password manager. Never commit them;
`ios/.gitignore` ignores `*.p8`. A new APNs key is created for the sandbox environment, for
production, or for both. Debug builds from Xcode use the sandbox; TestFlight and the App Store use
production. Create one key for both, or upload one of each to Firebase.

---

## 2. App Store Connect setup

### Agreements first
- The Account Holder signs the Paid Apps Agreement, then enters banking and tax details. Every
  developer completes a US tax form, wherever they live.
- Until that agreement is active, products do not load and purchases do not work in review.
- Consider the App Store Small Business Program, which lowers Apple's commission for developers
  under its revenue limit. Enrol before the first sale.

### App record
- Create it before the first upload: platform iOS, bundle id `za.co.relatives.app`, SKU
  `relatives-ios`, primary language English.
- App names are unique on the App Store. If "Relatives" is taken, use a longer name such as
  "Relatives: Family Hub" (30 characters at most). The name under the icon on the phone stays
  "Relatives" either way.

### Subscriptions
- One group, **Relatives Plans**.
- Products (same ids as Google Play and the `plans` table). An id may contain letters, numbers,
  hyphens, periods and underscores. Once created in this app it can never be reused, even after
  deleting the product, so type them carefully:

  | Product id | Level | Duration | `plans` price today |
  |---|---|---|---|
  | `relatives.big.monthly` | 1 (highest) | 1 month | R199 |
  | `relatives.family.monthly` | 2 | 1 month | R149 |
  | `relatives.starter.monthly` | 3 | 1 month | R109 |

- Levels let a customer move between plans; Apple handles the proration.
- Pick the nearest Apple price points in ZAR; Apple fills in other countries.
- The plans page in the app (`admin/plans-public.php`) shows prices from the `plans` table. If the
  Apple prices differ, hide the price column for the iOS app or update the table, so the page and
  the purchase screen agree.
- Do not set up offer codes, promoted in-app purchases or win-back offers for now. A purchase
  started outside the app carries no family token, and the server refuses a first purchase without
  one (it could not tell which family paid).
- Leave Family Sharing off, and switch off the newer "multiseat" option (Apple's reference page
  says it is on by default). Access is tied to one Relatives family on the server; one purchase
  covers one family.
- Each product needs a display name, a description, and an App Review screenshot of the purchase
  screen.
- "Your first auto-renewable subscription must be submitted with a new app version." Attach the
  three products to version 1.0.0 before submitting.

### Server notifications
- App → App Information → App Store Server Notifications → set the Production and the Sandbox URL
  to `https://www.relatives.co.za/api/subscription/app-store-notifications.php`, Version 2. (With
  no sandbox URL, Apple sends sandbox events to the production one.)
- Use **Request a Test Notification** to check the endpoint: it must answer 200. Nothing is stored
  for a test, because it names no subscription.

---

## 3. Privacy

### 3.1 Privacy manifest (`Resources/PrivacyInfo.xcprivacy`)

App Store Connect rejects apps that use certain system APIs without declaring why. This app uses
one listed kind for certain: `UserDefaults`, for its own settings (reason `CA92.1`).

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>NSPrivacyTracking</key>
    <false/>
    <key>NSPrivacyTrackingDomains</key>
    <array/>
    <key>NSPrivacyAccessedAPITypes</key>
    <array>
        <dict>
            <key>NSPrivacyAccessedAPIType</key>
            <string>NSPrivacyAccessedAPICategoryUserDefaults</string>
            <key>NSPrivacyAccessedAPITypeReasons</key>
            <array>
                <string>CA92.1</string>
            </array>
        </dict>
    </array>
    <key>NSPrivacyCollectedDataTypes</key>
    <array/>
</dict>
</plist>
```

Add further entries only if the finished code uses these calls:

| If the code calls | Add category | Reason |
|---|---|---|
| `ProcessInfo.systemUptime` or `mach_absolute_time()` | `NSPrivacyAccessedAPICategorySystemBootTime` | `35F9.1` (time elapsed between events in the app) |
| File modification or creation dates | `NSPrivacyAccessedAPICategoryFileTimestamp` | `C617.1` |
| Free disk space | `NSPrivacyAccessedAPICategoryDiskSpace` | `E174.1` |

Phase 8 status: the engine's clock reads `CLOCK_MONOTONIC` (`clock_gettime_nsec_np`), the clock
behind `systemUptime`, so the manifest also declares `NSPrivacyAccessedAPICategorySystemBootTime`
with `35F9.1`. `NSPrivacyCollectedDataTypes` is filled from the table in 3.2 (linked, not
tracking, app functionality). Confirm it together with the App Privacy answers; Xcode has an
editor for this file. Firebase is on Apple's list of SDKs that must carry their own manifest and
signature, and it ships both.

### 3.2 App Privacy answers (the label on the store page)

Draft, taken from what the code does and from the Data safety list in
`docs/ANDROID_PLAY_RELEASE.md`. **Check every row against what the service really stores before
submitting.** Data collected by the pages inside the app counts as collected by the app.

| Data type | Collected | Linked to the user | Used to track across apps | Purpose |
|---|---|---|---|---|
| Precise location | Yes, after opt-in | Yes | No | App functionality |
| Coarse location (weather) | Yes | Yes | No | App functionality |
| Name | Yes | Yes | No | App functionality |
| Email address | Yes | Yes | No | App functionality |
| User ID | Yes | Yes | No | App functionality |
| Device ID (installation id, push token) | Yes | Yes | No | App functionality |
| Photos or videos (chat, notes, profile) | Yes | Yes | No | App functionality |
| Audio (voice notes, voice input) | Yes | Yes | No | App functionality |
| Messages | Yes | Yes | No | App functionality |
| Other user content (notes, lists, calendar) | Yes | Yes | No | App functionality |
| Purchase history (subscription state) | Yes | Yes | No | App functionality |

No advertising, no analytics SDK, no tracking. The App Tracking Transparency prompt is not needed.

Third parties that receive data, to mention in the privacy policy: Firebase (push token), Mapbox
(map requests), the weather provider (coordinates), the AI provider behind the voice assistant
(what the user says or types), the email provider, Apple (purchases).

### 3.3 URLs Apple asks for

| Field | Value |
|---|---|
| Privacy Policy URL | `https://www.relatives.co.za/legal/privacy.php` (after server Group F) |
| Terms of Use | The site's terms page under `/legal/`. Apple requires the link both in the store listing and on the purchase screen |
| Account deletion | In the app: Profile → Delete account (`/legal/delete-account.php`). Apple accepts a direct link to a web page that completes the deletion |
| Support URL | `https://www.relatives.co.za/help/` |

---

## 4. Review

### 4.1 The rules that matter for this app

| Guideline | What it says | How the app meets it |
|---|---|---|
| 4.2 Minimum functionality | "Your app should include features, content, and UI that elevate it beyond a repackaged website." | Native background location sharing, push with actions, in-app purchase, offline screen, permission flows. All named in the review notes with where to find them |
| 3.1.1 In-app purchase | Subscriptions that unlock features in the app "must use in-app purchase" | StoreKit only. `/upgrade` opens the native purchase screen |
| 3.1.1(a) Links out | Outside a short list of storefronts (the US, the EU and a few others) apps "may not include buttons, external links, or other calls to action that direct customers to purchasing mechanisms other than in-app purchase". South Africa is not on the list | No payment link anywhere in the app, including pages shown in the web view. Server Groups A2 and A5 |
| 3.1.3(b) Multiplatform | Purchases made on another platform may be honoured "provided those items are also available as in-app purchases within the app" | A family that subscribed on Android is shown as active; the same plans are sold in the app |
| 2.3.10 Other platforms | App screens and metadata should not name other mobile platforms | Server Group A5, checked with the iOS user agent |
| 2.5.4 Background modes | Background services "only … for their intended purposes" | Location mode is used for location sharing; remote notifications for push |
| 5.1.5 Location | "…notify and obtain consent before collecting, transmitting, or using location data." | The disclosure screen before any system prompt; sharing is off until the member turns it on |
| Licence 3.3.3(F) | For *Always* access, show "a clearly defined justification and user benefit … at the time of the permission" | The explanation screen before the *Always* request, and the purpose string |
| Licence 3.3.3(D) | Apps may not be designed or marketed for stalking | Each member opts in on their own phone, inside their own family, and can stop at any time. Say so in the listing; never market it as a way to track someone secretly |
| 5.1.2(i) | The app "may not require users to enable system functionalities (such as push notifications, location services…) in order to access functionality" | Every permission can be declined and the rest of the app works |
| 2.5.14 | Explicit consent and a clear indication when making a record of user activity | Consent screen; the map shows "sharing" state; the blue system indicator can be switched on if Apple asks (architecture 8.2) |
| 2.5.19 | "Don't include any hidden, dormant, or undocumented features" | No debug screens in release builds; every feature is listed in the notes |
| 5.1.1(v) Account deletion | "If your app supports account creation, you must also offer account deletion within the app." | Profile → Delete account |
| 2.1(a) Demo account | "…include demo account info (and turn on your back-end service!) if your app includes a login."; for subscriptions, "provide a demo account with an expired subscription" | See 4.2 |
| 4.8 Login services | Applies when third-party sign-in is offered | Not offered: email and password only |

Text in quotation marks was read from Apple's pages on the date above. The 2.3.10 and 4.8 rows are
summarised from the guidelines and were not re-read that day; check their current wording before
submitting.

### 4.2 The demo account

Apple wants an account whose subscription has expired, so the reviewer can buy.

- Create a demo family. The review account is its **owner** (only the owner sees the purchase
  screen).
- Let its 3-day trial run out. A family in that state can still view everything, including the
  Tracking map, and the purchase restores editing.
- Add a second member whose phone is sharing its location, so the map is not empty.
- Put the family id in `APPLE_SANDBOX_FAMILY_IDS` on the server. App Review buys in the sandbox.
- Keep the server and that second phone running while the app is in review.

### 4.3 Notes for the reviewer (template)

```
Relatives is a private family app: chat, shared notes and lists, a calendar,
and opt-in location sharing inside one family group.

DEMO ACCOUNT
  Email:    <review account>
  Password: <password>
  The account owns a demo family whose free period has ended, so the
  subscription can be purchased. A second member's phone is sharing its
  location, so the Tracking map shows a position.

NATIVE FEATURES
  The app combines web content with native features:
  - Family location sharing in the background (Core Location).
    Tracking > Enable live location.
  - Push notifications, including a "Mark as read" action, and background
    pushes that ask a sharing phone for a fresh position.
  - Auto-renewable subscriptions with StoreKit. Any "Upgrade" link, or
    Profile > Subscription.
  - Native offline screen, permission flows and file downloads.

BACKGROUND LOCATION
  Members choose to share their position with their own family. It keeps
  updating while the app is closed so the family map stays current.
  Sharing is off until the member turns it on after an in-app explanation.
  It can be stopped at any time on the Tracking screen or under
  Profile > Privacy & Security. Nobody can turn sharing on for another
  person.

SUBSCRIPTIONS
  Three monthly plans in one group. A new family can use the app for 3 days
  without payment details. After that the family owner subscribes in the
  app. Only the family owner sees the purchase screen.

ACCOUNT DELETION
  Profile > Delete account.

VIDEO
  <link: enabling sharing, the app in the background, the position
  updating on a second phone, stopping sharing>
```

If the app is rejected, answer in Resolution Center with specifics and the video before changing
code. A first submission with background location often gets one round of questions.

### 4.4 Listing checklist

- [ ] Name, subtitle (30 characters), description, keywords (100 characters), promotional text
- [ ] Category (Lifestyle or Social Networking; not Kids)
- [ ] Age rating questionnaire, answered for an app with user-to-user messaging and location sharing
- [ ] Screenshots for the largest iPhone size Apple currently asks for: Home, chat, the map with two members, notes or shopping, the purchase screen
- [ ] Screenshots show no Android status bar and no other store's badge
- [ ] App icon 1024 × 1024, no transparency
- [ ] Support URL, Privacy Policy URL, Terms link in the description
- [ ] App Privacy answers (3.2)
- [ ] Export compliance: uses only standard HTTPS encryption
- [ ] Availability: start with South Africa, or all countries. Selling in the EU needs trader details under the Digital Services Act
- [ ] Review notes (4.3), demo account (4.2), video link
- [ ] The three subscriptions attached to the version, each with its review screenshot

---

## 5. TestFlight

| Group | Who | Review | Use |
|---|---|---|---|
| Internal | Up to 100 people with a role on your App Store Connect team | None | Phases 3–8 |
| External | Anyone by email or public link | The first build sent to external testers goes through App Review | Phase 9: the test families |

Purchases in TestFlight always use the sandbox and cost nothing. That is why the server only
honours sandbox purchases for the family ids in `APPLE_SANDBOX_FAMILY_IDS`.

---

## 6. Release and after

- Choose **Manually release this version** so the server is ready when the app goes live.
- Use phased release for updates once there are real users.
- Watch for a week: Xcode → Organizer (crashes, energy, hangs), `push_deliveries` failures for iOS
  tokens, App Store Server Notifications arriving, the reconcile job's output.
- Every update: raise the build number; raise the version when users should notice.
- Before each release, read Apple's "Upcoming requirements" page. The next known change is April
  2027: builds must use the iOS 27 SDK.
