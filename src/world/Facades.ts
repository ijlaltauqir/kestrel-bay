import * as THREE from 'three';
import { Rng, clamp, fbm } from '../core/math';
import { canvas, normalFrom, heightOf, texture } from './Textures';
import { patchWorld, std } from './Materials';

export type FacadeStyle = 'glass' | 'ribbon' | 'grid' | 'brick' | 'stoneF' | 'stucco' | 'panel';
/** One texture tile covers this many metres: 4 bays by 4 floors. */
export const BAY = 3.4, FLOOR = 3.5;
const N = 1024, C = N / 4;

type Ctx = CanvasRenderingContext2D;
/** Paints colour, height, roughness and night-time glow of a facade tile in step. */
class FacadePainter {
  readonly col: Ctx; readonly hgt: Ctx; readonly rgh: Ctx; readonly glow: Ctx;
  private readonly cs: [HTMLCanvasElement, Ctx][];
  constructor() {
    this.cs = [canvas(N), canvas(N / 2), canvas(N / 2), canvas(N / 2)];
    [this.col, this.hgt, this.rgh, this.glow] = this.cs.map((c) => c[1]);
    for (const g of [this.hgt, this.rgh, this.glow]) g.scale(0.5, 0.5);
    this.glow.fillStyle = '#000'; this.glow.fillRect(0, 0, N, N);
  }
  /** height and rough are 0..255. */
  rect(x: number, y: number, w: number, h: number, color: string, height?: number, rough?: number) {
    this.col.fillStyle = color; this.col.fillRect(x, y, w, h);
    if (height !== undefined) { this.hgt.fillStyle = `rgb(${height},${height},${height})`; this.hgt.fillRect(x, y, w, h); }
    if (rough !== undefined) { this.rgh.fillStyle = `rgb(${rough},${rough},${rough})`; this.rgh.fillRect(x, y, w, h); }
  }
  /** Weathering: soft blotches and streaks running down from ledges. */
  grime(rng: Rng, amount: number) {
    const g = this.col;
    for (let i = 0; i < 260; i++) {
      const x = rng.range(0, N), y = rng.range(0, N), h = rng.range(40, 190), w = rng.range(2, 14);
      const l = g.createLinearGradient(0, y, 0, y + h); l.addColorStop(0, `rgba(30,26,20,${amount * rng.range(0.3, 1)})`); l.addColorStop(1, 'rgba(30,26,20,0)');
      g.fillStyle = l; g.fillRect(x, y, w, h);
    }
  }
  window(rng: Rng, x: number, y: number, w: number, h: number, o: { frame: string; fw: number; mullions: number; transom?: number; lit: number; office?: boolean; deep?: number }) {
    this.rect(x - o.fw, y - o.fw, w + o.fw * 2, h + o.fw * 2, o.frame, o.deep ?? 90, 130);
    const g = this.col, sky = g.createLinearGradient(0, y, 0, y + h), k = rng.range(0.8, 1.2);
    const tone = (r: number, gg: number, b: number) => `rgb(${r * k},${gg * k},${b * k})`;
    sky.addColorStop(0, tone(66, 82, 95)); sky.addColorStop(0.55, tone(34, 44, 53)); sky.addColorStop(1, tone(22, 28, 34));
    g.fillStyle = sky; g.fillRect(x, y, w, h);
    this.hgt.fillStyle = 'rgb(38,38,38)'; this.hgt.fillRect(x, y, w, h);
    this.rgh.fillStyle = 'rgb(16,16,16)'; this.rgh.fillRect(x, y, w, h);
    const lit = rng.chance(o.lit), warm = o.office ? rng.pick(['255,238,205', '232,240,255', '255,228,178']) : rng.pick(['255,196,120', '255,214,150', '255,180,96', '240,226,200']);
    if (lit) {
      const e = this.glow, l = e.createLinearGradient(0, y, 0, y + h), s = rng.range(0.45, 1);
      l.addColorStop(0, `rgba(${warm},${s})`); l.addColorStop(1, `rgba(${warm},${s * 0.5})`);
      e.fillStyle = l; e.fillRect(x, y, w, h);
      // Furniture and people as soft silhouettes.
      e.fillStyle = 'rgba(0,0,0,0.5)';
      for (let i = 0; i < 3; i++) if (rng.chance(0.6)) { const bw = rng.range(0.1, 0.35) * w, bh = rng.range(0.12, 0.42) * h; e.fillRect(x + rng.range(0, w - bw), y + h - bh, bw, bh); }
    }
    // Blinds or curtains.
    if (rng.chance(o.office ? 0.4 : 0.6)) {
      const c = o.office ? '196,196,188' : rng.pick(['206,196,178', '180,176,172', '158,140,122']);
      if (o.office || rng.chance(0.5)) {
        const bh = h * rng.range(0.15, 0.75); g.fillStyle = `rgba(${c},0.62)`; g.fillRect(x, y, w, bh);
        this.glow.fillStyle = 'rgba(0,0,0,0.35)'; this.glow.fillRect(x, y, w, bh);
      } else { g.fillStyle = `rgba(${c},0.6)`; g.fillRect(x, y, w * 0.22, h); g.fillRect(x + w * 0.78, y, w * 0.22, h); }
    }
    for (let i = 1; i <= o.mullions; i++) this.rect(x + (w * i) / (o.mullions + 1) - o.fw * 0.35, y, o.fw * 0.7, h, o.frame, 85, 130), this.dark(x + (w * i) / (o.mullions + 1) - o.fw * 0.35, y, o.fw * 0.7, h);
    if (o.transom) { this.rect(x, y + h * o.transom, w, o.fw * 0.7, o.frame, 85, 130); this.dark(x, y + h * o.transom, w, o.fw * 0.7); }
    // Shade under the head of the reveal.
    const s = g.createLinearGradient(0, y, 0, y + h * 0.16); s.addColorStop(0, 'rgba(0,0,0,0.5)'); s.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = s; g.fillRect(x, y, w, h * 0.16);
  }
  private dark(x: number, y: number, w: number, h: number) { this.glow.fillStyle = '#000'; this.glow.fillRect(x, y, w, h); }

