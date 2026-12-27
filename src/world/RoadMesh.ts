import type { Physics } from '../core/Physics';
import { wrapAngle } from '../core/math';
import type { GeoSink } from './GeoSink';
import { OVERPASS, TUNNEL } from './cityPlan';
import type { Arm, RoadEdge, RoadNode, RoadSystem, Station } from './RoadSystem';

export const KERB = 0.15;
const Y_PAINT = 0.012;
type P = [number, number, number];

/** Turns the road graph into surfaces, kerbs, markings, barriers and their colliders. */
export class RoadMesh {
  private readonly road = { v: [] as number[], i: [] as number[] };
  private readonly walk = { v: [] as number[], i: [] as number[] };

  constructor(private readonly roads: RoadSystem, private readonly sink: GeoSink, private readonly physics: Physics) {
    for (const e of roads.edges) this.edge(e);
    for (const n of roads.nodes.values()) if (n.kind === 'roundabout') this.roundabout(n); else this.junction(n);
    this.tunnel();
    physics.addTrimesh(new Float32Array(this.road.v), new Uint32Array(this.road.i), 'road');
    physics.addTrimesh(new Float32Array(this.walk.v), new Uint32Array(this.walk.i), 'sidewalk');
  }

  private solid(t: { v: number[]; i: number[] }, a: P, b: P, c: P, d: P) {
    const n = t.v.length / 3;
    t.v.push(...a, ...b, ...c, ...d);
    t.i.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }

  /** Strip along a road between two lateral offsets (left < right). */
  private ribbon(st: Station[], left: number, right: number, yl: number, yr: number, mat: string, uv: 'world' | 'strip', color = 0xffffff, solid?: 'road' | 'walk') {
    for (let i = 1; i < st.length; i++) {
      const p = st[i - 1], q = st[i];
      const at = (s: Station, o: number, y: number): P => [s.x - s.tz * o, s.y + y, s.z + s.tx * o];
      const a = at(p, left, yl), b = at(p, right, yr), c = at(q, right, yr), d = at(q, left, yl);
      const span = Math.hypot(right - left, yr - yl);
      const t = uv === 'world' ? [a, b, c, d].flatMap((v) => [v[0] / 9, v[2] / 9]) : [0, p.s / 2, span / 2, p.s / 2, span / 2, q.s / 2, 0, q.s / 2];
      this.sink.quad(mat, a, b, c, d, t, color);
      if (solid) this.solid(this[solid], a, b, c, d);
    }
  }

  private dash(e: RoadEdge, s0: number, s1: number, off: number, width: number, on: number, gap: number, mat = 'paint') {
    for (let s = s0; s < s1; s += on + gap) {
      this.ribbon(e.slice(s, Math.min(s + on, s1)), off - width / 2, off + width / 2, Y_PAINT, Y_PAINT, mat, 'strip');
    }
  }
  private line(st: Station[], off: number, width: number, mat = 'paint') {
    this.ribbon(st, off - width / 2, off + width / 2, Y_PAINT, Y_PAINT, mat, 'strip');
  }

  private edge(e: RoadEdge) {
    const { half, sidewalk } = e.spec, type = e.def.type, s0 = e.trimA, s1 = e.length - e.trimB;
    const st = e.slice(s0, s1), hwy = type === 'highway';
    this.ribbon(st, -half, half, 0, 0, hwy ? 'asphaltHwy' : 'asphalt', 'world', 0xffffff, 'road');
    if (sidewalk) {
      for (const side of [-1, 1]) {
        const strip = (a: number, b: number, ya: number, yb: number, mat: string, color = 0xffffff, solid?: 'walk') =>
          side > 0 ? this.ribbon(st, a, b, ya, yb, mat, 'strip', color, solid) : this.ribbon(st, -b, -a, yb, ya, mat, 'strip', color, solid);
        strip(half, half + 0.02, 0, KERB, 'kerb', 0xb9b6ae, 'walk');
        strip(half + 0.02, half + 0.24, KERB, KERB, 'kerb', 0xffffff, 'walk');
        strip(half + 0.24, half + sidewalk, KERB, KERB, 'sidewalk', 0xffffff, 'walk');
        strip(half + sidewalk, half + sidewalk + 0.02, KERB, -0.3, 'kerb', 0x9a978f);
      }
    }
    this.markings(e, st, s0, s1);
    if (hwy) this.highwayFurniture(e, s0, s1);
    this.structures(e, st);
  }

