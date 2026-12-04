// Plays real endurance races against the race server with Node clients:
// sign-up, check-in, input streaming in real time, the server's verdict and the
// Shards ledger. Uses a short cycle and a steep ramp so races take seconds.
//
// Needs the local Supabase (npx supabase start). Run: node test.mjs
import { randomUUID } from 'node:crypto';
import { Client } from '@colyseus/sdk';
import { CONFIG } from '../src/config.js';
import { Sim, gridStart } from '../src/core/sim.js';
import { Bot, HumanBot } from '../src/core/bot.js';
import { judgeRide } from './scripted.mjs';
import { measureRide } from './humanity.mjs';
import { quantise, Playback, Recorder } from '../src/core/replay.js';
import { dailySeed, utcDay } from '../src/core/rng.js';
import { test, eq, ok, report } from '../tests/harness.mjs';
import { startRaceServer } from './index.mjs';
import { EnduranceRoom } from './race-room.mjs';
import { Supabase, supabaseSettings } from './supabase.mjs';

const PORT = 2599;
const RAMP = { from: 3, rate: 4 }; // races end within seconds
const logs = [];
// A flat grid (everyone starts at 0, 0) keeps riders comparable until section 6.
// nearRiders 1: in a race of 3 or more, a rider hears about one other rider between full snapshots.
await startRaceServer({ port: PORT, cycleSeconds: 20, lockSeconds: 3, ramp: RAMP, grid: { perRow: 99, lane: 0, row: 0 }, nearRiders: 1, farEvery: 5, log: (...a) => logs.push(a.join(' ')) });

const LOCAL = CONFIG.online.local;
async function signUp(tag, displayName) {
  const email = tag + '-' + randomUUID().slice(0, 6) + '@example.test';
  const r = await fetch(LOCAL.url + '/auth/v1/signup', { method: 'POST', headers: { apikey: LOCAL.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: randomUUID(), data: displayName ? { display_name: displayName } : {} }) });
  const j = await r.json();
  if (!j.access_token) throw new Error('sign-up failed');
  return j.access_token;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function until(fn, ms, label) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const id = setInterval(() => {
      const v = fn();
      if (v) {
        clearInterval(id);
        resolve(v);
      } else if (Date.now() - t0 > ms) {
        clearInterval(id);
        reject(new Error('timed out: ' + label));
      }
    }, 50);
  });
}

// A rider: joins, keeps the latest messages, and rides a race with `brain`.
async function rider(tag, brain, displayName) {
  const token = await signUp(tag, displayName);
  const client = new Client('ws://localhost:' + PORT);
  const room = await client.join('endurance', { token });
  const me = { tag, token, room, brain, msgs: {}, results: [], balance: null, localDeath: 0 };
  for (const type of ['hello', 'next', 'checkin', 'withdraw', 'cancelled', 'countdown', 'go']) room.onMessage(type, (m) => (me.msgs[type] = m));
  room.onMessage('balance', (m) => {
    me.balance = m.balance;
    me.stats = m;
  });
  room.onMessage('results', (m) => me.results.push(m));
  room.onMessage('board', (m) => (me.board = m));
  room.onMessage('rematch', (m) => (me.rematch = m));
  me.riderRows = [];
  room.onMessage('riders', (m) => me.riderRows.push(m.r.length));
  me.chat = [];
  room.onMessage('chat', (m) => me.chat.push(m));
  room.onMessage('countdown', (m) => {
    me.msgs.countdown = m;
    if (m.me >= 0) me.race = { id: m.id, sim: new Sim(m.seed, { ramp: m.ramp, start: m.riders[m.me].start }), bot: new Bot(), all: [] };
  });
  // The server's replay is behind (inputs lost in a drop): send everything again from its tick.
  room.onMessage('resume', (m) => {
    if (!me.race || me.race.id !== m.race) return;
    me.resumes = (me.resumes || 0) + 1;
    const runs = [];
    let skip = m.tick;
    for (const [count, tx, flags] of me.race.all) {
      const cut = Math.min(skip, count);
      skip -= cut;
      if (count - cut > 0) runs.push([count - cut, tx, flags]);
    }
    if (runs.length) room.send('inputs', { race: m.race, from: m.tick, runs });
  });
  room.onMessage('go', (m) => {
    if (!me.race || me.race.id !== m.race) return;
    if (brain === 'cheat') return room.send('inputs', { race: m.race, from: 0, runs: [[600, 0, 0]] });
    if (brain === 'leave') return setTimeout(() => room.leave(), 1500);
    // 'drop' rides like 'left' but loses its connection for a moment mid-race (as a phone
    // switching networks does), and the first batch after it is lost, leaving a gap.
    if (brain === 'drop') {
      setTimeout(() => {
        me.dropped = true;
        me.loseNext = true;
        room.connection.transport.close(4010); // MAY_TRY_RECONNECT: the SDK reconnects by itself
      }, 1500);
    }
    me.timer = setInterval(() => sendTicks(me), 100);
  });
  await until(() => me.msgs.hello && me.balance != null, 5000, tag + ' hello');
  return me;
}