  material(opts: { metal?: number; bump?: number; glow?: number } = {}) {
    const [col, hgt, rgh, glow] = this.cs.map((c) => c[0]);
    const m = std({
      map: texture(col), normalMap: normalFrom(heightOf(hgt), N / 2, opts.bump ?? 2.2), roughnessMap: texture(rgh, false), emissiveMap: texture(glow),
      emissive: 0xffffff, emissiveIntensity: 0, metalness: opts.metal ?? 0.05, envMapIntensity: 1.25,
    });
    m.userData.night = opts.glow ?? 1.5;
    return patchWorld(m);
  }
}

function speckle(p: FacadePainter, rng: Rng, n: number, a: number) {
  for (let i = 0; i < n; i++) { const v = rng.chance(0.5) ? 255 : 0; p.col.fillStyle = `rgba(${v},${v},${v},${rng.next() * a})`; p.col.fillRect(rng.range(0, N), rng.range(0, N), rng.range(1, 4), rng.range(1, 4)); }
}
function bricks(p: FacadePainter, rng: Rng) {
  p.rect(0, 0, N, N, '#8f867a', 110, 235);
  const rows = 64, bh = N / rows, cols = 16, bw = N / cols;
  for (let r = 0; r < rows; r++) for (let c = -1; c < cols; c++) {
    const x = c * bw + (r % 2) * bw * 0.5, k = rng.range(0.78, 1.12), v = [206 * k, 196 * k, 188 * k];
    p.col.fillStyle = `rgb(${v})`; p.col.fillRect(x + 1.5, r * bh + 1.5, bw - 3, bh - 3);
    p.hgt.fillStyle = 'rgb(150,150,150)'; p.hgt.fillRect(x + 1.5, r * bh + 1.5, bw - 3, bh - 3);
  }
}

