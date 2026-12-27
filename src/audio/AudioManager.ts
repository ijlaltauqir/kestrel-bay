import * as THREE from 'three';
import { Rng, clamp, smoothstep } from '../core/math';
import { EngineSound, engineLoops } from './EngineSound';

export interface AudioLevels { master: number; engine: number; effects: number; ambience: number }
export interface AudioFrame {
  driving: boolean; rpm: number; load: number; redline: number; engineOn: boolean; speed: number; slide: number; braking: number; grass: boolean; horn: boolean; indicator: boolean; inside: boolean;
  rain: number; night: number; tunnel: number; city: number; water: number; nature: number; listener: THREE.Vector3; yaw: number; steps: number;
  traffic: readonly { active: boolean; id: number; v: number; pos: THREE.Vector3 }[];
}
interface Loop { gain: GainNode; tone: BiquadFilterNode; src: AudioBufferSourceNode }

/** All sound is synthesised with the Web Audio API and reacts to speed, engine state and surroundings. */
export class AudioManager {
  levels: AudioLevels = { master: 0.8, engine: 0.8, effects: 0.9, ambience: 0.7 };
  private ctx: AudioContext | null = null;
  private master!: GainNode; private engineBus!: GainNode; private fx!: GainNode; private amb!: GainNode; private wetSend!: GainNode; private dry!: GainNode;
  private noise!: AudioBuffer; private engine: EngineSound | null = null; private cylinders = 0;
  private loops!: Record<'road' | 'wind' | 'skid' | 'squeal' | 'brake' | 'grass' | 'rain' | 'roof' | 'city' | 'sea' | 'leaves', Loop>;
  private hornGain!: GainNode; private voices: { src: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode; tone: BiquadFilterNode; id: number }[] = [];
  private lastTick = false; private birdTimer = 2; private cricketTimer = 1; private cityTimer = 5; private stepPhase = 0; private wasRunning = false;
  private readonly rng = new Rng(99);

