import * as THREE from 'three';
import { Rng, clamp, fbm, noise2 } from '../core/math';

/**
 * Every surface texture is drawn at load time, so the game ships without image files.
 * Each generator returns colour, normal and roughness for one tileable material.
 */
export interface SurfaceMaps { map: THREE.Texture; normalMap?: THREE.Texture; roughnessMap?: THREE.Texture; emissiveMap?: THREE.Texture }

let anisotropy = 8;
export const setAnisotropy = (n: number) => { anisotropy = n; };

export function canvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}
export function texture(c: HTMLCanvasElement, srgb = true, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
type Field = Float32Array;
function field(n: number, f: (u: number, v: number) => number): Field {
  const a = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = f(x / n, y / n);
  return a;
}
export function normalFrom(h: Field, n: number, strength: number): THREE.Texture {
  const [c, g] = canvas(n), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (h[y * n + ((x + n - 1) % n)] - h[y * n + ((x + 1) % n)]) * strength;
    const dy = (h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x]) * strength;
    const l = 1 / Math.hypot(dx, dy, 1), i = (y * n + x) * 4;
    img.data[i] = (dx * l * 0.5 + 0.5) * 255; img.data[i + 1] = (dy * l * 0.5 + 0.5) * 255; img.data[i + 2] = (l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return texture(c, false);
}
/** Brightness of a canvas as a height field. */
export function heightOf(c: HTMLCanvasElement): Field {
  const n = c.width, d = c.getContext('2d')!.getImageData(0, 0, n, n).data, h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = d[i * 4] / 255;
  return h;
}
function paint(n: number, f: (u: number, v: number, i: number) => [number, number, number]): HTMLCanvasElement {
  const [c, g] = canvas(n), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, p = f(x / n, y / n, i);
    img.data[i * 4] = p[0]; img.data[i * 4 + 1] = p[1]; img.data[i * 4 + 2] = p[2]; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}
const grey = (n: number, f: Field, lo: number, hi: number) =>
  texture(paint(n, (_u, _v, i) => { const k = clamp((lo + (hi - lo) * f[i]) * 255, 0, 255); return [k, k, k]; }), false);

export function asphalt(dark: number, patched: boolean): SurfaceMaps {
  const n = 1024, rng = new Rng(patched ? 11 : 12), speck = new Rng(5);
  const stone = field(n, (u, v) => noise2(u * 256, v * 256, 256) * 0.6 + noise2(u * 128 + 9, v * 128, 128) * 0.4);
  const broad = field(n, (u, v) => fbm(u * 5, v * 5, 5, 5));
  const c = paint(n, (_u, _v, i) => {
    const k = dark + (stone[i] - 0.5) * 34 + (broad[i] - 0.5) * 30 + (speck.next() > 0.985 ? 26 : 0);
    return [k * 1.01, k, k * 0.985];
  });
  const g = c.getContext('2d')!;
  if (patched) {
    for (let i = 0; i < 3; i++) {
      g.fillStyle = `rgba(24,24,26,${rng.range(0.14, 0.26)})`;
      g.fillRect(rng.range(40, 700), rng.range(40, 700), rng.range(90, 280), rng.range(70, 190));
    }
    g.strokeStyle = 'rgba(12,12,13,0.75)';
    for (let i = 0; i < 9; i++) {
      let x = rng.range(60, 960), y = rng.range(60, 960), a = rng.range(0, 6.3);
      g.lineWidth = rng.range(1, 2.6);
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 26; k++) { a += rng.range(-0.6, 0.6); x = clamp(x + Math.cos(a) * 9, 4, 1020); y = clamp(y + Math.sin(a) * 9, 4, 1020); g.lineTo(x, y); }
      g.stroke();
    }
  }
  return { map: texture(c), normalMap: normalFrom(stone, n, 1.5), roughnessMap: grey(n, broad, 0.72, 1) };
}

