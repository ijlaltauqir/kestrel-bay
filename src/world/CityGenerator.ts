import * as THREE from 'three';
import type { Physics } from '../core/Physics';
import { Rng, rectsOverlap, toWorld, type Rect2 } from '../core/math';
import { Buildings, type Lamp, type Site } from './Buildings';
import { CITY_EDGES, CITY_NODES, HIGHWAY_SOUTH_Z, OVERPASS, PLOTS, RIVER, ROAD_SPECS, districtAt, type District, type Plot } from './cityPlan';
import type { GeoSink } from './GeoSink';
import type { LooseProps, StaticProps } from './Props';
import { KERB } from './RoadMesh';
import type { RoadEdge, RoadSystem } from './RoadSystem';
import type { Terrain } from './Terrain';

export interface Bay { x: number; y: number; z: number; rot: number }
export interface Place { x: number; z: number; r: number; name: string }
type P = [number, number, number];
export const CAR_COLORS = [0xe8e8e6, 0x17181a, 0x9a9ea2, 0x5a6066, 0x7a1a1c, 0x1f3a5c, 0x2c4a3a, 0xc9c2b2, 0x8a5a2a, 0x3a3f48, 0xb8bcc0, 0x0f2436];

/** Fills the road network with districts, landmarks, street furniture and greenery. */
export class CityGenerator {
  readonly lamps: Lamp[] = [];
  readonly fuel: Place[] = [];
  readonly scenic: Place[] = [];
  readonly openBays: Bay[] = [];
  garage: Place & { rot: number } = { x: 0, z: 0, r: 7, name: 'Garage', rot: 0 };
  /** Rotating part of the big wheel. */
  wheel: THREE.Group | null = null;
  private readonly rng = new Rng(2026);
  readonly taken: Rect2[] = [];
  private readonly build: Buildings;

  constructor(
    private readonly roads: RoadSystem, private readonly terrain: Terrain, private readonly sink: GeoSink, private readonly detail: GeoSink,
    private readonly props: StaticProps, private readonly loose: LooseProps, private readonly physics: Physics, private readonly scene: THREE.Object3D,
    private readonly material: (k: string) => THREE.Material,
  ) {
    this.build = new Buildings(sink, detail, physics);
    this.blocks();
    for (const p of PLOTS) { this.taken.push({ x: p.x, z: p.z, hw: p.w / 2 + 1, hd: p.d / 2 + 1, rot: p.rot }); this.plot(p); }
    this.landmarks();
    for (const e of roads.edges) this.frontage(e);
    for (const e of roads.edges) this.street(e);
    this.greenery();
    this.lamps.push(...this.build.lamps);
  }

