import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../core/math';
import { patchWorld, std } from './Materials';
import { canvas, texture } from './Textures';

export interface PropPart { geo: THREE.BufferGeometry; mat: THREE.Material; shadow?: boolean }
export interface PropType { near: PropPart[]; far?: PropPart[]; range: number }

/** Merged, vertex-coloured geometry from simple solids. */
class Kit {
  private readonly parts: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    const n = g.getAttribute('position').count, c = new Float32Array(n * 3), k = new THREE.Color(color);
    for (let i = 0; i < n; i++) c.set([k.r, k.g, k.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.parts.push(g.index ? g.toNonIndexed() : g);
    return this;
  }
  box(color: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0, rx = 0) { return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry); }
  tube(color: number, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, sides = 10, rx = 0, rz = 0) { return this.add(new THREE.CylinderGeometry(r1, r0, h, sides), color, x, y, z, rx, 0, rz); }
  done() { return mergeGeometries(this.parts)!; }
}

/** Foliage sheet: hundreds of small leaves on a transparent card. */
function leafCard(kind: 'broad' | 'pine' | 'palm', seed: number) {
  const n = 512, [c, g] = canvas(n), r = new Rng(seed);
  g.clearRect(0, 0, n, n);
  if (kind === 'palm') {
    g.strokeStyle = '#7d8a4a'; g.lineWidth = 9; g.beginPath(); g.moveTo(0, n / 2); g.lineTo(n, n / 2); g.stroke();
    for (let i = 0; i < 70; i++) { const x = 20 + i * 7, l = 190 * Math.sin(Math.min(1, (i + 8) / 40) * 1.57) * (1 - (i / 78) ** 3); for (const s of [1, -1]) { g.fillStyle = `hsl(${r.range(78, 96)},${r.range(34, 48)}%,${r.range(24, 40)}%)`; g.beginPath(); g.moveTo(x, n / 2); g.lineTo(x + 46, n / 2 + s * l); g.lineTo(x + 10, n / 2); g.fill(); } }
  } else for (let i = 0; i < (kind === 'pine' ? 900 : 620); i++) {
    const a = r.range(0, 6.28), d = Math.sqrt(r.next()) * n * 0.46, x = n / 2 + Math.cos(a) * d, y = n / 2 + Math.sin(a) * d, light = r.range(20, 42) + (1 - y / n) * 12;
    g.save(); g.translate(x, y); g.rotate(r.range(0, 6.28));
    g.fillStyle = kind === 'pine' ? `hsl(${r.range(98, 132)},${r.range(14, 24)}%,${light * 0.62}%)` : `hsl(${r.range(70, 96)},${r.range(20, 34)}%,${light * 0.92}%)`;
    g.beginPath(); if (kind === 'pine') g.ellipse(0, 0, 26, 2.6, 0, 0, 7); else g.ellipse(0, 0, r.range(11, 19), r.range(5, 9), 0, 0, 7); g.fill(); g.restore();
  }
  const t = texture(c, true, false);
  return t;
}
export const windUniform = { value: 0 };
function foliage(map: THREE.Texture): THREE.Material {
  const m = std({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, envMapIntensity: 0.55 });
  patchWorld(m);
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    base.call(m, s, r); s.uniforms.uWind = windUniform;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x*.7+instanceMatrix[3].z*.5; transformed.xz += sin(uWind*1.4+ph+position.y*.8)*.022*max(position.y-1.5,0.);
      #endif`);
    // Cards keep their outward normals on both faces, so crowns shade like volumes.
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal); nonPerturbedNormal = normal;');
  };
  m.customProgramCacheKey = () => 'foliage';
  return m;
}
/** Crossed leaf cards spread over an ellipsoid, lit as if they were one round crown. */
function crown(cards: number, size: number, rx: number, ry: number, cy: number, seed: number, lobes = 1) {
  const r = new Rng(seed), pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), n = new THREE.Vector3(), centre = new THREE.Vector3();
  const hubs = Array.from({ length: lobes }, (_, i) => new THREE.Vector3(i ? r.range(-0.5, 0.5) * rx : 0, i ? r.range(-0.3, 0.45) * ry : 0, i ? r.range(-0.5, 0.5) * rx : 0));
  for (let i = 0; i < cards; i++) {
    const u = r.range(-1, 1), t = r.range(0, 6.28), k = 0.55 + 0.42 * r.next(), s = Math.sqrt(1 - u * u), hub = hubs[i % lobes], f = lobes > 1 ? 0.72 : 1;
    centre.set(Math.cos(t) * s * rx * k * f, u * ry * k * f, Math.sin(t) * s * rx * k * f).add(hub);
    q.setFromEuler(new THREE.Euler(r.range(-0.9, 0.9), r.range(0, 6.28), r.range(-0.9, 0.9)));
    const w = size * r.range(0.8, 1.2), v = pos.length / 3;
    a.set(w / 2, 0, 0).applyQuaternion(q); b.set(0, w / 2, 0).applyQuaternion(q);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [centre.x + a.x * sx + b.x * sy, centre.y + a.y * sx + b.y * sy, centre.z + a.z * sx + b.z * sy];
      pos.push(p[0], p[1] + cy, p[2]); n.set(p[0] / rx, p[1] / ry + 0.25, p[2] / rx).normalize(); nor.push(n.x, n.y, n.z); uv.push((sx + 1) / 2, (sy + 1) / 2);
      const ao = 0.48 + 0.52 * Math.min(1, Math.hypot(p[0] / rx, p[1] / ry, p[2] / rx)) * (0.72 + 0.28 * Math.min(1, (p[1] / ry + 1) / 1.4)); col.push(ao, ao, ao);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
function trunk(h: number, r: number, seed: number, color = 0x5d4c3c, branches = 4) {
  const k = new Kit(), rng = new Rng(seed);
  k.tube(color, r, r * 0.6, h, 0, h / 2, 0, 9);
  for (let i = 0; i < branches; i++) { const g = new THREE.CylinderGeometry(r * 0.18, r * 0.42, h * 0.62, 6); g.translate(0, h * 0.31, 0); g.rotateZ(rng.range(0.4, 0.8)); g.rotateY((i / branches) * 6.28 + rng.range(-0.4, 0.4)); k.add(g, color, 0, h * 0.72, 0); }
  return k.done();
}
function conifer(cards: number, h: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) { const t = i / 6, w = (1 - t) * h * 0.24 + 0.5; parts.push(crown(Math.ceil(cards / 6), w * 1.5, w, h * 0.09, h * (0.22 + t * 0.76), 60 + i)); }
  return mergeGeometries(parts)!;
}
function palmCrown(h: number) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [], r = new Rng(9);
  for (let f = 0; f < 17; f++) {
    const a = (f / 17) * 6.28 * 2.6, lift = r.range(0.1, 0.95), len = r.range(2.7, 3.5), seg = 5, base = pos.length / 3;
    for (let i = 0; i <= seg; i++) for (const s of [-1, 1]) {
      const t = i / seg, x = t * len, y = Math.sin(t * 2.1) * lift * 1.3 - t * t * 1.7, w = 0.75 * s;
      pos.push(Math.cos(a) * x - Math.sin(a) * w, h + y - Math.abs(w) * 0.25, Math.sin(a) * x + Math.cos(a) * w); nor.push(Math.cos(a) * 0.3, 0.9, Math.sin(a) * 0.3); uv.push(t, s > 0 ? 1 : 0); const k = 0.6 + 0.4 * t; col.push(k, k, k);
    }
    for (let i = 0; i < seg; i++) { const b = base + i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}

/** Printed front and plain grey back, cut to the same outline. */
function sign(geo: THREE.BufferGeometry, draw: (g: CanvasRenderingContext2D) => void): PropPart[] {
  const [c, g] = canvas(256), [b, k] = canvas(256); draw(g);
  k.drawImage(c, 0, 0); k.globalCompositeOperation = 'source-in'; k.fillStyle = '#7f8689'; k.fillRect(0, 0, 256, 256);
  const mat = (t: HTMLCanvasElement, side: THREE.Side) => patchWorld(new THREE.MeshStandardMaterial({ map: texture(t, true, false), alphaTest: 0.5, roughness: 0.45, side }));
  return [{ geo, mat: mat(c, THREE.FrontSide) }, { geo, mat: mat(b, THREE.BackSide) }];
}
const roundSign = (geo: THREE.BufferGeometry, text: string) => sign(geo, (g) => { g.fillStyle = '#c4161c'; g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 128, 96, 0, 7); g.fill(); g.fillStyle = '#111'; g.font = '700 112px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 136); });

export type PropName = keyof ReturnType<typeof buildProps>;
export function buildProps() {
  const solid = patchWorld(std({ roughness: 0.55, metalness: 0.1 })), metal = patchWorld(std({ roughness: 0.4, metalness: 0.55 })), wood = patchWorld(std({ roughness: 0.85 }));
  const glow = (color: number, night: number) => { const m = new THREE.MeshStandardMaterial({ color: 0xf2efe6, emissive: color, emissiveIntensity: 0, roughness: 0.3 }); m.userData.night = night; return m; };
  const lampGlow = glow(0xffc982, 9), coolGlow = glow(0xffe2b8, 9);
  const broad = foliage(leafCard('broad', 1)), pine = foliage(leafCard('pine', 2)), palm = foliage(leafCard('palm', 3)), bark = patchWorld(std({ roughness: 0.95 }));
  const pole = 0x3a4144;
  const post = (h: number, r = 0.045) => new Kit().tube(0x9aa1a4, r, r, h, 0, h / 2, 0, 8).done();
  const plate = (w: number, h: number, y: number, z = 0.05) => { const g = new THREE.PlaneGeometry(w, h); g.translate(0, y, z); return g; };
  const lamp = new Kit().tube(pole, 0.13, 0.13, 0.9, 0, 0.45, 0, 10).tube(pole, 0.09, 0.055, 7.4, 0, 4.4, 0, 10).box(pole, 0.07, 0.07, 2.2, 0, 8.02, 1, 0, -0.07).box(0x4c5457, 0.3, 0.12, 0.9, 0, 8.12, 2.3).done();
  const lampHead = new THREE.BoxGeometry(0.24, 0.04, 0.72).translate(0, 8.05, 2.3);
  const twin = new Kit().tube(0x8b9396, 0.16, 0.08, 10, 0, 5.8, 0, 10).box(0x8b9396, 0.08, 0.08, 6, 0, 10.7, 0).box(0x596164, 0.34, 0.14, 1, 0, 10.72, 3.2).box(0x596164, 0.34, 0.14, 1, 0, 10.72, -3.2).done();
  const twinHead = mergeGeometries([new THREE.BoxGeometry(0.28, 0.04, 0.84).translate(0, 10.63, 3.2), new THREE.BoxGeometry(0.28, 0.04, 0.84).translate(0, 10.63, -3.2)])!;
  const garden = new Kit().tube(pole, 0.09, 0.06, 3.2, 0, 1.6, 0, 8).tube(pole, 0.22, 0.05, 0.22, 0, 3.78, 0, 10).done(), gardenHead = new THREE.SphereGeometry(0.2, 12, 8).translate(0, 3.45, 0);
  const tree = (h: number, r: number, cards: number, size: number, rx: number, ry: number, cy: number, seed: number): PropType => ({
    near: [{ geo: trunk(h, r, seed), mat: bark, shadow: true }, { geo: crown(cards, size, rx, ry, cy, seed, 5), mat: broad, shadow: true }],
    far: [{ geo: new Kit().tube(0x5d4c3c, r, r * 0.6, h, 0, h / 2, 0, 5).done(), mat: bark }, { geo: crown(Math.ceil(cards * 0.22), size * 1.75, rx, ry, cy, seed, 3), mat: broad }], range: 620,
  });
  return {
    streetLamp: { near: [{ geo: lamp, mat: metal, shadow: true }, { geo: lampHead, mat: lampGlow }], range: 420 },
    highwayLamp: { near: [{ geo: twin, mat: metal, shadow: true }, { geo: twinHead, mat: coolGlow }], range: 700 },
    gardenLamp: { near: [{ geo: garden, mat: metal, shadow: true }, { geo: gardenHead, mat: lampGlow }], range: 260 },
    treeA: tree(3.4, 0.2, 130, 1.7, 2.7, 2.3, 5.4, 11), treeB: tree(2.7, 0.15, 90, 1.4, 2, 2.1, 4.4, 12), treeC: tree(4.6, 0.28, 170, 2.1, 3.7, 3, 7.3, 13),
    pine: { near: [{ geo: trunk(9, 0.22, 5, 0x4a3b30, 0), mat: bark, shadow: true }, { geo: conifer(96, 11), mat: pine, shadow: true }], far: [{ geo: conifer(24, 11), mat: pine }], range: 900 } as PropType,
    palm: { near: [{ geo: (() => { const g = new Kit(); for (let i = 0; i < 9; i++) g.tube(i % 2 ? 0x8a755c : 0x77644e, 0.2 - i * 0.008, 0.17 - i * 0.008, 0.82, 0, 0.4 + i * 0.78, 0, 9); return g.done(); })(), mat: bark, shadow: true }, { geo: palmCrown(7.1), mat: palm, shadow: true }], range: 520 } as PropType,
    bush: { near: [{ geo: crown(26, 0.8, 0.75, 0.5, 0.5, 21), mat: broad, shadow: true }], range: 190 } as PropType,
    hedge: { near: [{ geo: (() => { const g: THREE.BufferGeometry[] = []; for (let i = 0; i < 4; i++) { const c = crown(16, 0.8, 0.5, 0.45, 0.5, 30 + i); c.translate(-1.2 + i * 0.8, 0, 0); g.push(c); } return mergeGeometries(g)!; })(), mat: broad, shadow: true }], range: 200 } as PropType,
    bench: { near: [{ geo: (() => { const k = new Kit(); for (let i = 0; i < 4; i++) k.box(0x7a5636, 1.7, 0.035, 0.1, 0, 0.45, -0.18 + i * 0.12); for (let i = 0; i < 3; i++) k.box(0x7a5636, 1.7, 0.1, 0.03, 0, 0.6 + i * 0.13, -0.27 - i * 0.02); for (const s of [-0.7, 0.7]) k.box(0x24282a, 0.05, 0.45, 0.45, s, 0.22, 0).box(0x24282a, 0.05, 0.5, 0.05, s, 0.68, -0.27); return k.done(); })(), mat: wood, shadow: true }], range: 160 },
    bin: { near: [{ geo: new Kit().tube(0x2d4a3e, 0.25, 0.28, 0.85, 0, 0.45, 0, 12).tube(0x1b2422, 0.3, 0.3, 0.08, 0, 0.9, 0, 12).done(), mat: solid, shadow: true }], range: 170 },
    cone: { near: [{ geo: new Kit().box(0x1e1e1e, 0.4, 0.04, 0.4, 0, 0.02, 0).tube(0xe8521a, 0.15, 0.03, 0.62, 0, 0.35, 0, 12).tube(0xf2f2ee, 0.112, 0.082, 0.14, 0, 0.4, 0, 12).done(), mat: solid, shadow: true }], range: 170 },
    crate: { near: [{ geo: new Kit().box(0xa9875c, 0.9, 0.7, 0.7, 0, 0.35, 0).box(0x8a6b45, 0.94, 0.07, 0.74, 0, 0.1, 0).box(0x8a6b45, 0.94, 0.07, 0.74, 0, 0.6, 0).done(), mat: wood, shadow: true }], range: 200 },
    hydrant: { near: [{ geo: new Kit().tube(0xb3261c, 0.13, 0.12, 0.6, 0, 0.3, 0, 10).tube(0xb3261c, 0.13, 0.02, 0.16, 0, 0.67, 0, 10).tube(0xd9c26a, 0.06, 0.06, 0.4, 0, 0.44, 0, 8, 0, Math.PI / 2).done(), mat: solid, shadow: true }], range: 140 },
    bollard: { near: [{ geo: new Kit().tube(0x2a3032, 0.07, 0.07, 0.9, 0, 0.45, 0, 10).tube(0xd8dcdc, 0.074, 0.074, 0.1, 0, 0.74, 0, 10).done(), mat: metal, shadow: true }], range: 150 },
    planter: { near: [{ geo: new Kit().box(0x9a948a, 1.7, 0.55, 0.7, 0, 0.27, 0).box(0x3a2e24, 1.55, 0.05, 0.56, 0, 0.56, 0).done(), mat: solid, shadow: true }, { geo: (() => { const g = [-0.45, 0.45].map((x) => crown(14, 0.55, 0.42, 0.32, 0.8, 41).translate(x, 0, 0)); return mergeGeometries(g)!; })(), mat: broad }], range: 170 },
    shelter: { near: [{ geo: new Kit().box(0x3a4144, 4.2, 0.12, 1.7, 0, 2.55, 0).box(0x3a4144, 0.08, 2.5, 0.08, -1.95, 1.25, -0.7).box(0x3a4144, 0.08, 2.5, 0.08, 1.95, 1.25, -0.7).box(0x3a4144, 0.08, 2.5, 0.08, -1.95, 1.25, 0.65).box(0x7a5636, 2.8, 0.06, 0.4, -0.3, 0.5, -0.45).box(0x24282a, 0.06, 0.5, 0.3, -1.5, 0.25, -0.45).box(0x24282a, 0.06, 0.5, 0.3, 0.9, 0.25, -0.45).done(), mat: metal, shadow: true }, { geo: new THREE.BoxGeometry(3.8, 1.9, 0.03).translate(0, 1.4, -0.72), mat: new THREE.MeshStandardMaterial({ color: 0xa9c4cc, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.2 }) }, ...sign(plate(1.1, 1.6, 1.4, 0).rotateY(-Math.PI / 2).translate(1.92, 0, -0.05), (g) => { const l = g.createLinearGradient(0, 0, 0, 256); l.addColorStop(0, '#e8703a'); l.addColorStop(1, '#2a4a66'); g.fillStyle = l; g.fillRect(0, 0, 256, 256); g.fillStyle = '#fff'; g.font = '700 40px Arial'; g.fillText('RIDE THE', 24, 70); g.fillText('QUAY LINE', 24, 116); g.beginPath(); g.arc(180, 190, 36, 0, 7); g.fill(); })], range: 260 },
    stopSign: { near: [{ geo: post(2.6), mat: metal, shadow: true }, ...sign(plate(0.8, 0.8, 2.4), (g) => { g.fillStyle = '#c4161c'; g.beginPath(); for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; g.lineTo(128 + Math.cos(a) * 128, 128 + Math.sin(a) * 128); } g.fill(); g.fillStyle = '#fff'; g.font = '700 84px Arial'; g.textAlign = 'center'; g.fillText('STOP', 128, 158); })], range: 230 },
    limit50: { near: [{ geo: post(2.7), mat: metal, shadow: true }, ...roundSign(plate(0.72, 0.72, 2.4), '50')], range: 230 },
    limit90: { near: [{ geo: post(2.9), mat: metal, shadow: true }, ...roundSign(plate(1, 1, 2.6), '90')], range: 300 },
    parkingSign: { near: [{ geo: post(3), mat: metal, shadow: true }, ...sign(plate(0.85, 0.85, 2.6), (g) => { g.fillStyle = '#1f55a5'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#fff'; g.font = '700 190px Arial'; g.textAlign = 'center'; g.fillText('P', 128, 196); })], range: 260 },
    giveWay: { near: [{ geo: post(2.6), mat: metal, shadow: true }, ...sign(plate(0.85, 0.78, 2.35), (g) => { g.fillStyle = '#c4161c'; g.beginPath(); g.moveTo(0, 0); g.lineTo(256, 0); g.lineTo(128, 250); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(46, 28); g.lineTo(210, 28); g.lineTo(128, 188); g.fill(); })], range: 230 },
    pump: { near: [{ geo: new Kit().box(0xc9ced0, 0.7, 0.16, 1.9, 0, 0.08, 0).box(0xf0f0ea, 0.55, 1.6, 0.95, 0, 0.95, 0).box(0xc23a22, 0.57, 0.36, 0.97, 0, 1.72, 0).box(0x15181a, 0.58, 0.34, 0.6, 0, 1.32, 0).box(0x1c1c1c, 0.62, 0.3, 0.1, 0, 0.95, 0.3).box(0x1c1c1c, 0.62, 0.3, 0.1, 0, 0.95, -0.3).done(), mat: solid, shadow: true }], range: 240 },
  } satisfies Record<string, PropType>;
}
