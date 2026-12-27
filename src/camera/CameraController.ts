import * as THREE from 'three';
import { G, type Physics, type RayHit } from '../core/Physics';
import { clamp, damp, lerp, wrapAngle } from '../core/math';

export type CameraMode = 'chase' | 'cockpit' | 'cinematic';
export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'cinematic'];
export const CAMERA_NAMES: Record<CameraMode, string> = { chase: 'Chase camera', cockpit: 'Cockpit camera', cinematic: 'Cinematic camera' };

export interface CameraTarget {
  pos: THREE.Vector3; quat: THREE.Quaternion; heading: number; velocity: THREE.Vector3; speed: number;
  accelLong: number; accelLat: number;
  /** Driver's eye in the car's own frame, relative to pos. */
  eye: THREE.Vector3; height: number; length: number; walking: boolean;
}

export class CameraController {
  mode: CameraMode = 'chase';
  /** Player-set distance multiplier. */
  distance = 1;
  baseFov = 58;
  motion = 1;
  private yaw = 0; private pitch = 0.2; private orbitYaw = 0; private orbitPitch = 0; private idle = 9;
  private readonly look = new THREE.Vector3(); private readonly want = new THREE.Vector3(); private readonly dir = new THREE.Vector3(); private readonly eye = new THREE.Vector3();
  private pull = 0; private sway = 0; private boom = 6; private snap = true; private fov = 58;
  private shot = 0; private shotTime = 99; private readonly shotPos = new THREE.Vector3(); private seed = 1;
  private readonly hit: RayHit = { distance: 0, nx: 0, ny: 0, nz: 0, surface: 'road', collider: 0 };
  private readonly e = new THREE.Euler(); private readonly q = new THREE.Quaternion();

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly physics: Physics, private readonly ground: (x: number, z: number, from?: number) => number) {}

  cycle() {
    this.setMode(CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % 3]);
  }
  setMode(m: CameraMode) {
    this.mode = m; this.snap = true; this.shotTime = 99; this.orbitYaw = this.orbitPitch = 0;
  }
  /** Jump to the target on the next frame instead of gliding there. */
  cut() { this.snap = true; }
  get viewYaw() { return this.yaw + this.orbitYaw; }

  update(t: CameraTarget, input: { lookX: number; lookY: number; zoom: number; lookBack: boolean }, dt: number) {
    if (input.lookX || input.lookY) {
      this.orbitYaw = wrapAngle(this.orbitYaw - input.lookX * 0.005);
      this.orbitPitch = clamp(this.orbitPitch + input.lookY * 0.004, -0.5, 1.05); this.idle = 0;
    } else this.idle += dt;
    if (input.zoom) this.distance = clamp(this.distance + input.zoom * 0.08, 0.65, 2);
    input.lookX = input.lookY = input.zoom = 0;
    const cam = this.camera, mode = t.walking ? 'chase' : this.mode;
    cam.near = mode === 'cockpit' ? 0.06 : 0.25;
    if (mode === 'cockpit') this.cockpit(t, input.lookBack, dt);
    else if (mode === 'cinematic') this.cinematic(t, dt);
    else this.chase(t, input.lookBack, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01 || this.snap) cam.fov = this.fov;
    cam.updateProjectionMatrix();
    this.snap = false;
  }

  private chase(t: CameraTarget, back: boolean, dt: number) {
    const v = Math.abs(t.speed), fast = clamp(v / 55, 0, 1);
    // Aim between where the car points and where it is actually going, so slides read well.
    let aim = t.heading;
    if (v > 5 && t.speed > 0) aim += wrapAngle(Math.atan2(t.velocity.x, t.velocity.z) - t.heading) * 0.45;
    if (this.snap) { this.yaw = aim; this.boom = 0; this.pull = this.sway = 0; }
    if (t.walking) { this.yaw = this.snap ? t.heading : wrapAngle(this.yaw + this.orbitYaw); this.orbitYaw = 0; }
    else {
      this.yaw += wrapAngle(aim - this.yaw) * damp(lerp(3.2, 6.2, fast), dt);
      if (this.idle > 1.6 && v > 3) { const k = damp(2.6, dt); this.orbitYaw -= this.orbitYaw * k; this.orbitPitch -= this.orbitPitch * k; }
    }
    // The body squats and surges: a few centimetres, never a shake.
    this.pull += (clamp(t.accelLong, -14, 12) * 0.045 * this.motion - this.pull) * damp(3.5, dt);
    this.sway += (clamp(t.accelLat, -12, 12) * 0.014 * this.motion - this.sway) * damp(3, dt);
    const len = t.walking ? 3.4 * this.distance : (t.length * 1.12 + 1.05 + fast * 0.9 + this.pull) * this.distance;
    const yaw = this.yaw + this.orbitYaw + (back ? Math.PI : 0);
    this.pitch = clamp((t.walking ? 0.16 : 0.185 - fast * 0.035) + this.orbitPitch, -0.12, 1.25);
    this.look.copy(t.pos); this.look.y += t.walking ? 0.72 : t.height * 0.62 + 0.12;
    this.dir.set(-Math.sin(yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(yaw) * Math.cos(this.pitch));
    let reach = len;
    const p = this.look;
    if (this.physics.cast(p.x, p.y, p.z, this.dir.x, this.dir.y, this.dir.z, len + 0.45, G.STATIC | G.GROUND, this.hit)) reach = Math.max(1.1, this.hit.distance - 0.4);
    // Come in at once when something blocks the view; ease back out afterwards.
    this.boom = this.snap || reach < this.boom ? reach : this.boom + (reach - this.boom) * damp(4, dt);
    const cam = this.camera;
    cam.position.copy(p).addScaledVector(this.dir, this.boom);
    cam.position.x += Math.cos(yaw) * this.sway; cam.position.z -= Math.sin(yaw) * this.sway;
    cam.position.y = Math.max(cam.position.y, this.ground(cam.position.x, cam.position.z, t.pos.y) + 0.35);
    cam.lookAt(p.x, p.y + 0.12, p.z);
    this.fov = lerp(this.snap ? this.baseFov : this.fov, this.baseFov + fast * 15 * this.motion, this.snap ? 1 : damp(3, dt));
  }

  private cockpit(t: CameraTarget, back: boolean, dt: number) {
    if (this.snap) this.pull = this.sway = 0;
    this.pull += (clamp(t.accelLong, -12, 9) * -0.0045 * this.motion - this.pull) * damp(6, dt);
    this.sway += (clamp(t.accelLat, -12, 12) * -0.004 * this.motion - this.sway) * damp(5, dt);
    if (this.idle > 1.6 && Math.abs(t.speed) > 3) { const k = damp(3, dt); this.orbitYaw -= this.orbitYaw * k; this.orbitPitch -= this.orbitPitch * k; }
    this.eye.copy(t.eye); this.eye.x += this.sway; this.eye.z += this.pull;
    this.camera.position.copy(this.eye.applyQuaternion(t.quat)).add(t.pos);
    this.e.set(-0.045 - this.orbitPitch * 0.7, Math.PI + clamp(this.orbitYaw, -2.2, 2.2) + (back ? Math.PI : 0), 0, 'YXZ');
    this.camera.quaternion.copy(t.quat).multiply(this.q.setFromEuler(this.e));
    this.fov = this.baseFov + 10;
  }

  private cinematic(t: CameraTarget, dt: number) {
    this.shotTime += dt;
    const far = this.camera.position.distanceTo(t.pos);
    if (this.shotTime > 8 || (this.shot === 0 && far > 75 && this.shotTime > 1.5) || this.blocked(t)) this.newShot(t);
    const cam = this.camera, s = this.shotTime;
    if (this.shot === 0) cam.position.copy(this.shotPos);
    else {
      const a = this.shot === 1 ? t.heading + 0.75 + s * 0.16 : this.shot === 2 ? t.heading + Math.PI - 0.42 : t.heading + s * 0.21 + 2.2;
      const r = this.shot === 1 ? 6.4 : this.shot === 2 ? 5.6 : 17, h = this.shot === 1 ? 0.75 : this.shot === 2 ? 0.45 : 9;
      this.want.set(t.pos.x + Math.sin(a) * r, t.pos.y + h - 0.3, t.pos.z + Math.cos(a) * r);
      const dx = this.want.x - t.pos.x, dy = this.want.y - t.pos.y - 0.6, dz = this.want.z - t.pos.z, l = Math.hypot(dx, dy, dz);
      if (this.physics.cast(t.pos.x, t.pos.y + 0.6, t.pos.z, dx / l, dy / l, dz / l, l, G.STATIC, this.hit)) this.want.lerp(t.pos, clamp(1 - (this.hit.distance - 0.5) / l, 0, 0.8));
      if (this.snap || s < dt * 1.5) cam.position.copy(this.want); else cam.position.lerp(this.want, damp(7, dt));
    }
    cam.position.y = Math.max(cam.position.y, this.ground(cam.position.x, cam.position.z, t.pos.y) + 0.4);
    this.want.copy(t.pos).addScaledVector(t.velocity, 0.06); this.want.y += 0.25;
    if (this.snap || s < dt * 1.5) this.look.copy(this.want); else this.look.lerp(this.want, damp(10, dt));
    cam.lookAt(this.look);
    this.fov = this.shot === 0 ? clamp(1100 / Math.max(far, 14), 15, 50) : this.shot === 3 ? 42 : 46;
  }
  private blocked(t: CameraTarget) {
    if (this.shot !== 0 || this.shotTime < 1) return false;
    const c = this.camera.position, dx = t.pos.x - c.x, dy = t.pos.y + 0.4 - c.y, dz = t.pos.z - c.z, l = Math.hypot(dx, dy, dz);
    return this.physics.cast(c.x, c.y, c.z, dx / l, dy / l, dz / l, l - 2, G.STATIC, this.hit);
  }
  private newShot(t: CameraTarget) {
    this.seed = (this.seed * 16807) % 2147483647;
    this.shotTime = 0;
    this.shot = Math.abs(t.speed) > 7 ? [0, 1, 0, 2, 0, 3][this.seed % 6] : [1, 3, 2][this.seed % 3];
    if (this.shot !== 0) return;
    // Roadside camera ahead of the car.
    const ahead = clamp(Math.abs(t.speed) * 2.1, 16, 55), side = this.seed % 2 ? 1 : -1, h = Math.atan2(t.velocity.x, t.velocity.z);
    const x = t.pos.x + Math.sin(h) * ahead + Math.cos(h) * side * 6.5, z = t.pos.z + Math.cos(h) * ahead - Math.sin(h) * side * 6.5;
    this.shotPos.set(x, Math.max(this.ground(x, z, t.pos.y), t.pos.y - 0.6) + 1 + (this.seed % 5) * 0.55, z);
    this.camera.position.copy(this.shotPos);
    this.shotTime = 1; if (this.blocked(t)) this.shot = 1;
    this.shotTime = 0;
  }
}
