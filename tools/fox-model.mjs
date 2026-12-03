// Convert the dressed, rigged AR_Fox.fbx once. Requires macOS sips.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Matrix4, Vector3 } from '../vendor/three.module.min.js';
import { readFbx, meshArrays } from './fbx.mjs';
import { packMesh, pixels, texture, writeModel } from './model-output.mjs';

const src = process.argv[2];
if (!src) throw new Error('usage: node tools/fox-model.mjs path/to/AR_Fox.fbx');
const { meshes, objects, geometryOf, parentOf, childrenOf, label, imageOf, world } = readFbx(src);
const hips = objects.find((o) => o.name === 'Model' && label(o) === 'Hips');
if (!hips) throw new Error('missing Hips');
const bones = [];
function visit(bone) {
  bones.push(bone);
  for (const child of childrenOf(bone.props[0], 'Model')) if (child.props[2] === 'LimbNode') visit(child);
}
visit(hips);
const boneIndex = new Map(bones.map((b, i) => [b.props[0], i]));
const metres = new Matrix4().makeScale(0.01, 0.01, 0.01);
const bind = new Map();
const keep = new Set(['Boots', 'Gloves', 'Googles', 'Headphones', 'Pants', 'Torso', 'AR_Fox_Head', 'AR_Fox_Ears', 'AR_Fox_Tail', 'AR_Fox_Pupil', 'AR_Fox_Sclera']);
const uniformParts = { Boots: 8, Gloves: 16, Pants: 128, Torso: 255 };
function garmentPart(name, u) {
  // On both headgear meshes the artist placed the front face on its own UV
  // island at the right of the outfit atlas. All accessory IDs stay below 64,
  // where the ordinary shop skins preserve the original paint.
  if (name === 'Googles') return u > 0.75 ? 32 : 24; // lens, frame/strap
  if (name === 'Headphones') return u > 0.75 ? 48 : 40; // outer cups, pads/headband
  return uniformParts[name] ?? 0;
}
const out = { pos: [], nor: [], uv: [], idx: [] };
const si = [], sw = [], garment = [], groups = [];
const images = new Map();
for (const material of ['fur', 'eye', 'outfit']) {
  const start = out.idx.length;
  for (const mesh of meshes) {
    const name = label(mesh);
    if (!keep.has(name)) continue; // alternate body pieces overlap the jacket, trousers, boots and gloves
    const group = /Pupil|Sclera/.test(name) ? 'eye' : name.startsWith('AR_Fox_') ? 'fur' : 'outfit';
    if (group !== material) continue;
    keep.delete(name);
    if (!images.has(group)) images.set(group, imageOf(childrenOf(mesh.props[0], 'Material')[0]));
    const geo = geometryOf(mesh);
    const data = meshArrays(geo, metres.clone().multiply(world(mesh)));
    const weights = [];
    for (const skin of childrenOf(geo.props[0], 'Deformer')) {
      for (const cluster of childrenOf(skin.props[0], 'Deformer')) {
        const bone = childrenOf(cluster.props[0], 'Model')[0];
        const index = boneIndex.get(bone?.props[0]);
        if (index === undefined) throw new Error('unknown skin bone in ' + name);
        // The exported node transforms are a posed skeleton. Skin clusters
        // carry the world bind matrices that align the outfit and body.
        if (!bind.has(index)) {
          const matrix = new Matrix4().fromArray(cluster.get('TransformLink').props[0]);
          const position = new Vector3().setFromMatrixPosition(matrix).multiplyScalar(0.01);
          bind.set(index, matrix.setPosition(position).toArray().map((x) => +x.toFixed(6)));
        }
        const ids = cluster.get('Indexes')?.props[0] ?? [];
        const influence = cluster.get('Weights')?.props[0] ?? [];
        ids.forEach((cp, i) => (weights[cp] ??= []).push([index, influence[i]]));
      }
    }
    const offset = out.pos.length / 3;
    for (const k of ['pos', 'nor', 'uv']) out[k].push(...data[k]);
    for (const i of data.idx) out.idx.push(i + offset);
    for (const [vertex, cp] of data.points.entries()) {
      const w = (weights[cp] ?? []).sort((a,b) => b[1] - a[1]).slice(0,4);
      const sum = w.reduce((total, item) => total + item[1], 0);
      if (!(sum > 0)) throw new Error('unweighted vertex in ' + name);
      const bytes = w.map(([, value]) => Math.round(value / sum * 255));
      bytes[0] += 255 - bytes.reduce((total, value) => total + value, 0);
      for (let k = 0; k < 4; k++) {
        si.push(w[k]?.[0] ?? 0);
        sw.push(bytes[k] ?? 0);
      }
      garment.push(garmentPart(name, data.uv[vertex * 2]));
    }
  }
  groups.push([start, out.idx.length - start, material]);
}
if (keep.size) throw new Error('missing fox meshes: ' + [...keep].join(', '));
if (bind.size !== bones.length) throw new Error('missing bind matrices');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avalanche-fox-'));
// These masks classify painted fur only. Clothing is recoloured by mesh part.
function mask(image, size) {
  const { w, h, rgb } = pixels(image, size, tmp);
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const sums = [0, 0], counts = [0, 0];
  const out = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = rgb.subarray(i * 3, i * 3 + 3);
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    const channel = hi > 0.68 && hi - lo < 0.25 ? 1 : r > 0.24 && r >= g && r - b > 0.12 ? 0 : -1;
    if (channel < 0) continue;
    out[i * 3 + channel] = 255;
    sums[channel] += 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    counts[channel]++;
  }
  const lum = sums.map((sum, i) => Math.max(0.01, sum / Math.max(1, counts[i])));
  return { mask: 'data:image/png;base64,' + pngEncode(w, h, out).toString('base64'), lum };
}
function pngEncode(w, h, rgb) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

try {
  const data = {
    ...packMesh(out),
    bones: bones.map((b, i) => ({
      name: label(b),
      parent: boneIndex.get(parentOf(b.props[0], 'Model')?.props[0]) ?? -1,
      bind: bind.get(i),
    })),
    groups,
    si: Buffer.from(si).toString('base64'),
    sw: Buffer.from(sw).toString('base64'),
    garment: Buffer.from(garment).toString('base64'),
    fur: texture(images.get('fur'), 512, tmp, 'fur'),
    eye: texture(images.get('eye'), 256, tmp, 'eye'),
    outfit: texture(images.get('outfit'), 1024, tmp, 'outfit'),
    ...mask(images.get('fur'), 256),
  };
  writeModel('fox-model.js', 'FOX_MODEL', src, data);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
