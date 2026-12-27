import * as THREE from 'three';
import type { Physics } from '../core/Physics';
import { bodyFor, paintMaterial, skinFor } from '../vehicles/CarVisual';
import { buildWheel } from '../vehicles/VehicleModel';
import { TRAFFIC_SHAPES } from '../vehicles/VehicleSpecs';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WATER_Y } from './cityPlan';
import { CityGenerator } from './CityGenerator';
import { FACADE_RECIPES } from './Facades';
import { GeoSink } from './GeoSink';
import { Materials, patchWorld, std, worldUniforms } from './Materials';
import { buildProps, windUniform, type PropPart } from './PropLibrary';
import { LooseProps, StaticProps, type LooseType } from './Props';
import { RoadMesh } from './RoadMesh';
import { RoadSystem } from './RoadSystem';
import { Terrain } from './Terrain';
import { TrafficSignals } from './TrafficSignals';
import * as Tex from './Textures';
import type { Lamp } from './Buildings';

const MAP = { x: -600, z: -450, w: 1400, h: 980 };

/** Builds the city once and keeps its moving parts, detail levels and night lighting up to date. */
export class WorldManager {
  readonly roads = new RoadSystem();
  readonly materials = new Materials();
  readonly root = new THREE.Group();
  terrain!: Terrain; city!: CityGenerator; signals!: TrafficSignals;
  props!: StaticProps; loose!: LooseProps;
  private readonly details: { mesh: THREE.Mesh; c: THREE.Vector3; r: number }[] = [];
  private readonly glowing: { m: THREE.MeshStandardMaterial; night: number; day: number }[] = [];
  private timer = 0; private lastNight = -1;

  constructor(readonly scene: THREE.Scene, private readonly physics: Physics) { scene.add(this.root); }