  /** Browsers only allow sound after a click or key press. */
  async start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume(); return; }
    let ctx: AudioContext;
    try { ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
    this.ctx = ctx;
    const g = (v: number, to?: AudioNode) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -14; limit.ratio.value = 5; limit.connect(ctx.destination);
    this.master = g(0, limit); this.dry = g(1, this.master);
    const verb = ctx.createConvolver(); verb.buffer = this.impulse(ctx); this.wetSend = g(0, verb); verb.connect(this.master);
    const bus = () => { const n = g(1, this.dry); n.connect(this.wetSend); return n; };
    this.engineBus = bus(); this.fx = bus(); this.amb = g(1, this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type: BiquadFilterType, f: number, q: number, out: AudioNode, rate = 1): Loop => { const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), gain = g(0, out); src.buffer = this.noise; src.loop = true; src.playbackRate.value = rate; tone.type = type; tone.frequency.value = f; tone.Q.value = q; src.connect(tone).connect(gain); src.start(0, Math.random() * 2); return { gain, tone, src }; };
    this.loops = {
      road: loop('lowpass', 260, 0.4, this.fx, 0.7), wind: loop('bandpass', 700, 0.5, this.fx), skid: loop('bandpass', 1250, 2.4, this.fx), squeal: this.squealLoop(ctx, g(0, this.fx)), brake: loop('bandpass', 3100, 5, this.fx), grass: loop('lowpass', 900, 0.6, this.fx, 0.5),
      rain: loop('highpass', 1700, 0.3, this.amb), roof: loop('bandpass', 520, 0.9, this.amb), city: loop('lowpass', 210, 0.5, this.amb, 0.55), sea: loop('lowpass', 480, 0.4, this.amb, 0.6), leaves: loop('bandpass', 2300, 0.4, this.amb),
    };
    this.hornGain = g(0, this.fx);
    for (const f of [398, 502]) { const o = ctx.createOscillator(), s = ctx.createWaveShaper(), lp = ctx.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = f; s.curve = new Float32Array([-0.8, -0.5, 0, 0.5, 0.8]); lp.frequency.value = 2600; o.connect(s).connect(lp).connect(this.hornGain); o.start(); }
    const hum = engineLoops(ctx, 4)[1];
    for (let i = 0; i < 4; i++) { const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), pan = ctx.createStereoPanner(), gain = g(0); src.buffer = hum; src.loop = true; tone.frequency.value = 700; src.connect(tone).connect(gain).connect(pan).connect(this.amb); src.start(0, i * 0.2); this.voices.push({ src, gain, pan, tone, id: -1 }); }
    if (this.cylinders) this.setEngine(this.cylinders);
    await ctx.resume();
  }
  private impulse(ctx: AudioContext) { const n = ctx.sampleRate * 1.9, b = ctx.createBuffer(2, n, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let lp = 0; for (let i = 0; i < n; i++) { lp += ((Math.random() * 2 - 1) - lp) * 0.35; d[i] = lp * Math.exp((-i / n) * 5.5); } } return b; }
  /** Tyre squeal: a wavering resonant tone rather than plain noise. */
  private squealLoop(ctx: AudioContext, out: GainNode): Loop {
    const n = ctx.sampleRate * 2, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0); let ph = 0, ph2 = 0;
    for (let i = 0; i < n; i++) { const t = i / n, w = 1 + 0.035 * Math.sin(t * 6.283 * 9) + 0.02 * Math.sin(t * 6.283 * 23); ph += (760 * w) / ctx.sampleRate; ph2 += (1130 * w) / ctx.sampleRate; d[i] = (((ph % 1) * 2 - 1) * 0.4 + ((ph2 % 1) * 2 - 1) * 0.25 + (Math.random() - 0.5) * 0.5) * (0.8 + 0.2 * Math.sin(t * 6.283 * 31)); }
    const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(); src.buffer = b; src.loop = true; tone.type = 'bandpass'; tone.frequency.value = 1100; tone.Q.value = 1.6; src.connect(tone).connect(out); src.start(); return { gain: out, tone, src };
  }
  setEngine(cylinders: number) {
    this.cylinders = cylinders;
    if (!this.ctx) return;
    this.engine?.stop(); this.engine = new EngineSound(this.ctx, this.engineBus, cylinders, this.noise);
  }
  setMuted(on: boolean) { if (this.ctx) this.master.gain.setTargetAtTime(on ? 0 : this.levels.master, this.ctx.currentTime, 0.08); }
  get running() { return this.ctx?.state === 'running'; }

  update(f: AudioFrame, dt: number, active: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime, set = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, t, k), L = this.loops, v = Math.abs(f.speed), fast = clamp(v / 55, 0, 1), muffle = f.inside ? 0.55 : 1;
    set(this.master.gain, active ? this.levels.master : 0, 0.1); set(this.engineBus.gain, this.levels.engine); set(this.fx.gain, this.levels.effects); set(this.amb.gain, this.levels.ambience); set(this.wetSend.gain, f.tunnel * 0.75, 0.25);
    this.engine?.update(f.rpm, f.load, f.redline, f.engineOn && f.driving, f.inside);
    if (f.driving && f.engineOn && !this.wasRunning) this.starter();
    this.wasRunning = f.driving && f.engineOn;
    set(L.road.gain.gain, f.driving && !f.grass ? smoothstep(1, 38, v) * 0.42 * muffle : 0); set(L.road.tone.frequency, 170 + fast * 520);
    set(L.grass.gain.gain, f.driving && f.grass ? smoothstep(0.5, 16, v) * 0.55 : 0); set(L.wind.gain.gain, f.driving ? fast * fast * 0.42 * muffle : 0.012); set(L.wind.tone.frequency, 420 + fast * 1100);
    const wet = f.rain > 0.3 ? 0.35 : 1, sl = f.grass ? 0 : smoothstep(0.25, 0.95, f.slide) * smoothstep(1.5, 7, v);
    set(L.skid.gain.gain, sl * 0.34, 0.04); set(L.squeal.gain.gain, sl * 0.3 * wet, 0.05); set(L.squeal.src.playbackRate, 0.82 + fast * 0.42 + f.slide * 0.08, 0.1);
    set(L.brake.gain.gain, f.driving ? f.braking * smoothstep(0.6, 5, v) * (1 - fast * 0.7) * 0.055 : 0, 0.06); set(L.brake.tone.frequency, 2500 + v * 26);
    set(this.hornGain.gain, f.horn ? 0.2 : 0, 0.012);
    if (f.indicator !== this.lastTick) { this.lastTick = f.indicator; this.click(f.indicator ? 1900 : 1450); }
    const out = 1 - f.tunnel;
    set(L.rain.gain.gain, f.rain * out * (f.inside ? 0.05 : 0.17), 0.3); set(L.roof.gain.gain, f.rain * out * (f.inside ? 0.22 : f.driving ? 0.04 : 0), 0.3);
    set(L.city.gain.gain, f.city * (0.34 - f.night * 0.14) * muffle, 0.5); set(L.sea.gain.gain, f.water * (0.16 + 0.09 * Math.sin(t * 0.7)) * muffle, 0.4); set(L.leaves.gain.gain, f.nature * (0.02 + 0.016 * Math.sin(t * 0.43)) * out * muffle, 0.4);
    this.traffic(f, set); this.life(f, dt);
    if (!f.driving && f.steps > 0.2) { this.stepPhase += dt * (1.6 + f.steps * 1.5); if (this.stepPhase > 1) { this.stepPhase = 0; this.burst(420 + this.rng.next() * 200, 0.05, 0.12, 'lowpass'); } }
  }
  /** The four closest cars get a positioned engine and tyre hum. */
  private traffic(f: AudioFrame, set: (p: AudioParam, v: number, k?: number) => void) {
    const near = f.traffic.filter((c) => c.active).map((c) => ({ c, d: c.pos.distanceTo(f.listener) })).filter((k) => k.d < 60).sort((a, b) => a.d - b.d).slice(0, 4);
    this.voices.forEach((o, i) => {
      const k = near[i];
      if (!k) { set(o.gain.gain, 0, 0.12); return; }
      if (o.id !== k.c.id) { o.id = k.c.id; o.gain.gain.cancelScheduledValues(0); o.gain.gain.value = 0; }
      const a = Math.atan2(k.c.pos.x - f.listener.x, k.c.pos.z - f.listener.z) - f.yaw;
      set(o.gain.gain, (0.17 / (1 + (k.d / 9) ** 2)) * (0.5 + k.c.v / 18) * (f.inside ? 0.45 : 1), 0.09); set(o.pan.pan, clamp(-Math.sin(a), -0.85, 0.85), 0.07); set(o.src.playbackRate, 0.42 + k.c.v * 0.05, 0.15); set(o.tone.frequency, 420 + 1600 / (1 + k.d / 8), 0.1);
    });
  }
  /** Birds by day, crickets by night, and now and then a far-off horn or siren. */
  private life(f: AudioFrame, dt: number) {
    const quiet = f.rain > 0.4 || f.tunnel > 0.4 || f.inside;
    if (!quiet && f.night < 0.4 && f.nature > 0.15 && (this.birdTimer -= dt) < 0) { this.birdTimer = 0.8 + this.rng.next() * 4 / (0.4 + f.nature); const b = 2400 + this.rng.next() * 1900, n = 2 + Math.floor(this.rng.next() * 4); for (let i = 0; i < n; i++) this.chirp(b * (1 + (this.rng.next() - 0.5) * 0.3), i * 0.11, 0.07, 0.022 * f.nature); }
    if (!quiet && f.night > 0.6 && f.nature > 0.15 && (this.cricketTimer -= dt) < 0) { this.cricketTimer = 0.55 + this.rng.next() * 0.7; for (let i = 0; i < 3; i++) this.chirp(4300, i * 0.045, 0.03, 0.01 * f.nature, 0); }
    if (f.city > 0.4 && (this.cityTimer -= dt) < 0) { this.cityTimer = 9 + this.rng.next() * 16; if (this.rng.chance(0.75)) this.honk(0.02, (this.rng.next() - 0.5) * 1.4, 0.2 + this.rng.next() * 0.4); else this.siren(); }
  }
  private env(peak: number, at: number, len: number, out: AudioNode) { const g = this.ctx!.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + len); g.connect(out); return g; }
  private chirp(freq: number, delay: number, len: number, gain: number, sweep = 0.25) { const c = this.ctx!, o = c.createOscillator(), at = c.currentTime + delay, p = c.createStereoPanner(); p.pan.value = (this.rng.next() - 0.5) * 1.6; p.connect(this.amb); o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(freq * (1 + (this.rng.next() - 0.4) * sweep), at + len); o.connect(this.env(gain, at, len, p)); o.start(at); o.stop(at + len + 0.02); }
  private siren() { const c = this.ctx!, o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter(), t = c.currentTime; o.type = 'triangle'; lp.frequency.value = 900; for (let i = 0; i < 7; i++) { o.frequency.linearRampToValueAtTime(i % 2 ? 980 : 620, t + 0.1 + i * 0.75); } g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.014, t + 2); g.gain.linearRampToValueAtTime(0, t + 5); o.connect(lp).connect(g).connect(this.amb); o.start(); o.stop(t + 5.1); }
  private burst(freq: number, len: number, gain: number, type: BiquadFilterType = 'bandpass') { const c = this.ctx; if (!c) return; const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; f.type = type; f.frequency.value = freq; s.connect(f).connect(this.env(gain, c.currentTime, len, this.fx)); s.start(0, Math.random() * 2); s.stop(c.currentTime + len + 0.05); }
  private tone(freq: number, len: number, gain: number, type: OscillatorType = 'sine', to = freq, delay = 0) { const c = this.ctx; if (!c) return; const o = c.createOscillator(), at = c.currentTime + delay; o.type = type; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(to, at + len); o.connect(this.env(gain, at, len, this.fx)); o.start(at); o.stop(at + len + 0.05); }
  private click(f: number) { this.burst(f, 0.022, 0.22); }
  private starter() { for (let i = 0; i < 4; i++) this.tone(95, 0.09, 0.12, 'sawtooth', 70, i * 0.11); }
  /** Metal thump, crunch and, when hard enough, glass. */
  crash(s: number) { this.tone(110 + 40 * Math.random(), 0.28, 0.35 + s * 0.5, 'sine', 42); this.burst(300 + Math.random() * 200, 0.16 + s * 0.2, 0.3 + s * 0.6, 'lowpass'); this.burst(1700, 0.07 + s * 0.16, 0.12 + s * 0.35); if (s > 0.45) for (let i = 0; i < 7; i++) this.tone(2600 + Math.random() * 3600, 0.12, 0.025, 'triangle', 2400, 0.04 + Math.random() * 0.3); }
  honk(gain = 0.09, pan = 0, len = 0.5) { const c = this.ctx; if (!c) return; const p = c.createStereoPanner(), g = c.createGain(), t = c.currentTime; p.pan.value = clamp(pan, -1, 1); p.connect(this.amb); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.02); g.gain.setValueAtTime(gain, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.05); g.connect(p); for (const f of [345, 436]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f; const lp = c.createBiquadFilter(); lp.frequency.value = 1300; o.connect(lp).connect(g); o.start(t); o.stop(t + len + 0.1); } }
  door() { this.burst(260, 0.12, 0.5, 'lowpass'); this.tone(150, 0.1, 0.2, 'sine', 70); }
  splash() { this.burst(700, 0.9, 0.6, 'lowpass'); }
  ui() { this.tone(660, 0.06, 0.06, 'triangle', 760); }
  pickup() { [784, 988, 1319].forEach((f, i) => this.tone(f, 0.22, 0.1, 'triangle', f, i * 0.07)); }
  success() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.4, 0.12, 'triangle', f, i * 0.12)); }
  fail() { this.tone(330, 0.3, 0.12, 'triangle', 300); this.tone(247, 0.5, 0.12, 'triangle', 220, 0.22); }
  beep(high = false) { this.tone(high ? 1046 : 523, high ? 0.5 : 0.16, 0.14, 'square', high ? 1046 : 523); }
}
