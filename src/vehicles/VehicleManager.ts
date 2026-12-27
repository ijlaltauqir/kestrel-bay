import * as THREE from 'three';
import { RAPIER, type Physics } from '../core/Physics';
import { clamp } from '../core/math';
import type { Effects } from '../render/Effects';
import type { RoadSystem } from '../world/RoadSystem';
import { CarVisual } from './CarVisual';
import { VehiclePhysics, type DriveInput } from './VehiclePhysics';
import { PLAYER_VEHICLES, defaultTuning, type Tuning, type VehicleSpec } from './VehicleSpecs';

export interface Impact { strength: number; at: THREE.Vector3; other: number }
export const IDLE_INPUT: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true, analogue: false };

/** The player's cars: which one is out, its physics body, visuals, lights and damage. */
export class VehicleManager {
  physics!: VehiclePhysics;
  visual!: CarVisual;
  readonly tuning: Record<string, Tuning> = {};
  headlights = false; signal: 'left' | 'right' | 'hazard' | null = null;
  indicatorOn = false;
  /** Interpolated pose used by everything that draws. */
  readonly pos = new THREE.Vector3(); readonly quat = new THREE.Quaternion();
  onImpact: (i: Impact) => void = () => {};
  /** Every contact, however light, so other cars can react. */
  onTouch: (other: number, dv: number) => void = () => {};
  damageOn = true; manual = false; assist = true;
  private readonly prevPos = new THREE.Vector3(); private readonly prevQuat = new THREE.Quaternion();
  private blink = 0; private signalTurned = false; private cooldown = 0; private gaugeTimer = 0;
  private readonly v = new THREE.Vector3(); private readonly w = new THREE.Vector3(); private readonly inv = new THREE.Quaternion();

  constructor(private readonly scene: THREE.Scene, private readonly world: Physics, private readonly roads: RoadSystem, private readonly effects: Effects) {
    for (const s of PLAYER_VEHICLES) this.tuning[s.id] = defaultTuning(s);
  }
  get spec(): VehicleSpec { return this.physics.spec; }

  select(id: string, pose: { x: number; y: number; z: number; heading: number }) {
    const spec = PLAYER_VEHICLES.find((s) => s.id === id) ?? PLAYER_VEHICLES[0];
    if (this.physics) { this.physics.dispose(); this.scene.remove(this.visual.root); }
    this.physics = new VehiclePhysics(this.world, spec, this.tuning[spec.id]);
    this.visual = new CarVisual(spec, this.tuning[spec.id]);
    this.scene.add(this.visual.root);
    this.place(pose);
  }
  place(p: { x: number; y: number; z: number; heading: number }) {
    this.physics.setPose(p.x, p.y, p.z, p.heading);
    this.prevPos.copy(this.physics.position); this.prevQuat.copy(this.physics.quaternion);
    this.pos.copy(this.prevPos); this.quat.copy(this.prevQuat);
    this.signal = null; this.cooldown = 0.4;
  }
  retune() { const t = this.tuning[this.spec.id]; this.physics.applyTuning(t); this.visual.applyTuning(t); }
  resetToRoad() { this.place(this.roads.safePose(this.physics.position.x, this.physics.position.z, this.physics.heading)); }
  repair() { this.physics.health = 1; this.visual.repair(); }

  toggleSignal(s: 'left' | 'right' | 'hazard') { this.signal = this.signal === s ? null : s; this.blink = 0; this.signalTurned = false; }

  /** Remember the pose at the start of a tick, for interpolation. */
  beginTick() { this.prevPos.copy(this.physics.position); this.prevQuat.copy(this.physics.quaternion); }
  /** One fixed step, before the physics world advances. */
  fixedUpdate(input: DriveInput, dt: number) {
    const p = this.physics;
    p.manual = this.manual; p.assist = this.assist;
    p.update(input, dt);
  }
  /** After the world advances. */
  afterStep() { this.physics.sync(); }

  update(dt: number, alpha: number, wetness: number) {
    const p = this.physics;
    p.wetness = wetness;
    this.pos.lerpVectors(this.prevPos, p.position, alpha); this.quat.slerpQuaternions(this.prevQuat, p.quaternion, alpha);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.blink = this.signal ? (this.blink + dt * 1.45) % 1 : 0;
    this.indicatorOn = !!this.signal && this.blink < 0.5;
    // Indicators cancel themselves once the wheel has come back from a turn.
    if (this.signal === 'left' || this.signal === 'right') {
      const into = p.steerAngle * (this.signal === 'left' ? 1 : -1);
      if (into > 0.16) this.signalTurned = true; else if (this.signalTurned && into < 0.04) this.signal = null;
    }
    this.visual.update(p, {
      head: this.headlights, brake: p.braking > 0.05, reverse: p.gear < 0,
      left: this.indicatorOn && this.signal !== 'right', right: this.indicatorOn && this.signal !== 'left',
    }, { pos: this.pos, quat: this.quat });
    this.trails();
    if (this.visual.interior.group.visible && (this.gaugeTimer -= dt) <= 0) { this.gaugeTimer = 0.05; this.drawGauges(); }
  }