function sendTicks(me) {
  const { sim, bot, id } = me.race;
  const from = sim.tick;
  const runs = [];
  for (let k = 0; k < CONFIG.race.sendEvery && sim.phase === 'ride'; k++) {
    // 'left' holds hard left: on this short slope it outlasts a rider who doesn't
    // steer by about 12 ticks on any seed, without riding like the bot.
    const input = quantise(me.brain === 'bot' ? bot.decide(sim) : { tx: me.brain === 'left' || me.brain === 'drop' ? -1 : 0, jump: false, grab: false });
    const tx = Math.round(input.tx * 100);
    const flags = (input.jump ? 1 : 0) | (input.grab ? 2 : 0);
    const last = runs[runs.length - 1];
    if (last && last[1] === tx && last[2] === flags) last[0]++;
    else runs.push([1, tx, flags]);
    sim.step(input);
    sim.events.length = 0;
  }
  for (const [count, tx, flags] of runs) {
    const prev = me.race.all[me.race.all.length - 1];
    if (prev && prev[1] === tx && prev[2] === flags && prev[0] + count <= 600) prev[0] += count;
    else me.race.all.push([count, tx, flags]);
  }
  if (me.loseNext && runs.length && me.room.connection.isOpen) me.loseNext = false; // lost in the drop
  else if (runs.length) me.room.send('inputs', { race: id, from, runs });
  if (sim.phase !== 'ride') {
    me.localDeath = sim.tick;
    clearInterval(me.timer);
  }
}

const checkIn = async (riders) => {
  for (const r of riders) r.room.send('checkin');
  await until(() => riders.every((r) => r.msgs.checkin && r.msgs.checkin.ok && r.msgs.next && r.msgs.next.in), 5000, 'check-in');
  return riders[0].msgs.next.id;
};
const resultFor = (r, id) => r.results.find((x) => x.race === id);

// --- weak networks: lighter updates, grace from the rider's ping. Runs first: placed after
// section 9, its new riders received no room messages at all (also on the previous server code).
// Cause not found; 28 riders in one process against a local race server all hear replies.
const W1 = await rider('lightA', 'left');
const W2 = await rider('lightB', 'none');
const W3 = await rider('lightC', 'none');
W1.room.send('net', { ms: 900 }); // accepted quietly
const race12 = await checkIn([W1, W2, W3]);
await until(() => resultFor(W1, race12), 60000, 'light updates race result');
const sizes = W1.riderRows.slice();
const grace = (ping) => EnduranceRoom.prototype.graceTicks.call({ dropTicks: 180, pings: new Map(ping == null ? [] : [['a', ping]]) }, { id: 'a' });

// --- 0. the lobby: quick chat, leaving with a refund, checking in again ------------
const L1 = await rider('lobbyA', 'none', 'lobby A');
const L2 = await rider('lobbyB', 'none');
const L3 = await rider('outsider', 'none');
const fee0 = L1.balance;
await checkIn([L1, L2]);
const feeTaken = fee0 - L1.msgs.checkin.balance;
L1.room.send('chat', { id: 'gl' });
L1.room.send('chat', { id: 'gg' }); // within 1.5 s: dropped
L2.room.send('chat', { id: 'not a phrase' });
L2.room.send('chat', { id: 'e_fire' });
L3.room.send('chat', { id: 'hi' }); // not in the lobby: heard by nobody
await until(() => L1.chat.length >= 2 && L2.chat.length >= 2, 5000, 'lobby chat');
await wait(400);
const chatSeen = { L1: L1.chat.map((m) => m.id), L2: L2.chat.map((m) => m.id), L3: L3.chat.length, mine: L1.chat.find((m) => m.id === 'gl').me, name: L2.chat.find((m) => m.id === 'gl').name };
L1.msgs.next = null;
L1.room.send('withdraw');
await until(() => L1.msgs.withdraw && L1.msgs.next && !L1.msgs.next.in, 5000, 'withdraw');
await wait(300);
const afterLeave = { balance: L1.balance, riders: L1.msgs.next.riders, names: L1.msgs.next.names };
L1.msgs.checkin = null;
await checkIn([L1]);
const afterRejoin = L1.msgs.checkin.balance;
L1.msgs.withdraw = null;
L1.room.send('withdraw');
L2.room.send('withdraw');
await until(() => L1.msgs.withdraw && L2.msgs.withdraw, 5000, 'both leave');
await wait(300);
const afterSecondLeave = L1.balance;
for (const r of [L1, L2, L3]) r.room.leave();

