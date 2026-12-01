// The rider: the Zero Chill fox (fox.js) on a board. Poses are sets of numbers
// blended by the game state; legs and arms are solved with two-bone IK so the
// feet stay on the board whatever the body does, and the fox's bones follow.
import * as THREE from 'three';
import { toonRamp, outlineMaterial, ink } from './props.js';
import { FoxRig, foxSkinMaterial, foxTextures } from './fox.js';
import { RIDERS } from '../config.js';

// Shards skin effects (DECISIONS 68, 83), one shader hook on every fox and board
// material, switched per material by its uFx uniform:
// 1 galaxy: deep indigo space with violet and pink nebula, dense star dust and
//   four-point sparkles, all drifting, with a violet rim glow; mostly self-lit and
//   laid out in screen space so it reads as a window onto space, not a print;
// 2 gold: polished metal keeping the fur and mask detail as light and dark,
//   with a highlight, a bright rim and a glint sweeping across.
// Shared clock and pixel scale for every part.
export const GALAXY = { uGTime: { value: 0 }, uGPx: { value: 1 / 800 } };
export const FX = { none: 0, galaxy: 1, gold: 2 };
const FX_HEAD = `
#ifndef FX_BODY
#define FX_BODY 1.0
#endif
uniform float uFx;
uniform float uGTime;
uniform float uGPx;
float fxHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fxHash(i), fxHash(i + vec2(1.0, 0.0)), f.x), mix(fxHash(i + vec2(0.0, 1.0)), fxHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fxFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * fxNoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
vec3 galaxyNebula(vec2 p) {
  vec2 q = p + vec2(uGTime * 0.06, uGTime * 0.02);
  vec2 w = vec2(fxFbm(q + vec2(0.0, uGTime * 0.035)), fxFbm(q + vec2(5.2, 1.3)));
  float n = fxFbm(q + w * 1.6);
  float m = fxFbm(q * 1.6 - w + 3.0);
  // Deep indigo shading to royal blue, violet clouds, pink-magenta glow (linear
  // values: the sRGB output lifts them a lot).
  vec3 c = mix(vec3(0.008, 0.004, 0.06), vec3(0.03, 0.03, 0.36), smoothstep(0.3, 0.7, fxFbm(q * 0.6 + 7.0)));
  c = mix(c, vec3(0.2, 0.02, 0.6), smoothstep(0.5, 0.68, n) * 0.75);
  c = mix(c, vec3(0.9, 0.08, 0.5), smoothstep(0.6, 0.75, m) * 0.7);
  c += vec3(0.35, 0.15, 0.9) * smoothstep(0.7, 0.82, n) * 0.25;
  return c;
}
// Star dust (dense pinpoints) or sparkles (rare four-point flares), drifting.
float galaxyStars(vec2 p, float speed, float keep, float flareAmt) {
  p += vec2(uGTime * speed, uGTime * speed * 0.4);
  vec2 i = floor(p);
  vec2 f = fract(p);
  float h = fxHash(i);
  vec2 c = vec2(fract(h * 13.7), fract(h * 71.3)) * 0.6 + 0.2;
  float tw = 0.35 + 0.65 * sin(uGTime * (2.0 + h * 3.0) + h * 40.0);
  vec2 d = f - c;
  float core = smoothstep(0.1, 0.0, length(d));
  float flare = (smoothstep(0.035, 0.0, abs(d.x)) * smoothstep(0.42, 0.0, abs(d.y)) + smoothstep(0.035, 0.0, abs(d.y)) * smoothstep(0.42, 0.0, abs(d.x))) * flareAmt;
  return step(keep, h) * (core + flare) * max(tw, 0.0);
}
`;
function fxMaterial(m) {
  m.userData.fx = { value: 0 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFx = m.userData.fx;
    sh.uniforms.uGTime = GALAXY.uGTime;
    sh.uniforms.uGPx = GALAXY.uGPx;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', FX_HEAD + 'void main() {')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  vec2 gp = gl_FragCoord.xy * uGPx * 16.0;
  vec3 gNeb = vec3(0.0);
  float gLum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  if (uFx > 0.5 && uFx < 1.5) { gNeb = galaxyNebula(gp); diffuseColor.rgb = mix(diffuseColor.rgb, gNeb * 0.1, FX_BODY); } // mostly self-lit: daylight cannot wash it out
  if (uFx > 1.5) diffuseColor.rgb = mix(vec3(0.2, 0.08, 0.0), vec3(0.86, 0.52, 0.08), 0.25 + 0.75 * smoothstep(0.0, 0.9, gLum));`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  if (uFx > 0.5 && uFx < 1.5) {
    float grim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.2);
    float dust = galaxyStars(gp * 7.0, 0.35, 0.72, 0.0) + galaxyStars(gp * 11.0 + 5.0, 0.2, 0.78, 0.0) * 0.7;
    float sparkle = galaxyStars(gp * 1.6 + 3.0, 0.45, 0.66, 1.0);
    // A glossy shine and a slow sweeping glint, like polished glass over space.
    vec3 gvd = normalize(vViewPosition);
    float gspec = pow(max(dot(normal, normalize(vec3(0.35, 0.75, 0.55) + gvd)), 0.0), 24.0);
    float gsw = fract((gl_FragCoord.x + gl_FragCoord.y * 0.6) * uGPx * 0.35 - uGTime * 0.18);
    float gglint = smoothstep(0.0, 0.03, gsw) * smoothstep(0.09, 0.03, gsw);
    totalEmissiveRadiance += FX_BODY * (gNeb * 0.6 + vec3(0.55, 0.12, 1.0) * grim * 0.5 + vec3(0.85, 0.9, 1.0) * dust * 1.2 + vec3(1.0, 0.95, 1.0) * sparkle * 2.4
      + vec3(1.0, 0.85, 1.0) * gspec * 1.1 + vec3(0.95, 0.7, 1.0) * gglint * 0.6);
  }
  if (uFx > 1.5) {
    vec3 vd = normalize(vViewPosition);
    float rim = pow(1.0 - abs(dot(normal, vd)), 2.5);
    float spec = pow(max(dot(normal, normalize(vec3(0.35, 0.75, 0.55) + vd)), 0.0), 28.0);
    float sweep = fract((gl_FragCoord.x + gl_FragCoord.y * 0.6) * uGPx * 0.35 - uGTime * 0.22);
    float glint = smoothstep(0.0, 0.03, sweep) * smoothstep(0.09, 0.03, sweep);
    totalEmissiveRadiance += vec3(1.0, 0.72, 0.22) * (rim * 0.55 + glint * 0.8) * (0.3 + gLum) + vec3(1.0, 0.92, 0.7) * spec * 1.4;
    // Rare four-point sparkles twinkling across the metal.
    totalEmissiveRadiance += vec3(1.0, 0.95, 0.75) * (galaxyStars(gp * 1.9 + 7.0, 0.12, 0.62, 1.0) + galaxyStars(gp * 3.4 + 2.0, 0.08, 0.7, 1.0) * 0.8) * 2.4;
  }`
      );
  };
  return m;
}

