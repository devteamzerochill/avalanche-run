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
  // How much each vertex belongs to the head (head, ears and their children):
  // Galaxy covers the body and leaves the face as painted.
  const isHead = M.bones.map(() => false);
  M.bones.forEach((b, i) => (isHead[i] = b.name === 'Head' || (b.parent >= 0 && isHead[b.parent])));
  const si = g.attributes.skinIndex.array;
  const sw = g.attributes.skinWeight.array;
  const head = new Float32Array(si.length / 4);
  for (let v = 0; v < head.length; v++) for (let k = 0; k < 4; k++) if (isHead[si[v * 4 + k]]) head[v] += sw[v * 4 + k] / 255;
  g.setAttribute('aHead', new THREE.BufferAttribute(head, 1));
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

export function foxSkinMaterial(m, part) {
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
  };
  m.userData.tint = u;
  m.defines = Object.assign(m.defines || {}, { FX_BODY: '(1.0 - vHead)' });
  const recolour = {
    fur: `
    vec2 mask = texture2D(uMask, vMapUv).rg * (1.0 - uKeep);
    diffuseColor.rgb = mix(diffuseColor.rgb, uFur * (lum / uLum.x), mask.r);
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
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uFoxLowEdge = foxLowEdge;
    shader.uniforms.uFoxInk = inkColor;
    shader.vertexShader = shader.vertexShader.replace('void main() {', `attribute float aHead, aGarment;
varying float vHead, vGarment;
void main() {
  vHead = aHead;
  vGarment = aGarment;`);
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying float vHead, vGarment;
uniform bool uFoxLowEdge;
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
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  if (uTint > 0.5) {
    float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));${recolour}
  }`);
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