// --- 1. one rider: cancelled, refunded --------------------------------------------
const solo = await rider('solo', 'none');
const soloRace = await checkIn([solo]);
const soloPaid = solo.msgs.checkin.balance;
await until(() => solo.msgs.cancelled && solo.msgs.cancelled.race === soloRace, 25000, 'cancel');
await wait(500);
const soloAfter = solo.balance;
solo.room.leave();

// --- 2. a fair rider vs a rider who doesn't steer vs a cheater ---------------------
const A = await rider('left', 'left', 'left Rider');
const B = await rider('still', 'none');
const C = await rider('cheat', 'cheat');
const race2 = await checkIn([A, B, C]);
const podiumRules = A.msgs.next.podium;
await until(() => resultFor(A, race2), 60000, 'race 2 result');
await wait(800);

// --- 3. two identical riders tie; a third leaves mid-race ----------------------------
// With a house account set: the fee goes to it instead of being burned.
const db = new Supabase(supabaseSettings());
const houseId = JSON.parse(Buffer.from((await signUp('house')).split('.')[1], 'base64url')).sub;
const setHouse = (id) => fetch(db.s.url + '/rest/v1/avalanche_race_config?id=eq.1', { method: 'PATCH', headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service, 'Content-Type': 'application/json' }, body: JSON.stringify({ house_user: id }) });
const houseBefore = await db.rpc('shards_balance', { p_user: houseId });
await setHouse(houseId);
const D = await rider('twinA', 'none');
const E = await rider('twinB', 'none');
const F = await rider('quitter', 'leave');
const race3 = await checkIn([D, E, F]);
await until(() => resultFor(D, race3), 60000, 'race 3 result');
await wait(800);
await setHouse(null);
const houseAfter = await db.rpc('shards_balance', { p_user: houseId });

// --- 4. the game's bot wins on a normal account: the race is voided -----------------
const G = await rider('robot', 'bot');
const H = await rider('human', 'none');
const race4 = await checkIn([G, H]);
await until(() => resultFor(G, race4), 60000, 'race 4 result');
await wait(800);

A.room.send('board');
G.room.send('board');
await until(() => A.board && G.board, 5000, 'race board');
H.room.send('rematch');
await until(() => H.rematch, 5000, 'rematch');

const duelWinner = await rider('duelLeft', 'left');
const duelOther = await rider('duelStill', 'none');
const duel = await checkIn([duelWinner, duelOther]);
await until(() => resultFor(duelWinner, duel), 60000, 'duel result');
await wait(800);

const byName = (res, r) => res.standings.find((s) => s.name.startsWith(r.tag.toLowerCase()));

test('a two-rider race pays the entire pool to first place with no fee', () => {
  const res = resultFor(duelWinner, duel);
  eq(res.standings.map((x) => x.payout).join('|'), '20|0');
  eq(res.pot + '|' + res.prize + '|' + res.house + '|' + res.burned, '20|20|0|0');
  eq(duelWinner.balance, 110);
  eq(duelOther.balance, 90);
});

test('lobby quick chat: heard by the lobby only, unknown ids and spam dropped', () => {
  eq(chatSeen.L1.join(','), 'gl,e_fire', 'L1 hears its own phrase and the emote');
  eq(chatSeen.L2.join(','), 'gl,e_fire');
  eq(chatSeen.L3, 0, 'a player outside the lobby hears nothing');
  eq(chatSeen.mine, true);
  eq(chatSeen.name.toLowerCase().startsWith('lobby a'), true, 'name: ' + chatSeen.name);
});

test('leaving the lobby refunds the fee; checking in again charges it again', () => {
  ok(feeTaken > 0, 'fee taken');
  eq(afterLeave.balance, fee0, 'full refund');
  eq(afterLeave.riders, 1, 'one rider left in the lobby');
  eq(afterLeave.names.length, 1);
  eq(afterRejoin, fee0 - feeTaken, 'charged again (not skipped as a retry)');
  eq(afterSecondLeave, fee0, 'second refund');
});

test('fewer than 2 riders: race cancelled and the fee refunded', () => {
  eq(soloPaid, 90, 'fee taken at check-in');
  eq(solo.msgs.cancelled.refunded, 1);
  eq(soloAfter, 100, 'refunded');
});

test('last alive wins; the server replays inputs to decide it', () => {
  const res = resultFor(A, race2);
  eq(byName(res, A).place, 1, 'the steering rider wins');
  eq(byName(res, B).place, 2);
  eq(byName(res, C).place, 3);
  eq(byName(res, A).reason, 'last alive');
});

test('server and phone agree on when a rider died', () => {
  const res = resultFor(A, race2);
  eq(byName(res, B).tick, B.localDeath, 'death tick');
});

test('inputs ahead of server time are refused: the cheater is out', () => {
  eq(byName(resultFor(A, race2), C).reason, 'ahead of time');
});

