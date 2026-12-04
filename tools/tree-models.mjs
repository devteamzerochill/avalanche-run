// Bake the artist's six tree cutouts and their shared colour/opacity atlas.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Vector3 } from '../vendor/three.module.min.js';
import { readFbx, meshArrays } from './fbx.mjs';
import { packMesh, pixels, writeModel } from './model-output.mjs';

const [source] = process.argv.slice(2);
if (!source) throw new Error('usage: node tools/tree-models.mjs /path/to/TreeGroup.fbx');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avalanche-trees-'));
try {
  const fbx = readFbx(source);
  const size = 2048;
  const readMap = name => pixels(fs.readFileSync(path.join(path.dirname(source), name)), size, tmp).rgb;
  const color = readMap('Trees.png');
  const mask = readMap('sampledAlpha.png');
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let k = 0; k < 3; k++) rgba[4 * i + k] = Math.round(255 * color[3 * i + k]);
    rgba[4 * i + 3] = Math.round(255 * mask[3 * i]);
  }
  const pam = path.join(tmp, 'trees.pam'), webp = path.join(tmp, 'trees.webp');
  const header = `P7\nWIDTH ${size}\nHEIGHT ${size}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`;
  fs.writeFileSync(pam, Buffer.concat([Buffer.from(header), rgba]));
  execFileSync('cwebp', ['-quiet', '-resize', '1024', '1024', '-q', '85', '-m', '6', '-alpha_q', '100', pam, '-o', webp]);
  const map = 'data:image/webp;base64,' + fs.readFileSync(webp).toString('base64');

  function bake(name, group) {
    const mesh = fbx.meshes.find(m => fbx.label(m) === name);
    if (!mesh) throw new Error('missing tree mesh ' + name);
    const data = meshArrays(fbx.geometryOf(mesh), fbx.world(mesh));
    const count = group ? 4 : 12;
    if (data.pos.length !== 3 * count || data.idx.length !== count * 1.5) throw new Error('expected upright quads in ' + name);
    // The FBX lays the six variants out in a gallery. Anchor each card at its
    // painted foot so three crossing planes form one trunk over the collider.
    for (let i = 0; i < count; i += 4) {
      const corners = Array.from({ length: 4 }, (_, j) => new Vector3().fromArray(data.pos, 3 * (i + j)));
      const [a, b, top] = corners;
      const u0 = data.uv[2 * i], u1 = data.uv[2 * (i + 1)], v0 = data.uv[2 * i + 1];
      if (Math.abs(a.y - b.y) > 1e-5 || top.y <= a.y || u0 === u1) throw new Error('unexpected tree card orientation');
      let fraction = 0.5;
      if (!group) {
        const row = Math.min(size - 1, Math.floor((1 - v0) * size) - 2);
        const xs = [];
        for (let x = Math.ceil(Math.min(u0, u1) * size); x < Math.max(u0, u1) * size; x++) {
          if (mask[(row * size + x) * 3] > 0.5) xs.push(x);
        }
        if (!xs.length) throw new Error('no painted trunk at base of ' + name);
        fraction = ((xs[0] + xs.at(-1) + 1) / (2 * size) - u0) / (u1 - u0);
      }
      const foot = a.clone().lerp(b, fraction);
      const scale = 5.6 / (top.y - a.y);
      for (const [j, corner] of corners.entries()) {
        corner.sub(foot).multiplyScalar(scale);
        if (group) corner.set(corner.z, corner.y, 0); // source forest rows lie in YZ
        corner.toArray(data.pos, 3 * (i + j));
        data.nor.splice(3 * (i + j), 3, 0, 1, 0);
      }
    }
    // Keep the same lighting on the two faces of each painted card.
    data.idx.push(...data.idx.slice().reverse());
    return packMesh(data);
  }
  // In this export TreeGroup2 has a single tree, and Tree2 has a forest row.
  const trees = ['Tree', 'Tree1', 'TreeGroup2'].map(name => bake(name, false));
  const groups = ['TreeGroup', 'Tree2', 'TreeGroup1'].map(name => bake(name, true));
  writeModel('tree-models.js', 'TREE_MODELS', source, { trees, groups, map });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