  private markings(e: RoadEdge, st: Station[], s0: number, s1: number) {
    const type = e.def.type, crossA = this.marked(e.a), crossB = this.marked(e.b);
    const m0 = s0 + (crossA ? 5.4 : 1), m1 = s1 - (crossB ? 5.4 : 1), mid = e.slice(m0, m1);
    if (type === 'highway') {
      for (const s of [-1, 1]) {
        this.line(st, s * 0.95, 0.14, 'paintY');
        this.dash(e, s0, s1, s * 4.95, 0.14, 4, 8);
        this.line(st, s * 8.7, 0.16);
      }
      this.stopLines(e, s0, s1);
      return;
    }
    if (type === 'avenue') {
      this.line(mid, -0.16, 0.12, 'paintY');
      this.line(mid, 0.16, 0.12, 'paintY');
      for (const s of [-1, 1]) {
        this.dash(e, m0 + 18, m1 - 18, s * 3.7, 0.13, 3, 5);
        this.line(e.slice(m0, Math.min(m0 + 16, m1)), s * 3.7, 0.13);
        this.line(e.slice(Math.max(m1 - 16, m0), m1), s * 3.7, 0.13);
        this.line(mid, s * 7.2, 0.1);
      }
    } else if (type === 'street') {
      this.dash(e, m0, m1, 0, 0.13, 3, 4, 'paintY');
      for (const s of [-1, 1]) this.dash(e, m0 + 9, m1 - 9, s * 3.55, 0.1, 5.4, 0.7);
    } else {
      this.dash(e, m0, m1, 0, 0.12, 2, 5);
    }
    this.stopLines(e, s0, s1);
  }

  private marked(n: RoadNode) {
    return n.kind === 'signal' || n.kind === 'stop';
  }

  /** Zebra crossing and stop line at both ends. */
  private stopLines(e: RoadEdge, s0: number, s1: number) {
    const half = e.def.type === 'highway' ? 8.6 : e.spec.half - (e.spec.parking ? 0.3 : 0.4);
    const ends: [RoadNode, number, number][] = [[e.a, s0, 1], [e.b, s1, -1]];
    for (const [n, s, dir] of ends) {
      if (!this.marked(n)) continue;
      if (e.def.type !== 'highway') {
        for (let o = -half + 0.4; o < half - 0.2; o += 1.05) {
          const a = Math.min(s + dir * 0.9, s + dir * 3.7), b = Math.max(s + dir * 0.9, s + dir * 3.7);
          this.ribbon(e.slice(a, b), o, o + 0.52, Y_PAINT, Y_PAINT, 'paint', 'strip');
        }
      }
      const a = Math.min(s + dir * 4.7, s + dir * 5.1), b = Math.max(s + dir * 4.7, s + dir * 5.1);
      // Only the approaching side stops: right of centre when driving towards the junction.
      const inner = e.def.type === 'highway' ? 1.1 : 0.25;
      if (dir < 0) this.ribbon(e.slice(a, b), inner, half, Y_PAINT, Y_PAINT, 'paint', 'strip');
      else this.ribbon(e.slice(a, b), -half, -inner, Y_PAINT, Y_PAINT, 'paint', 'strip');
    }
  }

  /** Solid wall following a road, with matching colliders. */
  private barrier(st: Station[], off: number, profile: [number, number][], mat: string, color: number, colliderHalf: number, height: number) {
    for (let k = 1; k < profile.length; k++) {
      const [o0, y0] = profile[k - 1], [o1, y1] = profile[k];
      this.ribbon(st, off + o0, off + o1, y0, y1, mat, 'strip', color);
    }
    for (let i = 1; i < st.length; i++) {
      const p = st[i - 1], q = st[i], len = Math.hypot(q.x - p.x, q.z - p.z);
      const mx = (p.x + q.x) / 2 - ((p.tz + q.tz) / 2) * off, mz = (p.z + q.z) / 2 + ((p.tx + q.tx) / 2) * off;
      this.physics.addBox(mx, (p.y + q.y) / 2 + height / 2, mz, colliderHalf, height / 2 + 0.1, len / 2 + 0.15, Math.atan2(q.x - p.x, q.z - p.z), undefined, 0.15);
    }
  }