  /** Paved or planted ground inside each city block, level with the pavement. */
  private blocks() {
    const at = new Map(CITY_NODES.map((n) => [n.id, n])), edge = (a: string, b: string) => CITY_EDGES.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
    const cols = ['A', 'B', 'C', 'D', 'E', 'F'];
    for (let i = 0; i < 5; i++) for (let j = 1; j < 6; j++) {
      const a = cols[i], b = cols[i + 1], n = at.get(a + j)!, s = at.get(b + (j + 1))!;
      const inset = (p: string, q: string) => { const e = edge(p, q); return e ? ROAD_SPECS[e.type].half + ROAD_SPECS[e.type].sidewalk - 0.02 : 0; };
      const x0 = n.x + inset(a + j, a + (j + 1)), x1 = s.x - inset(b + j, b + (j + 1)), z0 = n.z + inset(a + j, b + j), z1 = s.z - inset(a + (j + 1), b + (j + 1));
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, park = i === 0 && (j === 3 || j === 4), green = park || (j === 1 && i !== 2);
      this.ground(green ? 'lawn' : 'sidewalk', x0, z0, x1, z1, KERB - 0.002, green ? 0xffffff : 0xd6d0c6, green ? 6 : 2);
      this.physics.addBox(cx, KERB - 0.302, cz, (x1 - x0) / 2, 0.3, (z1 - z0) / 2, 0, green ? 'grass' : 'sidewalk');
    }
    // Riverside promenade and the waterfront.
    this.ground('sidewalk', 376, -300, 396, 330, KERB - 0.02, 0xe4dccc, 2);
    this.physics.addBox(386, KERB - 0.32, 15, 10, 0.3, 315, 0, 'sidewalk');
    for (let z = -298; z < 330; z += 3) if (Math.abs(z + 30) > 14 && Math.abs(z - 170) > 12) { this.sink.box('painted', 395.6, 0.65, z, 0.08, 1.05, 0.08, 0, 0x2c3336); this.sink.box('painted', 395.6, 1.15, z + 1.5, 0.07, 0.07, 3, 0, 0x2c3336); this.detail.box('painted', 395.6, 0.7, z + 1.5, 0.04, 0.04, 3, 0, 0x2c3336); }
    for (const [z0, z1] of [[-298, -44], [-16, 158], [182, 330]]) this.physics.addBox(395.6, 0.7, (z0 + z1) / 2, 0.1, 0.6, (z1 - z0) / 2);
    this.ground('sidewalk', -135, 432.5, 185, 446, KERB - 0.01, 0xe9dfcb, 2);
    this.physics.addBox(25, KERB - 0.31, 439.3, 160, 0.3, 6.8, 0, 'sidewalk');
  }
  private ground(mat: string, x0: number, z0: number, x1: number, z1: number, y: number, color: number, scale: number) {
    const nx = Math.max(1, Math.round((x1 - x0) / 80)), nz = Math.max(1, Math.round((z1 - z0) / 80));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const a = x0 + ((x1 - x0) * i) / nx, b = x0 + ((x1 - x0) * (i + 1)) / nx, c = z0 + ((z1 - z0) * j) / nz, d = z0 + ((z1 - z0) * (j + 1)) / nz;
      this.sink.quad(mat, [a, y, d], [b, y, d], [b, y, c], [a, y, c], [a / scale, d / scale, b / scale, d / scale, b / scale, c / scale, a / scale, c / scale], color);
    }
  }

  private free(r: Rect2, pad: number) {
    for (const t of this.taken) if (Math.abs(t.x - r.x) + Math.abs(t.z - r.z) < 160 && rectsOverlap(t, r, pad)) return false;
    const nx = Math.ceil(r.hw / 5), nz = Math.ceil(r.hd / 5);
    for (let i = -nx; i <= nx; i++) for (let j = -nz; j <= nz; j++) {
      if (Math.abs(i) !== nx && Math.abs(j) !== nz) continue;
      const [x, z] = toWorld(r, (r.hw * i) / nx, (r.hd * j) / nz), n = this.roads.nearest(x, z, 1);
      if (n && n.dist < n.edge.spec.half + n.edge.spec.sidewalk + 0.05) return false;
      for (const node of this.roads.nodes.values()) if (node.kind === 'roundabout' && Math.hypot(node.x - x, node.z - z) < node.radius + 4.4) return false;
      if (Math.abs(x - RIVER.x) < 58 || Math.abs(this.terrain.height(x, z)) > 1.2) return false;
    }
    return true;
  }

  /** Lines a road with buildings suited to the district, on both sides. */
  private frontage(e: RoadEdge) {
    const type = e.def.type, rng = this.rng;
    if (type === 'highway') return;
    for (const side of [1, -1]) {
      let s = Math.max(4, e.trimA + 1);
      while (s < e.length - 6) {
        const mid = e.offset(Math.min(s + 10, e.length), side * 30), dist: District = districtAt(mid.x, mid.z);
        if (dist === 'outskirts' || dist === 'waterfront') { s += 12; continue; }
        const plan = this.lot(dist, mid.x, mid.z), p = e.offset(Math.min(s + plan.w / 2, e.length), 0), off = side * (e.spec.half + e.spec.sidewalk + plan.set + plan.d / 2);
        // Front (+z local) turns towards the road.
        const fx = p.tz * side, fz = -p.tx * side, rot = Math.atan2(fx, fz);
        const site: Site = { x: p.x - p.tz * off, z: p.z + p.tx * off, w: plan.w, d: plan.d, rot }, rect: Rect2 = { x: site.x, z: site.z, hw: plan.w / 2, hd: plan.d / 2, rot };
        if (dist === 'residential') { const [gx, gz] = toWorld(site, 0, 3.2); rect.x = gx; rect.z = gz; rect.hd += 3.2; }
        if (!this.free(rect, plan.pad)) { s += 4; continue; }
        this.taken.push(rect);
        plan.make(site, new Rng(rng.int(1, 1e9)));
        s += plan.w + plan.gap;
      }
    }
  }
  private lot(d: District, x: number, z: number): { w: number; d: number; set: number; gap: number; pad: number; make: (s: Site, r: Rng) => void } {
    const r = this.rng;
    if (d === 'downtown') {
      const core = Math.max(0, 1 - Math.hypot(x - 110, z + 25) / 190), floors = Math.round(6 + core * 24 * r.range(0.55, 1.15) + r.range(0, 4));
      return { w: r.range(19, 30), d: r.range(20, 28), set: 1.2, gap: r.range(0.6, 5), pad: 0.4, make: (s, q) => (floors > 8 ? this.build.tower(s, floors, q) : this.build.terrace(s, floors, q, true)) };
    }
    if (d === 'commercial') return { w: r.range(10, 19), d: r.range(12, 17), set: 0.3, gap: 0.05, pad: -0.1, make: (s, q) => this.build.terrace(s, q.int(2, 4), q, true) };
    if (d === 'midtown') return { w: r.range(14, 22), d: r.range(13, 17), set: 1.6, gap: r.range(0.1, 4), pad: 0, make: (s, q) => this.build.terrace(s, q.int(4, 8), q, q.chance(0.45)) };
    if (d === 'residential') return { w: r.range(16.5, 20), d: r.range(11, 13), set: 7.2, gap: r.range(3, 6), pad: 1.2, make: (s, q) => { this.build.house(s, q); this.garden(s, q); } };
    return { w: r.range(26, 44), d: r.range(20, 30), set: 9, gap: r.range(5, 12), pad: 2, make: (s, q) => { this.build.shed(s, q); this.yard(s, q); } };
  }

  private garden(s: Site, r: Rng) {
    const put = (t: string, lx: number, lz: number, scale = 1, rot = 0) => { const [x, z] = toWorld(s, lx, lz); this.props.add(t, x, -0.05, z, s.rot + rot, scale); };
    for (let x = -s.w / 2 + 1.6; x < s.w * 0.1; x += 3.2) if (r.chance(0.75)) put('hedge', x, s.d / 2 + 6.4);
    for (let i = 0; i < 4; i++) put('bush', r.range(-0.48, 0.05) * s.w, s.d / 2 - 0.4 + r.range(-0.3, 0.4), r.range(0.8, 1.3));
    if (r.chance(0.7)) { const lx = -s.w * 0.4, lz = s.d / 2 + 3.2; put(r.pick(['treeB', 'treeA']), lx, lz, r.range(0.8, 1.15), r.range(0, 6)); const [x, z] = toWorld(s, lx, lz); this.physics.addCylinder(x, 1.4, z, 1.5, 0.16); }
    for (let i = 0; i < 2; i++) put(r.pick(['treeA', 'treeC', 'treeB']), r.range(-0.5, 0.5) * s.w, -s.d / 2 - r.range(4, 9), r.range(0.8, 1.2), r.range(0, 6));
    if (r.chance(0.4)) { const [x, z] = toWorld(s, s.w * 0.32, s.d / 2 + 3.2); this.parked(x, 0.0, z, s.rot + (r.chance(0.5) ? Math.PI : 0)); }
  }
  private yard(s: Site, r: Rng) {
    this.build.flat(s, 'asphalt', 0, s.d / 2 + 4.6, s.w, 9.2, 0.004, 0xc4beb4);
    if (r.chance(0.7)) { const n = r.int(1, 3); for (let i = 0; i < n; i++) { const [x, z] = toWorld(s, -s.w / 2 + 4 + i * 6.8, -s.d / 2 - 4); this.build.containers(x, z, s.rot, r, r.int(1, 3)); } }
    for (let i = 0; i < 3; i++) if (r.chance(0.7)) { const [x, z] = toWorld(s, r.range(-0.45, 0.45) * s.w, s.d / 2 + 1.4); this.loose.add('crate', x, 0.0, z, s.rot + r.range(-0.3, 0.3)); }
  }
  private parked(x: number, y: number, z: number, rot: number) {
    const r = this.rng;
    this.loose.add(r.pick(['parkedSedan', 'parkedHatch', 'parkedSuv', 'parkedHatch', 'parkedSedan', 'parkedVan']), x, y, z, rot, new THREE.Color(r.pick(CAR_COLORS)));
  }

  /** Lamps, signs, trees, parked cars and small furniture along a road. */
  private street(e: RoadEdge) {
    const r = this.rng, t = e.def.type, s0 = e.trimA, s1 = e.length - e.trimB, half = e.spec.half;
    const put = (type: string, s: number, off: number, face = 0, y = KERB, scale = 1) => { const p = e.offset(s, off); this.props.add(type, p.x, p.y + y, p.z, Math.atan2(p.tx, p.tz) + face, scale); return p; };
    const post = (p: { x: number; y: number; z: number }, rad: number, h: number) => this.physics.addCylinder(p.x, p.y + h / 2, p.z, h / 2, rad);
    if (t === 'highway') {
      for (let s = s0 + 20; s < s1 - 14; s += 42) {
        const p = e.offset(s, 0);
        if (this.roads.inTunnel(p.x, p.z)) continue;
        put('highwayLamp', s, 0, Math.PI / 2, 0.8);
        for (const o of [-3.4, 3.4]) { const q = e.offset(s, o); this.lamps.push({ x: q.x, z: q.z, r: 25, color: '255,234,206', power: 0.62 }); }
      }
      for (const side of [1, -1]) put('limit90', side > 0 ? s0 + 40 : s1 - 40, side * 11.8, side > 0 ? Math.PI : 0, 0);
      this.gantry(e, s0 + 110, 1); this.gantry(e, s1 - 110, -1);
      return;
    }
    /** Beneath the highway deck there is no room for trees or lamp posts. */
    const under = (s: number) => Math.abs(e.at(s).z - HIGHWAY_SOUTH_Z) < 17 && Math.abs(e.at(s).x - OVERPASS.x) < 40;
    const gap = t === 'avenue' ? 27 : t === 'narrow' ? 34 : 30, tree = t === 'avenue' ? 13.5 : t === 'street' ? 15 : 99;
    let i = 0;
    for (let s = s0 + 9; s < s1 - 7; s += gap, i++) for (const side of t === 'avenue' ? [1, -1] : [i % 2 ? 1 : -1]) {
      if (under(s)) continue;
      const p = put('streetLamp', s, side * (half + 0.55), side > 0 ? -Math.PI / 2 : Math.PI / 2);
      post(p, 0.13, 5);
      const q = e.offset(s, side * (half - 1.6)); this.lamps.push({ x: q.x, z: q.z, r: t === 'avenue' ? 19 : 17, color: '255,224,184', power: 0.72 });
    }
    for (const side of [1, -1]) {
      for (let s = s0 + 15.5; s < s1 - 9; s += tree) {
        const p = e.offset(s, side * (half + 0.95)), d = districtAt(p.x, p.z);
        if (this.roads.overRiver(p.x) || d === 'industrial' || under(s) || r.chance(0.16)) continue;
        put(d === 'waterfront' ? 'palm' : d === 'commercial' ? 'treeB' : 'treeA', s, side * (half + 0.95), r.range(0, 6), KERB, r.range(0.85, 1.12)); post(p, 0.17, 3);
        if (d !== 'waterfront') this.detail.box('soil', p.x, KERB + 0.012, p.z, 1.15, 0.03, 1.15, Math.atan2(p.tx, p.tz), 0x5a4a3a);
      }
      // Small things on the pavement; bins and cones can be knocked over.
      for (let s = s0 + 11; s < s1 - 11; s += r.range(9, 20)) {
        const p = e.offset(s, side * (half + 0.8)), d = districtAt(p.x, p.z), k = r.next(), back = e.spec.sidewalk + half - 0.75;
        if (this.roads.overRiver(p.x)) continue;
        if (k < 0.24) this.loose.add('bin', p.x, KERB, p.z, r.range(0, 6));
        else if (k < 0.32) { const q = put('hydrant', s, side * (half + 0.55)); post(q, 0.14, 0.7); }
        else if (k < 0.5 && e.spec.sidewalk > 3 && d !== 'industrial') put('bench', s, side * back, side > 0 ? -Math.PI / 2 : Math.PI / 2);
        else if (k < 0.62 && (d === 'downtown' || d === 'commercial')) { const q = put('planter', s, side * (half + 0.9), Math.PI / 2); this.physics.addBox(q.x, 0.4, q.z, 0.35, 0.35, 0.85, Math.atan2(q.tx, q.tz)); }
        else if (k < 0.68 && d === 'industrial') this.loose.add('cone', p.x, KERB, p.z, 0);
      }
      if (e.spec.parking) for (let s = s0 + 12; s < s1 - 14; s += 6.1) {
        const p = e.offset(s, side * (half - 1.05)), d = districtAt(p.x, p.z);
        if (!this.roads.overRiver(p.x) && r.chance(d === 'waterfront' ? 0.12 : 0.27)) this.parked(p.x, p.y, p.z, Math.atan2(p.tx, p.tz) + (side > 0 ? 0 : Math.PI));
      }
    }
    if (t === 'avenue' && s1 - s0 > 60) for (const side of [1, -1]) {
      const s = side > 0 ? s1 - 26 : s0 + 26, p = e.offset(s, side * (half + 3));
      if (!this.roads.overRiver(p.x)) { put('shelter', s, side * (half + 3), side > 0 ? -Math.PI / 2 : Math.PI / 2); this.physics.addBox(p.x, 1.2, p.z, 0.8, 1.2, 2.1, Math.atan2(p.tx, p.tz)); }
    }
    // Signs face oncoming traffic on the right-hand side.
    const signs: [typeof e.a, number, 1 | -1][] = [[e.b, s1 - 4.6, 1], [e.a, s0 + 4.6, -1]];
    for (const [n, s, dir] of signs) {
      const face = dir > 0 ? Math.PI : 0;
      if (n.kind === 'stop') put('stopSign', s, dir * (half + 0.55), face);
      if (n.kind === 'roundabout') put('giveWay', s, dir * (half + 0.55), face);
      if (s1 - s0 > 70) put('limit50', dir > 0 ? s0 + 22 : s1 - 22, dir * (half + 0.55), face);
    }
  }

  private gantry(e: RoadEdge, s: number, dir: 1 | -1) {
    const p = e.offset(s, dir * 6), rot = Math.atan2(p.tx * dir, p.tz * dir) + Math.PI, y = p.y;
    if (y > 0.1 || this.roads.inTunnel(p.x, p.z) || this.roads.overRiver(p.x)) return;
    const site = { x: p.x, z: p.z, rot }, label = HIGHWAY_SIGNS[`${e.def.a}-${e.def.b}${dir}`];
    if (!label) return;
    for (const lx of [-5.4, 5.6]) { const [x, z] = toWorld(site, lx, 0); this.sink.tube('metal', x, 0, z, 0.2, 0.2, 7.4, 10, 0x8b9396); this.physics.addCylinder(x, 3, z, 3, 0.22); }
    const [cx, cz] = toWorld(site, 0, 0); this.sink.box('metal', cx, 7.1, cz, 11.4, 0.35, 0.35, rot, 0x8b9396, 1, { bottom: true });
    const c = document.createElement('canvas'); c.width = 1024; c.height = 320; const g = c.getContext('2d')!;
    g.fillStyle = '#0d5a3a'; g.fillRect(0, 0, 1024, 320); g.strokeStyle = '#f4f6f2'; g.lineWidth = 10; g.strokeRect(14, 14, 996, 292); g.fillStyle = '#f4f6f2'; g.font = '700 92px Arial'; g.textBaseline = 'middle';
    label.forEach((l, i) => { g.fillText(l, 60, 100 + i * 118, 760); }); g.font = '700 120px Arial'; g.fillText(dir > 0 ? '↑' : '↑', 880, 160);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 2.6), new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12, roughness: 0.5 }));
    m.position.set(cx, 6.6, cz); m.rotation.y = rot; m.translateZ(0.25); this.scene.add(m);
    const back = new THREE.Mesh(new THREE.BoxGeometry(8.4, 2.6, 0.1), this.material('metal')); back.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.4), 3)); back.position.copy(m.position); back.rotation.y = rot; back.translateZ(-0.08); this.scene.add(back);
  }

  /** Dropped crossings so cars can turn into a plot. */
  private aprons(p: Plot, at: number[], width: number) {
    const e = this.roads.nearest(...toWorld(p, 0, p.d / 2 + 6))!, [fx, fz] = toWorld(p, 0, p.d / 2);
    const front = this.roads.nearest(fx, fz)!.dist - e.edge.spec.half, z0 = p.d / 2 - 0.4, z1 = p.d / 2 + front, v: number[] = [], idx: number[] = [];
    const pt = (lx: number, y: number, lz: number): P => { const [x, z] = toWorld(p, lx, lz); return [x, y, z]; };
    for (const lx of at) {
      const a = lx - width / 2, b = lx + width / 2, top = 0.172;
      for (const [y0, l0, y1, l1, x0, x1] of [[top, z0, top, z1 - 1.1, a, b], [top, z1 - 1.1, 0.004, z1 + 0.06, a, b]]) {
        const q = [pt(x0, y1, l1), pt(x1, y1, l1), pt(x1, y0, l0), pt(x0, y0, l0)], n = v.length / 3;
        this.sink.quad('asphalt', q[0], q[1], q[2], q[3], q.flatMap((k) => [k[0] / 9, k[2] / 9]), 0xe0dcd4); v.push(...q.flat()); idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    }
    this.physics.addTrimesh(new Float32Array(v), new Uint32Array(idx), 'road');
  }
  private slab(p: Plot, mat: string, y: number, surface: 'road' | 'sidewalk' | 'grass') {
    this.build.flat(p, mat, 0, 0, p.w, p.d, y); this.physics.addBox(p.x, y - 0.3, p.z, p.w / 2, 0.3, p.d / 2, p.rot, surface);
  }

  private plot(p: Plot) {
    const at = (lx: number, lz: number) => toWorld(p, lx, lz), Y = 0.17, r = this.rng;
    if (p.kind === 'parking') {
      this.slab(p, 'asphalt', Y, 'road'); this.aprons(p, [-p.w / 2 + 7, p.w / 2 - 7], 7);
      const rows = p.d > 40 ? [-p.d / 2 + 3, -p.d / 2 + 14.5, -p.d / 2 + 19.7, -p.d / 2 + 31.4] : [-p.d / 2 + 3, p.d / 2 - 12];
      rows.forEach((lz, row) => {
        const n = Math.floor((p.w - 8) / 2.8), up = row % 2 === 0;
        for (let i = 0; i <= n; i++) {
          const lx = -((n * 2.8) / 2) + i * 2.8;
          this.build.flat(p, 'paint', lx, lz, 0.11, 5, Y + 0.012);
          if (i === n) break;
          const [x, z] = at(lx + 1.4, lz), bay = { x, y: Y, z, rot: p.rot + (up ? Math.PI : 0) };
          if (r.chance(0.42)) this.parked(x, Y, z, bay.rot + (r.chance(0.3) ? Math.PI : 0)); else this.openBays.push(bay);
        }
      });
      const [sx, sz] = at(-p.w / 2 + 2.2, p.d / 2 - 0.8); this.props.add('parkingSign', sx, Y, sz, p.rot);
      for (const lx of [-p.w * 0.25, p.w * 0.25]) { const [x, z] = at(lx, -p.d / 2 + 8.8); this.props.add('gardenLamp', x, Y, z); this.physics.addCylinder(x, 1.6, z, 1.6, 0.1); this.lamps.push({ x, z, r: 17, color: '255,220,170', power: 0.7 }); }
      for (let lx = -p.w / 2 + 1.5; lx < p.w / 2 - 1; lx += 3.2) { const [x, z] = at(lx, -p.d / 2 - 0.2); this.props.add('hedge', x, KERB, z, p.rot); }
    } else if (p.kind === 'petrol') {
      this.slab(p, 'asphalt', Y, 'road'); this.aprons(p, [-p.w / 2 + 6, p.w / 2 - 6], 7.5);
      const cw = 19, cd = 10, cz = 4;
      const [cx, czz] = at(0, cz); this.sink.box('painted', cx, 5.5, czz, cw, 0.75, cd, p.rot, 0xf4f4f0, 1, { bottom: true });
      for (const [w, d, lx, lz] of [[cw + 0.1, 0.06, 0, cz + cd / 2 + 0.02], [cw + 0.1, 0.06, 0, cz - cd / 2 - 0.02], [0.06, cd + 0.1, cw / 2 + 0.02, cz], [0.06, cd + 0.1, -cw / 2 - 0.02, cz]]) { const [x, z] = at(lx, lz); this.sink.box('fuelStripe', x, 5.42, z, w, 0.26, d, p.rot, 0xe0552e); }
      for (const lx of [-6, 6]) {
        for (const lz of [cz - 3.2, cz + 3.2]) { const [x, z] = at(lx, lz); this.sink.box('painted', x, 2.6, z, 0.38, 5.1, 0.38, p.rot, 0xdadcda); this.physics.addBox(x, 2.6, z, 0.2, 2.6, 0.2, p.rot); }
        const [x, z] = at(lx, cz); this.props.add('pump', x, Y, z, p.rot); this.physics.addBox(x, 1, z, 0.36, 1, 0.98, p.rot);
        for (const o of [-2.6, 2.6]) { const [fx, fz] = at(lx + o, cz); this.fuel.push({ x: fx, z: fz, r: 3.4, name: p.name }); }
        const [l1, l2] = at(lx, cz); this.sink.box('lampTunnel', l1, 5.1, l2, 2.6, 0.05, 1.2, p.rot, 0xffffff, 1, { bottom: true });
      }
      this.lamps.push({ x: cx, z: czz, r: 19, color: '255,250,238', power: 1 });
      const [bx, bz] = at(0, -p.d / 2 + 5), shop: Site = { x: bx, z: bz, w: 18, d: 8, rot: p.rot };
      this.build.terrace(shop, 0, new Rng(p.x), true);
      this.totem(p, -p.w / 2 + 2, p.d / 2 - 1.6);
    } else if (p.kind === 'garage') {
      this.slab(p, 'asphalt', Y, 'road'); this.aprons(p, [0], 12);
      const [bx, bz] = at(0, -p.d / 2 + 7.5), s: Site = { x: bx, z: bz, w: 26, d: 13, rot: p.rot };
      this.sink.box('brickWall', bx, 3.1, bz, s.w, 6, s.d, p.rot, 0xb0705a, 0.36, { top: 'roof' }); this.physics.addBox(bx, 3, bz, 13, 3.2, 6.5, p.rot);
      for (const lx of [-8, 0, 8]) { const [x, z] = toWorld(s, lx, 6.56); this.sink.box('corrugated', x, 2.1, z, 5.4, 4, 0.12, p.rot, 0x39474d, 0.5); const [lx1, lz1] = toWorld(s, lx, 9.5); this.lamps.push({ x: lx1, z: lz1, r: 9, color: '255,214,160', power: 0.7 }); }
      this.board('GARAGE', s, 0, 5.1, 6.6, 7, 1.2, '#e0552e', '#ffffff');
      const [gx, gz] = at(0, 6); this.garage = { x: gx, z: gz, r: 6, name: 'Garage', rot: p.rot };
    } else if (p.kind === 'park') this.park(p);
    else if (p.kind === 'plaza') {
      this.build.flat(p, 'stone', 0, 0, p.w, p.d, KERB + 0.01, 0xe8dcc6);
      const [cx, cz] = at(0, 0), mat = this.material('chrome');
      for (const [k, rad] of [[0, 3.4], [1, 2.5], [2, 1.6]]) { const m = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.22, 16, 64), mat); m.position.set(cx, 4.2, cz); m.rotation.set(k * 0.7, k * 1.1, 0); m.castShadow = true; this.scene.add(m); }
      this.sink.tube('stone', cx, KERB, cz, 2.6, 2.4, 0.7, 24, 0xd8cdb8); this.sink.tube('metal', cx, 0.8, cz, 0.12, 0.12, 0.6, 8); this.physics.addCylinder(cx, 1, cz, 1, 2.6);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283, [x, z] = at(Math.cos(a) * 25, Math.sin(a) * 12); this.props.add('treeB', x, KERB, z, a); this.physics.addCylinder(x, 1.4, z, 1.4, 0.16); }
      for (let i = 0; i < 6; i++) { const [x, z] = at(-20 + i * 8, 8.5); this.props.add('bench', x, KERB, z, p.rot + Math.PI); const [q, w] = at(-20 + i * 8, -9); this.props.add('gardenLamp', q, KERB, w); this.lamps.push({ x: q, z: w, r: 11, color: '255,224,184', power: 0.6 }); }
      this.scenic.push({ x: cx, z: cz + 21, r: 20, name: 'Exchange Plaza' });
    }
  }
  private board(text: string, s: Site, lx: number, y: number, lz: number, w: number, h: number, bg: string, fg: string) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round((1024 * h) / w); const g = c.getContext('2d')!;
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.fillStyle = fg; g.font = `700 ${c.height * 0.7}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 512, c.height * 0.54, 960);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.25 })), [x, z] = toWorld(s, lx, lz);
    m.position.set(x, y, z); m.rotation.y = s.rot; m.translateZ(0.08); this.scene.add(m);
  }
  private totem(p: Plot, lx: number, lz: number) {
    const [x, z] = toWorld(p, lx, lz); this.sink.box('painted', x, 3.2, z, 2.4, 6.2, 0.5, p.rot, 0x23282b); this.physics.addBox(x, 3, z, 1.2, 3.2, 0.25, p.rot);
    const s = { ...p }; for (const f of [1, -1]) { const q = { ...s, rot: p.rot + (f < 0 ? Math.PI : 0), x, z }; this.board('MERIDIAN', q, 0, 5.5, 0.2, 2.2, 0.9, '#e0552e', '#ffffff'); this.board('95   1.62', q, 0, 4.3, 0.2, 2.2, 0.7, '#0d0f10', '#ffd9a0'); this.board('DSL  1.48', q, 0, 3.4, 0.2, 2.2, 0.7, '#0d0f10', '#ffd9a0'); }
  }

  private park(p: Plot) {
    const r = new Rng(77), Y = KERB + 0.008;
    const loop = (rx: number, rz: number, w: number, cx: number, cz: number) => { const n = 56; for (let i = 0; i < n; i++) { const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832, q = (t: number, o: number): P => [cx + Math.cos(t) * (rx + o), Y, cz + Math.sin(t) * (rz + o)]; const v = [q(a, -w), q(b, -w), q(b, w), q(a, w)]; this.sink.quad('gravel', v[3], v[2], v[1], v[0], v.reverse().flatMap((k) => [k[0] / 3, k[2] / 3]), 0xdccaa8); } };
    const path = (x0: number, z0: number, x1: number, z1: number, w: number) => { const l = Math.hypot(x1 - x0, z1 - z0), nx = (-(z1 - z0) / l) * w, nz = ((x1 - x0) / l) * w, v: P[] = [[x0 + nx, Y + 0.003, z0 + nz], [x1 + nx, Y + 0.003, z1 + nz], [x1 - nx, Y + 0.003, z1 - nz], [x0 - nx, Y + 0.003, z0 - nz]]; this.sink.quad('gravel', v[0], v[1], v[2], v[3], v.flatMap((k) => [k[0] / 3, k[2] / 3]), 0xdccaa8); };
    const pond = { x: p.x + 4, z: p.z - 22, rx: 19, rz: 13 };
    loop(36, 78, 1.5, p.x, p.z); loop(pond.rx + 5, pond.rz + 5, 1.3, pond.x, pond.z);
    path(p.x - 45, p.z + 40, p.x + 45, p.z + 40, 1.6); path(p.x, p.z - 89, p.x, pond.z - pond.rz - 5, 1.6); path(p.x, pond.z + pond.rz + 5, p.x, p.z + 89, 1.6);
    const water = new THREE.Mesh(new THREE.CircleGeometry(1, 48), this.material('water')); water.rotation.x = -Math.PI / 2; water.scale.set(pond.rx, pond.rz, 1); water.position.set(pond.x, Y + 0.03, pond.z); this.scene.add(water);
    for (let i = 0; i < 36; i++) { const a = (i / 36) * 6.2832, x = pond.x + Math.cos(a) * pond.rx, z = pond.z + Math.sin(a) * pond.rz, tx = -Math.sin(a) * pond.rx, tz = Math.cos(a) * pond.rz, rot = Math.atan2(tx, tz); this.sink.box('stone', x, 0.34, z, 0.6, 0.45, 3, rot, 0xc8bfae, 0.5); this.physics.addBox(x, 0.4, z, 0.3, 0.4, 1.5, rot); }
    // Bandstand.
    const bx = p.x, bz = p.z + 40; this.sink.tube('stone', bx, KERB, bz, 5, 5, 0.5, 8, 0xd8cdb8); this.sink.tube('shingles', bx, 3.7, bz, 5.6, 0.1, 2.2, 8, 0x4a6a5c); this.physics.addCylinder(bx, 0.4, bz, 0.4, 5);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832 + 0.39; this.sink.tube('painted', bx + Math.cos(a) * 4.5, 0.6, bz + Math.sin(a) * 4.5, 0.1, 0.1, 3.1, 8, 0xf0ece2); }
    for (let i = 0; i < 74; i++) {
      const x = p.x + r.range(-43, 43), z = p.z + r.range(-86, 86), e = Math.hypot((x - p.x) / 36, (z - p.z) / 78);
      if (Math.abs(e - 1) < 0.09 || Math.hypot((x - pond.x) / 27, (z - pond.z) / 21) < 1.05 || Math.abs(x - p.x) < 3.4 || Math.abs(z - bz) < 4 || Math.hypot(x - bx, z - bz) < 9) continue;
      this.props.add(r.pick(['treeC', 'treeA', 'treeC', 'treeB', 'pine']), x, KERB, z, r.range(0, 6), r.range(0.85, 1.3)); this.physics.addCylinder(x, 1.5, z, 1.5, 0.26);
    }
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.2832, x = p.x + Math.cos(a) * 33.4, z = p.z + Math.sin(a) * 75.4; if (i % 2) { this.props.add('gardenLamp', x, KERB, z); this.lamps.push({ x, z, r: 11, color: '255,224,184', power: 0.6 }); } else this.props.add('bench', x, KERB, z, Math.atan2(Math.cos(a), Math.sin(a))); }
    this.scenic.push({ x: p.x + 52, z: pond.z, r: 24, name: 'Kestrel Park pond' });
  }

  private landmarks() {
    // Cable-stayed bridge carrying Grand Avenue.
    for (const x of [RIVER.x - 34, RIVER.x + 34]) for (const s of [-1, 1]) {
      const z = -30 + s * 12.6;
      this.sink.box('concrete', x, 14, z, 2.2, 44, 2.2, 0, 0xe6e0d2, 0.33); this.physics.addBox(x, 10, z, 1.1, 14, 1.1);
      for (let i = 1; i <= 7; i++) for (const d of [-1, 1]) { const ex = x + d * i * 8.2; if (d * (RIVER.x - x) > 0 && i > 4) continue; this.sink.beam('metal', [x, 34.5 - i * 1.6, z], [ex, 0.4, z - s * 1.4], 0.06, 0xe8eaea, 5); }
    }
    for (const x of [RIVER.x - 34, RIVER.x + 34]) this.sink.box('concrete', x, 33, -30, 1.8, 1.8, 25, 0, 0xe6e0d2, 0.33, { bottom: true });
    // Steel arches on the Ironworks bridge.
    for (const s of [-1, 1]) { const z = 170 + s * 9.2; let prev: P | null = null; for (let i = 0; i <= 14; i++) { const t = i / 14, q: P = [RIVER.x - 38 + t * 76, 0.3 + Math.sin(t * Math.PI) * 11, z]; if (prev) this.sink.beam('metal', prev, q, 0.42, 0x3f6a5c, 8); if (i % 2 === 0 && i > 0 && i < 14) this.sink.beam('metal', q, [q[0], 0.2, z], 0.13, 0x3f6a5c, 6); prev = q; } }
    for (let i = 4; i <= 10; i += 2) { const t = i / 14, y = 0.3 + Math.sin(t * Math.PI) * 11, x = RIVER.x - 38 + t * 76; this.sink.beam('metal', [x, y, 160.8], [x, y, 179.2], 0.2, 0x3f6a5c, 6); }
    // Lighthouse.
    const lx = 196, lz = 436; this.taken.push({ x: lx, z: lz, hw: 6, hd: 6, rot: 0 });
    this.sink.tube('stone', lx, -0.3, lz, 5.4, 5, 1.1, 24, 0xd8cdb8);
    for (let i = 0; i < 5; i++) this.sink.tube('painted', lx, 0.8 + i * 4, lz, 3 - i * 0.28, 2.72 - i * 0.28, 4, 24, i % 2 ? 0xb3261c : 0xf4f2ea, false);
    this.sink.tube('painted', lx, 20.8, lz, 2.5, 2.5, 0.3, 24, 0x24282a); this.sink.tube('beaconWarm', lx, 21.1, lz, 1.1, 1.1, 2, 16); this.sink.tube('painted', lx, 23.1, lz, 1.7, 0.1, 1.5, 16, 0xb3261c); this.physics.addCylinder(lx, 10, lz, 11, 4.6);
    // Pier.
    this.sink.box('planks', 60, 0.02, 474, 9, 0.36, 60, 0, 0xffffff, 0.4, { bottom: true }); this.physics.addBox(60, -0.1, 474, 4.5, 0.3, 30, 0, 'sidewalk');
    for (let z = 450; z < 504; z += 9) for (const x of [56.4, 63.6]) this.sink.tube('painted', x, -9, z, 0.25, 0.25, 9, 8, 0x5a4632);
    for (const x of [55.7, 64.3]) { this.physics.addBox(x, 0.7, 474, 0.08, 0.55, 30); for (let z = 445; z <= 503; z += 2.9) this.sink.box('planks', x, 0.7, z, 0.1, 1.05, 0.1, 0, 0xe8d8c0); for (const y of [0.7, 1.2]) this.sink.box('planks', x, y, 474, 0.07, 0.09, 60, 0, 0xe8d8c0, 0.4); }
    this.physics.addBox(60, 0.7, 503.8, 4.5, 0.55, 0.08); this.sink.box('planks', 60, 1.2, 503.8, 8.7, 0.09, 0.07, 0, 0xe8d8c0, 0.4);
    // Big wheel at the western end of the promenade.
    const w = new THREE.Group(), wx = -96, wz = 441, R = 17, steel = this.material('wheelSteel'), pods = [0xd9482b, 0xf2b544, 0x2f7a8a, 0xf0ece2];
    for (const z of [-1.3, 1.3]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.2, 8, 72), steel); ring.position.z = z; w.add(ring); const ring2 = new THREE.Mesh(new THREE.TorusGeometry(R * 0.6, 0.11, 6, 60), steel); ring2.position.z = z; w.add(ring2); }
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.2832, spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, R, 6), steel); spoke.position.set((Math.cos(a) * R) / 2, (Math.sin(a) * R) / 2, 0); spoke.rotation.z = a - Math.PI / 2; w.add(spoke); const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.95, 0.8, 5, 14), new THREE.MeshStandardMaterial({ color: pods[i % 4], roughness: 0.35 })); pod.position.set(Math.cos(a) * R, Math.sin(a) * R, 0); pod.name = 'pod'; pod.castShadow = true; w.add(pod); }
    w.position.set(wx, R + 3.4, wz); this.wheel = w; this.scene.add(w);
    for (const s of [-1, 1]) for (const o of [-8, 8]) this.sink.beam('metal', [wx + o, 0, wz + s * 3], [wx, R + 3.4, wz + s * 1.9], 0.3, 0xf0f2f2, 8);
    this.sink.beam('metal', [wx, R + 3.4, wz - 2.4], [wx, R + 3.4, wz + 2.4], 0.6, 0xd9482b, 12); this.physics.addBox(wx, 1.5, wz, 9, 1.5, 3.4); this.taken.push({ x: wx, z: wz, hw: 11, hd: 5, rot: 0 });
    this.lamps.push({ x: wx, z: wz - 2, r: 24, color: '255,190,170', power: 0.8 });
    // Dock cranes beside the river.
    for (const z of [40, 96]) { const x = 482; for (const dx of [-6, 6]) for (const dz of [-5, 5]) this.sink.box('painted', x + dx, 9, z + dz, 0.9, 18, 0.9, 0, 0xd98a2b); this.sink.box('painted', x, 18.3, z, 14, 1.2, 11.4, 0, 0xd98a2b, 1, { bottom: true }); this.sink.box('painted', x - 13, 20, z, 46, 1.3, 1.6, 0, 0xd98a2b, 1, { bottom: true }); this.sink.beam('metal', [x + 2, 28, z], [x - 34, 20.6, z], 0.1, 0x2c3336); this.sink.box('painted', x + 2, 24, z, 1, 8, 1, 0, 0xd98a2b); this.sink.beam('metal', [x - 24, 19.6, z], [x - 24, 6, z], 0.05, 0x2c3336); this.physics.addBox(x, 5, z, 6.6, 5, 5.6); this.taken.push({ x, z, hw: 9, hd: 8, rot: 0 }); }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) this.build.containers(488 + j * 7, 122 + i * 4.4, 0, this.rng, this.rng.int(1, 4)); this.taken.push({ x: 495, z: 128, hw: 13, hd: 11, rot: 0 });
    // Gasworks tanks and chimneys.
    for (const [x, z, rad] of [[590, 215, 9], [614, 218, 7], [568, 222, 6]]) { this.sink.tube('corrugated', x, 0, z, rad, rad, 9, 28, 0xd8d6cc); this.physics.addCylinder(x, 4.5, z, 4.5, rad); this.taken.push({ x, z, hw: rad + 1, hd: rad + 1, rot: 0 }); }
    for (const x of [660, 676]) { this.sink.tube('brickWall', x, 0, 205, 2.4, 1.5, 38, 16, 0xa8604a); this.sink.box('beacon', x, 38.4, 205, 0.5, 0.5, 0.5); this.physics.addCylinder(x, 8, 205, 8, 2.3); }
    this.scenic.push({ x: 160, z: 424, r: 22, name: 'Bay Lighthouse' }, { x: -96, z: 424, r: 24, name: 'The Quay big wheel' }, { x: RIVER.x, z: -30, r: 26, name: 'Grand Avenue Bridge' }, { x: -400, z: -384, r: 34, name: 'Hillfoot Tunnel' }, { x: 520, z: 85, r: 26, name: 'Ironworks cranes' }, { x: 20, z: 352, r: 26, name: 'Highway overlook' }, { x: 60, z: 460, r: 14, name: 'Quay pier' });
  }

  /** Woods on the hills, riverside trees and roundabout planting. */
  private greenery() {
    const r = this.rng;
    for (let i = 0; i < 3400; i++) {
      const x = r.range(-840, 1040), z = r.range(-700, 340), near = this.roads.nearest(x, z, 1);
      if (near && near.dist < 24) continue;
      const inside = x > -520 && x < 720 && z > -366 && z < 335, city = x > -205 && x < 345 && z > -240 && z < 270, h = this.terrain.height(x, z);
      if (h < -0.4 || city || Math.abs(x - RIVER.x) < 60) continue;
      if (this.roads.inTunnel(x, z) && h < 12) continue;
      if (inside) { if (r.chance(0.6)) continue; const rect = { x, z, hw: 2, hd: 2, rot: 0 }; if (this.taken.some((t) => Math.abs(t.x - x) + Math.abs(t.z - z) < 70 && rectsOverlap(t, rect, 0.5))) continue; this.physics.addCylinder(x, h + 1.4, z, 1.5, 0.24); }
      else if (near) this.physics.addCylinder(x, h + 1.4, z, 1.5, 0.24);
      this.props.add(h > 6 || !inside ? r.pick(['pine', 'pine', 'pine', 'treeC']) : r.pick(['treeC', 'treeA', 'treeB']), x, h - 0.15, z, r.range(0, 6), r.range(0.8, 1.5));
    }
    for (let z = -290; z < 325; z += 14) { const x = 368; if (Math.abs(z + 30) < 18 || Math.abs(z - 170) < 16) continue; this.props.add('treeA', x, -0.05, z, z, r.range(0.9, 1.2)); this.physics.addCylinder(x, 1.4, z, 1.5, 0.2); if (r.chance(0.5)) this.props.add('bench', 379, KERB, z + 6, Math.PI / 2); if (Math.round(z) % 4 === 0) { this.props.add('gardenLamp', 390, KERB, z); this.lamps.push({ x: 390, z, r: 12, color: '255,224,184', power: 0.6 }); } }
    for (let x = -130; x < 185; x += 13) { if (Math.abs(x - 60) < 8 || Math.abs(x + 96) < 14) continue; this.props.add('palm', x, 0, 443.5, x, r.range(0.9, 1.15)); this.physics.addCylinder(x, 2, 443.5, 2, 0.2); if (r.chance(0.5)) this.props.add('bench', x + 5, KERB, 440, 0); this.props.add('gardenLamp', x + 8, KERB, 444); this.lamps.push({ x: x + 8, z: 443, r: 12, color: '255,224,184', power: 0.6 }); }
    for (const n of this.roads.nodes.values()) if (n.kind === 'roundabout') { this.props.add('treeC', n.x, 0.4, n.z, 1, 1.1); this.physics.addCylinder(n.x, 2, n.z, 2, 0.35); for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28; this.props.add('bush', n.x + Math.cos(a) * 6, 0.3, n.z + Math.sin(a) * 6, a, 1.2); } }
  }
}
/** Text on the overhead signs, keyed by road and direction. */
const HIGHWAY_SIGNS: Record<string, string[]> = {
  'HN-HE1': ['Ironworks', 'Grand Avenue East'], 'HN-HE-1': ['Downtown', 'Central Avenue'], 'HE-HS1': ['Market Quarter', 'The Quay'], 'HE-HS-1': ['Ironworks', 'Grand Avenue East'],
  'HT-HW1': ['Westfield', 'Hillfoot Tunnel'], 'HT-HW-1': ['Market Quarter', 'Parkside Road'], 'HW-HN1': ['Hillfoot Tunnel', 'Downtown'], 'HW-HN-1': ['Westfield', 'Grand Avenue West'], 'HS-HT1': ['Parkside Road', 'Westfield'], 'HS-HT-1': ['Lantern Street', 'Ironworks'],
};
