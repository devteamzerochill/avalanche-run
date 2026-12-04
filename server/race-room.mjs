// The endurance race room: one long-lived room that runs a race every cycle.
//
// Cycle: check-in for the next race is always open. LOCK_MS before the start
// the entries close; with fewer than the minimum riders every fee is refunded,
// otherwise the countdown goes out and the race starts on the cycle boundary.
//
// Authority: each phone simulates its own ride and streams its inputs. The
// server replays every rider's inputs with the game's own simulation, so it
// alone decides who died when. Last alive wins; same-tick deaths are ranked by
// distance; an exact tie on both shares first place (and the prize).
import { randomInt } from 'node:crypto';
import { Room } from '@colyseus/core';
import { CONFIG, QUICK_CHAT } from '../src/config.js';
import { Sim, gridStart } from '../src/core/sim.js';
import { Recorder } from '../src/core/replay.js';
import { judgeRide } from './scripted.mjs';
import { measureRide } from './humanity.mjs';

const TICKS_PER_S = 60;
const W = CONFIG.lane.halfWidth;
// A dropped connection keeps its seat this long: Colyseus reconnects by itself. During a
// race the 3 s input grace (dropTicks) still decides who is out; in the lobby a rider who
// doesn't come back is refunded at the lock instead of losing the fee without riding.
const RECONNECT_SECONDS = 20;

export class EnduranceRoom extends Room {
  maxClients = 500;
  autoDispose = false;
  maxMessagesPerSecond = 60;

  onCreate() {
    const options = EnduranceRoom.settings;
    this.db = options.db;
    this.cycleMs = options.cycleMs;
    this.lockMs = options.lockMs;
    this.dropTicks = options.dropTicks;
    this.nearRiders = options.nearRiders || 10;
    this.farEvery = options.farEvery || 5;
    this.pings = new Map(); // user id -> the round trip their phone measured (ms)
    this.leadTicks = options.leadTicks;
    this.ramp = options.ramp;
    this.log = options.log || (() => {});
    this.next = null; // the race taking entries
    this.race = null; // the race being ridden
    this.users = new Map(); // user id -> client
    this.busy = Promise.resolve(); // ledger calls run one at a time

    this.onMessage('checkin', (client) => this.queue(() => this.checkIn(client)));
    // Leaving the lobby: the check-in is cancelled and the fee refunded while check-in is open.
    this.onMessage('withdraw', (client) => {
      const n = this.next; // the race the rider is leaving, even if the queue reaches it after the lock
      this.queue(() => this.withdraw(client, n));
    });
    this.onMessage('chat', (client, m) => this.chat(client, m));
    // The phone's measured round trip, for that rider's input grace (a longer grace only
    // delays being dropped; inputs can't come early, so claiming a slow link gains nothing).
    this.onMessage('net', (client, m) => {
      const ms = Number(m && m.ms);
      if (Number.isFinite(ms)) this.pings.set(client.auth.id, Math.max(0, Math.min(5000, ms)));
    });
    this.onMessage('inputs', (client, m) => this.inputs(client, m));
    this.onMessage('balance', (client) => this.queue(() => this.sendBalance(client)));
    this.onMessage('board', (client) => this.queue(() => this.sendBoard(client)));
    // Rematch: the last fair race's slope and its top 3 riders' inputs, as ghosts.
    this.onMessage('rematch', (client) => client.send('rematch', this.lastRace || { race: null }));
    this.lastRace = null;

    // Races left by a process that is gone (a restart or redeploy) can't finish: refund them now.
    this.queue(() => this.closeStale(Date.now(), true));
    this.queue(() => this.openNext(Date.now()));
    this.clock.setInterval(() => this.loop(), 100);
  }

  queue(fn) {
    this.busy = this.busy.then(fn).catch((err) => this.log('error', err.message));
    return this.busy;
  }

  async onAuth(client, options) {
    const user = await this.db.user(options && options.token);
    if (!user) throw new Error('sign in to race');
    return user;
  }