  private highwayFurniture(e: RoadEdge, s0: number, s1: number) {
    const JERSEY: [number, number][] = [[-0.32, 0], [-0.2, 0.28], [-0.1, 0.86], [0.1, 0.86], [0.2, 0.28], [0.32, 0]];
    // Median opens near junctions so turning traffic has room.
    this.barrier(e.slice(s0 + 9, s1 - 9), 0, JERSEY, 'concrete', 0xd9d6cf, 0.24, 0.86);
    const RAIL: [number, number][] = [[-0.04, 0.42], [-0.09, 0.5], [-0.04, 0.58], [-0.09, 0.67], [-0.04, 0.75], [0.03, 0.75], [0.03, 0.42]];
    // Guard rails follow the outside of bends and the approaches to structures.
    const runs: { side: number; from: number; to: number }[] = [];
    for (const side of [-1, 1]) {
      let from = -1;
      for (const p of e.slice(s0 + 6, s1 - 6)) {
        const need = p.y < 0.2 && !this.roads.overRiver(p.x) && !this.roads.inTunnel(p.x, p.z) &&
          (p.curve * side < 0 || Math.abs(p.x - 432) < 80 || Math.abs(p.x + 280) < 112 && p.z < -300);
        if (need && from < 0) from = p.s;
        if (!need && from >= 0) { if (p.s - from > 8) runs.push({ side, from, to: p.s }); from = -1; }
      }
      if (from >= 0) runs.push({ side, from, to: s1 - 6 });
    }
    for (const r of runs) {
      const st = e.slice(r.from, r.to), off = r.side * 10.4;
      this.barrier(st, off, RAIL.map(([o, y]) => [o * r.side, y] as [number, number]), 'metal', 0xc9ced2, 0.1, 0.78);
      for (let s = r.from; s < r.to; s += 4) {
        const p = e.offset(s, off + r.side * 0.12);
        this.sink.box('metal', p.x, p.y + 0.38, p.z, 0.1, 0.76, 0.14, Math.atan2(p.tx, p.tz), 0x8f969b);
      }
    }
  }
  /** Bridges over the river, the highway overpass and its ramps. */
  private structures(e: RoadEdge, st: Station[]) {
    const outer = e.spec.half + (e.spec.sidewalk || 0.05), hwy = e.def.type === 'highway';
    const kind = (p: Station) => (this.roads.overRiver(p.x) ? 'river' : p.y > 0.05 ? (Math.abs(p.x - OVERPASS.x) < OVERPASS.flat / 2 ? 'span' : 'ramp') : '');
    for (let i = 1; i < st.length; i++) {
      const p = st[i - 1], q = st[i], mid = e.at((p.s + q.s) / 2), k = kind(mid);
      if (!k) continue;
      const seg = [p, q], base = k === 'ramp' ? -0.4 - mid.y : -1.15, top = hwy ? 0.95 : 0;
      for (const side of [-1, 1]) {
        const o = side * outer, y0 = side > 0 ? top : base, y1 = side > 0 ? base : top;
        this.ribbon(seg, o - 0.001, o + 0.001, y0, y1, 'concrete', 'strip', 0xc4c0b6);
        if (hwy) {
          const io = side * (outer - 0.35);
          this.ribbon(seg, io - 0.001, io + 0.001, side > 0 ? 0 : 0.95, side > 0 ? 0.95 : 0, 'concrete', 'strip', 0xd2cec5);
          this.ribbon(seg, Math.min(o, io), Math.max(o, io), 0.95, 0.95, 'concrete', 'strip', 0xdedbd3);
        }
        const len = Math.hypot(q.x - p.x, q.z - p.z), h = hwy ? 0.95 : 1.1, w = side * (outer - (hwy ? 0.18 : 0.12));
        const cx = mid.x - mid.tz * w, cz = mid.z + mid.tx * w, rot = Math.atan2(q.x - p.x, q.z - p.z);
        this.physics.addBox(cx, mid.y + h / 2 + 0.1, cz, 0.18, h / 2 + 0.1, len / 2 + 0.1, rot, undefined, 0.15);
        if (k === 'ramp') this.physics.addBox(cx, mid.y / 2, cz, 0.2, mid.y / 2, len / 2 + 0.1, rot);
        if (!hwy) this.railing(p, q, w);
      }
      if (k !== 'ramp') this.ribbon(seg, outer, -outer, base, base, 'concrete', 'strip', 0x8d8a83);
    }
    if (hwy && st.some((p) => p.y > OVERPASS.height - 0.2)) {
      for (const x of [OVERPASS.x - 15.4, OVERPASS.x + 15.4]) {
        const z = e.at(e.length / 2).z;
        this.sink.box('concrete', x, 2.9, z, 1.4, 6.2, outer * 2, 0, 0xbab6ad);
        this.physics.addBox(x, 3, z, 0.7, 3.2, outer);
      }
    }
  }
  private railing(p: Station, q: Station, off: number) {
    const a: P = [p.x - p.tz * off, KERB, p.z + p.tx * off], b: P = [q.x - q.tz * off, KERB, q.z + q.tx * off];
    for (const h of [0.35, 0.7, 1.05]) this.sink.beam('metal', [a[0], a[1] + h, a[2]], [b[0], b[1] + h, b[2]], h > 1 ? 0.055 : 0.03, 0x5d6a70);
    for (let t = 0; t < 1; t += 0.25) this.sink.box('metal', a[0] + (b[0] - a[0]) * t, KERB + 0.52, a[2] + (b[2] - a[2]) * t, 0.07, 1.04, 0.07, 0, 0x5d6a70);
  }

