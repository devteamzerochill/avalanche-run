// Bake the artist's board and prop exports into the game's existing render units.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Box3, Matrix4, Ray, Vector3 } from '../vendor/three.module.min.js';
import { readFbx, meshArrays } from './fbx.mjs';
import { packMesh, texture, writeModel } from './model-output.mjs';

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

try {
  const f = readFbx(propsPath);
  const output = {};
  for (const mesh of f.meshes) {
    const name = f.label(mesh);
    if (name === 'Pine_Tree' || name === 'Pine_Tree2') continue; // Superseded by TreeGroup.fbx.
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
