/** Small numeric helpers shared by every system. */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent smoothing factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const approach = (v: number, target: number, step: number) =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target);

/** Seeded generator, so the city is identical on every load. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number) {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
  chance(p: number) {
    return this.next() < p;
  }
}

const hash2 = (x: number, y: number) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Value noise. `period` > 0 makes it tile, which the texture generator relies on. */
export function noise2(x: number, y: number, period = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const m = (n: number) => (period ? ((n % period) + period) % period : n);
  const a = hash2(m(xi), m(yi)), b = hash2(m(xi + 1), m(yi));
  const c = hash2(m(xi), m(yi + 1)), d = hash2(m(xi + 1), m(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, octaves: number, period = 0): number {
  let sum = 0, amp = 0.5, tot = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y, period);
    tot += amp;
    amp *= 0.5; x *= 2; y *= 2; period *= 2;
  }
  return sum / tot;
}

/** Oriented rectangle on the ground plane, used for placement tests. */
export interface Rect2 { x: number; z: number; hw: number; hd: number; rot: number }
export function rectsOverlap(a: Rect2, b: Rect2, pad = 0): boolean {
  const dx = b.x - a.x, dz = b.z - a.z;
  const ax = [Math.cos(a.rot), -Math.sin(a.rot)], az = [Math.sin(a.rot), Math.cos(a.rot)];
  const bx = [Math.cos(b.rot), -Math.sin(b.rot)], bz = [Math.sin(b.rot), Math.cos(b.rot)];
  for (const n of [ax, az, bx, bz]) {
    const d = Math.abs(dx * n[0] + dz * n[1]);
    const ra = a.hw * Math.abs(ax[0] * n[0] + ax[1] * n[1]) + a.hd * Math.abs(az[0] * n[0] + az[1] * n[1]);
    const rb = b.hw * Math.abs(bx[0] * n[0] + bx[1] * n[1]) + b.hd * Math.abs(bz[0] * n[0] + bz[1] * n[1]);
    if (d > ra + rb + pad) return false;
  }
  return true;
}
/** World point expressed in the rectangle's own frame. */
export function toLocal(r: Rect2, x: number, z: number): [number, number] {
  const c = Math.cos(r.rot), s = Math.sin(r.rot), dx = x - r.x, dz = z - r.z;
  return [dx * c - dz * s, dx * s + dz * c];
}
/** Local offset to world, matching three.js rotation about +Y. */
export function toWorld(r: { x: number; z: number; rot: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(r.rot), s = Math.sin(r.rot);
  return [r.x + lx * c + lz * s, r.z - lx * s + lz * c];
}
