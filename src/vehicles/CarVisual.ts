import * as THREE from 'three';
import { mirrorView } from '../render/Renderer';
import { patchWorld, worldUniforms } from '../world/Materials';
import type { VehiclePhysics } from './VehiclePhysics';
import { lampTexture, bodyTexture, buildBody, buildInterior, buildWheel, type BodyParts } from './VehicleModel';
import type { BodyShape, BodyStyle, Tuning, VehicleSpec } from './VehicleSpecs';

const bodies = new Map<string, BodyParts>(), skins = new Map<string, THREE.Texture>();
export function bodyFor(style: BodyStyle, shape: BodyShape, fine: boolean) {
  const k = style + fine;
  let b = bodies.get(k);
  if (!b) bodies.set(k, (b = buildBody(shape, style, fine)));
  return b;
}
export function skinFor(style: BodyStyle, shape: BodyShape, size = 2048) {
  let t = skins.get(style);
  if (!t) skins.set(style, (t = bodyTexture(shape, style, size)));
  return t;
}
export function paintMaterial(map: THREE.Texture, color: number) {
  const m = patchWorld(new THREE.MeshPhysicalMaterial({ map, color, roughness: 0.42, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.1 }));
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    base.call(m, s, r);
    // The bottom strip of the texture holds trim, plates and chrome, which must not take the paint colour.
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `if (vMapUv.y < 0.1) { diffuseColor.rgb /= max(diffuse, vec3(1e-4)); } else {
      #include <color_fragment>
    }`);
  };
  m.customProgramCacheKey = () => 'car-paint';
  return m;
}
let lampMaps: { head: THREE.Texture; tail: THREE.Texture } | null = null;
export const lampMaterial = (color: number, glow: number, kind?: 'head' | 'tail') => {
  lampMaps ??= { head: lampTexture('head'), tail: lampTexture('tail') };
  const map = kind ? lampMaps[kind] : null;
  return new THREE.MeshStandardMaterial({ color, map, emissiveMap: map, emissive: glow, emissiveIntensity: 0, roughness: 0.12, metalness: 0.1 });
};

export const WHEEL_NAMES = ['Split five', 'Ten spoke', 'Turbine', 'Steel'];