const RECIPES: Record<FacadeStyle, () => THREE.Material> = {
  glass: () => {
    const p = new FacadePainter(), r = new Rng(101);
    p.rect(0, 0, N, N, '#39434b', 60, 60);
    for (let f = 0; f < 4; f++) {
      p.rect(0, f * C, N, C * 0.2, '#4b5760', 90, 90);
      for (let b = 0; b < 8; b++) p.window(r, b * C / 2 + 5, f * C + C * 0.2, C / 2 - 10, C * 0.8, { frame: '#8c979e', fw: 4, mullions: 0, lit: 0.36, office: true, deep: 110 });
    }
    return p.material({ metal: 0.35, bump: 1.4, glow: 1.25 });
  },
  ribbon: () => {
    const p = new FacadePainter(), r = new Rng(102);
    p.rect(0, 0, N, N, '#cfcabf', 170, 215); speckle(p, r, 5000, 0.07);
    for (let f = 0; f < 4; f++) {
      p.rect(0, f * C + C * 0.98, N, 5, '#9d988d', 110);
      for (let b = 0; b < 4; b++) p.window(r, b * C + 4, f * C + C * 0.3, C - 8, C * 0.46, { frame: '#5a6166', fw: 4, mullions: 2, lit: 0.42, office: true, deep: 80 });
    }
    p.grime(r, 0.12);
    return p.material({ bump: 2.4 });
  },
  grid: () => {
    const p = new FacadePainter(), r = new Rng(103);
    p.rect(0, 0, N, N, '#d3cdc0', 200, 215); speckle(p, r, 6000, 0.08);
    for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
      p.rect(b * C + 26, f * C + 34, C - 52, C - 52, '#8d877b', 110, 220);
      p.window(r, b * C + 40, f * C + 52, C - 80, C - 88, { frame: '#3f4346', fw: 6, mullions: 1, lit: 0.36, office: true, deep: 70 });
    }
    p.grime(r, 0.16);
    return p.material({ bump: 3 });
  },
  brick: () => {
    const p = new FacadePainter(), r = new Rng(104);
    bricks(p, r);
    for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
      const x = b * C + C * 0.27, y = f * C + C * 0.22, w = C * 0.46, h = C * 0.58;
      p.rect(x - 14, y - 26, w + 28, 22, '#d9d2c2', 220, 210); p.rect(x - 16, y + h + 5, w + 32, 13, '#d9d2c2', 235, 210);
      p.window(r, x, y, w, h, { frame: '#e6e2d8', fw: 7, mullions: 1, transom: 0.48, lit: 0.4, deep: 95 });
    }
    p.grime(r, 0.14);
    return p.material({ bump: 2.2, glow: 1.7 });
  },
  stoneF: () => {
    const p = new FacadePainter(), r = new Rng(105);
    p.rect(0, 0, N, N, '#cfc4ad', 180, 210); speckle(p, r, 6000, 0.07);
    for (let y = 0; y < N; y += 64) p.rect(0, y, N, 3, '#a39880', 120);
    for (let b = 0; b < 4; b++) { p.rect(b * C - 20, 0, 40, N, '#d8cdb6', 230, 205); p.rect(b * C - 21, 0, 2, N, '#8d836d', 120); p.rect(b * C + 20, 0, 2, N, '#8d836d', 120); }
    p.rect(N - 20, 0, 20, N, '#d8cdb6', 230, 205);
    for (let f = 0; f < 4; f++) {
      for (let b = 0; b < 4; b++) {
        const x = b * C + 58, y = f * C + 44, w = C - 116, h = C - 84;
        p.rect(x - 14, y - 16, w + 28, h + 30, '#dbd1bb', 215, 205);
        p.window(r, x, y, w, h, { frame: '#4d4536', fw: 5, mullions: 1, transom: 0.28, lit: 0.36, deep: 80 });
      }
      p.rect(0, f * C, N, 13, '#dfd5bf', 245, 200); p.rect(0, f * C + 13, N, 4, '#8d836d', 110);
    }
    p.grime(r, 0.15);
    return p.material({ bump: 2.8, glow: 1.6 });
  },
  stucco: () => {
    const p = new FacadePainter(), r = new Rng(106);
    p.rect(0, 0, N, N, '#ded8cb', 180, 230); speckle(p, r, 9000, 0.07);
    for (let f = 0; f < 4; f++) {
      p.rect(0, f * C, N, 8, '#c4bdae', 200);
      for (let b = 0; b < 4; b++) {
        const door = b % 2 === 0, x = b * C + (door ? 62 : 70), w = door ? 132 : 116, y = f * C + (door ? 46 : 58), h = door ? 198 : 118;
        p.window(r, x, y, w, h, { frame: '#f0ede5', fw: 8, mullions: 1, lit: 0.42, deep: 110 });
        if (!door && r.chance(0.7)) for (const s of [x - 34, x + w + 10]) { p.rect(s, y - 4, 24, h + 8, '#6d7f78', 200, 200); for (let k = 0; k < h; k += 9) p.rect(s + 3, y + k, 18, 2, '#56665f', 150); }
      }
    }
    p.grime(r, 0.12);
    return p.material({ bump: 2, glow: 1.8 });
  },
  panel: () => {
    const p = new FacadePainter(), r = new Rng(107);
    p.rect(0, 0, N, N, '#c5c9c9', 170, 120);
    for (let x = 0; x < N; x += C / 2) p.rect(x, 0, 4, N, '#6e7577', 60);
    for (let f = 0; f < 4; f++) {
      p.rect(0, f * C, N, 4, '#6e7577', 60);
      for (let b = 0; b < 4; b++) {
        const off = (f % 2) * 0.5 * C * 0.5;
        p.window(r, b * C + 14 + off, f * C + 30, C * 0.42, C - 52, { frame: '#2e3335', fw: 5, mullions: 0, transom: 0.7, lit: 0.4, office: true, deep: 70 });
        if (r.chance(0.35)) p.rect(b * C + C * 0.5 + 6 + off * 0.2, f * C + 30, 10, C - 52, '#d58a3a', 220, 140);
      }
    }
    return p.material({ metal: 0.15, bump: 2 });
  },
};

