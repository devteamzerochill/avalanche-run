// Direct connection to the zerochill.com backend (Lovable Cloud, Supabase REST)
// for testing the game outside the website. It plays the website's part of the
// bridge in-process: same messages in, same answers out, so the game's screens
// and save statuses behave exactly as they will on zerochill.com.
//
// Opt-in with ?live. Every write is real: counted runs show on the public daily
// board. Only the public app key is used; the player's password goes straight
// to the auth endpoint and is never stored. The session lives in sessionStorage,
// so it ends with the browser tab; in the apps it stays (localStorage).
import { CONFIG } from '../config.js';

const GAME = 'avalanche_run';
const SESSION_KEY = 'avalanche-run-live-session';
const store = () => (APP ? localStorage : sessionStorage);
const SSO_PENDING_KEY = 'avalanche-run-sso-pending'; // verifier and state while the player is in the browser
const SSO_SCOPE = 'openid email profile offline_access';
const RETRY_DELAYS = [700, 1400, 2800, 5600]; // the website's helper: five attempts in all
// A request that hasn't answered in this long is given up, so the retries above can run.
// Weak mobile data often stalls a request instead of failing it, which used to hang it forever.
const TIMEOUT_MS = 12000;
// Scores that couldn't be sent (no connection) wait here on the phone and go out once it's
// back. Only until the end of their UTC day: the board files a score by when it arrives.
const UNSENT_KEY = 'avalanche-run-unsent';

// Renewing a session gets far longer: Zero Chill sign-in retires the old refresh token on
// every renewal, so giving up on one the server completed would strand the player with a
// spent token (and a reused one can end the session). Measured 6 s and over 12 s on an iPhone.
const RENEW_TIMEOUT_MS = 45000;

// AbortSignal.timeout is missing before iOS 16 (the app supports iOS 15).
function timeout(ms = TIMEOUT_MS) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function utcDateKey() {
  return new Date().toISOString().slice(0, 10);
}

// The phone apps (tools/build.mjs writes dist/app/ with window.__APP): always
// live, with a sign-in screen first and a session that outlasts the app.
export const APP = typeof window !== 'undefined' && !!window.__APP;

// The apps hide the phone's status bar (clock, battery) for a full-screen game
// (owner, 2026-11-26); the navigation bar stays, since the banner sits above it.
if (APP) {
  const bars = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SystemBars;
  if (bars) bars.hide({ bar: 'StatusBar' }).catch(() => {});
}

// ?live talks to zerochill.com; ?live=local to the local Supabase in supabase/.
export function liveTarget() {
  const q = new URLSearchParams(location.search);
  if (!q.has('live') && !APP) return null;
  const t = q.get('live') === 'local' ? CONFIG.online.local : CONFIG.online;
  return t && t.url && t.anonKey ? t : null;
}

