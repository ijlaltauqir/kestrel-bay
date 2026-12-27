import type { Physics } from '../core/Physics';
import { Rng, toWorld } from '../core/math';
import { BAY, FLOOR, SHOP_NAMES, type FacadeStyle } from './Facades';
import type { GeoSink } from './GeoSink';
import { KERB } from './RoadMesh';

/** Footprint with its front along +z in its own frame. */
export interface Site { x: number; z: number; w: number; d: number; rot: number }
export interface Lamp { x: number; z: number; r: number; color: string; power: number }
type P = [number, number, number];

const TINTS: Record<FacadeStyle, number[]> = {
  glass: [0xc4dcea, 0xd6e4dc, 0xb7c9d8, 0xe4dcc8, 0xaabfc4], ribbon: [0xf2ece0, 0xdcd3c4, 0xe9e2d6, 0xc9c4ba], grid: [0xf4ead8, 0xd9cfc0, 0xe6ddd0, 0xc6bdb0, 0xe8d2b8],
  brick: [0xb98a78, 0xa67a6a, 0xcba98e, 0x9a7a6e, 0xd8bfa6, 0xb3917f], stoneF: [0xfff4e0, 0xe8dcc6, 0xf0e2cc, 0xd8cdb8], stucco: [0xf6e6c8, 0xe8c9a4, 0xf2d8c0, 0xd8e0d4, 0xe6b89a, 0xfaf4e8], panel: [0xffffff, 0xd8dee0, 0x9aa8ae, 0xe8e2d6],
};

/** Assembles buildings from facade-textured volumes plus real ledges, roofs, awnings and plant. */
export class Buildings {
  readonly lamps: Lamp[] = [];
  constructor(private readonly sink: GeoSink, private readonly detail: GeoSink, private readonly physics: Physics) {}

