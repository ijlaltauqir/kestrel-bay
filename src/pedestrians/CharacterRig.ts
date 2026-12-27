import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchWorld } from '../world/Materials';

export interface Look { skin: THREE.Color; hair: THREE.Color; top: THREE.Color; legs: THREE.Color; shoes: THREE.Color; height: number; skirt: boolean }
export interface Pose { x: number; y: number; z: number; heading: number; phase: number; /** 0 standing … 1 walking … 2 running. */ gait: number; /** 0 upright … 1 lying down. */ fall: number }
const PARTS = ['torso', 'hips', 'head', 'hair', 'arm', 'fore', 'hand', 'thigh', 'shin', 'shoe'] as const;
type Part = (typeof PARTS)[number];

const SKIN = [0xf0c8a8, 0xd9a47c, 0xb97f56, 0x8a5a3a, 0x5c3a26, 0xe6b894], HAIR = [0x1a1512, 0x3a2618, 0x6a4a2c, 0xa8804a, 0x7a7672, 0x241c1a];
const TOPS = [0x2f4a63, 0x7a2f2a, 0xd8d2c4, 0x3f5a46, 0x24272b, 0xc48a3a, 0x8a8f94, 0x5a3f5c, 0xe8e6e0, 0x37665f], LEGS = [0x1f2a3a, 0x26282b, 0x5a5146, 0x35455a, 0x8a7a62, 0x17181a];
export function randomLook(r = Math.random): Look {
  const p = (l: number[]) => new THREE.Color(l[Math.floor(r() * l.length)]);
  return { skin: p(SKIN), hair: p(HAIR), top: p(TOPS), legs: p(LEGS), shoes: p([0x17181a, 0x4a3324, 0xe8e6e0]), height: 0.92 + r() * 0.15, skirt: false };
}

/** Draws many jointed, animated people with one instanced mesh per body part. */
export class CharacterRig {
  private readonly meshes: Record<Part, THREE.InstancedMesh>;
  private n: Record<Part, number> = Object.fromEntries(PARTS.map((p) => [p, 0])) as Record<Part, number>;
  constructor(scene: THREE.Object3D, max: number) {
    const cloth = patchWorld(new THREE.MeshStandardMaterial({ roughness: 0.92 })), skin = patchWorld(new THREE.MeshStandardMaterial({ roughness: 0.6 }));
    const limb = (r0: number, r1: number, l: number) => { const g = new THREE.CapsuleGeometry(1, 1, 4, 10), p = g.getAttribute('position'); for (let i = 0; i < p.count; i++) { const y = p.getY(i), t = THREE.MathUtils.clamp(0.5 - y, 0, 1), r = r0 + (r1 - r0) * t, cap = Math.abs(y) > 0.5 ? (Math.abs(y) - 0.5) * Math.sign(y) * r : 0; p.setXYZ(i, p.getX(i) * r, -t * l + cap, p.getZ(i) * r); } g.computeVertexNormals(); return g; };
    const torso = new THREE.LatheGeometry([[0.001, 0], [0.135, 0.01], [0.14, 0.14], [0.165, 0.32], [0.185, 0.45], [0.15, 0.53], [0.06, 0.58], [0.05, 0.63], [0.001, 0.64]].map((p) => new THREE.Vector2(p[0], p[1])), 16).scale(1.08, 1, 0.68);
    const head = new THREE.SphereGeometry(0.105, 16, 12).scale(0.88, 1.16, 1), hair = mergeGeometries([new THREE.SphereGeometry(0.114, 18, 12, 0, 6.3, 0, 1.62).scale(0.95, 1.16, 1.08).rotateX(-0.62), ...[-1, 1].map((s) => new THREE.SphereGeometry(0.013, 8, 6).translate(s * 0.036, 0.004, 0.112))])!;
    const geo: Record<Part, [THREE.BufferGeometry, THREE.Material, number]> = {
      torso: [torso, cloth, 1], hips: [new THREE.SphereGeometry(0.15, 14, 10).scale(1, 0.75, 0.74), cloth, 1], head: [head, skin, 1], hair: [hair, cloth, 1],
      arm: [limb(0.056, 0.044, 0.29), cloth, 2], fore: [limb(0.044, 0.033, 0.25), cloth, 2], hand: [new THREE.SphereGeometry(0.042, 8, 6).scale(0.7, 1.3, 1), skin, 2],
      thigh: [limb(0.082, 0.06, 0.43), cloth, 2], shin: [limb(0.058, 0.042, 0.42), cloth, 2], shoe: [new THREE.CapsuleGeometry(0.046, 0.15, 4, 8).rotateX(Math.PI / 2).scale(1, 0.85, 1), cloth, 2],
    };
    this.meshes = Object.fromEntries(PARTS.map((p) => { const [g, m, k] = geo[p], im = new THREE.InstancedMesh(g, m, max * k); im.frustumCulled = false; im.castShadow = true; im.count = 0; im.setColorAt(0, new THREE.Color()); scene.add(im); return [p, im]; })) as Record<Part, THREE.InstancedMesh>;
  }
  begin() { for (const p of PARTS) this.n[p] = 0; }
  private put(p: Part, m: THREE.Matrix4, c: THREE.Color) { const i = this.n[p]++; this.meshes[p].setMatrixAt(i, m); this.meshes[p].setColorAt(i, c); }

