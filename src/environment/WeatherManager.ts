import * as THREE from 'three';
import { approach, smoothstep } from '../core/math';

export type Weather = 'sunny' | 'cloudy' | 'rainy';
export const WEATHER_NAMES: Record<Weather, string> = { sunny: 'Sunny', cloudy: 'Cloudy', rainy: 'Rainy' };
const TARGET: Record<Weather, { cover: number; grey: number; rain: number }> = {
  sunny: { cover: 0.36, grey: 0, rain: 0 }, cloudy: { cover: 0.74, grey: 0.62, rain: 0 }, rainy: { cover: 0.96, grey: 1, rain: 1 },
};
const DROPS = 5200, BOX = 44, TALL = 26;

/** Blends between weather states and draws rain. Roads take longer to dry than to get wet. */
export class WeatherManager {
  current: Weather = 'sunny';
  cover = TARGET.sunny.cover; grey = 0; rain = 0;
  /** Surface water, 0 to 1. Read by tyre grip and by the road shader. */
  wet = 0;
  readonly wind = new THREE.Vector3(1.6, 0, 0.7);
  readonly mesh: THREE.InstancedMesh;
  private readonly u = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uRain: { value: 0 }, uVel: { value: new THREE.Vector3() }, uLight: { value: 1 } };

  constructor(scene: THREE.Scene) {
    const g = new THREE.PlaneGeometry(1, 1), seeds = new Float32Array(DROPS * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = (Math.sin(i * 127.1) * 43758.5453) % 1;
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.abs(seeds[i]);
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */ `attribute vec4 seed; uniform float uTime,uRain; uniform vec3 uCam,uVel; varying float vA; varying vec2 vUv2;
        void main(){ vec3 box = vec3(${BOX}.,${TALL}.,${BOX}.); float sp = 11.+seed.w*5.; vec3 fall = vec3(1.8,-sp,.8);
          vec3 p = seed.xyz*box + fall*uTime; p = mod(p-uCam+box*.5, box)-box*.5+uCam;
          vec3 dir = normalize(fall-uVel*.55); vec3 to = normalize(cameraPosition-p); vec3 side = normalize(cross(dir,to));
          float len = .42+.35*seed.w+min(length(uVel)*.012,.5); vec3 w = p + side*position.x*.011 + dir*position.y*len;
          vUv2 = uv; float d = distance(p,cameraPosition); vA = step(seed.x*.9+.05,uRain)*smoothstep(.7,2.4,d)*(1.-smoothstep(12.,22.,d));
          gl_Position = projectionMatrix*viewMatrix*vec4(w,1.); }`,
      fragmentShader: 'uniform float uLight; varying float vA; varying vec2 vUv2; void main(){ float a = vA*(1.-abs(vUv2.x-.5)*2.)*smoothstep(0.,.3,vUv2.y)*smoothstep(1.,.5,vUv2.y); gl_FragColor = vec4(vec3(.72,.79,.86)*uLight, a*.34); }',
    });
    this.mesh = new THREE.InstancedMesh(g, m, DROPS);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }
  set(w: Weather, instant = false) {
    this.current = w;
    if (instant) { const t = TARGET[w]; this.cover = t.cover; this.grey = t.grey; this.rain = t.rain; this.wet = t.rain; }
  }
  next() {
    const order: Weather[] = ['sunny', 'cloudy', 'rainy'];
    this.set(order[(order.indexOf(this.current) + 1) % 3]);
  }
  update(dt: number, camera: THREE.Vector3, velocity: THREE.Vector3, night: number, sheltered: number) {
    const t = TARGET[this.current];
    this.cover = approach(this.cover, t.cover, dt * 0.055);
    this.grey = approach(this.grey, t.grey, dt * 0.08);
    // Rain waits for the clouds.
    this.rain = approach(this.rain, t.rain && this.grey > 0.75 ? t.rain : 0, dt * 0.11);
    this.wet = approach(this.wet, this.rain > 0.1 ? 1 : 0, dt * (this.rain > 0.1 ? 0.07 * this.rain : 0.018));
    this.u.uTime.value = (this.u.uTime.value + dt) % 600;
    this.u.uCam.value.copy(camera); this.u.uVel.value.copy(velocity);
    this.u.uRain.value = this.rain * (1 - smoothstep(0.2, 0.7, sheltered)); this.u.uLight.value = 0.9 - night * 0.62;
    this.mesh.visible = this.u.uRain.value > 0.02;
  }
}