export function slabs(): SurfaceMaps {
  const n = 1024, rng = new Rng(21), cells = 4;
  const tone = Array.from({ length: cells * cells }, () => rng.range(-9, 9));
  const fine = field(n, (u, v) => fbm(u * 40, v * 40, 3, 40)), broad = field(n, (u, v) => fbm(u * 4, v * 4, 4, 4));
  const joint = (u: number, v: number) => {
    const a = (u * cells) % 1, b = (v * cells) % 1;
    return Math.min(a, 1 - a, b, 1 - b);
  };
  const h = field(n, (u, v) => (joint(u, v) < 0.014 ? 0 : joint(u, v) < 0.03 ? 0.8 : 1) + fbm(u * 60, v * 60, 2, 60) * 0.18);
  const c = paint(n, (u, v, i) => {
    let k = 160 + tone[Math.floor(u * cells) + Math.floor(v * cells) * cells] + (fine[i] - 0.5) * 26 + (broad[i] - 0.5) * 34;
    if (joint(u, v) < 0.014) k *= 0.55;
    return [k, k * 0.985, k * 0.95];
  });
  return { map: texture(c), normalMap: normalFrom(h, n, 1.4), roughnessMap: grey(n, broad, 0.75, 1) };
}

export function concrete(): SurfaceMaps {
  const n = 512, fine = field(n, (u, v) => fbm(u * 48, v * 48, 3, 48)), broad = field(n, (u, v) => fbm(u * 4, v * 3, 5, 4));
  const c = paint(n, (_u, _v, i) => { const k = 190 + (fine[i] - 0.5) * 24 + (broad[i] - 0.5) * 54; return [k, k * 0.985, k * 0.96]; });
  return { map: texture(c), normalMap: normalFrom(fine, n, 0.8), roughnessMap: grey(n, broad, 0.75, 1) };
}

export function stone(): SurfaceMaps {
  const n = 512, rows = 8, fine = field(n, (u, v) => fbm(u * 24, v * 24, 4, 24)), rng = new Rng(4);
  const tone = Array.from({ length: 64 }, () => rng.range(-18, 14));
  const cell = (u: number, v: number) => {
    const r = Math.floor(v * rows), x = u * 4 + (r % 2) * 0.5, a = x % 1, b = (v * rows) % 1;
    return { e: Math.min(a, 1 - a) * 2 < 0.04 || Math.min(b, 1 - b) < 0.05, id: (r * 7 + (Math.floor(x) % 4)) % 64 };
  };
  const h = field(n, (u, v) => (cell(u, v).e ? 0 : 1) + fbm(u * 24, v * 24, 3, 24) * 0.4);
  const c = paint(n, (u, v, i) => { const q = cell(u, v), k = (q.e ? 105 : 182 + tone[q.id]) + (fine[i] - 0.5) * 40; return [k, k * 0.96, k * 0.88]; });
  return { map: texture(c), normalMap: normalFrom(h, n, 1.6), roughnessMap: grey(n, fine, 0.75, 1) };
}

export function tiles(): SurfaceMaps {
  const n = 256, e = (u: number, v: number) => Math.min((u * 8) % 1, 1 - ((u * 8) % 1), (v * 16) % 1, 1 - ((v * 16) % 1)) < 0.05;
  const h = field(n, (u, v) => (e(u, v) ? 0 : 1)), dirt = field(n, (u, v) => fbm(u * 3, v * 3, 4, 3));
  const c = paint(n, (u, v, i) => { const k = (e(u, v) ? 150 : 226) - dirt[i] * 40; return [k, k, k * 0.96]; });
  return { map: texture(c), normalMap: normalFrom(h, n, 1), roughnessMap: grey(n, dirt, 0.15, 0.5) };
}

export function grass(): SurfaceMaps {
  const n = 1024, blade = field(n, (u, v) => noise2(u * 256, v * 128, 256) * 0.5 + noise2(u * 128, v * 256 + 3, 128 * 2) * 0.5);
  const broad = field(n, (u, v) => fbm(u * 6, v * 6, 5, 6));
  const c = paint(n, (_u, _v, i) => {
    const b = 0.72 + (blade[i] - 0.5) * 0.8 + (broad[i] - 0.5) * 0.16;
    return [92 * b, 108 * b, 50 * b];
  });
  return { map: texture(c), normalMap: normalFrom(blade, n, 2.2) };
}

export function linePaint(r: number, g: number, b: number): SurfaceMaps {
  const n = 256, wear = field(n, (u, v) => fbm(u * 20, v * 20, 4, 20)), rng = new Rng(8);
  const c = paint(n, (_u, _v, i) => { const k = clamp(1.12 - Math.max(0, wear[i] - 0.52) * 2.6 - rng.next() * 0.08, 0.35, 1); return [r * k, g * k, b * k]; });
  return { map: texture(c) };
}
export { field, fbm, paint, grey };
