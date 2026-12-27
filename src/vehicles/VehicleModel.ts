import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, lerp, smoothstep } from '../core/math';
import { canvas, texture } from '../world/Textures';
import type { BodyShape, BodyStyle } from './VehicleSpecs';

/** Vertical bands of the body texture: swatches, body side, side glass, bonnet and roof. */
const V = { side0: 0.1, side1: 0.46, glass1: 0.64 };
const SW = { black: [0.02, 0.05], grille: [0.1, 0.0, 0.3, 0.09], plate: [0.32, 0.01, 0.42, 0.08], chrome: [0.47, 0.05] };

export interface BodyParts {
  body: THREE.BufferGeometry;
  head: THREE.BufferGeometry; tail: THREE.BufferGeometry; turnL: THREE.BufferGeometry; turnR: THREE.BufferGeometry;
}
type Pt = [number, number, number];

const curve = (pts: [number, number][], x: number) => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const t = (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
      return lerp(pts[i - 1][1], pts[i][1], t);
    }
  }
  return pts[pts.length - 1][1];
};

/**
 * Lofts a car body from its proportions. Each cross-section runs from the sill, up the door,
 * over the shoulder, up the side glass and across the roof; wheel arches are cut by lifting the sill.
 */
class BodyLoft {
  readonly sv: number[] = [];
  readonly uF: number; readonly uR: number; readonly archR: number;
  private readonly sideN: number; private readonly glassN: number; private readonly topN: number;
  constructor(readonly b: BodyShape, readonly style: BodyStyle, readonly fine: boolean) {
    this.sideN = fine ? 11 : 6; this.glassN = fine ? 5 : 3; this.topN = fine ? 9 : 4;
    this.uF = 0.5 - b.wheelbase / 2 / b.length - (this.frontBias()); this.uR = this.uF + b.wheelbase / b.length;
    this.archR = b.wheelRadius + 0.05;
    this.sv.push(V.side0);
    for (let i = 0; i <= this.sideN; i++) this.sv.push(lerp(V.side0, V.side1 - 0.012, i / this.sideN));
    for (let i = 0; i <= this.glassN; i++) this.sv.push(lerp(V.side1, V.glass1 - 0.01, i / this.glassN));
    for (let i = 0; i <= this.topN; i++) this.sv.push(lerp(V.glass1, 1, i / this.topN));
  }
  /** Physics puts the wheels symmetrically about the body centre, so the overhangs match too. */
  private frontBias() { return 0; }
  z(u: number) { return this.b.length * (0.5 - u); }

  private halfWidth(u: number) {
    const b = this.b, n = clamp(1 - u / 0.2, 0, 1), t = clamp(1 - (1 - u) / 0.17, 0, 1);
    return (b.width / 2) * (1 - b.round * 0.2 * n ** 2.2 - b.round * 0.16 * t ** 2.2);
  }
  /** 0 in the middle of the car, 1 at the very tip of the nose or tail. */
  private tip(u: number) { return Math.max(clamp(1 - u / 0.03, 0, 1), clamp(1 - (1 - u) / 0.022, 0, 1)); }
  private belt(u: number) {
    const b = this.b;
    return curve([[0, b.noseY - 0.09], [b.hoodEnd * 0.5, lerp(b.noseY, b.beltY, 0.55) - 0.03], [b.hoodEnd, b.beltY - 0.03], [b.roofEnd, b.beltY + 0.02], [b.tailStart, Math.min(b.tailY, b.beltY + 0.07) - 0.03], [1, Math.min(b.tailY, b.beltY + 0.07) - 0.07]], u);
  }
  private topLine(u: number) {
    const b = this.b, soft = 0.018;
    const pts: [number, number][] = [[0, b.noseY], [b.hoodEnd * 0.55, lerp(b.noseY, b.cowlY, 0.72)], [b.hoodEnd, b.cowlY], [b.roofStart, b.height - 0.03], [(b.roofStart + b.roofEnd) / 2, b.height], [b.roofEnd, b.height - 0.045], [b.tailStart, b.tailY], [1, b.tailY - 0.03]];
    return (curve(pts, u - soft) + curve(pts, u) * 2 + curve(pts, u + soft)) / 4;
  }
  private roofHalf(u: number) {
    const b = this.b, open = smoothstep(b.hoodEnd - 0.03, b.roofStart, u) * (1 - smoothstep(b.roofEnd, b.tailStart + 0.02, u) * (b.tailStart > 0.93 ? 0.1 : 1));
    return this.halfWidth(u) * lerp(0.8, b.tumblehome, open);
  }
  private sill(u: number) {
    const b = this.b, lift = 0.07 * clamp(1 - u / 0.1, 0, 1) + 0.12 * clamp(1 - (1 - u) / 0.1, 0, 1) ** 1.5;
    let y = b.clearance + lift;
    for (const c of [this.uF, this.uR]) {
      const dz = Math.abs(u - c) * b.length;
      if (dz < this.archR) y = Math.max(y, b.wheelRadius + Math.sqrt(this.archR ** 2 - dz ** 2) * 1.02);
    }
    return y;
  }