  onJoin(client) {
    const u = client.auth;
    // One connection per player: a second tab takes over.
    const old = this.users.get(u.id);
    if (old && old !== client) {
      try {
        old.leave(4000, 'signed in elsewhere');
      } catch (err) {
        /* a dropped connection waiting to reconnect: nothing to close */
      }
    }
    this.users.set(u.id, client);
    client.send('hello', { serverNow: Date.now(), you: { name: nameOf(u) }, next: this.nextInfo(u.id), race: this.raceInfo(u.id), cycleMs: this.cycleMs });
    this.queue(() => this.sendBalance(client));
  }

  // Dropped without leaving (network change, a phone call): keep the seat while it reconnects.
  onDrop(client) {
    const u = client.auth;
    if (!u || this.users.get(u.id) !== client) return;
    this.log('drop', nameOf(u));
    this.allowReconnection(client, RECONNECT_SECONDS);
  }

  onReconnect(client) {
    const u = client.auth;
    this.users.set(u.id, client);
    this.log('back', nameOf(u));
    client.send('next', this.nextInfo(u.id));
    // Still riding: say where the server's replay is, so the phone resends what was lost.
    const x = this.race && !this.race.done && this.race.riders.get(u.id);
    if (x && x.alive && this.race.goAt) client.send('resume', { race: this.race.id, tick: x.sim.tick });
    this.queue(() => this.sendBalance(client));
  }

  onLeave(client) {
    const u = client.auth;
    if (!u || this.users.get(u.id) !== client) return;
    this.users.delete(u.id);
    // Leaving mid-race counts as dying at the last confirmed tick.
    const r = this.race && this.race.riders.get(u.id);
    if (r && r.alive && this.race.goAt) this.out(r, 'left');
  }

  async sendBalance(client) {
    const b = await this.db.rpc('race_balance', { p_user: client.auth.id });
    if (b && Number.isInteger(b.min_riders)) this.minRiders = b.min_riders; // the race settings' minimum
    client.send('balance', b);
  }

  // --- the cycle -----------------------------------------------------------------

  async openNext(now) {
    const startAt = Math.ceil((now + this.lockMs + 1000) / this.cycleMs) * this.cycleMs;
    // Unique even if the server restarts inside a cycle.
    const id = 'r' + startAt.toString(36) + '-' + randomInt(36 ** 4).toString(36);
    const seed = randomInt(1, 2 ** 31);
    const res = await this.db.rpc('race_open', { p_race: id, p_seed: seed });
    this.next = { id, seed, startAt, fee: res.fee, prizePct: res.prize_pct, podium: res.podium === true, entries: new Set(), pot: 0 };
    this.log('open', id, new Date(startAt).toISOString());
    this.broadcastNext();
    this.queue(() => this.closeStale(now)); // after whatever called this, one ledger call at a time
  }

  // A restart or redeploy leaves its open or running race behind in the ledger,
  // with any fees still held. Races end inside their cycle, so one whose start
  // is two cycles past is stale: cancel it, which refunds every fee. The margin
  // also spares the race of an old process still running beside a new one.
  // At start-up (all) every race in the ledger belongs to a process that is gone, so none waits.
  async closeStale(now, all) {
    const rows = await this.db.unclosedRaces();
    for (const row of rows) {
      if ((this.next && row.id === this.next.id) || (this.race && row.id === this.race.id)) continue;
      const fromId = /^r([0-9a-z]+)-/.exec(row.id);
      const startAt = fromId ? parseInt(fromId[1], 36) : Date.parse(row.created_at) + this.cycleMs;
      if (!all && !(startAt + 2 * this.cycleMs < now)) continue;
      const res = await this.db.rpc('race_cancel', { p_race: row.id });
      this.log('stale race cancelled', row.id, (res && res.refunded) || 0, 'refunded');
    }
  }

  nextInfo(userId) {
    const n = this.next;
    // names and looks: who is in the lobby, in check-in order (me: this player's place in it).
    return n ? { id: n.id, startAt: n.startAt, lockAt: n.startAt - this.lockMs, fee: n.fee, prizePct: n.prizePct, podium: n.podium, riders: n.entries.size, pot: n.pot, in: n.entries.has(userId), me: [...n.entries].indexOf(userId), names: [...n.entries].map((id) => (n.names && n.names.get(id)) || 'rider'), looks: [...n.entries].map((id) => (n.looks && n.looks.get(id)) || null) } : null;
  }

