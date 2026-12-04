# In-app purchases: Remove Ads, then Shard packs

Owner decisions (DECISIONS 93):
- 2026-11-26: the Android and iOS apps sell Shard packs and a no-ads purchase through Google Play and the App Store. The game never credits anything itself.
- 2026-12-01: purchases go through **Zero Chill's shared purchase backend**, the one built for every Zero Chill game (contract: `docs/shared-iap.md` in the zerochill.com Lovable project). That gives one store check and one refund path for all games. The separate `/api/public/store-purchase` route proposed earlier is dropped.
- 2026-12-01: Remove Ads costs **$9.99**, like the other games, and is a **store purchase only** (no Shards option). It turns off the banner and the ads between runs; the optional reward videos stay, because the player chooses them.
- 2026-12-01: **Remove Ads first.** The Shard packs follow once the shared backend sells currency (its IAP-2). **IAP-2 is live on the Test route** (backend team, 2026-12-01).

**Status:** the game points at the backend's Avalanche Run **Production** route, `POST https://zerochill.com/api/avalanche/iap/prod` (`CONFIG.store.api`), switched on by the backend team on 2026-12-04. Real purchases grant real Shards. Apple Sandbox purchases count there only for the App Review demo account (avalanche_qa05); Google license-tester purchases are refused, so Android needs a real purchase, refunded afterwards. For test purchases from other accounts, point a local build at the **Test** route, `POST https://zerochill.com/api/avalanche/iap/test` (same contract; accepts only Sandbox/TestFlight and license-tester purchases, never credits Shards). With `api` set to `null`, the Shards tab doesn't show and ads behave as before.

## What is sold

| Store product id | Type | Gives | US price | When |
|---|---|---|---|---|
| `avalanche_remove_ads` | non-consumable | `no_ads` on this account | $9.99 | first |
| `avalanche_shards_500` | consumable | 500 Shards | $4.99 | IAP-2 |
| `avalanche_shards_1500` | consumable | 1,500 Shards | $14.99 | IAP-2 |
| `avalanche_shards_2500` | consumable | 2,500 Shards | $24.99 | IAP-2 |
| `avalanche_shards_5000` | consumable | 5,000 Shards | $49.99 | IAP-2 |
| `avalanche_shards_10000` | consumable | 10,000 Shards | $99.99 | IAP-2 |

- `avalanche_remove_ads` follows the shared `<game>_remove_ads` rule; the same id on both stores.
- The packs match https://zerochill.com/ledger#buy-shards at 100 Shards per $1, with no bonus and no first-purchase double. The backend team confirmed these ids (Apple product ids are unique across the whole Apple account, so the game prefix is required). They show since `CONFIG.store.packsOn` was turned on (2026-12-02, once the Google Play products existed).
- Ids, amounts and fallback prices live in `CONFIG.store` (`src/config.js`). The stores show the player's local price.

## Where players see it

Shop › **Shards** tab, in the apps only, once the route exists. It holds Remove Ads (store price, or "Owned"), Restore purchases (Apple 3.1.1) and, with IAP-2, the five packs. Signed-out players are sent to sign in. The store's own payment sheet confirms the money.

## How a purchase flows (`src/systems/purchases.js`)

Every call is `POST <CONFIG.store.api>` with `Authorization: Bearer <the player's zerochill.com access token>` and a JSON body holding the `op`. There's no session id and no request key: the backend never grants a store purchase twice, so resending is always safe.

1. **Before checkout,** `{"op":"iap_owned"}` answers `{"ok":true,"entitlements":["no_ads"],"account_token":"<uuid>"}`. The `account_token` goes to the store as `appAccountToken` (Google: the obfuscated account id). The backend refuses a purchase without it.
2. **After the store says purchased,** `iap_verify`:
   - iOS: `{"op":"iap_verify","store":"apple","product_id":"avalanche_remove_ads","transaction_id":"<StoreKit 2 transaction.id>"}`
   - Android: `{"op":"iap_verify","store":"google","product_id":"avalanche_remove_ads","purchase_token":"<purchaseToken>"}`