// The Galaxy rider is orbited by a glowing pink ring: a thin bright core in a
// soft halo, tilted, additive so it glows against snow and sky.
function galaxyRing(parent) {
  const g = new THREE.Group();
  g.userData.bake = true;
  const add = (tube, color, opacity) => {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.78, tube, 8, 64),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    mesh.userData.bake = true;
    mesh.rotation.x = Math.PI / 2 - 0.35; // tilted; the group turning makes the tilt wobble like an orbit
    g.add(mesh);
    return mesh;
  };
  add(0.014, '#ffb3f0', 1);
  add(0.05, '#c04dff', 0.35);
  // Two small stars riding the ring show it travelling.
  for (const a of [0, Math.PI]) {
    const star = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    star.userData.bake = true;
    star.position.set(Math.cos(a) * 0.78, Math.sin(a) * 0.78, 0);
    g.children[0].add(star);
  }
  g.position.y = 1.0;
  parent.add(g);
  return g;
}

// Parts that never move against their joint are drawn as one mesh per
// material (DECISIONS 77): the fox was 126 draw calls, most of a budget
// phone's frame. parts: [{ geo, m }] with m the part's matrix in joint space.
const HIDDEN = 31; // the camera never renders this layer: the source parts stay for re-baking
const _v = new THREE.Vector3();
const _n = new THREE.Matrix3();
function mergeParts(parts, withColor) {
  let nv = 0;
  let ni = 0;
  for (const { geo } of parts) {
    nv += geo.attributes.position.count;
    ni += geo.index ? geo.index.count : geo.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const col = withColor ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const { geo, m } of parts) {
    const P = geo.attributes.position;
    const N = geo.attributes.normal;
    const U = geo.attributes.uv;
    const C = geo.attributes.color;
    _n.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      const o = (vo + i) * 3;
      _v.fromBufferAttribute(P, i).applyMatrix4(m);
      pos[o] = _v.x;
      pos[o + 1] = _v.y;
      pos[o + 2] = _v.z;
      if (N) {
        _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize();
        nor[o] = _v.x;
        nor[o + 1] = _v.y;
        nor[o + 2] = _v.z;
      }
      if (U) {
        uv[(vo + i) * 2] = U.getX(i);
        uv[(vo + i) * 2 + 1] = U.getY(i);
      }
      if (col && C) {
        col[o] = C.getX(i);
        col[o + 1] = C.getY(i);
        col[o + 2] = C.getZ(i);
      }
    }
    if (geo.index) for (let i = 0; i < geo.index.count; i++) idx[io + i] = geo.index.getX(i) + vo;
    else for (let i = 0; i < P.count; i++) idx[io + i] = vo + i;
    io += geo.index ? geo.index.count : P.count;
    vo += P.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// hip [x,y,z], leanF (towards toes, +x), leanS (towards travel, -z), hands, board tweak,
// head yaw (negative turns the face to the chase camera, positive looks downhill).
const POSES = {
  idle: { hx: 0.0, hy: 0.8, hz: 0.0, lf: 0.1, ls: 0.0, fx: 0.16, fy: 0.62, fz: -0.3, rx: 0.14, ry: 0.6, rz: 0.3, br: 0, by: 0, bp: 0, head: -0.5 },
  ride: { hx: 0.03, hy: 0.63, hz: 0.0, lf: 0.36, ls: -0.06, fx: 0.3, fy: 0.78, fz: -0.48, rx: 0.2, ry: 0.72, rz: 0.46, br: 0, by: 0, bp: 0, head: 1.05 },
  tuck: { hx: 0.05, hy: 0.5, hz: -0.02, lf: 0.62, ls: -0.12, fx: 0.34, fy: 0.55, fz: -0.34, rx: 0.3, ry: 0.5, rz: 0.3, br: 0, by: 0, bp: 0, head: 1.15 },
  air: { hx: 0.0, hy: 0.58, hz: 0.0, lf: 0.3, ls: 0.0, fx: 0.1, fy: 1.16, fz: -0.5, rx: 0.34, ry: 0.98, rz: 0.52, br: 0.0, by: 0.0, bp: -0.14, head: 0.95 },
  grab: { hx: -0.04, hy: 0.45, hz: 0.02, lf: 0.8, ls: 0.05, fx: -0.05, fy: 1.2, fz: -0.44, rx: 0.2, ry: 0.14, rz: 0.06, br: 0.38, by: 0.42, bp: -0.1, head: 0.75 },
  land: { hx: 0.04, hy: 0.4, hz: 0.0, lf: 0.72, ls: 0.0, fx: 0.4, fy: 0.5, fz: -0.52, rx: 0.36, ry: 0.5, rz: 0.52, br: 0, by: 0, bp: 0, head: 1.05 },
  flail: { hx: 0.1, hy: 0.58, hz: 0.0, lf: 0.9, ls: 0.1, fx: 0.4, fy: 1.1, fz: -0.6, rx: 0.5, ry: 0.3, rz: 0.6, br: 0.1, by: 0.2, bp: 0.1, head: 0.5 },
  cheer: { hx: 0.0, hy: 0.78, hz: 0.0, lf: 0.05, ls: 0.0, fx: 0.1, fy: 1.35, fz: -0.4, rx: 0.1, ry: 1.35, rz: 0.4, br: 0, by: 0, bp: 0, head: -0.4 },
};
const KEYS = Object.keys(POSES.ride);
// The poses' hand targets were tuned for the old procedural rig's arm (shoulder
// to hand) and torso; the fox's arm is shorter, so reach is scaled to it.
const OLD_ARM = 0.53;
const OLD_TORSO = 0.44;
const FOX_SCALE = 1; // the model's metres in rider units
const DECK_TOP = 0.088; // top of the deck stripe, where the paws stand
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

export class Rider {
  constructor(opts) {
    this.ghost = !!(opts && opts.ghost);
    this.root = new THREE.Group(); // position in the slope frame
    this.body = new THREE.Group(); // lean / yaw / tumble
    this.root.add(this.body);
    this.pose = Object.assign({}, POSES.idle);
    this.target = Object.assign({}, POSES.idle);
    this.landPulse = 0;
    this.flailT = 0;
    this.lean = 0;
    this.yaw = 0;
    this.time = 0;

    const mk = (hex, o) => (this.ghost ? null : fxMaterial(new THREE.MeshToonMaterial(Object.assign({ color: hex, gradientMap: toonRamp() }, o))));
    this.ghostMat = this.ghost ? new THREE.MeshBasicMaterial({ color: '#7fe3ff', transparent: true, opacity: 0.32, depthWrite: false, fog: false }) : null;
    // The fox is drawn as painted (no toon bands, no ink); the board keeps the world's look.
    const tex = this.ghost ? null : foxTextures();
    this.mats = {
      fox: this.ghost ? null : foxSkinMaterial(fxMaterial(new THREE.MeshLambertMaterial({ map: tex.fur }))),
      eye: this.ghost ? null : new THREE.MeshLambertMaterial({ map: tex.eye }),
      binding: mk('#24262E'),
      deck: mk('#15161A'), stripe: mk('#1E6FE8'), edge: mk('#E0262E'),
    };
    const mat = (name) => this.ghostMat || this.mats[name];
    const ink = this.ghost ? null : outlineMaterial(0.013);
    const add = (geo, name, parent, bare) => {
      const m = new THREE.Mesh(geo, mat(name));
      (parent || this.body).add(m);
      if (ink && !bare) m.add(new THREE.Mesh(geo, ink));
      return m;
    };

    // Board: rounded plank along z.
    this.board = new THREE.Group();
    this.body.add(this.board);
    const shape = new THREE.Shape();
    const w = 0.17;
    const l = 0.8;
    const r = 0.16;
    shape.moveTo(-w, -l + r);
    shape.lineTo(-w, l - r);
    shape.quadraticCurveTo(-w, l, 0, l + 0.03);
    shape.quadraticCurveTo(w, l, w, l - r);
    shape.lineTo(w, -l + r);
    shape.quadraticCurveTo(w, -l, 0, -l - 0.03);
    shape.quadraticCurveTo(-w, -l, -w, -l + r);
    const deckGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false, curveSegments: 5 }).rotateX(Math.PI / 2).translate(0, 0.075, 0);
    add(deckGeo, 'deck', this.board);
    add(new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false, curveSegments: 5 }).rotateX(Math.PI / 2).translate(0, 0.032, 0).scale(1.05, 1, 1.02), 'edge', this.board);
    add(new THREE.BoxGeometry(0.3, 0.012, 0.5).translate(0, 0.082, 0), 'stripe', this.board);
    add(new THREE.BoxGeometry(0.24, 0.012, 0.12).translate(0, 0.082, -0.62), 'stripe', this.board);
    // Bindings for bare paws: a base plate, a highback at the heel and a strap over the foot.
    this.feet = [new THREE.Vector3(0, 0, -0.26), new THREE.Vector3(0, 0, 0.26)];
    for (const f of this.feet) {
      const b = new THREE.Group();
      b.position.copy(f);
      this.board.add(b);
      add(new THREE.BoxGeometry(0.3, 0.014, 0.15).translate(0, 0.095, 0), 'binding', b);
      add(new THREE.BoxGeometry(0.03, 0.15, 0.15).translate(-0.15, 0.17, 0), 'binding', b);
      add(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 10, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).translate(0.03, 0.095, 0), 'binding', b, true);
    }

    this.fox = new FoxRig(this.ghostMat || [this.mats.fox, this.mats.eye], FOX_SCALE);
    this.body.add(this.fox.root);
    this.tailPose = this.fox.tail.map(() => [0, 0]);
    const V = () => new THREE.Vector3();
    this.v = { up: V(), shoulder: V(), old: V() };
    this.targets = {
      hip: V(), up: V(), head: 0, board: this.board.quaternion,
      feet: [V(), V()], hands: [V(), V()],
      kneeHint: [V(), V()], elbowHint: [V(), V()], tail: this.tailPose,
    };
    this.root.scale.setScalar(1.22);
    this.spin = 0;
    // The board's fixed parts are drawn merged (DECISIONS 77).
    this.bakeSets = [[this.board]];
    this.bake();
    this.solve();
  }

  // (Re)build each joint's merged meshes from its fixed parts, which stay in
  // the scene graph on a layer the camera skips.
  bake() {
    for (const [joint, skip] of this.bakeSets) {
      for (const m of joint.userData.baked || []) {
        joint.remove(m);
        m.geometry.dispose();
      }
      const byMat = new Map();
      const walk = (node, mat) => {
        for (const c of node.children) {
          if (c.userData.bake || c === skip) continue;
          c.updateMatrix();
          const m = mat.clone().multiply(c.matrix);
          if (c.isMesh) {
            if (!byMat.has(c.material)) byMat.set(c.material, []);
            byMat.get(c.material).push({ geo: c.geometry, m });
            c.layers.set(HIDDEN);
          }
          walk(c, m);
        }
      };
      if (joint.isMesh) {
        byMat.set(joint.material, [{ geo: joint.geometry, m: new THREE.Matrix4() }]);
        joint.layers.set(HIDDEN);
      }
      walk(joint, new THREE.Matrix4());
      joint.userData.baked = [];
      for (const [material, parts] of byMat) {
        const mesh = new THREE.Mesh(mergeParts(parts, !!material.vertexColors), material);
        mesh.userData.bake = true;
        joint.add(mesh);
        joint.userData.baked.push(mesh);
      }
    }
  }

  setSkin(rider, board) {
    if (this.ghost) return;
    const m = this.mats;
    if (rider) {
      // Gold turns the whole fox to metal; Galaxy covers the body and leaves the face.
      // Other skins recolour the shorts (in the skin's hoodie colours) and any fur
      // colour that differs from the mascot's; the default skin and the effect
      // skins keep the artist's paint.
      const fx = FX[rider.fx] || 0;
      m.fox.userData.fx.value = fx;
      const u = m.fox.userData.tint;
      u.uTint.value = fx || rider.id === RIDERS[0].id ? 0 : 1;
      const near = (a, b) => {
        _c1.set(a);
        _c2.set(b);
        return Math.abs(_c1.r - _c2.r) + Math.abs(_c1.g - _c2.g) + Math.abs(_c1.b - _c2.b) < 0.2;
      };
      u.uKeep.value.set(near(rider.fur, RIDERS[0].fur) ? 1 : 0, near(rider.cream, RIDERS[0].cream) ? 1 : 0);
      u.uFur.value.set(rider.fur);
      u.uCream.value.set(rider.cream);
      u.uCloth.value.set(rider.hoodie);
      u.uTrim.value.set(rider.trim);
      if (fx === FX.galaxy && !this.ring) this.ring = galaxyRing(this.root);
      if (this.ring) this.ring.visible = fx === FX.galaxy;
    }
    if (board) {
      const fx = FX[board.fx] || 0;
      m.deck.userData.fx.value = fx;
      for (const k of ['stripe', 'edge']) m[k].userData.fx.value = fx === FX.gold ? fx : 0;
      m.deck.color.set(board.deck);
      m.stripe.color.set(board.stripe);
      m.edge.color.set(board.edge);
    }
  }

  // See-through (a < 1) or solid (1): another racer fades when it would hide
  // the player's fox or the slope ahead (DECISIONS 71).
  setOpacity(a) {
    if (this.alpha === a) return;
    if (!this.allMats) {
      const set = new Set();
      this.root.traverse((o) => o.material && set.add(o.material));
      this.allMats = [...set].map((m) => ({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite }));
    }
    const solid = a >= 1;
    for (const b of this.allMats) {
      // The ink hull draws solid whatever the opacity: off while see-through.
      if (b.m.isShaderMaterial) {
        b.m.visible = solid && ink.on;
        continue;
      }
      const tr = solid ? b.transparent : true;
      // Opaque materials compile without alpha, so switching needs a rebuild (cached after once).
      if (b.m.transparent !== tr) b.m.needsUpdate = true;
      b.m.transparent = tr;
      b.m.opacity = b.opacity * a;
      b.m.depthWrite = solid ? b.depthWrite : false;
    }
    this.alpha = a;
  }

  // Pose numbers to joint targets for the fox's bones (rider body frame).
  solve() {
    const p = this.pose;
    const t = this.targets;
    const v = this.v;
    const f = this.fox.size;
    // Board tweak (grabs tilt and turn the board under the body).
    this.board.rotation.set(p.bp, p.by, p.br);
    this.board.updateMatrix();
    t.hip.set(p.hx, p.hy, p.hz);
    // Torso direction from the two lean angles.
    const sx = Math.sin(p.lf);
    const sz = -Math.sin(p.ls);
    const up = t.up.set(sx, Math.sqrt(Math.max(0.05, 1 - sx * sx - sz * sz)), sz).normalize();
    t.head = p.head;
    // Ankles above the bindings, the foot centred on the board.
    for (let k = 0; k < 2; k++) {
      t.feet[k].set(-f.ankleBack, DECK_TOP + f.ankleUp, this.feet[k].z).applyMatrix4(this.board.matrix);
      t.kneeHint[k].set(1, 0.15, (k ? 0.11 : -0.11) * 2.2);
    }
    // Hands: the pose's hand target as seen from the old rig's shoulder, scaled to
    // the fox's shorter arm and taken from its own shoulder.
    const hands = [[p.fx, p.fy, p.fz], [p.rx, p.ry, p.rz]];
    for (let k = 0; k < 2; k++) {
      const side = k ? 1 : -1;
      v.old.copy(t.hip).addScaledVector(up, OLD_TORSO - 0.05);
      v.old.z += side * 0.2;
      v.shoulder.copy(t.hip).addScaledVector(up, f.shoulderUp);
      v.shoulder.z += side * f.shoulderOut;
      t.hands[k].set(...hands[k]).sub(v.old).multiplyScalar(f.arm / OLD_ARM).add(v.shoulder);
      t.elbowHint[k].set(-0.4, -0.6, side * 0.6);
    }
    this.fox.pose(t);
  }

  // s: {mode, x, y, vx, air, grab, speed01, wipe, wipeT, caught, drift}
  update(dt, s) {
    this.time += dt;
    if (this.ring && this.ring.visible) {
      this.ring.rotation.y = this.time * 0.9;
      this.ring.children[0].rotation.z = this.time * 1.6;
      this.ring.children[0].material.opacity = 0.75 + 0.25 * Math.sin(this.time * 3.1);
    }
    this.landPulse = Math.max(0, this.landPulse - dt * 3.2);
    this.flailT = Math.max(0, this.flailT - dt);
    let name = 'ride';
    if (s.mode === 'idle') name = 'idle';
    else if (s.mode === 'cheer') name = 'cheer';
    else if (s.wipe) name = 'flail';
    else if (s.air) name = s.grab ? 'grab' : 'air';
    else if (this.flailT > 0) name = 'flail';
    else if (s.speed01 > 0.75) name = 'tuck';
    const base = POSES[name];
    const k = 1 - Math.exp(-dt * (name === 'grab' || name === 'air' ? 16 : 11));
    for (const key of KEYS) {
      let tv = base[key];
      if (this.landPulse > 0 && !s.air) tv += (POSES.land[key] - tv) * Math.min(1, this.landPulse * 1.3);
      this.pose[key] += (tv - this.pose[key]) * k;
    }
    const p = this.pose;
    // Life: breathing, flailing arms.
    const wob = Math.sin(this.time * 2.2) * 0.012;
    p.hy += wob;
    if (name === 'flail') {
      p.fy += Math.sin(this.time * 19) * 0.25;
      p.ry += Math.cos(this.time * 17) * 0.25;
    }
    if (name === 'ride' || name === 'tuck') {
      // Inside hand drops towards the snow in a carve.
      const lean = this.lean;
      p.fy -= Math.max(0, lean) * 0.5;
      p.ry -= Math.max(0, -lean) * 0.5;
    }
    // Tail: streams uphill with speed, wags at rest, whips in the air.
    const sp = s.mode === 'idle' || s.mode === 'cheer' ? 0 : s.speed01 || 0;
    const wag = s.mode === 'idle' || s.mode === 'cheer' ? 0.35 : s.air ? 0.25 : 0.1;
    const rate = s.mode === 'cheer' ? 9 : s.air ? 11 : 4 + sp * 4;
    for (let i = 0; i < this.tailPose.length; i++) {
      const ph = this.time * rate - i * 0.9;
      this.tailPose[i][0] = (i === 0 ? 0.1 + sp * 0.85 - this.lean * 0.6 : sp * 0.12) + Math.sin(ph) * wag * (i === 0 ? 0.62 : 1.2);
      this.tailPose[i][1] = -sp * 0.28 + Math.cos(ph) * wag * 0.5;
    }
    this.solve();
    p.hy -= wob;

    this.root.position.set(s.x, s.y, 0);
    if (s.wipe) {
      const t = s.wipeT;
      const u = Math.min(1, t / 0.9);
      if (s.caught) this.body.rotation.set(u * 1.2, 0, Math.sin(t * 6) * 0.2 * (1 - u));
      else this.body.rotation.set(-t * 5 * (1 - u * 0.6), t * 2.2 * (1 - u * 0.6), Math.sin(t * 5) * 0.5 * (1 - u));
      this.body.position.y = Math.max(0, 0.7 * Math.sin(Math.min(Math.PI, t * 3.4))) + (s.caught ? 0 : u * 0.2);
      return;
    }
    this.body.position.y = 0;
    const leanT = THREE.MathUtils.clamp(-s.vx * 0.045, -0.55, 0.55) * (s.air ? 0.4 : 1);
    this.lean += (leanT - this.lean) * (1 - Math.exp(-dt * 12));
    const yawT = THREE.MathUtils.clamp(-s.vx * 0.032, -0.45, 0.45) + (s.drift || 0) * (s.vx > 0 ? -0.25 : 0.25);
    this.yaw += (yawT - this.yaw) * (1 - Math.exp(-dt * 10));
    const idleSway = s.mode === 'idle' ? Math.sin(this.time * 1.3) * 0.04 : 0;
    // Grabs spin the rider; letting go snaps back to forward.
    if (s.air && s.grab) this.spin += dt * 13;
    else if (this.spin !== 0) {
      const turn = Math.PI * 2;
      const goal = Math.ceil(this.spin / turn - 0.15) * turn;
      this.spin += (goal - this.spin) * (1 - Math.exp(-dt * 22));
      if (!s.air || Math.abs(goal - this.spin) < 0.02) this.spin = 0;
    }
    this.body.rotation.set(s.air ? -0.14 + (s.vyNorm || 0) * -0.12 : (s.boost || 0) * -0.16, this.yaw + idleSway + this.spin, this.lean);
  }

  land(strength) {
    this.landPulse = Math.max(this.landPulse, strength);
  }

  flail(seconds) {
    this.flailT = seconds;
  }
}