test('riders see display names; the race record counts races, wins and Shards won', () => {
  eq(byName(resultFor(A, race2), A).name, 'left Rider');
  eq(A.stats.races + '|' + A.stats.wins + '|' + A.stats.won, '1|1|15');
  eq(B.stats.races + '|' + B.stats.wins + '|' + B.stats.won, '1|0|7');
});

test('payout: the podium shares 90%, with 10% burned while the house account is unset', () => {
  const res = resultFor(A, race2);
  eq(podiumRules, true, 'the race announces podium rules');
  eq(res.standings.map((x) => x.payout).join('|'), '15|7|5');
  eq(res.pot + '|' + res.prize + '|' + res.house + '|' + res.burned, '30|27|0|3');
  eq(A.balance, 105, 'winner: 100 - 10 + 15');
  eq(B.balance, 97);
  eq(C.balance, 95);
});

test('identical riders tie on tick and distance and split the prize; leaving counts as dying', () => {
  const res = resultFor(D, race3);
  eq(byName(res, D).place, 1);
  eq(byName(res, E).place, 1);
  eq(byName(res, F).place, 3);
  eq(byName(res, F).reason, 'left');
  eq(res.each + '|' + res.prize + '|' + res.house + '|' + res.burned, '11|27|3|0', 'rounding stays in the podium');
  eq(D.balance, 101);
  eq(E.balance, 101);
  eq(houseAfter - houseBefore, 3, 'the house account was paid the fee');
});

test('a win that follows the bot is voided and every entry refunded', () => {
  const res = resultFor(G, race4);
  eq(byName(res, G).place, 1, 'the bot still rode furthest');
  eq(res.voided, 'scripted');
  eq(res.prize + '|' + res.burned, '0|0');
  eq(G.balance, 100, 'bot refunded, no prize');
  eq(H.balance, 100, 'the other rider refunded');
  eq(G.stats.races + '|' + G.stats.wins, '0|0', 'a voided race is not on the record');
});

test('a short win that follows the human-like bot is caught (fewer than 5 jumps)', () => {
  // 20 s rides on the live race slope: too short for the jump-timing check.
  let caught = 0;
  let short = 0;
  for (let k = 1; k <= 10; k++) {
    const seed = k * 7919;
    const sim = new Sim(seed, { ramp: CONFIG.race.ramp });
    const bot = new HumanBot(k * 31);
    const runs = [];
    while (sim.phase === 'ride' && sim.tick < 1200) {
      const i = quantise(bot.decide(sim));
      const tx = Math.round(i.tx * 100);
      const fl = (i.jump ? 1 : 0) | (i.grab ? 2 : 0);
      const last = runs[runs.length - 1];
      if (last && last[1] === tx && last[2] === fl) last[0]++;
      else runs.push([1, tx, fl]);
      sim.step(i);
      sim.events.length = 0;
    }
    const v = judgeRide(seed, CONFIG.race.ramp, runs);
    if (v.jumps < 5) short++;
    if (v.scripted) caught++;
  }
  ok(short >= 8, 'most 20 s rides have fewer than 5 jumps (' + short + '/10)');
  ok(caught >= 9, 'caught ' + caught + '/10');
});

test('fair winners are judged and paid (no false call on the tie race)', () => {
  ok(!resultFor(D, race3).voided, 'race 3 not voided');
  ok(logs.some((l) => l.startsWith('judge twina')), 'the winner was judged');
});

test('race board: wins from settled races only, with my own row', () => {
  eq(A.board.me.wins + '|' + A.board.me.won + '|' + A.board.me.name, '1|15|left Rider', 'the payout winner is on the board');
  eq(G.board.me, null, 'the voided winner has no settled races');
  ok(A.board.top.length <= 8 && A.board.top.every((r, i, a) => !i || a[i - 1].wins >= r.wins), 'top 8, by wins');
});

test('rematch: the last fair race (not the voided one), its top 3, and replays that end where the server said', () => {
  const m = H.rematch;
  eq(m.race, race3, 'race 4 was voided, so the rematch is race 3');
  eq(m.riders.length, 3);
  const res = resultFor(D, race3);
  for (const r of m.riders) {
    const sim = new Sim(m.seed, { ramp: m.ramp, start: r.start });
    const play = new Playback(r.data);
    while (sim.phase === 'ride' && sim.tick < r.end) sim.step(play.next());
    const s = res.standings.find((x) => x.name === r.name);
    eq(Math.floor(sim.dist) + '|' + r.end, s.dist + '|' + s.tick, r.name + ' replays to the same distance and tick');
  }
});

