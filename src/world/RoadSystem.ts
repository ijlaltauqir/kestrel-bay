import { clamp, smoothstep, wrapAngle } from '../core/math';
import {
  CITY_EDGES, CITY_NODES, OVERPASS, RIVER, ROAD_SPECS, TUNNEL,
  type EdgeDef, type NodeDef, type RoadSpec,
} from './cityPlan';

export interface PathPoint { x: number; y: number; z: number; tx: number; tz: number }

/** A polyline with arc-length lookup. Lanes, junction turns and sidewalks are all paths. */
export class Path {
  readonly length: number;
  readonly cum: number[] = [0];
  constructor(readonly pts: { x: number; y: number; z: number }[]) {
    for (let i = 1; i < pts.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    }
    this.length = this.cum[this.cum.length - 1];
  }
  at(s: number, out: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 }): PathPoint {
    const { cum, pts } = this;
    let lo = 0, hi = cum.length - 1;
    const v = clamp(s, 0, this.length);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= v) lo = mid; else hi = mid;
    }
    const a = pts[lo], b = pts[hi], len = cum[hi] - cum[lo] || 1, t = (v - cum[lo]) / len;
    out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t; out.z = a.z + (b.z - a.z) * t;
    out.tx = (b.x - a.x) / len; out.tz = (b.z - a.z) / len;
    return out;
  }
}

export interface Station { s: number; x: number; y: number; z: number; tx: number; tz: number; curve: number }

export class RoadEdge {
  readonly spec: RoadSpec;
  readonly stations: Station[] = [];
  length = 0;
  /** Distance from each end where the junction area begins. */
  trimA = 0;
  trimB = 0;
  readonly lanes: Lane[] = [];
  constructor(readonly index: number, readonly def: EdgeDef, readonly a: RoadNode, readonly b: RoadNode) {
    this.spec = ROAD_SPECS[def.type];
    this.buildStations();
  }
  private buildStations() {
    const corners: [number, number][] = [[this.a.x, this.a.z], ...(this.def.via ?? []), [this.b.x, this.b.z]];
    const pts: { x: number; z: number; curve: number }[] = [{ x: corners[0][0], z: corners[0][1], curve: 0 }];
    const line = (x: number, z: number) => {
      const p = pts[pts.length - 1], d = Math.hypot(x - p.x, z - p.z);
      const n = Math.max(1, Math.round(d / 6));
      for (let i = 1; i <= n; i++) pts.push({ x: p.x + ((x - p.x) * i) / n, z: p.z + ((z - p.z) * i) / n, curve: 0 });
    };
    for (let i = 1; i < corners.length - 1; i++) {
      const [px, pz] = corners[i - 1], [cx, cz] = corners[i], [nx, nz] = corners[i + 1];
      const l1 = Math.hypot(px - cx, pz - cz), l2 = Math.hypot(nx - cx, nz - cz);
      const u1 = [(px - cx) / l1, (pz - cz) / l1], u2 = [(nx - cx) / l2, (nz - cz) / l2];
      const ang = Math.acos(clamp(u1[0] * u2[0] + u1[1] * u2[1], -1, 1));
      const share1 = i === 1 ? 0.85 : 0.5, share2 = i === corners.length - 2 ? 0.85 : 0.5;
      const cut = Math.min((this.def.fillet ?? 20) / Math.tan(ang / 2), l1 * share1, l2 * share2);
      const r = cut * Math.tan(ang / 2);
      const s = [cx + u1[0] * cut, cz + u1[1] * cut], e = [cx + u2[0] * cut, cz + u2[1] * cut];
      const bis = [u1[0] + u2[0], u1[1] + u2[1]], bl = Math.hypot(bis[0], bis[1]);
      const h = r / Math.sin(ang / 2), ox = cx + (bis[0] / bl) * h, oz = cz + (bis[1] / bl) * h;
      line(s[0], s[1]);
      const a0 = Math.atan2(s[1] - oz, s[0] - ox), da = wrapAngle(Math.atan2(e[1] - oz, e[0] - ox) - a0);
      const n = Math.max(3, Math.ceil(Math.abs(da) * r / 3.5));
      for (let k = 1; k <= n; k++) {
        const t = a0 + (da * k) / n;
        pts.push({ x: ox + Math.cos(t) * r, z: oz + Math.sin(t) * r, curve: Math.sign(da) / r });
      }
    }
    line(corners[corners.length - 1][0], corners[corners.length - 1][1]);
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)];
      if (i) s += Math.hypot(p.x - o.x, p.z - o.z);
      const tl = Math.hypot(q.x - o.x, q.z - o.z) || 1;
      this.stations.push({ s, x: p.x, z: p.z, y: this.elevation(p.x, p.z), tx: (q.x - o.x) / tl, tz: (q.z - o.z) / tl, curve: p.curve });
    }
    this.length = s;
  }
  private elevation(x: number, z: number) {
    if (this.def.type !== 'highway' || z < 300) return 0;
    const half = OVERPASS.flat / 2;
    return OVERPASS.height * (1 - smoothstep(half, half + OVERPASS.ramp, Math.abs(x - OVERPASS.x)));
  }
  at(s: number): Station {
    const st = this.stations, v = clamp(s, 0, this.length);
    let lo = 0, hi = st.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (st[m].s <= v) lo = m; else hi = m;
    }
    const a = st[lo], b = st[hi], t = (v - a.s) / (b.s - a.s || 1);
    const tx = a.tx + (b.tx - a.tx) * t, tz = a.tz + (b.tz - a.tz) * t, tl = Math.hypot(tx, tz) || 1;
    return {
      s: v, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
      tx: tx / tl, tz: tz / tl, curve: t < 0.5 ? a.curve : b.curve,
    };
  }
  /** Point at arc length s, moved `off` metres to the right of travel a to b. */
  offset(s: number, off: number) {
    const p = this.at(s);
    return { x: p.x - p.tz * off, y: p.y, z: p.z + p.tx * off, tx: p.tx, tz: p.tz };
  }
  /** Stations between two arc lengths, with exact end points. */
  slice(s0: number, s1: number): Station[] {
    return [this.at(s0), ...this.stations.filter((p) => p.s > s0 + 0.05 && p.s < s1 - 0.05), this.at(s1)];
  }
}

