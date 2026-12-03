import * as THREE from 'three';

export const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export function modelGeometry(data) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes(data.pos).buffer), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(data.nor).buffer), 3, true));
  if (data.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bytes(data.uv).buffer), 2));
  if (data.colors) geo.setAttribute('color', new THREE.BufferAttribute(bytes(data.colors), 3, true));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(data.idx).buffer), 1));
  return geo;
}

export function modelTexture(uri, color = true) {
  if (!uri || typeof document === 'undefined') return null;
  const texture = new THREE.TextureLoader().load(uri);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