3. **What the app does with the answer:**
   - `{"ok":true,"status":"granted"|"already_granted",...}`: finish the purchase. For a pack the reply also has `credited` and `balance`; the Shards balance updates from it straight away (it can be negative after a refund). That's `finishTransaction` on iOS; on Android, `acknowledgePurchase` for Remove Ads and `consumePurchase` for packs.
   - `{"ok":false,"final":true,"message":...}`: the receipt will never be valid (fake, refunded, another app or environment). Finish it so it stops coming back, and show the backend's `message`.
   - `{"ok":false,"final":false,...}` (`purchase_pending`, `bad_product`, `purchase_wrong_player` when another account is signed in): leave it unfinished. It goes through on a later launch, once the buyer is signed in.
   - Faults: 401 (sign in again; the game refreshes the session once by itself), 503 (store or server unreachable), any other error status, or no answer: leave it unfinished. Google refunds anything left unacknowledged for 3 days.
4. **Unfinished purchases** are sent again once per sign-in, after reading `iap_owned`. Only purchases made with this account's token (or none) are sent.
5. **Ownership** comes only from `iap_owned`: once per sign-in, after a purchase and after Restore. While the route is set but hasn't answered yet, the banner and the ads between runs stay off (the backend team's rule).

Restore purchases sends every current Remove Ads purchase on the store account through `iap_verify` again (`already_granted`, never a second grant), then reads `iap_owned`.

## What we ask of the backend team

1. ~~Publish the Test route~~ (live 2026-12-01). ~~Switch on the Production route~~ (on 2026-12-04). ~~Check real Shards arrive~~ (iPhone, 2026-12-04). **Android real purchase** still to do.
2. **Store access:** the backend's server checks purchases only in its own App Store Connect and Play Console. Avalanche Run is in the Zero Chill organisation Play Console (owner, 2026-12-01), the one they use; **their service account sees Avalanche Run (confirmed by the backend team, 2026-12-01).** **Apple (owner, 2026-12-02):** Avalanche Run's App Store listing and its six products go in the **Rearden Metals Pte Ltd** account (team `6N78R4S3NH`), the same one that signs the build and that the backend already checks for Last Run Legends and Bramble Bay. Sent to the backend team 2026-12-02: the app's Apple ID (6841979680) and bundle ID, with a request to connect its App Store Server Notifications; followed up on 2026-12-03; waiting for them to confirm.
3. **App Review account:** send them the zerochill.com account given to App Review, before the iOS submission.
4. ~~**IAP-2:**~~ the five Shard packs, crediting the shared Shards wallet. **Answered 2026-12-01:**
   - **Live on the Test route.**
   - **Balance:** a pack's `granted` reply adds `"currency":"shards"`, `credited` (Shards added by this call), `test` and `balance` (the wallet now). The game shows `balance` at once and toasts `credited`.
   - **Once per purchase:** each Apple transaction id / Google purchase token credits once; a resend after a crash answers `already_granted` with `credited: 0`.
   - **Refunds:** the whole pack is taken back even if spent, so the balance can go below zero, and a player can't spend until it is positive again. A reversed Apple refund gives the Shards back once. The stores' refund notifications get connected for Avalanche Run once its apps exist (already done for LRL and Bramble Bay).
   - **Finishing:** the same as Remove Ads: consume (Android) / finish (iOS) only after `granted` or `already_granted`.
5. **The privacy policy** says "Shards are bought on zerochill.com, not in the game". Once purchases are live it should say they can be bought in the app through the App Store or Google Play, and list the purchase data (product, transaction id, time).

The backend team has noted (2026-12-01) that Avalanche Run keeps the optional reward videos for Remove Ads owners, a deliberate exception to "no ads of any kind".

## What we ask of the owner