  private trails() {
    const p = this.physics, v = p.velocity;
    p.wheels.forEach((w, i) => {
      const hard = w.surface === 'road' || w.surface === 'sidewalk', mark = w.grounded && hard && w.slide > 0.35 && p.wetness < 0.5;
      const l = Math.hypot(v.x, v.z) || 1;
      this.effects.skid(i, w.contact, v.x / l, v.z / l, p.spec.body.wheelWidth, mark ? clamp(w.slide, 0, 1) : 0);
      if (!w.grounded) return;
      this.v.set(v.x * 0.25, 0, v.z * 0.25);
      if (w.slide > 0.45 && hard && p.wetness < 0.5 && Math.random() < w.slide * 0.55) this.effects.puff(w.contact, this.v, 'smoke', w.slide);
      if (p.wetness > 0.4 && hard && Math.abs(p.speed) > 9 && Math.random() < 0.6) this.effects.puff(w.contact, { x: v.x * 0.55, y: 0.6, z: v.z * 0.55 }, 'spray', clamp(Math.abs(p.speed) / 26, 0.3, 1));
      if ((w.surface === 'grass' || w.surface === 'sand') && Math.abs(p.speed) > 6 && Math.random() < 0.3) this.effects.puff(w.contact, this.v, 'dust', 0.8);
    });
  }

  /** Handles a contact force reported by the physics engine. Returns true when it involved the player. */
  contact(a: number, b: number, force: number): boolean {
    const mine = this.physics.collider.handle, body = this.physics.body;
    const own = (h: number) => h === mine || this.world.world.getCollider(h)?.parent()?.handle === body.handle;
    const first = own(a), second = own(b);
    if (!first && !second) return false;
    const other = first ? b : a, dv = (force * this.world.step) / this.spec.drive.mass;
    this.onTouch(other, dv);
    if (dv < 0.55 || this.cooldown > 0) return true;
    this.cooldown = 0.14;
    const c1 = this.world.world.getCollider(first ? a : b), c2 = this.world.world.getCollider(other), at = this.v.copy(this.physics.position);
    this.world.world.contactPair(c1, c2, (m: InstanceType<typeof RAPIER.TempContactManifold>) => { if (m.numSolverContacts()) { const q = m.solverContactPoint(0); if (q) at.set(q.x, q.y, q.z); } });
    const strength = clamp(dv / 7, 0.05, 1);
    if (this.damageOn && dv > 1.1) {
      this.physics.health = Math.max(0, this.physics.health - strength * 0.16);
      const local = this.w.copy(at).sub(this.physics.position).applyQuaternion(this.inv.copy(this.physics.quaternion).invert()).sub(this.visual.chassis.position);
      const dir = new THREE.Vector3(-local.x, 0, -local.z * 0.35);
      if (Math.abs(local.z) > this.spec.body.length * 0.4) dir.set(-local.x * 0.2, 0, -Math.sign(local.z));
      this.visual.dent(local, dir.normalize(), 0.04 + strength * 0.2);
    }
    if (dv > 1) for (let i = 0; i < 4 + strength * 16; i++) this.effects.puff(at, { x: this.physics.velocity.x * 0.4, y: 1, z: this.physics.velocity.z * 0.4 }, 'spark');
    this.onImpact({ strength, at: at.clone(), other });
    return true;
  }

  private drawGauges() {
    const it = this.visual.interior, c = it.gaugeCanvas, g = c.getContext('2d')!, p = this.physics;
    g.fillStyle = '#050607'; g.fillRect(0, 0, 512, 256);
    const dial = (x: number, f: number, label: string, big: string, n: number, red: number) => {
      const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        g.strokeStyle = i / n >= red ? '#ff4b33' : '#dfe5e8'; g.lineWidth = 5; g.beginPath();
        g.moveTo(x + Math.cos(a) * 92, 128 + Math.sin(a) * 92); g.lineTo(x + Math.cos(a) * 108, 128 + Math.sin(a) * 108); g.stroke();
      }
      const a = a0 + (a1 - a0) * clamp(f, 0, 1);
      g.strokeStyle = '#ff5a36'; g.lineWidth = 7; g.beginPath(); g.moveTo(x, 128); g.lineTo(x + Math.cos(a) * 88, 128 + Math.sin(a) * 88); g.stroke();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 40px sans-serif'; g.fillText(big, x, 200); g.font = '20px sans-serif'; g.fillStyle = '#9aa4aa'; g.fillText(label, x, 226);
    };
    const kmh = Math.abs(p.speed) * 3.6;
    dial(130, p.rpm / (p.spec.drive.redline * 1.08), 'rpm x1000', (p.rpm / 1000).toFixed(1), 8, 0.88);
    dial(382, kmh / 300, 'km/h', String(Math.round(kmh)), 10, 2);
    it.gauge.needsUpdate = true;
  }
}