/** One road arriving at a junction. (dx, dz) points away from the junction. */
export interface Arm { edge: RoadEdge; atStart: boolean; dx: number; dz: number; angle: number; half: number; trim: number; group: number }

export class RoadNode {
  readonly id: string; readonly x: number; readonly z: number; readonly kind: NodeDef['kind'];
  readonly arms: Arm[] = [];
  /** Outer kerb radius, roundabouts only. */
  readonly radius = 21;
  readonly island = 10;
  constructor(def: NodeDef) {
    this.id = def.id; this.x = def.x; this.z = def.z; this.kind = def.kind;
  }
}

/** A drivable lane in its own direction of travel. */
export class Lane {
  readonly next: Connector[] = [];
  constructor(
    readonly id: number, readonly edge: RoadEdge, readonly forward: boolean, readonly slot: number,
    readonly path: Path, readonly from: RoadNode, readonly to: RoadNode,
  ) {}
  /** Where a waiting car's nose should be. */
  get stopAt() {
    return this.path.length - 5.6;
  }
}
export type Turn = 'left' | 'straight' | 'right';
export interface Connector { path: Path; node: RoadNode; from: Lane; to: Lane; turn: Turn }

const CELL = 40;

export class RoadSystem {
  readonly nodes = new Map<string, RoadNode>();
  readonly edges: RoadEdge[] = [];
  readonly lanes: Lane[] = [];
  private readonly grid = new Map<string, { edge: RoadEdge; i: number }[]>();

  constructor() {
    for (const n of CITY_NODES) this.nodes.set(n.id, new RoadNode(n));
    CITY_EDGES.forEach((def, i) => {
      const a = this.nodes.get(def.a), b = this.nodes.get(def.b);
      if (!a || !b) throw new Error(`Road ${def.a}-${def.b} has an unknown junction`);
      const e = new RoadEdge(i, def, a, b);
      this.edges.push(e);
      a.arms.push(this.arm(e, true));
      b.arms.push(this.arm(e, false));
    });
    for (const n of this.nodes.values()) this.shapeNode(n);
    for (const e of this.edges) this.buildLanes(e);
    for (const l of this.lanes) this.connect(l);
    for (const e of this.edges) {
      e.stations.forEach((p, i) => {
        const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
        const list = this.grid.get(k);
        if (list) list.push({ edge: e, i }); else this.grid.set(k, [{ edge: e, i }]);
      });
    }
  }

  private arm(edge: RoadEdge, atStart: boolean): Arm {
    const st = edge.stations, p = atStart ? st[0] : st[st.length - 1], q = atStart ? st[1] : st[st.length - 2];
    const l = Math.hypot(q.x - p.x, q.z - p.z), dx = (q.x - p.x) / l, dz = (q.z - p.z) / l;
    return { edge, atStart, dx, dz, angle: Math.atan2(dz, dx), half: edge.spec.half, trim: 0, group: 0 };
  }

