import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/math';
import type { Obstacle } from '../traffic/TrafficManager';
import { KERB } from '../world/RoadMesh';
import { Path, type PathPoint, type RoadNode, type RoadSystem } from '../world/RoadSystem';
import type { TrafficSignals } from '../world/TrafficSignals';
import { CharacterRig, randomLook, type Look, type Pose } from './CharacterRig';

interface Spot { x: number; z: number; links: Link[] }
interface Link { path: Path; to: Spot; from: Spot; crossing: RoadNode | null }
interface Walker {
  active: boolean; link: Link; s: number; speed: number; v: number; side: number; push: number; look: Look; pose: Pose; wait: number;
  state: 'walk' | 'wait' | 'flee' | 'down'; timer: number; vx: number; vz: number; seen: boolean;
}
const MAX = 56;

/** People walking the pavements. They wait at crossings, keep apart and get out of the way of cars. */
export class PedestrianManager {
  population = 40;
  readonly walkers: Walker[] = [];
  onScare: (x: number, z: number) => void = () => {};
  readonly rig: CharacterRig;
  private readonly spots: Spot[] = []; private readonly links: Link[] = []; private readonly starts: { link: Link; s: number; x: number; z: number }[] = [];
  private readonly at: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 }; private spawnTimer = 0;
  private readonly hazardPool: Obstacle[] = [];

  constructor(roads: RoadSystem, private readonly signals: TrafficSignals, scene: THREE.Object3D) {
    this.rig = new CharacterRig(scene, MAX + 1);
    this.network(roads);
    for (const link of this.links) if (!link.crossing) for (let s = 2; s < link.path.length; s += 9) { const p = link.path.at(s, this.at); this.starts.push({ link, s, x: p.x, z: p.z }); }
    for (let i = 0; i < MAX; i++) this.walkers.push({ active: false, link: this.links[0], s: 0, speed: 1.3, v: 0, side: 0, push: 0, look: randomLook(), pose: { x: 0, y: KERB, z: 0, heading: 0, phase: 0, gait: 0, fall: 0 }, wait: 0, state: 'walk', timer: 0, vx: 0, vz: 0, seen: true });
  }

  /** Pavement centre lines, corners and crossings as one walkable graph. */
  private network(roads: RoadSystem) {
    const join = (from: Spot, to: Spot, pts: { x: number; z: number }[], crossing: RoadNode | null = null) => {
      const path = new Path(pts.map((p) => ({ x: p.x, y: 0, z: p.z })));
      if (path.length < 0.5) return;
      for (const [a, b, q] of [[from, to, path], [to, from, new Path([...path.pts].reverse())]] as const) { const l: Link = { path: q, to: b, from: a, crossing }; a.links.push(l); this.links.push(l); }
    };
    const ends = new Map<string, Spot>(), lane = (h: number, sw: number) => h + Math.min(1.85, sw * 0.62);
    const spot = (x: number, z: number) => { const s: Spot = { x, z, links: [] }; this.spots.push(s); return s; };
    for (const e of roads.edges) {
      if (!e.spec.sidewalk) continue;
      const off = lane(e.spec.half, e.spec.sidewalk), a = e.trimA + 2.3, b = e.length - e.trimB - 2.3;
      for (const side of [1, -1]) {
        const p = e.offset(a, side * off), q = e.offset(b, side * off), s = spot(p.x, p.z), t = spot(q.x, q.z);
        ends.set(`${e.index}a${side}`, s); ends.set(`${e.index}b${side}`, t);
        join(s, t, e.slice(a, b).map((k) => ({ x: k.x - k.tz * side * off, z: k.z + k.tx * side * off })));
      }
    }
    for (const n of roads.nodes.values()) {
      const arms = n.arms.filter((a) => a.edge.spec.sidewalk);
      // Lateral +1 is the clockwise side looking out from the junction.
      const end = (arm: (typeof arms)[number], lat: 1 | -1) => ends.get(`${arm.edge.index}${arm.atStart ? 'a' : 'b'}${arm.atStart ? lat : -lat}`)!;
      n.arms.forEach((arm, i) => {
        const next = n.arms[(i + 1) % n.arms.length];
        if (n.arms.length < 2 || !arm.edge.spec.sidewalk || !next.edge.spec.sidewalk) return;
        const p = end(arm, 1), q = end(next, -1);
        if (n.kind === 'roundabout') {
          let a = Math.atan2(p.z - n.z, p.x - n.x), b = Math.atan2(q.z - n.z, q.x - n.x); while (b < a) b += Math.PI * 2;
          const pts = [p as { x: number; z: number }]; for (let k = 1; k < 8; k++) { const t = a + ((b - a) * k) / 8; pts.push({ x: n.x + Math.cos(t) * (n.radius + 2), z: n.z + Math.sin(t) * (n.radius + 2) }); } join(p, q, [...pts, q]); return;
        }
        const det = arm.dx * next.dz - arm.dz * next.dx;
        if (Math.abs(det) < 0.3) { join(p, q, [p, q]); return; }
        const t = ((q.x - p.x) * next.dz - (q.z - p.z) * next.dx) / det, mx = p.x + arm.dx * t, mz = p.z + arm.dz * t;
        join(p, q, [p, { x: mx + (p.x - mx) * 0.22, z: mz + (p.z - mz) * 0.22 }, { x: mx + (q.x - mx) * 0.22, z: mz + (q.z - mz) * 0.22 }, q]);
      });
      if (n.kind === 'signal' || n.kind === 'stop') for (const arm of arms) if (n.arms.length > 1) join(end(arm, 1), end(arm, -1), [end(arm, 1), end(arm, -1)], n);
    }
  }

  populate(x: number, z: number) { for (const w of this.walkers) w.active = false; for (let i = 0; i < 1500 && this.count < this.population; i++) this.trySpawn(x, z, 8, 110, null); }
  get count() { return this.walkers.reduce((n, w) => n + (w.active ? 1 : 0), 0); }
  private trySpawn(x: number, z: number, min: number, max: number, cam: THREE.Frustum | null) {
    const s = this.starts[Math.floor(Math.random() * this.starts.length)], d = Math.hypot(s.x - x, s.z - z);
    if (d < min || d > max || (cam && d < 85 && cam.containsPoint(v3.set(s.x, 1, s.z)))) return;
    const w = this.walkers.find((k) => !k.active);
    if (!w) return;
    Object.assign(w, { active: true, link: s.link, s: s.s, speed: 1.05 + Math.random() * 0.55, v: 1.2, side: (Math.random() - 0.5) * 0.7, push: 0, state: 'walk', timer: 0, wait: 0 });
    w.look = randomLook(); w.pose.phase = Math.random() * 6; w.pose.fall = 0; this.locate(w, 1);
  }
  private locate(w: Walker, dt: number) {
    const p = w.link.path.at(w.s, this.at), off = w.side + w.push, h = Math.atan2(p.tx, p.tz), onRoad = w.link.crossing && w.s > 1.2 && w.s < w.link.path.length - 1.2;
    w.pose.x = p.x - p.tz * off; w.pose.z = p.z + p.tx * off; w.pose.y += ((onRoad ? 0.01 : KERB) - w.pose.y) * damp(12, dt);
    w.pose.heading += wrapAngle(h - w.pose.heading) * damp(7, dt);
  }

  /** `cars` are the vehicles near enough to matter; `player` is the car the player drives, when moving. */
  update(dt: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, player: Obstacle | null, cars: readonly { active: boolean; obstacle: Obstacle }[]) {
    frustum.setFromProjectionMatrix(mat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if ((this.spawnTimer -= dt) <= 0) { this.spawnTimer = 0.2; for (let i = 0; i < 14 && this.count < this.population; i++) this.trySpawn(focus.x, focus.z, 45, 125, frustum); }
    for (const w of this.walkers) {
      if (!w.active) continue;
      const p = w.pose, d = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (d > 150 || (this.count > this.population && d > 60)) { w.active = false; continue; }
      if (player && w.state !== 'down') this.dodge(w, player);
      if (w.state === 'down') {
        w.timer -= dt; const k = Math.exp(-2.6 * dt); w.vx *= k; w.vz *= k; p.x += w.vx * dt; p.z += w.vz * dt; p.gait = 0; p.y += (0.02 - p.y) * damp(9, dt);
        p.fall += ((w.timer > 0.9 ? 1 : 0) - p.fall) * damp(w.timer > 0.9 ? 9 : 4, dt);
        if (w.timer <= 0) this.rejoin(w);
        continue;
      }
      if (w.state === 'flee') {
        w.timer -= dt; p.x += w.vx * dt; p.z += w.vz * dt; p.phase += dt * 13; p.gait += (1.9 - p.gait) * damp(10, dt); p.heading += wrapAngle(Math.atan2(w.vx, w.vz) - p.heading) * damp(12, dt);
        if (w.timer <= 0) this.rejoin(w);
        continue;
      }
      this.walk(w, dt, cars, player);
    }
  }
  private walk(w: Walker, dt: number, cars: readonly { active: boolean; obstacle: Obstacle }[], player: Obstacle | null) {
    const p = w.pose, hx = Math.sin(p.heading), hz = Math.cos(p.heading);
    let want = w.speed;
    // Drift back into step after a dodge, and pass oncoming people on the right.
    let push = 0;
    for (const o of this.walkers) if (o !== w && o.active) { const dx = o.pose.x - p.x, dz = o.pose.z - p.z, d2 = dx * dx + dz * dz; if (d2 > 4 || d2 < 1e-4) continue; const f = dx * hx + dz * hz, r = dx * -hz + dz * hx; if (f > 0 && Math.abs(r) < 0.55) { push += r > -0.05 ? -0.45 : 0.45; if (o.v < w.v && f < 0.8) want *= 0.7; } }
    w.push += (clamp(push, -0.6, 0.6) - w.push) * damp(2.5, dt);
    if (w.link.crossing) for (const c of [...cars.filter((k) => k.active).map((k) => k.obstacle), ...(player ? [player] : [])]) { const dx = c.x - p.x, dz = c.z - p.z, f = dx * hx + dz * hz, r = Math.abs(dx * hz - dz * hx); if (f > 0 && f < 2.6 && r < c.half + 0.5) want = 0; }
    if (w.state === 'wait') { want = 0; if (this.mayCross(w, cars, player)) w.state = 'walk'; }
    w.v += (want - w.v) * damp(6, dt); w.s += w.v * dt; p.gait += (Math.min(1, w.v / 1.1) - p.gait) * damp(8, dt); p.phase += w.v * dt * 4.35;
    if (w.s >= w.link.path.length) {
      const from = w.link, options = from.to.links.filter((l) => l.to !== from.from);
      const k = options.length ? options : from.to.links, pick = k[Math.floor(Math.random() * k.length)], prefer = k.filter((l) => !l.crossing), next = pick.crossing && Math.random() < 0.45 && prefer.length ? prefer[Math.floor(Math.random() * prefer.length)] : pick;
      w.link = next; w.s = 0;
      if (next.crossing) w.state = 'wait';
    }
    if (w.state !== 'wait') this.locate(w, dt);
  }
  private mayCross(w: Walker, cars: readonly { active: boolean; obstacle: Obstacle }[], player: Obstacle | null) {
    const n = w.link.crossing!;
    if (n.kind === 'signal') return this.signals.canWalk(n);
    const m = w.link.path.at(w.link.path.length / 2, this.at), mx = m.x, mz = m.z;
    const danger = (o: Obstacle) => { const dx = mx - o.x, dz = mz - o.z, d = Math.hypot(dx, dz), sp = Math.hypot(o.vx, o.vz); return d < 9 || (d < 42 && sp > 1 && (o.vx * dx + o.vz * dz) / (sp * d) > 0.75); };
    return !(player && danger(player)) && !cars.some((c) => c.active && danger(c.obstacle));
  }
  /** Jump clear of the player's car, or be knocked down if there was no time. */
  private dodge(w: Walker, c: Obstacle) {
    const p = w.pose, dx = p.x - c.x, dz = p.z - c.z, f = dx * c.hx + dz * c.hz, r = dx * -c.hz + dz * c.hx, sp = Math.hypot(c.vx, c.vz), hw = c.r + 0.02;
    if (Math.abs(f) > 30 || Math.abs(r) > 5) return;
    if (Math.abs(f) < c.half + 0.25 && Math.abs(r) < hw + 0.2) {
      if (sp > 2.5) { w.state = 'down'; w.timer = 3.4; const s = Math.sign(r) || 1; w.vx = c.vx * 0.55 - c.hz * s * 2; w.vz = c.vz * 0.55 + c.hx * s * 2; this.onScare(p.x, p.z); }
      else { const s = Math.sign(r) || 1; p.x += -c.hz * s * (hw + 0.22 - Math.abs(r)); p.z += c.hx * s * (hw + 0.22 - Math.abs(r)); }
      return;
    }
    const dir = Math.sign(c.vx * c.hx + c.vz * c.hz), time = sp > 2.5 && f * dir > 0 ? (Math.abs(f) - c.half) / sp : 99;
    if (time < 1.15 && Math.abs(r) < hw + 0.75 && w.state !== 'flee') { const s = Math.sign(r) || (Math.random() < 0.5 ? 1 : -1); w.state = 'flee'; w.timer = 0.75; w.vx = -c.hz * s * 4.6; w.vz = c.hx * s * 4.6; this.onScare(p.x, p.z); }
  }
  /** Walk back to the nearest pavement after running or falling. */
  private rejoin(w: Walker) {
    let best = 1e9, pick = this.starts[0];
    for (const s of this.starts) { const d = Math.hypot(s.x - w.pose.x, s.z - w.pose.z); if (d < best) { best = d; pick = s; } }
    const to = pick.link, end = to.path.at(Math.min(pick.s + 3, to.path.length), this.at);
    const back: Link = { path: new Path([{ x: w.pose.x, y: 0, z: w.pose.z }, { x: end.x, y: 0, z: end.z }]), to: to.to, from: to.from, crossing: null };
    const rest = to.path, s0 = Math.min(pick.s + 3, rest.length), tail = rest.pts.filter((_, i) => rest.cum[i] > s0);
    back.path = new Path([{ x: w.pose.x, y: 0, z: w.pose.z }, { x: end.x, y: 0, z: end.z }, ...tail]);
    w.link = back; w.s = 0; w.side = w.push = 0; w.state = 'walk'; w.v = 0.4; w.pose.fall = 0;
  }
  /** People standing in the road, for traffic to stop for. */
  onRoad(): Obstacle[] {
    let i = 0;
    for (const w of this.walkers) if (w.active && ((w.link.crossing && w.state === 'walk') || w.state === 'down')) { const o = (this.hazardPool[i++] ??= { x: 0, z: 0, vx: 0, vz: 0, r: 0.4, half: 0.3, hx: 0, hz: 1, y: 0 }); o.x = w.pose.x; o.z = w.pose.z; }
    this.hazardPool.length = i;
    return this.hazardPool;
  }
  draw(camera: THREE.PerspectiveCamera, extra: { pose: Pose; look: Look } | null, range: number) {
    this.rig.begin();
    if (extra) this.rig.add(extra.pose, extra.look);
    for (const w of this.walkers) if (w.active && Math.hypot(w.pose.x - camera.position.x, w.pose.z - camera.position.z) < 135 * range) this.rig.add(w.pose, w.look);
    this.rig.end();
  }
}
const v3 = new THREE.Vector3(), frustum = new THREE.Frustum(), mat = new THREE.Matrix4();
