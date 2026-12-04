// DOM user interface: title, HUD, panels, pause, end card, toasts.
// The HUD only touches the DOM when a value changes.
import { CONFIG, RIDERS, BOARDS, QUICK_CHAT, QUICK_EMOTES, TRAILS } from '../config.js';
import { showGuideArt } from '../systems/assets.js';
import { FRAME } from './frame.js';
import { hasFeatureTour, openFeatureTour } from './feature-tour.js';
import { t, getLang, LANGS, LANG_NAMES } from '../systems/i18n.js';
import { missionById, nextStreakReward, owns, leaderboard } from '../systems/meta.js';
import { APP } from '../systems/live.js';
import { privacy } from '../systems/privacy.js';

// The No ads sign (a crossed-out AD), shared by the title promo and Shop › Shards.
const NO_ADS_ICON = '<svg class="no-ads-ico" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="#fff" stroke="#14182a" stroke-width="2"/><text x="16" y="20" text-anchor="middle" font-size="11.5" font-weight="900" fill="#14182a">AD</text><circle cx="16" cy="16" r="11.2" fill="none" stroke="#ff3355" stroke-width="3"/><path d="M8.2 23.8L23.8 8.2" stroke="#ff3355" stroke-width="3" stroke-linecap="round"/></svg>';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function foxBadgeSrc() {
  return window.__ASSETS__?.foxBadge ? 'data:image/webp;base64,' + window.__ASSETS__.foxBadge : 'assets/brand/zero-chill-logo.webp';
}

function press(el, fn) {
  // The browser cancels a click when a tap becomes a scroll. Keep keyboard
  // focus on the control so players can continue through the menu with Tab.
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    fn(e);
  });
}

// Online names and avatars come from the website; avatars only load over https.
function displayName(r) {
  return r.display_name || r.username || '?';
}

function avatar(r) {
  const initials = esc(displayName(r).trim().slice(0, 2).toUpperCase());
  const url = typeof r.avatar_url === 'string' && /^https:\/\//.test(r.avatar_url) ? r.avatar_url : '';
  return `<span class="av"><b>${initials}</b>${url ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : ''}</span>`;
}

function wireAvatars(root) {
  root.querySelectorAll('.av img').forEach((img) => {
    const hide = () => img.remove();
    if (img.complete && !img.naturalWidth) hide();
    else img.addEventListener('error', hide);
  });
}

export function missionText(m) {
  const def = missionById(m.id);
  if (!def) return m.id;
  return t('mission.' + def.stat + (def.total ? '.total' : ''), { n: def.goal });
}

// Short labels for why a rider's race ended. Any hazard counts as a crash.
function raceReason(r) {
  const key = { caught: 'caught', 'last alive': 'alive', 'time up': 'time', dropped: 'dropped', left: 'left', 'ahead of time': 'dq', 'out of sync': 'dq', 'bad input': 'dq' }[r] || 'crash';
  return t('race.reason.' + key);
}

function rideCause(s) {
  let key = 'cause.' + s.cause;
  if (s.cause === 'caught') key += '.' + (s.causeDetail || 'slow');
  else if (s.causeDetail && t(key + '.' + s.causeDetail) !== key + '.' + s.causeDetail) key += '.' + s.causeDetail;
  return t(key);
}