  /** Work out how far each arm must be cut back so kerbs meet cleanly. */
  private shapeNode(n: RoadNode) {
    n.arms.sort((a, b) => a.angle - b.angle);
    const k = n.arms.length;
    for (const [i, arm] of n.arms.entries()) {
      if (n.kind === 'roundabout') {
        arm.trim = Math.sqrt(n.radius ** 2 - arm.half ** 2);
      } else if (k === 1) {
        arm.trim = 0;
      } else {
        let reach = 0;
        for (const other of [n.arms[(i + 1) % k], n.arms[(i + k - 1) % k]]) {
          const th = Math.abs(wrapAngle(other.angle - arm.angle));
          if (th < 2.8 && th > 0.2) reach = Math.max(reach, (other.half + arm.half * Math.cos(th)) / Math.sin(th));
        }
        const wide = Math.max(...n.arms.map((a) => a.half));
        arm.trim = Math.max(reach, 2) + (wide > 10 ? 9 : wide < 4 ? 4 : 6);
      }
      arm.group = Math.abs(Math.sin(arm.angle - n.arms[0].angle)) > 0.6 ? 1 : 0;
      if (arm.atStart) arm.edge.trimA = arm.trim; else arm.edge.trimB = arm.trim;
    }
  }

  private buildLanes(e: RoadEdge) {
    if (e.def.noTraffic) return;
    const st = e.slice(e.trimA, e.length - e.trimB);
    for (const forward of [true, false]) {
      e.spec.lanes.forEach((off, slot) => {
        const o = forward ? off : -off;
        const pts = st.map((p) => ({ x: p.x - p.tz * o, y: p.y, z: p.z + p.tx * o }));
        if (!forward) pts.reverse();
        const lane = new Lane(this.lanes.length, e, forward, slot, new Path(pts), forward ? e.a : e.b, forward ? e.b : e.a);
        e.lanes.push(lane);
        this.lanes.push(lane);
      });
    }
  }

  private connect(lane: Lane) {
    const node = lane.to;
    const end = lane.path.at(lane.path.length), start: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
    const make = (strict: boolean) => {
      for (const arm of node.arms) {
        if (arm.edge === lane.edge) continue;
        const outs = arm.edge.lanes.filter((l) => l.from === node && l.forward === arm.atStart);
        if (!outs.length) continue;
        const cross = end.tx * arm.dz - end.tz * arm.dx, dot = end.tx * arm.dx + end.tz * arm.dz;
        const turn: Turn = dot > 0.75 ? 'straight' : cross > 0 ? 'right' : 'left';
        const last = lane.edge.spec.lanes.length - 1;
        if (strict && node.kind !== 'roundabout' && ((turn === 'left' && lane.slot !== 0) || (turn === 'right' && lane.slot !== last))) continue;
        const slot = turn === 'left' ? 0 : turn === 'right' ? outs.length - 1 : Math.min(lane.slot, outs.length - 1);
        const to = outs[slot];
        to.path.at(0, start);
        const path = node.kind === 'roundabout' ? this.ringPath(node, end, start) : this.turnPath(end, start);
        lane.next.push({ path, node, from: lane, to, turn });
      }
    };
    make(true);
    if (!lane.next.length) make(false);
  }

