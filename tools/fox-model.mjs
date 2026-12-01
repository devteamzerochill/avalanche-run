// Converts the artist's fox FBX into src/render/fox-model.js (DECISIONS 97).
//   node tools/fox-model.mjs path/to/Fox.fbx
// The game ships no FBX loader: this reads the binary FBX once and writes the
// skinned mesh, the skeleton's bind pose and the textures as one plain module,
// so every build (web, apps, single-file ad, artifact) gets it with no fetch.
// Needs macOS for `sips` (texture resize and JPEG); the output is committed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src) throw new Error('usage: node tools/fox-model.mjs path/to/Fox.fbx');
const buf = fs.readFileSync(src);
if (buf.toString('latin1', 0, 18) !== 'Kaydara FBX Binary') throw new Error('not a binary FBX');

// ---- binary FBX reader ----
const wide = buf.readUInt32LE(23) >= 7500;
let p = 27;
function prop() {
  const t = String.fromCharCode(buf[p++]);
  const num = { Y: [2, 'readInt16LE'], I: [4, 'readInt32LE'], F: [4, 'readFloatLE'], D: [8, 'readDoubleLE'] }[t];
  if (num) {
    const v = buf[num[1]](p);
    p += num[0];
    return v;
  }
  if (t === 'C') return !!buf[p++];
  if (t === 'L') {
    const v = buf.readBigInt64LE(p);
    p += 8;
    return v.toString();
  }
  if (t === 'S' || t === 'R') {
    const n = buf.readUInt32LE(p);
    const s = buf.subarray(p + 4, p + 4 + n);
    p += 4 + n;
    return t === 'S' ? s.toString('latin1').split('\x00\x01')[0] : s;
  }
  const [len, enc, clen] = [buf.readUInt32LE(p), buf.readUInt32LE(p + 4), buf.readUInt32LE(p + 8)];
  let d = buf.subarray(p + 12, p + 12 + clen);
  p += 12 + clen;
  if (enc === 1) d = zlib.inflateSync(d);
  const size = { f: 4, d: 8, i: 4, l: 8, b: 1 }[t];
  const read = { f: 'readFloatLE', d: 'readDoubleLE', i: 'readInt32LE', b: 'readUInt8' }[t];
  const out = new Array(len);
  for (let i = 0; i < len; i++) out[i] = t === 'l' ? d.readBigInt64LE(i * 8).toString() : d[read](i * size);
  return out;
}
function node() {
  const end = wide ? Number(buf.readBigUInt64LE(p)) : buf.readUInt32LE(p);
  const n = wide ? Number(buf.readBigUInt64LE(p + 8)) : buf.readUInt32LE(p + 4);
  p += wide ? 24 : 12;
  const name = buf.toString('latin1', p + 1, p + 1 + buf[p]);
  p += 1 + buf[p];
  if (!end) return null;
  const props = [];
  for (let i = 0; i < n; i++) props.push(prop());
  const kids = [];
  while (p < end - (wide ? 25 : 13)) kids.push(node());
  p = end;
  return { name, props, kids, get: (k) => kids.find((c) => c.name === k), all: (k) => kids.filter((c) => c.name === k) };
}
const top = [];
for (let n; p < buf.length - 200 && (n = node()); ) top.push(n);
const find = (k) => top.find((n) => n.name === k);
const objects = find('Objects').kids;
const byId = new Map(objects.map((o) => [o.props[0], o]));
const links = find('Connections').kids.map((c) => c.props); // [type, child, parent, prop?]
const parentOf = (id, kind) => links.filter((l) => l[1] === id).map((l) => byId.get(l[2])).find((o) => o && (!kind || o.name === kind));
const childrenOf = (id, kind) => links.filter((l) => l[2] === id).map((l) => byId.get(l[1])).filter((o) => o && (!kind || o.name === kind));
const label = (o) => o.props[1].split('::')[0].replace(/^mixamorig:/, '');
const props70 = (o) => {
  const out = {};
  for (const c of (o.get('Properties70') || { kids: [] }).kids) out[c.props[0]] = c.props.slice(4);
  return out;
};