function clockText(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// A quick-chat id as this player reads it: an emote, or a phrase in their language.
export function chatText(id) {
  return QUICK_EMOTES[id] || t('chat.' + id);
}

export class UI {
  constructor(hooks) {
    this.hooks = hooks;
    this.el = {};
    for (const id of ['hud', 'distNum', 'hudMetres', 'hudFlakes', 'hudSpeed', 'meter', 'meterFill', 'combo', 'banner', 'bannerBig', 'bannerSmall', 'ring', 'hint', 'hand', 'hintText', 'jumpBtn', 'title', 'panel', 'panelTitle', 'panelBody', 'pause', 'end', 'toasts', 'loader', 'frost', 'flash', 'speedfx', 'titleCta', 'endCta', 'navDot']) this.el[id] = $(id);
    this.cache = {};
    // Some WebViews (BlueStacks) keep the logo as first drawn during its intro,
    // with "RUN" squashed over its shadow, until something hides it. Hide it
    // for one frame once the intro has played, so it is drawn again.
    const logo = document.querySelector('.logo');
    if (logo) logo.addEventListener('animationend', () => {
      const art = logo.querySelector('.lg-art');
      art.style.display = 'none';
      void art.getBoundingClientRect();
      requestAnimationFrame(() => { art.style.display = ''; });
    }, { once: true });
    this.panelName = '';
    this.shopTab = 'rider';
    this.settingsTab = 'game';
    // The privacy popup's buttons answer whichever question is showing.
    press($('askYes'), () => this.answer && this.answer(true));
    press($('askNo'), () => this.answer && this.answer(false));
    this.tryOn = {}; // shop items on the fox but not worn: { rider, board, trail } ids
    this.fx = this.el.speedfx.getContext('2d');
    this.lines = [];
    for (let i = 0; i < 26; i++) this.lines.push({ a: Math.random() * 6.28, r: Math.random(), l: 0.05 + Math.random() * 0.08 });
    // Extra, longer streaks that only blow while boosting.
    this.gusts = [];
    for (let i = 0; i < 34; i++) this.gusts.push({ a: Math.random() * 6.28, r: Math.random(), l: 0.12 + Math.random() * 0.16 });
    this.bannerUntil = 0;

    // While an API call is in flight, only an overlaid privacy prompt accepts input.
    window.addEventListener('keydown', (e) => {
      if (this.answer) {
        if (['Escape', 'p'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      if (!this.busyKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || !this.modal || event.defaultPrevented) return;
      const controls = [...this.modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select, a[href], summary')].filter(
        el => !el.closest('[inert]') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
      );
      const first = controls[0], last = controls[controls.length - 1];
      const active = document.activeElement;
      if (!controls.includes(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    });
    press($('playBtn'), () => hooks.play());
    press($('practiceSkip'), () => hooks.chooseRide(false));
    press($('pauseBtn'), () => hooks.pause());
    press($('resumeBtn'), () => hooks.resume());
    press($('restartBtn'), () => hooks.restart());
    press($('quitBtn'), () => hooks.quit());
    press($('pauseSettingsBtn'), () => this.openPanel('settings'));
    press($('specPrev'), () => this.hooks.specStep(-1));
    press($('specNext'), () => this.hooks.specStep(1));
    press($('specLeave'), () => this.hooks.specLeave());
    press($('againBtn'), () => hooks.again());
    press($('endDouble'), () => ($('endDouble').classList.add('hidden'), hooks.adDouble()));
    press($('backBtn'), () => hooks.back());
    press($('panelClose'), () => this.closePanel());
    press(this.el.titleCta, () => hooks.cta());
    press(this.el.endCta, () => hooks.cta());
    press($('tAccount'), () => this.openPanel('account'));
    // The card opens the race panel; its button does the one thing that matters now.
    const openRace = () => this.openPanel(this.raceIn() ? 'lobby' : 'race');
    press($('tRace'), openRace);
    press($('raceDetails'), openRace);
    press($('rcGo'), () => {
      const R = this.raceClient();
      if (!this.hooks.seenRaceGuide() && !this.raceIn()) return this.openPanel('race');
      if (!this.raceSignedIn()) return this.openPanel(this.live() ? 'account' : 'race');
      if (R && R.status === 'online' && R.next && !R.next.in && !(R.balance != null && R.balance < R.next.fee)) return this.hooks.raceCheckIn();
      this.openPanel(this.raceIn() ? 'lobby' : 'race');
    });
    this.el.panel.addEventListener('pointerup', (e) => {
      // In the shop the space above the panel spins the fox; ✕ closes it.
      if (e.target === this.el.panel && this.panelName !== 'shop') this.closePanel();
    });
    document.querySelectorAll('[data-panel]').forEach((b) => press(b, () => this.openPanel(b.getAttribute('data-panel'))));
    for (const id of ['tpNoAds', 'tpShards']) press($(id), () => this.openShards());
    const jb = this.el.jumpBtn;
    jb.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      hooks.jumpDown();
    });
    const up = (e) => {
      e.stopPropagation();
      hooks.jumpUp();
    };
    jb.addEventListener('pointerup', up);
    jb.addEventListener('pointercancel', up);
    jb.addEventListener('pointerleave', up);
    jb.addEventListener('keydown', (e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hooks.jumpDown();
    });
    jb.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') hooks.jumpUp();
    });
    jb.addEventListener('blur', () => hooks.jumpUp());
  }

  profile() {
    return this.hooks.profile();
  }

  set(id, value) {
    if (this.cache[id] === value) return;
    this.cache[id] = value;
    this.el[id].textContent = value;
  }

  relabel() {
    document.documentElement.lang = getLang();
    for (const el of document.querySelectorAll('[data-label]')) el.setAttribute('aria-label', t(el.dataset.label));
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      n.textContent = t(n.getAttribute('data-i18n'));
    });
    $('specChat').innerHTML = this.quickChat();
    this.wireQuickChat($('specChat'));
    const cta = CONFIG.ad.ctaText || t('cta.play');
    this.el.titleCta.textContent = cta;
    this.el.endCta.textContent = cta;
    this.refreshTitle();
    if (this.panelName) this.renderPanel();
  }

  setScale(w, h) {
    const s = h / w >= 1.4 ? Math.min(w / 390, h / 780) : Math.min(w / 700, h / 400);
    document.documentElement.style.setProperty('--s', Math.max(0.8, Math.min(1.5, s)).toFixed(3));
    const c = this.el.speedfx;
    if (c.width !== Math.round(w) || c.height !== Math.round(h)) {
      c.width = Math.round(w);
      c.height = Math.round(h);
    }
    this.w = w;
    this.h = h;
  }

  hideLoader() {
    const l = this.el.loader;
    l.style.opacity = '0';
    setTimeout(() => (l.style.display = 'none'), 320);
  }

  showCta(on) {
    this.el.titleCta.classList.toggle('hidden', !on);
    this.el.endCta.classList.toggle('hidden', !on);
  }

  // --- title ------------------------------------------------------------
  refreshTitle() {
    const p = this.profile();
    $('tBestToday').textContent = this.bestToday() + ' ' + t('unit.pts');
    $('tSoloBest').textContent = this.bestToday() + ' ' + t('unit.pts');
    $('tSoloSub').textContent = t('title.soloSub', { b: p.best, s: Math.max(1, p.streak) });
    this.dailyReward();
    this.account();
    this.raceButton();
    $('tBest').textContent = p.best + ' ' + t('unit.pts');
    $('tStreak').textContent = '🔥 ' + Math.max(1, p.streak);
    $('tStreakLabel').textContent = t('title.streak', { n: Math.max(1, p.streak) });
    $('tFlakes').textContent = p.flakes;
    this.el.navDot.classList.toggle('on', p.missions.active.some((m) => m.done));
    this.storePromo();
  }

  // Title store promo (apps only, where the stores sell): No ads until it's owned, and Shards
  // while packs are on sale. The Shop button's ribbon names whichever is still for sale.
  storePromo() {
    const store = this.hooks.purchases();
    const S = CONFIG.store;
    const on = !!(store && store.available);
    const owns = on && !!this.profile().noAds;
    const packs = on && S.packsOn && S.packs.length > 0;
    $('tPromo').classList.toggle('hidden', !on || (owns && !packs));
    $('navPromo').classList.toggle('hidden', !on || (owns && !packs));
    if (!on) return;
    $('tpNoAds').classList.toggle('hidden', owns);
    if (!$('tpNoAdsIco').firstChild) $('tpNoAdsIco').innerHTML = NO_ADS_ICON;
    $('tpShards').classList.toggle('hidden', !packs);
    $('tpNoAdsPrice').textContent = store.price(S.noAds.id);
    if (packs) $('tpShardsPrice').textContent = t('promo.from', { p: store.price(S.packs.reduce((a, b) => (+a.usd <= +b.usd ? a : b)).id) });
    $('navPromo').textContent = t(owns ? 'promo.shards' : 'promo.noAds');
    $('navPromo').classList.toggle('shards', owns);
    // Store prices (in the player's currency) arrive once; then the tiles show them.
    if (!this.promoPricing) {
      this.promoPricing = true;
      store.loadPrices().then(() => this.storePromo());
    }
  }

  openShards() {
    this.shopTab = 'shards';
    this.openPanel('shop');
  }

  host() {
    const h = this.hooks.host && this.hooks.host();
    return h && h.active ? h : null;
  }

  // Signed in for racing: the in-game sign-in (live test mode) or, on the
  // website, the page's session.
  raceSignedIn() {
    const h = this.host();
    const live = this.live();
    return live ? !!live.session : !!(h && h.origin && h.signedIn);
  }

  // Local best is a floor; the server's daily best raises it.
  bestToday() {
    const h = this.host();
    return Math.max(this.profile().bestToday, h && h.dailyBest != null ? h.dailyBest : 0);
  }

  // The website's shared Daily Reward bar for this game. Eligibility, caps and
  // thresholds belong to the server; the title shows the target and Missions
  // shows the XP earned toward the daily cap.
  dailyReward() {
    const h = this.host();
    const b = h && h.bar;
    const mini = $('navReward');
    const card = $('tTodaysBar');
    const showTarget = !!(b && b.label && Number(b.threshold) > 0);
    card.classList.toggle('hidden', !showTarget);
    if (showTarget) {
      $('tBarTarget').textContent = b.label;
      $('tBarStatus').textContent = b.cleared ? '✓ ' + t('reward.cleared') : '';
      card.classList.toggle('cleared', !!b.cleared);
    }
    mini.classList.toggle('hidden', !b);
    this.rewardHtml = '';
    if (!b) return;
    const max = +b.daily_max_xp || 0;
    const got = +b.xp_today || 0;
    const pct = max > 0 ? Math.min(100, Math.round((got / max) * 100)) : b.cleared ? 100 : 0;
    const full = b.exhausted || b.xp_blocked_by_cap;
    mini.firstChild.style.width = pct + '%';
    mini.classList.toggle('cleared', !!b.cleared);
    this.rewardHtml =
      `<div class="daily-reward${b.cleared ? ' cleared' : ''}"><div class="dr-top"><i class="quest-flag" aria-hidden="true"></i><div class="pass-copy">` +
      `<span class="card-kicker">${esc(t(showTarget ? 'reward.todaysBar' : 'reward.title'))}</span>` +
      (showTarget ? `<strong>${esc(b.label)}</strong>` : '') + '</div>' +
      (b.cleared ? `<span class="quest-status">✓ ${esc(t('reward.cleared'))}</span>` : '') + '</div>' +
      `<div class="dr-xp">${esc(full ? t('reward.max') : t('reward.today', { a: got, b: max }))}</div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }

  // The direct backend owns sign-in in the apps and standalone live mode.
  live() {
    const h = this.host();
    return h && h.live ? h.live : null;
  }

  account() {
    const el = $('tAccount');
    const live = this.live();
    el.classList.toggle('hidden', !live);
    if (live) {
      const fox = $('tAccountFox');
      if (!fox.hasAttribute('src')) fox.src = foxBadgeSrc();
      const label = live.session ? t('acct.profile') : t('acct.chip');
      $('tAccountLabel').textContent = live.session ? label : 'Zero Chill';
      $('tAccountName').textContent = live.session ? live.riderName : label;
      el.title = live.session ? live.riderName : t(APP ? 'acct.chip' : 'acct.signInToSave');
    }
  }

  // --- endurance race ---------------------------------------------------------
  raceClient() {
    return this.hooks.race ? this.hooks.race() : null;
  }

  // Checked in to the next race: the player belongs in the lobby until it starts.
  raceIn() {
    const R = this.raceClient();
    return !!(R && R.status === 'online' && R.next && R.next.in);
  }

  // The lobby clock runs to 0 seven seconds before the start: a flyover of the
  // grid, then a 3-2-1 on the slope (DECISIONS 66, 70).
  lobbyEnd(R) {
    return (R.race && !R.race.started && R.race.me >= 0 && R.race.goAt > R.now() ? R.race.goAt : R.next.startAt) - (CONFIG.race.slopeCount + CONFIG.race.introSeconds) * 1000;
  }

  lobbyPanel(body) {
    const R = this.raceClient();
    const counting = R && R.race && !R.race.started && R.race.me >= 0 && R.race.goAt > R.now();
    if (!R || !(counting || (R.next && R.next.in))) return (body.innerHTML = `<p class="note">${esc(t('lobby.gone'))}</p>`);
    const names = counting ? R.race.riders.map((x) => x.name) : R.next.names || [];
    const end = this.lobbyEnd(R);
    const left = end - R.now();
    const closed = counting || R.now() >= R.next.lockAt;
    let html = `<div class="race-hero lobby-hero${left < 10000 ? ' soon' : ''}" data-hero><span class="lbl">${esc(t('lobby.startsIn'))} · ${esc(t('lobby.riders', { n: names.length }))}${this.netHtml(true)}</span><b class="clock" data-until="${end}">${esc(clockText(left))}</b><div class="tbar"><i data-bar style="width:${this.raceBar(left)}%"></i></div></div>`;
    html += `<div class="lobby-chat" id="lobbyChat">${this.chatLog(R)}</div>`;
    html += this.quickChat();
    html += closed ? `<p class="note">${esc(t('lobby.closed'))}</p>` : `<button class="btn" id="lobbyLeave">${esc(t('lobby.leave', { fee: R.next.fee }))}</button>`;
    if (R.checkinMsg) html += `<p class="note err">${esc(R.checkinMsg)}</p>`;
    body.innerHTML = html;
    this.wireQuickChat(body);
    this.netBars();
    if ($('lobbyLeave')) press($('lobbyLeave'), () => this.hooks.raceWithdraw());
  }

  // The last few quick-chat lines, newest at the bottom.
  // Only this lobby's lines: the log from an earlier race stays until a new line arrives.
  chatLog(R) {
    const counting = R.race && !R.race.started && R.race.me >= 0 && R.race.goAt > R.now();
    const id = counting ? R.race.id : R.next && R.next.id;
    const lines = (R.chat || []).filter((c) => c.race === id).slice(-5);
    if (!lines.length) return `<p class="note">${esc(t('lobby.quiet'))}</p>`;
    return lines.map((c) => `<p class="${c.me ? 'me' : ''}"><b>${esc(c.me ? t('ranks.you') : c.name)}</b> ${esc(chatText(c.id))}</p>`).join('');
  }

  quickChat() {
    return `<div class="quick-chat">${QUICK_CHAT.map((id) => `<button data-say="${id}" class="${QUICK_EMOTES[id] ? 'emote' : ''}">${esc(chatText(id))}</button>`).join('')}</div>`;
  }

  wireQuickChat(root) {
    root.querySelectorAll('[data-say]').forEach((b) =>
      press(b, () => {
        const now = performance.now();
        if (now - (this.saidAt || 0) < 1500) return; // the server drops faster ones anyway
        this.saidAt = now;
        this.hooks.raceSay(b.dataset.say);
      }),
    );
  }

  // The spectating bar: null hides it; { over } once nobody is left to watch.
  spectate(s) {
    if ($('spec').classList.contains('hidden') === !!s) {
      $('spec').classList.toggle('hidden', !s);
      this.syncLayers();
    }
    if (!s) return (this.cache.spec = null);
    const name = s.over ? t('spec.none') : s.name;
    const line = s.over ? '' : t('spec.place', { p: s.place, d: s.dist });
    const key = name + '|' + line + '|' + !!s.many;
    if (this.cache.spec === key) return;
    this.cache.spec = key;
    $('specName').textContent = name;
    $('specLine').textContent = line;
    $('specPrev').style.visibility = $('specNext').style.visibility = s.many ? '' : 'hidden';
  }

  // A quick-chat line arrived: refresh the lobby log in place, or show it
  // over the slope while racing or spectating.
  chatHeard(m) {
    const R = this.raceClient();
    const log = $('lobbyChat');
    if (log && R) log.innerHTML = this.chatLog(R);
    else this.toast((m.me ? t('ranks.you') : m.name) + ': ' + chatText(m.id));
  }

  // The race half of the title's play card (refreshed every second): a line
  // with the countdown, pot and riders in, and a button beside PLAY for the
  // next step (sign in, check in, or open the race panel).
  raceButton() {
    const el = $('tRace');
    const R = this.raceClient();
    el.classList.toggle('hidden', !R);
    document.body.classList.toggle('has-race', !!R);
    // The player's Shards, as the race server last reported them; the
    // site API offers no balance read, so the chip waits for the race.
    const shards = R && this.raceSignedIn() && R.balance != null ? R.balance : null;
    $('tShardsChip').classList.toggle('hidden', shards == null);
    if (shards != null) $('tShards').textContent = shards;
    if (!R) return;
    const signedIn = this.raceSignedIn();
    const ready = signedIn && R.status === 'online' && R.next;
    const left = ready ? R.next.startAt - R.now() : 0;
    const set = (id, v) => {
      if ($(id).textContent !== v) $(id).textContent = v;
    };
    set('rcTitle', t('race.cardTitle'));
    set('rcLive', ready ? t('race.live') : '');
    set('rcLbl', ready ? t('race.nextIn') : signedIn ? t('race.connecting') : this.raceRule2(R));
    set('rcClock', ready ? clockText(left) : '');
    set('rcPot', ready ? '💎 ' + R.next.pot : '');
    set('rcRiders', ready ? '👥 ' + R.next.riders : '');
    // Two lines, so the button fits beside PLAY: the action, then the detail.
    let big, small, kind = '';
    if (!signedIn) (big = t('race.btn.signin')), (small = t('race.btn.signinSub'));
    else if (!ready) (big = t('race.btn.open')), (small = t('race.connecting'));
    else if (R.next.in) (big = t('race.btn.in')), (small = t('race.btn.inSub')), (kind = 'in');
    else if (R.balance != null && R.balance < R.next.fee) (big = t('race.btn.checkin')), (small = t('race.lowBtn')), (kind = 'low');
    else (big = t('race.btn.checkin')), (small = t('race.btn.fee', { fee: R.next.fee }));
    const html = `<b>${esc(big)}</b><small>${esc(small)}</small>`;
    if (this.cache.rcGo !== html) $('rcGo').innerHTML = this.cache.rcGo = html;
    $('rcGo').dataset.kind = kind;
    el.classList.toggle('ready', !!ready);
    el.classList.toggle('soon', !!ready && left < 10000);
  }

  // The race card: place, riders left, the gap, and the pack strip
  // (every rider still in, within 100 m either side of this one).
  // s: null | { left, place (0 before the start), gap (m, + = leading), pack: [{rel, lead}] }
  // Signal bars for the race connection (lobby with the ping in ms, race HUD without).
  netHtml(ms) {
    return `<span class="net" data-net${ms ? ' data-ms' : ''}><i></i><i></i><i></i>${ms ? '<small></small>' : ''}</span>`;
  }

  netBars() {
    const R = this.raceClient();
    const q = (R && R.net) || 'none';
    for (const el of document.querySelectorAll('[data-net]')) {
      el.className = 'net q-' + q;
      const ms = el.querySelector('small');
      if (ms) ms.textContent = R && R.netMs != null ? R.netMs + ' ms' : '';
    }
  }

  raceHud(s) {
    const el = $('raceHud');
    el.classList.toggle('hidden', !s);
    if (!s) {
      this.cache.rhPlace = this.cache.rhLeft = null;
      return;
    }
    const place = s.place ? '#' + s.place : '–';
    if (this.cache.rhPlace !== place) {
      if (this.cache.rhPlace != null) this.bumpEl($('rhPlace'));
      this.cache.rhPlace = place;
      $('rhPlace').textContent = place;
      el.classList.toggle('lead', s.place === 1);
    }
    if (this.cache.rhLeft !== s.left) {
      if (this.cache.rhLeft != null) this.bumpEl($('rhLeft'));
      this.cache.rhLeft = s.left;
      $('rhLeft').textContent = t('race.left', { n: s.left });
    }
    const gap = $('rhGap');
    const g = s.gap == null ? '' : (s.gap >= 0 ? '▲ ' : '▼ ') + Math.abs(s.gap) + ' m';
    if (gap.textContent !== g) gap.textContent = g;
    gap.className = s.gap == null ? '' : s.gap >= 0 ? 'up' : 'down';
    const strip = $('rhStrip');
    while (strip.children.length - 1 < s.pack.length) strip.appendChild(document.createElement('i'));
    [...strip.children].slice(1).forEach((d, k) => {
      const p = s.pack[k];
      d.style.display = p ? '' : 'none';
      if (!p) return;
      const x = Math.max(-100, Math.min(100, p.rel));
      d.style.left = (50 + x / 2).toFixed(1) + '%';
      d.className = (p.lead ? 'lead' : '') + (Math.abs(p.rel) > 100 ? ' edge' : '');
    });
    // The riders just ahead and just behind, by name: someone to chase or hold off.
    const near = (id, r, sign) => {
      const html = r ? `<em>${esc(r.name)}</em><i>${sign} ${Math.abs(r.gap)} m</i>` : '';
      if (this.cache[id] !== html) $(id).innerHTML = this.cache[id] = html;
    };
    near('rhAhead', s.ahead, '▲');
    near('rhBehind', s.behind, '▼');
  }

  bumpEl(el) {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  // Name tags over the other riders: [{name, x, y, far, d, lead}] in frame pixels.
  raceTags(list) {
    const box = $('raceTags');
    const w = box.clientWidth || 1;
    while (box.children.length < list.length) box.appendChild(document.createElement('span'));
    [...box.children].forEach((el, k) => {
      const g = list[k];
      el.style.display = g ? '' : 'none';
      if (!g) return;
      if (el.textContent !== g.name) el.textContent = g.name;
      el.className = (g.far ? 'far' : '') + (g.lead ? ' lead' : '');
      // Every drawn rider keeps its name, but a tag over the line ahead (the
      // middle third of the screen, in front of this rider) drops to half
      // strength so it never hides a hazard.
      const ahead = g.d > 0 && Math.abs(g.x / w - 0.5) < 1 / 6;
      el.style.opacity = ((g.far ? 0.6 : 0.85) * (ahead ? 0.5 : 1)).toFixed(2);
      el.style.transform = 'translate(' + g.x.toFixed(1) + 'px,' + g.y.toFixed(1) + 'px) translate(-50%,-100%)';
    });
  }

  racePanel(body) {
    const R = this.raceClient();
    if (!R) return (body.innerHTML = '');
    const rules = `<p class="note">${esc(this.raceRules())}</p>`;
    if (!this.raceSignedIn()) {
      // On the website the page owns sign-in; only the in-game test sign-in has a button.
      body.innerHTML = `<p class="note">${esc(t('race.signin'))}</p>` + rules + (this.live() ? `<button class="btn primary" id="raceSignIn">${esc(t('acct.signIn'))}</button>` : '');
      if ($('raceSignIn')) press($('raceSignIn'), () => this.openPanel('account'));
      return;
    }
    if (R.status === 'connecting' || R.status === 'idle') return (body.innerHTML = `<p class="note">${esc(t('race.connecting'))}</p>`);
    if (R.status === 'error') {
      body.innerHTML = `<p class="note err">${esc(t('race.error', { r: R.error }))}</p><button class="btn" id="raceRetry">${esc(t('race.retry'))}</button>`;
      press($('raceRetry'), () => this.hooks.raceConnect());
      return;
    }
    const h = this.hooks;
    const game = h.raceState ? h.raceState() : null;
    const tile = (v, k) => `<div><b>${esc(String(v))}</b><span>${esc(t(k))}</span></div>`;
    // Three tabs, each short enough to need no scrolling on a phone.
    const tab = this.raceTab || 'race';
    const tabs = ['race', 'results', 'record'];
    let html = `<div class="race-tabs">${tabs.map((k) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${esc(t('race.tab.' + k))}${k === 'results' && R.results && this.raceSeen !== R.results.race && tab !== 'results' ? '<em></em>' : ''}</button>`).join('')}</div>`;
    // Results can belong to the race before the one being ridden.
    const done = R.results && R.race && R.results.race === R.race.id;
    const back = game && game.inRace && game.out ?`<button class="btn primary" id="raceBack">${esc(t('race.back'))}</button>` : '';
    if (tab === 'race') {
      html += `<details class="guide-topic"${this.raceHowOpen ? ' open' : ''}><summary>${esc(t('race.how.title'))}</summary><p>${esc(this.raceRules())} ${esc(t('race.autoStart'))}</p></details>`;
      // Out of the race, waiting for the others.
      if (R.race && !done && game && game.out) html += `<div class="race-hero out"><span class="lbl">${esc(t('race.outAt'))}</span><b class="clock">${game.dist} m</b><p data-left>${esc(t('race.waiting', { n: R.left }))}</p></div>`;
      if (R.next) {
        const fee = R.next.fee;
        const left = R.next.startAt - R.now();
        const { podium, riders, pot, prizePct } = R.next;
        const firstPrize = podium && riders < 2 ? '–' :
          Math.floor(pot * (podium ? (riders === 2 ? 100 : 50) : prizePct || 0) / 100);
        html += `<div class="race-hero${left < 10000 ? ' soon' : ''}" data-hero><span class="lbl">${esc(t('race.nextIn'))}</span><b class="clock" data-until="${R.next.startAt}">${esc(clockText(left))}</b><div class="tbar"><i data-bar style="width:${this.raceBar(left)}%"></i></div><div class="tiles">${tile('💎 ' + R.next.pot, 'race.pot') + tile(R.next.riders, 'race.ridersIn') + tile(firstPrize, 'race.winnerGets')}</div></div>`;
        if (R.next.in) html += `<div class="race-in"><b>${esc(t('race.youreIn'))}</b><p>${esc(t('race.autoStart'))}</p></div>`;
        else if (R.balance != null && R.balance < fee) html += `<button class="btn primary big race-go" disabled>${esc(t('race.checkin', { fee }))}</button><p class="note err">${esc(t('race.lowShards'))}</p>`;
        else html += `<button class="btn primary big race-go" id="raceCheckIn">${esc(t('race.checkin', { fee }))}</button>`;
      }
      if (R.checkinMsg) html += `<p class="note err">${esc(R.checkinMsg)}</p>`;
      if (R.cancelled && (!R.results || R.cancelled.race > R.results.race)) html += `<p class="note">${esc(t('race.cancelled'))}</p>`;
      html += back;
    } else if (tab === 'results') {
      if (R.results) {
        this.raceSeen = R.results.race;
        html += this.raceResults(R, game && game.inRace && done ? game.me : -1);
        // Between races: ride that slope again against its podium (practice).
        if (!(game && game.inRace) && !R.results.voided && R.status === 'online') html += `<button class="btn primary" id="raceRematch">${esc(t('race.rematch'))}</button>`;
      } else html += `<p class="note">${esc(t('race.noResults'))}</p>`;
      html += back;
    } else {
      const st = R.stats || { races: 0, wins: 0, won: 0 };
      const fee = R.next ? R.next.fee : R.fee;
      html += `<div class="race-wallet"><span>💎</span><b>${esc(t('race.balance', { n: R.balance == null ? '…' : R.balance }))}</b>${this.live() && this.live().url === CONFIG.online.url ? '' : `<span class="pill">${esc(t('race.testShards'))}</span>`}</div><div class="tiles">${tile(st.races, 'race.races') + tile(st.wins, 'race.wins') + tile(st.won, 'race.shardsWon')}</div>`;
      html += `<h4 class="race-sec">${esc(t('race.how.title'))}</h4><ul class="race-rules"><li><i>🎟️</i>${esc(t('race.rule1', { fee }))}</li><li><i>🏔️</i>${esc(this.raceRule2(R))}</li><li><i>🔥</i>${esc(this.raceRule3(R))}</li></ul>`;
    }
    body.innerHTML = html;
    const rulesPanel = body.querySelector('details.guide-topic');
    if (rulesPanel) {
      if (rulesPanel.open && !h.seenRaceGuide()) h.raceGuideSeen();
      rulesPanel.ontoggle = () => {
        if (rulesPanel.isConnected) this.raceHowOpen = rulesPanel.open;
      };
    }
    body.querySelectorAll('[data-tab]').forEach((el) =>
      press(el, () => {
        this.raceTab = el.dataset.tab;
        this.renderPanel();
      }),
    );
    if ($('raceCheckIn')) press($('raceCheckIn'), () => h.raceCheckIn());
    if ($('raceBack')) press($('raceBack'), () => h.raceDone());
    if ($('raceRematch')) press($('raceRematch'), () => h.raceRematch());
  }

  // Once a second, and on position updates: refresh the counters in place.
  raceTick() {
    const R = this.raceClient();
    if (!R) return;
    const body = this.el.panelBody;
    body.querySelectorAll('[data-until]').forEach((el) => (el.textContent = clockText(+el.dataset.until - R.now())));
    const hero = body.querySelector('[data-hero]');
    if (hero && R.next) {
      const left = R.next.startAt - R.now();
      hero.classList.toggle('soon', left < 10000);
      hero.querySelector('[data-bar]').style.width = this.raceBar(left) + '%';
    }
    body.querySelectorAll('[data-left]').forEach((el) => (el.textContent = t('race.waiting', { n: R.left })));
  }

  // The prize share comes from the server (the race being entered, else the
  // current config); before it is known the rules leave the numbers out.
  racePct(R) {
    return R && R.next && R.next.prizePct != null ? R.next.prizePct : R && R.prizePct != null ? R.prizePct : null;
  }

  raceRules() {
    return t(this.raceClient()?.next?.podium ? 'race.podiumRules' : 'race.rules');
  }

  raceRule2(R) {
    if (R?.next?.podium) return t('race.podiumSplit');
    const p = this.racePct(R);
    return p == null ? t('race.rule2n') : t('race.rule2', { p });
  }

  raceRule3(R) {
    if (R?.next?.podium) return t('race.duelSplit');
    const p = this.racePct(R);
    return p == null ? t('race.rule3n') : t('race.rule3', { b: 100 - p });
  }

  // Time left to check in, as a share of the race cycle.
  raceBar(left) {
    const R = this.raceClient();
    const cycle = (R && R.cycleMs) || 300000;
    return Math.max(0, Math.min(100, (left / cycle) * 100)).toFixed(1);
  }

  raceResults(R, me) {
    const m = R.results;
    const mine = m.standings.find((x) => x.i === me);
    const S = m.standings;
    let html = '';
    // This rider's own result first, then the podium, the rest, and where the pot went.
    if (m.voided) html += `<div class="race-hero res void"><b class="clock">✖</b><div><span class="lbl">${esc(t('race.voided'))}</span><p>${esc(t('race.voidedWhy'))}</p></div></div>`;
    else if (mine) {
      const won = mine.place === 1;
      // Time alive decides the race; say by how much the rider just ahead outlasted this one.
      const above = !won && S.find((x) => x.place === mine.place - 1);
      const gap = above && above.tick > mine.tick ? (above.tick - mine.tick) / 60 : 0;
      const by = gap ? `<small class="race-by">${esc(t('race.outlasted', { name: above.name, s: gap < 1 ? gap.toFixed(2) : gap.toFixed(1) }))}</small>` : '';
      html += `<div class="race-hero res${won ? ' won' : ''}"><b class="clock">#${mine.place}</b><div><span class="lbl">${esc(t(won ? 'race.winner' : 'race.placeLbl'))}</span><p>${esc(won ? t('race.youWon', { n: mine.payout ?? m.each }) : t('race.ofN', { n: S.length }))}</p>${by}</div></div>`;
    } else html += `<h4 class="race-sec">${esc(t('race.results'))}</h4>`;

    const medal = (p) => ['🥇', '🥈', '🥉'][p - 1] || p;
    const top = S.slice(0, 3);
    const order = top.length === 3 ? [top[1], top[0], top[2]] : top.length === 2 ? [top[1], top[0]] : top;
    html += `<div class="podium">${order
      .map((x) => `<div class="pod p${Math.min(3, x.place)}${x.i === me ? ' you' : ''}"><span class="medal">${medal(x.place)}</span><b>${esc(x.name)}</b><small>${x.dist} m</small><small>${esc(t('race.how', { s: x.time, r: raceReason(x.reason) }))}</small><i>${x.place}</i>${x.payout > 0 ? `<small>${esc(t('race.prizeChip', { n: x.payout }))}</small>` : ''}</div>`)
      .join('')}</div>`;
    const rest = S.slice(3, 8);
    const meRow = S.findIndex((x) => x.i === me);
    if (meRow >= 8) rest.push(S[meRow]);
    html += rest
      .map((x) => `<div class="lb rr ${x.i === me ? 'you' : ''}"><span class="n">${x.place}</span><span class="who">${esc(x.name)}</span><small>${esc(t('race.how', { s: x.time, r: raceReason(x.reason) }))}</small><span>${x.dist} m</span></div>`)
      .join('');
    // Someone placed below a rider who went less far: say what decides the order.
    if (S.some((x, i) => S.slice(0, i).some((y) => y.place < x.place && y.dist < x.dist))) html += `<p class="note">${esc(t('race.aliveRule'))}</p>`;
    html += m.voided
      ? `<div class="race-pay"><span>↩️ ${esc(t('race.refundChip'))}</span></div>`
      : `<div class="race-pay"><span>🏆 ${esc(t('race.prizeChip', { n: m.prize }))}</span>${m.house ? `<span>🏦 ${esc(t('race.feeChip', { n: m.house }))}</span>` : m.burned ? `<span>🔥 ${esc(t('race.burnChip', { n: m.burned }))}</span>` : ''}</div>`;
    return html;
  }

  // Only the frontmost surface accepts input. Settings can sit over Pause,
  // and a system prompt can sit over either one.
  syncLayers() {
    const surfaces = ['ask', 'busy', 'panel', 'pause', 'end', 'spec', 'hud', 'title'];
    const modal = surfaces.slice(0, 5).map($).find(el => !el.classList.contains('hidden'));
    for (const id of surfaces) {
      const el = $(id);
      el.inert = !!(modal && modal !== el) || el.matches('.hidden, .out, .off');
    }
    this.modal = modal;
  }

  showTitle(on) {
    this.el.title.classList.toggle('out', !on || this.panelName === 'lobby' || this.panelName === 'shop');
    this.syncLayers();
    if (on) this.refreshTitle();
    if (on) this.requireSignIn();
  }

  // --- HUD --------------------------------------------------------------
  showHud(on) {
    this.el.hud.classList.toggle('off', !on);
    this.syncLayers();
  }

  hud(score, metres, flakes, kmh, danger, combo, comboLeft) {
    if (Math.floor(score / 100) !== this.cache.hundred) {
      this.cache.hundred = Math.floor(score / 100);
      this.tick('distNum');
    }
    if (this.cache.hudFlakes !== String(flakes)) this.tick('hudFlakes');
    this.set('distNum', String(score));
    this.set('hudMetres', String(metres));
    this.set('hudFlakes', String(flakes));
    this.set('hudSpeed', String(kmh));
    const pct = Math.round(danger * 100);
    if (this.cache.danger !== pct) {
      this.cache.danger = pct;
      this.el.meterFill.style.height = pct + '%';
      this.el.meter.classList.toggle('hot', danger > 0.7);
    }
    if (this.cache.combo !== combo) {
      const c = this.el.combo;
      c.classList.toggle('on', combo > 1);
      if (combo > 1) {
        c.textContent = t('hud.combo', { n: combo });
        c.classList.remove('bump');
        void c.offsetWidth;
        c.classList.add('bump');
      }
      this.cache.combo = combo;
    }
    if (combo > 1) this.el.combo.style.setProperty('--left', comboLeft.toFixed(2));
  }

  // Moment-to-moment feedback goes to a small feed at the side of the screen,
  // so nothing ever covers the piste ahead. Only the countdown uses the centre.
  callout(text, kind) {
    const feed = $('feed');
    const n = document.createElement('div');
    n.className = 'call ' + (kind || '');
    n.textContent = text;
    feed.insertBefore(n, feed.firstChild);
    while (feed.children.length > 3) feed.removeChild(feed.lastChild);
    setTimeout(() => n.remove(), 1500);
  }

  banner(big, small, kind, dur, modifier) {
    if (kind !== 'count' && kind !== 'go') {
      this.callout(big || small, (kind || '') + (big ? ' major' : ''));
      return;
    }
    const b = this.el.banner;
    this.el.bannerBig.textContent = big || '';
    this.el.bannerSmall.textContent = small || '';
    b.className = kind || '';
    if (modifier) b.classList.add(modifier);
    // "GO!" fills the screen; longer words (WINNER!, ¡GANADOR!) shrink to fit.
    const len = [...(big || '')].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 1.5 : 1), 0);
    b.style.setProperty('--fit', (kind === 'go' && len > 3 ? Math.min(120, Math.floor(380 / (len * 0.68))) : 120) + 'px');
    b.style.setProperty('--dur', (dur || (big ? 1.5 : 1.0)) + 's');
    void b.offsetWidth;
    b.classList.add('pop');
  }

  hint(text, kind) {
    const key = text + '|' + kind;
    if (this.cache.hint === key) return;
    this.cache.hint = key;
    this.el.hint.classList.toggle('on', !!text);
    if (text) this.el.hintText.textContent = text;
    this.el.hand.className = kind || 'none';
  }

  // Landing ring around the rider. k: 1 (far from landing) .. 0 (touchdown).
  ring(on, x, y, k, state) {
    const r = this.el.ring;
    const cls = on ? 'on ' + state : '';
    if (this.cache.ring !== cls) {
      this.cache.ring = cls;
      r.className = cls;
    }
    if (!on) return;
    r.style.left = x.toFixed(0) + 'px';
    r.style.top = y.toFixed(0) + 'px';
    r.style.setProperty('--k', (0.35 + k * 1.1).toFixed(3));
  }

  frost(amount) {
    const v = Math.round(amount * 50) / 50;
    if (this.cache.frost === v) return;
    this.cache.frost = v;
    this.el.frost.style.opacity = String(v);
  }

  // Diagonal-bar screen wipe; fn runs while the screen is covered.
  wipe(fn) {
    const w = $('wipe');
    if (document.body.classList.contains('reduced') || this.instant) {
      fn();
      return;
    }
    w.classList.remove('go');
    void w.offsetWidth;
    w.classList.add('go');
    clearTimeout(this.wipeTimer);
    this.wipeTimer = setTimeout(() => w.classList.remove('go'), 1100);
    setTimeout(fn, 330);
  }

  // Zone title card: bands slide in from both sides with the name, then leave.
  zone(name, sub) {
    const z = $('zone');
    $('zoneName').textContent = name;
    $('zoneSub').textContent = sub || '';
    z.classList.remove('go');
    void z.offsetWidth;
    z.classList.add('go');
    clearTimeout(this.zoneTimer);
    this.zoneTimer = setTimeout(() => z.classList.remove('go'), 2900);
  }

  tick(id) {
    const n = this.el[id];
    n.classList.remove('tick');
    void n.offsetWidth;
    n.classList.add('tick');
  }

  countUp(node, to, ms) {
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      node.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1 && this.endShown) requestAnimationFrame(step);
      else node.textContent = String(to);
    };
    step();
  }

  // A collected coin arcs from where it was picked up to the coin counter.
  coinFly(x, y) {
    if (document.body.classList.contains('reduced') || document.hidden) return;
    this.flying = this.flying || 0;
    if (this.flying > 14) return;
    const target = this.el.hudFlakes.parentNode.getBoundingClientRect();
    const host = this.el.hud.getBoundingClientRect();
    const tx = (target.left - host.left) / FRAME.scale + 12;
    const ty = (target.top + target.height / 2 - host.top) / FRAME.scale;
    const n = document.createElement('div');
    n.className = 'coinfly';
    this.el.hud.appendChild(n);
    this.flying++;
    const mx = (x + tx) / 2 + (Math.random() - 0.5) * 80;
    const my = Math.min(y, ty) - 60 - Math.random() * 60;
    const anim = n.animate(
      [
        { transform: `translate(${x}px,${y}px) scale(1.5)`, opacity: 1 },
        { transform: `translate(${mx}px,${my}px) scale(1.15)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${tx}px,${ty}px) scale(0.6)`, opacity: 0.9 },
      ],
      { duration: 460, easing: 'cubic-bezier(.4,0,.6,1)' }
    );
    const done = () => {
      n.remove();
      this.flying--;
      const pill = this.el.hudFlakes.parentNode;
      pill.classList.remove('got');
      void pill.offsetWidth;
      pill.classList.add('got');
    };
    anim.onfinish = done;
    anim.oncancel = done;
  }

  whiteout(amount) {
    const v = Math.round(amount * 40) / 40;
    if (this.cache.white === v) return;
    this.cache.white = v;
    const f = this.el.flash;
    f.style.transition = 'none';
    f.style.opacity = String(v);
  }

  flash(amount) {
    this.cache.white = -1;
    const f = this.el.flash;
    f.style.transition = 'none';
    f.style.opacity = String(amount);
    void f.offsetWidth;
    f.style.transition = 'opacity .5s';
    f.style.opacity = '0';
  }

  // amount: speed lines (0..1); gust: the boost's wind rush (0..1).
  speedLines(dt, amount, gust = 0) {
    const g = this.fx;
    const w = this.w;
    const h = this.h;
    if (this.fxDirty) {
      g.clearRect(0, 0, w, h);
      this.fxDirty = false;
    }
    if (amount <= 0.02 && gust <= 0.02) return;
    this.fxDirty = true;
    const cx = w / 2;
    const cy = h * 0.56;
    const R = Math.hypot(w, h) * 0.5;
    g.lineCap = 'round';
    for (const l of this.lines) {
      l.r += dt * (1.6 + 2.5 * amount);
      if (l.r > 1) {
        l.r = 0.6 + Math.random() * 0.12;
        l.a = Math.random() * 6.28;
        l.l = 0.05 + Math.random() * 0.09;
      }
      const c = Math.cos(l.a);
      const s = Math.sin(l.a);
      g.strokeStyle = 'rgba(255,255,255,' + (0.3 * amount * (1 - Math.abs(s) * 0.3)).toFixed(3) + ')';
      g.lineWidth = 1.5 + 2 * amount;
      g.beginPath();
      g.moveTo(cx + c * R * l.r, cy + s * R * l.r * 0.9);
      g.lineTo(cx + c * R * (l.r + l.l), cy + s * R * (l.r + l.l) * 0.9);
      g.stroke();
    }
    if (gust <= 0.02) return;
    // A navy tunnel at the edges, so the white streaks have something darker
    // than snow to show against (owner, 2026-11-26; lightened twice the same day, to a quarter).
    const vg = g.createRadialGradient(cx, cy, R * 0.22, cx, cy, R * 0.8);
    vg.addColorStop(0, 'rgba(12,28,53,0)');
    vg.addColorStop(1, 'rgba(12,28,53,' + (0.125 * gust).toFixed(3) + ')');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, h);
    // Wind: long white streaks rushing out from the middle, fading in and out
    // along their way so they read as moving air rather than lines.
    for (const l of this.gusts) {
      l.r += dt * (3.2 + 2 * gust);
      if (l.r > 1.05) {
        l.r = 0.35 + Math.random() * 0.2;
        l.a = Math.random() * 6.28;
        l.l = 0.12 + Math.random() * 0.16;
      }
      const c = Math.cos(l.a);
      const s = Math.sin(l.a);
      const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, (l.r - 0.35) / 0.7)));
      const x0 = cx + c * R * l.r, y0 = cy + s * R * l.r * 0.9;
      const x1 = cx + c * R * (l.r + l.l), y1 = cy + s * R * (l.r + l.l) * 0.9;
      // A soft pale-blue edge under a white core, so it reads on white snow too.
      const k = gust * fade;
      for (const [rgb, alpha, width] of [['90,150,215', 0.35, 7], ['255,255,255', 0.9, 2.5]]) {
        const grad = g.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, 'rgba(' + rgb + ',0)');
        grad.addColorStop(1, 'rgba(' + rgb + ',' + (alpha * k).toFixed(3) + ')');
        g.strokeStyle = grad;
        g.lineWidth = width * (0.6 + 0.4 * gust);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
    }
  }

  // An API call in flight: block every tap and key until it answers (or 15 s).
  // A first-launch privacy question (DECISIONS 92): 'consent' (Accept or
  // Decline) or 'tracking' (an explainer before Apple's prompt, Continue only:
  // Apple refuses explainers that let the player skip the prompt). Resolves true/false.
  ask(kind) {
    const consent = kind === 'consent';
    $('askTitle').textContent = t(consent ? 'privacy.consentTitle' : 'privacy.trackTitle');
    $('askText').textContent = t(consent ? 'privacy.consentText' : 'privacy.trackText');
    $('askYes').textContent = t(consent ? 'privacy.accept' : 'privacy.continue');
    $('askNo').textContent = t('privacy.decline');
    $('askNo').classList.toggle('hidden', !consent);
    const previousFocus = document.activeElement;
    $('ask').classList.remove('hidden');
    this.syncLayers();
    $(consent ? 'askNo' : 'askYes').focus();
    return new Promise((resolve) => {
      this.answer = (yes) => {
        this.answer = null;
        $('ask').classList.add('hidden');
        this.syncLayers();
        previousFocus.focus({ preventScroll: true });
        resolve(yes);
      };
    });
  }

  busy(key, text) {
    if (!this.busyKey) this.beforeBusy = document.activeElement;
    this.busyKey = key;
    $('busyText').textContent = text || t('ui.loading');
    $('busy').classList.remove('hidden');
    this.syncLayers();
    $('busy').focus({ preventScroll: true });
    clearTimeout(this.busyTimer);
    this.busyTimer = setTimeout(() => this.done(key), 15000);
  }

  // key: only end that call's overlay (a later call may have replaced it).
  done(key) {
    if (!this.busyKey || (key && this.busyKey !== key)) return;
    this.busyKey = null;
    clearTimeout(this.busyTimer);
    $('busy').classList.add('hidden');
    this.syncLayers();
    this.beforeBusy?.focus({ preventScroll: true });
  }

  toast(text) {
    const n = document.createElement('div');
    n.className = 'toast';
    n.textContent = text;
    this.el.toasts.appendChild(n);
    setTimeout(() => n.remove(), 3300);
  }

  // --- pause / end --------------------------------------------------------
  practiceHud(count) {
    $('practiceSkip').classList.toggle('hidden', count == null);
    if (count != null) $('practiceCount').textContent = count + '/4';
  }

  showPause(on) {
    this.el.pause.classList.toggle('hidden', !on);
    this.syncLayers();
    if (on) $('resumeBtn').focus({ preventScroll: true });
  }

  // data: {summary, result, profile}
  showEnd(data) {
    const s = data.summary;
    const title = CONFIG.ad.endTitle || t(s.outcome === 'timeout' ? 'end.title.timeout' : s.outcome === 'caught' ? 'end.title.caught' : 'end.title.crash');
    $('endTitle').textContent = title;
    $('endCause').textContent = CONFIG.ad.endSub || rideCause(s);
    $('endScore').textContent = '0';
    $('endBest').classList.toggle('hidden', !data.result.newBest);
    // On the website the local CPU rank never shows; online runs show their save status instead.
    $('endRank').textContent = !this.host() && data.result.rank ? t('end.rank', { n: data.result.rank }) : '';
    this.online(data.attempt);
    $('endSpeed').textContent = String(s.topKmh);
    $('endNear').textContent = String(s.nearMisses);
    $('endCombo').textContent = 'x' + s.bestCombo;
    $('endTricks').textContent = String(s.tricks);
    $('endFlakes').textContent = '+' + (s.flakes + data.result.missionFlakes);
    $('endToday').textContent = this.bestToday() + ' ' + t('unit.pts');
    // The score is points (metres plus bonuses); the metres ridden sit beside it.
    $('endMetres').textContent = t('end.ridden', { n: s.distance });
    $('endMissions').innerHTML = data.profile.missions.active
      .map((m) => this.missionRow(m, data.result.completed.includes(m.id)))
      .join('');
    $('endDouble').classList.add('hidden');
    this.el.end.classList.remove('hidden');
    this.endShown = true;
    this.syncLayers();
    $('endTitle').focus({ preventScroll: true });
    this.offerDouble();
    if (document.hidden) $('endScore').textContent = String(s.score);
    else setTimeout(() => this.endShown && this.countUp($('endScore'), s.score, 900), 300);
    return { title, cause: $('endCause').textContent };
  }

  // Save status and rewards for this attempt on the end card.
  // A rewarded video doubles the run's snowflakes (DECISIONS 85, 86). Offered
  // once the server has counted the run (the save can land after the card
  // shows) and a video is ready.
  offerDouble() {
    const dbl = $('endDouble');
    const n = this.hooks.doubleFlakes ? this.hooks.doubleFlakes() : 0;
    if (!n || !this.hooks.adReady) return;
    this.hooks.adReady().then((ok) => {
      if (ok && this.endShown && this.hooks.doubleFlakes() === n) (dbl.textContent = t('ads.double', { n })), (dbl.dataset.ribbon = t('ads.ribbon')), dbl.classList.remove('hidden');
    });
  }

  online(a) {
    const el = $('endOnline');
    el.classList.toggle('hidden', !a);
    if (!a) return;
    const h = this.host();
    const r = a.result || {};
    let line = '';
    const chips = [];
    if (a.status === 'saving' || a.status === 'playing') line = t('online.saving');
    else if (a.status === 'counted' || a.status === 'duplicate') {
      const me = h && h.board && h.board.me;
      // A board fetched before this save would show an old rank; wait for the refresh.
      const rank = me && me.score >= a.score ? me.rank : 0;
      if (a.status === 'duplicate') {
        line = t('online.duplicate');
        chips.push(`<span class="note">${esc(t('online.dupReward'))}</span>`);
      } else {
        line = rank ? t('online.savedRank', { n: rank }) : t('online.saved');
        if (r.xp > 0) chips.push(`<span class="pill">${esc(t('online.xp', { n: r.xp }))}</span>`);
        if (r.coins > 0) chips.push(`<span class="pill">${esc(t('online.coins', { n: r.coins }))}</span>`);
        if (r.credits_pending > 0) chips.push(`<span class="pill">${esc(t('online.credits', { n: r.credits_pending }))}</span>`);
        const p = r.pop;
        if (p && p.label) {
          const tier = p.cleared ? (p.tier === 'half' ? t('reward.half') : t('reward.cleared')) : p.value != null ? p.value + ' / ' + p.threshold : '';
          chips.push(`<span class="pill pop ${p.cleared ? 'on' : ''}">🎁 ${esc(p.label)}${tier ? ' · ' + esc(tier) : ''}</span>`);
          if (p.xp_blocked_by_cap) chips.push(`<span class="note">${esc(t('online.cap'))}</span>`);
        }
        if (!chips.length) chips.push(`<span class="note">${esc(t('online.noReward'))}</span>`);
      }
    } else if (a.status === 'rejected') line = a.reason ? t('online.rejected', { r: a.reason }) : t('online.rejectedPlain');
    else if (a.status === 'signin') line = t('online.signin');
    else line = t(a.queued ? 'online.queued' : 'online.failed');
    const retry = a.status === 'failed' || a.status === 'signin';
    el.className = 'online ' + a.status;
    el.innerHTML =
      `<div class="ol-line"><span>${esc(line)}</span>${retry ? `<button id="saveRetry" class="btn small" data-ui>${esc(t('online.retry'))}</button>` : ''}</div>` +
      (chips.length ? `<div class="ol-chips">${chips.join('')}</div>` : '');
    if (retry) press($('saveRetry'), () => this.hooks.retrySave());
  }

  hideEnd() {
    this.el.end.classList.add('hidden');
    this.endShown = false;
    this.syncLayers();
  }

  missionRow(m, fresh) {
    const def = missionById(m.id);
    if (!def) return '';
    const pct = Math.min(100, Math.round((m.progress / def.goal) * 100));
    return (
      `<div class="row mission-row ${m.done ? 'done' : ''}"><div class="grow"><p>${esc(missionText(m))}</p><div class="bar"><i style="width:${pct}%"></i></div></div>` +
      `<span class="pill">${m.done ? (fresh ? '+' + def.reward + ' ❄' : t('missions.done')) : Math.min(m.progress, def.goal) + '/' + def.goal + ' · ' + def.reward + ' ❄'}</span></div>`
    );
  }

  // Sign in to the real zerochill.com backend (live test mode). The password
  // goes straight to the backend's auth endpoint; nothing here keeps it.
  // The Shop's tab row; the Shards tab (real-money packs and No ads) only in the apps.
  shopTabs(type) {
    const tab = (id, key, extra = '') => `<button data-tab="${id}" class="${type === id ? 'on' : ''}">${esc(t(key))}${extra}</button>`;
    // The Shards tab carries a ribbon like the title's Shop button (DECISIONS 98): No ads until it's owned, then Hot.
    const ribbon = `<b class="nav-promo tab-promo${this.profile().noAds ? ' shards' : ''}" aria-hidden="true">${esc(t(this.profile().noAds ? 'promo.hot' : 'promo.noAds'))}</b>`;
    return `<div class="tabs">${tab('rider', 'shop.riders')}${tab('board', 'shop.boards')}${tab('trail', 'shop.trails')}${this.hooks.purchases().available ? tab('shards', 'shop.shards', ribbon) : ''}</div>`;
  }

  bindShopTabs(body) {
    body.querySelectorAll('[data-tab]').forEach((b) =>
      press(b, () => {
        this.shopTab = b.getAttribute('data-tab');
        this.hooks.tap('toggle');
        this.renderPanel();
      })
    );
  }

  // Shop › Shards (DECISIONS 93): Remove Ads (and the Shard packs, once the
  // shared backend sells currency), paid through the App Store or Google Play,
  // plus Restore Purchases (Apple 3.1.1). The store's own sheet confirms money.
  storePanel(body, p) {
    const S = CONFIG.store;
    const store = this.hooks.purchases();
    store.loadPrices().then(() => this.panelName === 'shop' && this.shopTab === 'shards' && !this.storePriced && ((this.storePriced = true), this.renderPanel()));
    const shards = typeof p.shards === 'number' ? p.shards : null;
    const noAds = p.noAds ? `<button class="btn" disabled>${esc(t('shop.owned'))}</button>` : `<button class="btn buy" data-store="${S.noAds.id}">${esc(store.price(S.noAds.id))}</button>`;
    body.innerHTML =
      this.shopTabs('shards') +
      `<div class="shop-wallet">${shards != null ? `<div class="chip gold shards">💎 <b>${shards}</b></div>` : `<p class="note">${esc(t('store.signIn'))}</p>`}</div>` +
      (S.packsOn
        ? `<div class="grid packs">` +
          S.packs.map((it) => `<button type="button" class="item gem" data-store="${it.id}"><span class="swatch"><span class="pack-ico">💎</span></span><strong>${it.shards.toLocaleString()}</strong><small>${esc(store.price(it.id))}</small></button>`).join('') +
          `</div>`
        : '') +
      `<div class="row no-ads"><div class="ico">${NO_ADS_ICON}</div><div class="grow"><h3>${esc(t('store.noAds'))}</h3><p>${esc(t('store.noAdsText'))}</p></div><div class="no-ads-btns"><button class="btn restore" id="storeRestore">${esc(t('store.restore'))}</button>${noAds}</div></div>` +
      `<p class="note">${esc(t('store.note'))}</p>`;
    this.bindShopTabs(body);
    body.querySelectorAll('[data-store]').forEach((b) => press(b, () => this.hooks.storeBuy(b.getAttribute('data-store'))));
    press($('storeRestore'), () => this.hooks.storeRestore());
  }

  accountPanel(body) {
    const live = this.live();
    $('panelClose').classList.toggle('hidden', this.signInGate());
    if (!live) {
      body.innerHTML = '';
      return;
    }
    // The apps are the real thing, not a test: no warning, and a way to an account.
    const warn = APP ? `<p class="note">${esc(t('acct.appNote'))}</p>` : `<p class="note warn">${esc(t('acct.warn'))}</p>`;
    const join = APP ? `<p class="note">${esc(t('acct.noAccount'))} <a href="https://zerochill.com/register" target="_blank" rel="noopener" id="acctJoin">${esc(t('acct.createOnSite'))}</a></p>` : '';
    if (live.session) {
      const stats = this.host().profile;
      const stat = (value, label) => `<div><span>${esc(t(label))}</span><b>${value == null ? '…' : esc(value.toLocaleString(getLang()))}</b></div>`;
      body.innerHTML =
        `<div class="rider-identity"><img class="fox-badge" width="60" height="60" alt="" src="${foxBadgeSrc()}"><div class="pass-copy">` +
        `<span class="card-kicker">Zero Chill</span><strong id="acctName">${esc(live.riderName)}</strong><span class="rider-email">${esc(live.email)}</span></div></div>` +
        `<div class="tiles profile-stats">${stat(stats?.best, 'title.best')}${stat(stats?.streak, 'streak.title')}</div>` +
        (APP ? '' : warn) +
        `<button class="btn ghost" id="acctOut">${esc(t('acct.signOut'))}</button>`;
      press($('acctOut'), () => this.hooks.signOut().then(() => this.renderPanel()));
      return;
    }
    // Zero Chill sign-in first (zerochill.com in the phone's browser), the email form under it (owner, 2026-12-03).
    // The button wears zerochill.com's style, not the game's, as in every Zero Chill game.
    const sso = live.sso ? `<button class="zc-sso" id="acctSso"><img src="assets/brand/zero-chill-logo.webp" alt=""><span>${esc(t('acct.sso'))}</span></button><p id="acctSsoErr" role="alert" class="note err"></p><p class="acct-or"><span>${esc(t('acct.or'))}</span></p>` : '';
    body.innerHTML =
      warn +
      sso +
      `<form id="acctForm" class="acct-form" autocomplete="on">` +
      `<label>${esc(t('acct.email'))}<input id="acctEmail" type="email" autocomplete="username" required></label>` +
      `<label>${esc(t('acct.password'))}<input id="acctPass" type="password" autocomplete="current-password" required></label>` +
      `<p id="acctErr" role="alert" class="note err"></p>` +
      `<button class="btn${live.sso ? '' : ' primary'}" type="submit" id="acctGo">${esc(t('acct.signIn'))}</button></form>` +
      join;
    if ($('acctJoin')) $('acctJoin').addEventListener('pointerdown', (e) => e.stopPropagation());
    if ($('acctSso'))
      press($('acctSso'), () => {
        $('acctSsoErr').textContent = '';
        this.hooks
          .signInSso()
          .then(() => {
            this.hooks.tap('select');
            this.closePanel(true);
          })
          .catch((err) => {
            if (err.code === 'cancelled' || !$('acctSsoErr')) return;
            $('acctSsoErr').textContent = err.code === 'denied' ? t('acct.ssoDenied') : t('acct.failed', { r: err.message });
          });
      });
    const form = $('acctForm');
    form.querySelectorAll('input').forEach((i) => i.addEventListener('pointerdown', (e) => e.stopPropagation()));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const go = $('acctGo');
      if (go.disabled) return;
      go.disabled = true;
      $('acctErr').textContent = '';
      this.hooks
        .signIn($('acctEmail').value.trim(), $('acctPass').value)
        .then(() => {
          this.hooks.tap('select');
          if (APP) this.closePanel(true);
          else this.renderPanel();
        })
        .catch((err) => {
          go.disabled = false;
          $('acctErr').textContent = t('acct.failed', { r: err.message });
        });
    });
  }

  // Today's board from the website: top rows, your row, players, all-time record.
  onlineRanks(body) {
    const b = this.host().board;
    if (!b) {
      body.innerHTML = `<p class="note">${esc(t('ranks.loading'))}</p>`;
      return;
    }
    const me = b.me;
    const top = Array.isArray(b.top) ? b.top : [];
    const row = (r, you) => `<div class="lb ${you ? 'you' : ''}"><span class="n">${r.rank}</span>${avatar(r)}<span class="who">${esc(displayName(r))}</span><span>${r.score} ${esc(t('unit.pts'))}</span></div>`;
    let html = '';
    if (b.record) html += `<div class="lb record"><span class="n">🏆</span>${avatar(b.record)}<span class="who"><small>${esc(t('ranks.record'))}</small>${esc(displayName(b.record))}</span><span>${b.record.score} ${esc(t('unit.pts'))}</span></div>`;
    html += top.length ? top.map((r) => row(r, me && r.rank === me.rank)).join('') : `<p class="note">${esc(t('ranks.empty'))}</p>`;
    if (me && !top.some((r) => r.rank === me.rank)) html += `<div class="lb-gap">⋯</div>` + row(me, true);
    html += `<p class="note">${esc(t('ranks.players', { n: b.players || 0 }))} · ${esc(t('ranks.onlineNote'))}</p>`;
    body.innerHTML = html;
    wireAvatars(body);
  }

  // The Daily / Race switch at the top of Ranks (only while races are on).
  ranksTabs(body) {
    if (!this.raceClient()) return;
    const tab = this.ranksTab || 'daily';
    body.insertAdjacentHTML('afterbegin', `<div class="race-tabs">${['daily', 'race'].map((k) => `<button data-rtab="${k}" class="${k === tab ? 'on' : ''}">${esc(t('ranks.tab.' + k))}</button>`).join('')}</div>`);
    body.querySelectorAll('[data-rtab]').forEach((el) =>
      press(el, () => {
        this.ranksTab = el.dataset.rtab;
        if (this.ranksTab === 'race') this.raceClient().requestBoard();
        this.renderPanel();
      }),
    );
  }

  // Race leaders: your record, then the top riders by wins, your row pinned below.
  raceRanks(body) {
    const R = this.raceClient();
    const st = R.stats || { races: 0, wins: 0, won: 0 };
    const tile = (v, k) => `<div><b>${esc(String(v))}</b><span>${esc(t(k))}</span></div>`;
    let html = `<div class="tiles">${tile(st.races, 'race.races') + tile(st.wins, 'race.wins') + tile('💎 ' + st.won, 'race.shardsWon')}</div>`;
    const b = R.board;
    const row = (r) => `<div class="lb rr${r.me ? ' you' : ''}"><span class="n">${r.rank === 1 ? '👑' : r.rank}</span><span class="who">${esc(r.me ? t('ranks.you') : r.name)}</span><small>${esc(t('ranks.raceLine', { r: r.races, s: r.won }))}</small><span>🏆 ${r.wins}</span></div>`;
    if (!b) html += `<p class="note">${esc(R.status === 'online' ? t('ranks.loadingRace') : t('race.connecting'))}</p>`;
    else {
      const top = Array.isArray(b.top) ? b.top : [];
      html += top.length ? top.map(row).join('') : `<p class="note">${esc(t('ranks.emptyRace'))}</p>`;
      if (b.me && !top.some((r) => r.me)) html += `<div class="lb-gap">⋯</div>` + row(b.me);
      html += `<p class="note">${esc(t('ranks.raceNote', { n: b.riders || 0 }))}</p>`;
    }
    body.innerHTML = html;
  }

  // --- panels -------------------------------------------------------------
  rideSlides(body, firstRun) {
    const slides = ['carve', 'jump', 'grab', 'dash', 'practiceObjective'];
    const i = this.rideSlide;
    const key = slides[i];
    const last = i === slides.length - 1;
    const tapSteer = this.profile().settings.tapSteer && (key === 'carve' || key === 'jump');
    body.innerHTML = `<div class="ride-slide-art${last ? ' loop-art' : ''}"><img alt=""><b>${i + 1} / ${slides.length}</b></div>
      <div class="ride-slide-copy"><h2 tabindex="-1" id="slideTitle">${esc(t('slide.' + key))}</h2><p>${esc(t('slide.' + key + (tapSteer ? '.tapSteer' : '.body')))}</p></div>
      <div class="ride-slide-dots">${slides.map((slide, index) => `<button aria-label="${index + 1}. ${esc(t('slide.' + slide))}" aria-current="${i === index ? 'step' : 'false'}"></button>`).join('')}</div>
      <div class="ride-slide-actions"><button class="slide-skip">${esc(t(firstRun ? 'ft.skip' : 'ui.back'))}</button>
      <button class="btn primary slide-next">${esc(t(last ? 'slide.start' : 'slide.next'))}</button></div>`;
    showGuideArt(body.querySelector('img'), key);
    const move = (index) => {
      this.rideSlide = index;
      this.rideSlides(body, firstRun);
      $('slideTitle').focus();
    };
    body.querySelectorAll('.ride-slide-dots button').forEach((button, index) => press(button, () => move(index)));
    press(body.querySelector('.slide-next'), () => last ? this.hooks.chooseRide(true) : move(i + 1));
    press(body.querySelector('.slide-skip'), () => firstRun ? this.hooks.chooseRide(false) : this.openPanel('how'));
  }

  howGuide(body, checklist, skillCount) {
    const topics = [
      ['how.controls', 'ft.controls'], ['how.jumping', 'how.jump'],
      ['how.grabs', 'how.grab'], ['how.obstacles', 'how.avoid'],
      ['ft.score', 'ft.scoreHelp'], ['title.daily', 'how.daily', 'ranks'],
      ['nav.missions', 'ft.progressHelp', 'missions'], ['nav.riders', 'ft.shopHelp', 'shop'],
      ['how.multiplayer', 'race.rules', this.raceClient() ? 'race' : null], ['how.skills'],
    ];
    const selected = this.guideTopic;
    const replay = `<button id="practiceGo" class="btn primary">${esc(t('ft.replay'))}</button>`;
    if (selected == null) {
      body.innerHTML = `<div class="guide-menu">${topics.map(([title], i) =>
        `<button data-topic="${i}"><span>${esc(t(title))}</span>${title === 'how.skills' ? `<small>${skillCount}/4</small>` : ''}</button>`).join('')}</div><div class="guide-actions"><button class="btn" id="guideSlides">${esc(t('slide.overview'))}</button>${replay}</div>`;
      press($('guideSlides'), () => this.openPanel('overview'));
      for (const button of body.querySelectorAll('[data-topic]')) {
        press(button, () => {
          this.guideTopic = Number(button.dataset.topic);
          this.renderPanel();
          $('guideHeading').focus();
        });
      }
      return;
    }
    const [title, info, destination] = topics[selected];
    const instruction = { 'how.jumping': 'how.jump.h', 'how.grabs': 'how.grab.h', 'how.obstacles': 'how.avoid.h' }[title];
    const content = info ? `<p>${esc(info === 'race.rules' ? this.raceRules() : t(info))}</p>` : `<ul class="practice-skills">${checklist}</ul>`;
    const linkLabel = { ranks: 'nav.ranks', missions: 'nav.missions', shop: 'nav.riders', race: 'race.title' };
    const replayTour = hasFeatureTour(destination);
    body.innerHTML = `<button id="guideBack" class="guide-back">‹ ${esc(t('how.topics'))}</button>
      <section class="guide-detail"><h3 id="guideHeading" tabindex="-1">${esc(t(instruction || title))}</h3>${content}</section>` +
      '<div class="guide-actions">' + (destination ? `<button id="guideOpen" class="btn">${esc(replayTour ? t('tour.replay', { panel: t(linkLabel[destination]) }) : t(linkLabel[destination]))} ›</button>` : '') + replay + '</div>';
    press($('guideBack'), () => {
      this.guideTopic = null;
      this.renderPanel();
      body.querySelector(`[data-topic="${selected}"]`).focus();
    });
    if (destination) press($('guideOpen'), () => {
      this.closePanel();
      this.openPanel(destination === 'race' && this.raceIn() ? 'lobby' : destination, { replayTour });
    });
  }

  openPanel(name, { replayTour = false } = {}) {
    if (!this.panelName) this.panelOpener = document.activeElement;
    this.dismissFeatureTour();
    this.panelName = name;
    if (name === 'how') this.guideTopic = null;
    const slideshow = name === 'firstRide' || name === 'overview';
    if (slideshow) this.rideSlide = 0;
    this.el.panel.classList.toggle('ride-slides', slideshow);
    if (name === 'race') {
      this.raceHowOpen = !this.hooks.seenRaceGuide();
      if (this.raceHowOpen) this.raceTab = 'race';
    }
    if (name === 'settings') this.settingsTab = 'game'; // always reopens on its Game tab
    if (name === 'ranks' && this.host()) this.hooks.refreshOnline();
    if (name === 'ranks' && this.raceClient()) this.raceClient().requestBoard();
    this.hooks.tap('panelOpen');
    this.panelOpenedAt = performance.now();
    $('panelClose').classList.remove('hidden'); // accountPanel hides it behind the apps' sign-in
    this.renderPanel();
    this.el.panel.classList.toggle('lobby', name === 'lobby');
    this.el.panel.classList.toggle('shop', name === 'shop');
    this.el.panel.classList.toggle('how', name === 'how');
    // The lobby's riders and the shop's fox stand behind the panel: no title stack over them.
    if (name === 'lobby' || name === 'shop') this.el.title.classList.add('out');
    this.el.panel.classList.remove('hidden');
    this.syncLayers();
    (slideshow ? $('slideTitle') : this.el.panelTitle).focus({ preventScroll: true });
    if (hasFeatureTour(name) && (this.hooks.beginFeatureTour(name) || replayTour)) {
      this.featureTour = openFeatureTour(this.el.panel, name, () => {
        this.dismissFeatureTour();
        $('panelClose').focus({ preventScroll: true });
      });
    }
  }

  dismissFeatureTour() {
    if (!this.featureTour) return;
    this.featureTour.close();
    this.featureTour = null;
  }

  // The apps open on sign-in, and it stays until the player signs in (DECISIONS 75).
  signInGate() {
    const live = APP && this.live();
    return !!live && !live.session;
  }

  requireSignIn() {
    if (this.signInGate() && this.panelName !== 'account') {
      if (this.panelName) this.closePanel(true);
      this.openPanel('account');
    }
  }

  closePanel(force) {
    if (!this.panelName) return;
    // The lobby only closes by leaving (refund) or when the race starts.
    if (this.panelName === 'lobby' && !force) return;
    if (this.panelName === 'account' && this.signInGate() && !force) return;
    const was = this.panelName;
    this.dismissFeatureTour();
    this.panelName = '';
    this.shopConfirm = null;
    if (was === 'shop') (this.tryOn = {}), this.hooks.preview();
    this.el.panel.classList.add('hidden');
    this.hooks.tap('panelClose');
    this.syncLayers();
    const opener = this.panelOpener;
    this.hooks.panelClosed(was);
    if (!this.panelName) opener?.focus({ preventScroll: true });
    this.refreshTitle();
  }

  renderPanel() {
    const body = this.el.panelBody;
    const name = this.panelName;
    const focused = document.activeElement;
    const key = body.contains(focused) && Object.keys(focused.dataset)[0];
    const focusSelector = body.contains(focused) && (focused.id ? '#' + CSS.escape(focused.id) :
      key && '[data-' + key + '="' + CSS.escape(focused.dataset[key]) + '"]');
    const p = this.profile();
    const titles = { firstRide: 'slide.overview', overview: 'slide.overview', practiceResult: 'ft.results', lobby: 'lobby.title', race: 'race.title', account: this.live()?.session ? 'acct.profile' : 'acct.title', how: 'how.title', missions: 'missions.title', shop: 'shop.title', ranks: 'ranks.title', settings: 'settings.title' };
    // With races on, Ranks has two tabs: today's mountain and the race leaders.
    const raceRanks = name === 'ranks' && !!this.raceClient();
    const ranksTab = raceRanks ? this.ranksTab || 'daily' : 'daily';
    this.el.panelTitle.textContent = t(name === 'ranks' && ranksTab === 'race' ? 'ranks.raceTitle' : titles[name]);
    if (name === 'race') {
      this.racePanel(body);
    } else if (name === 'firstRide' || name === 'overview') {
      this.rideSlides(body, name === 'firstRide');
    } else if (name === 'how' || name === 'practiceResult') {
      const result = name === 'practiceResult' ? this.hooks.practiceResult() : null;
      const skills = result ? result.skills : this.hooks.practiceSkills();
      const checklist = ['carve', 'jump', 'grab', 'dash'].map(id =>
        `<li>${skills.includes(id) ? '✓' : '○'} ${esc(t('ft.' + id))}</li>`).join('');
      const action = (id, key, primary) => `<button id="${id}" class="btn${primary ? ' primary' : ''}">${esc(t(key))}</button>`;
      const note = (key) => `<p class="note">${esc(t(key))}</p>`;
      if (name === 'how') {
        this.howGuide(body, checklist, skills.length);
      } else {
        const summary = result?.summary;
        const recap = summary ? `<p class="practice-score"><b>${summary.score} ${esc(t('unit.pts'))}</b> · ${esc(t('end.ridden', { n: summary.distance }))}</p>` +
          (summary.cause && summary.cause !== 'timeout' ? `<p class="note">${esc(rideCause(summary))}</p>` : '') : '';
        const steps = ['ride', 'collect', 'customize', 'race'].map(step => `<li>${esc(t('ft.loop.' + step))}</li>`).join('');
        const objective = `<figure class="practice-objective"><img width="960" height="320" alt=""><figcaption><ol>${steps}</ol></figcaption></figure>`;
        body.innerHTML = objective + recap + note('ft.intro') + `<ul class="practice-skills">${checklist}</ul>` +
          action('practiceGo', 'ft.replay', false) + action('practiceSolo', 'title.solo', true);
        showGuideArt(body.querySelector('.practice-objective img'), 'practiceObjective');
        press($('practiceSolo'), () => this.hooks.chooseRide(false));
      }
      press($('practiceGo'), () => this.hooks.chooseRide(true));
    } else if (name === 'missions') {
      const M = CONFIG.meta;
      const next = nextStreakReward(p);
      const reward = (r) => (r.flakes ? t('reward.flakes', { n: r.flakes }) : r.rider ? t('reward.rider') : t('reward.board'));
      const days = M.streakRewards.map((r) => `<div class="${p.streak >= r.day ? 'got' : ''}"><b>${r.day}</b>${esc(r.flakes ? r.flakes + ' ❄' : r.rider ? '🏂' : '🛹')}</div>`).join('');
      this.dailyReward();
      body.innerHTML =
        (this.rewardHtml || '') +
        p.missions.active.map((m) => this.missionRow(m, false)).join('') +
        (p.missions.active.some((m) => m.done) ? `<p class="note">${esc(t('missions.new'))}</p>` : '') +
        `<div class="row"><div class="ico">🔥</div><div class="grow"><h3>${esc(t('streak.title'))} · ${Math.max(1, p.streak)}</h3><p>${esc(t('streak.next', { d: next.day, r: reward(next) }))}</p></div></div>` +
        `<div class="streak">${days}</div>`;
    } else if (name === 'shop' && this.shopTab === 'shards' && this.hooks.purchases().available) {
      this.storePanel(body, p);
    } else if (name === 'shop') {
      if (this.shopTab === 'shards') this.shopTab = 'rider';
      const type = this.shopTab;
      // Trails start with "no trail", always owned.
      const list = type === 'rider' ? RIDERS : type === 'board' ? BOARDS : [{ id: 'none' }].concat(TRAILS);
      const current = type === 'rider' ? p.rider : type === 'board' ? p.board : p.trail || 'none';
      // Shards items need the server profile, which carries the wallet balance.
      const shards = typeof p.shards === 'number' ? p.shards : null;
      const goldDefs = `<defs><linearGradient id="gldx" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF1B8"/><stop offset="0.45" stop-color="#E8B530"/><stop offset="1" stop-color="#8A5A0C"/></linearGradient></defs>`;
      const galaxyStars = `<g fill="#c9daff"><path d="m22 44 .8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8zm16-2 .6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/><circle cx="35" cy="51" r=".9"/><circle cx="26" cy="53" r=".7"/></g>`;
      const streakDay = (id) => (CONFIG.meta.streakRewards.find((r) => r[type] === id) || {}).day;
      const orbit = (fx, cx, cy, rx, ry) => {
        if (!fx) return '';
        const halo = fx === 'gold' ? '#ffad28' : '#d17aff';
        return `<g transform="translate(${cx} ${cy}) rotate(-12)" fill="none">
          <ellipse rx="${rx}" ry="${ry}" stroke="${halo}" stroke-width="4" opacity=".40"/>
          <ellipse rx="${rx}" ry="${ry}" stroke="${halo}" stroke-width="1.6"/>
          <ellipse rx="${rx}" ry="${ry}" pathLength="100" stroke="#fffae9" stroke-width="1.3" stroke-linecap="round" stroke-dasharray="19 81"/>
        </g>`;
      };
      const riderCard = (it) => {
        const gold = it.fx === 'gold';
        const galaxy = it.fx === 'galaxy';
        const jacket = galaxy ? '#202e54' : gold ? '#b37a25' : it.hoodie;
        const gear = gold ? 'url(#gldx)' : '#232732';
        const trim = it.id === RIDERS[0].id ? '#ff761b' : it.trim;
        return `<svg viewBox="0 0 60 60" style="position:absolute;left:50%;top:2px;width:56px;height:56px;transform:translateX(-50%)">
          ${gold ? goldDefs : ''}
          <g transform="translate(6 0) scale(0.8)">
            <path d="M9 58 11 47Q18 39 30 39T49 47L51 58Z" fill="${jacket}"/>
            <path d="M16 47Q30 55 44 47M30 47V58" fill="none" stroke="${trim}" stroke-width="2"/>
            ${galaxy ? galaxyStars : ''}
            <path d="M12 5 24 17 16 27ZM48 5 36 17 44 27Z" fill="${it.fur}"/>
            <path d="M15 11 21 18 16 22ZM45 11 39 18 44 22Z" fill="${it.cream}"/>
            <ellipse cx="30" cy="26" rx="16" ry="14" fill="${it.fur}"/>
            ${galaxy ? '<path d="m28 13 .6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6z" fill="#e8e1ff"/>' : ''}
            <path d="M14 28Q30 38 46 28Q42 40 30 41Q18 40 14 28Z" fill="${it.cream}"/>
            <path d="M13 25C12 6 48 6 47 25" fill="none" stroke="${gold ? '#342c27' : gear}" stroke-width="5"/>
            <rect x="9" y="20" width="9" height="14" rx="4" fill="${gear}"/>
            <rect x="42" y="20" width="9" height="14" rx="4" fill="${gear}"/>
            <path d="M10 24v6m40-6v6" stroke="${it.gear}" stroke-width="2"/>
            <rect x="15" y="19" width="30" height="12" rx="5" fill="${gold ? '#302c32' : gear}" stroke="${trim}" stroke-width="1.5"/>
            <path d="m20 24 5-2 12 1 3 3-15 1Z" fill="${gold ? '#dea95d' : '#78c6fa'}"/>
            <circle cx="30" cy="35" r="2.2" fill="#15161a"/>
            ${orbit(it.fx, 30, 48, 24, 4.5)}
          </g>
        </svg>`;
      };
      const boardCard = (it) => {
        const classic = it.id === BOARDS[0].id;
        const edge = classic ? '#1cd9ff' : it.edge;
        const print = classic ? '#73f8ff' : it.stripe;
        const finish = it.fx === 'galaxy' ? 'gx' : it.fx === 'gold' ? 'gd' : '';
        return `<i class="${finish}" style="inset:33% 8% auto;height:34%;border-radius:10px;background:${it.deck};box-shadow:0 2px 0 ${edge}"></i>
          <svg viewBox="0 0 82 42" width="100%" height="100%" preserveAspectRatio="none" style="position:relative" aria-hidden="true">
            <path d="m12 21 3-3 3 3-3-1zm7 0 3-3 3 3-3-1zm-4 1q4 5 7 0z" fill="${print}"/>
            <path d="M32 17v8m16-8v8" stroke="#202737" stroke-width="4.5"/>
            ${orbit(it.fx, 41, 21, 38, 9)}
          </svg>`;
      };
      const sw = (it) =>
        type === 'rider'
          ? riderCard(it)
          : type === 'board'
            ? boardCard(it)
            : it.id === 'none'
              ? `<i class="trail-sw none"></i>`
              : `<i class="trail-sw ${it.pulse ? 'pulse' : ''}" style="--a:${it.colors[0]};--b:${it.colors[1]};--c:${it.colors[2] || it.colors[1]};${it.rainbow ? 'background:linear-gradient(90deg,#ff4d6d,#ffd23f,#3ddc97,#35d6ff,#9b6bff,#ff4d6d);background-size:200% 100%' : ''}"></i>`;
      // Confirm before buying: what it is, what it costs, and from which wallet.
      const ask = this.shopConfirm && this.shopConfirm.type === type ? list.find((it) => it.id === this.shopConfirm.id) : null;
      if (ask) {
        const cost = ask.shards ? '💎 ' + ask.shards : '❄ ' + ask.cost;
        body.innerHTML =
          `<div class="buy-confirm"><div class="item ${ask.shards ? 'gem' : ''}"><div class="swatch">${sw(ask)}</div></div>` +
          `<h3>${esc(t('shop.confirm', { item: t(type + '.' + ask.id) }))}</h3><div class="cost">${cost}</div>` +
          `<p class="note">${esc(t(ask.shards ? 'shop.confirmShards' : 'shop.confirmFlakes', { n: ask.shards || ask.cost }))}</p>` +
          `<div class="btns"><button class="btn" id="buyNo">${esc(t('shop.cancel'))}</button><button class="btn primary" id="buyYes">${esc(t('shop.buy'))}</button></div></div>`;
        if (focusSelector) $('buyNo').focus({ preventScroll: true });
        press($('buyNo'), () => {
          this.shopConfirm = null;
          this.hooks.tap('toggle');
          this.renderPanel();
        });
        press($('buyYes'), () => {
          this.shopConfirm = null;
          this.hooks.buy(type, ask.id);
          this.renderPanel();
        });
        body.style.setProperty('--since', ((performance.now() - (this.panelOpenedAt || 0)) / 1000).toFixed(3) + 's');
        return;
      }
      // Try before buying (DECISIONS 82): tapping a card puts it on the fox above
      // the panel; the bar under the fox holds what can be done with it.
      const pick = list.find((it) => it.id === (this.tryOn[type] || current)) || list[0];
      const have = (it) => it.id === 'none' || owns(p, type, it.id);
      const buyButton = (balance, price, currency) => {
        const short = price - balance;
        const label = short > 0 ? t('shop.needMore', { n: short, currency }) : t('shop.buy') + ' ' + currency + ' ' + price;
        return `<button class="btn buy ${pick.shards ? 'gem' : ''}" data-buy="${pick.id}" ${short > 0 ? 'disabled' : ''}>${esc(label)}</button>`;
      };
      let act;
      if (pick.id === current) act = `<button class="btn" disabled>${esc(t('shop.inUse'))}</button>`;
      else if (have(pick)) act = `<button class="btn primary" data-use="${pick.id}">${esc(t(pick.id === 'none' ? 'shop.off' : 'shop.use'))}</button>`;
      else if (pick.shards) act = shards == null ? `<button class="btn" disabled>💎 ${pick.shards} · ${esc(t('shop.signIn'))}</button>` : buyButton(shards, pick.shards, '💎');
      else if (pick.cost < 0) act = `<button class="btn" disabled>${esc(t('shop.streak', { n: streakDay(pick.id) || 7 }))}</button>`;
      else act = buyButton(p.flakes, pick.cost, '❄');
      const tag = (it) => (it.id === current ? '✓ ' + t('shop.inUse') : have(it) ? t('shop.owned') : it.shards ? '💎 ' + it.shards : it.cost < 0 ? t('shop.streak', { n: streakDay(it.id) || 7 }) : '❄ ' + it.cost);
      body.innerHTML =
        `<div class="try-bar"><b>${esc(t(type + '.' + pick.id))}</b>${act}</div>` +
        this.shopTabs(type) +
        `<div class="shop-wallet"><div class="chip gold">❄ <b>${p.flakes}</b></div>${shards != null ? `<div class="chip gold shards">💎 <b>${shards}</b></div>` : ''}</div><div class="grid">` +
        list.map((it) => `<button type="button" aria-pressed="${it.id === pick.id}" class="item ${it.id === current ? 'sel' : ''} ${it.id === pick.id ? 'try' : ''} ${it.shards ? 'gem' : ''}" data-pick="${it.id}"><span class="swatch">${sw(it)}</span><strong>${esc(t(type + '.' + it.id))}</strong><small>${esc(tag(it))}</small></button>`).join('') +
        `</div><p class="note">${esc(t(type === 'trail' || list.some((it) => it.shards) ? 'shop.shardsNote' : 'shop.cosmetic'))}</p>`;
      body.querySelectorAll('[data-pick]').forEach((b) =>
        press(b, () => {
          const id = b.getAttribute('data-pick');
          this.tryOn[type] = id === current ? undefined : id;
          this.hooks.tap('toggle');
          this.hooks.preview();
          this.renderPanel();
        })
      );
      this.bindShopTabs(body);
      body.querySelectorAll('[data-use]').forEach((b) =>
        press(b, () => {
          this.tryOn[type] = undefined;
          this.hooks.select(type, b.getAttribute('data-use'));
          this.renderPanel();
        })
      );
      body.querySelectorAll('[data-buy]').forEach((b) =>
        press(b, () => {
          if (b.disabled) return;
          this.shopConfirm = { type, id: b.getAttribute('data-buy') };
          this.hooks.tap('toggle');
          this.renderPanel();
        })
      );
    } else if (name === 'account') {
      this.accountPanel(body);
    } else if (name === 'lobby') {
      this.lobbyPanel(body);
    } else if (name === 'ranks' && ranksTab === 'race') {
      this.raceRanks(body);
    } else if (name === 'ranks' && this.host()) {
      this.onlineRanks(body);
    } else if (name === 'ranks') {
      const rows = leaderboard(p, p.day);
      body.innerHTML =
        rows
          .map(
            (r, i) =>
              `<div class="lb ${r.you ? 'you' : ''}"><span class="n">${i + 1}</span><span class="who">${r.cpu ? `<span class="tagc">${esc(t('ranks.cpu'))}</span>` : ''}${esc(r.you ? t('ranks.you') : r.name)}</span><span>${r.score} ${esc(t('unit.pts'))}</span></div>`
          )
          .join('') + `<p class="note">${esc(t('ranks.note'))}</p>`;
    } else if (name === 'settings') {
      const st = p.settings;
      const sw = (key) => `<div class="set"><span>${esc(t('settings.' + key))}</span><button class="switch ${st[key] ? 'on' : ''}" data-sw="${key}" aria-label="${esc(t('settings.' + key))}" role="switch" aria-checked="${!!st[key]}"></button></div>`;
      const range = (key, max) => `<div class="set"><label for="range-${key}">${esc(t('settings.' + key))} <small>${Math.round(st[key] * 100)}%</small></label><input id="range-${key}" aria-valuetext="${Math.round(st[key] * 100)}%" type="range" min="0" max="${max}" step="0.05" value="${st[key]}" aria-label="${esc(t('settings.' + key))}" data-range="${key}"></div>`;
      const sel = (key, opts) => `<div class="set"><span>${esc(t('settings.' + key))}</span><select aria-label="${esc(t('settings.' + key))}" data-sel="${key}">${opts.map(([v, label]) => `<option value="${v}" ${st[key] === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div>`;
      // The apps add a Privacy tab (DECISIONS 92, as in Bramble Bay).
      const ads = this.hooks.ads && this.hooks.ads();
      const privacyTab = !!(ads && ads.available);
      if (!privacyTab) this.settingsTab = 'game';
      const tabs = privacyTab ? `<div class="tabs">${['game', 'privacy'].map((k) => `<button data-tab="${k}" class="${this.settingsTab === k ? 'on' : ''}">${esc(t('settings.tab.' + k))}</button>`).join('')}</div>` : '';
      if (this.settingsTab === 'privacy') {
        const row = (label, control) => `<div class="set privacy-row"><span>${esc(label)}</span>${control}</div>`;
        const link = (url) => `<a class="btn" href="${url}" target="_blank" rel="noopener" data-link>${esc(t('privacy.open'))}</a>`;
        const signedIn = this.raceSignedIn();
        body.innerHTML =
          tabs +
          row(t('privacy.choices'), `<button class="btn" id="privChoices">${esc(t('privacy.change'))}</button>`) +
          row(t('privacy.doNotSell'), `<button class="switch ${privacy.doNotSell ? 'on' : ''}" id="privSell" aria-label="${esc(t('privacy.doNotSell'))}" role="switch" aria-checked="${!!privacy.doNotSell}"></button>`) +
          row(t('privacy.policy'), link(CONFIG.privacy.policy)) +
          // Only while signed in: there is no account to delete otherwise.
          (signedIn ? row(t('privacy.delete'), link(CONFIG.privacy.deleteAccount)) + `<p class="note">${esc(t('privacy.deleteNote'))}</p>` : '');
        body.querySelectorAll('[data-link]').forEach((a) => a.addEventListener('pointerdown', (e) => e.stopPropagation()));
        press($('privChoices'), () => this.ask('consent').then((yes) => ads.setPrivacy({ consent: yes })));
        press($('privSell'), () => {
          ads.setPrivacy({ doNotSell: !privacy.doNotSell });
          $('privSell').classList.toggle('on', privacy.doNotSell);
          $('privSell').setAttribute('aria-checked', String(privacy.doNotSell));
        });
      } else {
        body.innerHTML =
          tabs +
          range('music', 1) +
          range('sfx', 1) +
          (CONFIG.announcer ? sw('announcer') : '') +
          sw('haptics') +
          sw('tapSteer') +
          sw('colorblind') +
          sw('reducedMotion') +
          range('shake', 1) +
          sel('lang', [['auto', LANG_NAMES.auto]].concat(LANGS.map((l) => [l, LANG_NAMES[l]]))) +
          sel('theme', [['glacier', t('theme.glacier')], ['arcade', t('theme.arcade')]]) +
          sel('quality', ['auto', 'low', 'medium', 'high'].map((q) => [q, t('quality.' + q)]));
      }
      body.querySelectorAll('[data-tab]').forEach((b) =>
        press(b, () => {
          this.settingsTab = b.getAttribute('data-tab');
          this.renderPanel();
        })
      );
      body.querySelectorAll('[data-sw]').forEach((b) =>
        press(b, () => {
          const key = b.getAttribute('data-sw');
          this.hooks.setting(key, !st[key]);
          b.classList.toggle('on', !!st[key]);
          b.setAttribute('aria-checked', String(!!st[key]));
        })
      );
      body.querySelectorAll('[data-range]').forEach((r) => {
        r.addEventListener('pointerdown', (e) => e.stopPropagation());
        r.addEventListener('input', () => {
          const percent = Math.round(+r.value * 100) + '%';
          r.labels[0].querySelector('small').textContent = percent;
          r.setAttribute('aria-valuetext', percent);
          this.hooks.setting(r.dataset.range, +r.value);
        });
      });
      body.querySelectorAll('[data-sel]').forEach((r) => {
        r.addEventListener('pointerdown', (e) => e.stopPropagation());
        r.addEventListener('change', () => this.hooks.setting(r.getAttribute('data-sel'), r.value));
      });
    }
    if (raceRanks) this.ranksTabs(body);
    for (const tab of body.querySelectorAll('[data-tab], [data-rtab]')) tab.setAttribute('aria-pressed', tab.classList.contains('on'));
    if (focusSelector && !focused.isConnected) {
      const next = body.querySelector(focusSelector) || body.querySelector('[data-pick][aria-pressed="true"]') || this.el.panelTitle;
      next.focus({ preventScroll: true });
    }
    this.featureTour?.refresh();
    // Rows slide in once per opening. A re-render when data arrives (the live
    // board, race leaders) carries on from where the slide-in has got to
    // instead of starting it again (style.css: --since).
    body.style.setProperty('--since', ((performance.now() - (this.panelOpenedAt || 0)) / 1000).toFixed(3) + 's');
  }
}
