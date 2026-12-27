import * as THREE from 'three';
import type { Physics } from '../core/Physics';
import type { GeoSink } from './GeoSink';
import type { StaticProps } from './Props';
import { KERB } from './RoadMesh';
import type { Lane, RoadNode, RoadSystem } from './RoadSystem';

export type Light = 'green' | 'yellow' | 'red';
const GREEN = 11, YELLOW = 2.6, CLEAR = 1.6, WALK = 9;
const CYCLE = 2 * (GREEN + YELLOW + CLEAR) + WALK;
interface Head { node: RoadNode; group: number; index: number }

/** Signal timing for every junction plus the lamps that show it. Pedestrians get their own phase. */
export class TrafficSignals {
  private time = 0;
  private readonly offset = new Map<RoadNode, number>();
  private readonly heads: Head[] = [];
  private readonly lamps: THREE.InstancedMesh;
  private readonly state: number[] = [];

  constructor(roads: RoadSystem, sink: GeoSink, _props: StaticProps, physics: Physics, scene: THREE.Object3D) {
    const m = new THREE.Matrix4(), spots: THREE.Matrix4[] = [];
    let k = 0;
    for (const n of roads.nodes.values()) {
      if (n.kind !== 'signal') continue;
      this.offset.set(n, (k++ * 7.3) % CYCLE);
      for (const arm of n.arms) {
        // Heads stand on the far side of the junction, facing the drivers they control.
        const opp = n.arms.find((o) => o !== arm && o.dx * arm.dx + o.dz * arm.dz < -0.8), reach = opp ? opp.trim + 1.2 : Math.max(...n.arms.filter((o) => o !== arm).map((o) => o.half)) + 1.4;
        const half = Math.max(arm.half, opp?.half ?? 0), hwy = arm.edge.def.type === 'highway', lat = -(half + (hwy ? 1.2 : 0.8));
        const x = n.x - arm.dx * reach - arm.dz * lat, z = n.z - arm.dz * reach + arm.dx * lat, y = KERB, rot = Math.atan2(arm.dx, arm.dz);
        sink.tube('metal', x, 0, z, 0.13, 0.09, 6.3, 10, 0x3a4144); physics.addCylinder(x, 2.5, z, 2.5, 0.14);
        const mast = Math.min(half + 0.2, 8.5), ix = -arm.dz, iz = arm.dx;
        sink.beam('metal', [x, 6.1, z], [x + ix * mast, 6.35, z + iz * mast], 0.07, 0x3a4144, 8);
        for (const [d, h] of [[mast - 0.3, 5.75], [0.02, 3.1]] as const) {
          const hx = x + ix * d + arm.dx * 0.22, hz = z + iz * d + arm.dz * 0.22;
          sink.box('painted', hx, y + h, hz, 0.42, 1.18, 0.24, rot, 0x14181a); sink.box('painted', hx - arm.dx * 0.13, y + h, hz - arm.dz * 0.13, 0.64, 1.4, 0.03, rot, 0x0d1011);
          for (let i = 0; i < 3; i++) { this.heads.push({ node: n, group: arm.group, index: i }); spots.push(m.clone().makeRotationY(rot).setPosition(hx + arm.dx * 0.125, y + h + 0.37 - i * 0.37, hz + arm.dz * 0.125)); }
        }
      }
    }
    this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.145, 14, 8).scale(1, 1, 0.45), new THREE.MeshBasicMaterial({ toneMapped: true }), spots.length);
    spots.forEach((s, i) => { this.lamps.setMatrixAt(i, s); this.lamps.setColorAt(i, DARK[0]); });
    this.lamps.frustumCulled = false; scene.add(this.lamps);
    this.update(0);
  }
  private phase(n: RoadNode) { return (this.time + (this.offset.get(n) ?? 0)) % CYCLE; }
  light(n: RoadNode, group: number): Light {
    const t = this.phase(n) - group * (GREEN + YELLOW + CLEAR);
    return t >= 0 && t < GREEN ? 'green' : t >= GREEN && t < GREEN + YELLOW ? 'yellow' : 'red';
  }
  forLane(l: Lane): Light {
    const arm = l.to.arms.find((a) => a.edge === l.edge && a.atStart !== l.forward);
    return arm ? this.light(l.to, arm.group) : 'green';
  }
  /** True while there is still time to get across on foot. */
  canWalk(n: RoadNode) { const t = this.phase(n) - 2 * (GREEN + YELLOW + CLEAR); return t > 0.4 && t < 3.2; }
  update(dt: number) {
    this.time += dt;
    let dirty = false;
    this.heads.forEach((h, i) => {
      const l = this.light(h.node, h.group), on = (h.index === 0 && l === 'red') || (h.index === 1 && l === 'yellow') || (h.index === 2 && l === 'green'), s = on ? 1 : 0;
      if (this.state[i] === s) return;
      this.state[i] = s; dirty = true; this.lamps.setColorAt(i, (on ? LIT : DARK)[h.index]);
    });
    if (dirty) this.lamps.instanceColor!.needsUpdate = true;
  }
}
const LIT = [new THREE.Color(3.2, 0.06, 0.03), new THREE.Color(3, 1.05, 0.03), new THREE.Color(0.02, 1.7, 0.42)], DARK = [new THREE.Color(0.07, 0.012, 0.01), new THREE.Color(0.06, 0.035, 0.006), new THREE.Color(0.008, 0.05, 0.02)];