// ---- small matrix helpers (column-major, like FBX and three.js) ----
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const S = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
const rot = ([x, y, z] = [0, 0, 0]) => {
  const r = (a) => (a * Math.PI) / 180;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(r(x)), Math.sin(r(x)), Math.cos(r(y)), Math.sin(r(y)), Math.cos(r(z)), Math.sin(r(z))];
  const X = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1];
  const Y = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
  const Z = [cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return mul(Z, mul(Y, X)); // FBX default XYZ order
};
const local = (o) => {
  const q = props70(o);
  const t = q['Lcl Translation'] || [0, 0, 0];
  const s = q['Lcl Scaling'] || [1, 1, 1];
  return mul(T(...t), mul(rot(q.PreRotation), mul(rot(q['Lcl Rotation']), S(...s))));
};
const world = (o) => {
  const par = parentOf(o.props[0], 'Model');
  return par ? mul(world(par), local(o)) : local(o);
};

// ---- skeleton: every LimbNode, parents before children ----
const limbs = objects.filter((o) => o.name === 'Model' && o.props[2] === 'LimbNode');
const bones = [];
const visit = (o) => {
  bones.push(o);
  for (const c of childrenOf(o.props[0], 'Model')) if (c.props[2] === 'LimbNode') visit(c);
};
for (const o of limbs) if (!parentOf(o.props[0], 'Model')) visit(o);
const boneIndex = new Map(bones.map((b, i) => [b.props[0], i]));
const bindWorld = bones.map(world);

// ---- meshes: Base + Tail share the fur texture, Pupil + Sclera the eye texture ----
const meshes = objects.filter((o) => o.name === 'Model' && o.props[2] === 'Mesh');
const out = { pos: [], nor: [], uv: [], si: [], sw: [], idx: [], groups: [] };
const matOrder = [];
const groupsByMat = new Map();
for (const model of meshes) {
  const geo = childrenOf(model.props[0], 'Geometry')[0];
  const mat = childrenOf(model.props[0], 'Material')[0];
  const tex = childrenOf(mat.props[0], 'Texture')[0];
  const video = childrenOf(tex.props[0], 'Video')[0];
  if (!groupsByMat.has(mat.props[0])) {
    groupsByMat.set(mat.props[0], []);
    matOrder.push({ id: mat.props[0], name: label(mat), image: video.get('Content').props[0] });
  }
  // Mesh vertices are in the mesh's own space; its global matrix puts them in
  // the skeleton's space (here a 0.01 node: centimetres to metres).
  const M = world(model);
  const V = geo.get('Vertices').props[0];
  const I = geo.get('PolygonVertexIndex').props[0];
  const layer = (k) => {
    const L = geo.get(k);
    const data = L.get(k === 'LayerElementUV' ? 'UV' : 'Normals').props[0];
    const ix = (L.get(k === 'LayerElementUV' ? 'UVIndex' : 'NormalsIndex') || { props: [null] }).props[0];
    const byPV = L.get('MappingInformationType').props[0] === 'ByPolygonVertex';
    return { data, at: (pv, cp) => { const i = byPV ? pv : cp; return ix ? ix[i] : i; } };
  };
  const UV = layer('LayerElementUV');
  const NO = layer('LayerElementNormal');
  // Skin weights per control point, strongest four.
  const infl = Array.from({ length: V.length / 3 }, () => []);
  for (const skin of childrenOf(geo.props[0], 'Deformer')) {
    for (const cl of childrenOf(skin.props[0], 'Deformer')) {
      const bone = childrenOf(cl.props[0], 'Model')[0];
      const ids = (cl.get('Indexes') || { props: [[]] }).props[0];
      const ws = (cl.get('Weights') || { props: [[]] }).props[0];
      ids.forEach((v, k) => infl[v].push([boneIndex.get(bone.props[0]), ws[k]]));
    }
  }
  const tp = (x, y, z, w) => [M[0] * x + M[4] * y + M[8] * z + M[12] * w, M[1] * x + M[5] * y + M[9] * z + M[13] * w, M[2] * x + M[6] * y + M[10] * z + M[14] * w];
  const seen = new Map();
  const tris = [];
  let poly = [];
  I.forEach((raw, pv) => {
    const cp = raw < 0 ? ~raw : raw;
    const ui = UV.at(pv, cp);
    const n = NO.at(pv, cp);
    const nv = tp(NO.data[n * 3], NO.data[n * 3 + 1], NO.data[n * 3 + 2], 0);
    const nl = Math.hypot(...nv) || 1;
    const key = `${cp}/${ui}/${nv.map((x) => Math.round((x / nl) * 100)).join(',')}`;
    if (!seen.has(key)) {
      seen.set(key, out.pos.length / 3);
      out.pos.push(...tp(V[cp * 3], V[cp * 3 + 1], V[cp * 3 + 2], 1));
      out.nor.push(...nv.map((x) => x / nl));
      out.uv.push(UV.data[ui * 2], UV.data[ui * 2 + 1]);
      const w = infl[cp].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = w.reduce((s, x) => s + x[1], 0) || 1;
      const q = w.map((x) => Math.round((x[1] / sum) * 255));
      if (q.length) q[0] += 255 - q.reduce((s, x) => s + x, 0); // weights add up to exactly 1
      for (let k = 0; k < 4; k++) {
        out.si.push(w[k] ? w[k][0] : 0);
        out.sw.push(q[k] || 0);
      }
    }
    poly.push(seen.get(key));
    if (raw < 0) {
      for (let k = 1; k < poly.length - 1; k++) tris.push(poly[0], poly[k], poly[k + 1]);
      poly = [];
    }
  });
  groupsByMat.get(mat.props[0]).push(tris);
}
for (const [i, m] of matOrder.entries()) {
  const tris = groupsByMat.get(m.id).flat();
  out.groups.push([out.idx.length, tris.length, i]);
  out.idx.push(...tris);
}

