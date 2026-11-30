# First TestFlight build (Phase 3)

How to get the app from Xcode onto your iPhone through TestFlight. Do this once now, with the
shell from Phases 1 and 2, so signing and uploading are proven before the harder phases.

Apple renames buttons in Xcode and App Store Connect from time to time. Where a label differs from
what you see, pick the closest match; the order of steps stays the same.

---

## 1. Once only: before the first upload

| Step | Where | Check |
|---|---|---|
| Apple Developer Program membership is active | developer.apple.com → Account | "Membership" shows an expiry date |
| App ID `za.co.relatives.app` exists | Certificates, Identifiers & Profiles → Identifiers | Xcode can also create it during automatic signing |
| The app exists in App Store Connect | appstoreconnect.apple.com → Apps → **+** → New App | Platform iOS, bundle ID `za.co.relatives.app`, SKU `relatives-ios` |
| Xcode knows your Apple ID | Xcode → Settings → Accounts | Your team is listed |
| The project has your team | Project → target **Relatives** → Signing & Capabilities | Team selected, "Automatically manage signing" ticked |

Internal TestFlight testing needs no paid agreement. The Paid Apps Agreement, banking and tax
details are needed before Phase 7 (subscriptions); starting them now saves waiting later.

## 2. Version and build number

Target **Relatives** → General → Identity:

- **Version** `1.0.0`. This is what people see. It stays the same for all test builds of 1.0.0.
- **Build** `1`. Every upload needs a higher build number than the last one. Raise it by hand
  here before archiving, or let Xcode do it during upload (step 4).

## 3. Archive

1. In the toolbar, set the run destination to **Any iOS Device (arm64)**. Archive is greyed out
   while a simulator is selected.
2. **Product → Archive**. This makes a release build. It takes a few minutes; the Organizer
   window opens when it is done.

If the archive fails, copy the first error from the Issue navigator (⌘5) and send it to me as it
is.

## 4. Upload

In the Organizer (Window → Organizer → Archives), select the new archive:

1. **Validate App** (optional, but it finds most upload problems in a minute).
2. **Distribute App**. Choose **TestFlight Internal Only** for these early builds. Such a build can
   go to your own team only and cannot be submitted for review by mistake, which suits builds that
   still contain "comes in a later test version" messages. Use **TestFlight & App Store** from
   Phase 9.
3. Keep the default options: upload symbols, automatic signing. If Xcode offers to manage the
   version and build number, accept; it raises the build number when it needs to.
4. **Upload**.

The app answers the export compliance question itself (`ITSAppUsesNonExemptEncryption = NO` in
`Info.plist`), so TestFlight does not ask.

## 5. Processing

App Store Connect processes the build. That takes from a few minutes to about half an hour, and
Apple emails you when it is done. If the email reports a problem (an "ITMS-" code), send it to me
as it is.

## 6. Testers

App Store Connect → your app → **TestFlight**:

1. **Internal Testing** → **+** → a group, for example "Relatives team".
2. Add testers. Internal testers must be users of your App Store Connect team (Users and Access);
   you are one already. Up to 100 people.
3. Turn on automatic distribution, so each new build reaches the group.
4. Add the build to the group if it is not added automatically, and fill in **What to Test**
   (text below).

## 7. Install

1. On the iPhone, install **TestFlight** from the App Store.
2. Open the invitation email on the phone, or open TestFlight; the app appears there.
3. **Install**. The TestFlight build replaces any build installed from Xcode.

A TestFlight build works for 90 days.

## 8. Test

Run the "Phase 1 — Shell" and "Phase 2 — Bridge" checks in
[05-TEST-CHECKLIST.md](05-TEST-CHECKLIST.md) on this build. A TestFlight build is a release
build, so it can behave differently from the debug build Xcode installs. Web Inspector does not
attach to it.

---

## What to Test (paste into TestFlight)

```
First test build of Relatives for iPhone: the website in the app.

Please check:
- Signing in, and staying signed in after closing the app and restarting the phone.
- Every area opens: Home, Messages, Notes, Shopping, Calendar, Schedule, Weather,
  Tracking, Holiday, Games, Profile.
- Photos and files can be added in Messages and Notes; chat attachments can be saved.
- "Delete …?" questions appear (for example in Shopping).
- Links to other websites open in Safari.
- With no network, the app shows its offline screen and recovers when you reconnect.
- Weather "Use my location" and directions on the Tracking map.

Not in this build yet: notifications, sharing your location with the family, and
buying a subscription.
```

---

## Troubleshooting

| Message | What it means | Fix |
|---|---|---|
| "Signing for 'Relatives' requires a development team" | No team selected | Signing & Capabilities → Team (do the same for **RelativesTests**) |
| "No profiles for 'za.co.relatives.app' were found" | Xcode could not create the signing profile | Keep "Automatically manage signing" ticked; check the App ID exists and your Apple ID has the Admin or App Manager role |
| "No suitable application records were found" | No app with this bundle ID in App Store Connect | Create the app (section 1) with exactly `za.co.relatives.app` |
| "The bundle version must be higher than the previously uploaded version" | Build number already used | Raise **Build** (section 2) and archive again |
| ITMS-90683 "Missing purpose string" | The binary uses a privacy-sensitive API without an `Info.plist` text | Send me the key name it gives |
| ITMS-91053 "Missing API declaration" | A required-reason API is not in the privacy manifest | Send me the category it names |
| "Invalid large app icon … alpha channel" | Transparent icon | The icon in the repository has none; tell me if this appears |
| Archive menu greyed out | A simulator is selected | Select **Any iOS Device (arm64)** |
| Build stays "Processing" for hours | Apple's queue | Wait; check the email address on your developer account |
| "Missing Compliance" next to the build | Export compliance unanswered | Should not happen; answer "None of the algorithms mentioned above" and tell me |

---

## Every later upload

1. Pull the latest code; open the project.
2. Check that the GitHub "iOS build and tests" run for that commit passed (repository → Actions).
3. Raise **Build** (or let Xcode do it during upload).
4. Archive, distribute, upload, test.
