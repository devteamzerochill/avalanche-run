// In-app purchases in the phone apps (DECISIONS 93, docs/purchases.md), through
// @capgo/native-purchases and Zero Chill's shared purchase backend
// (docs/shared-iap.md in the zerochill.com project). Remove Ads first; the Shard
// packs follow once the backend sells currency (its IAP-2).
//
// The game never grants anything itself. Before checkout it asks the backend
// what the player owns (iap_owned), whose account_token goes with the purchase so
// it can't be claimed by another account. After the store says purchased, the
// backend checks it with Apple or Google (iap_verify) and grants it once; only
// then is the purchase finished. A purchase that never reached the check stays
// unfinished and is sent again on the next launch with the same request key.
import { CONFIG } from '../config.js';

const plugin = () => (typeof window !== 'undefined' && window.__APP && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativePurchases) || null;
const platform = () => (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || '';
const S = CONFIG.store;
const SELLING = (S.packsOn ? S.packs : []).concat(S.noAds);
const IDS = SELLING.map((p) => p.id);
const consumable = (id) => id !== S.noAds.id;

// The backend's errors after which a purchase is closed for good: finishing it
// stops the store from sending it back every launch. Every other error leaves
// it open to retry (docs/shared-iap.md, error table).
const CLOSE = ['purchase_canceled', 'purchase_refunded'];

// One request key per store purchase, the same on every retry and after a
// restart, so the backend replays its answer instead of granting twice.
async function keyFor(t) {
  const id = t.purchaseToken || t.transactionId || '';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return 'avalanche-' + [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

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

  // Resolves { ok, reason }. reason: 'cancelled', 'pending' (Google's pay-later
  // methods: granted once it clears), 'store', or 'check'.
  async buy(id, live) {
    try {
      await this.owned(live);
    } catch (e) {
      return { ok: false, reason: 'check' };
    }
    if (!this.token) return { ok: false, reason: 'check' };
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

  async deliver(t, live) {
    const google = platform() === 'android';
    const body = { op: 'iap_verify', key: await keyFor(t), store: google ? 'google' : 'apple', product_id: t.productIdentifier };
    if (google) body.purchase_token = t.purchaseToken || t.transactionId;
    else body.transaction_id = t.transactionId;
    let r;
    try {
      r = await live.call('POST', S.api, body, true);
    } catch (e) {
      const error = (e && e.body && e.body.error) || '';
      if (CLOSE.includes(error)) await this.finish(t).catch((err) => console.warn('finish purchase:', err && err.message));
      // Not reached, store unavailable, session lost or still pending: left open for the next launch.
      return { ok: false, reason: error === 'purchase_pending' ? 'pending' : CLOSE.includes(error) ? 'store' : 'check' };
    }
    if (r && (r.status === 'granted' || r.status === 'already_granted')) {
      await this.finish(t).catch((e) => console.warn('finish purchase:', e && e.message));
      return { ok: true, status: r.status };
    }
    return { ok: false, reason: 'check' };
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
        if (t.appAccountToken && t.appAccountToken !== this.token) continue;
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
  async restore(live) {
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
