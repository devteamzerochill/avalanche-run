# In-app purchases: Remove Ads, then Shard packs

Owner decisions (DECISIONS 93):
- 2026-11-26: the Android and iOS apps sell Shard packs and a no-ads purchase through Google Play and the App Store. The game never credits anything itself.
- 2026-12-01: purchases go through **Zero Chill's shared purchase backend**, the one built for every Zero Chill game (contract: `docs/shared-iap.md` in the zerochill.com Lovable project). That gives one store check and one refund path for all games. The separate `/api/public/store-purchase` route proposed earlier is dropped.
- 2026-12-01: Remove Ads costs **$9.99**, like the other games, and is a **store purchase only** (no Shards option). It turns off the banner and the ads between runs; the optional reward videos stay, because the player chooses them.
- 2026-12-01: **Remove Ads first.** The Shard packs follow once the shared backend sells currency (its IAP-2). **IAP-2 is live on the Test route** (backend team, 2026-12-01).

**Status:** the game side is built (branch `feature/in-app-purchases`) and points at the backend's Avalanche Run **Test** route, `POST https://zerochill.com/api/avalanche/iap/test` (`CONFIG.store.api`). It is live (published 2026-12-01) and accepts only Apple Sandbox / TestFlight and Google license-tester purchases. The **Production** route, `POST https://zerochill.com/api/avalanche/iap/prod`, has the same contract but answers 403 `iap_off` until the backend team approves the store release; switch `CONFIG.store.api` to it for that release. On Production, Apple Sandbox purchases count only for the App Review demo account, so TestFlight testers can't unlock Remove Ads on their real accounts. With `api` set to `null`, the Shards tab doesn't show and ads behave as before.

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
- The packs match https://zerochill.com/ledger#buy-shards at 100 Shards per $1, with no bonus and no first-purchase double. The backend team confirmed these ids (Apple product ids are unique across the whole Apple account, so the game prefix is required). They stay hidden until `CONFIG.store.packsOn` is turned on.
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

1. ~~Publish the Test route~~ (live 2026-12-01). **Switch on the Production route** once the store release is approved.
2. **Store access:** the backend's server checks purchases only in its own App Store Connect and Play Console. Avalanche Run is in the Zero Chill organisation Play Console (owner, 2026-12-01), the one they use; we asked them to confirm their service account sees the new app (an account added per app doesn't see apps created later; it needs View financial data and Manage orders). The Apple team is still to tell them. Until they confirm, every `iap_verify` fails and purchases stay unfinished.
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
- **App Store Connect:** create `avalanche_remove_ads` ($9.99, non-consumable) and a sandbox account.
- **Shard packs:** create the five consumables in Play Console and App Store Connect: `avalanche_shards_500` ($4.99), `avalanche_shards_1500` ($14.99), `avalanche_shards_2500` ($24.99), `avalanche_shards_5000` ($49.99), `avalanche_shards_10000` ($99.99). Then we turn on `CONFIG.store.packsOn` (owner, 2026-12-01: on once the products exist, so no button points at a missing product). The first in-app purchase is submitted with the next app version, with a screenshot of the in-game purchase screen.

## Next step (2026-12-01)

Waiting for the backend team to confirm their Google access to Avalanche Run (item 2). Then the license-tester test on an Android device or BlueStacks with the signed v0.0.1 (build 2) release APK (it matches the Play upload; the debug APK has another key): open Shop › Shards, the owner taps the price and Buy in Google's sheet themselves, then check the grant, the acknowledgement, banner and ads between runs off, reward videos still on, then restart and Restore with no second grant.

## Known gaps

- Tested 2026-12-01 on BlueStacks with the signed v0.0.1 (build 2): Google Play returns `avalanche_remove_ads` with its local price (₱715.00). No purchase yet: it waits for the backend's Play Console access (item 2 above), so grant, acknowledge and Restore are unverified.
- The iOS side is uncompiled until the Mac build, as with the ads plugin.
- A purchase made while signed in to one account and sent again after signing in to another is skipped, since its account token no longer matches. It is sent once the first account signs in again.
