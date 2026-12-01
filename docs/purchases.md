# In-app purchases: Remove Ads, then Shard packs

Owner decisions (DECISIONS 93):
- 2026-11-26: the Android and iOS apps sell Shard packs and a no-ads purchase through Google Play and the App Store. The game never credits anything itself.
- 2026-12-01: purchases go through **Zero Chill's shared purchase backend**, the one built for every Zero Chill game (contract: `docs/shared-iap.md` in the zerochill.com Lovable project). That gives one store check and one refund path for all games. The separate `/api/public/store-purchase` route proposed earlier is dropped.
- 2026-12-01: Remove Ads costs **$9.99**, like the other games, and is a **store purchase only** (no Shards option). It turns off the banner and the ads between runs; the optional reward videos stay, because the player chooses them.
- 2026-12-01: **Remove Ads first.** The Shard packs follow once the shared backend sells currency (its IAP-2).

**Status:** the game side is built (branch `feature/in-app-purchases`). Nothing can be bought until the backend team gives Avalanche Run its own route (`CONFIG.store.api`, `null` until then). While it's `null` the Shards tab doesn't show and ads behave as before.

## What is sold

| Store product id | Type | Gives | US price | When |
|---|---|---|---|---|
| `avalanche_remove_ads` | non-consumable | `no_ads` on this account | $9.99 | first |
| `shards_500` | consumable | 500 Shards | $4.99 | IAP-2 |
| `shards_1500` | consumable | 1,500 Shards | $14.99 | IAP-2 |
| `shards_2500` | consumable | 2,500 Shards | $24.99 | IAP-2 |
| `shards_5000` | consumable | 5,000 Shards | $49.99 | IAP-2 |
| `shards_10000` | consumable | 10,000 Shards | $99.99 | IAP-2 |

- `avalanche_remove_ads` follows the shared `<game>_remove_ads` rule; the same id on both stores.
- The packs match https://zerochill.com/ledger#buy-shards at 100 Shards per $1, with no bonus and no first-purchase double. Their ids are placeholders until the backend team confirms the pattern. They stay hidden until `CONFIG.store.packsOn` is turned on.
- Ids, amounts and fallback prices live in `CONFIG.store` (`src/config.js`). The stores show the player's local price.

## Where players see it

Shop › **Shards** tab, in the apps only, once the route exists. It holds Remove Ads (store price, or "Owned"), Restore purchases (Apple 3.1.1) and, with IAP-2, the five packs. Signed-out players are sent to sign in. The store's own payment sheet confirms the money.

## How a purchase flows (`src/systems/purchases.js`)

1. **Before checkout,** the app calls `iap_owned` and passes its `account_token` to the store as `appAccountToken` (Google: the obfuscated account id). The backend refuses a purchase without it.
2. **After the store says purchased,** the app calls `iap_verify` with a request key derived from the store purchase (a SHA-256 of the purchase token or transaction id), so a retry or a restart always sends the same key and the backend replays its answer instead of granting twice.
   - iOS sends `store: "apple"`, `product_id`, `transaction_id` (StoreKit 2 `transaction.id`).
   - Android sends `store: "google"`, `product_id`, `purchase_token`.
3. **Only after `granted` or `already_granted`** does the app finish the purchase: `finishTransaction` on iOS; `acknowledgePurchase` for Remove Ads and `consumePurchase` for packs on Android.
   - `purchase_canceled` or `purchase_refunded`: the purchase is finished too, so it stops coming back, and nothing is granted.
   - Any other error, or no answer: left unfinished and sent again on the next launch or sign-in. Google refunds anything left unacknowledged for 3 days.
4. **Ownership** comes only from `iap_owned`: once per sign-in, after a purchase and after Restore. While the route exists but hasn't answered yet, the banner and the ads between runs stay off (the backend team's rule).

Restore purchases sends every current Remove Ads purchase on the store account through `iap_verify` again (`already_granted`, never a second grant), then reads `iap_owned`.

## What we ask of the backend team

1. **An Avalanche Run route** for `iap_owned` and `iap_verify`. The game signs in with the player's zerochill.com Supabase session and sends it as `Authorization: Bearer <access token>` (it doesn't use Last Run Legends' envelope). It has no LRL-style `session_id`: tell us what to send instead, or drop it for Avalanche Run. The apps call from `https://localhost` (Android) and `capacitor://localhost` (iOS), so the route needs CORS for those.
2. **The product** in `iap_products`: `avalanche_remove_ads`, non-consumable, granting `no_ads`, for Apple and Google. Bundle id and package name: `com.zerochill.avalancherun`.
3. **IAP-2:** the five Shard packs, crediting the shared Shards wallet, and the product id pattern.
4. **The privacy policy** says "Shards are bought on zerochill.com, not in the game". Once purchases are live it should say they can be bought in the app through the App Store or Google Play, and list the purchase data (product, transaction id, time).

## What we ask of the owner

- **Play Console:** upload an Android build with the purchase package (it brings Google Play Billing) to a testing track; Google won't allow one-time products before that. Then create `avalanche_remove_ads` ($9.99, one-time). License testers for testing.
- **App Store Connect:** create `avalanche_remove_ads` ($9.99, non-consumable) and a sandbox account. The first in-app purchase is submitted with the next app version, with a screenshot of the in-game purchase screen.

## Known gaps

- The request and error format follows the Last Run Legends contract (`error` in the reply body); Avalanche Run's route may differ once the backend team sends it.
- The iOS side is uncompiled until the Mac build, as with the ads plugin.
- A purchase made while signed in to one account and sent again after signing in to another is skipped, since its account token no longer matches. It is sent once the first account signs in again.
