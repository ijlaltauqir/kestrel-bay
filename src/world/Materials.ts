import * as THREE from 'three';
import { TUNNEL } from './cityPlan';
import * as Tex from './Textures';

/** Values every world material reads. Day/night and weather write to these once per frame. */
export const worldUniforms = {
  uNight: { value: 0 },
  uWet: { value: 0 },
  uRain: { value: 0 },
  uTime: { value: 0 },
  uLightMap: { value: null as THREE.Texture | null },
  /** Light map origin (x, z) and inverse size. */
  uLightRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uReflect: { value: null as THREE.Texture | null },
  uReflectMatrix: { value: new THREE.Matrix4() },
  uReflectOn: { value: 0 },
};

type Wetness = 'road' | 'ground' | 'none';
const NOISE = /* glsl */ `
float wHash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float wNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(wHash(i),wHash(i+vec2(1,0)),f.x), mix(wHash(i+vec2(0,1)),wHash(i+vec2(1,1)),f.x), f.y); }`;

/**
 * Adds the shared city lighting to a standard material: street light from the baked light map,
 * large-scale colour variation, and rain wetness with puddles and planar reflections.
 */
export function patchWorld<T extends THREE.MeshStandardMaterial>(m: T, wet: Wetness = 'none', macro = 0): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, worldUniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform mat4 uReflectMatrix; varying vec4 vRefl;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wPos4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wPos4 = instanceMatrix * wPos4;
        #endif
        wPos4 = modelMatrix * wPos4; vWPos = wPos4.xyz; vRefl = uReflectMatrix * wPos4;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec4 vRefl;
        uniform float uNight, uWet, uRain, uTime, uReflectOn; uniform sampler2D uLightMap, uReflect; uniform vec4 uLightRect;
        ${NOISE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float puddle = 0.0;
        ${macro ? `diffuseColor.rgb *= 1.0 + ${macro.toFixed(2)} * (wNoise(vWPos.xz*0.045) + 0.5*wNoise(vWPos.xz*0.21) - 0.75);` : ''}
        ${wet !== 'none' ? `
          float pn = wNoise(vWPos.xz*0.16)*0.65 + wNoise(vWPos.xz*0.55)*0.35;
          puddle = uWet * smoothstep(0.62 - 0.14*uWet, 0.74, pn) * ${wet === 'road' ? '1.0' : '0.55'};
          diffuseColor.rgb *= mix(1.0, 0.56, uWet);
          roughnessFactor = mix(roughnessFactor, mix(${wet === 'road' ? '0.3' : '0.46'}, 0.05, puddle), uWet);` : ''}`)
      .replace('#include <normal_fragment_maps>', `vec3 smoothN = normal;
        #include <normal_fragment_maps>
        ${wet !== 'none' ? `
          normal = normalize(mix(normal, smoothN, clamp(uWet*0.45 + puddle*0.55, 0., 1.)));
          if (uRain > 0.02 && puddle > 0.02) {
            vec2 rp = vWPos.xz*2.6; vec2 rc = floor(rp); vec2 rf = fract(rp)-0.5; float rt = fract(uTime*1.3 + wHash(rc)*7.0);
            float rd = length(rf); float ring = sin((rd - rt*0.5)*46.0) * smoothstep(0.09,0.0,abs(rd-rt*0.5)) * (1.0-rt);
            normal = normalize(normal + (viewMatrix*vec4(rf.x,0.,rf.y,0.)).xyz/(rd+0.05)*ring*0.22*uRain*puddle);
          }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNight > 0.01) {
          vec2 lu = (vWPos.xz - uLightRect.xy) * uLightRect.zw;
          vec3 street = texture2D(uLightMap, lu).rgb;
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          float reach = vWPos.y < 7.0 ? 1.0 : exp(-(vWPos.y-7.0)*0.28);
          totalEmissiveRadiance += diffuseColor.rgb * street * street * reach * uNight * (0.45 + 0.55*max(wn.y, 0.0)) * 2.7 * mix(1.0, 1.7, uWet);
        }
        // Inside the tunnel the sky is hidden and the ceiling lamps take over.
        float tun = smoothstep(${(TUNNEL.x0 - 2).toFixed(1)}, ${(TUNNEL.x0 + 14).toFixed(1)}, vWPos.x) * smoothstep(${(TUNNEL.x1 + 2).toFixed(1)}, ${(TUNNEL.x1 - 14).toFixed(1)}, vWPos.x) * step(abs(vWPos.z - ${TUNNEL.z.toFixed(1)}), 12.0) * step(vWPos.y, 7.6);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0,0.8,0.52) * tun * (0.42 + 0.3*abs(cos((vWPos.x - ${(TUNNEL.x0).toFixed(1)})*0.31416)));
        ${wet === 'road' ? `
        if (uReflectOn > 0.5 && uWet > 0.02 && vWPos.y < 0.4) {
          vec3 vd = normalize(vViewPosition); float fr = 0.03 + 0.97*pow(1.0 - clamp(dot(vd, smoothN),0.,1.), 5.0);
          vec2 ru = vRefl.xy / vRefl.w + (normal.xy - smoothN.xy)*0.09;
          float spread = mix(0.022, 0.002, puddle);
          vec3 rc = texture2D(uReflect, ru).rgb*0.34 + (texture2D(uReflect, ru+vec2(0.,spread)).rgb + texture2D(uReflect, ru-vec2(0.,spread)).rgb)*0.22 + (texture2D(uReflect, ru+vec2(spread*.35,spread*2.)).rgb + texture2D(uReflect, ru-vec2(spread*.35,spread*2.)).rgb)*0.11;
          totalEmissiveRadiance += min(rc, vec3(6.0)) * fr * uWet * mix(0.5, 1.0, puddle);
        }` : ''}`)
      .replace('#include <opaque_fragment>', `outgoingLight = mix(outgoingLight, totalEmissiveRadiance + reflectedLight.directDiffuse + reflectedLight.directSpecular, tun*0.9);
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `world-${wet}-${macro}`;
  return m;
}

type Factory = () => THREE.Material;

/** Lazily built, shared materials keyed by the names the geometry builders use. */
export class Materials {
  private readonly cache = new Map<string, THREE.Material>();
  private readonly recipes: Record<string, Factory> = {
    asphalt: () => patchWorld(std({ ...Tex.asphalt(84, true), normalScale: v2(0.7) }), 'road', 0.24),
    asphaltHwy: () => patchWorld(std({ ...Tex.asphalt(100, false), normalScale: v2(0.6) }), 'road', 0.2),
    sidewalk: () => patchWorld(std({ ...Tex.slabs(), normalScale: v2(0.8) }), 'ground', 0.16),
    kerb: () => patchWorld(std({ ...this.concreteMaps(), color: 0xe2ded4, side: THREE.DoubleSide }), 'ground', 0.1),
    concrete: () => patchWorld(std({ ...this.concreteMaps(), side: THREE.DoubleSide }), 'ground', 0.14),
    stone: () => patchWorld(std({ ...Tex.stone(), side: THREE.DoubleSide }), 'ground', 0.1),
    tile: () => patchWorld(std({ ...Tex.tiles(), side: THREE.DoubleSide })),
    lawn: () => patchWorld(std({ ...Tex.grass(), color: 0xd5e6c0 }), 'none', 0.3),
    terrain: () => this.terrain(),
    paint: () => patchWorld(decal(std({ ...Tex.linePaint(232, 232, 226), roughness: 0.75 })), 'road'),
    paintY: () => patchWorld(decal(std({ ...Tex.linePaint(222, 164, 40), roughness: 0.75 })), 'road'),
    metal: () => patchWorld(std({ color: 0xffffff, metalness: 0.6, roughness: 0.42, side: THREE.DoubleSide })),
    painted: () => patchWorld(std({ color: 0xffffff, metalness: 0.05, roughness: 0.55 })),
    lampTunnel: () => new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.7, 1.9) }),
  };
  private concrete?: Tex.SurfaceMaps;
  concreteMaps() {
    return (this.concrete ??= Tex.concrete());
  }
  register(recipes: Record<string, Factory>) {
    Object.assign(this.recipes, recipes);
  }
  get = (key: string): THREE.Material => {
    let m = this.cache.get(key);
    if (!m) {
      const make = this.recipes[key];
      if (!make) throw new Error(`No material called ${key}`);
      m = make();
      m.name = key;
      this.cache.set(key, m);
    }
    return m;
  };

  /** Grass that turns to rock on steep slopes and to sand near the water. */
  private terrain() {
    const m = std({ ...Tex.grass(), vertexColors: false, roughness: 1 });
    patchWorld(m, 'none', 0.34);
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (s, r) => {
      base.call(m, s, r);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;').replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvWN = objectNormal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;').replace('#include <roughnessmap_fragment>', `
        // Two scales and a dry/lush drift hide the tiling.
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(map, vMapUv*0.173+0.3).rgb, 0.5);
        float dry = smoothstep(0.35, 0.8, wNoise(vWPos.xz*0.021)*0.7 + wNoise(vWPos.xz*0.13)*0.3);
        diffuseColor.rgb *= mix(vec3(0.82,1.0,0.74), vec3(1.42,1.16,0.95), dry);
        float rk = smoothstep(0.80, 0.62, normalize(vWN).y + (wNoise(vWPos.xz*0.3)-0.5)*0.16);
        vec3 rock = mix(vec3(0.19,0.175,0.155), vec3(0.36,0.33,0.29), wNoise(vWPos.xz*0.5 + vWPos.y*0.9)*0.6 + wNoise(vWPos.xz*1.9+vWPos.y*3.)*0.4);
        diffuseColor.rgb = mix(diffuseColor.rgb, rock, rk);
        float sd = smoothstep(436.0, 449.0, vWPos.z + wNoise(vWPos.xz*0.12)*7.0) + smoothstep(-0.15, -0.9, vWPos.y);
        vec3 sand = vec3(0.55,0.46,0.33) * (0.82 + 0.3*wNoise(vWPos.xz*3.1)) * mix(1.0, 0.5, smoothstep(-1.7,-2.5,vWPos.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, sand, clamp(sd, 0., 1.));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055,0.085,0.035)*(0.7+0.7*wNoise(vWPos.xz*0.08)), smoothstep(8.,40.,vWPos.y)*(1.-rk)*0.75);
        #include <roughnessmap_fragment>`);
    };
    m.customProgramCacheKey = () => 'terrain';
    return m;
  }
}
const v2 = (n: number) => new THREE.Vector2(n, n);
export function std(p: THREE.MeshStandardMaterialParameters) {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, ...p });
}
function decal<T extends THREE.Material>(m: T): T {
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  return m;
}