  raceInfo(userId) {
    const r = this.race;
    if (!r) return null;
    // i is the rider's grid slot; start is where it puts them.
    return { id: r.id, seed: r.seed, goAt: r.goAt || r.startAt, ramp: this.ramp, pot: r.pot, riders: r.list.map((x) => ({ i: x.i, name: x.name, look: x.look, start: x.start })), me: r.riders.has(userId) ? r.riders.get(userId).i : -1, started: !!r.goAt };
  }

  broadcastNext() {
    for (const [id, c] of this.users) c.send('next', this.nextInfo(id));
  }

  // The race leaderboard (wins, then Shards won), with this rider's own row.
  async sendBoard(client) {
    const res = await this.db.rpc('race_board', { p_user: client.auth.id, p_limit: 8 });
    client.send('board', res);
  }

  // Each rider's outfit, board and trail, read from their profile so nobody can
  // show items they don't own (DECISIONS 71). Looks only: a failure leaves the default.
  async readLooks(n, ids) {
    n.looks = n.looks || new Map();
    try {
      const res = await this.db.rpc('race_looks', { p_users: ids });
      for (const id of ids) if (res && res[id]) n.looks.set(id, res[id]);
    } catch (err) {
      this.log('looks', err.message);
    }
  }

  async checkIn(client) {
    const n = this.next;
    if (!n) return client.send('checkin', { ok: false, reason: 'no race open' });
    const res = await this.db.rpc('race_check_in', { p_race: n.id, p_user: client.auth.id });
    if (res.ok) {
      n.entries.add(client.auth.id);
      n.pot = res.pot;
      n.names = n.names || new Map();
      n.names.set(client.auth.id, nameOf(client.auth));
      await this.readLooks(n, [client.auth.id]);
    }
    client.send('checkin', Object.assign({ race: n.id }, res));
    if (res.ok) this.broadcastNext();
  }

  async withdraw(client, n) {
    if (!n || n.locking) return client.send('withdraw', { ok: false, reason: 'check-in closed' });
    const res = await this.db.rpc('race_withdraw', { p_race: n.id, p_user: client.auth.id });
    if (res.ok) {
      n.entries.delete(client.auth.id);
      n.pot = res.pot;
    }
    client.send('withdraw', Object.assign({ race: n.id }, res));
    if (res.ok) {
      this.broadcastNext();
      await this.sendBalance(client);
    }
  }

  // Quick chat: a phrase or emote id from the fixed list, never free text, so
  // nothing needs moderating. Heard by the riders of the same lobby or race
  // (riders still in and those who are out and spectating).
  chat(client, m) {
    const u = client.auth;
    const id = m && m.id;
    if (typeof id !== 'string' || !QUICK_CHAT.includes(id)) return;
    const now = Date.now();
    this.chatAt = this.chatAt || new Map();
    if (now - (this.chatAt.get(u.id) || 0) < 1500) return;
    this.chatAt.set(u.id, now);
    const r = this.race && !this.race.done && this.race.riders.has(u.id) ? this.race : null;
    const ids = r ? r.list.map((x) => x.id) : this.next && this.next.entries.has(u.id) ? [...this.next.entries] : [];
    // i: the speaker's grid slot (race) or lobby place, so their rider can react.
    const i = r ? r.riders.get(u.id).i : ids.indexOf(u.id);
    for (const to of ids) {
      const c = this.users.get(to);
      if (c) c.send('chat', { name: nameOf(u), id, i, me: to === u.id, race: r ? r.id : this.next.id });
    }
  }

  loop() {
    const now = Date.now();
    const n = this.next;
    if (n && !n.locking && now >= n.startAt - this.lockMs) {
      n.locking = true;
      this.queue(() => this.lock(n, now));
    }
    const r = this.race;
    if (!r) return;
    if (!r.goAt && now >= r.startAt) this.go(r, now);
    if (r.goAt && !r.done) {
      const expected = Math.floor(((now - r.goAt) / 1000) * TICKS_PER_S);
      for (const x of r.list) {
        // Inputs stopped arriving: out at the last confirmed tick.
        if (x.alive && expected - x.sim.tick > this.graceTicks(x)) this.out(x, 'dropped');
      }
      this.snapshot(r, expected);
      this.checkEnd(r);
    }
  }

