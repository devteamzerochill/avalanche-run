// The Zero Chill fox: the artist's skinned model (DECISIONS 99), converted by
// tools/fox-model.mjs into fox-model.js. It ships without animations, so the
// rider's IK poses turn its bones: FoxRig.pose() takes joint targets in the
// rider's body frame and aims the legs, arms, spine, head and tail at them.
import * as THREE from 'three';
import { FOX_MODEL } from './fox-model.js';
import { bytes, modelGeometry, modelTexture } from './model-data.js';
import { INK, outlineGeo, outlineMaterial } from './props.js';

export const foxLowEdge = { value: false };
const inkColor = { value: new THREE.Color(INK) };

let shared = null;
function model() {
  if (shared) return shared;
  const M = FOX_MODEL;
  const g = modelGeometry(M);
  g.setAttribute('skinIndex', new THREE.BufferAttribute(bytes(M.si), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(bytes(M.sw), 4, true));
  g.setAttribute('aGarment', new THREE.BufferAttribute(bytes(M.garment), 1, true));
  M.groups.forEach(([start, count], i) => g.addGroup(start, count, i));
  // One hull across all three materials. Reuse the painted mesh's skin
  // attributes so every seam follows the same bone weights through a pose.
  const hull = outlineGeo(g);
  hull.setAttribute('skinIndex', g.attributes.skinIndex);
  hull.setAttribute('skinWeight', g.attributes.skinWeight);
  shared = {
    geo: g,
    hull,
    fur: modelTexture(M.fur),
    eye: modelTexture(M.eye),
    outfit: modelTexture(M.outfit),
    mask: modelTexture(M.mask, false),
  };
  return shared;
}

export function foxTextures() {
  return model();
}

// Each atlas anchors its stars through every pose. Fur carries a few softer
// marks; the jacket's brighter ink takes its shading from the painted folds.
const STAR_PRINT = `
vec3 starPrint(vec3 base, vec2 uv, float shade, bool fur) {
  vec2 p = uv * (fur ? 8.0 : 11.0);
  vec2 cell = floor(p);
  float seed = fract(sin(dot(cell, vec2(23.13, 71.43))) * 43758.5453);
  vec2 center = 0.30 + 0.40 * fract(seed * vec2(17.36, 43.85));
  vec2 d = abs(fract(p) - center);
  float shape = max(d.x, d.y) + 2.2 * min(d.x, d.y);
  float radius = mix(0.14, 0.24, seed);
  float distanceToEye = length(vViewPosition);
  float feather = min(0.11, 0.025 + 0.005 * distanceToEye);
  float mark = (1.0 - smoothstep(radius - feather, radius + feather, shape)) * step(fur ? 0.65 : 0.39, seed);
  mark *= 1.0 - smoothstep(13.0, 28.0, distanceToEye);
  vec3 ink = mix(vec3(0.33, 0.24, 0.61), vec3(0.60, 0.73, 0.87), step(0.76, seed));
  if (uSkinMotion > 0.0 && mark > 0.0) {
    // Each printed star keeps its place and size. Its inks brighten at their
    // own pace, with a legible resting colour in between.
    float phase = uGTime * mix(1.85, 3.25, seed) + seed * 41.0;
    float twinkle = smoothstep(0.18, 0.96, 0.5 + 0.5 * sin(phase));
    ink = mix(ink * 0.56, mix(ink, vec3(0.90, 0.95, 1.0), 0.74), twinkle);
  }
  return mix(base, ink * shade, mark * (fur ? 0.36 : 1.0));
}`;

// The FBX converter assigns a garment ID per source mesh and hardware piece.
// Only the metal and smoked lens receive a view-dependent highlight.
const FINISH_OUTFIT = `
  if (uFinish > 0.5) {
    int part = int(floor(vGarment * 255.0 + 0.5));
    bool gold = uFinish > 1.5;
    vec3 paint = diffuseColor.rgb;
    vec3 metal = gold ? vec3(0.65, 0.36, 0.068) : vec3(0.16, 0.22, 0.36);
    float lum = dot(paint, vec3(0.2126, 0.7152, 0.0722));
    float warm = smoothstep(0.08, 0.26, paint.r - paint.b) * step(paint.g, paint.r);
    float fold = clamp((sqrt(lum + 0.001) - 0.025) * 4.1, 0.025, 2.05);
    float trim = 0.0;
    if (part == 255 || part == 128) {
      bool jacket = part == 255;
      vec3 jacketDye = gold ? vec3(0.46, 0.245, 0.037) : vec3(0.025, 0.045, 0.125);
      vec3 pantsDye = gold ? vec3(0.155, 0.094, 0.035) : vec3(0.018, 0.025, 0.055);
      vec3 cloth = (jacket ? jacketDye : pantsDye) * fold;
      if (jacket && !gold) cloth = starPrint(cloth, vMapUv, fold, false);
      vec3 piping = gold ? vec3(0.67, 0.42, 0.12) : vec3(0.23, 0.18, 0.48);
      cloth = mix(cloth, piping * fold, warm);
      float emblem = (1.0 - warm) * smoothstep(0.31, 0.65, lum);
      diffuseColor.rgb = mix(cloth, paint, emblem);
      trim = warm * (1.0 - emblem);
    } else if (part == 24 || part == 48) {
      // Keep the dark rubber at the frame and cup edges. The artist's lighter
      // frame paint picks out narrow metal bands around the glass and padding.
      polish = part == 48 ? smoothstep(0.012, 0.07, lum) : smoothstep(0.022, 0.10, lum);
      diffuseColor.rgb = mix(paint, metal * fold, polish);
    } else if (part == 32) {
      // The optical island also includes black edging and a warm lower rim.
      // Keep the artist's mountain reflection on the blue and white glass.
      glass = max(smoothstep(0.004, 0.045, paint.b - paint.r), smoothstep(0.20, 0.48, lum)) * (1.0 - warm);
      polish = warm;
      diffuseColor.rgb = mix(paint * mix(vec3(1.0), vec3(0.80, 0.90, 1.0), glass), metal * fold, polish);
    } else {
      // Boots, gloves and the headphone cushions retain their original rubber
      // shading. Only their painted orange accents take the new colour.
      vec3 accent = gold ? vec3(0.36, 0.17, 0.035) : vec3(0.083, 0.072, 0.19);
      diffuseColor.rgb = mix(paint, accent * fold, 0.94 * warm);
    }
    float glintMask = max(trim, polish);
    if (gold && uSkinMotion > 0.0 && glintMask > 0.0) {
      // The reflection travels diagonally along the suit in bind space. Its
      // path stays continuous across the different UV islands and poses.
      float distanceToGlint = abs(fract(vGoldPath - uGTime * 0.34 + 0.5) - 0.5);
      float glint = 1.0 - smoothstep(0.018, 0.105, distanceToGlint);
      diffuseColor.rgb += vec3(0.60, 0.56, 0.49) * glint * glintMask * clamp(fold, 0.4, 1.0);
    }
  }`;

export function foxSkinMaterial(m, part, animation) {
  const u = {
    uTint: { value: 0 },
    uKeep: { value: new THREE.Vector2() },
    uMask: { value: model().mask },
    uFur: { value: new THREE.Color() },
    uCream: { value: new THREE.Color() },
    uJacket: { value: new THREE.Color() },
    uPants: { value: new THREE.Color() },
    uTrim: { value: new THREE.Color() },
    uLum: { value: new THREE.Vector2(...FOX_MODEL.lum) },
    uFinish: { value: 0 },
  };
  m.userData.tint = u;
  const recolour = {
    fur: `
    vec2 mask = texture2D(uMask, vMapUv).rg * (1.0 - uKeep);
    float shade = lum / uLum.x;
    vec3 fur = uFur * shade;
    if (uFinish > 0.5 && mask.r > 0.0) {
      fur = starPrint(fur, vMapUv, min(shade, 1.3), true);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, fur, mask.r);
    diffuseColor.rgb = mix(diffuseColor.rgb, uCream * (lum / uLum.y), mask.g);`,
    outfit: `
    vec3 paint = diffuseColor.rgb;
    float trim = smoothstep(0.08, 0.26, paint.r - paint.b) * step(paint.g, paint.r);
    if (vGarment > 0.25) {
      vec3 cloth = vGarment > 0.75 ? uJacket : uPants;
      diffuseColor.rgb = mix(paint, cloth * clamp(lum * 5.0, 0.0, 2.0), 0.8);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, uTrim * clamp(lum * 2.2, 0.0, 2.0), trim);`,
  }[part];
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFoxLowEdge = foxLowEdge;
    shader.uniforms.uFoxInk = inkColor;
    // Snow returns diffuse light into the shaded muzzle, sleeves and trousers.
    // The stage hemisphere already carries the current biome colour and intensity.
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', `
  #if NUM_HEMI_LIGHTS > 0
    float groundFacing = 0.5 - 0.5 * dot(normal, hemisphereLights[0].direction);
    vec3 snowBounce = mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, 0.25);
    irradiance += snowBounce * (0.16 + 0.86 * groundFacing);
  #endif
  #include <lights_fragment_maps>`);
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `uniform bool uFoxLowEdge;
uniform vec3 uFoxInk;
uniform float uTint;
uniform vec2 uKeep, uLum;
uniform sampler2D uMask;
uniform vec3 uFur, uCream, uJacket, uPants, uTrim;
void main() {`);
    // Low skips backface hulls. Darken just the painted surface's grazing
    // angles, including the premium finish. The ghost uses its own material.
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
  if (uFoxLowEdge) {
    float facing = abs(dot(normal, normalize(vViewPosition)));
    float edge = 1.0 - smoothstep(0.035, 0.36, facing);
    outgoingLight = mix(outgoingLight, uFoxInk, 0.82 * opacity * edge);
  }
  #include <opaque_fragment>`);
    if (recolour) {
      Object.assign(shader.uniforms, u);
      shader.uniforms.uGTime = animation.uGTime;
      shader.uniforms.uSkinMotion = animation.uSkinMotion;
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', `uniform float uFinish, uGTime, uSkinMotion;
${STAR_PRINT}
void main() {`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  if (uTint > 0.5) {
    float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));${recolour}
  }`);
    }
    if (part === 'outfit') {
      shader.vertexShader = shader.vertexShader.replace('void main() {', `attribute float aGarment;
varying float vGarment, vGoldPath;
void main() {
  vGarment = aGarment;
  vGoldPath = dot(position, vec3(0.57, 0.94, 0.40));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `varying float vGarment, vGoldPath;
void main() {
  float polish = 0.0;
  float glass = 0.0;`)
        .replace('#include <map_fragment>', '#include <map_fragment>\n' + FINISH_OUTFIT)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  #if NUM_DIR_LIGHTS > 0
    if (polish + glass > 0.0) {
      vec3 halfDir = normalize(normalize(vViewPosition) + directionalLights[0].direction);
      float glint = smoothstep(0.91, 0.997, max(dot(normal, halfDir), 0.0));
      vec3 gleam = uFinish > 1.5 ? vec3(0.60, 0.41, 0.18) : vec3(0.32, 0.42, 0.61);
      totalEmissiveRadiance += glint * glint * (polish * gleam + glass * vec3(0.12, 0.19, 0.24));
    }
  #endif`);
    }
  };
  m.customProgramCacheKey = () => 'foxSkin:' + part;
  return m;
}

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
// The model faces +Z with its left side at +X; the rider faces +x (the toe edge
// of the board) with the front, left foot downhill at -z: a quarter turn about Y.
const TURN = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2);
const UNTURN = TURN.clone().invert();
const FWD = new THREE.Vector3(0, 0, 1); // knees bend forward
const BACK = new THREE.Vector3(0, 0, -1); // elbows point back
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _m0 = new THREE.Matrix4();
const _m1 = new THREE.Matrix4();
const _n0 = new THREE.Vector3();
const _c0 = new THREE.Vector3();
const _n1 = new THREE.Vector3();
const _c1 = new THREE.Vector3();
const L = { a: new THREE.Vector3(), goal: new THREE.Vector3(), d: new THREE.Vector3(), perp: new THREE.Vector3(), joint: new THREE.Vector3(), end: new THREE.Vector3(), dir: new THREE.Vector3() };