  async build(progress: (f: number, label: string) => Promise<void>) {
    this.materials.register({ ...FACADE_RECIPES, ...this.extraMaterials() });
    const get = this.materials.get;
    await progress(0.08, 'Shaping the hills');
    this.terrain = new Terrain(this.roads, get('terrain'), this.physics); this.root.add(this.terrain.mesh);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3000), get('water')); water.rotation.x = -Math.PI / 2; water.position.set(100, WATER_Y, 0); this.root.add(water);
    await progress(0.2, 'Laying roads');
    const sink = new GeoSink(), detail = new GeoSink();
    new RoadMesh(this.roads, sink, this.physics);
    await progress(0.32, 'Planting trees');
    const lib = buildProps();
    this.props = new StaticProps(this.root, lib);
    this.loose = new LooseProps(this.root, this.physics, this.looseTypes(lib));
    await progress(0.45, 'Raising the city');
    this.city = new CityGenerator(this.roads, this.terrain, sink, detail, this.props, this.loose, this.physics, this.root, get);
    this.signals = new TrafficSignals(this.roads, sink, this.props, this.physics, this.root);
    await progress(0.62, 'Painting shopfronts');
    const flat = new Set(['asphalt', 'asphaltHwy', 'sidewalk', 'kerb', 'paint', 'paintY', 'lawn', 'gravel', 'soil', 'lampTunnel', 'water']);
    for (const m of sink.build(get)) { m.castShadow = !flat.has(m.name); this.root.add(m); }
    for (const m of detail.build(get)) { m.castShadow = m.name === 'fabric' || m.name === 'concrete'; const s = m.geometry.boundingSphere!; this.details.push({ mesh: m, c: s.center, r: s.radius }); this.root.add(m); }
    this.props.build(); this.loose.build();
    await progress(0.8, 'Switching on the street lights');
    this.bakeLights(this.city.lamps);
    this.root.traverse((o) => { const l = (o as THREE.Mesh).material; for (const m of Array.isArray(l) ? l : l ? [l] : []) { const n = m.userData.night as number | undefined; if (n && !this.glowing.some((g) => g.m === m)) this.glowing.push({ m: m as THREE.MeshStandardMaterial, night: n, day: (m.userData.day as number | undefined) ?? 0 }); } });
  }

  private extraMaterials(): Record<string, () => THREE.Material> {
    const wall = () => {
      const n = 512, [c, g] = Tex.canvas(n); g.fillStyle = '#978e82'; g.fillRect(0, 0, n, n);
      for (let r = 0; r < 24; r++) for (let i = -1; i < 9; i++) { const k = 0.82 + ((r * 31 + i * 17) % 11) / 34; g.fillStyle = `rgb(${212 * k},${202 * k},${192 * k})`; g.fillRect(i * 64 + (r % 2) * 32 + 1.5, (r * n) / 24 + 1.5, 61, n / 24 - 3); }
      return patchWorld(std({ map: Tex.texture(c), normalMap: Tex.normalFrom(Tex.heightOf(c), n, 1.4), roughness: 0.92 }));
    };
    const planks = () => { const n = 512, [c, g] = Tex.canvas(n); for (let i = 0; i < 12; i++) { const v = 118 + ((i * 37) % 34); g.fillStyle = `rgb(${v},${v * 0.82},${v * 0.64})`; g.fillRect(0, (i * n) / 12, n, n / 12 - 3); g.fillStyle = 'rgba(30,20,12,0.16)'; for (let k = 0; k < 9; k++) g.fillRect((k * 97 + i * 53) % n, (i * n) / 12 + ((k * 13) % 38), 90, 1.5); } return patchWorld(std({ map: Tex.texture(c), roughness: 0.9 }), 'ground'); };
    const beacon = (r: number, g: number, b: number) => { const m = new THREE.MeshStandardMaterial({ color: 0x401010, emissive: new THREE.Color(r, g, b), emissiveIntensity: 0.4 }); m.userData.night = 7; return m; };
    return {
      brickWall: wall, planks, fabric: () => patchWorld(std({ side: THREE.DoubleSide, roughness: 0.95 })), metalClad: () => patchWorld(std({ metalness: 0.55, roughness: 0.38 })),
      soil: () => patchWorld(std({ roughness: 1 }), 'ground'), gravel: () => patchWorld(std({ map: Tex.concrete().map, roughness: 1 }), 'ground', 0.2), fuelStripe: () => { const m = std({ color: 0xffffff, emissive: 0xe0552e, emissiveIntensity: 0, roughness: 0.5 }); m.userData.night = 1.6; return patchWorld(m); },
      chrome: () => new THREE.MeshStandardMaterial({ color: 0xe8ecee, metalness: 1, roughness: 0.08 }), wheelSteel: () => { const m = new THREE.MeshStandardMaterial({ color: 0xf0f2f2, metalness: 0.4, roughness: 0.4, emissive: 0xff8a5a, emissiveIntensity: 0 }); m.userData.night = 1.1; return m; },
      beacon: () => beacon(1, 0.08, 0.05), beaconWarm: () => beacon(1, 0.85, 0.55), water: () => this.water(),
    };
  }
  private water() {
    const m = new THREE.MeshStandardMaterial({ color: 0x1a3f49, roughness: 0.07, metalness: 0.1 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = worldUniforms.uTime;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <project_vertex>', '#include <project_vertex>\nvW=(modelMatrix*vec4(transformed,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vW; uniform float uTime; float hh(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);} float nn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hh(i),hh(i+vec2(1,0)),f.x),mix(hh(i+vec2(0,1)),hh(i+vec2(1,1)),f.x),f.y);}
        float wv(vec2 p){ return nn(p*.35+uTime*vec2(.22,.1))*1.1+nn(p*.9-uTime*vec2(.18,.3))*.5+nn(p*2.3+uTime*vec2(.5,-.3))*.2; }`)
        .replace('#include <normal_fragment_maps>', `float wd=1./(1.+length(vViewPosition)*.012); vec2 e=vec2(.12,0.); float w0=wv(vW.xz); vec3 wn=normalize(vec3((w0-wv(vW.xz+e.xy))*2.6*wd,1.,(w0-wv(vW.xz+e.yx))*2.6*wd)); normal=normalize((viewMatrix*vec4(wn,0.)).xyz);`);
    };
    return m;
  }

  private looseTypes(lib: ReturnType<typeof buildProps>): Record<string, LooseType> {
    const small = (p: PropPart[], half: [number, number, number], mass: number): LooseType => ({ parts: p, half, mass, range: 170, max: 90 });
    const out: Record<string, LooseType> = { bin: small(lib.bin.near, [0.29, 0.47, 0.29], 16), cone: small(lib.cone.near, [0.17, 0.34, 0.17], 3), crate: small(lib.crate.near, [0.45, 0.35, 0.35], 22) };
    const dark = patchWorld(new THREE.MeshStandardMaterial({ color: 0x151516, roughness: 0.9 })), rim = patchWorld(new THREE.MeshStandardMaterial({ color: 0x9da2a7, metalness: 0.7, roughness: 0.35 })), glass = new THREE.MeshStandardMaterial({ color: 0xd4dbe0, roughness: 0.15 }), red = new THREE.MeshStandardMaterial({ color: 0x8a1012, roughness: 0.2 });
    for (const [k, s] of Object.entries(TRAFFIC_SHAPES)) {
      const b = s.body, g = bodyFor(s.style, b, false), w = buildWheel(b.wheelRadius, b.wheelWidth, 1, false);
      const four = (geo: THREE.BufferGeometry) => mergeGeometries([[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, z]) => { const c = geo.clone(); if (x < 0) c.rotateY(Math.PI); return c.translate((x * b.track) / 2, b.wheelRadius, (z * b.wheelbase) / 2); }))!;
      out[`parked${k[0].toUpperCase()}${k.slice(1)}`] = { half: [b.width / 2, b.height * 0.42, b.length / 2], mass: s.mass, range: 185, max: 60, parts: [{ geo: g.body, mat: paintMaterial(skinFor(s.style, b), 0xffffff), shadow: true }, { geo: four(w.tyre), mat: dark }, { geo: four(w.rim), mat: rim }, { geo: g.head, mat: glass }, { geo: g.tail, mat: red }] };
    }
    return out;
  }

  /** Draws every lamp's pool of light into one top-down texture that all materials sample at night. */
  private bakeLights(lamps: Lamp[]) {
    const c = document.createElement('canvas'); c.width = 2048; c.height = Math.round((2048 * MAP.h) / MAP.w);
    const g = c.getContext('2d')!, k = c.width / MAP.w; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'lighter';
    for (const l of lamps) {
      const x = (l.x - MAP.x) * k, y = (l.z - MAP.z) * k, r = l.r * k, q = g.createRadialGradient(x, y, 0, x, y, r);
      q.addColorStop(0, `rgba(${l.color},${l.power})`); q.addColorStop(0.35, `rgba(${l.color},${l.power * 0.62})`); q.addColorStop(0.7, `rgba(${l.color},${l.power * 0.2})`); q.addColorStop(1, `rgba(${l.color},0)`);
      g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.NoColorSpace;
    worldUniforms.uLightMap.value = t; worldUniforms.uLightRect.value.set(MAP.x, MAP.z, 1 / MAP.w, 1 / MAP.h);
  }

  /** Ground level including roads, kerbs and the highway deck. */
  height = (x: number, z: number, from = 1e3) => {
    const n = this.roads.nearest(x, z, 1), t = this.terrain.height(x, z);
    if (this.roads.inTunnel(x, z)) return 0;
    if (n && n.dist < n.edge.spec.half + n.edge.spec.sidewalk) { const y = n.edge.at(n.s).y; if (y < from + 2) return Math.max(t > 1 ? 0 : t, y); }
    return t;
  };

  update(dt: number, eye: THREE.Vector3, night: number, detail: number) {
    this.signals.update(dt);
    windUniform.value += dt;
    if (this.city.wheel) { this.city.wheel.rotation.z += dt * 0.06; for (const p of this.city.wheel.children) if (p.name === 'pod') p.rotation.z = -this.city.wheel.rotation.z; }
    this.loose.update(dt, eye.x, eye.z, detail);
    if ((this.timer -= dt) <= 0) {
      this.timer = 0.25;
      this.props.update(eye.x, eye.z, detail);
      for (const d of this.details) d.mesh.visible = Math.hypot(d.c.x - eye.x, d.c.z - eye.z) - d.r < 210 * detail;
    }
    if (Math.abs(night - this.lastNight) > 0.004) { this.lastNight = night; for (const g of this.glowing) g.m.emissiveIntensity = g.day + (g.night - g.day) * night; }
  }
}
