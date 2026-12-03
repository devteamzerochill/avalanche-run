// The rider: the Zero Chill fox (fox.js) on a board. Poses are sets of numbers
// blended by the game state; legs and arms are solved with two-bone IK so the
// feet stay on the board whatever the body does, and the fox's bones follow.
import * as THREE from 'three';
import { outlineGeo, outlineMaterial } from './props.js';
import { BOARD_MODEL } from './board-model.js';
import { modelGeometry, modelTexture } from './model-data.js';
import { FoxRig, foxSkinMaterial, foxTextures } from './fox.js';
import { BOARDS, RIDERS } from '../config.js';

// Premium board finishes keep the artist's light and dark paint under the reflected sky.
export const GALAXY = { uGTime: { value: 0 }, uGPx: { value: 1 / 800 }, uSkinMotion: { value: 1 } };
export const FX = { none: 0, galaxy: 1, gold: 2 };
const FX_HEAD = `
varying vec3 vFinishPosition;
uniform float uFx;
uniform float uGTime;
uniform float uGPx;
float fxHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fxHash(i), fxHash(i + vec2(1.0, 0.0)), f.x), mix(fxHash(i + vec2(0.0, 1.0)), fxHash(i + 1.0), f.x), f.y);
}
vec3 galaxyNebula(vec2 p) {
  vec2 q = p + vec2(uGTime * 0.035, uGTime * 0.018);
  q += vec2(fxNoise(q + 4.6), fxNoise(q * 1.3 - 6.8));
  float cloud = fxNoise(q) * 0.65 + fxNoise(q * 2.16 + 2.0) * 0.25 + fxNoise(q * 4.3) * 0.10;
  vec3 sky = mix(vec3(0.009, 0.006, 0.046), vec3(0.05, 0.025, 0.23), smoothstep(0.22, 0.55, cloud));
  sky = mix(sky, vec3(0.28, 0.045, 0.53), smoothstep(0.45, 0.68, cloud));
  return mix(sky, vec3(0.57, 0.075, 0.42), smoothstep(0.62, 0.81, cloud));
}
float galaxyStars(vec2 p, float threshold) {
  vec2 i = floor(p);
  float h = fxHash(i);
  vec2 center = fract(vec2(h * 13.7, h * 71.3)) * 0.52 + 0.24;
  vec2 d = abs(fract(p) - center);
  float core = 1.0 - smoothstep(0.025, 0.105, length(d));
  float cross = (1.0 - smoothstep(0.012, 0.045, min(d.x, d.y))) * (1.0 - smoothstep(0.07, 0.24, max(d.x, d.y)));
  return step(threshold, h) * (core + 0.6 * cross) * (0.65 + 0.35 * sin(uGTime * 2.2 + h * 40.0));
}
`;
function fxMaterial(material) {
  material.userData.fx = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFx = material.userData.fx;
    shader.uniforms.uGTime = GALAXY.uGTime;
    shader.uniforms.uGPx = GALAXY.uGPx;
    // Bind-space coordinates follow the rider through a carve, spin or grab.
    shader.vertexShader = shader.vertexShader.replace('void main() {', `varying vec3 vFinishPosition;
void main() {
  vFinishPosition = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', FX_HEAD + 'void main() {')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uFx > 0.5) {
    float detail = sqrt(clamp(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0));
    vec3 viewDir = normalize(vViewPosition);
    vec3 reflected = inverseTransformDirection(reflect(-viewDir, normal), viewMatrix);
    float fresnel = pow(1.0 - clamp(dot(normal, viewDir), 0.0, 1.0), 2.5);
    float sky = smoothstep(-0.05, 0.46, reflected.y);
    float snow = 1.0 - smoothstep(-0.65, -0.16, reflected.y);
    float spec = 0.0;
    #if NUM_DIR_LIGHTS > 0
      vec3 halfDir = normalize(viewDir + directionalLights[0].direction);
      spec = pow(max(dot(normal, halfDir), 0.0), 36.0);
    #endif
    vec2 surface = vec2(vFinishPosition.x + 0.55 * vFinishPosition.z, vFinishPosition.y + 0.78 * vFinishPosition.z);
    if (uFx < 1.5) {
      vec2 space = surface * 4.5 + reflected.xz * 0.32;
      vec3 nebula = galaxyNebula(space);
      float stars = galaxyStars(space * 3.7, 0.60) + 0.46 * galaxyStars(space * 7.1 + 10.0, 0.72);
      diffuseColor.rgb = nebula * (0.28 + 1.48 * detail);
      vec3 shine = nebula * (0.04 + 0.15 * sky) + vec3(0.23, 0.14, 0.48) * fresnel;
      shine += vec3(0.75, 0.84, 1.0) * stars * 0.96 + vec3(0.68, 0.63, 0.92) * spec;
      totalEmissiveRadiance += shine;
    } else {
      // The dark horizon between sky and snow follows the curved deck.
      vec3 bronze = vec3(0.075, 0.023, 0.005);
      vec3 alloy = mix(bronze, vec3(0.42, 0.19, 0.023), detail);
      diffuseColor.rgb = alloy * 0.54;
      vec3 reflection = vec3(0.64, 0.34, 0.072) * sky + vec3(0.85, 0.51, 0.14) * snow;
      float glints = galaxyStars(gl_FragCoord.xy * uGPx * 32.0 + uGTime * vec2(0.18, 0.07), 0.93);
      totalEmissiveRadiance = (reflection + vec3(0.50, 0.25, 0.045) * fresnel) * (0.16 + 0.77 * detail);
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.47) * (spec * 1.15 + glints * (0.12 + 0.75 * spec));
    }
  }`);
  };
  return material;
}