  private turnPath(a: PathPoint, b: PathPoint): Path {
    const d = Math.hypot(b.x - a.x, b.z - a.z), dot = a.tx * b.tx + a.tz * b.tz, h = d * (dot > 0.75 ? 0.35 : 0.42);
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14, u = 1 - t, c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t;
      pts.push({
        x: c0 * a.x + c1 * (a.x + a.tx * h) + c2 * (b.x - b.tx * h) + c3 * b.x, y: a.y + (b.y - a.y) * t,
        z: c0 * a.z + c1 * (a.z + a.tz * h) + c2 * (b.z - b.tz * h) + c3 * b.z,
      });
    }
    return new Path(pts);
  }

  private ringPath(n: RoadNode, a: PathPoint, b: PathPoint): Path {
    const r = (n.radius + n.island) / 2 + 0.6;
    const aIn = Math.atan2(a.z - n.z, a.x - n.x), aOut = Math.atan2(b.z - n.z, b.x - n.x);
    let sweep = aIn - aOut;
    while (sweep < 0.9) sweep += Math.PI * 2;
    const from = aIn - 0.42, total = Math.max(0.12, sweep - 0.84);
    const mid: { x: number; y: number; z: number }[] = [];
    const k = Math.max(2, Math.ceil(total / 0.12));
    for (let i = 0; i <= k; i++) {
      const t = from - (total * i) / k;
      mid.push({ x: n.x + Math.cos(t) * r, y: 0, z: n.z + Math.sin(t) * r });
    }
    const first = mid[0], second = mid[1], last = mid[mid.length - 1], prev = mid[mid.length - 2];
    const unit = (p: { x: number; z: number }, q: { x: number; z: number }) => {
      const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      return { tx: (q.x - p.x) / l, tz: (q.z - p.z) / l };
    };
    const inn = this.turnPath(a, { ...first, ...unit(first, second) });
    const out = this.turnPath({ ...last, ...unit(prev, last) }, b);
    return new Path([...inn.pts, ...mid.slice(1), ...out.pts.slice(1)]);
  }

  /** Nearest road centre line. `lateral` is positive to the right of the edge's direction. */
  nearest(x: number, z: number, reach = 2): { edge: RoadEdge; s: number; dist: number; lateral: number } | null {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = Infinity, found: { edge: RoadEdge; s: number; dist: number; lateral: number } | null = null;
    for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) {
      for (const c of this.grid.get(`${cx + i},${cz + j}`) ?? []) {
        const st = c.edge.stations;
        for (const k of [c.i, c.i - 1]) {
          if (k < 0 || k + 1 >= st.length) continue;
          const a = st[k], b = st[k + 1], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
          const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
          const px = a.x + dx * t, pz = a.z + dz * t, d = Math.hypot(x - px, z - pz);
          if (d < best) {
            best = d;
            const l = Math.sqrt(l2);
            found = { edge: c.edge, s: a.s + (b.s - a.s) * t, dist: d, lateral: ((x - px) * -dz + (z - pz) * dx) / l };
          }
        }
      }
    }
    return found;
  }

  /** A safe place to put a car: middle of the closest lane, facing the way the player was heading. */
  safePose(x: number, z: number, heading: number) {
    const n = this.nearest(x, z, 3) ?? this.nearest(20, 100, 2)!;
    const e = n.edge, s = clamp(n.s, e.trimA + 6, Math.max(e.trimA + 6, e.length - e.trimB - 6));
    const p = e.at(s), forward = Math.sin(heading) * p.tx + Math.cos(heading) * p.tz >= 0;
    const off = e.spec.lanes[e.spec.lanes.length - 1], q = e.offset(s, forward ? off : -off);
    const dir = forward ? 1 : -1;
    return { x: q.x, y: q.y, z: q.z, heading: Math.atan2(p.tx * dir, p.tz * dir) };
  }

  inTunnel(x: number, z: number) {
    return Math.abs(z - TUNNEL.z) < 12 && x > TUNNEL.x0 && x < TUNNEL.x1;
  }
  overRiver(x: number) {
    return Math.abs(x - RIVER.x) < RIVER.half + 8;
  }

  /** Shortest junction-to-junction route for the map's navigation line. */
  route(ax: number, az: number, bx: number, bz: number): { x: number; z: number }[] {
    const from = this.nearest(ax, az, 4), to = this.nearest(bx, bz, 6);
    if (!from || !to) return [];
    const pt = (p: Station) => ({ x: p.x, z: p.z });
    const along = (e: RoadEdge, s0: number, s1: number) => {
      const pts = e.slice(Math.min(s0, s1), Math.max(s0, s1)).map(pt);
      return s0 <= s1 ? pts : pts.reverse();
    };
    if (from.edge === to.edge) return along(from.edge, from.s, to.s);
    const dist = new Map<RoadNode, number>(), via = new Map<RoadNode, RoadEdge | null>(), open = new Set<RoadNode>();
    dist.set(from.edge.a, from.s); dist.set(from.edge.b, from.edge.length - from.s);
    for (const n of [from.edge.a, from.edge.b]) { via.set(n, null); open.add(n); }
    while (open.size) {
      let cur: RoadNode | null = null;
      for (const n of open) if (!cur || dist.get(n)! < dist.get(cur)!) cur = n;
      open.delete(cur!);
      for (const arm of cur!.arms) {
        const other = arm.edge.a === cur ? arm.edge.b : arm.edge.a, d = dist.get(cur!)! + arm.edge.length;
        if (d < (dist.get(other) ?? Infinity)) { dist.set(other, d); via.set(other, arm.edge); open.add(other); }
      }
    }
    const da = (dist.get(to.edge.a) ?? Infinity) + to.s, db = (dist.get(to.edge.b) ?? Infinity) + to.edge.length - to.s;
    let node = da < db ? to.edge.a : to.edge.b;
    const parts = [along(to.edge, node === to.edge.a ? 0 : to.edge.length, to.s)];
    for (let e = via.get(node); e; e = via.get(node)) {
      const prev: RoadNode = e.a === node ? e.b : e.a;
      parts.unshift(along(e, prev === e.a ? 0 : e.length, prev === e.a ? e.length : 0));
      node = prev;
    }
    parts.unshift(along(from.edge, from.s, node === from.edge.a ? 0 : from.edge.length));
    return parts.flat();
  }
}
