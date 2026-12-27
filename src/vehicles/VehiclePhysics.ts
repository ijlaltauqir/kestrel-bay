import * as THREE from 'three';
import { G, RAPIER, groups, type Physics, type RayHit, type Surface } from '../core/Physics';
import { approach, clamp, damp, lerp } from '../core/math';
import type { Tuning, VehicleSpec } from './VehicleSpecs';

export interface DriveInput {
  throttle: number; brake: number; steer: number; handbrake: boolean;
  /** Analogue steering from a gamepad skips the keyboard ramp. */
  analogue: boolean;
}
export interface WheelState {
  /** Attachment point on the chassis, in body space relative to the centre of mass. */
  readonly ax: number; readonly az: number; readonly front: boolean; readonly left: boolean;
  grounded: boolean; compression: number; load: number; spin: number; spinRate: number; steer: number;
  /** 0 rolling cleanly … 1 fully sliding. */
  slide: number; surface: Surface;
  contact: THREE.Vector3; driven: number;
}
const GRIP: Record<Surface, number> = { road: 1, sidewalk: 0.94, grass: 0.62, sand: 0.5, metal: 0.85 };
const ROLL: Record<Surface, number> = { road: 0.013, sidewalk: 0.016, grass: 0.055, sand: 0.12, metal: 0.013 };
const WET: Record<Surface, number> = { road: 0.7, sidewalk: 0.68, grass: 0.72, sand: 1, metal: 0.55 };
const ENGINE_STAGE = [1, 1.12, 1.26, 1.42];
export const MASKS = {
  player: groups(G.PLAYER, G.GROUND | G.STATIC | G.TRAFFIC | G.PROP | G.WALKER),
  wheelRay: G.GROUND | G.STATIC,
};

/**
 * Four-wheel vehicle model on a Rapier rigid body. Each wheel is a suspension ray; springs, tyres,
 * engine and brakes push on the chassis at the contact patches, so weight transfer, understeer and
 * drifting come out of the forces rather than being scripted.
 */
