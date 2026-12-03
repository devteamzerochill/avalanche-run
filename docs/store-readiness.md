# Store readiness (App Store and Google Play)

Checked 2026-11-26 against Capacitor 8, LevelPlay 9.8.0 and Bramble Bay's own audit (`farming-island/Docs/StoreReadiness.md`, 2026-10-28), whose privacy setup this copies (DECISIONS 92).
✅ done · ⚠️ needs a decision, the Mac, or someone outside the code · ❌ blocker, still to build.

## Order of work (owner, 2026-12-02)

1. **iOS ads:** a real ad on an iPhone registered as a LevelPlay/Unity test device: banner, interstitial pacing, rewarded video credited (`docs/ads.md`, "iOS (slice 4)"; PR #59 has the Mac fixes). *Done 2026-12-02:* after an earlier "No fill" on 5G, Unity filled all three on the same iPhone later that day; banner, interstitial and a credited rewarded video seen.
2. **iOS in-app purchases:** the six App Store Connect products and a Sandbox tester, then buy, Restore and refund on iOS as done on Android (`docs/purchases.md`). *2026-12-02: buy and Restore pass in Sandbox; the refund waits on the backend connecting App Store Server Notifications (asked the same day).*
3. **Everything else for production:** the Production purchase route (CLAUDE.md, "Before releasing the phone apps"), the privacy policy and Data safety wording, the store listings, and the ❌/⚠️ rows below.

## Both stores

| | Item | Why | Where it stands |
|---|---|---|---|
| ❌ | **Purchases still on the Test route** | Test accepts only license-tester and Sandbox/TestFlight purchases and never credits real Shards; a real buyer's purchase would never be granted. | `CONFIG.store.api` must change from `/api/avalanche/iap/test` to `/api/avalanche/iap/prod` before any store release, after the backend team confirms Production is on (403 `iap_off` until then). *Asked the backend team on 2026-12-03 to switch it on before App Review, and which account to give the stores as the review demo account; waiting for their reply.* Then buy a pack on the release build and check that real Shards arrive. See CLAUDE.md, "Before releasing the phone apps" (owner, 2026-12-02). |
| ✅ | **Privacy section in Settings** | Apple 5.1.1(i): a privacy policy link inside the app. Apple 5.1.1(v): account deletion must start inside the app. Google: a deletion web link in Data safety. | Settings › Privacy (apps only): Ad privacy choices, US Do Not Sell or Share, Privacy policy, Delete account (signed in only). Links in `CONFIG.privacy`. |
| ⚠️ | **Privacy policy page** | Reviewers open it and compare it with the build. | Live since 2026-11-26 at https://zerochill.com/avalanche-run/privacy-policy. It names Unity LevelPlay, the advertising ID, EEA rights, US "sale or sharing", the account data and deletion. Still to fix, checked 2026-11-26, 2026-12-01 and 2026-12-03 (unchanged; the four fixes below were sent to the backend team on 2026-12-03): it says the game offers only optional rewarded videos, but the apps also show a banner and ads between runs; its choices list only phone settings, not the in-app consent popup or the Do Not Sell switch in Settings › Privacy; it doesn't name ironSource Ads or Unity Ads; it says Shards are bought on zerochill.com, not in the game, which changes with in-app purchases (docs/purchases.md). |
| ⚠️ | **Delete account page** | As above. Google: deletion must remove the user's data, or the Data safety form must say what is kept and why. | Live since 2026-11-26 at https://zerochill.com/delete-account (sign in, type DELETE). It says some game records remain under an account ID, pending cleanup by the games team. For us: most Avalanche Run tables cascade on the account's deletion, but `avalanche_ad_rewards` keeps its rows, including `caller_ip`, under the old user id (no account link, the live project's rule). Clean these up, or declare what is kept, before the Data safety form. |
| ✅ | **EEA/UK consent** | GDPR: personalised ads need consent before the ad SDK starts. | Our own popup on first launch when the phone's time zone is in Europe; no answer counts as no. Passed to LevelPlay before init. Settings › Privacy asks again. |
| ✅ | **US Do Not Sell or Share** | US state privacy laws. | Settings switch, passed to LevelPlay (`setCCPA`). |
| ⚠️ | **Shards and No ads bought in the app** | Apple 3.1.1/3.1.3: digital goods used in the app must also be sold as in-app purchases. Both stores: a paid entry fee with a prize pot can count as real-money gambling. | Game side built (DECISIONS 93) on Zero Chill's shared purchase backend: Shop › Shards sells Remove Ads (`avalanche_remove_ads`, $9.99) with Restore purchases; the five Shard packs follow with the backend's currency packs (IAP-2), and Apple expects them before submitting. Since 2026-12-01: the Test route is live, `avalanche_remove_ads` is active on Google Play and v0.0.1 (build 2) is on Internal testing. Backend's Google access confirmed (2026-12-01); first real Remove Ads test purchase granted and restored on Google Play (2026-12-02, docs/purchases.md). Pack purchases go through and are consumed; the Test route never credits real Shards (by design), so crediting is checked on Production. Acknowledgement, recovery after closing the app, and refunds are verified too. Still needed: the Production route, the App Store product, and the five pack products in both stores (IAP-2 is live on the Test route since 2026-12-01; docs/purchases.md). Check how the race pot is framed with both stores before submitting. |
| ✅ | **iOS ads seen on a device** | Ads are the game's main income, and App Review plays the build. | 2026-12-02 on the owner's iPhone: banner, interstitial and a rewarded video with the server credit (`docs/ads.md`). |
| ⚠️ | **iPhone frame rate (PR #63)** | The owner's iPhone ran the title at about 15 fps; menu animations made iOS repaint whole layers every frame (DECISIONS 97). | #63 makes them slide instead: the title went to 55–60 fps on the iPhone. Before merging, check the look on Android (title, countdown, zone banner), and run the iPhone cool and off the charger to see whether a ride holds up at High (it reported critical heat throughout testing and dropped to Low). |
| ⚠️ | **Reviewer account** | The app opens on sign-in (owner kept it, 2026-11-26). Apple wants a working demo account in App Review notes; Google in App access. | Create a dedicated review account on zerochill.com with some snowflakes and Shards. *2026-12-03:* Play Console's Sign in details (formerly App access) already lists the QA account `avalanche_qa05@example.com` with its current password ("Tester Account", confirmed by the owner); no reviewer instructions yet. Apple's App Review notes still to fill when submitting. |
| ⚠️ | **Audience** | Kids play it (docs/ads.md). Picking a children's audience brings Google's Families policy and Apple's Kids rules. | Owner chose 13+ handling with no age question (DECISIONS 87, 89). Keep store art and text from aiming at young children. |

## Apple App Store

| | Item | Notes |
|---|---|---|
| ✅ | Tracking prompt (ATT) | First launch, after the consent popup: a Continue-only explainer, then Apple's prompt; skipped if consent was declined. `NSUserTrackingUsageDescription` is set. |
| ✅ | Privacy manifest for our code | `ios/App/App/PrivacyInfo.xcprivacy`: email, user ID, gameplay content, not used for tracking. Capacitor and LevelPlay ship their own. |
| ✅ | Export compliance | `ITSAppUsesNonExemptEncryption = false` in Info.plist (HTTPS only). |
| ✅ | SKAdNetwork IDs | LevelPlay and Unity Ads ids in Info.plist (docs/ads.md). |
| ✅ | iOS plugin compiled | `AdsPlugin.swift` builds against LevelPlay 9.8.0 and runs on a real iPhone (2026-12-02, PR #59); ATT and LevelPlay start-up verified. |
| ⚠️ | Build toolchain | Uploads must be built with Xcode 26+ / iOS 26 SDK, on the Mac. Min iOS 15.0. |
| ⚠️ | Team ID and signing | Bundle id `com.zerochill.avalancherun` is set. The owner signs with the **Rearden Metals Pte Ltd** team (`6N78R4S3NH`, 2026-12-02); the owner's iPhone is registered on it. The team is saved in the project for Debug and Release (2026-12-03; a Release build for a generic iPhone signed as `6N78R4S3NH` without passing it). Still to make: the archive for App Store upload. |
| ⚠️ | `NSAllowsArbitraryLoads` | LevelPlay's docs ask for it; App Review may ask why. Answer: required by the ad SDK. |
| ⚠️ | App Store Connect | Privacy labels (match the policy and the ad SDKs: identifiers, usage data, coarse location; used for tracking when ATT is allowed), age-rating questionnaire, privacy policy URL, support URL, screenshots (6.9" iPhone; 13" iPad if iPad stays on). |

## Google Play

| | Item | Notes |
|---|---|---|
| ✅ | Target API 36 | `targetSdkVersion = 36` in `android/variables.gradle`. |
| ✅ | 16 KB page size | Checked 2026-11-26: the only native library (`libunitycoherencenative.so`) is 16 KB aligned in the zip and in its ELF segments (arm64-v8a, x86_64). |
| ✅ | Android App Bundle | `node build-apps.mjs` makes the AAB. Sign with the owner's keystore (never committed) and enrol in Play App Signing. |
| ✅ | Version code | `node build-apps.mjs X.Y.Z` raises it; every upload needs a higher one. |
| ⚠️ | Data safety form | Declare: email, user ID, app interactions (runs), device or other IDs (advertising ID, shared with ad partners), approximate location (ad partners via IP), purchase history (in-app purchases). Deletion link: https://zerochill.com/delete-account. |
| ⚠️ | Advertising ID | The `AD_ID` permission comes from the ad SDK; answer "yes, for advertising" in Play Console's Advertising ID form. |
| ⚠️ | Content rating | IARC questionnaire: ads, quick chat only (no free text), leaderboard names from zerochill.com accounts, races with a Shards entry fee. |
| ⚠️ | Closed test | Personal developer accounts made after Nov 2023 need 12 testers for 14 days before production; organisation accounts don't. |

## Sources

- Bramble Bay's audit and its sources: `farming-island/Docs/StoreReadiness.md`
- LevelPlay privacy API (`LevelPlayPrivacySettings` / `LPMPrivacySettings`, 9.5+): https://docs.unity.com/en-us/grow/levelplay/sdk/ios/regulation-advanced-settings
- Google Play account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Google Play 16 KB page size: https://developer.android.com/guide/practices/page-sizes