  /** Half cross-section on the +x side. */
  section(u: number): Pt[] {
    const b = this.b, z = this.z(u), hw = this.halfWidth(u), e = this.tip(u), round = 1 - 0.13 * (1 - Math.sqrt(1 - e * e));
    const w = hw * round, y0 = this.sill(u) + 0.05 * e * e, yb = this.belt(u) - 0.035 * e * e, top = this.topLine(u) - 0.04 * e * e;
    const near = (c: number) => ((u - c) * b.length) / (b.wheelRadius * 1.25);
    const flare = Math.exp(-(near(this.uF) ** 2)) + Math.exp(-(near(this.uR) ** 2));
    const out: Pt[] = [[w * 0.8, y0 + 0.01, z]];
    for (let i = 0; i <= this.sideN; i++) {
      const t = i / this.sideN, y = lerp(y0, yb, t), level = clamp((y - b.clearance) / (yb - b.clearance), 0, 1);
      const bulge = 0.915 + 0.07 * Math.sin(Math.min(level / 0.66, 1) * Math.PI / 2) - 0.035 * clamp((level - 0.66) / 0.34, 0, 1) ** 1.3;
      const waist = -0.012 * Math.exp(-(((level - 0.42) / 0.12) ** 2)) * (1 - Math.min(1, flare));
      out.push([w * (bulge + waist + 0.022 * flare * Math.sin(level * Math.PI)), y, z]);
    }
    const rw = Math.min(this.roofHalf(u) * round, w * 0.9), crown = lerp(0.05, 0.035, clamp((top - b.beltY) / 0.4, 0, 1)) + (this.style === 'sports' ? 0.01 : 0);
    const edge = Math.max(top - crown, yb + 0.012);
    for (let i = 0; i <= this.glassN; i++) {
      const t = i / this.glassN, k = Math.pow(t, 0.92);
      out.push([lerp(w * 0.915, rw, k) + 0.022 * Math.sin(t * Math.PI) * smoothstep(0.1, 0.4, top - yb), lerp(yb + 0.016, edge, t), z]);
    }
    for (let i = 0; i <= this.topN; i++) {
      const t = i / this.topN, x = rw * (1 - t) * (i === 0 ? 0.985 : 1);
      out.push([x, edge + (top - edge) * Math.sin(Math.min(1, t * 1.25 + 0.12) * Math.PI / 2), z]);
    }
    return out;
  }

  stations(): number[] {
    const b = this.b, n = this.fine ? 58 : 20, set: number[] = [];
    for (let i = 0; i <= n; i++) set.push(i / n);
    for (const c of [this.uF, this.uR]) {
      const k = this.fine ? 22 : 10, r = this.archR / b.length;
      for (let i = 0; i <= k; i++) set.push(c - Math.cos((i / k) * Math.PI) * r);
      set.push(c - r * 1.012, c + r * 1.012);
    }
    for (const k of [0.002, 0.006, 0.012, 0.02, 0.03]) { set.push(k); set.push(1 - k * 0.75); }
    for (const k of [b.hoodEnd, b.roofStart, b.roofEnd, b.tailStart]) set.push(k - 0.004, k + 0.004);
    set.sort((x, y) => x - y);
    return set.filter((x, i) => x >= 0 && x <= 1 && (i === 0 || x - set[i - 1] > 0.0012));
  }

  /** Whole shell. Group 1 is the greenhouse, hidden from the driver's seat. */
  shell(): THREE.BufferGeometry {
    const us = this.stations(), rows = us.map((u) => this.section(u)), m = this.sv.length;
    const pos: number[] = [], uv: number[] = [], low: number[] = [], cabin: number[] = [];
    for (const side of [1, -1]) rows.forEach((r, i) => r.forEach((p, k) => { pos.push(p[0] * side, p[1], p[2]); uv.push(us[i], this.sv[k]); }));
    const nR = rows.length * m, shoulder = this.sideN + 2, b = this.b;
    for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < m - 1; k++) {
      const a = i * m + k, c = a + m, mid = (us[i] + us[i + 1]) / 2;
      const list = k >= shoulder && mid > b.hoodEnd && mid < b.tailStart ? cabin : low;
      list.push(a, c, a + 1, a + 1, c, c + 1);
      const q = a + nR, d = c + nR;
      list.push(q, q + 1, d, q + 1, d + 1, d);
    }
    // Flat nose and tail panels.
    for (const [i, dir] of [[0, 1], [rows.length - 1, -1]] as const) {
      const start = pos.length / 3;
      rows[i].forEach((p, k) => { for (const s of [1, -1]) { pos.push(p[0] * s, p[1], p[2]); uv.push(us[i], clamp(this.sv[k], 0.2, 0.4)); } });
      for (let k = 0; k < m - 1; k++) {
        const a = start + k * 2;
        if (dir > 0) low.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else low.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex([...low, ...cabin]);
    g.computeVertexNormals();
    // Weld the lighting across the centre line.
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < rows.length; i++) for (const o of [0, nR]) { const k = o + i * m + m - 1; tmp.set(0, n.getY(k), n.getZ(k)).normalize(); n.setXYZ(k, 0, tmp.y, tmp.z); }
    g.addGroup(0, low.length, 0); g.addGroup(low.length, cabin.length, 1);
    return g;
  }

