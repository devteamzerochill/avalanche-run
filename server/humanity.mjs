// Signs that a ride was played by a person, for the bot review (DECISIONS 108). The
// shipped-bot check (scripted.mjs) only catches the game's own bot; this scores any
// ride on how human its inputs look, and the server stores the scores of every race
// winner and checked solo run so the thresholds can be set from real play.
//
// What it measures, on a replay of the ride's inputs in the game's own Sim:
//   changesPerSec   input changes a second (a finger on glass moves constantly)
//   distinctTx      how many different steering positions were used
//   maxHoldS        the longest stretch of exactly the same off-centre steering
//   edgeSd          how much the clearance varies across near misses (metres)
//   leadSd          how much jump timing varies before logs and ridges (seconds)
//
// Flagged only when beyond what even the game's own bots do (calibrated on them,
// docs/endurance-race.md "Bot review"): a flag asks a person to look; it never
// changes a result.
import { Sim } from '../src/core/sim.js';

const JUMPABLE = new Set(['log', 'ridge']);
const sd = (a) => {
  if (a.length < 2) return null;
  const m = a.reduce((s, v) => s + v, 0) / a.length;
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
};
const round = (v, k = 3) => (v == null ? null : Math.round(v * 10 ** k) / 10 ** k);

// The thresholds a flag needs; each also needs enough samples to mean anything.
export const LIMITS = {
  edgeSd: { below: 0.02, samples: 15 }, // near misses all at the same clearance
  leadSd: { below: 0.012, samples: 8 }, // every jump at the same moment before the obstacle
  maxHoldS: { above: 20 }, // 20 s of steering held exactly still off the centre line
};

export function measureRide(seed, ramp, runs, start) {
  const sim = new Sim(seed, { ramp, start });
  const edges = [];
  const nearMiss = sim.nearMiss.bind(sim);
  sim.nearMiss = (e, edge, dx) => (edges.push(edge), nearMiss(e, edge, dx));
  const leads = [];
  const seen = new Set();
  let ticks = 0;
  let changes = 0;
  let prevTx = null;
  let prevFlags = 0;
  let hold = 0;
  let maxHold = 0;
  let jumps = 0;
  const input = { tx: 0, jump: false, grab: false };
  outer: for (const [count, txCm, flags] of runs) {
    for (let k = 0; k < count; k++) {
      if (prevTx !== null && (txCm !== prevTx || flags !== prevFlags)) changes++;
      seen.add(txCm);
      hold = txCm === prevTx && Math.abs(txCm) >= 30 ? hold + 1 : 0;
      if (hold > maxHold) maxHold = hold;
      const jump = (flags & 1) !== 0;
      if (jump && !(prevFlags & 1)) {
        jumps++;
        // How long before the next log or ridge ahead this jump came.
        const list = sim.course.entities;
        for (let i = sim.first; i < list.length; i++) {
          const e = list[i];
          if (e.d0 <= sim.dist) continue;
          if (e.d0 > sim.dist + Math.max(8, sim.v) * 1.5) break;
          if (JUMPABLE.has(e.kind)) {
            leads.push((e.d0 - sim.dist) / Math.max(1, sim.v));
            break;
          }
        }
      }
      prevTx = txCm;
      prevFlags = flags;
      input.tx = txCm / 100;
      input.jump = jump;
      input.grab = (flags & 2) !== 0;
      sim.step(input);
      sim.events.length = 0;
      ticks++;
      if (sim.phase !== 'ride') break outer;
    }
  }
  const seconds = ticks / 60;
  const m = {
    seconds: round(seconds, 1),
    changesPerSec: round(seconds ? changes / seconds : 0, 2),
    distinctTx: seen.size,
    maxHoldS: round(maxHold / 60, 1),
    nearMisses: edges.length,
    edgeSd: round(sd(edges)),
    jumps,
    leadSd: round(sd(leads)),
  };
  const reasons = [];
  if (m.edgeSd != null && edges.length >= LIMITS.edgeSd.samples && m.edgeSd < LIMITS.edgeSd.below) reasons.push('edgeSd');
  if (m.leadSd != null && leads.length >= LIMITS.leadSd.samples && m.leadSd < LIMITS.leadSd.below) reasons.push('leadSd');
  if (m.maxHoldS > LIMITS.maxHoldS.above) reasons.push('maxHoldS');
  return { metrics: m, flagged: reasons.length > 0, reasons };
}