export class FoxRig {
  // Materials are ordered fur, eyes and outfit. Ghosts use one material.
  constructor(materials, scale) {
    const s = model();
    this.scale = scale;
    this.root = new THREE.Group();
    this.root.quaternion.copy(TURN);
    this.root.scale.setScalar(scale);
    this.bones = [];
    this.by = {};
    this.bindQ = [];
    this.bindP = [];
    const world = FOX_MODEL.bones.map((b) => new THREE.Matrix4().fromArray(b.bind));
    FOX_MODEL.bones.forEach((b, i) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      const local = b.parent < 0 ? world[i].clone() : _m0.copy(world[b.parent]).invert().multiply(world[i]);
      local.decompose(bone.position, bone.quaternion, _v);
      bone.userData.bindQ = bone.quaternion.clone();
      bone.userData.i = i;
      (b.parent < 0 ? this.root : this.bones[b.parent]).add(bone);
      this.bones.push(bone);
      this.by[b.name] = bone;
      const q = new THREE.Quaternion();
      const p = new THREE.Vector3();
      world[i].decompose(p, q, _v);
      this.bindQ.push(q);
      this.bindP.push(p);
    });
    this.mesh = new THREE.SkinnedMesh(s.geo, materials);
    this.mesh.frustumCulled = false; // posed far from its bind pose; one small mesh
    this.root.add(this.mesh);
    this.root.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    if (Array.isArray(materials)) {
      const outline = new THREE.SkinnedMesh(s.hull, outlineMaterial(0.016));
      outline.frustumCulled = false;
      outline.bind(this.mesh.skeleton, this.mesh.bindMatrix);
      this.root.add(outline);
    }