  private armPoint(n: RoadNode, arm: Arm, lateral: number, along = arm.trim): [number, number] {
    // lateral > 0 is clockwise (to the right looking outwards from the junction, +angle side).
    return [n.x + arm.dx * along - arm.dz * lateral, n.z + arm.dz * along + arm.dx * lateral];
  }

  /** Asphalt patch plus kerbed corners between neighbouring arms. */
  private junction(n: RoadNode) {
    const k = n.arms.length;
    if (k === 1) return this.turningHead(n);
    const outline: [number, number][] = [];
    n.arms.forEach((arm, i) => {
      const next = n.arms[(i + 1) % k];
      let th = next.angle - arm.angle;
      if (th <= 0) th += Math.PI * 2;
      outline.push(this.armPoint(n, arm, -arm.half), this.armPoint(n, arm, arm.half));
      const p = this.armPoint(n, arm, arm.half), q = this.armPoint(n, next, -next.half);
      const inner: [number, number][] = [], steps = 9;
      const corner = th < 2.9 ? this.meet(p, arm, q, next) : null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        inner.push(corner
          ? [u * u * p[0] + 2 * u * t * corner[0] + t * t * q[0], u * u * p[1] + 2 * u * t * corner[1] + t * t * q[1]]
          : [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
      outline.push(...inner.slice(1, -1));
      const wa = arm.edge.spec.sidewalk, wb = next.edge.spec.sidewalk;
      if (!wa && !wb) return;
      const op = this.armPoint(n, arm, arm.half + (wa || 0.3)), oq = this.armPoint(n, next, -next.half - (wb || 0.3));
      const oc = corner ? this.meet(op, arm, oq, next) : null;
      const outer: [number, number][] = inner.map((_, s) => {
        const t = s / steps;
        if (!oc) return [op[0] + (oq[0] - op[0]) * t, op[1] + (oq[1] - op[1]) * t];
        return t <= 0.5 ? [op[0] + (oc[0] - op[0]) * t * 2, op[1] + (oc[1] - op[1]) * t * 2] : [oc[0] + (oq[0] - oc[0]) * (t * 2 - 1), oc[1] + (oq[1] - oc[1]) * (t * 2 - 1)];
      });
      this.cornerWalk(inner, outer);
    });
    this.fan(n, outline, 'asphalt');
  }

  /** Where the kerb lines of two arms cross. */
  private meet(p: [number, number], a: Arm, q: [number, number], b: Arm): [number, number] {
    const det = a.dx * b.dz - a.dz * b.dx;
    if (Math.abs(det) < 0.05) return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const t = ((q[0] - p[0]) * b.dz - (q[1] - p[1]) * b.dx) / det;
    return [p[0] + a.dx * t, p[1] + a.dz * t];
  }

  private cornerWalk(inner: [number, number][], outer: [number, number][]) {
    for (let i = 1; i < inner.length; i++) {
      const a = inner[i - 1], b = inner[i], c = outer[i], d = outer[i - 1];
      const f = (p: [number, number], q: [number, number], w: number): [number, number] => {
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return [p[0] + ((q[0] - p[0]) / l) * w, p[1] + ((q[1] - p[1]) / l) * w];
      };
      const a2 = f(a, d, 0.24), b2 = f(b, c, 0.24), v = (p: [number, number], y: number): P => [p[0], y, p[1]];
      this.face(v(a, 0), v(b, 0), v(b, KERB), v(a, KERB), 'kerb', 0xb9b6ae);
      this.face(v(a, KERB), v(b, KERB), v(b2, KERB), v(a2, KERB), 'kerb', 0xffffff);
      this.face(v(a2, KERB), v(b2, KERB), v(c, KERB), v(d, KERB), 'sidewalk', 0xffffff);
    }
  }
  /** Emits a quad facing up (or outwards) whichever way it was wound. */
  private face(a: P, b: P, c: P, d: P, mat: string, color: number) {
    const uv = (p: P) => [p[0] / 2, p[2] / 2 + p[1] / 2];
    const ny = (c[2] - a[2]) * (d[0] - b[0]) - (c[0] - a[0]) * (d[2] - b[2]);
    if (ny < -1e-6) this.sink.quad(mat, d, c, b, a, [...uv(d), ...uv(c), ...uv(b), ...uv(a)], color);
    else this.sink.quad(mat, a, b, c, d, [...uv(a), ...uv(b), ...uv(c), ...uv(d)], color);
    if (Math.abs(ny) <= 1e-6) this.sink.quad(mat, d, c, b, a, [...uv(d), ...uv(c), ...uv(b), ...uv(a)], color);
    this.solid(this.walk, a, b, c, d);
  }

  private fan(n: { x: number; z: number }, outline: [number, number][], mat: string) {
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i], q = outline[(i + 1) % outline.length];
      const a: P = [n.x, 0, n.z], b: P = [q[0], 0, q[1]], c: P = [p[0], 0, p[1]];
      this.sink.tri(mat, a, b, c, [a[0] / 9, a[2] / 9, b[0] / 9, b[2] / 9, c[0] / 9, c[2] / 9], 0xffffff, n);
      this.solid(this.road, a, b, c, c);
    }
  }