  async lock(n, now) {
    // A race still running when the next one starts is cut short (the ramp
    // should make this impossible); the riders left are ranked by distance.
    if (this.race && !this.race.done) await this.finish(this.race, true);
    // Riders who aren't connected at the lock (the app closed, the connection never came
    // back) would ride nothing and lose the fee: withdraw and refund them while check-in is open.
    for (const id of [...n.entries]) {
      if (this.users.has(id)) continue;
      const res = await this.db.rpc('race_withdraw', { p_race: n.id, p_user: id }).catch((err) => ({ ok: false, reason: err.message }));
      if (res && res.ok) n.entries.delete(id);
      this.log('no-show', id, res && res.ok ? 'refunded' : 'kept: ' + (res && res.reason));
    }
    const started = await this.db.rpc('race_start', { p_race: n.id });
    const ids = started.ok ? started.riders : [];
    const min = this.minRiders || 2;
    await this.openNext(now);
    if (ids.length < min) {
      const res = await this.db.rpc('race_cancel', { p_race: n.id });
      this.log('cancel', n.id, ids.length, 'riders');
      this.broadcast('cancelled', { race: n.id, refunded: res.refunded || 0, reason: 'not enough riders' });
      for (const id of ids) {
        const c = this.users.get(id);
        if (c) this.queue(() => this.sendBalance(c));
      }
      return;
    }
    // The start grid (DECISIONS 70): a random order, front row first. Rows
    // start at different distances; the slot is the rider's index.
    const grid = EnduranceRoom.settings.grid || CONFIG.race.grid;
    for (let k = ids.length - 1; k > 0; k--) {
      const j = randomInt(k + 1);
      [ids[k], ids[j]] = [ids[j], ids[k]];
    }
    await this.readLooks(n, ids); // outfits bought in the lobby
    const list = ids.map((id, i) => ({
      i,
      id,
      name: (n.names && n.names.get(id)) || 'rider',
      look: (n.looks && n.looks.get(id)) || null,
      start: gridStart(i, ids.length, grid),
      sim: new Sim(n.seed, { ramp: this.ramp, start: gridStart(i, ids.length, grid) }),
      alive: true,
      deathTick: 0,
      dist: 0,
      reason: '',
      runs: [], // the full input record, kept for verification and ghosts later
    }));
    this.race = { id: n.id, seed: n.seed, startAt: n.startAt, pot: n.pot, podium: n.podium, list, riders: new Map(list.map((x) => [x.id, x])), goAt: 0, done: false };
    this.log('countdown', n.id, list.length, 'riders');
    for (const [id, c] of this.users) c.send('countdown', this.raceInfo(id));
  }

  go(r, now) {
    r.goAt = now;
    this.broadcast('go', { race: r.id });
    this.log('go', r.id);
  }

  // --- riding ----------------------------------------------------------------------

  inputs(client, m) {
    const r = this.race;
    if (!r || !r.goAt || r.done || !m || m.race !== r.id) return;
    const x = r.riders.get(client.auth.id);
    if (!x || !x.alive) return;
    if (!Array.isArray(m.runs) || !Number.isInteger(m.from) || m.from < 0) return this.out(x, 'bad input');
    for (const run of m.runs) {
      if (!Array.isArray(run) || !Number.isInteger(run[0]) || run[0] < 1 || run[0] > 600 || typeof run[1] !== 'number' || !Number.isInteger(run[2]) || run[2] < 0 || run[2] > 3) return this.out(x, 'bad input');
    }
    // After a reconnect, batches can arrive with a gap (lost in the drop) or overlap (resent).
    // A gap asks the phone to resend from the replay's tick; an overlap skips what's applied.
    if (m.from > x.sim.tick) {
      const now = Date.now();
      if (now - (x.resumeAt || 0) > 500) {
        x.resumeAt = now;
        client.send('resume', { race: r.id, tick: x.sim.tick });
      }
      return;
    }
    let skip = x.sim.tick - m.from;
    const fresh = [];
    for (const run of m.runs) {
      const use = run[0] - Math.min(skip, run[0]);
      skip -= run[0] - use;
      if (use > 0) fresh.push([use, run[1], run[2]]);
    }
    m.runs = fresh;
    let total = 0;
    for (const run of m.runs) total += run[0];
    // Inputs for ticks that have not happened yet mean a sped-up client.
    const expected = Math.floor(((Date.now() - r.goAt) / 1000) * TICKS_PER_S);
    if (x.sim.tick + total > expected + this.leadTicks) return this.out(x, 'ahead of time');
    const input = { tx: 0, jump: false, grab: false };
    for (const [count, txCm, flags] of m.runs) {
      input.tx = Math.max(-W * 100, Math.min(W * 100, Math.round(txCm))) / 100;
      input.jump = (flags & 1) !== 0;
      input.grab = (flags & 2) !== 0;
      x.runs.push([count, Math.round(input.tx * 100), flags]);
      for (let k = 0; k < count; k++) {
        x.sim.step(input);
        x.sim.events.length = 0;
        if (x.sim.phase !== 'ride') {
          x.alive = false;
          x.deathTick = x.sim.tick;
          x.dist = x.sim.dist;
          x.reason = x.sim.cause || 'crash';
          return;
        }
      }
    }
    x.dist = x.sim.dist;
  }