export function liveRequested() {
  return !!liveTarget();
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomB64 = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const plugins = () => (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins) || {};

// The signed-in player from an access token's claims (an OAuth token reply has no user object).
function tokenUser(token) {
  try {
    const c = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return { id: c.sub, email: c.email };
  } catch (err) {
    return null;
  }
}

class ApiError extends Error {
  constructor(status, body) {
    super((body && (body.message || body.msg || body.error_description || body.error)) || 'HTTP ' + status);
    this.status = status;
    this.code = body && body.code;
    this.body = body;
  }
}

export class LiveBackend {
  constructor(reply) {
    this.reply = reply; // (msg) => void, delivers a page-to-game message
    const target = liveTarget();
    this.url = target.url.replace(/\/$/, '');
    this.key = target.anonKey;
    // The profile APIs (submit_avalanche_run and friends) exist only where the
    // slice 1 migration is applied.
    this.profileApi = !!target.profile;
    this.session = this.loadSession();
    this.runs = new Map(); // attempt -> server run id
    this.startSeq = 0;
    this.sending = new Set(); // keys of scores being sent right now
    this.sso = APP && target.sso && plugins().Browser && plugins().App ? target.sso : null;
    if (this.sso) this.listenSso();
    // Back online, or back in the app: send what's waiting.
    if (typeof window !== 'undefined') window.addEventListener('online', () => this.flushUnsent());
    if (plugins().App) plugins().App.addListener('resume', () => this.flushUnsent());
  }

  // --- session ---------------------------------------------------------------
  loadSession() {
    try {
      const s = JSON.parse(store().getItem(SESSION_KEY) || 'null');
      return s && s.access_token ? s : null;
    } catch (err) {
      return null;
    }
  }

  saveSession(s) {
    const previousId = this.session?.user?.id;
    // kind 'oauth': from Zero Chill sign-in, refreshed at the OAuth token endpoint.
    this.session = s && s.access_token ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), user: s.user ? { id: s.user.id, email: s.user.email } : null, kind: s.kind || 'password' } : null;
    if (previousId !== this.session?.user?.id) this.nameLookup = null;
    try {
      if (this.session) store().setItem(SESSION_KEY, JSON.stringify(this.session));
      else store().removeItem(SESSION_KEY);
    } catch (err) {
      /* private mode: the session just lasts for this page */
    }
  }

  get email() {
    return this.session && this.session.user ? this.session.user.email : '';
  }

  async auth(grant, body) {
    const res = await fetch(this.url + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST',
      signal: timeout(grant === 'refresh_token' ? RENEW_TIMEOUT_MS : TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', apikey: this.key },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json);
    return json;
  }

  // OAuth token endpoint (form-encoded, as the handoff specifies).
  async oauthToken(params) {
    const res = await fetch(this.url + '/auth/v1/oauth/token', {
      method: 'POST',
      signal: timeout(params.grant_type === 'refresh_token' ? RENEW_TIMEOUT_MS : TIMEOUT_MS),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', apikey: this.key },
      body: new URLSearchParams(params).toString(),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json);
    return json;
  }

  // Zero Chill sign-in (docs/sign-in.md): zerochill.com in the phone's own browser, then
  // back through the app link with a code. Resolves once signed in; rejects with
  // .code 'cancelled' (browser closed), 'denied', 'state' or the server's message.
  async signInSso() {
    // Already waiting for the browser (a second tap while the sheet slides up): same sign-in.
    if (this.ssoWait) return this.ssoWait.promise;
    const verifier = randomB64(48);
    const state = randomB64(16);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    try {
      // localStorage, not memory: the phone may close the app while the player is in the browser.
      localStorage.setItem(SSO_PENDING_KEY, JSON.stringify({ verifier, state }));
    } catch (err) {}
    this.ssoPending = { verifier, state };
    const q = new URLSearchParams({ client_id: this.sso.clientId, response_type: 'code', redirect_uri: this.sso.redirect, scope: SSO_SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' });
    const url = this.url + '/auth/v1/oauth/authorize?' + q.toString().replace(/\+/g, '%20');
    const wait = {};
    wait.promise = new Promise((resolve, reject) => Object.assign(wait, { resolve, reject }));
    this.ssoWait = wait;
    plugins().Browser.open({ url }).catch((err) => this.ssoEnd(err));
    return wait.promise;
  }

  listenSso() {
    const { App, Browser } = plugins();
    App.addListener('appUrlOpen', (e) => this.ssoReturn(e && e.url));
    // Opened by the link itself (the app was closed while the player signed in).
    if (App.getLaunchUrl) App.getLaunchUrl().then((r) => r && this.ssoReturn(r.url)).catch(() => {});
    // The player closed the browser. The link can land just after, so wait a moment.
    Browser.addListener('browserFinished', () => {
      if (this.ssoWait) setTimeout(() => this.ssoEnd(Object.assign(new Error('cancelled'), { code: 'cancelled' })), 2500);
    });
  }

  async ssoReturn(url) {
    if (!url || !url.startsWith(this.sso.redirect)) return;
    plugins().Browser.close().catch(() => {});
    let pending = this.ssoPending;
    try {
      pending = pending || JSON.parse(localStorage.getItem(SSO_PENDING_KEY) || 'null');
      localStorage.removeItem(SSO_PENDING_KEY);
    } catch (err) {}
    this.ssoPending = null;
    const p = new URLSearchParams(url.split('?')[1] || '');
    const fail = (code, msg) => this.ssoEnd(Object.assign(new Error(msg || code), { code }));
    if (!pending || p.get('state') !== pending.state) return fail('state');
    if (p.get('error')) return fail(p.get('error') === 'access_denied' ? 'denied' : p.get('error'), p.get('error_description'));
    try {
      const n = await this.oauthToken({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: this.sso.redirect, client_id: this.sso.clientId, code_verifier: pending.verifier });
      this.saveSession({ ...n, kind: 'oauth', user: n.user || tokenUser(n.access_token) });
      this.pushAll();
      this.flushUnsent();
      this.ssoEnd(null);
    } catch (err) {
      this.ssoEnd(err);
    }
  }

  // Settle the waiting signInSso() once (a late "browser closed" after success is ignored).
  ssoEnd(err) {
    const w = this.ssoWait;
    this.ssoWait = null;
    if (!w) return;
    if (err) w.reject(err);
    else w.resolve();
  }

  get riderName() {
    return this.nameLookup?.name || (this.email || '').split('@')[0];
  }

  // The profile and welcome share one lookup, including after restoring a session.
  playerName() {
    const id = this.session?.user?.id;
    if (!id) return Promise.resolve(this.riderName);
    if (this.nameLookup) return this.nameLookup.promise;
    const lookup = this.nameLookup = {};
    lookup.promise = this.call('GET', '/rest/v1/profiles?select=display_name,username&id=eq.' + encodeURIComponent(id), null, true)
      .catch(() => null)
      .then((rows) => {
        if (this.nameLookup !== lookup) return ''; // signed out or switched accounts while waiting
        if (!rows) {
          this.nameLookup = null; // let the next refresh retry after a connection failure
          return this.riderName;
        }
        const initial = this.riderName;
        lookup.name = rows[0]?.display_name?.trim() || rows[0]?.username?.trim();
        if (this.riderName !== initial) this.onRiderName?.();
        return this.riderName;
      });
    return lookup.promise;
  }

  async signIn(email, password) {
    this.saveSession(await this.auth('password', { email, password }));
    this.pushAll();
    this.flushUnsent();
  }

  async signOut() {
    const token = this.session && this.session.access_token;
    // A Zero Chill sign-in is only forgotten here (the handoff): /logout would end the player's website session too.
    const oauth = this.session && this.session.kind === 'oauth';
    this.saveSession(null);
    if (token && !oauth) fetch(this.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: this.key, Authorization: 'Bearer ' + token } }).catch(() => {});
    this.pushAll();
  }

  // Refresh a session that is about to expire; false means sign in again.
  async fresh(force) {
    const s = this.session;
    if (!s) return false;
    if (!force && s.expires_at - 60 > Date.now() / 1000) return true;
    if (this.refreshing) return this.refreshing;
    // Refresh tokens rotate: always keep the new one.
    const renew = s.kind === 'oauth' ? this.oauthToken({ grant_type: 'refresh_token', refresh_token: s.refresh_token, client_id: this.sso ? this.sso.clientId : CONFIG.online.sso.clientId }).then((n) => ({ ...n, kind: 'oauth', user: n.user || tokenUser(n.access_token) || s.user })) : this.auth('refresh_token', { refresh_token: s.refresh_token });
    this.refreshing = renew
      .then((n) => {
        if (this.session !== s) return false;
        this.saveSession(n);
        return true;
      })
      .catch((err) => {
        if (this.session === s && err.status >= 400 && err.status < 500) this.saveSession(null);
        return false;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  // --- REST --------------------------------------------------------------------
  async call(method, path, body, needsUser) {
    if (needsUser && !(await this.fresh())) throw new ApiError(401, { message: 'not authenticated', code: 'SESSION' });
    for (let pass = 0; pass < 2; pass++) {
      // A full URL is a website route (signed with the same session), not the database.
      const site = /^https:/.test(path);
      const headers = { 'Content-Type': 'application/json' };
      // Only the database takes the public key. Website routes allow just
      // Authorization and Content-Type from the app, so an extra header makes the
      // WebView block the call before it is sent.
      if (!site) headers.apikey = this.key;
      if (this.session) headers.Authorization = 'Bearer ' + this.session.access_token;
      const res = await fetch(site ? path : this.url + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: timeout() });
      const json = await res.json().catch(() => null);
      if (res.ok) return json;
      // An expired token: refresh once and repeat the same request.
      if (res.status === 401 && pass === 0 && this.session && (await this.fresh(true))) continue;
      throw new ApiError(res.status, json);
    }
    return null;
  }

  rpc(name, args, needsUser) {
    return this.call('POST', '/rest/v1/rpc/' + name, args || {}, needsUser);
  }

  // --- the website's part of the bridge -------------------------------------------
  receive(m) {
    if (m.type === 'hello' || m.type === 'refresh') this.pushAll();
    if (m.type === 'hello') this.flushUnsent();
    else if (m.type === 'attempt_start') this.startRun(m.attempt);
    else if (m.type === 'attempt_end' || m.type === 'retry') this.submit(m);
    else if ((m.type === 'buy' || m.type === 'select') && this.profileApi) this.item(m);
  }

  async item(m) {
    let res = null;
    try {
      res = await this.rpc(m.type === 'buy' ? 'buy_avalanche_item' : 'select_avalanche_item', { p_type: m.itemType, p_id: m.id }, true);
    } catch (err) {
      res = { ok: false, reason: err.message };
    }
    this.send({ type: 'item_result', action: m.type, itemType: m.itemType, id: m.id, ok: !!(res && res.ok), reason: (res && res.reason) || '' });
    if (res && res.profile) this.send({ type: 'profile', profile: res.profile });
  }

  send(msg) {
    this.reply(Object.assign({ source: 'zerochill', protocol: 1 }, msg));
  }

  async pushAll() {
    const id = this.session?.user?.id;
    this.send({ type: 'session', signedIn: !!this.session });
    if (id) this.playerName();
    const [board, bars, best, profile] = await Promise.all([
      this.rpc('landing_board', { p_game: GAME, p_limit: 25 }).catch(() => null),
      this.rpc('daily_pop_bars', {}).catch(() => null),
      this.dailyBest().catch(() => null),
      this.profileApi && this.session ? this.rpc('get_avalanche_profile', {}, true).catch(() => null) : null,
    ]);
    if (id !== this.session?.user?.id) {
      if (!this.session) this.send({ type: 'session', signedIn: false });
      return;
    }
    if (this.profileApi) this.send({ type: 'profile', profile });
    this.send({ type: 'board', board });
    this.send({ type: 'bars', bar: Array.isArray(bars) ? bars.find((b) => b && b.game_id === GAME) || null : null });
    this.send({ type: 'daily_best', best });
  }

  async dailyBest() {
    if (!this.session || !this.session.user) return null;
    // Filter by user too: an admin account can read every player's rows.
    const rows = await this.call('GET', '/rest/v1/avalanche_run_daily_scores?select=best_distance&date_key=eq.' + utcDateKey() + '&user_id=eq.' + this.session.user.id, null, true);
    return Array.isArray(rows) && rows[0] ? rows[0].best_distance : null;
  }

  // --- rewarded videos (DECISIONS 86, docs/ads.md) ------------------------------
  // A one-use ticket for doubling a counted run; its id goes to LevelPlay as the user id.
  adTicket(key) {
    return this.rpc('start_avalanche_ad_reward', { p_kind: 'double', p_key: key }, true);
  }

  // Asks about a ticket until LevelPlay's callback has paid it or `ms` have passed.
  async adCredited(ticket, ms) {
    const until = Date.now() + ms;
    for (;;) {
      const r = await this.rpc('get_avalanche_ad_reward', { p_ticket: ticket }, true).catch(() => null);
      if (r && r.status === 'credited') {
        if (r.profile) this.send({ type: 'profile', profile: r.profile });
        return r;
      }
      if (Date.now() >= until) return r;
      await wait(1000);
    }
  }

  // Best effort, like the website: play never waits for this.
  async startRun(attempt) {
    const seq = ++this.startSeq;
    if (!this.session) return;
    try {
      const id = await this.rpc('start_game_run', { p_game: GAME }, true);
      if (seq === this.startSeq && typeof id === 'string') this.runs.set(attempt, id);
    } catch (err) {
      console.warn('start_game_run failed:', err.message);
    }
  }

  async submit(m) {
    const args = { p_distance: Math.max(0, Math.round(m.score)), p_key: m.key };
    const run = this.runs.get(m.attempt);
    if (run) args.p_run_id = run;
    // Metres ridden, apart from the score: the site's Daily Reward bar and run
    // check measure metres, while the score also carries trick points (DECISIONS 65).
    // submit_avalanche_run reads them from p_stats.distance and has no p_metres.
    if (this.profileApi) args.p_stats = m.stats || {};
    else if (m.stats && Number.isFinite(m.stats.distance)) args.p_metres = Math.max(0, Math.floor(m.stats.distance));
    // Written to the phone before the first try, so closing the game while it saves (even
    // before "no connection" shows) can't lose it; removed once the server has answered.
    const kept = this.queueUnsent(m.attempt, args);
    this.sending.add(args.p_key);
    const res = await this.sendRun(args);
    this.sending.delete(args.p_key);
    // Never reached the server, or the session lapsed: it stays and goes out later.
    const keep = (res.status === 'failed' && res.retryable) || res.status === 'signin';
    if (kept && !keep) this.dropUnsent(args.p_key);
    const queued = kept && keep && res.status !== 'signin';
    this.send({ type: 'submit_result', attempt: m.attempt, status: res.status, reason: res.reason, result: res.result, queued });
    this.pushAll();
  }

  // One score, with the website helper's retries. retryable: it never got an answer.
  async sendRun(args) {
    let status = 'failed';
    let reason = '';
    let result = null;
    let retryable = false;
    for (let i = 0; i < 5; i++) {
      try {
        result = await this.rpc(this.profileApi ? 'submit_avalanche_run' : 'submit_avalanche_score', args, true);
        retryable = false;
        if (result && result.rejected) {
          status = 'rejected';
          reason = result.reason || '';
        } else if (result && result.duplicate) status = 'duplicate';
        else if (result && result.counted) status = 'counted';
        else reason = 'unexpected response';
        break;
      } catch (err) {
        reason = err.message;
        if (err.code === 'SESSION' || /not authenticated/i.test(err.message)) {
          status = 'signin';
          break;
        }
        // Database exceptions (P0...) and client errors won't change on a retry.
        if ((err.code && String(err.code).startsWith('P0')) || (err.status >= 400 && err.status < 500)) break;
        retryable = true;
        if (i < 4) await wait(RETRY_DELAYS[i]);
      }
    }
    return { status, reason, result, retryable };
  }

  loadUnsent() {
    try {
      const q = JSON.parse(store().getItem(UNSENT_KEY) || '[]');
      return Array.isArray(q) ? q : [];
    } catch (err) {
      return [];
    }
  }

  saveUnsent(q) {
    try {
      if (q.length) store().setItem(UNSENT_KEY, JSON.stringify(q));
      else store().removeItem(UNSENT_KEY);
    } catch (err) {}
  }

  dropUnsent(key) {
    this.saveUnsent(this.loadUnsent().filter((x) => x.args.p_key !== key));
  }

  queueUnsent(attempt, args) {
    const user = this.session && this.session.user && this.session.user.id;
    if (!user) return false;
    const q = this.loadUnsent().filter((x) => x.args.p_key !== args.p_key);
    q.push({ attempt, args, user, day: utcDateKey() });
    this.saveUnsent(q.slice(-20));
    return true;
  }

  // Send the waiting scores of the signed-in player. A past day's are dropped; another
  // player's stay for them. Stops at the first one that still can't get through.
  async flushUnsent() {
    if (this.flushing || !this.session || !this.session.user) return;
    const today = utcDateKey();
    const q = this.loadUnsent().filter((x) => x.day === today);
    this.saveUnsent(q);
    // Not one a run still on screen is sending right now: that send settles it.
    const mine = q.filter((x) => x.user === this.session.user.id && !this.sending.has(x.args.p_key));
    if (!mine.length) return;
    this.flushing = true;
    let saved = 0;
    try {
      for (const x of mine) {
        const res = await this.sendRun(x.args);
        if (res.status === 'failed' && res.retryable) break;
        if (res.status === 'signin') break;
        this.dropUnsent(x.args.p_key); // read afresh: a new run may have been kept meanwhile
        if (res.status === 'counted' || res.status === 'duplicate') saved++;
        // The run may still be on screen: let it show its real result.
        this.send({ type: 'submit_result', attempt: x.attempt, status: res.status, reason: res.reason, result: res.result });
      }
    } finally {
      this.flushing = false;
    }
    if (saved) {
      this.send({ type: 'saved_later', count: saved });
      this.pushAll();
    }
  }
}