// --- 5. the race server's own site account instead of the service key ----------------
const acct = { email: 'raceserver-' + randomUUID().slice(0, 6) + '@example.test', password: randomUUID() };
const made = await (await fetch(LOCAL.url + '/auth/v1/signup', { method: 'POST', headers: { apikey: LOCAL.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(acct) })).json();
const setServer = (id) => fetch(db.s.url + '/rest/v1/avalanche_race_config?id=eq.1', { method: 'PATCH', headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service, 'Content-Type': 'application/json' }, body: JSON.stringify({ server_user: id }) });
const asAccount = new Supabase({ url: LOCAL.url, anon: LOCAL.anonKey, account: acct });
const asPlayer = await signUp('nosy');
const callAs = (token, fn, args) => fetch(LOCAL.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: LOCAL.anonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(args) }).then((r) => r.status);
const refusedBefore = await asAccount.rpc('race_balance', { p_user: made.user.id }).then(() => false, () => true);
await setServer(made.user.id);
const asServer = await asAccount.rpc('race_balance', { p_user: made.user.id }).catch((e) => e.message);
const serverName = await asAccount.rpc('race_player_name', { p_user: made.user.id }).catch((e) => e.message);
const playerStatus = await callAs(asPlayer, 'race_check_in', { p_race: race2, p_user: made.user.id });
const anonStatus = await callAs(LOCAL.anonKey, 'race_balance', { p_user: made.user.id });
const nameStatus = await callAs(asPlayer, 'avalanche_player_name', { p_user: made.user.id });
await setServer(null);
const refusedAfter = await asAccount.rpc('race_balance', { p_user: made.user.id }).then(() => false, () => true);

test('only the race server account (or the service role) may call the ledger', () => {
  ok(refusedBefore, 'refused before it is set as server_user');
  eq(typeof asServer === 'object' && asServer.fee, 10, 'race_balance works once set: ' + JSON.stringify(asServer));
  eq(serverName, made.user.email.split('@')[0], 'names through race_player_name');
  ok(playerStatus >= 400, 'a signed-in player is refused (' + playerStatus + ')');
  ok(anonStatus >= 400, 'anon is refused (' + anonStatus + ')');
  ok(nameStatus >= 400, 'players cannot call avalanche_player_name (' + nameStatus + ')');
  ok(refusedAfter, 'refused again once server_user is cleared');
});

// --- 6. the real start grid: a random order in rows that start apart -----------------
EnduranceRoom.settings.grid = null;
const grid = [];
for (let k = 0; k < 5; k++) grid.push(await rider('grid' + k, 'none'));
// Two of them have a profile, so the server has a look to show.
for (const r of grid.slice(0, 2)) await callAs(r.token, 'get_avalanche_profile', {});
const race6 = await checkIn(grid);
const lobbyLooks = grid[4].msgs.next.looks;
await until(() => grid.every((r) => resultFor(r, race6)), 60000, 'race 6 result');
await wait(800);

test('grid: 5 riders in a front row of 4 and a back row of 1, every slot its own start', () => {
  const cd = grid[0].msgs.countdown;
  const starts = cd.riders.map((r) => r.start);
  eq(starts.map((p) => p.x + ',' + p.d).join(' '), [0, 1, 2, 3, 4].map((i) => { const p = gridStart(i, 5); return p.x + ',' + p.d; }).join(' '), 'slots follow gridStart');
  ok(starts[0].d > starts[4].d, 'the front row starts further down the slope');
  eq(new Set(grid.map((r) => r.msgs.countdown.me)).size, 5, 'every rider has their own slot');
});

test('grid: the server replays each rider from their own start (death ticks agree)', () => {
  // The winner's clock stops once they outlive everyone, so only the others compare.
  const res = resultFor(grid[0], race6);
  const out = grid.filter((r) => byName(res, r).place > 1);
  ok(out.length >= 3, out.length + ' riders went out');
  for (const r of out) eq(byName(res, r).tick, r.localDeath, r.tag + ' death tick');
});

test('looks: the lobby and the countdown carry each rider\'s look (none without a profile)', () => {
  const cd = grid[0].msgs.countdown;
  eq(lobbyLooks.length, 5, 'one look per lobby rider');
  eq(lobbyLooks.filter(Boolean).length, 2, 'two riders have a profile');
  eq(cd.riders.filter((r) => r.look).length, 2, 'the countdown has the same two');
  ok(cd.riders.filter((r) => r.look).every((r) => typeof r.look.rider === 'string' && typeof r.look.board === 'string'), 'rider and board ids: ' + JSON.stringify(cd.riders.map((r) => r.look)));
});