// ---- textures: resized JPEGs, plus a recolour mask for the shop skins ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-'));
const sips = (...args) => execFileSync('sips', args, { stdio: 'pipe' });
function jpeg(image, size, name) {
  const png = path.join(tmp, name + '.png');
  fs.writeFileSync(png, image);
  const jpg = path.join(tmp, name + '.jpg');
  sips('-Z', String(size), '-s', 'format', 'jpeg', '-s', 'formatOptions', '82', png, '--out', jpg);
  return 'data:image/jpeg;base64,' + fs.readFileSync(jpg).toString('base64');
}
function pixels(image, size) {
  const png = path.join(tmp, 'm.png');
  fs.writeFileSync(png, image);
  const bmp = path.join(tmp, 'm.bmp');
  sips('-z', String(size), String(size), '-s', 'format', 'bmp', png, '--out', bmp);
  const b = fs.readFileSync(bmp);
  const off = b.readUInt32LE(10);
  const w = b.readInt32LE(18);
  const h = b.readInt32LE(22);
  const bpp = b.readUInt16LE(28) / 8;
  const row = Math.ceil((w * bpp) / 4) * 4;
  const rgb = new Float32Array(w * Math.abs(h) * 3);
  for (let y = 0; y < Math.abs(h); y++) {
    const sy = h > 0 ? Math.abs(h) - 1 - y : y; // bottom-up rows unless the height is negative
    for (let x = 0; x < w; x++) {
      const o = off + sy * row + x * bpp;
      rgb.set([b[o + 2] / 255, b[o + 1] / 255, b[o] / 255], (y * w + x) * 3);
    }
  }
  return { w, h: Math.abs(h), rgb };
}
// The skins tint by region: orange fur, cream fur, grey shorts and the orange
// waistband. Dark details (nose, claws, brows, stitching) keep their paint.
// Mask: R fur, G cream, B shorts cloth; R and B together mark the waistband.
function mask(image, size) {
  const { w, h, rgb } = pixels(image, size);
  const cls = new Uint8Array(w * h); // 0 keep, 1 fur, 2 cream, 3 cloth
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = rgb.subarray(i * 3, i * 3 + 3);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx > 0 ? (mx - mn) / mx : 0;
    if (mx < 0.16) cls[i] = 0;
    else if (sat > 0.45 && r >= g && g >= b * 0.9) cls[i] = 1;
    else if (sat < 0.3 && mx > 0.72) cls[i] = 2;
    else if (sat < 0.25 && mx < 0.6) cls[i] = 3;
    else cls[i] = r > b ? (mx > 0.7 ? 2 : 1) : 0;
  }
  // The waistband is the orange stripe lying along the shorts: orange texels
  // with cloth close by on one side.
  const near = (x, y, dx, dy, r) => {
    for (let k = 1; k <= r; k++) {
      const xx = x + dx * k;
      const yy = y + dy * k;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return false;
      if (cls[yy * w + xx] === 3) return true;
    }
    return false;
  };
  const rad = Math.round(size / 100);
  const outPx = Buffer.alloc(w * h * 3);
  // Mean linear luminance of each region: a skin colour lands at that brightness,
  // so the painted light and shade survive the recolour.
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const sum = { fur: [0, 0], cream: [0, 0], cloth: [0, 0], trim: [0, 0] };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = cls[i];
      const band = c === 1 && (near(x, y, 0, 1, rad) || near(x, y, 0, -1, rad) || near(x, y, 1, 0, rad) || near(x, y, -1, 0, rad));
      const k = band ? 'trim' : ['', 'fur', 'cream', 'cloth'][c];
      if (k) {
        const [r, g, b] = rgb.subarray(i * 3, i * 3 + 3);
        sum[k][0] += 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        sum[k][1]++;
      }
      outPx[i * 3] = c === 1 ? 255 : 0;
      outPx[i * 3 + 1] = c === 2 ? 255 : 0;
      outPx[i * 3 + 2] = c === 3 || band ? 255 : 0;
    }
  }
  const lum = Object.fromEntries(Object.entries(sum).map(([k, [l, n]]) => [k, +(l / Math.max(1, n)).toFixed(4)]));
  return { mask: 'data:image/png;base64,' + pngEncode(w, h, outPx).toString('base64'), lum };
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

