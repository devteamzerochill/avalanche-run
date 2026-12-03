// Bake the artist's board and prop exports into the game's existing render units.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Box3, Matrix4, Ray, Vector3 } from '../vendor/three.module.min.js';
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

// Probe the riding surface instead of measuring the highest decorative vertex.
function checkRamp({ pos, idx }) {
  const down = new Vector3(0, -1, 0);
  const vertices = Array.from({ length: pos.length / 3 }, (_, i) => new Vector3().fromArray(pos, i * 3));
  const hit = new Vector3();
  function height(x, z) {
    const ray = new Ray(new Vector3(x, 2, z), down);
    let top = -Infinity;
    for (let i = 0; i < idx.length; i += 3) {
      if (ray.intersectTriangle(vertices[idx[i]], vertices[idx[i + 1]], vertices[idx[i + 2]], false, hit)) top = Math.max(top, hit.y);
    }
    return top;
  }
  for (const x of [-0.25, 0, 0.25]) {
    const approach = height(x, 0.35), lip = height(x, -0.25);
    if (!Number.isFinite(approach) || !(lip - approach > 0.5)) throw new Error('ramp surface must rise downhill (towards -Z)');
  }
}

function boundsOf(model, geo, matrix) {
  const box = new Box3();
  const v = new Vector3();
  const positions = geo(model).get('Vertices').props[0];
  for (let i = 0; i < positions.length; i += 3) box.expandByPoint(v.fromArray(positions, i).applyMatrix4(matrix));
  return box;
}

// Bake four orthographic views of the painted tree for the off-piste rows.
// The empty pixels preserve the branch gaps, even when a tree is only a few
// pixels tall. Bake just local shading; biome lights and fog still apply.
function pineCards(model, map, height) {
  const views = 4, tileWidth = 128, tileHeight = 256, atlasWidth = views * tileWidth;
  const rgba = Buffer.alloc(atlasWidth * tileHeight * 4);
  const depth = new Float32Array(atlasWidth * tileHeight).fill(-Infinity);
  const cards = { pos: [], nor: [], uv: [], idx: [] };
  const { pos, nor, uv, idx } = model;
  const pad = 2;
  for (let view = 0; view < views; view++) {
    const angle = view * Math.PI / views;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let width = 0;
    const projected = [];
    for (let i = 0; i < pos.length; i += 3) {
      const across = pos[i] * cos - pos[i + 2] * sin;
      width = Math.max(width, 2 * Math.abs(across));
      projected.push({
        x: across,
        y: pad + (1 - pos[i + 1] / height) * (tileHeight - 2 * pad),
        z: pos[i] * sin + pos[i + 2] * cos,
      });
    }
    for (const p of projected) p.x = pad + (0.5 + p.x / width) * (tileWidth - 2 * pad);
    for (let face = 0; face < idx.length; face += 3) {
      const [ia, ib, ic] = idx.slice(face, face + 3);
      const a = projected[ia], b = projected[ib], c = projected[ic];
      const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(det) < 0.00001) continue;
      for (let y = Math.floor(Math.min(a.y, b.y, c.y)); y < Math.ceil(Math.max(a.y, b.y, c.y)); y++) {
        for (let x = Math.floor(Math.min(a.x, b.x, c.x)); x < Math.ceil(Math.max(a.x, b.x, c.x)); x++) {
          const dx = x + 0.5 - c.x, dy = y + 0.5 - c.y;
          const wa = ((b.y - c.y) * dx + (c.x - b.x) * dy) / det;
          const wb = ((c.y - a.y) * dx + (a.x - c.x) * dy) / det;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          const pixel = y * atlasWidth + view * tileWidth + x;
          const z = wa * a.z + wb * b.z + wc * c.z;
          if (z <= depth[pixel]) continue;
          depth[pixel] = z;
          const u = wa * uv[ia * 2] + wb * uv[ib * 2] + wc * uv[ic * 2];
          const v = wa * uv[ia * 2 + 1] + wb * uv[ib * 2 + 1] + wc * uv[ic * 2 + 1];
          const tx = Math.max(0, Math.min(map.w - 1, Math.floor(u * map.w)));
          const ty = Math.max(0, Math.min(map.h - 1, Math.floor((1 - v) * map.h)));
          const ny = wa * nor[ia * 3 + 1] + wb * nor[ib * 3 + 1] + wc * nor[ic * 3 + 1];
          const shade = 0.87 + 0.13 * Math.max(-1, Math.min(1, ny));
          // TGA stores BGRA; the first image row is at the top.
          for (let k = 0; k < 3; k++) rgba[pixel * 4 + k] = Math.round(map.rgb[(ty * map.w + tx) * 3 + 2 - k] * shade * 255);
          rgba[pixel * 4 + 3] = 255;
        }
      }
    }
    // Four planes limit diagonal foreshortening to cos(22.5 degrees).
    // Both sides share the same upward normal so the tree turns evenly in biome light.
    for (const [side, y] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      cards.pos.push(cos * side * width, y * height, -sin * side * width);
      cards.nor.push(0, 1, 0);
      cards.uv.push((view * tileWidth + pad + (side + 0.5) * (tileWidth - 2 * pad)) / atlasWidth,
        (pad + y * (tileHeight - 2 * pad)) / tileHeight);
    }
    const i = 4 * view;
    for (const v of [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0]) cards.idx.push(i + v);
  }
  const header = Buffer.alloc(18);
  header[2] = 2; // uncompressed true colour
  header.writeUInt16LE(atlasWidth, 12);
  header.writeUInt16LE(tileHeight, 14);
  header[16] = 32;
  header[17] = 0x28; // top-down rows and eight alpha bits
  const atlas = texture(Buffer.concat([header, rgba]), atlasWidth, tmp, 'pine-cards', 'gif');
  return { ...packMesh(cards), map: atlas };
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
    // Across the artist's ramp, the riding surface rises toward -X. Rotate
    // before fitting so the low approach is at +Z and the lip points downhill.
    if (name === 'Ramp') orientation.makeRotationY(-Math.PI / 2);
    const matrix = orientation.multiply(f.world(mesh));
    const box = boundsOf(mesh, f.geometryOf, matrix);
    const offset = spinning ? box.getCenter(new Vector3()).y : box.min.y;
    const model = meshArrays(f.geometryOf(mesh), fit(box, w, h, d, offset).multiply(matrix));
    if (id === 'ramp') checkRamp(model);
    output[id] = { ...packMesh(model), map: texture(image, size, tmp, id) };
    if (id === 'pine2') output[id].cards = pineCards(model, pixels(image, size, tmp), h);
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
