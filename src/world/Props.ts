import * as THREE from 'three';
import { G, RAPIER, groups, type Physics } from '../core/Physics';
import type { PropPart, PropType } from './PropLibrary';

const CELL = 110;
interface Cell { x: number; z: number; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[]; range: number }

/** Fixed scenery drawn as instances, grouped into cells with near and far versions. */
export class StaticProps {
  private readonly pending = new Map<string, Map<string, { m: THREE.Matrix4; c?: THREE.Color }[]>>();
  private readonly cells: Cell[] = [];
  private readonly scene = new THREE.Group();
  constructor(parent: THREE.Object3D, private readonly types: Record<string, PropType>) { parent.add(this.scene); }

  add(type: string, x: number, y: number, z: number, rot = 0, scale = 1, tint?: THREE.Color) {
    const cells = this.pending.get(type) ?? new Map(), k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`, list = cells.get(k) ?? [];
    list.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, rot), new THREE.Vector3(scale, scale, scale)), c: tint });
    cells.set(k, list); this.pending.set(type, cells);
  }
  build() {
    for (const [type, cells] of this.pending) {
      const t = this.types[type];
      for (const [k, items] of cells) {
        const [cx, cz] = k.split(',').map(Number);
        const make = (parts?: PropPart[]) => (parts ?? []).map((p) => {
          const im = new THREE.InstancedMesh(p.geo, p.mat, items.length);
          items.forEach((it, i) => { im.setMatrixAt(i, it.m); if (it.c) im.setColorAt(i, it.c); });
          im.castShadow = !!p.shadow; im.receiveShadow = true; im.computeBoundingSphere(); im.matrixAutoUpdate = false;
          this.scene.add(im);
          return im;
        });
        this.cells.push({ x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, near: make(t.near), far: make(t.far), range: t.range });
      }
    }
    this.pending.clear();
  }
  /** Distance-based detail. Called a few times a second. */
  update(x: number, z: number, detail: number) {
    for (const c of this.cells) {
      const d = Math.max(0, Math.hypot(c.x - x, c.z - z) - CELL * 0.7), seen = d < c.range * detail, near = !c.far.length || d < 75 * detail;
      for (const m of c.near) m.visible = seen && near;
      for (const m of c.far) m.visible = seen && !near;
    }
  }
}

interface Loose { body: InstanceType<typeof RAPIER.RigidBody>; type: string; color?: THREE.Color; m: THREE.Matrix4; slot: number; home: { x: number; y: number; z: number; rot: number } }
export interface LooseType { parts: PropPart[]; half: [number, number, number]; mass: number; range: number; max: number }

/** Objects the player can knock about: bins, cones, crates and parked cars. They sleep until touched. */
export class LooseProps {
  private readonly items: Loose[] = [];
  private readonly meshes = new Map<string, THREE.InstancedMesh[]>();
  private timer = 0;
  constructor(private readonly scene: THREE.Object3D, private readonly physics: Physics, private readonly types: Record<string, LooseType>) {}
  add(type: string, x: number, y: number, z: number, rot: number, color?: THREE.Color) {
    const t = this.types[type], [hx, hy, hz] = t.half, r = Math.min(hx, hy, hz) * 0.25;
    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y + hy + 0.005, z).setRotation({ x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) }).setSleeping(true).setLinearDamping(0.2).setAngularDamping(0.5));
    this.physics.world.createCollider(RAPIER.ColliderDesc.roundCuboid(hx - r, hy - r, hz - r, r).setMass(t.mass).setFriction(0.62).setRestitution(0.1).setCollisionGroups(groups(G.PROP, 0xffff)), body);
    this.items.push({ body, type, color, m: new THREE.Matrix4(), slot: -1, home: { x, y: y + hy + 0.005, z, rot } });
  }
  build() {
    for (const [k, t] of Object.entries(this.types)) this.meshes.set(k, t.parts.map((p) => {
      const im = new THREE.InstancedMesh(p.geo, p.mat, t.max); im.frustumCulled = false; im.castShadow = !!p.shadow; im.receiveShadow = true; im.count = 0;
      if (p.shadow) im.setColorAt(0, WHITE);
      this.scene.add(im); return im;
    }));
    for (const it of this.items) this.pose(it);
  }
  private pose(it: Loose) {
    const p = it.body.translation(), r = it.body.rotation(), hy = this.types[it.type].half[1];
    q.set(r.x, r.y, r.z, r.w); v.set(0, -hy, 0).applyQuaternion(q);
    it.m.compose(v.set(v.x + p.x, v.y + p.y, v.z + p.z), q, ONE);
  }
  update(dt: number, x: number, z: number, detail: number) {
    this.timer -= dt;
    const relist = this.timer <= 0;
    if (relist) this.timer = 0.4;
    const count = new Map<string, number>();
    for (const it of this.items) {
      const awake = !it.body.isSleeping(), t = this.types[it.type];
      if (awake) this.pose(it);
      if (relist) {
        const n = count.get(it.type) ?? 0, near = Math.hypot(it.m.elements[12] - x, it.m.elements[14] - z) < t.range * detail;
        it.slot = near && n < t.max ? n : -1;
        if (it.slot >= 0) count.set(it.type, n + 1);
      }
      if (it.slot >= 0 && (awake || relist)) for (const im of this.meshes.get(it.type)!) {
        im.setMatrixAt(it.slot, it.m); im.instanceMatrix.needsUpdate = true;
        if (relist && im.instanceColor) { im.setColorAt(it.slot, it.color ?? WHITE); im.instanceColor.needsUpdate = true; }
      }
      // Anything that fell in the river goes back where it came from.
      if (awake && it.body.translation().y < -6) this.restore(it);
    }
    if (relist) for (const [k, ims] of this.meshes) for (const im of ims) im.count = count.get(k) ?? 0;
  }
  private restore(it: Loose) {
    const h = it.home;
    it.body.setTranslation(h, true); it.body.setRotation({ x: 0, y: Math.sin(h.rot / 2), z: 0, w: Math.cos(h.rot / 2) }, true); it.body.setLinvel({ x: 0, y: 0, z: 0 }, true); it.body.setAngvel({ x: 0, y: 0, z: 0 }, true); it.body.sleep(); this.pose(it);
  }
  /** Put everything back, used by Restart. */
  restoreAll() { for (const it of this.items) this.restore(it); this.timer = 0; }
}
const UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1), WHITE = new THREE.Color(1, 1, 1), q = new THREE.Quaternion(), v = new THREE.Vector3();