  private turningHead(n: RoadNode) {
    const r = 13, arm = n.arms[0], sw = arm.edge.spec.sidewalk, gap = Math.asin(arm.half / r);
    const c = { x: n.x - arm.dx * 8, z: n.z - arm.dz * 8 }, outline: [number, number][] = [], inner: [number, number][] = [], outer: [number, number][] = [];
    for (let i = 0; i <= 28; i++) {
      const t = arm.angle + gap + ((Math.PI * 2 - gap * 2) * i) / 28;
      inner.push([c.x + Math.cos(t) * r, c.z + Math.sin(t) * r]);
      outer.push([c.x + Math.cos(t) * (r + sw), c.z + Math.sin(t) * (r + sw)]);
    }
    outline.push(...inner);
    this.fan(c, outline, 'asphalt');
    const p = inner[0], q = inner[28], e: P = [n.x - arm.dz * -arm.half, 0.001, n.z + arm.dx * -arm.half], f: P = [n.x - arm.dz * arm.half, 0.001, n.z + arm.dx * arm.half];
    this.sink.quad('asphalt', [q[0], 0.001, q[1]], [p[0], 0.001, p[1]], f, e, [q[0] / 9, q[1] / 9, p[0] / 9, p[1] / 9, f[0] / 9, f[2] / 9, e[0] / 9, e[2] / 9]);
    this.sink.quad('asphalt', e, f, [p[0], 0.001, p[1]], [q[0], 0.001, q[1]], [e[0] / 9, e[2] / 9, f[0] / 9, f[2] / 9, p[0] / 9, p[1] / 9, q[0] / 9, q[1] / 9]);
    this.solid(this.road, e, f, [p[0], 0, p[1]], [q[0], 0, q[1]]);
    this.cornerWalk(inner, outer);
  }