// --- 7. solo scores checked by replay (DECISIONS 72) ---------------------------------
// An honest run on today's mountain, ridden by the test bot with trick points on
// (the server counts them as CONFIG.score.tricksLive says).
function soloRun(ticks) {
  const seed = dailySeed(utcDay());
  const sim = new Sim(seed, {});
  sim.tricks = CONFIG.score.tricksLive;
  const bot = new Bot();
  const rec = new Recorder();
  for (let i = 0; i < ticks && sim.phase !== 'over'; i++) {
    const input = quantise(bot.decide(sim));
    rec.push(input);
    sim.step(input);
  }
  const s = sim.summary();
  return { seed, version: CONFIG.version, data: rec.encode(), score: s.score, metres: s.distance };
}
const runA = soloRun(2400);
const soloToken = await signUp("solo");
const check = (body) => fetch('http://localhost:' + PORT + '/run-check', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://zerochill.com' }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, cors: r.headers.get('access-control-allow-origin'), body: await r.json().catch(() => null) }));
const honest = await check({ ...runA, token: soloToken, key: 'k-honest' });
const inflated = await check({ ...runA, token: soloToken, key: 'k-inflated', score: runA.score + 500 });
const wrongSeed = await check({ ...runA, token: soloToken, key: 'k-seed', seed: runA.seed + 1 });
const again = await check({ ...runA, token: soloToken, key: 'k-inflated' }); // the first check stands
const noToken = await check({ ...runA, token: 'nope-nope-nope-nope-nope', key: 'k-anon' });
const preflight = await fetch('http://localhost:' + PORT + '/run-check', { method: 'OPTIONS', headers: { Origin: 'https://zerochill.com', 'Access-Control-Request-Method': 'POST' } });
const directCheck = await callAs(soloToken, 'avalanche_run_check', { p_user: '00000000-0000-0000-0000-000000000000', p_key: 'x', p_score: 1, p_metres: 1, p_seed: 1, p_ok: true, p_reason: '', p_scripted: false });
const setEnforce = (on) => fetch(db.s.url + '/rest/v1/avalanche_run_check_config', { method: 'POST', headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ id: 1, enforce: on }) });
const submit = (key, score) => fetch(LOCAL.url + '/rest/v1/rpc/submit_avalanche_run', { method: 'POST', headers: { apikey: LOCAL.anonKey, Authorization: 'Bearer ' + soloToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_distance: score, p_key: key, p_stats: { distance: runA.metres } }) }).then((r) => r.json());
await setEnforce(true);
const subInflated = await submit('k-inflated', runA.score + 500);
const subUnchecked = await submit('k-never-checked', runA.score);
const subHonest = await submit('k-honest', runA.score);
await setEnforce(false);
const subObserve = await submit('k-observe', runA.score);

test('run check: an honest solo run replays to its score and is recorded as ok', () => {
  ok(runA.score > 0 && runA.metres > 0, 'the bot rode: ' + runA.score + ' pts, ' + runA.metres + ' m');
  eq(honest.status, 200);
  eq(honest.body && honest.body.ok, true, JSON.stringify(honest.body));
  eq(honest.cors, '*', 'any page may ask');
  eq(preflight.status, 204, 'CORS preflight');
});

test('run check: an inflated score or another mountain fails; a second try keeps the first verdict', () => {
  eq(inflated.body && inflated.body.reason, 'score', JSON.stringify(inflated.body));
  eq(wrongSeed.body && wrongSeed.body.reason, 'seed', JSON.stringify(wrongSeed.body));
  eq(again.body && again.body.ok, false, 'the failed check stands: ' + JSON.stringify(again.body));
  eq(noToken.status, 401, 'signed out');
  ok(directCheck >= 400, 'players cannot record checks themselves (' + directCheck + ')');
});

test('run check enforced: only a run replayed to exactly that score counts', () => {
  eq(subInflated.rejected && subInflated.reason, 'unverified', JSON.stringify(subInflated));
  eq(subUnchecked.rejected && subUnchecked.reason, 'unverified', JSON.stringify(subUnchecked));
  eq(subHonest.counted, true, JSON.stringify(subHonest));
  eq(subObserve.counted, true, 'not enforced: counted without a check ' + JSON.stringify(subObserve));
});

// --- 8. races left behind by a restart are cancelled and refunded ------------------
const CYCLE = 20000;
const staleUser = await db.user(await signUp('stale'));
const staleId = 'r' + (Date.now() - 3 * CYCLE).toString(36) + '-stale';
const freshId = 'r' + (Date.now() + CYCLE).toString(36) + '-fresh';
await db.rpc('race_open', { p_race: staleId, p_seed: 7 });
await db.rpc('race_open', { p_race: freshId, p_seed: 8 });
const beforeIn = (await db.rpc('race_balance', { p_user: staleUser.id })).balance;
const staleIn = await db.rpc('race_check_in', { p_race: staleId, p_user: staleUser.id });
const staleLogs = [];
await EnduranceRoom.prototype.closeStale.call({ db, cycleMs: CYCLE, next: null, race: null, log: (...a) => staleLogs.push(a.join(' ')) }, Date.now());
const statusOf = async (id) => (await (await fetch(db.s.url + '/rest/v1/avalanche_races?select=status&id=eq.' + id, { headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service } })).json())[0].status;
const staleAfter = { stale: await statusOf(staleId), fresh: await statusOf(freshId), balance: (await db.rpc('race_balance', { p_user: staleUser.id })).balance };
await db.rpc('race_cancel', { p_race: freshId });

