import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const base64 = (Typed, values) => Buffer.from(new Typed(values).buffer).toString('base64');

export function packMesh({ pos, nor, uv, idx, colors }) {
  if (![...pos, ...nor, ...uv].every(Number.isFinite) || pos.length / 3 > 65535 ||
      !idx.every((i) => Number.isInteger(i) && i >= 0 && i < pos.length / 3)) throw new Error('invalid mesh data');
  return {
    pos: base64(Float32Array, pos),
    nor: base64(Int8Array, nor.map((n) => Math.round(n * 127))),
    ...(colors ? { colors: base64(Uint8Array, colors) } : { uv: base64(Float32Array, uv) }),
    idx: base64(Uint16Array, idx),
  };
}

export function pixels(image, size, tmp) {
  const png = path.join(tmp, 'm.png');
  fs.writeFileSync(png, image);
  const bmp = path.join(tmp, 'm.bmp');
  execFileSync('sips', ['-z', String(size), String(size), '-s', 'format', 'bmp', png, '--out', bmp], { stdio: 'pipe' });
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

export function texture(image, size, tmp, name, format = 'jpeg') {
  if (!image) throw new Error('missing ' + name + ' texture');
  const input = path.join(tmp, name + '.source');
  const output = path.join(tmp, name + '.' + format);
  fs.writeFileSync(input, image);
  const options = format === 'jpeg' ? ['-s', 'formatOptions', '80'] : [];
  execFileSync('sips', ['-Z', String(size), '-s', 'format', format, ...options, input, '--out', output], { stdio: 'pipe' });
  return 'data:image/' + format + ';base64,' + fs.readFileSync(output).toString('base64');
}

export function writeModel(dest, name, source, data) {
  const file = new URL('../src/render/' + dest, import.meta.url);
  fs.writeFileSync(file, '// Generated from ' + path.basename(source) + '; do not edit by hand.\n' +
    'export const ' + name + ' = ' + JSON.stringify(data) + ';\n');
  console.log(dest + ': ' + Math.round(fs.statSync(file).size / 1024) + ' KiB');
}
