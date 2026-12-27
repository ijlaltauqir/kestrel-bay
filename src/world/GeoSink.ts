import * as THREE from 'three';

type V3 = readonly [number, number, number];
class Bucket {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
}
export const CHUNK = 170;

/**
 * Collects static geometry by material and map chunk, then emits one merged mesh per bucket.
 * That keeps draw calls low while still letting the camera cull what it cannot see.
 */
export class GeoSink {
  private readonly buckets = new Map<string, Bucket>();

  private bucket(mat: string, x: number, z: number) {
    const k = `${mat}|${Math.floor(x / CHUNK)}|${Math.floor(z / CHUNK)}`;
    let b = this.buckets.get(k);
    if (!b) this.buckets.set(k, (b = new Bucket()));
    return b;
  }

  /** Four corners, counter-clockwise seen from the front. */
  quad(mat: string, a: V3, b: V3, c: V3, d: V3, uv: readonly number[], color = 0xffffff, home?: { x: number; z: number }, shade?: readonly number[]) {
    const k = this.bucket(mat, home?.x ?? (a[0] + c[0]) / 2, home?.z ?? (a[2] + c[2]) / 2);
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const i = k.pos.length / 3;
    tmp.set(color);
    [a, b, c, d].forEach((p, n) => {
      const s = shade ? shade[n] : 1;
      k.pos.push(p[0], p[1], p[2]); k.nor.push(nx, ny, nz); k.uv.push(uv[n * 2], uv[n * 2 + 1]);
      k.col.push(tmp.r * s, tmp.g * s, tmp.b * s);
    });
    k.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  tri(mat: string, a: V3, b: V3, c: V3, uv: readonly number[], color = 0xffffff, home?: { x: number; z: number }) {
    this.quad(mat, a, b, c, c, [...uv, uv[4], uv[5]], color, home);
  }

  /** Box with metre-scaled UVs. `rot` turns it about +Y; `faces` can skip the hidden bottom. */
  box(mat: string, x: number, y: number, z: number, w: number, h: number, d: number, rot = 0, color = 0xffffff, uvScale = 1, opts: { bottom?: boolean; top?: string | null } = {}) {
    const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hh = h / 2, hd = d / 2, home = { x, z };
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const u = w * uvScale, v = h * uvScale, t = d * uvScale;
    this.quad(mat, p(-hw, -hh, hd), p(hw, -hh, hd), p(hw, hh, hd), p(-hw, hh, hd), [0, 0, u, 0, u, v, 0, v], color, home);
    this.quad(mat, p(hw, -hh, -hd), p(-hw, -hh, -hd), p(-hw, hh, -hd), p(hw, hh, -hd), [0, 0, u, 0, u, v, 0, v], color, home);
    this.quad(mat, p(hw, -hh, hd), p(hw, -hh, -hd), p(hw, hh, -hd), p(hw, hh, hd), [0, 0, t, 0, t, v, 0, v], color, home);
    this.quad(mat, p(-hw, -hh, -hd), p(-hw, -hh, hd), p(-hw, hh, hd), p(-hw, hh, -hd), [0, 0, t, 0, t, v, 0, v], color, home);
    if (opts.top !== null) this.quad(opts.top ?? mat, p(-hw, hh, hd), p(hw, hh, hd), p(hw, hh, -hd), p(-hw, hh, -hd), [0, 0, u, 0, u, t, 0, t], color, home);
    if (opts.bottom) this.quad(mat, p(-hw, -hh, -hd), p(hw, -hh, -hd), p(hw, -hh, hd), p(-hw, -hh, hd), [0, 0, u, 0, u, t, 0, t], color, home);
  }

  /** Vertical tapered tube, used for poles, piers and tanks. */
  tube(mat: string, x: number, y0: number, z: number, r0: number, r1: number, h: number, sides = 10, color = 0xffffff, cap = true) {
    const home = { x, z };
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, b = ((i + 1) / sides) * Math.PI * 2;
      const p = (t: number, r: number, y: number): V3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
      this.quad(mat, p(b, r0, y0), p(a, r0, y0), p(a, r1, y0 + h), p(b, r1, y0 + h), [b * r0, 0, a * r0, 0, a * r0, h, b * r0, h], color, home);
      if (cap && r1 > 0.02) this.tri(mat, p(b, r1, y0 + h), p(a, r1, y0 + h), [x, y0 + h, z], [0, 0, 1, 0, 0.5, 1], color, home);
    }
  }
  /** Straight bar between two points. */
  beam(mat: string, a: V3, b: V3, r: number, color = 0xffffff, sides = 6) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length();
    d.normalize();
    const u = new THREE.Vector3(0, 1, 0);
    if (Math.abs(d.y) > 0.9) u.set(1, 0, 0);
    const s = new THREE.Vector3().crossVectors(d, u).normalize(), t = new THREE.Vector3().crossVectors(s, d);
    const home = { x: (a[0] + b[0]) / 2, z: (a[2] + b[2]) / 2 };
    const p = (o: V3, k: number): V3 => {
      const c = Math.cos(k) * r, e = Math.sin(k) * r;
      return [o[0] + s.x * c + t.x * e, o[1] + s.y * c + t.y * e, o[2] + s.z * c + t.z * e];
    };
    for (let i = 0; i < sides; i++) {
      const k0 = (i / sides) * Math.PI * 2, k1 = ((i + 1) / sides) * Math.PI * 2;
      this.quad(mat, p(a, k0), p(a, k1), p(b, k1), p(b, k0), [0, 0, r, 0, r, L, 0, L], color, home);
    }
  }

  build(material: (key: string) => THREE.Material, configure?: (mesh: THREE.Mesh, key: string) => void): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [k, b] of this.buckets) {
      const key = k.split('|')[0], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.setIndex(b.idx);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, material(key));
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      m.name = key;
      configure?.(m, key);
      out.push(m);
    }
    this.buckets.clear();
    return out;
  }
}
const tmp = new THREE.Color();