export class VehiclePhysics {
  readonly body: InstanceType<typeof RAPIER.RigidBody>;
  readonly collider: InstanceType<typeof RAPIER.Collider>;
  readonly wheels: WheelState[];
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angular = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, 1);
  readonly up = new THREE.Vector3(0, 1, 0);

  /** Signed forward speed, m/s. */
  speed = 0;
  rpm: number;
  /** -1 reverse, 0 neutral, 1+ forward. */
  gear = 1;
  manual = false;
  assist = true;
  steerAngle = 0;
  throttle = 0;
  braking = 0;
  handbrake = false;
  /** 0 dry … 1 soaked. */
  wetness = 0;
  engineOn = true;
  /** 1 as new … 0 wrecked. Costs up to a quarter of engine power. */
  health = 1;
  fuel: number;
  shiftTimer = 0;
  accelLong = 0;
  accelLat = 0;
  stuckTime = 0;
  odometer = 0;

  private stiffness = 0; private damper = 0; private rest = 0; private engineScale = 1; private readonly com: { y: number; z: number };
  private sinceShift = 1; private limiter = 0;
  private readonly hit: RayHit = { distance: 0, nx: 0, ny: 1, nz: 0, surface: 'road', collider: 0 };
  private readonly v1 = new THREE.Vector3(); private readonly v2 = new THREE.Vector3(); private readonly n = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3(); private readonly side = new THREE.Vector3(); private readonly force = new THREE.Vector3();
  private readonly prevVel = new THREE.Vector3(); private readonly right = new THREE.Vector3(1, 0, 0);

  constructor(private readonly physics: Physics, readonly spec: VehicleSpec, tuning: Tuning) {
    const { body: b, drive: d } = spec;
    this.rpm = d.idle; this.fuel = spec.tank;
    // Body origin sits at the centre of mass. Forward is +z, left is +x.
    const comZ = b.wheelbase * (d.frontWeight - 0.5);
    this.com = { y: d.comY, z: comZ };
    const w = b.width, l = b.length, m = d.mass;
    const inertia = { x: (m * (l * l + 1.9)) / 12.5, y: (m * (l * l + w * w)) / 12.5, z: (m * (w * w + 2.1)) / 10.5 };
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true).setAngularDamping(0.15)
        .setAdditionalMassProperties(m, { x: 0, y: 0, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 }),
    );
    const low = b.clearance + 0.06, mid = b.beltY, r = 0.12;
    const shape = (hx: number, y0: number, y1: number, hz: number, z: number) =>
      RAPIER.ColliderDesc.roundCuboid(hx - r, (y1 - y0) / 2 - r, hz - r, r).setTranslation(0, (y0 + y1) / 2 - this.com.y, z - comZ)
        .setDensity(0).setFriction(0.22).setRestitution(0.12).setCollisionGroups(MASKS.player)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(m * 6);
    this.collider = physics.world.createCollider(shape(w / 2 - 0.02, low, mid, l / 2 - 0.03, 0), this.body);
    const cabinZ = l * (0.5 - (b.roofStart + b.roofEnd) / 2);
    physics.world.createCollider(shape((w / 2) * b.tumblehome, mid - 0.25, b.height - 0.02, Math.max(0.5, (l * (b.roofEnd - b.roofStart)) / 2 + 0.25), cabinZ), this.body);
    this.wheels = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, z]) => ({
      ax: (x * b.track) / 2, az: (z * b.wheelbase) / 2 - comZ, front: z > 0, left: x > 0, grounded: false, compression: 0, load: 0, spin: 0,
      spinRate: 0, steer: 0, slide: 0, surface: 'road' as Surface, contact: new THREE.Vector3(), driven: (z > 0 ? d.frontDrive : 1 - d.frontDrive) / 2,
    }));
    this.applyTuning(tuning);
  }

  applyTuning(t: Tuning) {
    const d = this.spec.drive, hz = d.springHz * (1 + t.stiffness * 0.35), k = (2 * Math.PI * hz) ** 2 * (d.mass / 4);
    this.stiffness = k;
    this.damper = 2 * d.damping * Math.sqrt(k * (d.mass / 4)) * (1 + t.stiffness * 0.15);
    // Rest length chosen so the car settles at its design height plus the ride setting.
    const sag = ((d.mass / 4) * 9.81) / k;
    this.rest = d.travel + sag * 0.35 + 0.05;
    this.anchor = this.spec.body.wheelRadius - this.com.y + this.rest - sag - t.ride * 0.055;
    this.engineScale = ENGINE_STAGE[t.engine] ?? 1;
  }
  /** Height of the suspension mount above the centre of mass. */
  private anchor = 0;

  setPose(x: number, y: number, z: number, heading: number) {
    this.body.setTranslation({ x, y: y + this.com.y + 0.04, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.gear = 1; this.steerAngle = 0; this.rpm = this.spec.drive.idle; this.stuckTime = 0;
    for (const w of this.wheels) { w.spinRate = 0; w.slide = 0; }
    this.prevVel.set(0, 0, 0);
    this.sync();
  }
  get heading() {
    return Math.atan2(this.forward.x, this.forward.z);
  }
  get comOffset() {
    return this.com;
  }
  /** Hub height relative to the centre of mass, for drawing the wheel. */
  wheelHeight(i: number) {
    return this.anchor - this.rest + clamp(this.wheels[i].compression, 0, this.rest * 1.05);
  }
  get onGround() {
    return this.wheels.some((w) => w.grounded);
  }
  get driftAngle() {
    const v = Math.hypot(this.velocity.x, this.velocity.z);
    return v < 4 ? 0 : Math.atan2(this.velocity.dot(this.right), Math.abs(this.speed));
  }

  sync() {
    const t = this.body.translation(), r = this.body.rotation(), v = this.body.linvel(), a = this.body.angvel();
    this.position.set(t.x, t.y, t.z); this.quaternion.set(r.x, r.y, r.z, r.w);
    this.velocity.set(v.x, v.y, v.z); this.angular.set(a.x, a.y, a.z);
    this.forward.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.right.set(-1, 0, 0).applyQuaternion(this.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.speed = this.velocity.dot(this.forward);
  }

  shift(dir: 1 | -1) {
    const top = this.spec.drive.gears.length, next = clamp(this.gear + dir, -1, top);
    if (next === this.gear || (next === -1 && this.speed > 3) || (next > 0 && this.speed < -3)) return;
    this.gear = next; this.shiftTimer = 0.18; this.sinceShift = 0;
  }

  /** Advance the model by one physics step. Call right before the world steps. */
  update(input: DriveInput, dt: number) {
    this.sync();
    const d = this.spec.drive, abs = Math.abs(this.speed);
    this.accelerations(dt);
    this.transmission(input, dt);
    this.steer(input, dt, abs);
    const { drive, engineBrake } = this.engine(dt);
    const g = 9.81, m = d.mass;

    // Suspension rays first, so anti-roll bars can compare left and right.
    const mount = this.v1, down = this.v2.copy(this.up).negate(), reach = this.rest + this.spec.body.wheelRadius;
    for (const w of this.wheels) {
      mount.set(w.ax, this.anchor, w.az).applyQuaternion(this.quaternion).add(this.position);
      w.grounded = this.up.y > 0.2 && this.physics.cast(mount.x, mount.y, mount.z, down.x, down.y, down.z, reach, MASKS.wheelRay, this.hit) && this.hit.ny > 0.35;
      if (w.grounded) {
        w.compression = this.rest - (this.hit.distance - this.spec.body.wheelRadius);
        w.contact.copy(mount).addScaledVector(down, this.hit.distance);
        w.surface = this.hit.surface;
        normals[this.wheels.indexOf(w)].set(this.hit.nx, this.hit.ny, this.hit.nz);
      } else w.compression = Math.max(0, w.compression - dt * 2.5);
    }

    this.force.set(0, 0, 0);
    const absOn = this.assist && !input.handbrake;
    this.wheels.forEach((w, i) => {
      w.steer = w.front ? this.steerAngle * (1 + (w.left === this.steerAngle > 0 ? 0.07 : -0.05)) : 0;
      if (!w.grounded) {
        w.load = 0; w.slide = damp(6, dt) * -w.slide + w.slide;
        w.spinRate = approach(w.spinRate, this.speed / this.spec.body.wheelRadius + (drive * w.driven > 0 ? 40 : 0), dt * 60);
        w.spin += w.spinRate * dt;
        return;
      }
      const n = this.n.copy(normals[i]);
      const r = this.v1.copy(w.contact).sub(this.position), vel = this.v2.copy(this.angular).cross(r).add(this.velocity);
      const vn = vel.dot(n), other = this.wheels[i ^ 1];
      let load = this.stiffness * w.compression - this.damper * vn * (vn < 0 ? 0.85 : 1.25);
      if (w.compression > this.rest * 0.86) load += this.stiffness * 5 * (w.compression - this.rest * 0.86);
      load += d.antiRoll * (w.compression - (other.grounded ? other.compression : 0));
      w.load = clamp(load, 0, m * g * 2.4);

      // Wheel axes on the contact plane.
      const f = this.fwd.set(Math.sin(w.steer), 0, Math.cos(w.steer)).applyQuaternion(this.quaternion);
      f.addScaledVector(n, -f.dot(n)).normalize();
      const s = this.side.crossVectors(f, n);
      const vx = vel.dot(f), vy = vel.dot(s), corner = m / 4;
      const wet = lerp(1, WET[w.surface], this.wetness);
      // Heavier loaded tyres give slightly less grip per newton.
      const loadLoss = 1 - 0.09 * clamp(w.load / (corner * g) - 1, -0.6, 1.6);
      const mu = (w.front ? d.gripFront : d.gripRear) * GRIP[w.surface] * wet * loadLoss, limit = mu * w.load;

      // Longitudinal: engine, brakes, rolling resistance.
      let fx = drive * w.driven - engineBrake * w.driven * Math.sign(vx);
      const axleBrake = (w.front ? d.brakeFront : 1 - d.brakeFront) / 2;
      let brake = this.braking * d.brake * axleBrake;
      const locked = input.handbrake && !w.front;
      if (locked) brake = Math.max(brake, d.handbrake);
      if (absOn) brake = Math.min(brake, limit * 0.94);
      brake += ROLL[w.surface] * w.load;
      const hold = (Math.abs(vx) * corner) / dt * 0.55;
      const want = Math.min(brake, hold);
      fx -= Math.sign(vx) * want;
      let spinning = 0;
      if (Math.abs(fx) > limit) {
        // Traction control trims most, not all, of the excess.
        const over = Math.abs(fx) / (limit + 1);
        if (this.assist && !locked && this.throttle > 0) fx = Math.sign(fx) * limit * 0.93;
        else { spinning = clamp(over - 1, 0, 1); fx = Math.sign(fx) * limit * (locked ? 0.82 : 0.9); }
      }

      // Lateral: peaked slip curve, softened at walking pace.
      const slip = Math.atan2(vy, Math.max(Math.abs(vx), 1.2)), a = Math.abs(slip), stiff = w.front ? 10.5 : 12.5;
      let curve = Math.sin(1.42 * Math.atan(stiff * a));
      if (locked) curve *= 0.52;
      curve *= 1 - spinning * 0.38;
      const room = Math.sqrt(Math.max(0, 1 - Math.min(1, (fx / (limit + 1)) ** 2) * 0.78));
      const fyMax = Math.min(limit * curve * room, (Math.abs(vy) * corner) / dt * 0.55);
      const fy = -Math.sign(vy) * fyMax;
      const sliding = Math.max(Math.hypot(vx, vy) > 3 ? clamp((a - 0.13) / 0.25, 0, 1) : 0, spinning * 0.9, locked && Math.abs(vx) > 2 ? 0.8 : 0, !absOn && this.braking > 0.9 && Math.abs(vx) > 4 ? 0.5 : 0);
      w.slide += (sliding - w.slide) * damp(16, dt);

      // Tyre force acts part-way up towards the centre of mass; full lever arm would tip tall cars.
      const lift = 0.36 * (this.position.y - w.contact.y);
      this.body.applyImpulseAtPoint({ x: n.x * w.load * dt, y: n.y * w.load * dt, z: n.z * w.load * dt }, w.contact, true);
      this.body.applyImpulseAtPoint(
        { x: (f.x * fx + s.x * fy) * dt, y: (f.y * fx + s.y * fy) * dt, z: (f.z * fx + s.z * fy) * dt },
        { x: w.contact.x, y: w.contact.y + lift, z: w.contact.z }, true,
      );
      const roll = vx / this.spec.body.wheelRadius;
      const target = locked ? 0 : spinning > 0 ? Math.max(roll * 1.0, this.rpmToWheel(this.rpm)) : roll;
      w.spinRate += (target - w.spinRate) * damp(spinning > 0 || locked ? 12 : 60, dt);
      w.spin += w.spinRate * dt;
    });

    this.aero(dt, abs);
    this.stability(input, dt, abs);
    this.odometer += abs * dt;
    this.stuckTime = this.up.y < 0.35 && this.velocity.length() < 1.5 ? this.stuckTime + dt : 0;
  }

  private accelerations(dt: number) {
    const k = damp(9, dt), a = this.v1.copy(this.velocity).sub(this.prevVel).divideScalar(dt);
    this.accelLong += (clamp(a.dot(this.forward), -30, 30) - this.accelLong) * k;
    this.accelLat += (clamp(a.dot(this.right), -30, 30) - this.accelLat) * k;
    this.prevVel.copy(this.velocity);
  }

  private steer(input: DriveInput, dt: number, abs: number) {
    const d = this.spec.drive, L = this.spec.body.wheelbase;
    // Enough lock to reach the grip limit plus a slip allowance, never more.
    const grip = d.gripFront * lerp(1, 0.75, this.wetness);
    const cap = Math.min(d.maxSteer, Math.atan((L * grip * 9.81) / Math.max(abs * abs, 1)) + 0.075);
    let target = input.steer * cap;
    // Turning into a slide: let the wheels follow the direction of travel so drifts can be held.
    const drift = this.speed > 6 ? this.driftAngle : 0;
    if (Math.abs(drift) > 0.1) target = clamp(target - drift * (this.assist ? 0.75 : 0.45), -d.maxSteer, d.maxSteer);
    const returning = Math.abs(target) < Math.abs(this.steerAngle) || target * this.steerAngle < 0;
    const rate = input.analogue ? 6 : (returning ? 3.6 : 2.3) * lerp(1, 0.6, clamp(abs / 45, 0, 1));
    this.steerAngle = approach(this.steerAngle, target, rate * dt);
  }

  private rpmToWheel(rpm: number) {
    const d = this.spec.drive, ratio = this.gear > 0 ? d.gears[this.gear - 1] : this.gear < 0 ? -d.reverse : 0;
    return ratio ? (rpm / (ratio * d.final)) * (Math.PI / 30) : 0;
  }
  private wheelToRpm(gear: number) {
    const d = this.spec.drive, ratio = gear > 0 ? d.gears[gear - 1] : gear < 0 ? d.reverse : 0;
    return (Math.abs(this.speed) / this.spec.body.wheelRadius) * ratio * d.final * (30 / Math.PI);
  }

  private transmission(input: DriveInput, dt: number) {
    const d = this.spec.drive;
    this.sinceShift += dt;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    this.handbrake = input.handbrake;
    if (this.manual) {
      this.throttle = input.throttle; this.braking = input.brake;
      return;
    }
    // Automatic: S brakes first and only then selects reverse.
    const wantsBack = input.brake > 0.05 && input.throttle < 0.05, wantsGo = input.throttle > 0.05;
    if (this.gear > 0 && wantsBack && this.speed < 0.6) { this.gear = -1; this.sinceShift = 0; }
    else if (this.gear <= 0 && wantsGo && this.speed > -0.6) { this.gear = 1; this.sinceShift = 0; }
    if (this.gear < 0) { this.throttle = input.brake; this.braking = input.throttle; return; }
    this.throttle = input.throttle; this.braking = input.brake;
    if (this.sinceShift < 0.45 || !this.onGround) return;
    const up = lerp(0.5, 0.965, this.throttle) * d.redline, sliding = this.wheels.some((w) => w.driven > 0 && w.slide > 0.6);
    if (this.gear < d.gears.length && this.wheelToRpm(this.gear) > up && !sliding) { this.gear++; this.shiftTimer = 0.16; this.sinceShift = 0; }
    else if (this.gear > 1) {
      const after = this.wheelToRpm(this.gear - 1), downAt = lerp(0.27, 0.6, this.throttle) * d.redline;
      if (this.wheelToRpm(this.gear) < downAt && after < d.redline * 0.86) { this.gear--; this.shiftTimer = 0.12; this.sinceShift = 0; }
    }
  }

  private torqueAt(rpm: number) {
    const c = this.spec.drive.curve;
    if (rpm <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) if (rpm < c[i][0]) return lerp(c[i - 1][1], c[i][1], (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]));
    return 0;
  }

  private engine(dt: number) {
    const d = this.spec.drive, running = this.engineOn;
    const linked = this.wheelToRpm(this.gear), spin = this.wheels.reduce((a, w) => a + (w.driven > 0 ? w.slide : 0), 0) / 4;
    // The clutch slips at low speed, letting the engine rev above wheel speed.
    const launch = d.idle + this.throttle * (d.redline * 0.42 - d.idle);
    let target = this.gear === 0 ? d.idle + this.throttle * (d.redline - d.idle) : Math.max(linked, launch * clamp(1.4 - linked / (d.redline * 0.42), 0, 1), d.idle);
    if (this.throttle > 0.4) target = lerp(target, d.redline * 0.98, clamp(spin * 0.8, 0, 0.85) * (this.gear === 0 ? 0 : 1) * (this.assist ? 0.25 : 1));
    if (!running) target = 0;
    this.rpm += (Math.min(target, d.redline * 1.04) - this.rpm) * damp(this.shiftTimer > 0 ? 9 : 14, dt);
    this.limiter = this.rpm > d.redline * 1.005 ? 0.06 : Math.max(0, this.limiter - dt);
    let drive = 0, engineBrake = 0;
    if (this.gear !== 0) {
      const ratio = (this.gear > 0 ? d.gears[this.gear - 1] : d.reverse) * d.final / this.spec.body.wheelRadius;
      if (running && this.shiftTimer <= 0 && this.limiter <= 0 && linked < d.redline * 1.03) {
        const starved = this.fuel <= 0 ? 0.22 : 1;
        drive = this.throttle * d.torque * this.engineScale * this.torqueAt(Math.max(this.rpm, d.idle)) * ratio * 0.88 * (0.75 + 0.25 * this.health) * starved;
        if (this.gear < 0) drive = Math.abs(this.speed) > 11 ? 0 : -drive;
      }
      if (this.throttle < 0.05) engineBrake = d.torque * 0.13 * (this.rpm / d.redline) * ratio;
      if (Math.abs(this.speed) < 1) engineBrake = 0;
    }
    if (running) this.fuel = Math.max(0, this.fuel - dt * (0.0016 + 0.021 * this.throttle * (this.rpm / d.redline) * (d.torque / 420)));
    return { drive, engineBrake };
  }

  private aero(dt: number, abs: number) {
    const d = this.spec.drive, q = 0.5 * 1.225 * this.velocity.lengthSq();
    const v = this.velocity.length();
    if (v > 0.1) {
      const drag = (q * d.dragArea * dt) / v;
      this.body.applyImpulse({ x: -this.velocity.x * drag, y: -this.velocity.y * drag * 0.3, z: -this.velocity.z * drag }, true);
    }
    if (this.onGround) {
      const down = 0.5 * 1.225 * abs * abs * d.downforce * dt;
      this.body.applyImpulse({ x: -this.up.x * down, y: -this.up.y * down, z: -this.up.z * down }, true);
    }
  }

  /** Gentle electronic help: damp unwanted yaw, and settle the car while airborne. */
  private stability(input: DriveInput, dt: number, abs: number) {
    const inertiaY = (this.spec.drive.mass * (this.spec.body.length ** 2 + this.spec.body.width ** 2)) / 12.5;
    const yaw = this.angular.dot(this.up);
    if (this.onGround && abs > 5) {
      const ideal = clamp((this.speed * Math.tan(this.steerAngle)) / this.spec.body.wheelbase, -11 / abs, 11 / abs);
      const excess = yaw - ideal, slack = input.handbrake ? 2.2 : this.assist ? 0.3 : 0.9;
      if (Math.abs(excess) > slack) {
        const fix = -(excess - Math.sign(excess) * slack) * inertiaY * (this.assist ? 3.2 : 1.6) * dt;
        this.body.applyTorqueImpulse({ x: this.up.x * fix, y: this.up.y * fix, z: this.up.z * fix }, true);
      }
    }
    if (!this.onGround) {
      const k = Math.exp(-1.1 * dt);
      this.body.setAngvel({ x: this.angular.x * k, y: this.angular.y * k, z: this.angular.z * k }, true);
    }
  }

  dispose() {
    this.physics.world.removeRigidBody(this.body);
  }
}
const normals = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