  private point(u: number, v: number): Pt {
    const s = this.section(u);
    for (let i = 1; i < s.length; i++) if (v <= this.sv[i]) {
      const t = (v - this.sv[i - 1]) / (this.sv[i] - this.sv[i - 1] || 1);
      return [lerp(s[i - 1][0], s[i][0], t), lerp(s[i - 1][1], s[i][1], t), s[i][2]];
    }
    return s[s.length - 1];
  }
  /** A piece of the body surface lifted slightly outwards, for lamps that follow the bodywork. */
  patch(u0: number, u1: number, v0: number, v1: number, side: 1 | -1, lift = 0.008): THREE.BufferGeometry {
    const nu = this.fine ? 8 : 3, nv = this.fine ? 5 : 2, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const p = this.point(lerp(u0, u1, i / nu), lerp(v0, v1, j / nv)), rim = i === 0 || i === nu || j === 0 || j === nv ? 0 : 1;
      const l = lift * (0.6 + 0.4 * rim);
      pos.push((p[0] + l) * side, p[1] + l * 0.35, p[2] + (u0 < 0.5 ? l : -l) * 0.6); uv.push(i / nu, j / nv);
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j, c = a + nv + 1;
      if (side > 0) idx.push(a, c, a + 1, a + 1, c, c + 1); else idx.push(a, a + 1, c, a + 1, c + 1, c);
    }
    return geo(pos, uv, idx);
  }
}
const tmp = new THREE.Vector3();
function geo(pos: number[], uv: number[], idx: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Box or plate whose UVs all point at one swatch of the body texture. */
function swatch(g: THREE.BufferGeometry, s: number[]): THREE.BufferGeometry {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    if (s.length === 2) uv.setXY(i, s[0], s[1]);
    else uv.setXY(i, lerp(s[0], s[2], uv.getX(i)), lerp(s[1], s[3], uv.getY(i)));
  }
  return g;
}
const boxAt = (w: number, h: number, d: number, x: number, y: number, z: number, s: number[], rx = 0, ry = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z);
  return swatch(g, s);
};

