import * as THREE from 'three';
import { G, RAPIER, groups, type Physics } from '../core/Physics';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';
import { CAR_COLORS } from '../world/CityGenerator';
import { patchWorld } from '../world/Materials';
import { Path, type Connector, type Lane, type PathPoint, type RoadNode, type RoadSystem } from '../world/RoadSystem';
import type { TrafficSignals } from '../world/TrafficSignals';
import { bodyFor, lampMaterial, paintMaterial, skinFor } from '../vehicles/CarVisual';
import { buildWheel } from '../vehicles/VehicleModel';
import { TRAFFIC_SHAPES } from '../vehicles/VehicleSpecs';

type Kind = keyof typeof TRAFFIC_SHAPES;
const KINDS: Kind[] = ['sedan', 'hatch', 'suv', 'van'];
/** Something drivers must not run into. */
export interface Obstacle { x: number; z: number; vx: number; vz: number; r: number; half: number; hx: number; hz: number; y: number }
type State = 'drive' | 'hit' | 'recover';

class Car {
  active = false; state: State = 'drive';
  lane!: Lane; conn: Connector | null = null; next: Connector | null = null; detour: Path | null = null; detourS = 0;
  s = 0; v = 0; cruise = 1; accel = 0; stuck = 0; rest = 0; age = 0; stopped = false; holding: RoadNode | null = null;
  spin = 0; braking = false; signal: 'left' | 'right' | null = null; hazard = false; honk = 0; steer = 0;
  readonly pos = new THREE.Vector3(); readonly quat = new THREE.Quaternion(); heading = 0;
  readonly obstacle: Obstacle = { x: 0, z: 0, vx: 0, vz: 0, r: 1, half: 2.2, hx: 0, hz: 1, y: 0 };
  readonly color = new THREE.Color(); taxi = false;
  constructor(readonly id: number, readonly kind: Kind, readonly body: InstanceType<typeof RAPIER.RigidBody>, readonly collider: number, readonly halfLen: number) {}
  get path() { return this.detour ?? this.conn?.path ?? this.lane.path; }
}
const FREE = groups(G.TRAFFIC, G.PLAYER | G.WALKER | G.PROP), LOOSE = groups(G.TRAFFIC, 0xffff);
const MAX = 40;

/**
 * City traffic. Cars follow lane paths with an intelligent-driver speed model, obey signals, give way,
 * and become ordinary physics objects when the player hits them. All cars come from a fixed pool.
 */
export class TrafficManager {
  readonly cars: Car[] = [];
  /** Player car, player on foot and pedestrians on the road. Refilled by the game each tick. */
  hazards: Obstacle[] = [];
  population = 28;
  onHonk: (p: THREE.Vector3) => void = () => {};
  private readonly spots: { lane: Lane; s: number; x: number; z: number }[] = [];
  private readonly holds = new Map<RoadNode, Car>();
  private readonly draw: Record<Kind, Record<'body' | 'tyre' | 'rim' | 'head' | 'tail' | 'left' | 'right', THREE.InstancedMesh>>;
  private readonly sign: THREE.InstancedMesh; private readonly beams: THREE.InstancedMesh; private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly headMat = lampMaterial(0xffffff, 0xfff0d8, 'head');
  private readonly frustum = new THREE.Frustum(); private readonly mat = new THREE.Matrix4(); private readonly at: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
  private blink = 0; private spawnTimer = 0; private readonly near: Obstacle[] = [];

