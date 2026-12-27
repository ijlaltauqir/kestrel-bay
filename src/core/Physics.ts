import RAPIER from '@dimforge/rapier3d-compat';

export type Surface = 'road' | 'sidewalk' | 'grass' | 'sand' | 'metal';
/** Collision membership bits. */
export const G = { GROUND: 1, STATIC: 2, PLAYER: 4, TRAFFIC: 8, PROP: 16, WALKER: 32 } as const;
export const groups = (member: number, hits: number) => ((member << 16) | hits) >>> 0;
const ALL = 0xffff;

export interface RayHit { distance: number; nx: number; ny: number; nz: number; surface: Surface; collider: number }

/** Thin wrapper around the Rapier world: fixed stepping, static geometry and surface lookup. */
export class Physics {
  static async init() {
    await RAPIER.init();
  }
  readonly world: RAPIER.World;
  readonly events: RAPIER.EventQueue;
  /** Seconds per physics step. */
  readonly step = 1 / 120;
  private readonly fixed: RAPIER.RigidBody;
  private readonly surfaces = new Map<number, Surface>();
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.step;
    this.events = new RAPIER.EventQueue(true);
    this.fixed = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  }

  addTrimesh(positions: Float32Array, indices: Uint32Array, surface: Surface) {
    const c = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(positions, indices).setFriction(0.7).setCollisionGroups(groups(G.GROUND, ALL)),
      this.fixed,
    );
    this.surfaces.set(c.handle, surface);
  }
  addBox(x: number, y: number, z: number, hx: number, hy: number, hz: number, rotY = 0, surface?: Surface, friction = 0.35) {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setRotation({ x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) })
      .setFriction(friction)
      .setRestitution(0.05)
      .setCollisionGroups(groups(surface ? G.GROUND : G.STATIC, ALL));
    const c = this.world.createCollider(desc, this.fixed);
    if (surface) this.surfaces.set(c.handle, surface);
  }
  addCylinder(x: number, y: number, z: number, halfHeight: number, radius: number) {
    this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(halfHeight, radius).setTranslation(x, y, z).setFriction(0.4)
        .setCollisionGroups(groups(G.STATIC, ALL)),
      this.fixed,
    );
  }

  /** Cast a ray and return the nearest hit, with the surface it landed on. */
  cast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, hits: number, out: RayHit): boolean {
    const r = this.ray;
    r.origin.x = ox; r.origin.y = oy; r.origin.z = oz;
    r.dir.x = dx; r.dir.y = dy; r.dir.z = dz;
    const h = this.world.castRayAndGetNormal(r, max, true, undefined, groups(ALL, hits));
    if (!h) return false;
    out.distance = h.timeOfImpact;
    out.nx = h.normal.x; out.ny = h.normal.y; out.nz = h.normal.z;
    out.collider = h.collider.handle;
    out.surface = this.surfaces.get(h.collider.handle) ?? 'road';
    return true;
  }
  advance() {
    this.world.step(this.events);
  }
}
export { RAPIER };