  out(x, reason) {
    if (!x.alive) return;
    x.alive = false;
    x.deathTick = x.sim.tick;
    x.dist = x.sim.dist;
    x.reason = reason;
    this.log('out', x.name, reason, 'tick', x.deathTick);
  }

  // How far a rider's inputs may fall behind before they are out: 3 s, plus twice their
  // phone's round trip on a laggy link, at most twice the base.
  graceTicks(x) {
    const ping = this.pings.get(x.id) || 0;
    return this.dropTicks + Math.min(this.dropTicks, Math.ceil((ping * 2 * TICKS_PER_S) / 1000));
  }

  // Rider positions, lighter on weak links: a rider still riding hears about their nearest
  // riders every snapshot and everyone else every farEvery-th (the phone keeps the latest
  // row of each, for placings); riders who are out and watching hear about everyone; players
  // not in the race get only how many are left.
  snapshot(r, expected) {
    r.snapN = (r.snapN || 0) + 1;
    const full = r.snapN % this.farEvery === 0;
    const rows = new Map(
      r.list.map((x) => {
        const s = x.sim;
        return [x.i, [x.i, Math.round(s.dist * 10) / 10, Math.round(s.x * 100) / 100, Math.round(s.y * 100) / 100, (x.alive ? 1 : 0) | (s.air ? 2 : 0) | (s.grab ? 4 : 0), s.tick]];
      })
    );
    const all = [...rows.values()];
    const left = r.list.filter((x) => x.alive).length;
    for (const [id, c] of this.users) {
      const x = r.riders.get(id);
      if (!x) {
        if (full) c.send('riders', { race: r.id, t: expected, left, r: [] });
        continue;
      }
      let send = all;
      if (x.alive && !full && r.list.length > this.nearRiders + 1) {
        const near = r.list
          .filter((o) => o !== x)
          .sort((a, b) => Math.abs(a.sim.dist - x.sim.dist) - Math.abs(b.sim.dist - x.sim.dist))
          .slice(0, this.nearRiders);
        send = [rows.get(x.i), ...near.map((o) => rows.get(o.i))];
      }
      c.send('riders', { race: r.id, t: expected, left, r: send });
    }
  }

  checkEnd(r) {
    const alive = r.list.filter((x) => x.alive);
    if (alive.length > 1) return;
    if (alive.length === 1) {
      // The survivor must be confirmed past the last death before it has won.
      const lastDeath = Math.max(0, ...r.list.filter((x) => !x.alive).map((x) => x.deathTick));
      if (alive[0].sim.tick < lastDeath) return;
    }
    r.done = true;
    this.queue(() => this.finish(r, false));
  }

