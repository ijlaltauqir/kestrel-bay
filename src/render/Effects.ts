import * as THREE from 'three';

const PUFFS = 420, MARKS = 1600;
/** Tyre smoke, rain spray, dust and sparks from one pooled particle buffer, plus skid marks in a ring buffer. */
export class Effects {
  readonly particles: THREE.Points;
  readonly skids: THREE.Mesh;
  private readonly pos = new Float32Array(PUFFS * 3); private readonly data = new Float32Array(PUFFS * 4); private readonly tint = new Float32Array(PUFFS * 3);
  private readonly vel = new Float32Array(PUFFS * 3); private readonly life = new Float32Array(PUFFS); private readonly span = new Float32Array(PUFFS); private readonly size = new Float32Array(PUFFS); private readonly kind = new Uint8Array(PUFFS);
  private next = 0; private mark = 0;
  private readonly sv = new Float32Array(MARKS * 12); private readonly sa = new Float32Array(MARKS * 4);
  private readonly last: (THREE.Vector3 | null)[] = [null, null, null, null];
  private readonly edge = [0, 1, 2, 3].map(() => [new THREE.Vector3(), new THREE.Vector3()]);
  readonly light = { value: 1 };

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('data', new THREE.BufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uLight: this.light },
      vertexShader: `attribute vec4 data; attribute vec3 tint; varying vec4 vD; varying vec3 vT; void main(){ vD=data; vT=tint; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; gl_PointSize = data.x*projectionMatrix[1][1]*420./max(-p.z,.4); }`,
      fragmentShader: `varying vec4 vD; varying vec3 vT; uniform float uLight; void main(){ vec2 q=gl_PointCoord-.5; float r=length(q)*2.; if(r>1.) discard;
        float n = .8+.2*sin(q.x*17.+vD.z*40.)*sin(q.y*15.+vD.z*23.); float a=vD.y*(vD.w>.5 ? smoothstep(1.,.0,r) : pow(1.-r,1.5)*n);
        gl_FragColor=vec4(vT*(vD.w>.5 ? 4. : uLight), a); }`,
    });
    this.particles = new THREE.Points(g, m);
    this.particles.frustumCulled = false; this.particles.renderOrder = 12;
    const s = new THREE.BufferGeometry(), idx = new Uint32Array(MARKS * 6);
    for (let i = 0; i < MARKS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    s.setAttribute('position', new THREE.BufferAttribute(this.sv, 3).setUsage(THREE.DynamicDrawUsage));
    s.setAttribute('a', new THREE.BufferAttribute(this.sa, 1).setUsage(THREE.DynamicDrawUsage)); s.setIndex(new THREE.BufferAttribute(idx, 1));
    this.skids = new THREE.Mesh(s, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: 'attribute float a; varying float vA; void main(){ vA=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying float vA; void main(){ gl_FragColor=vec4(.012,.012,.013,vA); }',
    }));
    this.skids.frustumCulled = false; this.skids.renderOrder = 2;
    scene.add(this.particles, this.skids);
  }

  puff(p: THREE.Vector3, v: { x: number; y: number; z: number }, kind: 'smoke' | 'spray' | 'dust' | 'spark', strength = 1) {
    const i = this.next; this.next = (i + 1) % PUFFS;
    const r = () => Math.random() - 0.5, spark = kind === 'spark';
    this.pos.set([p.x + r() * 0.2, p.y + 0.08, p.z + r() * 0.2], i * 3);
    this.vel.set([v.x + r() * (spark ? 7 : 0.9), v.y + (spark ? Math.random() * 4 : 0.35 + Math.random() * 0.5), v.z + r() * (spark ? 7 : 0.9)], i * 3);
    this.span[i] = spark ? 0.35 + Math.random() * 0.3 : kind === 'spray' ? 0.5 : 1.5 + Math.random() * 0.8;
    this.life[i] = this.span[i]; this.size[i] = spark ? 0.05 : kind === 'spray' ? 0.55 : 0.6; this.kind[i] = spark ? 1 : kind === 'spray' ? 2 : 0;
    this.tint.set(spark ? [1, 0.62, 0.2] : kind === 'dust' ? [0.42, 0.34, 0.24] : [0.78, 0.8, 0.82], i * 3);
    this.data[i * 4 + 1] = strength; this.data[i * 4 + 2] = Math.random(); this.data[i * 4 + 3] = spark ? 1 : 0;
    this.strength[i] = strength * (spark ? 1 : kind === 'spray' ? 0.16 : 0.26);
  }
  private readonly strength = new Float32Array(PUFFS);

  /** Extend the skid behind one wheel, or lift the pen when `amount` is 0. */
  skid(wheel: number, at: THREE.Vector3, dirX: number, dirZ: number, width: number, amount: number) {
    if (amount <= 0) { this.last[wheel] = null; return; }
    const prev = this.last[wheel], hw = width * 0.42, [l, r] = this.edge[wheel];
    if (prev && prev.distanceTo(at) < 0.22) return;
    const nl = [at.x + dirZ * hw, at.y + 0.014, at.z - dirX * hw], nr = [at.x - dirZ * hw, at.y + 0.014, at.z + dirX * hw];
    if (prev && prev.distanceTo(at) < 3) {
      const i = this.mark; this.mark = (i + 1) % MARKS;
      this.sv.set([l.x, l.y, l.z, r.x, r.y, r.z, ...nr, ...nl], i * 12); this.sa.fill(amount * 0.62, i * 4, i * 4 + 4);
      this.skids.geometry.getAttribute('position').needsUpdate = true; this.skids.geometry.getAttribute('a').needsUpdate = true;
    }
    l.set(nl[0], nl[1], nl[2]); r.set(nr[0], nr[1], nr[2]);
    this.last[wheel] = (prev ?? new THREE.Vector3()).copy(at);
  }
  clearSkids() { this.sa.fill(0); this.skids.geometry.getAttribute('a').needsUpdate = true; this.last.fill(null); }

  update(dt: number, wind: THREE.Vector3) {
    for (let i = 0; i < PUFFS; i++) {
      if (this.life[i] <= 0) { this.data[i * 4 + 1] = 0; this.data[i * 4] = 0; continue; }
      this.life[i] -= dt;
      const t = Math.min(1, 1 - this.life[i] / this.span[i]), k = this.kind[i], drag = Math.exp(-(k === 1 ? 0.6 : 2.4) * dt), j = i * 3;
      this.vel[j] = this.vel[j] * drag + (k === 0 ? wind.x * dt * 0.5 : 0); this.vel[j + 1] = this.vel[j + 1] * drag - (k === 1 ? 9.8 * dt : k === 2 ? 2 * dt : 0); this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      this.data[i * 4] = k === 1 ? this.size[i] : this.size[i] * (1 + t * (k === 2 ? 1.8 : 3.4));
      this.data[i * 4 + 1] = Math.max(0, this.strength[i] * (k === 1 ? 1 - t : Math.min(1, t * 8) * (1 - t) ** 1.3));
    }
    for (const a of ['position', 'data', 'tint']) this.particles.geometry.getAttribute(a).needsUpdate = true;
  }
}