/** The visible player car: bodywork, wheels, lamps, dents and cockpit. */
export class CarVisual {
  readonly root = new THREE.Group();
  /** Offset so model coordinates (origin on the ground) line up with the physics centre of mass. */
  readonly chassis = new THREE.Group();
  readonly interior: ReturnType<typeof buildInterior>;
  private readonly bodyMesh: THREE.Mesh;
  private readonly paint: THREE.MeshPhysicalMaterial; private readonly cabin: THREE.MeshPhysicalMaterial;
  private readonly head = lampMaterial(0xffffff, 0xfff3dd, 'head'); private readonly tail = lampMaterial(0xc01214, 0xff1410, 'tail');
  private readonly turnL = lampMaterial(0xb8741c, 0xff8a10); private readonly turnR = lampMaterial(0xb8741c, 0xff8a10);
  private readonly tyreMat = patchWorld(new THREE.MeshStandardMaterial({ color: 0x151516, roughness: 0.92 }));
  private readonly rimMat = patchWorld(new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.28, metalness: 0.85 }));
  private wheels: { steer: THREE.Group; spin: THREE.Group }[] = [];
  readonly beams: THREE.SpotLight;
  private readonly pristine: Float32Array;
  private wheelDesign = -1;
  private cockpit = false;
  damaged = false;

  constructor(readonly spec: VehicleSpec, tuning: Tuning) {
    const b = spec.body, parts = bodyFor(spec.style, b, true), skin = skinFor(spec.style, b);
    this.paint = paintMaterial(skin, tuning.paint); this.cabin = paintMaterial(skin, tuning.paint);
    const g = parts.body.clone();
    this.pristine = (g.getAttribute('position').array as Float32Array).slice();
    this.bodyMesh = new THREE.Mesh(g, [this.paint, this.cabin]);
    this.chassis.add(this.bodyMesh, new THREE.Mesh(parts.head, this.head), new THREE.Mesh(parts.tail, this.tail), new THREE.Mesh(parts.turnL, this.turnL), new THREE.Mesh(parts.turnR, this.turnR));
    this.interior = buildInterior(b, spec.style);
    (this.interior.mirror.material as THREE.MeshBasicMaterial).map = mirrorView;
    this.interior.group.visible = false;
    this.chassis.add(this.interior.group);
    this.beams = new THREE.SpotLight(0xffefd2, 0, 110, 0.5, 0.8, 1.7);
    this.beams.position.set(0, b.noseY - 0.05, b.length / 2 + 0.05);
    this.beams.target.position.set(0, b.noseY - 1.55, b.length / 2 + 17);
    this.chassis.add(this.beams, this.beams.target);
    const d = spec.drive;
    this.chassis.position.set(0, -d.comY, -b.wheelbase * (d.frontWeight - 0.5));
    this.root.add(this.chassis);
    this.applyTuning(tuning);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !isIn(o, this.interior.group)) { o.castShadow = true; o.receiveShadow = true; } });
  }

  applyTuning(t: Tuning) {
    for (const m of [this.paint, this.cabin]) {
      m.color.set(t.paint);
      m.metalness = t.finish === 'metallic' ? 0.55 : 0; m.roughness = t.finish === 'matte' ? 0.62 : t.finish === 'metallic' ? 0.34 : 0.42;
      m.clearcoat = t.finish === 'matte' ? 0.08 : 1;
    }
    this.rimMat.color.set(t.rim);
    if (t.wheel === this.wheelDesign) return;
    this.wheelDesign = t.wheel;
    for (const w of this.wheels) this.root.remove(w.steer);
    const geo = buildWheel(this.spec.body.wheelRadius, this.spec.body.wheelWidth, t.wheel, true);
    this.wheels = [1, -1, 1, -1].map((side) => {
      const steer = new THREE.Group(), spin = new THREE.Group();
      const parts = [new THREE.Mesh(geo.tyre, this.tyreMat), new THREE.Mesh(geo.rim, this.rimMat)];
      for (const p of parts) { p.castShadow = true; p.receiveShadow = true; if (side < 0) p.rotation.y = Math.PI; spin.add(p); }
      steer.add(spin); this.root.add(steer);
      return { steer, spin };
    });
  }

  setCockpit(on: boolean) {
    if (on === this.cockpit) return;
    this.cockpit = on;
    this.cabin.visible = !on; this.interior.group.visible = on;
  }

  update(p: VehiclePhysics, lights: { head: boolean; brake: boolean; reverse: boolean; left: boolean; right: boolean }, interpolated: { pos: THREE.Vector3; quat: THREE.Quaternion }) {
    this.root.position.copy(interpolated.pos); this.root.quaternion.copy(interpolated.quat);
    p.wheels.forEach((w, i) => {
      const v = this.wheels[i];
      v.steer.position.set(w.ax, p.wheelHeight(i), w.az);
      v.steer.rotation.y = w.steer; v.spin.rotation.x = w.spin;
    });
    this.head.emissiveIntensity = lights.head ? 5 : 0.12;
    this.beams.intensity = lights.head ? 160 + 1300 * worldUniforms.uNight.value : 0;
    this.tail.emissiveIntensity = lights.brake ? 5.5 : lights.head ? 1.5 : 0.05;
    this.turnL.emissiveIntensity = lights.left ? 5 : 0; this.turnR.emissiveIntensity = lights.right ? 5 : 0;
    this.interior.wheel.rotation.z = -p.steerAngle * 6.5;
  }

  /** Push bodywork in around an impact. `at` and `dir` are in model space. */
  dent(at: THREE.Vector3, dir: THREE.Vector3, depth: number) {
    const pos = this.bodyMesh.geometry.getAttribute('position') as THREE.BufferAttribute, r = 0.55 + depth * 1.6;
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i) - at.x, (pos.getY(i) - at.y) * 0.8, pos.getZ(i) - at.z);
      if (d > r) continue;
      const crumple = 0.75 + 0.5 * Math.abs(Math.sin(this.pristine[i * 3] * 23 + this.pristine[i * 3 + 1] * 31 + this.pristine[i * 3 + 2] * 17));
      const k = depth * (1 - d / r) ** 1.4 * crumple, x = pos.getX(i) + dir.x * k, z = pos.getZ(i) + dir.z * k, y = pos.getY(i) + dir.y * k;
      // Never fold further than 30 cm from the factory shape.
      const ox = this.pristine[i * 3], oy = this.pristine[i * 3 + 1], oz = this.pristine[i * 3 + 2], m = Math.hypot(x - ox, y - oy, z - oz), s = m > 0.3 ? 0.3 / m : 1;
      pos.setXYZ(i, ox + (x - ox) * s, oy + (y - oy) * s, oz + (z - oz) * s);
    }
    pos.needsUpdate = true; this.damaged = true;
    this.bodyMesh.geometry.computeVertexNormals();
  }
  repair() {
    if (!this.damaged) return;
    const g = this.bodyMesh.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute;
    (pos.array as Float32Array).set(this.pristine); pos.needsUpdate = true;
    (g.getAttribute('normal') as THREE.BufferAttribute).copy(bodyFor(this.spec.style, this.spec.body, true).body.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
    this.damaged = false;
  }
}
function isIn(o: THREE.Object3D, p: THREE.Object3D) {
  for (let q: THREE.Object3D | null = o; q; q = q.parent) if (q === p) return true;
  return false;
}
