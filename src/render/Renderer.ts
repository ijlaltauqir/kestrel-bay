import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { worldUniforms } from '../world/Materials';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export interface QualityPreset {
  /** Upper limit on device pixel ratio. */
  pixels: number; shadow: number; shadowRange: number; msaa: number; bloom: boolean; ao: boolean;
  /** Size of the wet-road reflection relative to the screen. 0 turns it off. */
  reflection: number;
  /** View distance multiplier for detail and instanced objects. */
  detail: number; traffic: number; pedestrians: number;
}
export const QUALITY: Record<Quality, QualityPreset> = {
  low: { pixels: 0.75, shadow: 1024, shadowRange: 55, msaa: 0, bloom: false, ao: false, reflection: 0, detail: 0.55, traffic: 14, pedestrians: 14 },
  medium: { pixels: 1, shadow: 2048, shadowRange: 75, msaa: 2, bloom: true, ao: false, reflection: 0.3, detail: 0.8, traffic: 22, pedestrians: 26 },
  high: { pixels: 1.5, shadow: 2048, shadowRange: 90, msaa: 4, bloom: true, ao: false, reflection: 0.45, detail: 1, traffic: 30, pedestrians: 40 },
  ultra: { pixels: 2, shadow: 4096, shadowRange: 120, msaa: 4, bloom: true, ao: true, reflection: 0.6, detail: 1.35, traffic: 36, pedestrians: 52 },
};