  add(p: Pose, l: Look) {
    const g = p.gait, run = Math.max(0, g - 1), swing = Math.min(g, 1) * 0.48 + run * 0.4, s = Math.sin(p.phase), bob = Math.abs(Math.cos(p.phase)) * 0.028 * Math.min(g, 1.4);
    root.makeRotationY(p.heading); root.setPosition(p.x, p.y, p.z);
    if (p.fall) root.multiply(rot.makeRotationX(-p.fall * 1.5)).multiply(rot.makeTranslation(0, p.fall * 0.13, 0));
    root.multiply(rot.makeScale(l.height, l.height, l.height));
    body.copy(root).multiply(rot.makeTranslation(0, 0.9 + bob - run * 0.03, 0)).multiply(rot.makeRotationX(0.03 + run * 0.18));
    this.put('hips', m.copy(body), l.legs); this.put('torso', m.copy(body).multiply(rot.makeRotationY(s * 0.1 * g)), l.top);
    this.put('head', m.copy(body).multiply(rot.makeTranslation(0, 0.73, 0.015)), l.skin); this.put('hair', m.copy(body).multiply(rot.makeTranslation(0, 0.745, -0.006)), l.hair);
    for (const side of [1, -1]) {
      const q = s * side, arm = -q * swing * 0.85, bend = 0.16 + Math.min(g, 1) * 0.22 + run * 1.1;
      m.copy(body).multiply(rot.makeTranslation(side * 0.205, 0.475, 0)).multiply(rot.makeRotationZ(side * 0.09)).multiply(rot.makeRotationX(arm)); this.put('arm', m, l.top);
      m.multiply(rot.makeTranslation(0, -0.285, 0)).multiply(rot.makeRotationX(-bend)); this.put('fore', m, l.top); this.put('hand', m.multiply(rot.makeTranslation(0, -0.29, 0)), l.skin);
      const thigh = -q * swing, lift = Math.max(0, Math.cos(p.phase * 1 + (side > 0 ? 0 : Math.PI))), knee = 0.06 + lift * (0.75 * Math.min(g, 1) + run * 0.65);
      m.copy(body).multiply(rot.makeTranslation(side * 0.085, 0, 0)).multiply(rot.makeRotationX(thigh - run * 0.12)); this.put('thigh', m, l.legs);
      m.multiply(rot.makeTranslation(0, -0.425, 0)).multiply(rot.makeRotationX(knee)); this.put('shin', m, l.legs);
      this.put('shoe', m.multiply(rot.makeTranslation(0, -0.435, 0.045)).multiply(rot.makeRotationX(-knee * 0.45 - thigh * 0.4)), l.shoes);
    }
  }
  end() { for (const p of PARTS) { const im = this.meshes[p]; im.count = this.n[p]; im.instanceMatrix.needsUpdate = true; im.instanceColor!.needsUpdate = true; } }
}
const root = new THREE.Matrix4(), body = new THREE.Matrix4(), m = new THREE.Matrix4(), rot = new THREE.Matrix4();