const fur = matOrder.find((m) => /fox|base/i.test(m.name)) || matOrder[0];
const eye = matOrder.find((m) => m !== fur);
const textures = { fur: jpeg(fur.image, 1024, 'fur'), ...mask(fur.image, 512) };
if (eye) textures.eye = jpeg(eye.image, 256, 'eye');
fs.rmSync(tmp, { recursive: true, force: true });

// ---- write the module ----
const b64 = (Typed, arr) => Buffer.from(new Typed(arr).buffer).toString('base64');
const r4 = (m) => m.map((x) => +x.toFixed(5));
const model = {
  bones: bones.map((b, i) => ({ name: label(b), parent: boneIndex.has(parentOf(b.props[0], 'Model')?.props[0]) ? boneIndex.get(parentOf(b.props[0], 'Model').props[0]) : -1, bind: r4(bindWorld[i]) })),
  groups: out.groups.map(([start, count, m]) => [start, count, matOrder[m] === fur ? 'fur' : 'eye']),
  pos: b64(Float32Array, out.pos),
  nor: b64(Float32Array, out.nor),
  uv: b64(Float32Array, out.uv),
  idx: b64(Uint16Array, out.idx),
  si: b64(Uint8Array, out.si),
  sw: b64(Uint8Array, out.sw),
  ...textures,
};
const dest = path.join(root, 'src/render/fox-model.js');
fs.writeFileSync(
  dest,
  `// Generated by tools/fox-model.mjs from ${path.basename(src)}: do not edit by hand.\n` +
    `// Skinned fox (bind pose in metres, Y up, facing +Z), its skeleton and textures.\n` +
    `export const FOX_MODEL = ${JSON.stringify(model)};\n`
);
console.log(`${path.relative(root, dest)}: ${out.pos.length / 3} vertices, ${out.idx.length / 3} triangles, ${bones.length} bones, ${(fs.statSync(dest).size / 1024).toFixed(0)} KB`);
