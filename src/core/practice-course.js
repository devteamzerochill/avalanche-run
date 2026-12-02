// Only the current exercise is placed on the slope. A missed exercise gets
// another approach, using the same collision and landing rules as a Solo run.
import { Course } from './course.js';
import { CONFIG } from '../config.js';
import { clamp } from './rng.js';

const skills = ['carve', 'jump', 'grab', 'dash'];

export class PracticeCourse extends Course {
  constructor(seed) {
    super(seed);
    this.step = 0;
    this.target = null;
    this.finishAt = 0;
  }

  get skill() { return skills[this.step]; }

  ensure() {} // No procedural rows in practice.

  place(sim) {
    const kind = { jump: 'log', grab: 'ramp', dash: 'dash' }[this.skill];
    if (!kind) return;
    const spec = CONFIG.hazards[kind];
    const width = kind === 'log' ? 2.8 : spec.halfWidth;
    const edge = CONFIG.lane.halfWidth - width;
    let x = sim.x;
    if (kind === 'log') x += sim.vx * 0.3; // Lead the rider coming out of the carve.
    if (kind === 'dash') x += sim.x > 0 ? -2.6 : 2.6;
    const approach = this.target ? CONFIG.practice.retryDistance : CONFIG.practice.approachDistance;
    const d = sim.dist + approach;
    // Drop passed props behind the camera, keeping the collision cursor valid.
    this.entities = this.entities.filter(e => e.d1 >= sim.dist - 45);
    sim.first = 0;
    this.target = this.box(kind, clamp(x, -edge, edge), d, width, spec.halfDepth, spec.height || 0, false, kind === 'log');
  }

  jumpCue(sim) {
    const log = this.target;
    const ahead = log.d - sim.dist;
    // Leave time to react while an immediate 0.72 s hop can still clear the far edge.
    return !log.hit && Math.abs(sim.x - log.x) < log.hw && ahead > 0 && ahead <= sim.v * 0.50;
  }

  update(sim, eventStart) {
    if (!this.skill) {
      if (sim.t >= this.finishAt) sim.phase = 'over';
      return;
    }
    let passed = false;
    switch (this.skill) {
      case 'carve': passed = Math.abs(sim.x) >= 1; break;
      case 'jump': passed = sim.stats.cleanJumps > 0; break;
      case 'grab':
        for (let i = eventStart; i < sim.events.length; i++) {
          const e = sim.events[i];
          if (e.type === 'land' && e.airKind === 'ramp' && e.tricked && e.released && e.quality !== 'sloppy') passed = true;
        }
        break;
      case 'dash': passed = this.target.used; break;
    }
    if (passed) {
      sim.emit('practiceSkill', { skill: this.skill });
      this.step++;
      this.target = null;
      if (!this.skill) this.finishAt = sim.t + 3;
      else this.place(sim);
    } else if (this.target?.done && !sim.air) {
      this.place(sim);
    }
  }
}