export function buildBody(b: BodyShape, style: BodyStyle, fine: boolean): BodyParts {
  const loft = new BodyLoft(b, style, fine), shell = loft.shell(), L = b.length / 2, w = b.width / 2, nose = b.noseY, tail = Math.min(b.tailY, b.beltY + 0.07);
  const tall = style === 'suv' || style === 'van', fw = w * (1 - b.round * 0.2) * 0.87, rw = w * (1 - b.round * 0.16) * 0.87;
  const trims: THREE.BufferGeometry[] = [];
  const inner = b.track - b.wheelWidth - 0.06;
  // Dark core stops light leaking through the wheel arches; floor pan and sills below.
  const coreTop = Math.min(b.noseY, b.tailY) - 0.2, cabinTop = b.beltY - 0.14, midLen = b.length * (b.roofEnd - b.hoodEnd);
  trims.push(boxAt(inner, coreTop - b.clearance, b.length * 0.9, 0, (coreTop + b.clearance) / 2, 0, SW.black));
  trims.push(boxAt(inner, cabinTop - b.clearance, midLen, 0, (cabinTop + b.clearance) / 2, b.length * (0.5 - (b.hoodEnd + b.roofEnd) / 2) - 0.1, SW.black));
  trims.push(boxAt(b.width * 0.9, 0.09, b.wheelbase - b.wheelRadius * 2 - 0.16, 0, b.clearance + 0.03, 0, SW.black));
  // Nose: grille, lower intake, splitter, plate.
  const gh = tall ? 0.22 : style === 'sports' ? 0.1 : 0.15, gy = nose - (tall ? 0.24 : 0.17);
  if (style !== 'sports') trims.push(boxAt(fw * 1.06, gh, 0.02, 0, gy, L + 0.004, SW.grille));
  trims.push(boxAt(fw * (style === 'sports' ? 1.62 : 1.35), style === 'sports' ? 0.15 : 0.12, 0.024, 0, b.clearance + 0.19, L + 0.003, SW.grille));
  trims.push(boxAt(fw * 1.85, 0.035, 0.16, 0, b.clearance + 0.075, L - 0.05, SW.black));
  trims.push(boxAt(0.44, 0.11, 0.015, 0, b.clearance + 0.3, L + 0.018, SW.plate));
  if (tall || style === 'sedan') trims.push(boxAt(fw * 1.1, 0.018, 0.03, 0, gy + gh / 2 + 0.005, L + 0.008, SW.chrome));
  // Tail: diffuser, plate recess, exhausts.
  trims.push(boxAt(rw * 1.5, 0.15, 0.03, 0, b.clearance + 0.2, -L - 0.003, SW.black));
  const plateY = tail - (tall ? 0.34 : 0.27);
  trims.push(boxAt(0.6, 0.16, 0.012, 0, plateY, -L - 0.002, SW.black), boxAt(0.48, 0.11, 0.02, 0, plateY, -L - 0.006, SW.plate));
  for (const s of [-1, 1]) {
    if (fine) {
      const e = new THREE.CylinderGeometry(0.045, 0.045, 0.14, 14, 1, false); e.rotateX(Math.PI / 2); e.translate(s * rw * 0.6, b.clearance + 0.15, -L - 0.01);
      trims.push(swatch(e, SW.chrome));
    }
    // Door mirrors.
    const mz = loft.z(lerp(b.hoodEnd, b.roofStart, 0.45)), my = b.beltY + 0.09, mirror = new THREE.SphereGeometry(1, fine ? 20 : 6, fine ? 14 : 5);
    // Squared-off housing with a flat back that carries the glass.
    const mp = mirror.getAttribute('position') as THREE.BufferAttribute, sq = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55;
    for (let i = 0; i < mp.count; i++) mp.setXYZ(i, sq(mp.getX(i)) * 0.1, sq(mp.getY(i)) * 0.062, Math.max(sq(mp.getZ(i)), -0.35) * 0.07);
    mirror.computeVertexNormals();
    trims.push(boxAt(0.165, 0.095, 0.004, s * (w + 0.06), my, mz - 0.027, SW.chrome));
     mirror.translate(s * (w + 0.06), my, mz);
    const uv = mirror.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.4, 0.3);
    trims.push(mirror, boxAt(0.12, 0.03, 0.05, s * (w - 0.04), my - 0.05, mz, SW.black));
  }
  if (style === 'sports') {
    trims.push(boxAt(rw * 1.9, 0.022, 0.2, 0, b.tailY + 0.13, -L + 0.17, SW.black, -0.09));
    for (const s of [-1, 1]) trims.push(boxAt(0.03, 0.15, 0.12, s * rw * 0.72, b.tailY + 0.055, -L + 0.18, SW.black));
  }
  if (style === 'suv') for (const s of [-1, 1]) {
    const len = b.length * (b.roofEnd - b.roofStart) * 0.86;
    trims.push(boxAt(0.035, 0.035, len, s * w * 0.66, b.height + 0.045, loft.z((b.roofStart + b.roofEnd) / 2), SW.chrome));
    for (const k of [-0.45, 0, 0.45]) trims.push(boxAt(0.03, 0.07, 0.05, s * w * 0.66, b.height + 0.005, loft.z((b.roofStart + b.roofEnd) / 2) + k * len, SW.black));
  }
  if (tall) for (const s of [-1, 1]) for (const u of [loft.uF, loft.uR]) {
    const ring = new THREE.TorusGeometry(loft.archR + 0.015, 0.03, 5, fine ? 24 : 10, Math.PI); ring.rotateY(Math.PI / 2); ring.translate(s * (w * 0.985), b.wheelRadius, loft.z(u));
    trims.push(swatch(ring, SW.black));
  }
  const cabin = shell.groups[1], lowIdx = Array.from(shell.index!.array as Uint32Array).slice(0, cabin.start), cabIdx = Array.from(shell.index!.array as Uint32Array).slice(cabin.start);
  shell.clearGroups();
  const parts = [shell, ...trims.map((t) => t)], body = mergeGeometries(parts.map(strip))!;
  // Re-order so the cabin faces come last and can be switched off for the cockpit view.
  const all = Array.from(body.index!.array as Uint32Array), rest = all.slice(lowIdx.length + cabIdx.length);
  body.setIndex([...lowIdx, ...rest, ...cabIdx]);
  body.addGroup(0, lowIdx.length + rest.length, 0); body.addGroup(lowIdx.length + rest.length, cabIdx.length, 1);

  // Lamps: a panel on the flat nose plus a patch wrapping round the corner.
  const lampH = style === 'sports' ? 0.075 : 0.115, ly = nose - (style === 'sports' ? 0.16 : 0.15), ty = tail - (tall ? 0.2 : 0.16), th = tall ? 0.22 : 0.1;
  const face = (x: number, y: number, z: number, pw: number, ph: number, d: number) => { const g = new THREE.BoxGeometry(pw, ph, d); g.translate(x, y, z); return strip(g); };
  const bandAt = (u: number, y: number) => { let v = V.side0; for (let k = V.side0; k < V.side1; k += 0.004) { const s = sectionY(loft, u, k); if (s < y) v = k; } return v; };
  const head: THREE.BufferGeometry[] = [], tailG: THREE.BufferGeometry[] = [], turns: Record<string, THREE.BufferGeometry[]> = { L: [], R: [] };
  const hv0 = bandAt(0.03, ly - lampH / 2), hv1 = bandAt(0.03, ly + lampH / 2), tv0 = bandAt(0.985, ty - th / 2), tv1 = bandAt(0.985, ty + th / 2);
  for (const s of [1, -1] as const) {
    head.push(face(s * fw * 0.77, ly, L - 0.002, fw * 0.42, lampH, 0.03), strip(loft.patch(0.002, 0.055, hv0, hv1, s)));
    tailG.push(face(s * rw * 0.76, ty, -L + 0.002, rw * 0.46, th, 0.03), strip(loft.patch(0.955, 0.998, tv0, tv1, s)));
    const t = s > 0 ? turns.L : turns.R;
    t.push(face(s * fw * 0.8, ly - lampH / 2 - 0.022, L + 0.001, fw * 0.34, 0.022, 0.03), strip(loft.patch(0.004, 0.06, Math.max(V.side0 + 0.02, hv0 - 0.025), hv0 - 0.004, s, 0.01)));
    t.push(face(s * rw * 0.76, ty - th / 2 - 0.022, -L - 0.001, rw * 0.44, 0.024, 0.03), strip(loft.patch(0.95, 0.997, tv0 - 0.025, tv0 - 0.004, s, 0.01)));
  }
  if (style === 'sports') tailG.push(face(0, ty + 0.02, -L + 0.001, rw * 1.2, 0.025, 0.03));
  return { body, head: mergeGeometries(head)!, tail: mergeGeometries(tailG)!, turnL: mergeGeometries(turns.L)!, turnR: mergeGeometries(turns.R)! };
}
function sectionY(l: BodyLoft, u: number, v: number) {
  const s = l.section(u);
  for (let i = 1; i < s.length; i++) if (v <= l.sv[i]) return lerp(s[i - 1][1], s[i][1], (v - l.sv[i - 1]) / (l.sv[i] - l.sv[i - 1] || 1));
  return 0;
}
function strip(g: THREE.BufferGeometry) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g.index ? g : (g.setIndex([...Array(g.getAttribute('position').count).keys()]), g);
}