// A narrow tube keeps its light visible when the camera sees the orbit edge-on.
// The saturated core and additive glow share a draw, including on white snow.
let orbitGeometry;
function equipOrbit(orbit, parent, board, fx, opacity) {
  if (!orbit && fx) {
    orbitGeometry ??= new THREE.TorusGeometry(0.78, 0.065, 8, 64);
    const material = new THREE.MeshBasicMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGTime = GALAXY.uGTime;
      shader.uniforms.uOrbitRate = { value: board ? 0.48 : -0.23 };
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `varying float vAcross;
varying float vSweep;
uniform float uGTime;
uniform float uOrbitRate;
float comet(float lag, float tail) {
  lag = fract(lag + 0.5) - 0.5;
  return smoothstep(-0.045, 0.0, lag) * (1.0 - smoothstep(0.0, tail, lag));
}
void main() {`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  float lag = uGTime * abs(uOrbitRate) - sign(uOrbitRate) * uv.x;
  vSweep = max(comet(lag, 0.28), 0.82 * comet(lag + 0.46, 0.19));
  vec3 center = position - 0.065 * normal;
  transformed = center + (position - center) * (0.54 + 0.63 * vSweep);
  // Project the tube's width across its centerline in this view. The varying
  // runs from -1 to 1 across the halo, including on a non-uniformly scaled deck.
  vec3 eye = (modelViewMatrix * vec4(center, 1.0)).xyz;
  vec3 tangent = mat3(modelViewMatrix) * vec3(-center.y, center.x, 0.0);
  vec3 across = cross(eye, tangent) * mat3(modelViewMatrix);
  vAcross = dot(normal, across) * inversesqrt(max(dot(across, across), 0.000001));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'varying float vAcross;\nvarying float vSweep;\nvoid main() {')
        .replace('#include <color_fragment>', `#include <color_fragment>
  float d = abs(vAcross);
  float halo = 1.0 - smoothstep(0.12, 1.0, d);
  float core = 1.0 - smoothstep(0.12, 0.39, d);
  float energy = vSweep * vSweep;
  float hot = smoothstep(0.48, 0.99, vSweep) * core;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.96, 0.85), hot);
  float cover = halo * (0.24 + 0.72 * vSweep) + core * (0.20 - 0.19 * vSweep);
  float light = halo * (0.09 + 0.55 * energy) + core * (0.13 + 0.28 * energy);`)
        .replace('#include <premultiplied_alpha_fragment>', `gl_FragColor.rgb *= (cover + light) * opacity;
  gl_FragColor.a = cover * opacity;`);
    };
    orbit = new THREE.Mesh(orbitGeometry, material);
    orbit.rotation.order = 'YXZ';
    orbit.rotation.x = Math.PI / 2 - (board ? 0.045 : 0.29);
    if (board) {
      orbit.scale.set(0.59, 1.26, 1);
      orbit.position.y = 0.18;
    }
    orbit.renderOrder = board ? 2 : 3;
    parent.add(orbit);
  }
  if (orbit) {
    orbit.visible = !!fx;
    orbit.material.color.set(fx === FX.gold ? '#ff880f' : '#b14bff');
    orbit.material.opacity = opacity;
  }
  return orbit;
}

