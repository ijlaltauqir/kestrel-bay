import * as THREE from 'three';
import { G, RAPIER, groups, type Physics } from '../core/Physics';
import { damp, wrapAngle } from '../core/math';
import type { Look, Pose } from './CharacterRig';

/** The player on foot: a capsule moved by Rapier's character controller. */
export class PlayerCharacter {
  active = false;
  readonly pose: Pose = { x: 0, y: 0, z: 0, heading: 0, phase: 0, gait: 0, fall: 0 };
  readonly look: Look = { skin: new THREE.Color(0xc99268), hair: new THREE.Color(0x1a1512), top: new THREE.Color(0xd9482b), legs: new THREE.Color(0x1f2a3a), shoes: new THREE.Color(0xe8e6e0), height: 1.02, skirt: false };
  readonly velocity = new THREE.Vector3(); readonly centre = new THREE.Vector3();
  private readonly body; private readonly collider; private readonly ctrl;
  private fall = 0;
  constructor(physics: Physics) {
    this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -40, 0));
    this.collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3).setCollisionGroups(groups(G.WALKER, G.GROUND | G.STATIC | G.PLAYER | G.TRAFFIC | G.PROP)), this.body);
    this.ctrl = physics.world.createCharacterController(0.03);
    this.ctrl.enableAutostep(0.35, 0.15, true); this.ctrl.enableSnapToGround(0.4); this.ctrl.setMaxSlopeClimbAngle(0.95); this.ctrl.setApplyImpulsesToDynamicBodies(true); this.ctrl.setCharacterMass(75);
    this.collider.setEnabled(false);
  }
  spawn(x: number, y: number, z: number, heading: number) {
    this.active = true; this.collider.setEnabled(true); this.fall = 0; this.velocity.set(0, 0, 0);
    this.body.setTranslation({ x, y: y + 0.9, z }, true); this.pose.heading = heading; this.sync();
  }
  remove() { this.active = false; this.collider.setEnabled(false); this.body.setTranslation({ x: 0, y: -40, z: 0 }, true); }
  private sync() { const t = this.body.translation(); this.centre.set(t.x, t.y, t.z); this.pose.x = t.x; this.pose.y = t.y - 0.88; this.pose.z = t.z; }

  /** 60 Hz step. Movement is relative to the camera. */
  fixedUpdate(dt: number, mx: number, my: number, run: boolean, viewYaw: number) {
    const l = Math.hypot(mx, my), sp = l > 0.1 ? (run ? 5.4 : 1.75) * Math.min(1, l) : 0, a = viewYaw + Math.atan2(-mx, my), k = damp(9, dt);
    this.velocity.x += (Math.sin(a) * sp - this.velocity.x) * k; this.velocity.z += (Math.cos(a) * sp - this.velocity.z) * k;
    this.fall = Math.max(this.fall - 9.81 * dt, -30);
    this.ctrl.computeColliderMovement(this.collider, { x: this.velocity.x * dt, y: this.fall * dt, z: this.velocity.z * dt }, undefined, groups(0xffff, G.GROUND | G.STATIC | G.PLAYER | G.TRAFFIC | G.PROP));
    if (this.ctrl.computedGrounded()) this.fall = -1;
    const d = this.ctrl.computedMovement(), t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + d.x, y: t.y + d.y, z: t.z + d.z });
    const v = Math.hypot(d.x, d.z) / dt;
    if (sp > 0) this.pose.heading += wrapAngle(a - this.pose.heading) * damp(11, dt);
    this.pose.gait += ((v < 0.2 ? 0 : v < 2.4 ? Math.min(1, v / 1.3) : 1 + Math.min(1, (v - 2.4) / 3)) - this.pose.gait) * damp(9, dt);
    this.pose.phase += v * dt * (v > 2.4 ? 2.6 : 4.2);
  }
  afterStep() { if (this.active) this.sync(); }
}