  constructor(roads: RoadSystem, private readonly signals: TrafficSignals, private readonly physics: Physics, scene: THREE.Object3D) {
    for (const lane of roads.lanes) for (let s = 10; s < lane.path.length - 12; s += 11) { const p = lane.path.at(s, this.at); this.spots.push({ lane, s, x: p.x, z: p.z }); }
    for (let i = 0; i < MAX; i++) {
      const kind = KINDS[[0, 1, 0, 2, 1, 0, 3, 1, 2, 0][i % 10]], b = TRAFFIC_SHAPES[kind].body;
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setGravityScale(0).setTranslation(0, -60 - i * 5, 0).setEnabled(false).setCcdEnabled(true).setLinearDamping(0.1).setAngularDamping(0.9));
      const h = b.height * 0.36, col = physics.world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(b.width / 2 - 0.12, h - 0.12, b.length / 2 - 0.12, 0.12).setTranslation(0, h + 0.03, 0).setMass(TRAFFIC_SHAPES[kind].mass).setFriction(0.6).setRestitution(0.12)
          .setCollisionGroups(FREE).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(4000), body);
      this.cars.push(new Car(i, kind, body, col.handle, b.length / 2));
    }
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, shadow = false) => { const im = new THREE.InstancedMesh(g, m, n); im.frustumCulled = false; im.count = 0; im.castShadow = shadow; im.receiveShadow = true; im.setColorAt(0, WHITE); scene.add(im); return im; };
    const tyre = patchWorld(new THREE.MeshStandardMaterial({ color: 0x151516, roughness: 0.9 })), rim = patchWorld(new THREE.MeshStandardMaterial({ color: 0xa4a9ae, metalness: 0.75, roughness: 0.35 }));
    const tail = new THREE.MeshBasicMaterial(), turn = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.3, 0.1) });
    this.headMat.emissiveIntensity = 0;
    this.draw = Object.fromEntries(KINDS.map((k) => {
      const s = TRAFFIC_SHAPES[k], g = bodyFor(s.style, s.body, false), w = buildWheel(s.body.wheelRadius, s.body.wheelWidth, 1, false);
      return [k, { body: inst(g.body, paintMaterial(skinFor(s.style, s.body), 0xffffff), MAX, true), tyre: inst(w.tyre, tyre, MAX * 4, true), rim: inst(w.rim, rim, MAX * 4), head: inst(g.head, this.headMat, MAX), tail: inst(g.tail, tail, MAX), left: inst(g.turnL, turn, MAX), right: inst(g.turnR, turn, MAX) }];
    })) as TrafficManager['draw'];
    const board = new THREE.MeshStandardMaterial({ color: 0xfff1c8, emissive: 0xffc860, emissiveIntensity: 0.5 });
    this.sign = inst(new THREE.BoxGeometry(0.75, 0.17, 0.24), board, MAX);
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!;
    for (const o of [44, 84]) { const r = x.createRadialGradient(o, 92, 2, o, 70, 58); r.addColorStop(0, 'rgba(255,240,214,0.9)'); r.addColorStop(1, 'rgba(255,240,214,0)'); x.fillStyle = r; x.fillRect(0, 0, 128, 128); }
    this.beamMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.beams = inst(new THREE.PlaneGeometry(5.6, 13).rotateX(-Math.PI / 2).rotateY(Math.PI), this.beamMat, MAX); this.beams.receiveShadow = false; this.beams.renderOrder = 3;
  }

  /** Fill the streets around a point, ignoring what the camera can see. */
  populate(x: number, z: number) {
    for (const c of this.cars) this.retire(c);
    for (let i = 0; i < 900 && this.count < this.population; i++) this.trySpawn(x, z, 24, 235, null);
  }
  get count() { return this.cars.reduce((n, c) => n + (c.active ? 1 : 0), 0); }

  private trySpawn(x: number, z: number, min: number, max: number, camera: THREE.Camera | null) {
    const spot = this.spots[Math.floor(Math.random() * this.spots.length)], d = Math.hypot(spot.x - x, spot.z - z);
    if (d < min || d > max) return;
    if (camera && d < 175 && this.frustum.containsPoint(tmp.set(spot.x, 1, spot.z))) return;
    for (const c of this.cars) if (c.active && Math.hypot(c.pos.x - spot.x, c.pos.z - spot.z) < 17) return;
    for (const h of this.hazards) if (Math.hypot(h.x - spot.x, h.z - spot.z) < 17) return;
    const idle = this.cars.filter((c) => !c.active), c = idle[Math.floor(Math.random() * idle.length)];
    if (!c) return;
    Object.assign(c, { active: true, state: 'drive', lane: spot.lane, conn: null, detour: null, s: spot.s, cruise: 0.82 + Math.random() * 0.24, stuck: 0, rest: 0, age: 0, stopped: false, holding: null, hazard: false, honk: 0, accel: 0 });
    c.v = spot.lane.edge.spec.speed * 0.6; c.taxi = c.kind === 'sedan' && Math.random() < 0.3;
    c.color.set(c.taxi ? 0xe2a81c : CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)]);
    this.choose(c); this.place(c);
    c.body.setEnabled(true); c.body.setGravityScale(0, true); this.collide(c, FREE); this.drive(c);
  }
  private retire(c: Car) {
    this.release(c);
    if (!c.active) return;
    c.active = false; c.body.setEnabled(false);
  }
  private collide(c: Car, g: number) { this.physics.world.getCollider(c.collider)?.setCollisionGroups(g); }
  private release(c: Car) { if (c.holding && this.holds.get(c.holding) === c) this.holds.delete(c.holding); c.holding = null; }
  private choose(c: Car) {
    const o = c.lane.next, w = o.map((k) => (k.turn === 'straight' ? 1.5 : 1)), total = w.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    c.next = o[o.length - 1];
    for (let i = 0; i < o.length; i++) if ((r -= w[i]) <= 0) { c.next = o[i]; break; }
  }

  /** The player's car touched one of ours. */
  hit(collider: number, strength: number): THREE.Vector3 | null {
    const c = this.cars.find((k) => k.active && k.collider === collider);
    if (!c) return null;
    if (c.state !== 'hit') { c.state = 'hit'; c.detour = null; this.release(c); c.body.setGravityScale(1, true); this.collide(c, LOOSE); }
    c.rest = 0; c.hazard = strength > 0.12;
    return c.pos;
  }

  /** Decision and motion step at 60 Hz. */
  fixedUpdate(dt: number) {
    this.blink = (this.blink + dt * 1.4) % 1;
    for (const c of this.cars) if (c.active) { const o = c.obstacle; o.x = c.pos.x; o.y = c.pos.y; o.z = c.pos.z; o.hx = Math.sin(c.heading); o.hz = Math.cos(c.heading); o.half = c.halfLen; o.vx = o.hx * c.v; o.vz = o.hz * c.v; }
    for (const c of this.cars) {
      if (!c.active) continue;
      c.age += dt;
      if (c.state === 'hit') { this.settle(c, dt); continue; }
      const target = this.plan(c);
      c.accel = clamp(target, -8.5, 2.6);
      c.v = Math.max(0, c.v + c.accel * dt);
      c.braking = c.accel < -0.7 || c.v < 0.25;
      c.stuck = c.v < 0.3 ? c.stuck + dt : 0;
      c.s += c.v * dt; c.spin += (c.v * dt) / TRAFFIC_SHAPES[c.kind].body.wheelRadius;
      this.follow(c); this.place(c, dt); this.drive(c);
    }
  }

  private follow(c: Car) {
    while (c.s > c.path.length) {
      c.s -= c.path.length;
      if (c.detour) { c.detour = null; c.s += c.detourS; c.state = 'drive'; c.hazard = false; }
      else if (c.conn) { c.lane = c.conn.to; c.conn = null; this.release(c); this.choose(c); }
      else { c.conn = c.next; c.stopped = false; if (!c.conn) { this.retire(c); return; } }
    }
  }

  /** Pose from the path, using two points a wheelbase apart so long cars turn naturally. */
  private place(c: Car, dt = 0) {
    const wb = TRAFFIC_SHAPES[c.kind].body.wheelbase * 0.5;
    this.ahead(c, wb, this.at); const fx = this.at.x, fy = this.at.y, fz = this.at.z;
    this.ahead(c, -wb, this.at);
    const h = Math.atan2(fx - this.at.x, fz - this.at.z), turn = dt ? wrapAngle(h - c.heading) / dt : 0;
    if (dt) c.steer += (clamp((turn * wb * 2) / Math.max(c.v, 2), -0.5, 0.5) - c.steer) * damp(8, dt);
    c.heading = h; c.pos.set((fx + this.at.x) / 2, (fy + this.at.y) / 2, (fz + this.at.z) / 2);
    c.quat.setFromEuler(euler.set(-Math.atan2(fy - this.at.y, wb * 2) - clamp(c.accel, -6, 3) * -0.0045, h, clamp(turn * c.v, -5, 5) * 0.006, 'YXZ'));
  }
  /** A point `d` metres along the car's intended route, looking through the coming junction. */
  private ahead(c: Car, d: number, out: PathPoint) {
    let s = c.s + d, path = c.path;
    if (s < 0) { path.at(0, out); out.x += out.tx * s; out.z += out.tz * s; return out; }
    if (s > path.length && c.detour) { s = s - path.length + c.detourS; path = c.lane.path; }
    else if (s > path.length && c.conn) { s -= path.length; path = c.conn.to.path; }
    else if (s > path.length && c.next) { s -= path.length; path = c.next.path; if (s > path.length) { s -= path.length; path = c.next.to.path; } }
    return path.at(s, out);
  }
  private drive(c: Car) {
    c.body.setTranslation(c.pos, false); c.body.setRotation(c.quat, false);
    c.body.setLinvel({ x: Math.sin(c.heading) * c.v, y: 0, z: Math.cos(c.heading) * c.v }, true); c.body.setAngvel(ZERO, false);
  }

  /** Acceleration wanted right now: free-road speed, junction rules, then whatever is in the way. */
  private plan(c: Car): number {
    const limit = c.lane.edge.spec.speed * c.cruise, v = c.v;
    let v0 = limit;
    c.signal = null;
    if (c.state === 'recover') { v0 = 3.4; }
    else if (c.conn) { v0 = this.turnSpeed(c.conn, limit); this.indicate(c, c.conn); }
    // Slow for bends.
    this.ahead(c, 4, a1); this.ahead(c, 16 + v * 0.4, a2);
    const bend = Math.abs(wrapAngle(Math.atan2(a2.tx, a2.tz) - Math.atan2(a1.tx, a1.tz)));
    if (bend > 0.06 && !c.conn) v0 = Math.min(v0, Math.max(5, Math.sqrt((2.6 * (12 + v * 0.4)) / bend)));
    let acc = 1.9 * (1 - (v / Math.max(v0, 0.5)) ** 4);
    if (!c.conn && c.next && !c.detour) {
      const toLine = c.lane.stopAt - c.halfLen - c.s, toEnd = c.lane.path.length - c.s, vt = this.turnSpeed(c.next, limit);
      if (toEnd < 60) { this.indicate(c, c.next); if (v > vt) acc = Math.min(acc, (vt * vt - v * v) / (2 * Math.max(toEnd, 1))); }
      if (toLine > -4 && toLine < 70 && !this.mayEnter(c, toLine)) acc = Math.min(acc, this.idm(v, v0, Math.max(toLine + 1.4, 0.05), v));
    }
    const gap = this.obstruction(c);
    if (gap.d < 60) acc = Math.min(acc, this.idm(v, v0, gap.d, v - gap.v));
    return acc;
  }
  private turnSpeed(k: Connector, limit: number) { return k.node.kind === 'roundabout' ? 6 : k.turn === 'straight' ? limit : k.turn === 'left' ? 6.2 : 5; }
  private indicate(c: Car, k: Connector) { if (k.turn !== 'straight') c.signal = k.node.kind === 'roundabout' && c.conn && c.s < k.path.length * 0.5 ? null : k.turn; }
  /** Intelligent driver model braking term. */
  private idm(v: number, v0: number, gap: number, closing: number) {
    const want = 1.9 + Math.max(0, v * 1.25 + (v * closing) / (2 * Math.sqrt(1.9 * 2.8)));
    return 1.9 * (1 - (v / Math.max(v0, 0.5)) ** 4 - (want / Math.max(gap, 0.1)) ** 2);
  }

  private mayEnter(c: Car, toLine: number): boolean {
    const n = c.lane.to, k = c.next!, v = c.v;
    if (n.kind === 'signal') {
      const l = this.signals.forLane(c.lane);
      if (toLine < -1.5) return true;
      if (l === 'red') return false;
      if (l === 'yellow') return toLine < (v * v) / 6;
      if (toLine > 14) return true;
      return this.exitClear(c, k) && (k.turn !== 'left' || !this.oncoming(c, n));
    }
    if (n.kind === 'roundabout') return toLine > 9 || this.ringClear(c, n);
    if (toLine > 25) return true;
    // Stop sign: halt, then take the junction when it is free.
    if (!c.stopped) { if (toLine < 1.6 && v < 0.6) c.stopped = true; return false; }
    const held = this.holds.get(n);
    if (held) return held === c;
    for (const h of this.hazards) if (Math.hypot(h.x - n.x, h.z - n.z) < 9) return false;
    if (!this.exitClear(c, k)) return false;
    this.holds.set(n, c); c.holding = n;
    return true;
  }
  private exitClear(c: Car, k: Connector) {
    const p = k.to.path.at(5, a1);
    // Only the lane being entered counts: cars waiting in the opposite lane are just as close.
    for (const o of this.cars) if (o !== c && o.active && o.v < 1.5 && Math.abs((o.pos.x - p.x) * p.tz - (o.pos.z - p.z) * p.tx) < 1.5 && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 6.5) return false;
    return true;
  }
  private oncoming(c: Car, n: RoadNode) {
    const hx = Math.sin(c.heading), hz = Math.cos(c.heading);
    const against = (x: number, z: number, vx: number, vz: number) => {
      const sp = Math.hypot(vx, vz), rx = x - n.x, rz = z - n.z, along = rx * hx + rz * hz;
      return sp > 1 && (vx * hx + vz * hz) / sp < -0.7 && along > -4 && along < 14 + sp * 2.6 && Math.abs(rx * hz - rz * hx) < 14;
    };
    for (const o of this.cars) if (o !== c && o.active && !(o.conn ?? o.next)?.turn.startsWith('left') && against(o.pos.x, o.pos.z, o.obstacle.vx, o.obstacle.vz)) return true;
    return this.hazards.some((h) => h.half > 1 && against(h.x, h.z, h.vx, h.vz));
  }
  private ringClear(c: Car, n: RoadNode) {
    const mine = Math.atan2(c.pos.z - n.z, c.pos.x - n.x);
    const blocks = (x: number, z: number, v: number) => {
      const r = Math.hypot(x - n.x, z - n.z);
      if (r > n.radius + 1.5 || r < 6) return false;
      let up = Math.atan2(z - n.z, x - n.x) - mine;
      while (up < 0) up += Math.PI * 2;
      return up < 1.25 || (up > Math.PI * 2 - 0.42 && v < 2);
    };
    return !this.cars.some((o) => o !== c && o.active && blocks(o.pos.x, o.pos.z, o.v)) && !this.hazards.some((h) => h.half > 1 && blocks(h.x, h.z, Math.hypot(h.vx, h.vz)));
  }

  /** Nearest thing lying across the road the car is about to use. */
  private obstruction(c: Car): { d: number; v: number } {
    const look = 9 + c.v * 2.3, near = this.near; near.length = 0;
    for (const o of this.cars) if (o !== c && o.active && Math.abs(o.pos.x - c.pos.x) + Math.abs(o.pos.z - c.pos.z) < look * 1.45 + 6 && Math.abs(o.pos.y - c.pos.y) < 3 && !(c.stuck > 5 && o.stuck > 1 && o.id > c.id && o.state === 'drive' && (o.conn || c.conn))) near.push(o.obstacle);
    let me: Obstacle | null = null;
    for (const h of this.hazards) if (Math.abs(h.x - c.pos.x) + Math.abs(h.z - c.pos.z) < look * 1.45 + 6 && Math.abs(h.y - c.pos.y) < 3) { near.push(h); me ??= h; }
    let best = 999, vb = 0;
    if (near.length) {
      const width = TRAFFIC_SHAPES[c.kind].body.width / 2;
      for (let d = c.halfLen * 0.6; d < c.halfLen + look && best > 900; d += 1.6) {
        const p = this.ahead(c, d, a1);
        for (const o of near) {
          const reach = width + o.r + 0.28;
          for (const k of o.half > 1 ? CIRCLES : ONE) {
            const x = o.x + o.hx * o.half * k, z = o.z + o.hz * o.half * k, dx = x - p.x, dz = z - p.z;
            if (Math.abs(dx) > 3.5 || Math.abs(dz) > 3.5) continue;
            const along = dx * p.tx + dz * p.tz, side = Math.abs(dx * p.tz - dz * p.tx);
            if (side < reach && Math.abs(along) < 1.4) {
              const g = d + along - c.halfLen - (o.half > 1 ? 0.9 : o.r);
              if (g < best) { best = g; vb = o.vx * p.tx + o.vz * p.tz; if (o === me && o.half > 1 && c.v < 0.4 && best < 6 && Math.hypot(o.vx, o.vz) < 0.5) this.impatient(c); }
            }
          }
        }
      }
    }
    return { d: Math.max(best, 0.05), v: Math.max(vb, 0) };
  }
  private impatient(c: Car) { c.honk += 1 / 60; if (c.honk > 3.5) { c.honk = -6 - Math.random() * 6; this.onHonk(c.pos); if (!c.conn && !c.detour) this.overtake(c); } }
  /** Pull out round something parked in the lane, if the other side is clear. */
  private overtake(c: Car) {
    const L = 30, wide = 3.5;
    if (c.lane.path.length - c.s < L + 10 || c.lane.edge.def.type === 'highway') return;
    for (const o of [...this.cars.filter((k) => k !== c && k.active).map((k) => k.obstacle), ...this.hazards]) for (let d = -8; d < 62; d += 4) {
      const p = c.lane.path.at(c.s + d, a1); if (Math.hypot(o.x - (p.x + p.tz * wide), o.z - (p.z - p.tx * wide)) < 2.6) return;
    }
    const pts = []; for (let d = 0; d <= L; d += 1) { const p = c.lane.path.at(c.s + d, a1), k = wide * Math.min(smoothstep(0, 7, d), smoothstep(L, L - 10, d)); pts.push({ x: p.x + p.tz * k, y: p.y, z: p.z - p.tx * k }); }
    c.detour = new Path(pts); c.detourS = c.s + L; c.s = 0; c.state = 'recover'; c.signal = 'left';
  }

  /** After a crash: let physics play out, then steer back to the lane if the car still can. */
  private settle(c: Car, dt: number) {
    const t = c.body.translation(), r = c.body.rotation(), lv = c.body.linvel();
    c.pos.set(t.x, t.y, t.z); c.quat.set(r.x, r.y, r.z, r.w); tmp.set(0, 0, 1).applyQuaternion(c.quat); c.heading = Math.atan2(tmp.x, tmp.z);
    const sp = Math.hypot(lv.x, lv.z); c.v = sp; c.braking = true;
    c.rest = sp < 0.5 ? c.rest + dt : 0;
    if (c.pos.y < -8) { this.retire(c); return; }
    if (c.rest < 1.6) return;
    tmp.set(0, 1, 0).applyQuaternion(c.quat);
    if (tmp.y < 0.9) { c.stuck += dt; return; }
    let lane: Lane | null = null, best = 15, at = 0;
    for (const s of this.spots) { const d = Math.hypot(s.x - c.pos.x, s.z - c.pos.z); if (d < best + 8) { const p = s.lane.path.at(s.s, a1), dh = Math.abs(wrapAngle(Math.atan2(p.tx, p.tz) - c.heading)), score = d + dh * 6; if (dh < 1.75 && score < best + 8) { best = score - 8; lane = s.lane; at = s.s; } } }
    if (!lane) { c.stuck += dt; return; }
    // Aim for a point further on, so the way back is a gentle curve.
    let goal = at; const from = lane.path.at(at, a1), along = (c.pos.x - from.x) * from.tx + (c.pos.z - from.z) * from.tz; goal = clamp(at + along + 13, 3, lane.path.length - 1);
    const e = lane.path.at(goal, a2), hx = Math.sin(c.heading), hz = Math.cos(c.heading), d = Math.hypot(e.x - c.pos.x, e.z - c.pos.z), h = d * 0.42, pts = [];
    for (let i = 0; i <= 12; i++) { const q = i / 12, u = 1 - q, c0 = u ** 3, c1 = 3 * u * u * q, c2 = 3 * u * q * q, c3 = q ** 3; pts.push({ x: c0 * c.pos.x + c1 * (c.pos.x + hx * h) + c2 * (e.x - e.tx * h) + c3 * e.x, y: c.pos.y + (e.y - c.pos.y) * q, z: c0 * c.pos.z + c1 * (c.pos.z + hz * h) + c2 * (e.z - e.tz * h) + c3 * e.z }); }
    c.lane = lane; c.conn = null; c.detour = new Path(pts); c.detourS = goal; c.s = 0; c.v = 0; c.state = 'recover'; c.stuck = 0; this.choose(c);
    c.body.setGravityScale(0, true); this.collide(c, FREE);
  }

  /** Spawning, retiring and drawing. Runs once per frame; `alpha` is the unsimulated part of a tick in seconds. */
  update(dt: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, night: number, alpha: number) {
    this.frustum.setFromProjectionMatrix(this.mat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const c of this.cars) {
      if (!c.active) continue;
      const d = Math.hypot(c.pos.x - focus.x, c.pos.z - focus.z), seen = this.frustum.containsPoint(c.pos) && d < 260;
      if (d > 290 || (d > 200 && !seen) || (!seen && d > 45 && c.stuck > 25) || (this.count > this.population && !seen && d > 60)) this.retire(c);
    }
    if ((this.spawnTimer -= dt) <= 0) { this.spawnTimer = 0.12; for (let i = 0; i < 10 && this.count < this.population; i++) this.trySpawn(focus.x, focus.z, 70, 270, camera); }
    this.headMat.emissiveIntensity = night * 4.2; this.beamMat.opacity = night * 0.34;
    const n: Record<string, number> = {}, take = (k: string) => { const i = n[k] ?? 0; n[k] = i + 1; return i; };
    for (const k of KINDS) for (const m of Object.values(this.draw[k])) m.count = 0;
    let signs = 0, beams = 0;
    for (const c of this.cars) {
      if (!c.active) continue;
      const d = this.draw[c.kind], b = TRAFFIC_SHAPES[c.kind].body, lead = c.state === 'hit' ? 0 : c.v * alpha;
      tmp.set(c.pos.x + Math.sin(c.heading) * lead, c.pos.y, c.pos.z + Math.cos(c.heading) * lead);
      base.compose(tmp, c.quat, UNIT);
      const i = take(c.kind); d.body.setMatrixAt(i, base); d.body.setColorAt(i, c.color); d.head.setMatrixAt(i, base); d.tail.setMatrixAt(i, base);
      d.tail.setColorAt(i, c.braking ? TAIL_ON : night > 0.3 ? TAIL_DIM : TAIL_OFF); d.body.count = d.head.count = d.tail.count = i + 1;
      for (let w = 0; w < 4; w++) {
        const x = w % 2 ? -1 : 1, front = w < 2; quat.setFromEuler(euler.set(c.spin * x, (front ? c.steer : 0) + (x < 0 ? Math.PI : 0), 0, 'YXZ'));
        part.compose(tmp.set((x * b.track) / 2, b.wheelRadius, ((front ? 1 : -1) * b.wheelbase) / 2), quat, UNIT).premultiply(base);
        const j = i * 4 + w; d.tyre.setMatrixAt(j, part); d.rim.setMatrixAt(j, part); d.tyre.count = d.rim.count = j + 1;
      }
      if (this.blink < 0.5) for (const s of ['left', 'right'] as const) if (c.hazard || c.signal === s) { const j = take(c.kind + s); d[s].setMatrixAt(j, base); d[s].count = j + 1; }
      if (c.taxi) this.sign.setMatrixAt(signs++, part.makeTranslation(0, b.height + 0.09, -0.15).premultiply(base));
      if (night > 0.1) this.beams.setMatrixAt(beams++, part.makeTranslation(0, 0.035, c.halfLen + 6.2).premultiply(base));
    }
    this.sign.count = signs; this.beams.count = beams; this.sign.instanceMatrix.needsUpdate = this.beams.instanceMatrix.needsUpdate = true;
    for (const k of KINDS) for (const m of Object.values(this.draw[k])) if (m.count) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }
}
const a1: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 }, a2: PathPoint = { x: 0, y: 0, z: 0, tx: 0, tz: 1 };
const tmp = new THREE.Vector3(), euler = new THREE.Euler(), quat = new THREE.Quaternion(), base = new THREE.Matrix4(), part = new THREE.Matrix4(), UNIT = new THREE.Vector3(1, 1, 1), ZERO = { x: 0, y: 0, z: 0 };
const CIRCLES = [-0.62, 0, 0.62], ONE = [0], WHITE = new THREE.Color(1, 1, 1);
const TAIL_ON = new THREE.Color(3.2, 0.1, 0.06), TAIL_DIM = new THREE.Color(0.85, 0.03, 0.02), TAIL_OFF = new THREE.Color(0.22, 0.012, 0.014);