export const SHOP_NAMES = ['Marlow Books', 'Café Lune', 'North & Pine', 'Sable Records', 'Tilda’s Bakery', 'Copper Kettle', 'Harbour Cycles', 'Juniper Florist', 'Volta Electric', 'Saffron House', 'Pacific Noodle', 'Orchard Grocer', 'Field & Thread', 'Bluebird Diner', 'Kite Pharmacy', 'Lantern Cinema'];

/** Street-level shop windows: four fronts per tile, 5 m wide and 4.2 m high each. */
function shopfronts() {
  const p = new FacadePainter(), r = new Rng(120), H = N;
  p.rect(0, 0, N, N, '#3a3d40', 160, 170);
  const frames = ['#23282b', '#5c3a26', '#1f3a33', '#d8d2c4'];
  for (let i = 0; i < 4; i++) {
    const x = i * C, f = frames[i];
    p.rect(x, 0, C, H, f, 170, 150); p.rect(x, 0, 10, H, '#8a857a', 220, 200); p.rect(x + C - 10, 0, 10, H, '#8a857a', 220, 200);
    const door = i % 2 ? x + 20 : x + C - 88, wx = i % 2 ? x + 98 : x + 20, ww = C - 118;
    const pane = (px: number, py: number, pw: number, ph: number) => {
      const g = p.col, l = g.createLinearGradient(0, py, 0, py + ph); l.addColorStop(0, '#5a6468'); l.addColorStop(0.5, '#3c3f3f'); l.addColorStop(1, '#24211e'); g.fillStyle = l; g.fillRect(px, py, pw, ph);
      p.hgt.fillStyle = 'rgb(60,60,60)'; p.hgt.fillRect(px, py, pw, ph); p.rgh.fillStyle = 'rgb(14,14,14)'; p.rgh.fillRect(px, py, pw, ph);
      const e = p.glow.createLinearGradient(0, py, 0, py + ph); e.addColorStop(0, 'rgb(255,226,176)'); e.addColorStop(1, 'rgb(150,112,70)'); p.glow.fillStyle = e; p.glow.fillRect(px, py, pw, ph);
    };
    pane(wx, H * 0.33, ww, H * 0.55); pane(door, H * 0.33, 66, H * 0.64);
    // Goods on shelves.
    for (let k = 0; k < 26; k++) {
      const s = r.range(10, 26), gx = wx + r.range(4, ww - 30), gy = H * r.pick([0.6, 0.72, 0.86]) - s * 2, c = `hsl(${r.int(0, 360)},${r.int(20, 60)}%,${r.int(35, 65)}%)`;
      p.col.fillStyle = c; p.col.fillRect(gx, gy, s, s * 2); p.glow.fillStyle = c; p.glow.globalAlpha = 0.6; p.glow.fillRect(gx, gy, s, s * 2); p.glow.globalAlpha = 1;
    }
    for (const y of [0.6, 0.72]) { p.col.fillStyle = '#6b5a45'; p.col.fillRect(wx, H * y, ww, 6); }
    p.rect(wx + ww / 2 - 2, H * 0.33, 4, H * 0.55, f, 150); p.rect(door + 56, H * 0.62, 5, 90, '#c9c4b8', 200);
    p.rect(wx, H * 0.88, ww, H * 0.12, f, 190, 160);
    p.rect(x + 8, H * 0.06, C - 16, H * 0.2, f, 225, 140);
  }
  const m = p.material({ bump: 1.8, glow: 0.85 });
  m.userData.day = 0.22;
  return m;
}