  /** Walls with whole bays and floors, so windows are never sliced at a corner. */
  private shaft(style: string, s: Site, y0: number, floors: number, tint: number, rng: Rng, floorH = FLOOR, tile = 4): number {
    const h = floors * floorH, u0 = rng.int(0, 3) / 4, v0 = rng.int(0, 3) / 4;
    const cs: [number, number][] = [[-s.w / 2, s.d / 2], [s.w / 2, s.d / 2], [s.w / 2, -s.d / 2], [-s.w / 2, -s.d / 2]];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = toWorld(s, ...cs[i]), [bx, bz] = toWorld(s, ...cs[(i + 1) % 4]), len = i % 2 ? s.d : s.w;
      const bays = Math.max(1, Math.round(len / BAY)) / 4, u = u0 + i * 0.25;
      const base = y0 < 1 ? 0.72 : 1;
      this.sink.quad(style, [ax, y0, az], [bx, y0, bz], [bx, y0 + h, bz], [ax, y0 + h, az], [u, v0, u + bays, v0, u + bays, v0 + floors / tile, u, v0 + floors / tile], tint, s, [base, base, 1, 1]);
    }
    return y0 + h;
  }
  private box(sink: GeoSink, mat: string, s: Site, lx: number, y: number, lz: number, w: number, h: number, d: number, color: number, uv = 0.33, opts = {}) {
    const [x, z] = toWorld(s, lx, lz);
    sink.box(mat, x, y, z, w, h, d, s.rot, color, uv, opts);
  }
  private collide(s: Site, h: number) {
    this.physics.addBox(s.x, h / 2, s.z, s.w / 2, h / 2 + 0.5, s.d / 2, s.rot);
  }
  private roof(s: Site, y: number, rng: Rng, parapet: number, color: number, busy: number) {
    this.box(this.sink, 'roof', s, 0, y - 0.05, 0, s.w - 0.2, 0.12, s.d - 0.2, 0xb8b4ac, 0.12);
    const t = 0.35;
    for (const [lx, lz, w, d] of [[0, s.d / 2 - t / 2, s.w, t], [0, -s.d / 2 + t / 2, s.w, t], [s.w / 2 - t / 2, 0, t, s.d - t * 2], [-s.w / 2 + t / 2, 0, t, s.d - t * 2]])
      this.box(this.sink, 'concrete', s, lx, y + parapet / 2, lz, w, parapet, d, color);
    for (let i = 0; i < busy; i++) {
      const w = rng.range(1.4, 3.4), h = rng.range(0.9, 1.9), lx = rng.range(-0.36, 0.36) * s.w, lz = rng.range(-0.36, 0.36) * s.d;
      this.box(this.detail, 'painted', s, lx, y + h / 2, lz, w, h, rng.range(1.2, 2.4), rng.pick([0xb9bdbd, 0x9da3a4, 0xcfcfc8]));
      this.box(this.detail, 'painted', s, lx, y + h + 0.06, lz, w * 0.7, 0.12, 0.9, 0x4c5254);
    }
    if (rng.chance(0.5)) this.box(this.sink, 'concrete', s, s.w * 0.18, y + 1.5, -s.d * 0.15, 4.2, 3, 3.4, 0xd5cfc2);
  }
  /** Projecting horizontal band around a building. */
  private ledge(s: Site, y: number, out: number, h: number, color: number, sink = this.sink) {
    this.box(sink, 'concrete', s, 0, y, 0, s.w + out * 2, h, s.d + out * 2, color, 0.33, { bottom: true });
  }

  /** Ground floor of shops across the front, with boards, awnings and spill light. */
  private shops(s: Site, rng: Rng, base: number): number {
    const h = 4.2, units = Math.max(1, Math.round(s.w / 5.2)), uw = s.w / units;
    for (const side of [1, -1]) {
      const [ax, az] = toWorld(s, (-s.w / 2) * side, (s.d / 2) * side), [bx, bz] = toWorld(s, (s.w / 2) * side, (s.d / 2) * side), off = rng.int(0, 3) / 4;
      this.sink.quad('shop', [ax, KERB, az], [bx, KERB, bz], [bx, h, bz], [ax, h, az], [off, 0, off + units / 4, 0, off + units / 4, 1, off, 1], 0xffffff, s);
      const [cx, cz] = toWorld(s, (s.w / 2) * side, (s.d / 2) * side), [dx, dz] = toWorld(s, (s.w / 2) * side, (-s.d / 2) * side), n = Math.max(1, Math.round(s.d / 5.2));
      this.sink.quad('shop', [cx, KERB, cz], [dx, KERB, dz], [dx, h, dz], [cx, h, cz], [off, 0, off + n / 4, 0, off + n / 4, 1, off, 1], 0xdddddd, s);
    }
    for (let i = 0; i < units; i++) {
      const lx = -s.w / 2 + uw * (i + 0.5), n = rng.int(0, SHOP_NAMES.length - 1), u = (n % 4) / 4, v = 1 - Math.floor(n / 4) / 4, bw = Math.min(uw - 0.7, 4.6) / 2, z = s.d / 2 + 0.14;
      const c = [[-bw, 3.08], [bw, 3.08], [bw, 3.94], [-bw, 3.94]].map(([x, y]) => { const [wx, wz] = toWorld(s, lx + x, z); return [wx, y, wz] as P; });
      this.sink.quad('sign', c[0], c[1], c[2], c[3], [u, v - 0.215, u + 0.25, v - 0.215, u + 0.25, v - 0.035, u, v - 0.035], 0xffffff, s);
      this.box(this.detail, 'painted', s, lx, 3.51, s.d / 2 + 0.07, bw * 2 + 0.08, 0.94, 0.12, 0x2a2826);
      if (rng.chance(0.55)) this.awning(s, lx, uw - 0.9, rng.pick([0x7b2d26, 0x23463c, 0xc9b48a, 0x2a4a66, 0x8a5a1f]));
      if (rng.chance(0.3)) { this.box(this.detail, 'painted', s, lx + uw * 0.42, 4.5, s.d / 2 + 0.6, 0.1, 0.8, 1.1, rng.pick([0x1d3b34, 0x7b2d26, 0x22303f])); }
      const [gx, gz] = toWorld(s, lx, s.d / 2 + 2);
      this.lamps.push({ x: gx, z: gz, r: 6.5, color: '255,200,130', power: 0.4 });
    }
    this.ledge(s, h + 0.14, 0.18, 0.3, base);
    return h + 0.28;
  }
  private awning(s: Site, lx: number, w: number, color: number) {
    const z = s.d / 2, stripes = Math.max(3, Math.round(w / 0.5));
    for (let i = 0; i < stripes; i++) {
      const a = lx - w / 2 + (w * i) / stripes, b = a + w / stripes, c = i % 2 ? 0xf0e8d8 : color;
      const p = (x: number, y: number, d: number): P => { const [wx, wz] = toWorld(s, x, z + d); return [wx, y, wz]; };
      this.detail.quad('fabric', p(a, 2.5, 1.5), p(b, 2.5, 1.5), p(b, 3.05, 0.14), p(a, 3.05, 0.14), [0, 0, 1, 0, 1, 1, 0, 1], c, s);
      this.detail.quad('fabric', p(a, 2.28, 1.5), p(b, 2.28, 1.5), p(b, 2.5, 1.5), p(a, 2.5, 1.5), [0, 0, 1, 0, 1, 1, 0, 1], c, s);
    }
  }

  tower(s: Site, floors: number, rng: Rng) {
    const style = rng.pick<FacadeStyle>(['glass', 'glass', 'ribbon', 'grid', 'panel', 'stoneF']), tint = rng.pick(TINTS[style]), stone = rng.pick([0xe2dccf, 0xc9c2b4, 0xaeb3b5, 0xd8d0c0]);
    let y = this.shops(s, rng, stone);
    const podium = rng.int(1, 3);
    y = this.shaft(rng.pick(['stoneF', 'grid', style]), s, y, podium, rng.pick(TINTS.stoneF), rng);
    this.ledge(s, y + 0.2, 0.3, 0.45, stone); y += 0.42;
    let cur: Site = { ...s, w: s.w - rng.range(1.5, 5), d: s.d - rng.range(1.5, 5) }, left = floors - podium;
    this.collide(s, y);
    const tiers = floors > 16 ? rng.int(2, 3) : floors > 9 ? rng.int(1, 2) : 1;
    for (let t = 0; t < tiers; t++) {
      const n = t === tiers - 1 ? left : Math.round((left * rng.range(0.45, 0.65)));
      const y0 = y;
      y = this.shaft(style, cur, y, n, tint, rng);
      // Fins or bands give the flat texture real depth.
      if (style === 'glass' || style === 'panel') {
        const k = Math.max(2, Math.round(cur.w / (BAY * 2)));
        for (let i = 0; i <= k; i++) for (const side of [1, -1]) this.box(this.sink, 'metalClad', cur, -cur.w / 2 + (cur.w * i) / k, (y0 + y) / 2, (cur.d / 2 + 0.12) * side, 0.22, y - y0, 0.3, 0xaab4b9);
      } else for (let f = 3; f < n; f += 4) this.ledge(cur, y0 + f * FLOOR, 0.16, 0.24, stone, this.detail);
      this.collide(cur, y);
      this.ledge(cur, y + 0.12, 0.22, 0.4, stone);
      left -= n;
      if (t < tiers - 1) { this.box(this.sink, 'roof', cur, 0, y + 0.33, 0, cur.w, 0.06, cur.d, 0xa8a49b, 0.12); y += 0.3; cur = { ...cur, w: cur.w * rng.range(0.66, 0.84), d: cur.d * rng.range(0.66, 0.84) }; }
    }
    this.roof(cur, y + 0.3, rng, 1.1, stone, 5);
    if (floors > 17) {
      const [x, z] = toWorld(cur, 0, 0);
      this.box(this.sink, 'metalClad', cur, 0, y + 3, 0, cur.w * 0.42, 5.6, cur.d * 0.42, 0x9ba6ab);
      this.sink.tube('metal', x, y + 5.8, z, 0.24, 0.05, rng.range(9, 18), 8, 0xc9cdd0);
      this.sink.box('beacon', x, y + 6.2, z, 0.5, 0.5, 0.5);
    }
  }

  /** Mid-rise terrace: shops below, flats or offices above. */
  terrace(s: Site, floors: number, rng: Rng, shop: boolean) {
    const style = rng.pick<FacadeStyle>(['brick', 'brick', 'stoneF', 'stucco', 'stucco', 'grid']), tint = rng.pick(TINTS[style]), trim = rng.pick([0xe8e0d0, 0xd2c8b4, 0xc2bcb0]);
    let y = shop ? this.shops(s, rng, trim) : KERB;
    if (!shop) {
      this.ledge(s, KERB + 0.35, 0.08, 0.8, trim);
      this.box(this.detail, 'painted', s, 0, KERB + 1.25, s.d / 2 + 0.05, 1.5, 2.4, 0.14, rng.pick([0x27403a, 0x5a2620, 0x2a3442])); this.box(this.detail, 'concrete', s, 0, 2.95, s.d / 2 + 0.6, 2.4, 0.16, 1.3, trim, 0.33, { bottom: true });
    }
    const y0 = y;
    y = this.shaft(style, s, y, floors, tint, rng);
    this.collide(s, y);
    if (style === 'stucco' || (style === 'brick' && rng.chance(0.35))) {
      const bays = Math.round(s.w / BAY);
      for (let f = 1; f < floors; f++) for (let b = 0; b < bays; b += 2) if (rng.chance(0.8)) this.balcony(s, -s.w / 2 + (b + 0.5) * (s.w / bays), y0 + f * FLOOR, trim);
    } else for (let f = 1; f < floors; f += 2) this.ledge(s, y0 + f * FLOOR, 0.07, 0.14, trim, this.detail);
    this.ledge(s, y + 0.1, 0.34, 0.34, trim); this.ledge(s, y - 0.2, 0.18, 0.24, trim, this.detail);
    if (rng.chance(0.3) && s.d < 18) this.pitched(s, y + 0.27, s.w + 0.4, s.d + 0.4, rng.range(2.4, 3.6), rng.pick([0x6d5a50, 0x5a5f66, 0x8a4c38]), rng.chance(0.5));
    else this.roof(s, y + 0.27, rng, 0.8, trim, 2);
  }
  private balcony(s: Site, lx: number, y: number, trim: number) {
    this.box(this.detail, 'concrete', s, lx, y, s.d / 2 + 0.55, 2.7, 0.14, 1.1, trim, 0.33, { bottom: true });
    for (const h of [0.55, 1]) this.box(this.detail, 'painted', s, lx, y + h, s.d / 2 + 1.05, 2.7, 0.05, 0.05, 0x24282a);
    for (let i = 0; i <= 8; i++) this.box(this.detail, 'painted', s, lx - 1.33 + (i * 2.66) / 8, y + 0.55, s.d / 2 + 1.05, 0.035, 1, 0.035, 0x24282a, 1, { top: null });
    for (const e of [-1.33, 1.33]) this.box(this.detail, 'painted', s, lx + e, y + 1, s.d / 2 + 0.55, 0.05, 0.05, 1, 0x24282a);
  }
  /** Gabled or hipped roof. Ridge runs along the width. */
  private pitched(s: Site, y: number, w: number, d: number, h: number, color: number, hip: boolean, gable = 0xffffff, mat = 'shingles') {
    const p = (lx: number, ly: number, lz: number): P => { const [x, z] = toWorld(s, lx, lz); return [x, ly, z]; };
    const r = hip ? Math.max(0, w / 2 - d / 2) : w / 2, sl = Math.hypot(d / 2, h) / 3;
    this.sink.quad(mat, p(-w / 2, y, d / 2), p(w / 2, y, d / 2), p(r, y + h, 0), p(-r, y + h, 0), [0, 0, w / 3, 0, (w / 2 + r) / 3, sl, (w / 2 - r) / 3, sl], color, s);
    this.sink.quad(mat, p(w / 2, y, -d / 2), p(-w / 2, y, -d / 2), p(-r, y + h, 0), p(r, y + h, 0), [0, 0, w / 3, 0, (w / 2 + r) / 3, sl, (w / 2 - r) / 3, sl], color, s);
    for (const e of [1, -1]) {
      const m = hip ? mat : mat === 'shingles' ? 'siding' : 'corrugated', c = hip ? color : gable;
      this.sink.tri(m, p((e * w) / 2 - (hip ? 0 : e * 0.35), y, (e * d) / 2), p((e * w) / 2 - (hip ? 0 : e * 0.35), y, (-e * d) / 2), p(e * r - (hip ? 0 : e * 0.35), y + h, 0), [0, 0, d / 3, 0, d / 6, h / 3], c, s);
    }
    // Soffit so the overhang is not see-through from the pavement.
    this.sink.quad('painted', p(-w / 2, y - 0.02, -d / 2), p(w / 2, y - 0.02, -d / 2), p(w / 2, y - 0.02, d / 2), p(-w / 2, y - 0.02, d / 2), [0, 0, 1, 0, 1, 1, 0, 1], 0xe8e4da, s);
  }

  private opening(s: Site, lx: number, y: number, lz: number, w: number, h: number, face: number, cell: number, sink = this.sink) {
    const f = { x: s.x, z: s.z, rot: s.rot };
    const a = face * Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    const p = (o: number, yy: number, out: number): P => { const [x, z] = toWorld(f, lx + o * ca + out * sa, lz - o * sa + out * ca); return [x, yy, z]; };
    const u = (cell % 4) / 4, v = Math.floor(cell / 4) / 2;
    sink.quad('opening', p(-w / 2, y, 0.05), p(w / 2, y, 0.05), p(w / 2, y + h, 0.05), p(-w / 2, y + h, 0.05), [u, v, u + 0.25, v, u + 0.25, v + 0.5, u, v + 0.5], 0xffffff, s);
  }

  house(s: Site, rng: Rng) {
    const wall = rng.pick([0xf2ece0, 0xd9e0dc, 0xe8d8bc, 0xb9c6cc, 0xf6f4ee, 0xc9b9a2, 0xa8b8a8, 0xdcc0ae]), roof = rng.pick([0x6a5a52, 0x4f565e, 0x7d4a38, 0x5c5046]), brick = rng.chance(0.3), mat = brick ? 'brickWall' : 'siding', tint = brick ? rng.pick(TINTS.brick) : wall;
    const two = rng.chance(0.62), h = two ? 5.7 : 3.1, mw = s.w * 0.64, m: Site = { ...s, w: mw, d: s.d * 0.78 };
    const [mx, mz] = toWorld(s, -s.w * 0.18, 0); m.x = mx; m.z = mz;
    const body = (b: Site, top: number) => { this.sink.box(mat, b.x, top / 2 - 0.1, b.z, b.w, top + 0.2, b.d, b.rot, tint, 0.36, { top: null }); this.sink.box('concrete', b.x, 0.12, b.z, b.w + 0.1, 0.5, b.d + 0.1, b.rot, 0xa9a49a, 0.33); this.collide(b, top); };
    body(m, h);
    this.pitched(m, h, m.w + 1, m.d + 1, rng.range(2.2, 3.2), roof, rng.chance(0.45), tint);
    // Garage wing with its own roof.
    const g: Site = { ...s, w: s.w * 0.36, d: s.d * 0.62 }, [gx, gz] = toWorld(s, s.w * 0.32, s.d * 0.06); g.x = gx; g.z = gz;
    body(g, 2.8);
    this.pitched(g, 2.8, g.w + 0.6, g.d + 0.8, 1.5, roof, false, tint);
    this.box(this.sink, 'painted', g, 0, 1.25, g.d / 2 + 0.04, Math.min(3, g.w - 0.8), 2.3, 0.08, 0xeae6dc);
    for (let i = 1; i < 4; i++) this.box(this.detail, 'painted', g, 0, 0.1 + i * 0.57, g.d / 2 + 0.085, Math.min(3, g.w - 0.8), 0.035, 0.02, 0xa8a49a);
    // Windows, door and porch.
    const n = Math.max(2, Math.round(m.w / 3.2));
    for (let f = 0; f < (two ? 2 : 1); f++) for (let i = 0; i < n; i++) {
      const lx = -m.w / 2 + (m.w * (i + 0.5)) / n;
      if (!(f === 0 && i === n - 1)) this.opening(m, lx, 0.95 + f * 2.75, m.d / 2, 1.35, 1.4, 0, rng.int(0, 7));
      this.opening(m, lx, 0.95 + f * 2.75, -m.d / 2, 1.35, 1.4, 2, rng.int(0, 7));
    }
    for (let f = 0; f < (two ? 2 : 1); f++) for (const e of [1, -1]) this.opening(m, (e * m.w) / 2, 0.95 + f * 2.75, 0.6, 1.3, 1.35, e > 0 ? 1 : 3, rng.int(0, 7));
    const dx = m.w / 2 - m.w / n / 2;
    this.box(this.sink, 'painted', m, dx, 1.3, m.d / 2 + 0.05, 1, 2.1, 0.1, rng.pick([0x7b2d26, 0x23463c, 0x2a4a66, 0xc48a2a, 0x3a3430]));
    this.box(this.sink, 'concrete', m, dx, 0.13, m.d / 2 + 0.8, 2.6, 0.3, 1.6, 0xb8b2a6);
    this.box(this.sink, 'painted', m, dx, 2.62, m.d / 2 + 0.85, 2.9, 0.14, 1.8, 0xf0ece2, 1, { bottom: true });
    for (const e of [-1.25, 1.25]) this.box(this.sink, 'painted', m, dx + e, 1.4, m.d / 2 + 1.55, 0.13, 2.35, 0.13, 0xf0ece2);
    const [cx, cz] = toWorld(m, -m.w * 0.3, -m.d * 0.1); this.sink.box('brickWall', cx, h + 2, cz, 0.8, 3.6, 0.7, s.rot, 0xa06a54, 0.36);
    const [lx, lz] = toWorld(m, dx, m.d / 2 + 2); this.lamps.push({ x: lx, z: lz, r: 5, color: '255,190,120', power: 0.4 });
    // Drive to the street and a path to the door.
    this.flat(s, 'asphalt', s.w * 0.32, s.d * 0.37 + 4.4, Math.min(3.4, g.w), 9.2, 0.0, 0xb0aaa2);
    this.flat(s, 'sidewalk', -s.w * 0.18 + dx, s.d * 0.39 + 4.6, 1.3, 6.4, 0.012, 0xe8e0d2);
  }
  /** Thin ground slab. */
  flat(s: Site, mat: string, lx: number, lz: number, w: number, d: number, y: number, color = 0xffffff) {
    const p = (x: number, z: number): P => { const [wx, wz] = toWorld(s, x, z); return [wx, y, wz]; };
    const c = [p(lx - w / 2, lz + d / 2), p(lx + w / 2, lz + d / 2), p(lx + w / 2, lz - d / 2), p(lx - w / 2, lz - d / 2)];
    this.sink.quad(mat, c[0], c[1], c[2], c[3], c.flatMap((q) => [q[0] / (mat === 'asphalt' ? 9 : 2), q[2] / (mat === 'asphalt' ? 9 : 2)]), color, s);
  }

  /** Industrial shed with a ridge or saw-tooth roof, roller doors and roof vents. */
  shed(s: Site, rng: Rng) {
    const h = rng.range(6.5, 10.5), tint = rng.pick([0x9fb0b8, 0xc8bfae, 0x8ea494, 0xb87f5c, 0xd6d6d0, 0x7f93a3]), brick = rng.chance(0.3);
    this.sink.box(brick ? 'brickWall' : 'corrugated', s.x, h / 2, s.z, s.w, h, s.d, s.rot, brick ? rng.pick(TINTS.brick) : tint, 0.3, { top: null });
    this.collide(s, h);
    if (rng.chance(0.45)) {
      const n = Math.max(2, Math.round(s.w / 9)), tw = s.w / n;
      for (let i = 0; i < n; i++) {
        const x0 = -s.w / 2 + i * tw, p = (lx: number, y: number, lz: number): P => { const [x, z] = toWorld(s, lx, lz); return [x, y, z]; };
        this.sink.quad('corrugated', p(x0, h, s.d / 2), p(x0 + tw, h + 2.8, s.d / 2), p(x0 + tw, h + 2.8, -s.d / 2), p(x0, h, -s.d / 2), [0, 0, 0, tw / 3, s.d / 3, tw / 3, s.d / 3, 0], 0xb9bfc0, s);
        this.sink.quad('ribbon', p(x0 + tw, h, s.d / 2), p(x0 + tw, h, -s.d / 2), p(x0 + tw, h + 2.8, -s.d / 2), p(x0 + tw, h + 2.8, s.d / 2), [0, 0.5, s.d / 14, 0.5, s.d / 14, 0.72, 0, 0.72], 0xffffff, s);
        for (const e of [1, -1]) { const t: [P, P, P] = [p(x0, h, (e * s.d) / 2), p(x0 + tw, h, (e * s.d) / 2), p(x0 + tw, h + 2.8, (e * s.d) / 2)]; this.sink.tri('corrugated', e > 0 ? t[0] : t[1], e > 0 ? t[1] : t[0], t[2], [0, 0, 3, 0, 3, 1], tint, s); }
      }
    } else {
      this.pitched(s, h, s.w + 0.8, s.d + 0.8, s.d * 0.13, 0xaab2b4, false, tint, 'corrugated');
      for (let i = 0; i < 3; i++) { const [x, z] = toWorld(s, s.w * (-0.3 + i * 0.3), 0); this.sink.tube('metal', x, h + s.d * 0.12, z, 0.5, 0.5, 1.2, 10, 0x8f9698); }
    }
    const doors = Math.max(1, Math.floor(s.w / 9));
    for (let i = 0; i < doors; i++) {
      const lx = -s.w / 2 + (s.w * (i + 0.5)) / doors;
      this.box(this.sink, 'corrugated', s, lx, 2.3, s.d / 2 + 0.06, 4.6, 4.5, 0.14, rng.pick([0x2f5d7a, 0xa33a2a, 0x5a6a5a, 0xc9a13a]), 0.5);
      this.box(this.detail, 'painted', s, lx, 4.75, s.d / 2 + 0.7, 5.4, 0.14, 1.5, 0x4c5254, 1, { bottom: true });
      const [x, z] = toWorld(s, lx, s.d / 2 + 3); this.lamps.push({ x, z, r: 9, color: '255,214,160', power: 0.5 });
    }
    for (let i = 0; i < s.w / 12; i++) this.box(this.detail, 'painted', s, -s.w / 2 + 6 + i * 12, h * 0.45, s.d / 2 + 0.1, 0.16, h * 0.9, 0.16, 0x7e8789);
  }

  /** Stack of shipping containers. */
  containers(x: number, z: number, rot: number, rng: Rng, high: number) {
    for (let i = 0; i < high; i++) this.sink.box('corrugated', x, 1.3 + i * 2.6, z, 6.06, 2.58, 2.44, rot, rng.pick([0xa33a2a, 0x2f5d7a, 0xc98f2a, 0x3f6a4a, 0x8a8f92, 0x7a3a5a]), 0.8);
    this.physics.addBox(x, high * 1.3, z, 3.03, high * 1.3, 1.22, rot);
  }
}
