// Bake the artist's board and prop exports into the game's existing render units.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Box3, BufferGeometry, Float32BufferAttribute, Matrix4, Vector3 } from '../vendor/three.module.min.js';
import { readFbx, meshArrays } from './fbx.mjs';
import { packMesh, pixels, texture, writeModel } from './model-output.mjs';

const [boardPath, propsPath] = process.argv.slice(2);
if (!boardPath || !propsPath) throw new Error('usage: node tools/scene-models.mjs AR_Snowboard.fbx AREnvironment.fbx');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avalanche-scene-'));

// Match the dimensions expected by Props.put; vertical origins sit at ground
// level except for the coin, which spins around its centre.
const props = {
  Hazard_Lantern: ['lamp', 0.34, 1.65, 0.34, 128],
  CoinToken: ['coin', 0.94, 0.94, 0.15, 128, true],
  IceSpike: ['ice', 1, 0.8, 0.92, 256],
  Ramp: ['ramp', 1, 1, 1, 256],
  RockMain: ['rock', 2, 1.75, 2, 256],
  Pine_Tree: ['pine', 3.5, 5.6, 3.5, 256],
  Pine_Tree2: ['pine2', 3.5, 5.6, 3.5, 256],
  RockCluster: ['cluster', 2, 1.35, 2, 256],
  LogLow: ['log', 1, 0.68, 0.68, 256],
};

function fit(bounds, width, height, depth, offsetY) {
  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());
  return new Matrix4().makeScale(width / size.x, height / size.y, depth / size.z)
    .multiply(new Matrix4().makeTranslation(-center.x, -offsetY, -center.z));
}

function boundsOf(model, geo, matrix) {
  const box = new Box3();
  const v = new Vector3();
  const positions = geo(model).get('Vertices').props[0];
  for (let i = 0; i < positions.length; i += 3) box.expandByPoint(v.fromArray(positions, i).applyMatrix4(matrix));
  return box;
}

// Distant trees use the same silhouette and paint in a small vertex-coloured
// mesh. Weld nearby positions and omit triangles that collapse into a line.
function farPine(model, map) {
  const { pos, uv, idx } = model;
  const clusters = new Map(), remap = [];
  const grid = [2.8 / 3.5, 5 / 5.6, 2.8 / 3.5];
  const linear = (c) => c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  for (let i = 0; i < pos.length / 3; i++) {
    const point = pos.slice(i * 3, i * 3 + 3);
    const key = point.map((x, k) => Math.round(x * grid[k])).join(',');
    if (!clusters.has(key)) clusters.set(key, { index: clusters.size, pos: [0, 0, 0], colors: [0, 0, 0], n: 0 });
    const cell = clusters.get(key);
    const u = Math.max(0, Math.min(map.w - 1, Math.floor(uv[i * 2] * map.w)));
    const v = Math.max(0, Math.min(map.h - 1, Math.floor((1 - uv[i * 2 + 1]) * map.h)));
    const texel = (v * map.w + u) * 3;
    for (let k = 0; k < 3; k++) {
      cell.pos[k] += point[k];
      cell.colors[k] += linear(map.rgb[texel + k]);
    }
    cell.n++;
    remap.push(cell.index);
  }
  const lod = { pos: [], nor: [], uv: [], idx: [], colors: [] };
  for (const cell of clusters.values()) {
    lod.pos.push(...cell.pos.map((x) => x / cell.n));
    lod.colors.push(...cell.colors.map((x) => Math.round(x * 255 / cell.n)));
  }
  const seen = new Set();
  for (let i = 0; i < idx.length; i += 3) {
    const tri = idx.slice(i, i + 3).map((v) => remap[v]);
    if (new Set(tri).size < 3) continue;
    const key = tri.slice().sort((a, b) => a - b).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    lod.idx.push(...tri);
  }
  // Generate normals after welding the vertices.
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(lod.pos, 3));
  geo.setIndex(lod.idx);
  geo.computeVertexNormals();
  lod.nor = Array.from(geo.attributes.normal.array);
  if (lod.idx.length === 0 || lod.idx.length > idx.length / 3) throw new Error('unexpected pine LOD size');
  console.log('pine LOD: ' + idx.length / 3 + ' to ' + lod.idx.length / 3 + ' triangles');
  return packMesh(lod);
}

try {
  const f = readFbx(propsPath);
  const output = {};
  for (const mesh of f.meshes) {
    const name = f.label(mesh);
    const [id, w, h, d, size, spinning] = props[name] ?? [];
    if (!id) throw new Error('unexpected prop ' + name);
    const material = f.childrenOf(mesh.props[0], 'Material')[0];
    const image = fs.readFileSync(path.join(path.dirname(propsPath), f.label(material) + '_BaseMap.png'));
    const orientation = new Matrix4();
    // The coin's stage export has its narrow axis on X. The kicker's tall
    // edge must point downhill, along -Z.
    if (spinning) orientation.makeRotationY(Math.PI / 2);
    if (name === 'Ramp') {
      const raw = meshArrays(f.geometryOf(mesh), f.world(mesh)).pos;
      let highest = 1;
      for (let k = 4; k < raw.length; k += 3) if (raw[k] > raw[highest]) highest = k;
      if (raw[highest + 1] > boundsOf(mesh, f.geometryOf, f.world(mesh)).getCenter(new Vector3()).z) orientation.makeRotationY(Math.PI);
    }
    const matrix = orientation.multiply(f.world(mesh));
    const box = boundsOf(mesh, f.geometryOf, matrix);
    const offset = spinning ? box.getCenter(new Vector3()).y : box.min.y;
    const model = meshArrays(f.geometryOf(mesh), fit(box, w, h, d, offset).multiply(matrix));
    output[id] = { ...packMesh(model), map: texture(image, size, tmp, id) };
    if (id === 'pine' || id === 'pine2') output[id].far = farPine(model, pixels(image, 128, tmp));
  }
  if (Object.keys(output).length !== Object.keys(props).length) throw new Error('missing prop exports');
  writeModel('prop-models.js', 'PROP_MODELS', propsPath, output);

  const b = readFbx(boardPath);
  const turn = new Matrix4().makeRotationY(Math.PI);
  const deck = b.meshes.find((mesh) => b.label(mesh) === 'Snowboard');
  const box = boundsOf(deck, b.geometryOf, turn.clone().multiply(b.world(deck)));
  // Keep the binding stance and trail anchors in their existing places. The
  // curved tips start above the deck plane around the boots.
  const deckPlane = 0.10;
  const normalize = fit(box, 0.38, 0.13, 1.66, box.min.y)
    .premultiply(new Matrix4().makeTranslation(0, deckPlane - 0.068, 0))
    .multiply(turn);
  const board = {};
  const keys = { Snowboard: 'deck', Snowboard_Trim: 'edge', Print: 'stripe' };
  for (const mesh of b.meshes) {
    const id = keys[b.label(mesh)];
    if (!id) throw new Error('unexpected board mesh ' + b.label(mesh));
    const mat = b.childrenOf(mesh.props[0], 'Material')[0];
    const image = b.imageOf(mat);
    board[id] = packMesh(meshArrays(b.geometryOf(mesh), normalize.clone().multiply(b.world(mesh))));
    if (image) board[id].map = texture(image, id === 'deck' ? 512 : 128, tmp, id, id === 'stripe' ? 'png' : 'jpeg');
  }
  if (Object.keys(board).length !== Object.keys(keys).length) throw new Error('missing board exports');
  writeModel('board-model.js', 'BOARD_MODEL', boardPath, board);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
