import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math';
import { worldUniforms } from '../world/Materials';
import { Sky } from './Sky';
import type { WeatherManager } from './WeatherManager';

type Key = { e: number; zenith: THREE.Color; horizon: THREE.Color; sun: THREE.Color; light: number; ambient: number };
const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
/** Sky palette by sun height (sine of elevation), in linear light. */
const KEYS: Key[] = [
  { e: -0.32, zenith: C(0.0035, 0.006, 0.016), horizon: C(0.013, 0.018, 0.036), sun: C(0, 0, 0), light: 0, ambient: 0.35 },
  { e: -0.13, zenith: C(0.014, 0.024, 0.07), horizon: C(0.11, 0.075, 0.1), sun: C(0.5, 0.14, 0.05), light: 0, ambient: 0.6 },
  { e: 0.0, zenith: C(0.05, 0.095, 0.22), horizon: C(0.62, 0.29, 0.15), sun: C(1.6, 0.5, 0.14), light: 0.55, ambient: 0.8 },
  { e: 0.16, zenith: C(0.08, 0.19, 0.42), horizon: C(0.74, 0.5, 0.32), sun: C(1.6, 0.86, 0.44), light: 2.5, ambient: 0.9 },
  { e: 0.42, zenith: C(0.115, 0.24, 0.5), horizon: C(0.54, 0.63, 0.72), sun: C(1.3, 1.13, 0.9), light: 4.3, ambient: 1 },
  { e: 1.0, zenith: C(0.095, 0.215, 0.49), horizon: C(0.49, 0.6, 0.73), sun: C(1.2, 1.12, 0.98), light: 4.8, ambient: 1 },
];
export type DayPart = 'Morning' | 'Afternoon' | 'Sunset' | 'Night';