    const P = (n) => this.bindP[this.by[n].userData.i];
    const chain = (a, b, c) => ({
      a: this.by[a], b: this.by[b], c: this.by[c],
      l1: P(a).distanceTo(P(b)), l2: P(b).distanceTo(P(c)),
      dirA: new THREE.Vector3().subVectors(P(b), P(a)).normalize(),
      dirB: new THREE.Vector3().subVectors(P(c), P(b)).normalize(),
    });
    this.legs = [chain('LeftUpLeg', 'LeftLeg', 'LeftFoot'), chain('RightUpLeg', 'RightLeg', 'RightFoot')];
    this.arms = [chain('LeftArm', 'LeftForeArm', 'LeftHand'), chain('RightArm', 'RightForeArm', 'RightHand')];
    this.tail = ['Tail', 'Tail1', 'Tail2', 'Tail3'].map((n) => this.by[n]).filter(Boolean);
    // Sizes the rider's poses need, in rider units.
    const hips = this.bindP[0];
    this.size = {
      ankleUp: P('LeftFoot').y * scale,
      ankleBack: ((P('LeftToe_End').z - P('LeftFoot').z) / 2) * scale,
      arm: (this.arms[0].l1 + this.arms[0].l2) * scale,
      shoulderUp: (P('LeftArm').y - hips.y) * scale,
      shoulderOut: P('LeftArm').x * scale,
    };
  }

  // A bone's orientation in the model's space (the rig root), from its parents' locals.
  worldQ(bone, out) {
    out.identity();
    for (let b = bone; b !== this.root; b = b.parent) out.premultiply(b.quaternion);
    return out;
  }
  worldP(bone, out) {
    out.set(0, 0, 0);
    for (let b = bone; b !== this.root; b = b.parent) out.applyQuaternion(b.quaternion).add(b.position);
    return out;
  }
  setWorldQ(bone, q) {
    this.worldQ(bone.parent, _q2);
    bone.quaternion.copy(_q2.invert().multiply(q));
  }
  // Turns a bone from its bind pose so its bind direction a0 (towards its child)
  // follows a1, with the bind side b0 turning to b1 (where a knee or elbow points).
  aim(bone, a0, b0, a1, b1) {
    _m0.makeBasis(a0, _n0.crossVectors(a0, b0).normalize(), _c0.crossVectors(_n0, a0));
    _n1.crossVectors(a1, b1);
    if (_n1.lengthSq() < 1e-8) _n1.crossVectors(a1, Math.abs(a1.y) < 0.9 ? UP : X);
    _n1.normalize();
    _m1.makeBasis(a1, _n1, _c1.crossVectors(_n1, a1));
    _q.setFromRotationMatrix(_m1.multiply(_m0.transpose())).multiply(this.bindQ[bone.userData.i]);
    this.setWorldQ(bone, _q);
  }
  // Rider body frame to the model's space.
  toModel(out, v, point) {
    out.copy(v).applyQuaternion(UNTURN);
    if (point) out.multiplyScalar(1 / this.scale);
    return out;
  }
  // Two-bone chain from its socket to a goal, bending towards hint (rider frame).
  limb(ch, goal, hint, bend0, endQ) {
    this.worldP(ch.a, L.a);
    this.toModel(L.goal, goal, true);
    const d = L.d.subVectors(L.goal, L.a);
    let len = d.length();
    const max = ch.l1 + ch.l2 - 0.002;
    if (len > max) len = max;
    d.normalize();
    const a1 = (ch.l1 * ch.l1 - ch.l2 * ch.l2 + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, ch.l1 * ch.l1 - a1 * a1));
    const perp = this.toModel(L.perp, hint, false);
    perp.addScaledVector(d, -perp.dot(d));
    if (perp.lengthSq() < 1e-6) perp.copy(bend0);
    perp.normalize();
    L.joint.copy(L.a).addScaledVector(d, a1).addScaledVector(perp, h);
    L.end.copy(L.a).addScaledVector(d, len);
    this.aim(ch.a, ch.dirA, bend0, L.dir.subVectors(L.joint, L.a).normalize(), perp);
    this.aim(ch.b, ch.dirB, bend0, L.dir.subVectors(L.end, L.joint).normalize(), perp);
    if (endQ) this.setWorldQ(ch.c, _q.copy(endQ).multiply(this.bindQ[ch.c.userData.i]));
  }

  // t (rider body frame): hip, up (torso direction), head (yaw, positive looks
  // downhill), board (quaternion), feet [front, rear] ankles, hands [front, rear],
  // knee and elbow hints [front, rear], tail [[wag, curl] per segment].
  pose(t) {
    const B = this.by;
    this.toModel(B.Hips.position, t.hip, true);
    const lean = new THREE.Quaternion().setFromUnitVectors(UP, this.toModel(_v, t.up, false).normalize());
    B.Hips.quaternion.copy(lean).multiply(this.bindQ[0]);
    this.setWorldQ(B.Head, new THREE.Quaternion().setFromAxisAngle(UP, t.head).premultiply(lean).multiply(this.bindQ[B.Head.userData.i]));
    const boardQ = new THREE.Quaternion().copy(UNTURN).multiply(t.board).multiply(TURN);
    for (let k = 0; k < 2; k++) this.limb(this.legs[k], t.feet[k], t.kneeHint[k], FWD, boardQ);
    for (let k = 0; k < 2; k++) this.limb(this.arms[k], t.hands[k], t.elbowHint[k], BACK, null);
    // Each tail segment swings from its bind pose about the model's up axis (wag;
    // positive streams uphill) and its side axis (curl; positive lifts the tip).
    for (let k = 0; k < this.tail.length && t.tail[k]; k++) {
      const b = this.tail[k];
      b.quaternion.copy(b.userData.bindQ);
      const pq = this.worldQ(b.parent, new THREE.Quaternion());
      _q.setFromAxisAngle(UP, t.tail[k][0]).multiply(_q2.setFromAxisAngle(X, -t.tail[k][1]));
      b.quaternion.premultiply(pq.clone().invert().multiply(_q).multiply(pq));
    }
  }
}