  standings(r, cut) {
    const key = (x) => [x.alive ? 1 : 0, x.alive ? 0 : x.deathTick, Math.floor(x.dist * 100)];
    const sorted = r.list.slice().sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (cut) return kb[2] - ka[2] || kb[0] - ka[0]; // cut short: furthest first
      return kb[0] - ka[0] || kb[1] - ka[1] || kb[2] - ka[2];
    });
    let place = 0;
    let prev = null;
    return sorted.map((x, idx) => {
      const k = key(x).join();
      if (k !== prev) place = idx + 1;
      prev = k;
      return { x, place };
    });
  }

  async finish(r, cut) {
    r.done = true;
    if (r.finished) return;
    r.finished = true;
    const rows = this.standings(r, cut);
    const results = rows.map(({ x, place }) => ({ user_id: x.id, place, death_tick: x.alive ? x.sim.tick : x.deathTick, distance: Math.floor(x.dist) }));
    // A win that follows the game's own bot voids the race: nobody is paid and
    // every fee goes back.
    const flagged = rows.filter(({ x, place }) => place === 1).filter(({ x }) => {
      const v = judgeRide(r.seed, this.ramp, x.runs, x.start);
      this.log('judge', x.name, JSON.stringify({ exact: +v.exact.toFixed(3), follow: +v.follow.toFixed(3), off: +v.followOff.toFixed(3), gap: +v.meanGap.toFixed(2), lag: v.lag, jumps: v.onCue + '/' + v.jumps, scripted: v.scripted }));
      return v.scripted;
    });
    let res;
    if (flagged.length) {
      res = await this.db.rpc('race_void', { p_race: r.id, p_results: results, p_reason: 'scripted win: ' + flagged.map(({ x }) => x.id).join(',') });
      res = { pot: res.pot, prize: 0, each: 0, house: 0, burned: 0, voided: 'scripted' };
      this.log('void', r.id, flagged.map(({ x }) => x.name).join(','));
    } else res = await this.db.rpc(r.podium ? 'race_settle_podium' : 'race_settle', { p_race: r.id, p_results: results });
    // Bot review (DECISIONS 108): how human each winner's inputs looked, stored for a person
    // to check when flagged. Never changes the result; a failure to store is only logged.
    for (const { x } of rows.filter(({ place }) => place === 1)) {
      const h = measureRide(r.seed, this.ramp, x.runs, x.start);
      if (h.flagged) this.log('flag', x.name, h.reasons.join(','), JSON.stringify(h.metrics));
      this.db
        .rpc('avalanche_ride_signal', { p_kind: 'race', p_user: x.id, p_race: r.id, p_key: '', p_seed: r.seed, p_metrics: h.metrics, p_flagged: h.flagged, p_reasons: h.reasons })
        .catch((err) => this.log('ride signal not stored', err.message));
    }
    const msg = {
      race: r.id,
      pot: res.pot,
      prize: res.prize,
      each: res.each,
      house: res.house || 0, // the fee to the house account; burned while none is set
      burned: res.burned,
      voided: res.voided || null,
      standings: rows.map(({ x, place }) => ({ i: x.i, name: x.name, place, payout: res.payouts && (res.payouts[x.id] ?? 0), dist: Math.floor(x.dist), tick: x.alive ? x.sim.tick : x.deathTick, time: Math.round(((x.alive ? x.sim.tick : x.deathTick) / TICKS_PER_S) * 10) / 10, reason: x.alive ? (cut ? 'time up' : 'last alive') : x.reason })),
    };
    this.log('result', r.id, JSON.stringify(msg.standings.map((s) => s.place + ':' + s.name + ':' + s.dist)));
    this.broadcast('results', msg);
    // Kept in memory only (gone on a restart); a voided race offers no rematch.
    if (!msg.voided) {
      this.lastRace = {
        race: r.id,
        seed: r.seed,
        ramp: this.ramp,
        riders: rows
          .filter(({ place }) => place <= 3)
          .slice(0, 3)
          .map(({ x, place }) => {
            const rec = new Recorder();
            rec.runs = x.runs;
            // end: the tick the rider went out (or the race ended); the inputs stop there.
            return { name: x.name, place, dist: Math.floor(x.dist), end: x.alive ? x.sim.tick : x.deathTick, start: x.start, look: x.look, data: rec.encode() };
          }),
      };
    }
    for (const { x } of rows) {
      const c = this.users.get(x.id);
      if (c) this.queue(() => this.sendBalance(c));
    }
  }
}

function nameOf(u) {
  return u.name || 'rider';
}