  private roundabout(n: RoadNode) {
    const R = n.radius, outline: [number, number][] = [];
    for (let i = 0; i < 64; i++) outline.push([n.x + Math.cos((i / 64) * Math.PI * 2) * R, n.z + Math.sin((i / 64) * Math.PI * 2) * R]);
    this.fan(n, outline, 'asphalt');
    n.arms.forEach((arm, i) => {
      const next = n.arms[(i + 1) % n.arms.length], wa = arm.edge.spec.sidewalk, wb = next.edge.spec.sidewalk;
      const from = arm.angle + Math.asin(arm.half / R);
      let span = wrapAngle(next.angle - Math.asin(next.half / R) - from);
      if (span < 0) span += Math.PI * 2;
      const op = Math.atan2(arm.half + wa, arm.trim) + arm.angle, rp = Math.hypot(arm.half + wa, arm.trim);
      let ospan = next.angle - Math.atan2(next.half + wb, next.trim) - op;
      while (ospan < 0) ospan += Math.PI * 2;
      const rq = Math.hypot(next.half + wb, next.trim), inner: [number, number][] = [], outer: [number, number][] = [], steps = 14;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, a = from + span * t, b = op + ospan * t;
        const r = R + 4, ro = s === 0 ? rp : s === steps ? rq : r;
        inner.push([n.x + Math.cos(a) * R, n.z + Math.sin(a) * R]);
        outer.push([n.x + Math.cos(b) * ro, n.z + Math.sin(b) * ro]);
      }
      this.cornerWalk(inner, outer);
    });
    // Central island with a kerb.
    const ring = (r: number, i: number): [number, number] => [n.x + Math.cos((i / 40) * Math.PI * 2) * r, n.z + Math.sin((i / 40) * Math.PI * 2) * r];
    for (let i = 0; i < 40; i++) {
      const a = ring(n.island, i), b = ring(n.island, i + 1), c = ring(n.island - 0.3, i + 1), d = ring(n.island - 0.3, i);
      this.face([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], 0.22, b[1]], [a[0], 0.22, a[1]], 'kerb', 0xffffff);
      this.face([a[0], 0.22, a[1]], [b[0], 0.22, b[1]], [c[0], 0.22, c[1]], [d[0], 0.22, d[1]], 'kerb', 0xffffff);
      this.face([d[0], 0.22, d[1]], [c[0], 0.22, c[1]], [n.x, 0.55, n.z], [n.x, 0.55, n.z], 'lawn', 0xffffff);
    }
    // Dashed give-way line at each entry.
    for (const arm of n.arms) {
      for (let o = 0.4; o < arm.half - 0.3; o += 0.9) {
        const s = arm.atStart ? arm.trim + 0.4 : arm.edge.length - arm.trim - 0.8, l = arm.atStart ? -o - 0.5 : o;
        this.ribbon(arm.edge.slice(s, s + 0.4), l, l + 0.5, Y_PAINT, Y_PAINT, 'paint', 'strip');
      }
    }
  }

  private tunnel() {
    const { x0, x1, z } = TUNNEL, w = 11.6, spring = 4.4, crown = 7.4, steps = 14;
    const arc: [number, number][] = [[w, 0], [w, spring]];
    for (let i = 1; i < steps; i++) {
      const t = (i / steps) * Math.PI;
      arc.push([Math.cos(t) * w, spring + Math.sin(t) * (crown - spring)]);
    }
    arc.push([-w, spring], [-w, 0]);
    for (let x = x0; x < x1; x += 10) {
      const e = Math.min(x + 10, x1);
      for (let i = 1; i < arc.length; i++) {
        const [az, ay] = arc[i - 1], [bz, by] = arc[i], low = i === 1 || i === arc.length - 1;
        this.sink.quad(low ? 'tile' : 'concrete', [x, ay, z + az], [x, by, z + bz], [e, by, z + bz], [e, ay, z + az],
          [x / 2, ay / 2, x / 2, by / 2, e / 2, by / 2, e / 2, ay / 2], low ? 0xe8e4d8 : 0x8b8880);
      }
      for (const side of [-1, 1]) this.sink.box('lampTunnel', x + 5, 5.9, z + side * 6.6, 3.4, 0.12, 0.35, 0, 0xffffff, 1, { bottom: true });
    }
    for (const side of [-1, 1]) this.physics.addBox((x0 + x1) / 2, 4, z + side * (w + 0.5), (x1 - x0) / 2, 5, 0.5);
    this.physics.addBox((x0 + x1) / 2, crown + 0.4, z, (x1 - x0) / 2, 0.3, w);
    // Portal head walls hide the cut in the hillside.
    for (const [x, dir] of [[x0, -1], [x1, 1]] as const) {
      const top = 13, wide = 25;
      const wall = (za: number, ya: number, zb: number, yb: number, zc: number, yc: number, zd: number, yd: number) => {
        const pts: P[] = [[x + dir * 1.2, ya, z + za], [x + dir * 1.2, yb, z + zb], [x + dir * 1.2, yc, z + zc], [x + dir * 1.2, yd, z + zd]];
        const uv = pts.map((p) => [p[2] / 3, p[1] / 3]);
        this.sink.quad('stone', pts[0], pts[1], pts[2], pts[3], uv.flat(), 0xcfc8ba, { x, z });
        this.sink.quad('stone', pts[3], pts[2], pts[1], pts[0], uv.reverse().flat(), 0xcfc8ba, { x, z });
      };
      for (let i = 1; i < arc.length; i++) {
        const [az, ay] = arc[i - 1], [bz, by] = arc[i];
        wall(az, ay, bz, by, (bz / w) * (i === arc.length - 1 ? w : w), top, (az / w) * w, top);
      }
      wall(w, -0.2, wide, -0.2, wide, top, w, top);
      wall(-wide, -0.2, -w, -0.2, -w, top, -wide, top);
      for (let i = 1; i < arc.length; i++) {
        const [az, ay] = arc[i - 1], [bz, by] = arc[i];
        const q: [P, P, P, P] = [[x, ay, z + az], [x, by, z + bz], [x + dir * 1.2, by, z + bz], [x + dir * 1.2, ay, z + az]];
        this.sink.quad('stone', ...q, [0, 0, 1, 0, 1, 1, 0, 1], 0xb5ae9f);
        this.sink.quad('stone', q[3], q[2], q[1], q[0], [0, 0, 1, 0, 1, 1, 0, 1], 0xb5ae9f);
      }
      this.sink.box('stone', x + dir * 1.2, top + 0.3, z, 1.8, 0.6, wide * 2 + 0.6, 0, 0xddd6c8, 0.33);
      // Verge in front of the wall, closed off by sloping wing walls.
      this.sink.quad('lawn', [x, -0.05, z + 26], [x + dir * 9, -0.05, z + 26], [x + dir * 9, -0.05, z - 26], [x, -0.05, z - 26], [0, 0, 1, 0, 1, 6, 0, 6]);
      this.sink.quad('lawn', [x, -0.05, z - 26], [x + dir * 9, -0.05, z - 26], [x + dir * 9, -0.05, z + 26], [x, -0.05, z + 26], [0, 0, 1, 0, 1, 6, 0, 6]);
      this.physics.addBox(x + dir * 4.5, -0.55, z, 4.6, 0.5, 26, 0, 'grass');
      for (const side of [-1, 1]) {
        const w: P[] = [[x, -0.3, z + side * 24], [x + dir * 9, -0.3, z + side * 24], [x + dir * 9, 0.8, z + side * 24], [x, top + 0.3, z + side * 24]];
        this.sink.quad('stone', w[0], w[1], w[2], w[3], w.flatMap((p) => [p[0] / 3, p[1] / 3]), 0xcfc8ba);
      }
      for (const side of [-1, 1]) this.physics.addBox(x + dir * 1.2, 6, z + side * (w + 7), 0.8, 7, 6.8);
    }
  }
}
