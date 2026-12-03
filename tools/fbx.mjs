// Offline reader for the artist's binary FBX exports. No loader ships in the game.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Euler, Matrix3, Matrix4, Vector3 } from '../vendor/three.module.min.js';

export function readFbx(src) {
  const buf = fs.readFileSync(src);
  if (buf.toString('latin1', 0, 18) !== 'Kaydara FBX Binary') throw new Error('not a binary FBX');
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
  const rotation = (angles = [0, 0, 0], order = 'XYZ') =>
    new Matrix4().makeRotationFromEuler(new Euler(...angles.map((angle) => angle * Math.PI / 180), order));
  function world(object) {
    const p = props70(object);
    const parent = parentOf(object.props[0], 'Model');
    const order = ['XYZ', 'XZY', 'YZX', 'YXZ', 'ZXY', 'ZYX'][p.RotationOrder?.[0]];
    const local = new Matrix4().makeTranslation(...(p['Lcl Translation'] || [0, 0, 0]))
      .multiply(rotation(p.PreRotation))
      .multiply(rotation(p['Lcl Rotation'], order))
      .multiply(rotation(p.PostRotation).invert())
      .scale(new Vector3(...(p['Lcl Scaling'] || [1, 1, 1])));
    return parent ? world(parent).multiply(local) : local;
  }
  const meshes = objects.filter((o) => o.name === 'Model' && o.props[2] === 'Mesh');
  const geometryOf = (o) => childrenOf(o.props[0], 'Geometry')[0];
  function imageOf(mat) {
    const id = mat.props[0];
    const textureLink = links.find(([type, child, parent, prop]) => type === 'OP' && parent === id && prop === 'DiffuseColor' && byId.get(child)?.name === 'Texture');
    const tex = textureLink ? byId.get(textureLink[1]) : childrenOf(id, 'Texture')[0];
    return tex && childrenOf(tex.props[0], 'Video')[0]?.get('Content')?.props[0];
  }
  return { meshes, objects, geometryOf, parentOf, childrenOf, label, imageOf, find, props70, world };
}

export function meshArrays(geo, matrix) {
  const pos = [], nor = [], uv = [], idx = [], points = [];
  const vertices = geo.get('Vertices').props[0];
  const layer = (kind, dataName, indexName) => {
    const l = geo.get(kind);
    const data = l.get(dataName).props[0];
    const ix = l.get(indexName)?.props[0];
    const mapping = l.get('MappingInformationType').props[0];
    if (!['ByPolygonVertex', 'ByVertice', 'ByVertex', 'ByControlPoint'].includes(mapping)) throw new Error('unsupported ' + kind + ' mapping: ' + mapping);
    return { data, at: (pv, cp) => { const i = mapping === 'ByPolygonVertex' ? pv : cp; return ix ? ix[i] : i; } };
  };
  const U = layer('LayerElementUV', 'UV', 'UVIndex');
  const N = layer('LayerElementNormal', 'Normals', 'NormalsIndex');
  const normalMatrix = new Matrix3().getNormalMatrix(matrix);
  const v = new Vector3(), n = new Vector3();
  const seen = new Map();
  let poly = [];
  geo.get('PolygonVertexIndex').props[0].forEach((raw, pv) => {
    const cp = raw < 0 ? ~raw : raw;
    const u = U.at(pv, cp);
    n.fromArray(N.data, 3 * N.at(pv, cp)).applyMatrix3(normalMatrix).normalize();
    const key = [cp, u, ...n.toArray().map((x) => Math.round(x * 127))].join('/');
    if (!seen.has(key)) {
      seen.set(key, points.length);
      points.push(cp);
      pos.push(...v.fromArray(vertices, cp * 3).applyMatrix4(matrix).toArray());
      nor.push(...n.toArray());
      uv.push(U.data[u * 2], U.data[u * 2 + 1]);
    }
    poly.push(seen.get(key));
    if (raw < 0) {
      for (let k = 1; k < poly.length - 1; k++) idx.push(poly[0], poly[k], poly[k + 1]);
      poly = [];
    }
  });
  return { pos, nor, uv, idx, points };
}
