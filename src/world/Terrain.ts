import * as THREE from 'three';
import { clamp, fbm, smoothstep } from '../core/math';
import type { Physics } from '../core/Physics';
import { HIGHWAY_NORTH_Z, HIGHWAY_SOUTH_Z, RIVER, TUNNEL } from './cityPlan';
import type { RoadSystem } from './RoadSystem';

const STEP = 8;
const X0 = -968, X1 = 1160, Z0 = -808, Z1 = 712;
export const WORLD_BOUNDS = { x0: X0 + 60, x1: X1 - 60, z0: Z0 + 60, z1: Z1 - 60 };

/** Hills, river valley and shoreline. Flat wherever there is road or city. */
export class Terrain {
  private readonly nx = (X1 - X0) / STEP + 1;
  private readonly nz = (Z1 - Z0) / STEP + 1;
  private readonly h: Float32Array;
  readonly mesh: THREE.Group;

  constructor(private readonly roads: RoadSystem, material: THREE.Material, physics: Physics) {
    this.h = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) this.h[j * this.nx + i] = this.shape(X0 + i * STEP, Z0 + j * STEP);
    this.mesh = this.build(material, physics);
  }

  private tunnelHill(x: number, z: number) {
    const cx = (TUNNEL.x0 + TUNNEL.x1) / 2, dx = (x - cx) / 104, dz = (z - TUNNEL.z) / 78, r = dx * dx + dz * dz;
    return r < 1 ? 38 * (1 - r) ** 0.8 * (0.85 + 0.3 * fbm(x * 0.03, z * 0.03, 3)) : 0;
  }

  private shape(x: number, z: number): number {
    const road = this.roads.nearest(x, z, 2);
    const inTunnel = Math.abs(z - TUNNEL.z) <= TUNNEL.half + 8 && x >= TUNNEL.x0 && x <= TUNNEL.x1;
    let away = road ? road.dist : 200;
    if (road && road.edge.def.type === 'highway' && x > TUNNEL.x0 + 4 && x < TUNNEL.x1 - 4 && Math.abs(z - TUNNEL.z) < 90) away = 200;
    // The hillside meets the top of the portal wall.
    if (inTunnel && (x === TUNNEL.x0 || x === TUNNEL.x1)) return 13.1;
    const flat = smoothstep(17, 62, away);
    // Distance outside the highway loop drives the height of the surrounding hills.
    const ox = Math.max(-540 - x, x - 740, 0), oz = Math.max(HIGHWAY_NORTH_Z - z, 0), out = Math.hypot(ox, oz);
    const ridge = smoothstep(10, 330, out) * 135 * (0.35 + 0.9 * fbm(x * 0.006 + 7, z * 0.006 + 3, 5));
    const strip = z < -262 && z > HIGHWAY_NORTH_Z && x < 390 ? 5 * fbm(x * 0.02, z * 0.02, 3) : 0;
    let h = -0.06 + flat * (ridge + strip) + Math.max(0, this.tunnelHill(x, z)) * (inTunnel ? 1 : flat);
    const south = smoothstep(HIGHWAY_SOUTH_Z - 40, HIGHWAY_SOUTH_Z + 90, z);
    if (south > 0) h = h * (1 - south) - 0.06 * south;
    // River cuts through everything; the sea takes over in the south.
    const d = Math.abs(x - RIVER.x), valley = smoothstep(40, 210, d);
    if (h > 0) h *= valley;
    h -= (1 - smoothstep(RIVER.half - 8, RIVER.half + 1, d)) * 7;
    h -= smoothstep(446, 492, z) * 7.5;
    return h;
  }

  height(x: number, z: number): number {
    const fx = clamp((x - X0) / STEP, 0, this.nx - 1.001), fz = clamp((z - Z0) / STEP, 0, this.nz - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, n = this.nx, h = this.h;
    const a = h[j * n + i], b = h[j * n + i + 1], c = h[(j + 1) * n + i], d = h[(j + 1) * n + i + 1];
    // Same diagonal as the mesh.
    return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  /** Portal cells are left open so the road can enter the hill. */
  private isPortal(i: number, j: number) {
    const x = X0 + i * STEP, z = Z0 + j * STEP;
    if (z < TUNNEL.z - TUNNEL.half - 8 || z >= TUNNEL.z + TUNNEL.half + 8) return false;
    return x === TUNNEL.x0 - STEP || x === TUNNEL.x1;
  }

  private build(material: THREE.Material, physics: Physics) {
    const { nx, nz, h } = this, group = new THREE.Group();
    const pos = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      pos[k] = X0 + i * STEP; pos[k + 1] = h[j * nx + i]; pos[k + 2] = Z0 + j * STEP;
    }
    const all: number[] = [], PATCH = 38;
    for (let pj = 0; pj < nz - 1; pj += PATCH) for (let pi = 0; pi < nx - 1; pi += PATCH) {
      const p: number[] = [], n: number[] = [], uv: number[] = [], idx: number[] = [];
      const w = Math.min(PATCH, nx - 1 - pi), d = Math.min(PATCH, nz - 1 - pj);
      for (let j = pj; j <= pj + d; j++) for (let i = pi; i <= pi + w; i++) {
        const x = X0 + i * STEP, z = Z0 + j * STEP, at = (a: number, b: number) => h[clamp(b, 0, nz - 1) * nx + clamp(a, 0, nx - 1)];
        const gx = at(i - 1, j) - at(i + 1, j), gz = at(i, j - 1) - at(i, j + 1), l = Math.hypot(gx, 2 * STEP, gz);
        p.push(x, h[j * nx + i], z); n.push(gx / l, (2 * STEP) / l, gz / l); uv.push(x / 6, z / 6);
      }
      for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
        if (this.isPortal(pi + i, pj + j)) continue;
        const a = j * (w + 1) + i, b = a + 1, c = a + w + 1, e = c + 1;
        idx.push(a, c, b, b, c, e);
        const A = (pj + j) * nx + pi + i;
        all.push(A, A + nx, A + 1, A + 1, A + nx, A + nx + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, material);
      m.receiveShadow = true; m.matrixAutoUpdate = false;
      group.add(m);
    }
    physics.addTrimesh(pos, new Uint32Array(all), 'grass');
    return group;
  }
}
