import * as THREE from 'three';
import { Rng, clamp, wrapAngle } from '../core/math';
import type { SaveData } from '../core/SaveManager';
import type { CityGenerator, Place } from '../world/CityGenerator';
import type { RoadSystem } from '../world/RoadSystem';

export type ActivityKind = 'parking' | 'checkpoint' | 'sprint';
export interface Activity {
  id: string; kind: ActivityKind; name: string; blurb: string;
  start: { x: number; z: number; heading: number };
  gates: { x: number; z: number; heading: number }[];
  /** Gold, silver and bronze limits in seconds. Empty when there is no clock to beat. */
  times: number[]; bay?: { x: number; y: number; z: number; rot: number };
}
export interface Runner { x: number; y: number; z: number; heading: number; speed: number; length: number; width: number; handbrake: boolean; walking: boolean }
export interface Result { activity: Activity; time: number; medal: number; best: boolean; detail: string }
export const MEDALS = ['No medal', 'Bronze', 'Silver', 'Gold'];
const TOKENS = 24;

/** Optional things to do. Nothing starts unless the player asks, and quitting drops straight back to free driving. */
export class ActivityManager {
  readonly list: Activity[] = [];
  readonly tokens: { x: number; z: number; y: number; taken: boolean }[] = [];
  current: Activity | null = null;
  gate = 0; time = 0; countdown = 0; hold = 0; hits = 0;
  onToken: (n: number, total: number) => void = () => {};
  onScenic: (p: Place, n: number, total: number) => void = () => {};
  onGate: (i: number, n: number) => void = () => {};
  onFinish: (r: Result) => void = () => {};
  onFail: (why: string) => void = () => {};
  onCount: (n: number) => void = () => {};
  private readonly coins: THREE.InstancedMesh; private readonly starts = new THREE.Group(); private readonly markers: THREE.Mesh[] = []; private readonly bayMark: THREE.Group;
  private readonly pillars: THREE.MeshBasicMaterial; private readonly m = new THREE.Matrix4(); private spin = 0;