/** Paints glass, shut lines and trim onto the body's UV layout. White areas take the paint colour. */
export function bodyTexture(b: BodyShape, style: BodyStyle, size = 2048): THREE.Texture {
  const [c, g] = canvas(size, size / 2), W = size, H = size / 2;
  const X = (u: number) => u * W, Y = (v: number) => (1 - v) * H, px = size / 2048;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#0c0c0d'; g.fillRect(0, Y(0.1), W, H * 0.1);
  g.fillStyle = '#141416'; g.fillRect(X(0.1), Y(0.09), X(0.2), H * 0.09);
  g.strokeStyle = '#3b3d40'; g.lineWidth = 2 * px;
  for (let i = 0; i < 26; i++) { g.beginPath(); g.moveTo(X(0.1 + (i / 26) * 0.2), Y(0.09)); g.lineTo(X(0.1 + ((i + 1) / 26) * 0.2), Y(0)); g.stroke(); g.beginPath(); g.moveTo(X(0.1 + ((i + 1) / 26) * 0.2), Y(0.09)); g.lineTo(X(0.1 + (i / 26) * 0.2), Y(0)); g.stroke(); }
  g.fillStyle = '#e9e6da'; g.fillRect(X(0.32), Y(0.08), X(0.1), H * 0.07);
  g.fillStyle = '#1b2430'; g.font = `600 ${44 * px}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('KB 26 DRV', X(0.37), Y(0.043));
  g.fillStyle = '#8d9297'; g.fillRect(X(0.44), Y(0.09), X(0.06), H * 0.09);
  // Sill shadow and lower cladding.
  const clad = style === 'suv' ? 0.085 : style === 'van' ? 0.06 : 0.026;
  g.fillStyle = '#1a1a1b'; g.fillRect(0, Y(V.side0 + clad), W, H * clad);

  const glass = '#07090b', shape = (pts: [number, number][], fill: string, r = 10) => {
    g.beginPath();
    pts.forEach((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length], q = pts[(i + 1) % pts.length], P = [X(p[0]), Y(p[1])];
      const u1 = [X(a[0]) - P[0], Y(a[1]) - P[1]], u2 = [X(q[0]) - P[0], Y(q[1]) - P[1]], l1 = Math.hypot(u1[0], u1[1]), l2 = Math.hypot(u2[0], u2[1]), k = Math.min(r * px, l1 / 2, l2 / 2);
      const s = [P[0] + (u1[0] / l1) * k, P[1] + (u1[1] / l1) * k], e = [P[0] + (u2[0] / l2) * k, P[1] + (u2[1] / l2) * k];
      if (i) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]);
      g.quadraticCurveTo(P[0], P[1], e[0], e[1]);
    });
    g.closePath(); g.fillStyle = fill; g.fill();
  };
  const span = b.roofStart - b.hoodEnd, back = b.tailStart - b.roofEnd, g0 = V.side1 + 0.012, g1 = V.glass1 - 0.022;
  const longRoof = style === 'suv' || style === 'van' || style === 'hatch';
  const w0 = b.hoodEnd + span * 0.42, w1 = style === 'van' ? b.roofStart + 0.13 : longRoof ? b.roofEnd - 0.02 : b.roofEnd + back * 0.46;
  shape([[w0, g0], [w0 + span * 0.42, g1], [longRoof ? w1 - 0.012 : b.roofEnd + back * 0.1, g1], [w1, g0]], '#050506', 26);
  const pillar = style === 'van' ? w1 - 0.02 : lerp(b.roofStart, b.roofEnd, longRoof ? 0.3 : style === 'sports' ? 0.85 : 0.48);
  shape([[w0 + 0.008, g0 + 0.007], [w0 + span * 0.42 + 0.003, g1 - 0.006], [pillar - 0.004, g1 - 0.006], [pillar - 0.004, g0 + 0.007]], '#0d1114', 18);
  if (style !== 'van') shape([[pillar + 0.005, g0 + 0.007], [pillar + 0.005, g1 - 0.006], [(longRoof ? w1 - 0.012 : b.roofEnd + back * 0.1) - 0.006, g1 - 0.006], [w1 - 0.012, g0 + 0.007]], '#0d1114', 18);
  if (style === 'sedan') { g.strokeStyle = '#b9bdc1'; g.lineWidth = 3 * px; g.beginPath(); g.moveTo(X(w0), Y(g0 - 0.004)); g.lineTo(X(w1), Y(g0 - 0.004)); g.stroke(); }
  // Windscreen and rear window live in the roof band.
  shape([[b.hoodEnd + 0.008, V.glass1 + 0.018], [b.hoodEnd + 0.004, 1.02], [b.roofStart - 0.012, 1.02], [b.roofStart - 0.012, V.glass1 + 0.03]], glass, 22);
  if (style !== 'van') shape([[b.roofEnd + back * 0.14, V.glass1 + 0.035], [b.roofEnd + back * 0.14, 1.02], [b.roofEnd + back * (longRoof ? 0.72 : 0.86), 1.02], [b.roofEnd + back * (longRoof ? 0.72 : 0.86), V.glass1 + 0.05]], glass, 22);
  if (style === 'suv') shape([[b.roofStart + 0.05, V.glass1 + 0.09], [b.roofStart + 0.05, 1.02], [b.roofStart + 0.24, 1.02], [b.roofStart + 0.24, V.glass1 + 0.09]], '#0b0d0f', 18);

  // Shut lines.
  g.strokeStyle = 'rgba(8,8,9,0.85)'; g.lineWidth = 3 * px; g.lineJoin = 'round';
  const path = (pts: [number, number][]) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); };
  const d0 = b.hoodEnd + span * 0.24, d1 = pillar + 0.006, d2 = style === 'sedan' ? b.roofEnd + 0.045 : longRoof && style !== 'van' ? lerp(b.roofStart, b.roofEnd, 0.68) : 0, low = V.side0 + 0.045;
  path([[d0 - 0.006, V.side1], [d0 - 0.008, low + 0.06], [d0 + 0.012, low], [d1 - 0.008, low], [d1, low + 0.03], [d1, V.side1]]);
  if (d2) path([[d1, low], [d2 - 0.045, low], [d2 - 0.012, low + 0.13], [d2, V.side1]]);
  if (style === 'van') path([[b.roofStart + 0.16, V.side1 + 0.16], [b.roofStart + 0.16, low], [b.roofStart + 0.42, low], [b.roofStart + 0.42, V.side1 + 0.16]]);
  path([[0.035, V.glass1 + 0.03], [b.hoodEnd - 0.006, V.glass1 + 0.012], [b.hoodEnd - 0.006, 1]]); path([[0.035, V.glass1 + 0.03], [0.035, 1]]);
  if (!longRoof) { path([[b.tailStart + 0.002, V.glass1 + 0.03], [b.tailStart + 0.002, 1]]); path([[b.tailStart + 0.002, V.glass1 + 0.03], [0.985, V.glass1 + 0.03]]); }
  path([[0.05, V.side0 + 0.1], [0.085, V.side0 + 0.13]]);
  // Handles, fuel flap, repeater.
  const handle = (u: number) => {
    g.fillStyle = 'rgba(10,10,11,0.5)'; g.beginPath(); g.ellipse(X(u), Y(V.side1 - 0.075), 34 * px, 11 * px, 0, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.fillRect(X(u) - 34 * px, Y(V.side1 - 0.068), 68 * px, 7 * px);
  };
  handle(d1 - 0.026); if (d2) handle(d2 - 0.034);
  g.lineWidth = 2 * px; g.beginPath(); g.arc(X(b.roofEnd + back * 0.55), Y(V.side1 - 0.07), 22 * px, 0, 7); g.stroke();
  if (style === 'sports') {
    // Side intake behind the door and bonnet vents.
    shape([[d1 + 0.012, V.side0 + 0.13], [d1 + 0.03, V.side0 + 0.27], [d1 + 0.055, V.side0 + 0.27], [d1 + 0.05, V.side0 + 0.13]], '#0a0a0b', 10);
    for (let i = 0; i < 4; i++) shape([[0.17 + i * 0.013, 0.8], [0.176 + i * 0.013, 0.92], [0.182 + i * 0.013, 0.92], [0.176 + i * 0.013, 0.8]], '#0d0d0e', 4);
  }
  // Soft occlusion where the cabin meets the body.
  const s = g.createLinearGradient(0, Y(V.side0 + 0.12), 0, Y(V.side0));
  s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = s; g.fillRect(0, Y(V.side0 + 0.12), W, H * 0.12);
  return texture(c, true, false);
}

/** Tyre and rim. The axle runs along x, outer face towards +x. */
export function buildWheel(radius: number, width: number, design: number, fine: boolean): { tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry } {
  const seg = fine ? 40 : 16, rimR = radius * (design === 3 ? 0.62 : 0.72), hw = width / 2;
  const tyreP = [[rimR, -hw * 0.86], [radius * 0.93, -hw], [radius * 0.985, -hw * 0.82], [radius, -hw * 0.55], [radius, hw * 0.55], [radius * 0.985, hw * 0.82], [radius * 0.93, hw], [rimR, hw * 0.86]].map((p) => new THREE.Vector2(p[0], p[1]));
  const lathe = (pts: THREE.Vector2[]) => { const g = new THREE.LatheGeometry(pts, seg); g.rotateZ(-Math.PI / 2); return strip(g); };
  const tyre = lathe(tyreP), parts: THREE.BufferGeometry[] = [];
  parts.push(lathe([[rimR * 1.0, hw * 0.86], [rimR * 1.02, hw * 0.92], [rimR * 0.95, hw * 0.93], [rimR * 0.9, hw * 0.6], [rimR * 0.9, -hw * 0.8]].map((p) => new THREE.Vector2(p[0], p[1])).reverse()));
  const face = hw * 0.62, spoke = (n: number, w0: number, w1: number, twist: number, depth: number, split = 0) => {
    for (let i = 0; i < n; i++) for (const sp of split ? [-split, split] : [0]) {
      const len = rimR * 0.9, g = new THREE.BoxGeometry(depth, len, 1, 1, fine ? 4 : 1, 1), p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        const t = p.getY(k) / len + 0.5, half = lerp(w0, w1, t) / 2;
        p.setXYZ(k, p.getX(k) + face - depth * 0.3 + Math.sin(t * Math.PI) * -0.018 + t * hw * 0.22, t * len + 0.01, Math.sign(p.getZ(k)) * half + twist * t * t + sp * t);
      }
      g.rotateX((i / n) * Math.PI * 2);
      parts.push(strip(g.toNonIndexed() as THREE.BufferGeometry));
    }
  };
  if (design === 0) spoke(5, 0.085, 0.055, 0, 0.045, 0.035);
  else if (design === 1) spoke(10, 0.034, 0.026, 0, 0.04);
  else if (design === 2) spoke(9, 0.03, 0.075, 0.09, 0.035);
  else {
    parts.push(lathe([[0.02, face], [rimR * 0.45, face - 0.03], [rimR * 0.9, face]].map((p) => new THREE.Vector2(p[0], p[1])).reverse()));
    spoke(6, 0.05, 0.05, 0, 0.02);
  }
  const hub = new THREE.CylinderGeometry(0.05, 0.062, 0.05, fine ? 18 : 8); hub.rotateZ(-Math.PI / 2); hub.translate(face + 0.012, 0, 0); parts.push(strip(hub));
  const disc = new THREE.CylinderGeometry(rimR * 0.76, rimR * 0.76, 0.024, seg); disc.rotateZ(-Math.PI / 2); disc.translate(-hw * 0.12, 0, 0); parts.push(strip(disc));
  for (const p of parts) if (!p.getAttribute('normal')) p.computeVertexNormals();
  return { tyre, rim: mergeGeometries(parts.map((p) => strip(p.index ? p.toNonIndexed() : p)))! };
}

/** Driver's-eye interior. The steering wheel group and gauge canvas are animated by VehicleManager. */
export function buildInterior(b: BodyShape, style: BodyStyle) {
  const group = new THREE.Group(), dark = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, roughness: 0.85 }), soft = new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.92 });
  const trim = new THREE.MeshStandardMaterial({ color: style === 'sports' ? 0x7c1016 : style === 'suv' ? 0x6a4a30 : 0x8b9096, roughness: 0.45, metalness: style === 'sedan' ? 0.7 : 0.05 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.x = rx; group.add(o); return o; };
  const L = b.length, cowlZ = L * (0.5 - b.hoodEnd), w = b.width * 0.86, dashZ = cowlZ - 0.42, top = b.cowlY + 0.015, sx = 0.36;
  add(new THREE.BoxGeometry(w, 0.05, 0.62), dark, 0, top - 0.03, dashZ + 0.14, 0.06);
  const roll = add(new THREE.CylinderGeometry(0.075, 0.075, w, 20), soft, 0, top - 0.075, dashZ - 0.16); roll.rotation.z = Math.PI / 2;
  add(new THREE.BoxGeometry(w, 0.3, 0.08), dark, 0, top - 0.27, dashZ - 0.12);
  add(new THREE.BoxGeometry(w * 0.98, 0.035, 0.03), trim, 0, top - 0.16, dashZ - 0.175);
  const hood = add(new THREE.CylinderGeometry(0.17, 0.17, 0.2, 24, 1, true, -Math.PI / 2, Math.PI), dark, sx, top - 0.05, dashZ - 0.21, Math.PI / 2);
  (hood.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const [gc] = canvas(512, 256), gauge = texture(gc, true, false);
  const dial = add(new THREE.PlaneGeometry(0.3, 0.15), new THREE.MeshBasicMaterial({ map: gauge }), sx, top - 0.05, dashZ - 0.255, -0.16); dial.rotation.y = Math.PI; dial.rotation.x = 0.16;
  add(new THREE.BoxGeometry(0.26, 0.15, 0.015), dark, 0, top - 0.01, dashZ - 0.14, 0.1);
  for (const s of [-1, 1]) {
    // Pillars, door tops and roof rails frame the view.
    const y0 = b.beltY, y1 = b.height - 0.09, z0 = L * (0.5 - b.hoodEnd - 0.02), z1 = L * (0.5 - b.roofStart), x0 = b.width * 0.43, x1 = b.width * 0.5 * b.tumblehome - 0.03;
    const from = new THREE.Vector3(s * x0, y0, z0), to = new THREE.Vector3(s * x1, y1, z1), p = new THREE.Mesh(new THREE.BoxGeometry(0.055, from.distanceTo(to) + 0.05, 0.075), dark);
    p.position.copy(from).lerp(to, 0.5); p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()); group.add(p);
    add(new THREE.BoxGeometry(0.07, 0.07, L * 0.42), dark, s * x1, y1 + 0.02, z1 - L * 0.21);
    add(new THREE.BoxGeometry(0.1, 0.42, L * 0.4), soft, s * b.width * 0.445, b.beltY - 0.2, cowlZ - L * 0.23);
    add(new THREE.BoxGeometry(0.07, b.height - b.beltY, 0.1), dark, s * (b.width * 0.42), (b.height + b.beltY) / 2 - 0.05, L * (0.5 - (b.roofStart + b.roofEnd) / 2 - 0.08));
    const seat = add(new THREE.BoxGeometry(0.5, 0.62, 0.16), soft, s * sx, b.beltY - 0.18, cowlZ - 1.55, -0.2); seat.castShadow = false;
  }
  add(new THREE.BoxGeometry(b.width * b.tumblehome, 0.05, L * 0.4), soft, 0, b.height - 0.045, L * (0.5 - b.roofStart) - L * 0.2);
  add(new THREE.BoxGeometry(b.width * b.tumblehome, 0.035, 0.1), dark, 0, b.height - 0.06, L * (0.5 - b.roofStart) + 0.0);
  const mirror = add(new THREE.PlaneGeometry(0.26, 0.066), new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, b.height - 0.17, L * (0.5 - b.roofStart) + 0.03); mirror.rotation.y = Math.PI;
  // Mirrors swap left and right.
  { const uv = mirror.geometry.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i)); }
  add(new THREE.BoxGeometry(0.285, 0.088, 0.03), dark, 0, b.height - 0.17, L * (0.5 - b.roofStart) + 0.05);
  const wheel = new THREE.Group(), tilt = new THREE.Group(), ring = new THREE.Mesh(new THREE.TorusGeometry(0.178, 0.0165, 12, 48), dark);
  wheel.add(ring);
  for (const a of [0, Math.PI, -Math.PI / 2]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.032, 0.014), trim); m.position.set(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0); m.rotation.z = a; wheel.add(m); }
  const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.064, 0.03, 24), dark); boss.rotation.x = Math.PI / 2; wheel.add(boss);
  tilt.position.set(sx, top - 0.075, dashZ - 0.36); tilt.rotation.x = 0.38; tilt.add(wheel); group.add(tilt);
  const eye = new THREE.Vector3(sx, b.cowlY + (style === 'sports' ? 0.2 : 0.27), cowlZ - 1.14);
  group.traverse((o) => { o.castShadow = false; });
  return { group, wheel, gauge, gaugeCanvas: gc, mirror, eye };
}

/** Projector headlamp: dark housing, two lenses and a daytime strip. */
export function lampTexture(kind: 'head' | 'tail'): THREE.Texture {
  const [c, g] = canvas(256, 128);
  if (kind === 'head') {
    g.fillStyle = '#4a4e52'; g.fillRect(0, 0, 256, 128);
    for (const x of [74, 176]) {
      const r = g.createRadialGradient(x, 58, 4, x, 58, 46);
      r.addColorStop(0, '#ffffff'); r.addColorStop(0.5, '#e8eef2'); r.addColorStop(0.62, '#6c7277'); r.addColorStop(0.8, '#d5dbe0'); r.addColorStop(1, '#4a4e52');
      g.fillStyle = r; g.beginPath(); g.arc(x, 58, 46, 0, 7); g.fill();
    }
    g.fillStyle = '#ffffff'; g.fillRect(10, 112, 236, 9);
  } else {
    g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#ffffff'; g.fillRect(14, 18, 228, 26); g.fillRect(14, 84, 228, 26);
    g.fillStyle = '#4c4c4c'; for (let x = 0; x < 256; x += 16) g.fillRect(x, 0, 2, 128);
  }
  return texture(c, true, false);
}