- **Play Console:** done 2026-12-01: v0.0.1 (build 2) is on Internal testing and `avalanche_remove_ads` is active. Add each test Google account under License testing and as an internal tester.
- **App Store Connect:** done 2026-12-02 in the Rearden Metals account:
  - App ID `com.zerochill.avalancherun` registered (In-App Purchase on).
  - Listing "Avalanche Run by Zero Chill" created: Apple ID **6841979680**, SKU `avalanche-run-ios`, Free, all 175 countries.
  - All six products created with price, all countries, and an English name and description; status "Prepare for Submission". Family Sharing is off, because ownership follows the zerochill.com account.
    - Remove Ads, $9.99 (Apple ID 6841980769).
    - Packs: 500 / 1,500 / 2,500 / 5,000 / 10,000 Shards at $4.99 / $14.99 / $24.99 / $49.99 / $99.99, described as "N Shards for your Zero Chill account."
  - Sandbox tester "Avalanche Sandbox" (United States) created 2026-12-02; the owner signs it in on the phone.
  - Each product needs a review screenshot when the first one is submitted with an app version.
  - Dashboard quirks:
    - A product's availability saves only through the page's own **Save** button, and only once the app itself has a price and availability.
    - A product's name and description save reliably only after the page is reloaded following the price step.
- **Shard packs:** create the five consumables in Play Console and App Store Connect: `avalanche_shards_500` ($4.99), `avalanche_shards_1500` ($14.99), `avalanche_shards_2500` ($24.99), `avalanche_shards_5000` ($49.99), `avalanche_shards_10000` ($99.99). **Google Play: created 2026-12-02**, so `CONFIG.store.packsOn` is on (owner, 2026-12-01: on once the products exist). App Store Connect: created 2026-12-02 (above). The first in-app purchase is submitted with the next app version, with a screenshot of the in-game purchase screen.

## First real purchase (2026-12-02)

Remove Ads bought by a license tester on BlueStacks Air (Mac) with the signed v0.0.1 (build 2) release APK of this branch, against the Test route:
- **Google Play** sold `avalanche_remove_ads` (test order `GPA.3315-4784-6432-66744`), carrying the backend's account token as the obfuscated account id.
- **Backend** (read-only check on the live database): one `iap_purchases` row, status `granted`, env `test`; one `no_ads` entitlement, not revoked.
- **In the game:** Remove Ads shows Owned; after a restart, Restore purchases says restored and the backend logs only a `restore` event (no second purchase or entitlement); the banner and the ads between runs are off and the "Watch a video" reward button still shows (owner, 2026-12-02).

What it took to get there:
- **Fixed:** calls to website routes no longer send the database's `apikey` header. The route's CORS allows only Authorization and Content-Type from the app, so the WebView blocked `iap_owned` and checkout never opened.
- **Fixed:** "Payment received" no longer shows when the server can't be reached before checkout (nothing was charged then): new `store.server` message.
- **Play setup:** Google answers `ITEM_UNAVAILABLE` (code 4, "item could not be found") until the tester account is opted in to Internal testing and Play has made the app visible to it, which took about 20 minutes here after opting in. The sideloaded APK could buy once that happened.

**Restore on a fresh install (same day):** the app uninstalled (all its data gone) and reinstalled. After signing in, Remove Ads showed Owned straight away from `iap_owned`; Restore purchases said restored and the backend logged one more `restore` event (01:04:20 local) with no new purchase or entitlement (still one `no_ads`). Shard packs are not restored, as intended.

**Acknowledgement, recovery and refund (same day).** Checked with a temporary build of this branch with WebView debugging on (same signing key, never committed), reading the plugin's state over DevTools:
- **Acknowledged:** Google reports the Remove Ads purchase `isAcknowledged: true`, so it isn't auto-refunded after 3 days.
- **App closed between paying and the check:** with only `iap_verify` blocked in the page, a 500 pack (`GPA.3397-3825-2239-85799`) was paid and stayed unfinished (not consumed). After a force-stop and relaunch, the game sent it by itself: granted once by the backend, then consumed.
- **Refund:** refunding the Remove Ads test order in Play Console (with the entitlement removed) revoked the purchase and the `no_ads` entitlement on the backend within seconds (a `refund` event). Google's refund notifications do reach the backend for Avalanche Run. After a restart the game read ownership again: Remove Ads not owned, ads on, banner showing.