// Parts that never move against their joint are drawn as one mesh per
// material (DECISIONS 77): the fox was 126 draw calls, most of a budget
// phone's frame. parts: [{ geo, m }] with m the part's matrix in joint space.
const _v = new THREE.Vector3();
const _n = new THREE.Matrix3();
function mergeParts(parts) {
  let nv = 0;
  let ni = 0;
  for (const { geo } of parts) {
    nv += geo.attributes.position.count;
    ni += geo.index ? geo.index.count : geo.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const { geo, m } of parts) {
    const P = geo.attributes.position;
    const N = geo.attributes.normal;
    const U = geo.attributes.uv;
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
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const STANCE = [-0.26, 0.26];
let sharedBoard;
function boardModels() {
  if (sharedBoard) return sharedBoard;
  const deck = modelGeometry(BOARD_MODEL.deck);
  const bindings = [];
  for (const z of STANCE) {
    const m = new THREE.Matrix4().makeTranslation(0, 0, z);
    bindings.push(
      { geo: new THREE.BoxGeometry(0.31, 0.021, 0.16).translate(0, 0.095, 0), m },
      { geo: new THREE.BoxGeometry(0.03, 0.13, 0.16).translate(-0.15, 0.16, 0), m },
      { geo: new THREE.CylinderGeometry(0.095, 0.095, 0.065, 10, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).translate(0.035, 0.105, 0), m },
    );
  }
  const binding = mergeParts(bindings);
  for (const { geo } of bindings) geo.dispose();
  sharedBoard = {
    deck,
    edge: modelGeometry(BOARD_MODEL.edge),
    stripe: modelGeometry(BOARD_MODEL.stripe),
    binding,
    outline: outlineGeo(deck),
    deckMap: modelTexture(BOARD_MODEL.deck.map),
    printMask: modelTexture(BOARD_MODEL.stripe.map, false),
  };
  return sharedBoard;
}

function deckMaterial(map) {
  const m = fxMaterial(new THREE.MeshLambertMaterial({ map }));
  const tint = { amount: { value: 0 }, color: { value: new THREE.Color() } };
  m.userData.boardTint = tint;
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uBoardTint = tint.amount;
    shader.uniforms.uBoardColor = tint.color;
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `uniform float uBoardTint;
uniform vec3 uBoardColor;
void main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, uBoardColor * (0.45 + 1.55 * lum), uBoardTint);`);
  };
  m.customProgramCacheKey = () => 'deckArt';
  return m;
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
const DECK_TOP = 0.105; // top of the bindings under the boots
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

    this.ghostMat = this.ghost ? new THREE.MeshBasicMaterial({ color: '#7fe3ff', transparent: true, opacity: 0.32, depthWrite: false, fog: false }) : null;
    const board = boardModels();
    this.mats = {};
    if (!this.ghost) {
      const tex = foxTextures();
      for (const part of ['fur', 'eye', 'outfit']) {
        this.mats[part] = foxSkinMaterial(new THREE.MeshLambertMaterial({ map: tex[part] }), part, GALAXY);
      }
      this.mats.deck = deckMaterial(board.deckMap);
      this.mats.stripe = fxMaterial(new THREE.MeshLambertMaterial({
        alphaMap: board.printMask, alphaTest: 0.15, color: '#73f8ff', emissive: '#009ca3', emissiveIntensity: 0.5,
      }));
      this.mats.edge = fxMaterial(new THREE.MeshLambertMaterial({ color: '#1cd9ff', emissive: '#09a9db', emissiveIntensity: 0.4 }));
      this.mats.binding = new THREE.MeshLambertMaterial({ color: '#24262e' });
    }

    this.board = new THREE.Group();
    this.body.add(this.board);
    for (const part of ['deck', 'edge', 'stripe', 'binding']) {
      if (this.ghost && part === 'stripe') continue;
      this.board.add(new THREE.Mesh(board[part], this.ghostMat || this.mats[part]));
    }
    if (!this.ghost) this.board.add(new THREE.Mesh(board.outline, outlineMaterial(0.013)));

    this.fox = new FoxRig(this.ghostMat || [this.mats.fur, this.mats.eye, this.mats.outfit], FOX_SCALE);
    this.body.add(this.fox.root);
    this.tailPose = this.fox.tail.map(() => [0, 0]);
    this.tailPhase = 0;
    const V = () => new THREE.Vector3();
    this.v = { up: V(), shoulder: V(), old: V() };
    this.targets = {
      hip: V(), up: V(), head: 0, board: this.board.quaternion,
      feet: [V(), V()], hands: [V(), V()],
      kneeHint: [V(), V()], elbowHint: [V(), V()], tail: this.tailPose,
    };
    this.root.scale.setScalar(1.22);
    this.spin = 0;
    this.solve();
  }

  setSkin(rider, board) {
    if (this.ghost) return;
    const m = this.mats;
    if (rider) {
      const fx = FX[rider.fx] || 0;
      const tint = fx || rider.id === RIDERS[0].id ? 0 : 1;
      const near = (a, b) => {
        _c1.set(a);
        _c2.set(b);
        return Math.abs(_c1.r - _c2.r) + Math.abs(_c1.g - _c2.g) + Math.abs(_c1.b - _c2.b) < 0.2;
      };
      const fur = m.fur.userData.tint;
      fur.uTint.value = fx ? 1 : tint;
      fur.uFinish.value = fx === FX.galaxy ? 1 : 0;
      if (fx === FX.galaxy) fur.uKeep.value.set(0, 0);
      else fur.uKeep.value.set(near(rider.fur, RIDERS[0].fur) ? 1 : 0, near(rider.cream, RIDERS[0].cream) ? 1 : 0);
      fur.uFur.value.set(rider.fur);
      fur.uCream.value.set(rider.cream);
      const outfit = m.outfit.userData.tint;
      outfit.uFinish.value = fx;
      outfit.uTint.value = tint;
      outfit.uJacket.value.set(rider.hoodie);
      outfit.uPants.value.set(rider.shorts);
      outfit.uTrim.value.set(rider.trim);
      this.riderOrbit = equipOrbit(this.riderOrbit, this.body, false, fx, this.alpha ?? 1);
      if (this.riderOrbit) this.riderOrbit.position.y = this.pose.hy + 0.20;
    }
    if (board) {
      const fx = FX[board.fx] || 0;
      m.deck.userData.fx.value = fx;
      for (const k of ['stripe', 'edge']) m[k].userData.fx.value = fx === FX.gold ? fx : 0;
      const classic = board.id === BOARDS[0].id;
      m.deck.userData.boardTint.amount.value = classic || fx ? 0 : 1;
      m.deck.userData.boardTint.color.value.set(board.deck);
      m.stripe.color.set(classic ? '#73f8ff' : board.stripe);
      m.stripe.emissive.copy(m.stripe.color);
      m.edge.color.set(classic ? '#1cd9ff' : board.edge);
      m.edge.emissive.copy(m.edge.color);
      this.boardOrbit = equipOrbit(this.boardOrbit, this.board, true, fx, this.alpha ?? 1);
    }
  }

  // See-through (a < 1) or solid (1): another racer fades when it would hide
  // the player's fox or the slope ahead (DECISIONS 71).
  setOpacity(a) {
    if (this.alpha === a) return;
    if (!this.allMats) {
      const set = new Set();
      this.hulls = [];
      this.root.traverse((o) => {
        if (!o.material || o === this.riderOrbit || o === this.boardOrbit) return;
        if (o.material.isShaderMaterial) this.hulls.push(o);
        else if (Array.isArray(o.material)) o.material.forEach((m) => set.add(m));
        else set.add(o.material);
      });
      this.allMats = [...set].map((m) => ({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite }));
    }
    const solid = a >= 1;
    // The quality setting controls the shared ink pass. Each rival controls its
    // own hull visibility as it fades in front of the camera.
    for (const hull of this.hulls) hull.visible = solid;
    if (this.riderOrbit) this.riderOrbit.material.opacity = a;
    if (this.boardOrbit) this.boardOrbit.material.opacity = a;
    for (const b of this.allMats) {
      const tr = solid ? b.transparent : true;
      // Opaque materials compile without alpha, so switching needs a rebuild (cached after once).
      if (b.m.transparent !== tr) b.m.needsUpdate = true;
      b.m.transparent = tr;
      b.m.opacity = b.opacity * a;
      b.m.depthWrite = solid ? b.depthWrite : false;
    }
    this.alpha = a;
  }

  // Both snow and ribbon effects start at the physical tail of the pitched,
  // spinning deck. The shop ribbon is attached to the turntable itself.
  boardTail(out, space) {
    this.board.localToWorld(out.set(0, 0.10, 0.83));
    return space.worldToLocal(out);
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
      t.feet[k].set(-f.ankleBack, DECK_TOP + f.ankleUp, STANCE[k]).applyMatrix4(this.board.matrix);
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
    if (this.riderOrbit?.visible) {
      this.riderOrbit.position.set(p.hx, p.hy + 0.20, p.hz);
      this.riderOrbit.rotation.y = this.time * 0.9;
    }
    if (this.boardOrbit?.visible) {
      this.boardOrbit.position.y = 0.18 + Math.sin(this.time * 3.0) * 0.016;
      this.boardOrbit.rotation.x = Math.PI / 2 - (0.045 + Math.sin(this.time * 2.2) * 0.02);
    }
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
    // Integrate the phase so a boost or a landing can't skip part of a wag.
    const greeting = name === 'idle' || name === 'cheer';
    const sp = greeting ? 0 : s.speed01 || 0;
    const rate = greeting ? (name === 'cheer' ? 9 : 4) : 3.2 - 0.6 * sp;
    this.tailPhase = (this.tailPhase + dt * rate) % (2 * Math.PI);
    // At chase-camera distance the tip needs a broad arc even at full speed.
    const wag = greeting ? 0.35 : s.wipe ? 0 : s.air ? 0.23 : 0.20;
    const carve = s.wipe ? 0 : this.lean;
    for (let i = 0; i < this.tailPose.length; i++) {
      const ph = this.tailPhase - i * 0.9;
      const flex = greeting ? (i === 0 ? 0.62 : 1.2) : 0.2 + i * 0.3;
      const stream = i === 0 ? 0.1 + sp * 0.85 - carve * 0.4 : sp * 0.12 - carve * 0.07;
      const swing = stream + Math.sin(ph) * wag * flex;
      const curl = -sp * 0.28 + Math.cos(ph) * wag * (greeting ? 0.5 : flex * 0.45);
      // The tail base follows a carve first, with a little more drag toward its tip.
      const follow = greeting ? 1 : 1 - Math.exp(-dt * (11 - 1.5 * i));
      this.tailPose[i][0] += (swing - this.tailPose[i][0]) * follow;
      this.tailPose[i][1] += (curl - this.tailPose[i][1]) * follow;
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
    if (this.boardOrbit?.visible && !s.air) {
      // The ellipse extends beyond the board's edges. Lift its low side clear
      // of the piste when the deck banks in a carve or pitches under boost.
      this.boardOrbit.position.y += Math.abs(this.lean) * 0.48 + (s.boost || 0) * 0.15;
    }
  }

  land(strength) {
    this.landPulse = Math.max(this.landPulse, strength);
  }

  flail(seconds) {
    this.flailT = seconds;
  }
}