const Clean = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse,vUv); bool ok = c.r >= 0. && c.g >= 0. && c.b >= 0. && c.r + c.g + c.b < 1e4; gl_FragColor = ok ? vec4(min(c.rgb, vec3(40.)), 1.) : vec4(0.,0.,0.,1.); }',
};
const Grade = {
  uniforms: { tDiffuse: { value: null }, uWarm: { value: 0 }, uFade: { value: 0 }, uVignette: { value: 0.24 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; uniform float uWarm,uFade,uVignette; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse,vUv).rgb; float l = dot(c,vec3(.25,.65,.1));
      c = mix(vec3(l),c,0.97); c = mix(c, c*c*(3.-2.*c), .22);
      c *= mix(vec3(1.), vec3(1.035,1.,.95), uWarm); c = mix(c, c*vec3(.95,1.,1.045), (1.-l)*.35);
      vec2 q = vUv-.5; c *= 1.-uVignette*dot(q,q)*1.5; c += (fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;
      gl_FragColor = vec4(c*(1.-uFade),1.); }`,
};

/** What the driver sees in the rear-view mirror. */
const mirrorTarget = new THREE.WebGLRenderTarget(384, 98, { type: THREE.HalfFloatType });
export const mirrorView = mirrorTarget.texture;

/** Owns the WebGL context, the post-processing chain and the wet-road mirror pass. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  preset = QUALITY.high;
  readonly grade = new ShaderPass(Grade);
  /** Hidden while drawing mirrors and ambient occlusion: sky dome, rain, particles. */
  readonly overlays: THREE.Object3D[] = [];
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private mirror: THREE.WebGLRenderTarget | null = null;
  private readonly mirrorCam = new THREE.PerspectiveCamera();
  private scale = 1;

  constructor(host: HTMLElement, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera) {
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.92;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.info.autoReset = false;
    host.prepend(this.gl.domElement);
    addEventListener('resize', () => this.resize());
  }

  configure(p: QualityPreset, resolution = 1) {
    this.preset = p; this.scale = resolution;
    this.composer?.dispose(); this.mirror?.dispose();
    this.composer = null; this.mirror = null;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: p.msaa });
    const c = (this.composer = new EffectComposer(this.gl, rt));
    c.addPass(new RenderPass(this.scene, this.camera));
    if (p.ao) {
      const ao = new GTAOPass(this.scene, this.camera, 4, 4), draw = ao.render.bind(ao);
      ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, samples: 10 });
      ao.blendIntensity = 0.85;
      ao.render = (...a: Parameters<typeof draw>) => { const was = this.hide(); draw(...a); this.show(was); };
      c.addPass(ao);
    }
    // One bad pixel would spread across the whole screen in the bloom blur.
    c.addPass(new ShaderPass(Clean));
    if (p.bloom) c.addPass((this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.2, 0.55, 1.15)));
    c.addPass(new OutputPass()); c.addPass(this.grade);
    if (p.reflection > 0) this.mirror = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.resize();
  }

  resize() {
    const w = Math.max(innerWidth, 1), h = Math.max(innerHeight, 1), ratio = Math.min(devicePixelRatio, this.preset.pixels, 2) * this.scale;
    this.gl.setPixelRatio(ratio); this.gl.setSize(w, h);
    this.composer?.setPixelRatio(ratio); this.composer?.setSize(w, h);
    this.mirror?.setSize(Math.round(w * ratio * this.preset.reflection), Math.round(h * ratio * this.preset.reflection));
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  private hide() { const was = this.overlays.map((o) => o.visible); for (const o of this.overlays) o.visible = false; return was; }
  private show(was: boolean[]) { this.overlays.forEach((o, i) => { o.visible = was[i]; }); }

  render(night: number, warm: number, sky: THREE.Object3D) {
    this.gl.info.reset();
    const wet = worldUniforms.uWet.value;
    worldUniforms.uReflectOn.value = 0;
    if (this.mirror && wet > 0.03) this.drawMirror(sky);
    if (this.bloom) this.bloom.strength = 0.1 + night * 0.26;
    this.grade.uniforms.uWarm.value = warm;
    this.gl.toneMappingExposure = 0.95 + night * 0.4;
    this.composer!.render();
  }

  /** Refresh the rear-view mirror. `car` is hidden so the view is not blocked by its own boot. */
  drawRearView(eye: THREE.Vector3, back: THREE.Vector3, car: THREE.Object3D, sky: THREE.Object3D) {
    const c = this.rearCam; c.position.copy(eye); c.lookAt(back); c.updateMatrixWorld();
    const was = this.hide(), shadows = this.gl.shadowMap.autoUpdate, tone = this.gl.toneMapping, shown = car.visible;
    sky.visible = true; car.visible = false; this.gl.shadowMap.autoUpdate = false; this.gl.toneMapping = THREE.NoToneMapping; worldUniforms.uReflectOn.value = 0;
    this.gl.setRenderTarget(mirrorTarget); this.gl.clear(); this.gl.render(this.scene, c); this.gl.setRenderTarget(null);
    this.gl.shadowMap.autoUpdate = shadows; this.gl.toneMapping = tone; car.visible = shown; this.show(was);
  }
  private readonly rearCam = new THREE.PerspectiveCamera(16, 384 / 98, 0.3, 260);

  /** Scene reflected in the plane y = 0, sampled by the road shader. */
  private drawMirror(sky: THREE.Object3D) {
    const cam = this.camera, v = this.mirrorCam;
    cam.updateMatrixWorld();
    const p = tmpA.setFromMatrixPosition(cam.matrixWorld);
    if (p.y < 0.05) return;
    const f = tmpB.set(0, 0, -1).applyQuaternion(cam.quaternion).add(p);
    v.position.set(p.x, -p.y, p.z);
    v.up.set(0, 1, 0).applyQuaternion(cam.quaternion); v.up.y *= -1;
    v.lookAt(f.x, -f.y, f.z);
    v.near = cam.near; v.far = 900; v.updateMatrixWorld(); v.projectionMatrix.copy(cam.projectionMatrix);
    worldUniforms.uReflectMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    // Slide the near plane onto the road so nothing below it is drawn.
    const pl = plane.set(up, 0.02).applyMatrix4(v.matrixWorldInverse), c = clip.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant), m = v.projectionMatrix.elements;
    const qx = (Math.sign(c.x) + m[8]) / m[0], qy = (Math.sign(c.y) + m[9]) / m[5], qw = (1 + m[10]) / m[14];
    c.multiplyScalar(2 / (c.x * qx + c.y * qy - c.z + c.w * qw));
    m[2] = c.x; m[6] = c.y; m[10] = c.z + 1; m[14] = c.w;
    const was = this.hide(), shadows = this.gl.shadowMap.autoUpdate, tone = this.gl.toneMapping;
    sky.visible = true;
    worldUniforms.uReflect.value = null;
    this.gl.shadowMap.autoUpdate = false; this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.setRenderTarget(this.mirror); this.gl.clear(); this.gl.render(this.scene, v); this.gl.setRenderTarget(null);
    this.gl.shadowMap.autoUpdate = shadows; this.gl.toneMapping = tone; this.show(was);
    worldUniforms.uReflect.value = this.mirror!.texture; worldUniforms.uReflectOn.value = 1;
  }
}
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), plane = new THREE.Plane(), clip = new THREE.Vector4();