**Shard pack (same day, same setup, packs on):**
- Google sold `avalanche_shards_500` twice (orders `GPA.3351-4626-4785-63810` and `GPA.3336-9494-4693-27016`). Each was granted once by the backend, so the game **consumes** packs correctly and they can be bought again.
- **No Shards were credited, by design:** both `iap_events` rows have `balance_change` 0 and the wallet stayed at 1,830. The backend team confirmed (2026-12-02) that the Test route never credits real Shards, because the wallet is production. The reply says `test: true`, and the game now toasts "Test purchase worked. Test purchases don't add Shards." instead of claiming "+500 added" (`store.shardsTest`).

## First iPhone purchases (2026-12-02)

Debug build of `feature/ios-build` on the owner's iPhone (Xcode 27.2, signed by Rearden Metals), against the Test route, signed in to the Sandbox tester:
- **Prices:** all six products load. They showed in pesos before the Sandbox sign-in and in dollars after it, since the tester is in the US.
- **Shard pack:** Apple sold `avalanche_shards_500`. The backend logged one `purchase` event (store `apple`, env `test`, `balance_change` 0, as on Android) and the game finished the transaction.
- **Remove Ads:** Apple sold `avalanche_remove_ads` (transaction 2000001274335726). The backend logged one `purchase` event granting `no_ads`, and the game finished the transaction only after that. After a cold relaunch nothing was unfinished, the game never asked for a banner, and the title screen showed none (screenshot checked).
- **Restore:** Apple returned the Remove Ads purchase and the game sent it to the check again. The backend logged `restore` events only, with no second purchase or entitlement. One tap ran the restore twice at once, about half a second apart on the server (two `restore` events). That's harmless, since the backend never grants twice, but the cause isn't found yet.
- **Not tested yet:** an Apple refund. It reaches the game only through App Store Server Notifications, which the backend team still has to connect for this app (see "What we ask of the backend team").

## Next step

- **Pack crediting** can only be seen on the Production route (real Shards), once the backend switches it on for the store release: check the toast, the wallet and the `credited`/`balance` reply then.
- **App Store:** the backend team connects App Store Server Notifications for Apple ID 6841979680; then refund the Sandbox Remove Ads purchase and check that ads come back after a restart.

## Known gaps

- Pack crediting is unverified until the Production route: Test never credits real Shards (see above).
- Apple refunds are untested until the backend connects App Store Server Notifications for Avalanche Run.
- Restore on iOS runs twice per tap (harmless, cause not found).
- A purchase made while signed in to one account and sent again after signing in to another is skipped, since its account token no longer matches. It is sent once the first account signs in again.

## First Production check (2026-12-04)

Debug build of `feature/iap-production` on the owner's iPhone, signed in as avalanche_qa05, bought the 500 Shards pack (Apple Sandbox transaction 2000001275055536). The game showed "Payment received… next time online" and no Shards arrived (balance stayed 55):
- **Backend:** `iap_verify` answered 503 `store_unavailable` in about 1.7 s. Reported to the backend team the same day (likely the production App Store lookup failing before the Sandbox fallback for review accounts).
- **Game (fixed):** Apple returns `appAccountToken` in capitals and the backend's `account_token` is lowercase, so `recover()` skipped the purchase on every launch. It now compares ignoring case (test in tests/run.mjs).
- **Resolved the same day.** The backend now asks Sandbox for the review account when Apple's live App Store refuses (it does while the app isn't on sale). The waiting purchase couldn't be retried on Production: a Test-route build had already resent it (granted on Test at 09:33 UTC, no Shards). Instead, qa05 bought the 500 pack twice on the Production build (transactions 2000001275285067 and 2000001275285215): each was granted on Production with +500 Shards (65 → 1,065).