/** Shop name boards, 4 columns by 4 rows. */
function signBoards() {
  const [c, g] = canvas(2048, 1024), [e, h] = canvas(1024, 512);
  const colors = ['#1d3b34', '#7b2d26', '#22303f', '#26221f', '#8a5a1f', '#5c2f1b', '#15465c', '#4b2b4d', '#101418', '#9a4a12', '#8e1c22', '#3f5a22', '#d9d0bd', '#1f4f8a', '#1a6a55', '#16161c'];
  const fonts = ['700 84px Georgia, serif', 'italic 600 92px Georgia, serif', '700 82px Arial, sans-serif', '900 80px "Arial Narrow", Arial, sans-serif'];
  h.scale(0.5, 0.5); h.fillStyle = '#000'; h.fillRect(0, 0, 2048, 1024);
  SHOP_NAMES.forEach((n, i) => {
    const x = (i % 4) * 512, y = Math.floor(i / 4) * 256, light = i === 12;
    g.fillStyle = colors[i]; g.fillRect(x, y, 512, 256); g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 6; g.strokeRect(x + 12, y + 40, 488, 176);
    for (const [k, fill] of [[g, light ? '#2b2620' : '#f4eddc'], [h, light ? '#5a4a30' : '#ffe9c0']] as const) {
      k.font = fonts[i % 4]; k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillStyle = fill; k.fillText(n, x + 256, y + 130, 450);
    }
  });
  const m = std({ map: texture(c, true, false), emissiveMap: texture(e, true, false), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 });
  m.userData.night = 2.2;
  return patchWorld(m);
}

