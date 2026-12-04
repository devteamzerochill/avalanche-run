// In-app purchases in the phone apps (DECISIONS 93, docs/purchases.md), through
// @capgo/native-purchases and Zero Chill's shared purchase backend (its Avalanche
// Run route, CONFIG.store.api). Remove Ads first; the Shard packs follow once the
// backend sells currency (its IAP-2).
//
// The game never grants anything itself. Before checkout it asks the backend
// what the player owns (iap_owned), whose account_token goes with the purchase so
// it can't be claimed by another account. After the store says purchased, the
// backend checks it with Apple or Google (iap_verify) and grants it once; only
// then is the purchase finished. A purchase that never reached the check stays
// unfinished and is sent again on the next launch; the backend never grants twice
// (a repeat answers already_granted), so resending is safe.
import { CONFIG } from '../config.js';

const plugin = () => (typeof window !== 'undefined' && window.__APP && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativePurchases) || null;
const platform = () => (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || '';
const S = CONFIG.store;
const SELLING = (S.packsOn ? S.packs : []).concat(S.noAds);
const IDS = SELLING.map((p) => p.id);
const consumable = (id) => id !== S.noAds.id;


export class Purchases {
  constructor() {
    this.p = plugin();
    this.prices = {};
    this.token = null; // the backend's account_token for the signed-in player
  }

  // Only in the apps, and only once the backend has given Avalanche Run a route.
  get available() {
    return !!(this.p && S.api);
  }

  // The store's own price text ("₱559.00"), once loaded; the dollar price until then.
  price(id) {
    const it = SELLING.find((p) => p.id === id);
    return this.prices[id] || '$' + it.usd;
  }

  async loadPrices() {
    if (!this.available || this.loaded) return;
    try {
      const r = await this.p.getProducts({ productIdentifiers: IDS, productType: 'inapp' });
      (r.products || []).forEach((x) => (this.prices[x.identifier] = x.priceString));
      this.loaded = true;
    } catch (e) {
      console.warn('store prices:', e && e.message);
    }
  }

  // What the player owns (['no_ads'] or []), straight from the backend; throws if it can't be read.
  async owned(live) {
    const r = await live.call('POST', S.api, { op: 'iap_owned' }, true);
    this.token = r.account_token || null;
    return r.entitlements || [];
  }

  // Resolves { ok, reason, message }. reason: 'cancelled', 'pending' (Google's
  // pay-later methods: granted once it clears), 'store', 'refused' (never valid:
  // message is the backend's text for the player), 'check' (paid, but not checked
  // yet: it goes through later) or 'server' (the backend couldn't be reached
  // before checkout, so nothing was charged).
  async buy(id, live) {
    try {
      await this.owned(live);
    } catch (e) {
      console.warn('iap_owned:', e && e.message);
      return { ok: false, reason: 'server' };
    }
    if (!this.token) return { ok: false, reason: 'server' };
    let t;
    try {
      t = await this.p.purchaseProduct({
        productIdentifier: id,
        productType: 'inapp',
        appAccountToken: this.token, // Apple appAccountToken / Google obfuscated account id
        isConsumable: consumable(id),
        autoAcknowledgePurchases: false,
      });
    } catch (e) {
      const m = (e && (e.code || e.message)) || '';
      return { ok: false, reason: /cancel/i.test(m) ? 'cancelled' : /pending/i.test(m) ? 'pending' : 'store' };
    }
    return this.deliver(t, live);
  }

  // The backend answers ok, or a refusal that is final (fake, refunded, another
  // app or environment: finish it so the store stops sending it back) or not
  // (pending, another account signed in: leave it for a later launch). Faults
  // (401, 503, any other error status, no answer) leave it unfinished too.
  async deliver(t, live) {
    const google = platform() === 'android';
    const body = { op: 'iap_verify', store: google ? 'google' : 'apple', product_id: t.productIdentifier };
    if (google) body.purchase_token = t.purchaseToken || t.transactionId;
    else body.transaction_id = t.transactionId;
    let r;
    try {
      r = await live.call('POST', S.api, body, true);
    } catch (e) {
      r = e && e.body && e.body.ok === false ? e.body : null; // a refusal sent with an error status
      if (!r) return { ok: false, reason: 'check' };
    }
    if (r && r.ok && (r.status === 'granted' || r.status === 'already_granted')) {
      await this.finish(t).catch((e) => console.warn('finish purchase:', e && e.message));
      // A pack's reply also says how many Shards this call added (0 on a resend)
      // and the wallet balance now, which can be negative after a refund.
      // The Test route grants but never credits real Shards (backend team, 2026-12-02); it says so with `test`.
      const out = { ok: true, status: r.status, test: r.test === true };
      if (Number.isFinite(r.credited)) out.credited = r.credited;
      if (Number.isFinite(r.balance)) out.balance = r.balance;
      return out;
    }
    if (r && r.ok === false && r.final) {
      await this.finish(t).catch((e) => console.warn('finish purchase:', e && e.message));
      return { ok: false, reason: 'refused', message: r.message || '' };
    }
    return { ok: false, reason: r && r.reason === 'purchase_pending' ? 'pending' : 'check' };
  }

  finish(t) {
    if (platform() !== 'android') return this.p.finishTransaction({ transactionId: t.transactionId });
    const purchaseToken = t.purchaseToken || t.transactionId;
    return consumable(t.productIdentifier) ? this.p.consumePurchase({ purchaseToken }) : this.p.acknowledgePurchase({ purchaseToken });
  }

  // On launch and after signing in: send anything bought but not yet checked.
  // Only purchases made from this account (or with no account recorded).
  async recover(live) {
    if (!this.available || !live || !live.session || this.recovering) return false;
    this.recovering = true;
    let any = false;
    try {
      if (!this.token) await this.owned(live);
      const { transactions } = await this.p.getUnfinishedTransactions();
      for (const t of transactions || []) {
        if (!IDS.includes(t.productIdentifier)) continue;
        // Apple hands the token back in capitals; the backend's is lowercase.
        if (t.appAccountToken && t.appAccountToken.toLowerCase() !== String(this.token).toLowerCase()) continue;
        if ((await this.deliver(t, live)).ok) any = true;
      }
    } catch (e) {
      console.warn('purchase recovery:', e && e.message);
    } finally {
      this.recovering = false;
    }
    return any;
  }

  // Restore Purchases (Apple 3.1.1): Remove Ads is the only thing to restore.
  // Each store purchase goes to the check again (already_granted, never a second
  // grant). Resolves true if the store had a Remove Ads purchase.
  restore(live) {
    // One at a time: a second tap while Apple's sheet is up joins the first.
    if (!this.restoring) this.restoring = this.restoreOnce(live).finally(() => (this.restoring = null));
    return this.restoring;
  }

  async restoreOnce(live) {
    await this.p.restorePurchases().catch(() => {});
    const { purchases } = await this.p.getPurchases({ productType: 'inapp', onlyCurrentEntitlements: true });
    let found = false;
    for (const t of purchases || []) {
      if (t.productIdentifier !== S.noAds.id) continue;
      found = true;
      await this.deliver(t, live);
    }
    return found;
  }
}