test('a race left open by a restart is cancelled and its fees refunded; a current one is left alone', () => {
  eq(staleIn.ok, true, 'checked in: ' + JSON.stringify(staleIn));
  eq(staleAfter.stale, 'cancelled');
  eq(staleAfter.fresh, 'open');
  eq(staleAfter.balance, beforeIn, 'fee refunded');
  ok(staleLogs.some((l) => l.includes(staleId) && l.includes('1 refunded')), staleLogs.join('; '));
});

// --- 9. reliability: reconnecting mid-race, no-shows, restarts, the minimum ---------------
// A rider whose connection drops mid-race comes back and keeps riding (the SDK reconnects;
// a lost batch is resent from the server's tick). The SDK reconnects only after 5 s connected.
const J = await rider('dropper', 'drop');
const K = await rider('steady', 'none');
await wait(5500);
const race9 = await checkIn([J, K]);
await until(() => resultFor(J, race9), 60000, 'reconnect race result');
await wait(800);

// A rider who checks in and then leaves before the lock is refunded; the race goes on.
const N1 = await rider('noshow', 'none');
const N2 = await rider('showA', 'left');
const N3 = await rider('showB', 'none');
const noShowBefore = N1.balance;
const race10 = await checkIn([N1, N2, N3]);
N1.room.leave();
await until(() => resultFor(N2, race10), 60000, 'no-show race result');
await wait(800);
const noShowAfter = (await db.rpc('race_balance', { p_user: (await db.user(N1.token)).id })).balance;

// The minimum comes from the race settings: at 3, two riders don't make a race.
const setMin = (n) => fetch(db.s.url + '/rest/v1/avalanche_race_config?id=eq.1', { method: 'PATCH', headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service, 'Content-Type': 'application/json' }, body: JSON.stringify({ min_riders: n }) });
await setMin(3);
const M1 = await rider('minA', 'none');
const M2 = await rider('minB', 'none');
const race11 = await checkIn([M1, M2]);
await until(() => M1.msgs.cancelled && M1.msgs.cancelled.race === race11, 30000, 'minimum cancel');
await setMin(2);

// At start-up every race left in the ledger belongs to a process that is gone: refunded at once.
const lateUser = await db.user(await signUp('late'));
const lateId = 'r' + (Date.now() + CYCLE).toString(36) + '-oldprocess';
await db.rpc('race_open', { p_race: lateId, p_seed: 9 });
const lateBefore = (await db.rpc('race_balance', { p_user: lateUser.id })).balance;
await db.rpc('race_check_in', { p_race: lateId, p_user: lateUser.id });
await EnduranceRoom.prototype.closeStale.call({ db, cycleMs: CYCLE, next: null, race: null, log: () => {} }, Date.now(), true);
const lateAfter = { status: await statusOf(lateId), balance: (await db.rpc('race_balance', { p_user: lateUser.id })).balance };

test('a rider who drops mid-race reconnects and keeps riding (a lost batch is resent)', () => {
  const res = resultFor(J, race9);
  ok(J.dropped, 'the connection was dropped');
  ok(logs.some((l) => l.startsWith('drop')) && logs.some((l) => l.startsWith('back')), 'server saw the drop and the return');
  ok((J.resumes || 0) >= 1, 'the server asked for the lost inputs');
  eq(byName(res, J).place, 1, 'still won');
  eq(byName(res, J).reason, 'last alive');
  eq(byName(res, K).tick, K.localDeath, 'the other rider\'s death tick still agrees');
});

test('a rider who leaves before the lock is refunded; the race goes on without them', () => {
  const res = resultFor(N2, race10);
  eq(res.standings.length, 2, 'two riders raced');
  ok(!res.standings.some((x) => x.name.startsWith('noshow')), 'the no-show is not in the standings');
  eq(noShowAfter, noShowBefore, 'fee refunded');
  ok(logs.some((l) => l.startsWith('no-show') && l.includes('refunded')), 'logged');
});

test('the minimum riders comes from the race settings', () => {
  eq(M1.msgs.cancelled.reason, 'not enough riders');
});

test('at start-up a race left by a gone process is cancelled and refunded at once', () => {
  eq(lateAfter.status, 'cancelled');
  eq(lateAfter.balance, lateBefore, 'fee refunded');
});