/** Ribbed metal cladding for sheds and containers. */
function corrugated() {
  const n = 512, [c, g] = canvas(n), [h, k] = canvas(n), rng = new Rng(31);
  g.fillStyle = '#d2d4d2'; g.fillRect(0, 0, n, n);
  for (let x = 0; x < n; x++) { const v = 128 + 110 * Math.sin((x / n) * Math.PI * 2 * 16); k.fillStyle = `rgb(${v},${v},${v})`; k.fillRect(x, 0, 1, n); g.fillStyle = `rgba(0,0,0,${0.16 * (1 - v / 255)})`; g.fillRect(x, 0, 1, n); }
  for (let i = 0; i < 90; i++) { const x = rng.range(0, n), y = rng.range(0, n), l = rng.range(30, 200), q = g.createLinearGradient(0, y, 0, y + l); q.addColorStop(0, `rgba(110,62,30,${rng.range(0.05, 0.28)})`); q.addColorStop(1, 'rgba(110,62,30,0)'); g.fillStyle = q; g.fillRect(x, y, rng.range(2, 8), l); }
  return patchWorld(std({ map: texture(c), normalMap: normalFrom(heightOf(h), n, 1.6), roughness: 0.55, metalness: 0.3 }));
}
function siding() {
  const n = 512, [c, g] = canvas(n), [h, k] = canvas(n), rng = new Rng(33);
  for (let i = 0; i < 16; i++) {
    const y = (i * n) / 16, v = 232 + rng.range(-8, 8), l = k.createLinearGradient(0, y, 0, y + n / 16); l.addColorStop(0, '#666'); l.addColorStop(1, '#fff'); k.fillStyle = l; k.fillRect(0, y, n, n / 16);
    g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, y, n, n / 16); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, y, n, 3);
  }
  return patchWorld(std({ map: texture(c), normalMap: normalFrom(heightOf(h), n, 1.1), roughness: 0.85 }));
}
function shingles() {
  const n = 512, [c, g] = canvas(n), rng = new Rng(35);
  g.fillStyle = '#7d7d7d'; g.fillRect(0, 0, n, n);
  for (let r = 0; r < 16; r++) for (let i = -1; i < 12; i++) { const v = rng.range(120, 188); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(i * 42.7 + (r % 2) * 21, r * 32, 41, 30); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(i * 42.7 + (r % 2) * 21, r * 32 + 28, 42, 4); }
  return patchWorld(std({ map: texture(c), normalMap: normalFrom(heightOf(c), n, 1), roughness: 0.95 }));
}
/** House windows and doors: 4 across. */
function houseOpenings() {
  const p = new FacadePainter(), r = new Rng(40);
  p.rect(0, 0, N, N, '#f3f0e8', 180, 160);
  for (let f = 0; f < 2; f++) for (let i = 0; i < 4; i++) p.window(r, i * C + 18, f * C * 2 + 18, C - 36, C * 2 - 36, { frame: '#f6f3ec', fw: 10, mullions: 1, transom: 0.5, lit: f === 0 ? 0.9 : 0.35, deep: 110 });
  return p.material({ bump: 2, glow: 1.7 });
}
function gravelRoof() {
  const n = 512, [c, g] = canvas(n), img = g.createImageData(n, n), rng = new Rng(50);
  for (let i = 0; i < n * n; i++) { const x = (i % n) / n, y = Math.floor(i / n) / n, k = clamp(120 + (fbm(x * 6, y * 6, 4, 6) - 0.5) * 70 + rng.range(-22, 22), 0, 255); img.data.set([k, k * 0.98, k * 0.94, 255], i * 4); }
  g.putImageData(img, 0, 0);
  return patchWorld(std({ map: texture(c), roughness: 1 }));
}

export const FACADE_RECIPES: Record<string, () => THREE.Material> = {
  ...RECIPES, shop: shopfronts, sign: signBoards, corrugated, siding, shingles, opening: houseOpenings, roof: gravelRoof,
};
