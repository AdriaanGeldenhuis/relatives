# Relatives: Google Play submission kit

Everything to paste into Play Console for `za.co.relatives.app`, written from what the code does as of version 1.9.9 (code 19). Build and phone checks are in [ANDROID_PLAY_RELEASE.md](ANDROID_PLAY_RELEASE.md).

Play Console changes its labels now and then. Where a label below differs from what you see, pick the option with the same meaning. Lines marked **You decide** or **Fill in** need your input; nothing there was invented for you.

## 1. Order of work

1. Merge the launch branch to `main` so the website deploys (sign-up age check, legal pages, Report in chat, support page, account deletion). Check that the deploy run passes.
2. Build and sign the current version (1.9.9) and upload it to the **Closed testing** track.
3. Fill in every **App content** item (section 3) and the store listing (section 6). Closed testing is reviewed too.
4. Get at least 12 testers opted in and keep them opted in for 14 days in a row. Recruit 15 to 20 so a few can drop out.
5. Apply for production access (section 8), then roll out to production in stages.

Dates that matter:

- **27 January 2027**: the precise-location declaration (section 3.7) must be submitted for apps that request `ACCESS_FINE_LOCATION`.
- **31 August 2027** (expected, from Google's yearly pattern and the Billing deprecation page): new releases must target the next Android API level and use a newer Play Billing Library than 8.

## 2. Before you upload

| Check | Where |
|---|---|
| Identity and payments profile verified | Play Console → Account details; Payments profile |
| The three subscriptions are **Active**, each with an active monthly base plan, priced in every country you distribute to | Monetize → Subscriptions: `relatives.starter.monthly`, `relatives.family.monthly`, `relatives.big.monthly` |
| License testers added (so test purchases are free) | Setup → License testing |
| Play App Signing key is in `assetlinks.json` | Release → Setup → App signing: copy the **App signing key certificate** SHA-256 and add it beside the existing fingerprint in `.well-known/assetlinks.json`, then deploy. Play re-signs the bundle with that key, and the file is what lets a password saved for relatives.co.za be offered inside the app |
| The mailboxes `support@relatives.co.za` and `privacy@relatives.co.za` exist and are read | They are printed on the legal pages and the listing |
| `CONTENT_REPORTS_EMAIL` is set in the server `.env` (optional) | You get an email when a chat message is reported |

## 3. App content declarations

### 3.1 Privacy policy

`https://www.relatives.co.za/legal/privacy.php`

### 3.2 App access

Choose **All or some functionality is restricted** and add instructions. Reviewers must be able to sign in and must not hit the view-only lock after the 3-day trial.

Create a review family yourself on the live site (never commit these credentials to the repository; they go into Play Console only):

1. Register two accounts in one family: an owner and a second member (use the invite code).
2. Extend that family's trial so it stays unlocked during review. In phpMyAdmin, with the owner's email filled in:

   ```sql
   UPDATE families f JOIN users u ON u.family_id = f.id
   SET f.trial_ends_at = '2027-12-31 23:59:59'
   WHERE u.email = 'OWNER-EMAIL-HERE';
   ```

3. Sign in as the second member on a phone, turn on location sharing and leave it on, so the reviewer sees a pin on the map.

Text for the instructions box (fill in the four values):

> Relatives needs an account. Sign in with:
> Email: **Fill in** / Password: **Fill in** (family owner)
> Second family member, to see location sharing between two people: Email: **Fill in** / Password: **Fill in**
> No two-factor authentication. The family has an extended trial, so every feature is unlocked without buying a subscription.
> Location sharing: open Tracking from the home screen and tap to share. The app shows its own disclosure first, then Android's permission prompts. Sharing shows an ongoing notification with a Stop sharing button.

### 3.3 Ads

**No, my app does not contain ads.**

### 3.4 Content rating

Category: **Utility, Productivity, Communication, or Other**.

| Question | Answer |
|---|---|
| Violence, blood, fear, sexual content, nudity, profanity, drugs, alcohol, tobacco | **You decide**, based on the games in the app. Nothing in the family tools has any. I did not review all game art |
| Gambling or simulated gambling | No (no gambling terms or mechanics were found in the games) |
| Users can interact or exchange content with other users | **Yes** (family chat, shared lists and notes) |
| Shares the user's current physical location with other users | **Yes** (opt-in family location sharing) |
| Digital purchases | **Yes** (subscriptions) |
| Unrestricted internet access / a general web browser | No |

### 3.5 Target audience and content

- Age groups: **13–15, 16–17, 18 and over**. Do not tick any group under 13.
- "Could your store listing unintentionally appeal to children?" **No**. Keep cartoon game art out of the first screenshots.

Sign-up enforces this: it asks for a date of birth and refuses anyone under 13.

### 3.6 Data safety

Answers below follow Google's definitions: *collected* means sent off the device; *shared* means given to a third party that is not acting as your service provider. Mapbox, OpenWeather, Open-Meteo, OpenAI, Firebase and your email provider process data to run a feature for you, which Google does not count as sharing. Directions and weather requests are made by your server and carry coordinates only, with no name or account.

Overview questions:

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes |
| Which methods of account creation does your app support? | Username and password (email address and password) |
| Delete account URL | `https://www.relatives.co.za/legal/delete-account.php` |
| Do you provide a way for users to request that some or all of their data is deleted, without deleting their account? | No |

Data types. For every row: **Shared: No**. "Optional" means the person can use the app without providing it.

| Data type | Collected | Required or optional | Purposes | What it is in Relatives |
|---|---|---|---|---|
| Location → Approximate location | Yes | Optional | App functionality | Family location sharing, local weather |
| Location → Precise location | Yes | Optional | App functionality | Family location sharing, place arrival and departure alerts |
| Personal info → Name | Yes | Required | App functionality, Account management | Full name shown to the family |
| Personal info → Email address | Yes | Required | App functionality, Account management | Sign-in, password reset |
| Personal info → User IDs | Yes | Required | App functionality, Account management | Account and family IDs |
| Personal info → Other info | Yes, **processed ephemerally** | Required | App functionality; Fraud prevention, security and compliance | Date of birth at sign-up, checked and not stored |
| Financial info → Purchase history | Yes | Optional | App functionality, Account management | Subscription plan, status and purchase tokens. Card details stay with Google Play |
| Messages → Other in-app messages | Yes | Optional | App functionality | Family chat |
| Photos and videos → Photos | Yes | Optional | App functionality | Chat attachments, note photos, profile picture |
| Photos and videos → Videos | Yes | Optional | App functionality | Chat attachments |
| Audio files → Voice or sound recordings | Yes | Optional | App functionality | Voice messages and audio notes |
| Files and docs → Files and docs | Yes | Optional | App functionality | Documents attached in chat |
| Calendar → Calendar events | Yes | Optional | App functionality | Events the family adds to the Relatives calendar. The app does not read the phone's calendar |
| App activity → App interactions | Yes | Optional | App functionality | Game scores and leaderboards |
| App activity → Other user-generated content | Yes | Optional | App functionality | Notes, shopping lists, schedules, trip plans, game answers, requests typed or spoken to AI features, content reports |
| App info and performance → Crash logs | Yes | Required | App functionality, Analytics | Crash and freeze reports the app uploads |
| App info and performance → Diagnostics | Yes | Required | App functionality, Analytics | App version, device model, Android version, battery level with location fixes |
| Device or other IDs → Device or other IDs | Yes | Required | App functionality | Push notification token and an installation ID the app generates |

Not collected: phone number, address, contacts, SMS, payment card details, health or fitness data, web browsing history, installed apps, advertising ID.

**You decide:** trip expenses that people enter in Travel are treated above as user-generated content. If you would rather be conservative, also tick Financial info → Other financial info.

### 3.7 Location permissions

Play Console asks about location in up to three places. Use the same story in each: location sharing is the core, user-facing feature; each person switches it on for themselves after an in-app disclosure; an ongoing notification shows while it runs and has a Stop button.

**Precise location (new declaration, due 27 January 2027).** Why the app needs precise rather than approximate location:

> Relatives is a family app. Its location feature shows a family member's position on a shared map to the other members of their family, and sends arrival and departure alerts for places the family saves, such as home or school. Both need precise location: approximate location is accurate only to a few kilometres, which cannot show where a person is on a street map or tell whether they have reached a place the size of a house or school. Location sharing is optional, off until the person turns it on for themselves after an in-app disclosure, and can be stopped at any time from the map or the ongoing notification.

**Background location (`ACCESS_BACKGROUND_LOCATION`).** Main purpose of the app: family organiser with family location sharing. Feature description (under 500 characters):

> Family location sharing. A person who turns on sharing lets the other members of their own family see where they are on the family map and get arrival and departure alerts for saved places, including while the app is closed. Background access lets sharing resume after Android stops it and lets the phone answer a family member's refresh request. An ongoing notification shows while sharing is active and has a Stop sharing button.

Video: the unlisted YouTube link from section 4.

**Why not foreground only?** if asked:

> Family members look at the map when the sharing person's phone is in a pocket with the app closed. Without background access the position would stop updating as soon as the person leaves the app, so the feature would not work for its purpose.

### 3.8 Foreground service

Permission declared: `FOREGROUND_SERVICE_LOCATION` (service `TrackingService`, type `location`).

- Use case: choose the option for **user-initiated location sharing** (not navigation or geofencing; "Other" only if no sharing option exists).
- Description:

> While a person has family location sharing turned on, a foreground service collects their location and sends it to their family's map. The person starts it themselves from the Tracking screen after an in-app disclosure. It shows an ongoing "Sharing your location with family" notification with a Stop sharing button, and stops when they tap it or turn sharing off. The service must keep running when the app is not on screen because family members view the map while the sharing person's phone is in their pocket.

- Video: the same link as section 4.

### 3.9 Advertising ID

**No**, the app does not use an advertising ID. The manifest removes the `AD_ID` permission.

### 3.10 Other declarations

| Item | Answer |
|---|---|
| News app | No |
| Government app | No |
| Financial features | None |
| Health apps | The app has no health features |
| COVID-19 contact tracing or status | No |
| Data safety → independent security review | No |

**Battery optimisation exemption (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, from 1.9.9).** Play Console has no form for this permission, but Google's policy allows it only where an app's core function is adversely affected, and a reviewer may ask. The app shows Android's "Allow background use" dialog only after the person has turned on location sharing, and only as a step they can skip. If asked:

> Relatives' core feature is opt-in family location sharing through a foreground service the user starts themselves. Android stops that service from time to time, and from Android 12 it may only be restarted from the background when the app is exempt from battery optimisation. Without the exemption a family member's phone silently stops sharing until they open the app again, and arrival and departure alerts stop with it. The request is shown once, after the user enables sharing, with an explanation, and can be declined; sharing then still works while the service runs.

If a review still rejects it, remove the permission as described under "Phones that start by themselves (1.9.9)" in [ANDROID_PLAY_RELEASE.md](ANDROID_PLAY_RELEASE.md); the app falls back to Android's battery settings list.

### 3.11 App category and the monitoring flag

- **Category: Lifestyle** (or Parenting). Avoid **Social**: apps in the Social and Dating categories must also publish child-safety standards and name a child-safety contact.
- **`isMonitoringTool` manifest flag: not declared.** That flag is for apps whose purpose is to monitor another person, such as parental control or employee monitoring. In Relatives each person shares their own location by their own choice, on their own phone, with a visible notification. A phone shares only after its own user has turned sharing on there; once they have, and if they granted background access, the phone can answer a family member's refresh request while the app is closed, which the in-app disclosure says. I could not open Google's help page for this policy from the build environment, so this is my reading, not a confirmed ruling. If a review cites the stalkerware or monitoring policy, add `<meta-data android:name="isMonitoringTool" android:value="other" />` inside `<application>` and resubmit.

Listing and screenshots must match this: say "location sharing", show the notification and the Stop button, and never use "spy", "secretly", "without them knowing" or "monitor your partner".

## 4. Review video (location declarations)

One video, about a minute, recorded on a real phone with the current build. Upload it to YouTube as **Unlisted** and paste the link into the background location and foreground service forms. No music or editing is needed; captions help.

| # | Show | What the reviewer needs to see |
|---|---|---|
| 1 | Open Relatives, go to Tracking, tap to start sharing | Sharing starts from a clear user action |
| 2 | The in-app dialog "Location Sharing" with its full text, then tap **Allow location sharing** | The prominent disclosure appears **before** any Android prompt and says location is collected when the app is closed |
| 3 | Android's location prompt: choose Precise and **While using the app** | Runtime permission after the disclosure |
| 4 | Android's notification prompt: Allow | The service can show its notification |
| 5 | The dialog "Keep family location sharing available" (buttons **Continue** and **Skip for now**), then Android settings: **Allow all the time** | Background access is asked separately, with its own explanation and a way to decline |
| 6 | Pull down the notification shade: "Sharing your location with family" with **Stop sharing** | The ongoing notification |
| 7 | Press Home, swipe the app away, lock the phone. On a second phone signed in as another family member, show the pin on the map updating | The feature working in the background, for a family member |
| 8 | Back on the first phone, tap **Stop sharing** in the notification. The notification disappears | The person can stop at any time |

## 5. Subscriptions

- The app shows three monthly plans (Starter, Family, Big Family) on its native Google Play screen; prices come from Play in the buyer's currency. Web checkout is never shown in the app.
- The subscription screen links to the Privacy Policy and the Terms of Service and has Restore Purchases and Manage subscriptions on Google Play.
- The Terms state the 3-day trial, monthly auto-renewal, how to cancel and that refunds follow the store's rules.
- Before review, buy and cancel each plan once with a license tester on the closed track and check that the family unlocks after the purchase and that Restore Purchases finds it.

## 6. Store listing

Character counts are within Play's limits (title 30, short description 80, full description 4,000).

**App name**

```
Relatives: Family Hub
```

**Short description**

```
Shared lists, calendar, family chat and opt-in location sharing for your family.
```

**Full description**

```
Relatives is one private space for your family. Create a family, invite the people in it, and keep the everyday things together.

WHAT YOU CAN DO
• Shopping lists you share and tick off together
• Notes with text, photos and voice
• A family calendar and schedule with reminders
• Family chat with photos, voice messages and files
• Weather for where you are and the cities you follow
• Trip planning with packing lists and shared expenses
• Family games with leaderboards
• An optional voice assistant for quick questions and tasks

LOCATION SHARING IS YOUR CHOICE
Family members who want to can share their location with the rest of their family and get arrival and departure alerts for places such as home or school.
• Each person turns sharing on for themselves, on their own phone
• The app explains what is collected before it asks for permission
• A notification is shown the whole time sharing is on, with a Stop sharing button
• Only members of your own family can see your location
Sharing keeps working when the app is closed so your family can see where you are. You can stop at any time.

PRIVATE BY DESIGN
• No ads
• Your family's content is visible only to your family
• Report a chat message to the Relatives team from the message menu
• Delete your account at any time from Profile

SUBSCRIPTION
Relatives is free to try for 3 days. After that, your family needs a monthly subscription (Starter, Family or Big Family) to keep adding and editing; one subscription covers the whole family. Subscriptions are billed through Google Play, renew every month until cancelled, and can be cancelled at any time in Google Play.

Relatives is for people aged 13 and older.

Terms: https://www.relatives.co.za/legal/
Privacy Policy: https://www.relatives.co.za/legal/privacy.php
Support: https://www.relatives.co.za/legal/?doc=support
```

**Contact details** (Store settings): email `support@relatives.co.za`, website `https://www.relatives.co.za`. **Fill in** a phone number only if you want one shown.

**Graphics:** app icon 512×512 (present in the project), feature graphic 1024×500, at least 2 phone screenshots (4 to 8 is better). Show real screens: home, lists, chat, calendar, and the map **with the sharing notification or the Stop sharing control visible**. No device frames from other brands, no "best" or "#1" claims, no prices in images.

**Personal account, paid app:** Google shows your legal name and country on the listing, and your full address to users in the European Economic Area because the app sells subscriptions. **You decide** whether to distribute in the EEA from day one.

**Account type. You decide:** the legal pages name Relatives (Pty) Ltd as the operator, while a personal Play account publishes under your own name. Google's help says the owner of a personal account can switch it to an organisation account (one way only). That needs a D-U-N-S number for the company, which Dun & Bradstreet issues free and which can take up to 30 days, and a verified company website. Developer guides report that organisation accounts do not have the 12-tester closed test; I found that only in secondary sources, not on Google's own page, so check it in Play Console before counting on it. If you stay on the personal account, nothing in this kit changes.

## 7. Closed test

1. Testing → Closed testing → create a track, add a tester list (Google accounts or a Google Group), upload the current bundle, and send testers the opt-in link.
2. Each tester opens the link, taps **Become a tester**, installs from Play, and keeps the app installed. Google counts testers who stay opted in for 14 continuous days.
3. Ask testers to do real things: create or join a family, add list items, chat, turn location sharing on and off, and try a test purchase if they are license testers. Collect their feedback in one place (a form or a group chat); you will be asked about it.
4. Ship at least one update during the test if testers find problems. It shows Google that feedback was used.

## 8. Applying for production access

After 14 days Play Console opens a questionnaire. Answer from what really happened in your test; these are the topics, with the facts from this project you can use:

| Topic | What to cover |
|---|---|
| How you recruited testers | **Fill in**: who they were (family, friends, colleagues) and how many |
| How testers used the app | **Fill in**: the features they exercised, on which phones and Android versions |
| Feedback and what you changed | **Fill in**: the problems reported and the versions that fixed them |
| Who the app is for | Families who want one private place for lists, calendar, chat and opt-in location sharing; people aged 13 and older |
| How the app provides value | Replaces several separate apps and group chats with one private family space |
| Expected installs in the first year | **Fill in** your own estimate |
| How you decided the app is ready | Closed test completed without crashes in the pre-launch report and Android vitals; subscription purchase, restore and cancel tested with license testers; location sharing tested on two phone brands with the app closed |

## 9. Notes for the reviewer

Paste into the release notes for reviewers or the App access box if a review comes back with questions:

> Relatives is a private family organiser. Location sharing is opt-in per person: each family member turns it on for themselves on their own phone after an in-app disclosure, sees an ongoing notification with a Stop sharing button while it is active, and can stop at any time. Only members of the same family can see a shared location. Sharing cannot be turned on for another person and is never hidden: a phone shares only after its own user enabled sharing on that phone.
> Account deletion: Profile → Delete account in the app, or https://www.relatives.co.za/legal/delete-account.php
> Reporting: any chat message can be reported from its menu (Report). Reports are reviewed by our team.
> Sign-up requires a date of birth and refuses anyone under 13.

## 10. After launch

- **Content reports:** open `/admin/content-reports.php` daily, or set `CONTENT_REPORTS_EMAIL`. Attachments are private to the family and are not shown in the queue; a report about a photo shows only that an attachment exists.
- **Deletion requests:** the deletion page promises completion within 30 days and lists what is deleted and what stays. Work the queue at `/admin/account-deletion.php`: each request shows what deleting will do, and **Delete account** carries it out and records it. It cannot be undone. Review any open content reports about the member first. A store subscription is not cancelled by deleting the account; the person who bought it cancels it in the store. For someone who cannot sign in and writes to privacy@relatives.co.za, verify who they are, add the request by hand (`INSERT INTO account_deletion_requests (user_id) VALUES (...)`) and then use the queue.
- **Policy emails from Google** go to the account owner's address and have deadlines. Read them.
- **Each release:** raise `versionCode`, deploy the website first, upload to closed testing, then promote.

## 11. What could not be checked from the repository

- Google's help pages (`support.google.com`) were not reachable from the build environment. Policy facts here come from web search results in December 2026; confirm deadlines in Play Console's **Policy status** page.
- Version 1.9.9 was built in the cloud build environment without the upload key: unit tests, release lint, the debug APK and an unsigned release bundle. It was not installed on a phone there. Build the signed bundle and run the phone checklist in [ANDROID_PLAY_RELEASE.md](ANDROID_PLAY_RELEASE.md) on your machine.
- Game art and text were not reviewed for the content rating answers.
- The name of the game "30 Seconds Party" is close to a trademarked South African board game. Rename it before featuring it in the listing.