/** Runs the clock and derives sun, sky, fog, ambient light and the night factor from it. */
export class DayNightManager {
  /** Hours, 0 to 24. */
  time = 9.5;
  /** Real minutes for a full in-game day. 0 freezes the clock. */
  dayLength = 24;
  readonly sky = new Sky();
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly fog = new THREE.FogExp2(0x9fb4c8, 0.0009);
  /** 0 by day, 1 at night. Drives street lights and windows. */
  night = 0;
  readonly dir = new THREE.Vector3();
  private readonly envScene = new THREE.Scene();
  private readonly envSky = new Sky();
  private readonly pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private envAge = 99; private envTime = -99; private envGrey = -9;
  shadowRange = 90;
  private readonly tmp = new THREE.Vector3(); private readonly right = new THREE.Vector3(); private readonly upv = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene, renderer: THREE.WebGLRenderer, private readonly weather: WeatherManager) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    scene.add(this.sky.mesh, this.sun, this.sun.target);
    scene.fog = this.fog;
    this.envScene.add(this.envSky.mesh);
    this.sun.castShadow = true;
    this.setShadows(2048, 90);
  }
  setShadows(size: number, range: number) {
    this.sun.castShadow = size > 0;
    this.shadowRange = range;
    const s = this.sun.shadow, c = s.camera;
    if (size > 0) s.mapSize.set(size, size);
    s.map?.dispose(); s.map = null;
    c.left = c.bottom = -range; c.right = c.top = range; c.near = 1; c.far = 620;
    s.bias = -0.00025; s.normalBias = 0.05 * (range / 90) * (2048 / Math.max(size, 1024));
    c.updateProjectionMatrix();
  }
  get part(): DayPart {
    const t = this.time;
    return t >= 5.6 && t < 12 ? 'Morning' : t >= 12 && t < 17 ? 'Afternoon' : t >= 17 && t < 19 ? 'Sunset' : 'Night';
  }
  get clock() {
    const m = Math.floor(this.time * 60) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
  /** Jump to the next part of the day. */
  nextPart() {
    const stops = [8.5, 13.5, 17.9, 22];
    this.time = stops.find((s) => s > this.time + 0.05) ?? stops[0];
    this.envAge = 99;
  }

  update(dt: number, focus: THREE.Vector3, sheltered: number) {
    if (this.dayLength > 0) this.time = (this.time + (dt * 24) / (this.dayLength * 60)) % 24;
    const phi = ((this.time - 6) / 12) * Math.PI;
    this.dir.set(Math.cos(phi) * 0.95, Math.sin(phi) * 0.92, 0.42).normalize();
    const e = this.dir.y, grey = this.weather.grey, k = this.palette(e), u = this.sky.u;
    const lum = (c: THREE.Color) => c.r * 0.25 + c.g * 0.6 + c.b * 0.15;
    const dull = (c: THREE.Color, amount: number) => { const g = lum(c); c.lerp(cGrey.setRGB(g * 0.93, g * 0.98, g * 1.06), amount); return c; };
    u.uZenith.value.copy(dull(k.zenith, grey * 0.9)).multiplyScalar(1 + grey * 0.55);
    u.uHorizon.value.copy(dull(k.horizon, grey * 0.88)).multiplyScalar(1 - grey * 0.32);
    u.uSun.value.copy(this.dir); u.uSunColor.value.copy(k.sun); u.uMoon.value.set(-this.dir.x, -this.dir.y, 0.5).normalize();
    u.uCover.value = this.weather.cover; u.uGrey.value = grey; u.uTime.value += dt;
    this.night = 1 - smoothstep(-0.1, 0.13, e - grey * 0.07);
    u.uStars.value = smoothstep(0.02, -0.2, e) * (1 - grey); u.uCity.value = this.night;

    // The same light becomes moonlight after dark.
    const day = e > -0.02;
    this.tmp.copy(day ? this.dir : u.uMoon.value);
    if (day) this.tmp.y = Math.max(this.tmp.y, 0.075); else this.tmp.y = Math.max(this.tmp.y, 0.3);
    this.tmp.normalize();
    this.sun.color.copy(day ? k.sun : cMoon);
    const m = Math.max(this.sun.color.r, this.sun.color.g, this.sun.color.b, 0.001);
    this.sun.color.multiplyScalar(1 / m);
    this.sun.intensity = (day ? k.light * smoothstep(-0.02, 0.05, e) : 0.22 * smoothstep(-0.02, -0.14, e)) * (1 - grey * 0.86);
    this.placeShadow(focus);

    this.fog.color.copy(u.uHorizon.value).lerp(u.uZenith.value, 0.22);
    this.fog.density = lerp(0.00085, 0.0021, grey) + this.weather.rain * 0.0016;
    this.scene.environmentIntensity = lerp(1, 0.12, sheltered) * lerp(1.3, 1.35, grey) * lerp(1, 2.2, this.night);

    worldUniforms.uNight.value = Math.max(this.night, sheltered * 0.0);
    worldUniforms.uWet.value = this.weather.wet; worldUniforms.uRain.value = this.weather.rain; worldUniforms.uTime.value += dt;
    this.envAge += dt;
    const moved = Math.abs(this.time - this.envTime) > 0.08 || Math.abs(grey - this.envGrey) > 0.04;
    if (moved && this.envAge > 0.7) this.bakeEnvironment();
  }

  private palette(e: number): Key {
    let i = 1;
    while (i < KEYS.length - 1 && e > KEYS[i].e) i++;
    const a = KEYS[i - 1], b = KEYS[i], t = clamp((e - a.e) / (b.e - a.e), 0, 1);
    kOut.zenith.copy(a.zenith).lerp(b.zenith, t); kOut.horizon.copy(a.horizon).lerp(b.horizon, t); kOut.sun.copy(a.sun).lerp(b.sun, t);
    kOut.light = lerp(a.light, b.light, t); kOut.ambient = lerp(a.ambient, b.ambient, t);
    return kOut;
  }

  /** Keep the shadow window around the player, snapped to texels so edges do not crawl. */
  private placeShadow(focus: THREE.Vector3) {
    const d = this.tmp, texel = (this.shadowRange * 2) / Math.max(this.sun.shadow.mapSize.x, 512);
    this.right.set(0, 1, 0).cross(d).normalize(); this.upv.copy(d).cross(this.right);
    const a = Math.round(focus.dot(this.right) / texel) * texel, b = Math.round(focus.dot(this.upv) / texel) * texel, c = focus.dot(d);
    this.sun.target.position.set(0, 0, 0).addScaledVector(this.right, a).addScaledVector(this.upv, b).addScaledVector(d, c);
    this.sun.position.copy(this.sun.target.position).addScaledVector(d, 300);
    this.sun.target.updateMatrixWorld();
  }

  private bakeEnvironment() {
    const a = this.envSky.u, b = this.sky.u;
    a.uZenith.value.copy(b.uZenith.value); a.uHorizon.value.copy(b.uHorizon.value); a.uSun.value.copy(b.uSun.value); a.uSunColor.value.copy(b.uSunColor.value);
    a.uCover.value = b.uCover.value; a.uGrey.value = b.uGrey.value; a.uTime.value = b.uTime.value; a.uStars.value = 0; a.uDisc.value = 0; a.uCity.value = b.uCity.value * 1.6;
    a.uGround.value.copy(b.uHorizon.value).multiplyScalar(0.24).addScalar(0.004);
    const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
    this.scene.environment = next.texture;
    this.env?.dispose(); this.env = next;
    this.envAge = 0; this.envTime = this.time; this.envGrey = this.weather.grey;
  }
}
const cGrey = new THREE.Color(), cMoon = new THREE.Color(0.55, 0.68, 1);
const kOut: Key = { e: 0, zenith: new THREE.Color(), horizon: new THREE.Color(), sun: new THREE.Color(), light: 0, ambient: 1 };