// --- 11. bot review: every race winner and checked solo run is scored -------------------
const signals = async (q) => (await fetch(db.s.url + '/rest/v1/avalanche_ride_signals?select=kind,race_id,run_key,flagged,reasons,metrics&' + q, { headers: { apikey: db.s.service, Authorization: 'Bearer ' + db.s.service } })).json();
await wait(500);
const race2Signals = await signals('race_id=eq.' + race2);
const soloSignals = await signals('run_key=eq.k-honest&user_id=eq.' + JSON.parse(Buffer.from(soloToken.split('.')[1], 'base64url')).sub);
const repeatSignals = await signals('run_key=eq.k-inflated&user_id=eq.' + JSON.parse(Buffer.from(soloToken.split('.')[1], 'base64url')).sub);
// A home-made bot: its own gap-finding steering, and a jump exactly 0.3 s before every log or ridge.
function homemadeRide(seed) {
  const sim = new Sim(seed, { ramp: CONFIG.race.ramp }); // the real slope: the test slope ends rides too soon to judge
  const runs = [];
  for (let t = 0; t < 120 * 60 && sim.phase === 'ride'; t++) {
    const W = CONFIG.lane.halfWidth, v = Math.max(8, sim.v), list = sim.course.entities;
    let jump = false;
    const block = [];
    for (let i = sim.first; i < list.length; i++) {
      const e = list[i];
      if (e.d0 > sim.dist + v * 1.2) break;
      if (e.d1 < sim.dist) continue;
      if ((e.kind === 'log' || e.kind === 'ridge') && Math.abs((e.d0 - sim.dist) / v - 0.3) < (0.5 / 60) * 1.01) jump = true;
      if (e.lethal && e.kind !== 'log' && e.kind !== 'ridge') block.push(e.x);
    }
    let tx = 0, bestGap = -1;
    for (let x = -W + 0.4; x <= W - 0.4; x += 0.2) {
      const gap = Math.min(9, ...block.map((b) => Math.abs(b - x)));
      if (gap > bestGap + 0.01) (bestGap = gap), (tx = x);
    }
    const input = quantise({ tx, jump, grab: false });
    const c = Math.round(input.tx * 100), f = input.jump ? 1 : 0;
    const last = runs[runs.length - 1];
    if (last && last[1] === c && last[2] === f && last[0] < 600) last[0]++;
    else runs.push([1, c, f]);
    sim.step(input);
    sim.events.length = 0;
  }
  return runs;
}
function botRide(seed) {
  const sim = new Sim(seed, { ramp: CONFIG.race.ramp });
  const bot = new Bot();
  const runs = [];
  for (let t = 0; t < 120 * 60 && sim.phase === 'ride'; t++) {
    const input = quantise(bot.decide(sim));
    const c = Math.round(input.tx * 100), f = (input.jump ? 1 : 0) | (input.grab ? 2 : 0);
    const last = runs[runs.length - 1];
    if (last && last[1] === c && last[2] === f && last[0] < 600) last[0]++;
    else runs.push([1, c, f]);
    sim.step(input);
    sim.events.length = 0;
  }
  return runs;
}
const SEEDS = [9919, 17838, 25757];
const homemade = SEEDS.map((seed) => measureRide(seed, CONFIG.race.ramp, homemadeRide(seed)));
const shipped = SEEDS.map((seed) => measureRide(seed, CONFIG.race.ramp, botRide(seed)));

test('bot review: each race winner is scored and stored (flagged or not)', () => {
  eq(race2Signals.length, 1, JSON.stringify(race2Signals));
  eq(race2Signals[0].kind, 'race');
  ok(race2Signals[0].metrics && race2Signals[0].metrics.seconds > 0, 'metrics stored');
});

test('bot review: a checked solo run is scored and stored, once even when checked twice', () => {
  eq(soloSignals.length, 1, JSON.stringify(soloSignals));
  eq(soloSignals[0].kind, 'solo');
  eq(repeatSignals.length, 1, 'the same run checked twice: one row');
});

test('bot review: a home-made bot that jumps on a timer is flagged; the game\'s own bot is not', () => {
  ok(homemade.every((h) => h.flagged && h.reasons.includes('leadSd')), JSON.stringify(homemade.map((h) => [h.metrics.jumps, h.metrics.leadSd, h.reasons])));
  ok(shipped.every((h) => !h.flagged), JSON.stringify(shipped.map((h) => h.reasons)));
});

test('a rider hears about their nearest riders every update and everyone every 5th', () => {
  ok(sizes.length >= 10, 'updates received: ' + sizes.length);
  ok(sizes.includes(2), 'between full updates: themselves and the nearest rider');
  ok(sizes.includes(3), 'full updates: all three');
  ok(sizes.filter((n) => n === 3).length < sizes.length / 2, 'full updates are the minority: ' + sizes.join(','));
  eq(byName(resultFor(W1, race12), W1).place, 1, 'the race still ends normally');
});

test('the input grace follows the rider\'s ping: 3 s, plus twice the ping, at most 6 s', () => {
  eq(grace(null), 180, 'no ping reported');
  eq(grace(100), 192);
  eq(grace(1000), 300, '1 s round trip: 5 s');
  eq(grace(4000), 360, 'capped at 6 s');
});

const failed = report();
if (failed || process.env.RACE_LOGS) console.log(logs.join("\n"));
process.exit(failed ? 1 : 0);