  constructor(private readonly roads: RoadSystem, private readonly city: CityGenerator, private readonly save: SaveData, scene: THREE.Object3D) {
    this.define(); this.scatter();
    const coin = new THREE.CylinderGeometry(0.62, 0.62, 0.13, 4, 1).rotateX(Math.PI / 2).rotateZ(Math.PI / 4).scale(0.8, 1.15, 1);
    this.coins = new THREE.InstancedMesh(coin, new THREE.MeshStandardMaterial({ color: 0xffb347, metalness: 0.7, roughness: 0.2, emissive: 0xff7a1a, emissiveIntensity: 0.55 }), TOKENS);
    this.coins.frustumCulled = false; scene.add(this.coins, this.starts);
    this.pillars = this.glow(0xff5a36, 0.55);
    for (let i = 0; i < 2; i++) { const k = new THREE.Mesh(this.gateShape(), i ? this.glow(0xffffff, 0.22) : this.pillars); k.visible = false; k.renderOrder = 8; scene.add(k); this.markers.push(k); }
    this.bayMark = new THREE.Group();
    const frame = new THREE.MeshBasicMaterial({ color: 0xff5a36 });
    for (const [w, d, x, z] of [[2.7, 0.12, 0, 2.55], [2.7, 0.12, 0, -2.55], [0.12, 5.2, 1.35, 0], [0.12, 5.2, -1.35, 0]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), frame); b.position.set(x, 0.03, z); this.bayMark.add(b); }
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 14, 20, 1, true).translate(0, 7, 0), this.glow(0xff5a36, 0.4)); this.bayMark.add(col); this.bayMark.visible = false; scene.add(this.bayMark);
    const colors: Record<ActivityKind, number> = { parking: 0x4aa3ff, checkpoint: 0x3ddc97, sprint: 0xff5a36 };
    for (const a of this.list) { const s = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 2.6, 40, 1, true).translate(0, 1.3, 0), this.glow(colors[a.kind], 0.5)); s.position.set(a.start.x, 0.02, a.start.z); s.renderOrder = 8; this.starts.add(s); }
  }
  /** Vertical fade, additive, no depth write: reads as light rather than a solid. */
  private glow(color: number, opacity: number) {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = uv.y;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <opaque_fragment>', 'diffuseColor.a *= pow(clamp(1.-vH,0.,1.),1.6);\n#include <opaque_fragment>'); };
    return m;
  }
  private gateShape() { const p: THREE.BufferGeometry[] = []; const g = new THREE.CylinderGeometry(5, 5, 5, 48, 1, true).translate(0, 2.5, 0); p.push(g); return p[0]; }

  private route(ids: string[]) {
    const gates: Activity['gates'] = []; let length = 0;
    for (let i = 1; i < ids.length; i++) {
      const e = this.roads.edges.find((k) => (k.def.a === ids[i - 1] && k.def.b === ids[i]) || (k.def.b === ids[i - 1] && k.def.a === ids[i]));
      if (!e) throw new Error(`No road ${ids[i - 1]} to ${ids[i]}`);
      const fwd = e.def.a === ids[i - 1], n = e.length > 520 ? 3 : 1; length += e.length;
      for (let k = 1; k <= n; k++) { const t = n === 1 ? (i === ids.length - 1 ? 0.7 : 0.5) : k / (n + 0.6), s = fwd ? e.length * t : e.length * (1 - t), off = e.spec.lanes.reduce((a, b) => a + b, 0) / e.spec.lanes.length, p = e.offset(s, fwd ? off : -off); gates.push({ x: p.x, z: p.z, heading: Math.atan2(fwd ? p.tx : -p.tx, fwd ? p.tz : -p.tz) }); }
    }
    return { gates, length };
  }
  private startOn(a: string, b: string, t: number) { const e = this.roads.edges.find((k) => k.def.a === a && k.def.b === b)!, p = e.offset(e.length * t, e.spec.lanes[e.spec.lanes.length - 1]); return { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) }; }

  private define() {
    const tour = (id: string, name: string, blurb: string, ids: string[]) => { const { gates } = this.route(ids), first = gates.shift()!; this.list.push({ id, kind: 'checkpoint', name, blurb, start: first, gates, times: [] }); };
    const sprint = (id: string, name: string, blurb: string, ids: string[], pace: number) => { const { gates, length } = this.route(ids), first = gates.shift()!; this.list.push({ id, kind: 'sprint', name, blurb, start: first, gates, times: [length / pace, length / (pace * 0.84), length / (pace * 0.68)].map(Math.round) }); };
    tour('grand', 'Grand Avenue tour', 'Downtown, the cable bridge and back through the docks. No clock.', ['B3', 'C3', 'D3', 'E3', 'F3', 'G3', 'G5', 'F5', 'E5', 'D5', 'C5', 'C4']);
    tour('hills', 'Westfield loop', 'Quiet lanes and tight bends. Keep it tidy. No clock.', ['A3', 'W1', 'W3', 'W4', 'W2', 'W6', 'W5', 'A5', 'A4', 'A3']);
    sprint('ring', 'Ring Highway run', 'Flat out round the northern half, through the tunnel.', ['HW', 'HN', 'HE'], 38);
    sprint('grid', 'Exchange dash', 'Eight corners between the towers.', ['C5', 'C4', 'D4', 'D3', 'E3', 'E4', 'F4', 'F5', 'E5'], 16);
    sprint('docks', 'Dockyard sprint', 'Around the Ironworks sheds.', ['G3', 'G2', 'I2', 'I3', 'I5', 'G5', 'G3'], 18);
    // One parking bay per car park, each picked for a different difficulty.
    const near = (x: number, z: number) => [...this.city.openBays].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
    const park = (id: string, name: string, blurb: string, start: Activity['start'], bay: ReturnType<typeof near>, times: number[]) => this.list.push({ id, kind: 'parking', name, blurb, start, gates: [], times, bay });
    park('park1', 'Market Street parking', 'A free bay, plenty of room. Stop inside the lines.', this.startOn('C5', 'D5', 0.82), near(73, 125), [22, 34, 60]);
    park('park2', 'Riverside parking', 'Tighter, with cars on both sides.', this.startOn('F2', 'F3', 0.3), near(303, -80), [24, 38, 65]);
    park('park3', 'Quay parking', 'Far corner of the seafront car park.', this.startOn('Q0', 'QE', 0.3), near(150, 400), [26, 40, 70]);
  }
  private scatter() {
    const r = new Rng(314), pts: { x: number; z: number; y: number }[] = [];
    const usable = this.roads.edges.filter((e) => e.length > 60);
    for (let i = 0; i < 4000 && pts.length < TOKENS; i++) {
      const e = usable[r.int(0, usable.length - 1)], s = r.range(e.trimA + 10, e.length - e.trimB - 10), lane = r.pick(e.spec.lanes), p = e.offset(s, r.chance(0.5) ? lane : -lane);
      if (pts.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 125) && this.list.every((a) => Math.hypot(a.start.x - p.x, a.start.z - p.z) > 25)) pts.push({ x: p.x, z: p.z, y: p.y });
    }
    pts.forEach((p, i) => this.tokens.push({ ...p, taken: this.save.progress.tokens.includes(i) }));
  }

  near(r: Runner): Activity | null { return this.current || r.walking ? null : this.list.find((a) => Math.hypot(a.start.x - r.x, a.start.z - r.z) < 5) ?? null; }
  begin(a: Activity) { this.current = a; this.gate = 0; this.time = 0; this.hold = 0; this.hits = 0; this.countdown = a.kind === 'parking' ? 0 : 3.2; this.lastCount = 4; }
  quit() { this.current = null; }
  get target(): { x: number; z: number } | null { const a = this.current; return !a ? null : a.bay ?? a.gates[this.gate] ?? null; }
  /** True while the start countdown should hold the car. */
  get locked() { return !!this.current && this.countdown > 0; }
  private lastCount = 4;

  update(dt: number, r: Runner) {
    this.spin += dt;
    this.collect(r); this.discover(r); this.draw(r);
    const a = this.current;
    if (!a) return;
    if (this.countdown > 0) { this.countdown -= dt; const n = Math.ceil(this.countdown); if (n !== this.lastCount && n <= 3) { this.lastCount = n; this.onCount(Math.max(0, n)); } return; }
    if (r.walking) return;
    this.time += dt;
    if (a.kind === 'parking') this.park(a, r, dt);
    else {
      const g = a.gates[this.gate];
      if (Math.hypot(g.x - r.x, g.z - r.z) < 6.5) { this.gate++; if (this.gate >= a.gates.length) { this.finish(a, a.kind === 'checkpoint' ? (this.hits === 0 ? 3 : this.hits < 3 ? 2 : 1) : this.medal(a), a.kind === 'checkpoint' ? (this.hits ? `${this.hits} contact${this.hits > 1 ? 's' : ''}` : 'Clean drive') : ''); return; } this.onGate(this.gate, a.gates.length); }
      if (a.times.length && this.time > a.times[2] * 1.35) { this.current = null; this.onFail('Out of time'); }
    }
  }
  private medal(a: Activity) { return this.time <= a.times[0] ? 3 : this.time <= a.times[1] ? 2 : this.time <= a.times[2] ? 1 : 0; }
  /** 0..1 score for how squarely the car sits in the bay. */
  parkingFit(r: Runner): number {
    const b = this.current?.bay; if (!b) return 0;
    const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = r.x - b.x, dz = r.z - b.z, lx = dx * c - dz * s, lz = dx * s + dz * c, turn = Math.abs(wrapAngle((r.heading - b.rot) * 2)) / 2;
    if (Math.abs(lx) > 1.1 || Math.abs(lz) > 1.6 || turn > 0.3) return 0;
    return clamp(1 - Math.abs(lx) / 1.6 - Math.abs(lz) / 3.6 - turn * 1.2, 0.05, 1);
  }
  private park(a: Activity, r: Runner, dt: number) {
    const fit = this.parkingFit(r);
    this.hold = fit > 0 && Math.abs(r.speed) < 0.35 ? this.hold + dt : 0;
    if (this.hold > 1.2) { const m = this.hits > 1 ? 1 : fit > 0.72 ? 3 : fit > 0.5 ? 2 : 1; this.finish(a, Math.min(m, Math.max(1, this.medal(a))), `${Math.round(fit * 100)}% straight${this.hits ? `, ${this.hits} contact${this.hits > 1 ? 's' : ''}` : ''}`); }
  }
  private finish(a: Activity, medal: number, detail: string) {
    const p = this.save.progress, best = p.best[a.id] === undefined || this.time < p.best[a.id];
    if (best) p.best[a.id] = this.time;
    p.medals[a.id] = Math.max(p.medals[a.id] ?? 0, medal);
    this.current = null; this.onFinish({ activity: a, time: this.time, medal, best, detail });
  }
  private collect(r: Runner) {
    this.tokens.forEach((t, i) => { if (!t.taken && Math.hypot(t.x - r.x, t.z - r.z) < 2.6 && Math.abs(t.y - r.y) < 3) { t.taken = true; this.save.progress.tokens.push(i); this.onToken(this.save.progress.tokens.length, this.tokens.length); } });
  }
  private discover(r: Runner) {
    for (const p of this.city.scenic) if (!this.save.progress.scenic.includes(p.name) && Math.hypot(p.x - r.x, p.z - r.z) < p.r) { this.save.progress.scenic.push(p.name); this.onScenic(p, this.save.progress.scenic.length, this.city.scenic.length); }
  }
  resetProgress() { for (const t of this.tokens) t.taken = false; }

  private draw(r: Runner) {
    this.tokens.forEach((t, i) => { const near = !t.taken && Math.hypot(t.x - r.x, t.z - r.z) < 260, k = near ? 1 : 0; this.m.makeRotationY(this.spin * 1.8 + i).scale(tmp.set(k, k, k)).setPosition(t.x, t.y + 1.25 + Math.sin(this.spin * 2 + i) * 0.14, t.z); this.coins.setMatrixAt(i, this.m); });
    this.coins.instanceMatrix.needsUpdate = true;
    this.starts.visible = !this.current;
    this.markers.forEach((g, i) => { const t = this.current?.gates[this.gate + i]; g.visible = !!t; if (t) { g.position.set(t.x, this.roads.nearest(t.x, t.z, 1)?.edge.at(this.roads.nearest(t.x, t.z, 1)!.s).y ?? 0, t.z); g.rotation.y = this.spin * 0.4; } });
    const b = this.current?.bay; this.bayMark.visible = !!b; if (b) { this.bayMark.position.set(b.x, b.y, b.z); this.bayMark.rotation.y = b.rot; }
  }
}
const tmp = new THREE.Vector3();
