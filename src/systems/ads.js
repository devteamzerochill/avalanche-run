// Ads in the phone apps (DECISIONS 85, docs/ads.md): Unity LevelPlay through the
// native Ads plugin in mobile/. Everywhere else (web, artifact, playable ad)
// there is no plugin and every call is a no-op.
import { CONFIG } from '../config.js';
import { readInterstitialPolicy } from './ad-config.js';
import { privacy, savePrivacy, consentRegion, adPrivacy } from './privacy.js';

const KEY = 'avalanche-run-ads';
const plugin = () => (typeof window !== 'undefined' && window.__APP && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Ads) || null;
const platform = () => (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || '';

// Pacing survives restarts so closing the app can't dodge or double the cap.
function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch (e) {
    return {};
  }
}

export class Ads {
  constructor() {
    this.p = plugin();
    this.on = false;
    this.bannerShown = null;
    // The account owns Remove Ads (DECISIONS 93): no banner and no ads between
    // runs. Reward videos stay, since the player chooses them (owner, 2026-12-01).
    // null = not read yet: once the shared purchase backend is connected, ads stay
    // off until it answers (its rule). Set by main.readOwned.
    this.noAds = CONFIG.store.api ? null : false;
    this.state = Object.assign({ day: '', runsToday: 0, sinceAd: 0, lastAd: 0 }, load());
    this.keys = this.p && CONFIG.ads[platform()];
    this.policy = CONFIG.remoteConfig.baseUrl ? null : CONFIG.ads;
    this.policyUntil = CONFIG.remoteConfig.baseUrl ? 0 : Infinity;
    if (!this.keys) return;
    if (CONFIG.remoteConfig.baseUrl) {
      const refresh = () => { if (!document.hidden) this.refreshPolicy(); };
      refresh();
      setInterval(refresh, 60000);
      document.addEventListener('visibilitychange', refresh);
    }
    this.p.addListener('banner', (e) => {
      // The banner covers the bottom edge; the menus move up by its height.
      document.documentElement.style.setProperty('--ad', (e.height || 0) + 'px');
    });
  }

  // True in the apps, where the Privacy settings apply.
  get available() {
    return !!this.keys;
  }

  // First launch (DECISIONS 92, as in Bramble Bay): the consent question in the
  // EEA/UK, then on iOS an explainer and Apple's tracking prompt, then LevelPlay
  // starts with the answers. Each question is asked once. A player who declines
  // consent isn't asked about tracking. ask(kind) shows a popup and resolves true/false.
  async start(ask) {
    if (!this.keys || this.starting) return;
    this.starting = true;
    try {
      if (privacy.consent === null && consentRegion()) savePrivacy({ consent: await ask('consent') });
      if (platform() === 'ios' && privacy.consent !== false) {
        const t = await this.p.trackingStatus().catch(() => ({}));
        if (t.status === 'notDetermined') {
          await ask('tracking');
          await this.p.requestTracking().catch(() => {});
        }
      }
    } catch (e) {
      console.warn('privacy questions failed:', e && e.message);
    }
    this.p
      .start(Object.assign({}, this.keys, adPrivacy()))
      .then(() => (this.on = true))
      .catch((e) => console.warn('ads off:', e && e.message));
  }

  // Settings' Privacy choices and Do Not Sell switch.
  setPrivacy(changes) {
    savePrivacy(changes);
    if (this.p && this.keys) this.p.privacy(adPrivacy()).catch(() => {});
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch (e) {}
  }

  // A solo run ended (races and rematches never count).
  runEnded(day) {
    const s = this.state;
    if (s.day !== day) Object.assign(s, { day, runsToday: 0 });
    s.runsToday++;
    s.sinceAd++;
    this.save();
  }

  async refreshPolicy() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      this.policy = await readInterstitialPolicy(CONFIG.remoteConfig);
      this.policyUntil = Date.now() + 60000;
    } catch {
      this.policy = null;
      this.policyUntil = 0;
    } finally {
      this.refreshing = false;
    }
  }

  interstitialDue() {
    const s = this.state;
    const a = this.policy;
    if (!a?.interstitialsEnabled || Date.now() >= this.policyUntil) return false;
    return this.on && this.noAds === false && s.runsToday > a.freeRunsPerDay && s.sinceAd >= a.everyRuns && Date.now() - s.lastAd >= a.gapSeconds * 1000;
  }

  // Resolves once the ad has closed (or straight away if none was ready).
  async showInterstitial() {
    if (!this.interstitialDue()) return false;
    const r = await this.p.showInterstitial().catch(() => ({}));
    if (r.shown) this.markShown();
    return !!r.shown;
  }

  // Resolves { shown, rewarded }. The reward is credited by the server, never
  // here; `userId` rides along to LevelPlay's server callback.
  async showRewarded(userId) {
    if (!this.on) return { shown: false, rewarded: false };
    const r = await this.p.showRewarded(userId ? { userId } : {}).catch(() => ({}));
    if (r.shown) this.markShown();
    return { shown: !!r.shown, rewarded: !!r.rewarded };
  }

  // Any full-screen ad restarts the interstitial count and gap.
  markShown() {
    Object.assign(this.state, { sinceAd: 0, lastAd: Date.now() });
    this.save();
  }

  rewardedReady() {
    return this.on ? this.p.isReady().then((r) => !!r.rewarded).catch(() => false) : Promise.resolve(false);
  }

  // Called every frame with whether the banner may show; talks to the plugin only on change.
  banner(want) {
    want = !!(want && this.on && this.noAds === false);
    if (!this.p || want === this.bannerShown) return;
    this.bannerShown = want;
    this.p.setBanner({ visible: want }).catch(() => {});
  }
}
