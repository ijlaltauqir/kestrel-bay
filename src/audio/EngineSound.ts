import { Rng, clamp } from '../core/math';

const REFS = [900, 2000, 3400, 5000, 7000];
/**
 * Renders an engine as five seamless loops, one per rev range, by adding an exhaust pulse for every
 * cylinder firing. Playback crossfades between them, so idle, mid-range and red line sound different.
 */
function renderLoop(ctx: BaseAudioContext, cylinders: number, rpm: number): AudioBuffer {
  const rate = ctx.sampleRate, cycle = 120 / rpm, cycles = Math.max(4, Math.round(0.9 / cycle)), n = Math.round(cycle * cycles * rate), out = new Float32Array(n), rng = new Rng(cylinders * 1000 + rpm);
  // Uneven firing gives the V8 its burble; the four stays smooth.
  const uneven = cylinders === 8 ? [0, 0.018, -0.012, 0.022, -0.016, 0.01, -0.02, 0.008] : cylinders === 6 ? [0, 0.006, -0.006, 0.004, -0.004, 0.003] : [0, 0.002, -0.002, 0.001];
  const loud = Array.from({ length: cylinders }, (_, i) => 1 + (cylinders === 8 ? [0.35, -0.25, 0.15, -0.3, 0.3, -0.15, 0.1, -0.2][i] : (rng.next() - 0.5) * 0.24));
  const high = rpm / 7000, body = cylinders === 8 ? 78 : cylinders === 6 ? 98 : 124, len = Math.round(rate * (0.075 - 0.035 * high));
  for (let c = 0; c < cycles; c++) for (let k = 0; k < cylinders; k++) {
    const t0 = (c + (k + uneven[k] * cylinders * 0.4) / cylinders) * cycle, start = Math.round(t0 * rate), jitter = 1 + (rng.next() - 0.5) * 0.05, amp = loud[k] * (1 + (rng.next() - 0.5) * 0.12);
    let ns = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate, e = Math.exp(-t * (46 + 70 * high)); ns += (rng.next() * 2 - 1 - ns) * (0.16 + 0.3 * high);
      const s = Math.sin(6.283 * body * jitter * t) * 1 + Math.sin(6.283 * body * 2.1 * jitter * t + 0.6) * 0.55 + Math.sin(6.283 * (310 + 260 * high) * t) * 0.26 * Math.exp(-t * 90) + ns * (0.5 + high * 0.6) * Math.exp(-t * 120);
      out[(((start + i) % n) + n) % n] += s * e * amp * Math.min(1, i / 12);
    }
  }
  let peak = 0, mean = 0; for (const v of out) mean += v; mean /= n;
  for (let i = 0; i < n; i++) { out[i] = Math.tanh((out[i] - mean) * 0.9); peak = Math.max(peak, Math.abs(out[i])); }
  const b = ctx.createBuffer(1, n, rate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (out[i] / peak) * 0.8;
  return b;
}
const cache = new Map<number, AudioBuffer[]>();
export function engineLoops(ctx: BaseAudioContext, cylinders: number) {
  let l = cache.get(cylinders);
  if (!l) cache.set(cylinders, (l = REFS.map((r) => renderLoop(ctx, cylinders, r))));
  return l;
}

export class EngineSound {
  private readonly voices: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
  private readonly tone: BiquadFilterNode; private readonly drive: GainNode; private readonly intake: GainNode; private readonly intakeTone: BiquadFilterNode; private readonly intakeSrc: AudioBufferSourceNode;
  constructor(private readonly ctx: AudioContext, out: AudioNode, cylinders: number, noise: AudioBuffer) {
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.Q.value = 0.8;
    this.drive = ctx.createGain(); this.drive.gain.value = 0; this.tone.connect(this.drive).connect(out);
    for (const b of engineLoops(ctx, cylinders)) { const src = ctx.createBufferSource(), gain = ctx.createGain(); src.buffer = b; src.loop = true; gain.gain.value = 0; src.connect(gain).connect(this.tone); src.start(); this.voices.push({ src, gain }); }
    // Induction roar, only under load.
    this.intakeSrc = ctx.createBufferSource(); this.intakeSrc.buffer = noise; this.intakeSrc.loop = true; this.intakeTone = ctx.createBiquadFilter(); this.intakeTone.type = 'bandpass'; this.intakeTone.Q.value = 1.4; this.intake = ctx.createGain(); this.intake.gain.value = 0;
    this.intakeSrc.connect(this.intakeTone).connect(this.intake).connect(out); this.intakeSrc.start();
  }
  update(rpm: number, load: number, redline: number, running: boolean, inside: boolean) {
    const t = this.ctx.currentTime, r = Math.max(rpm, 300), rev = clamp(rpm / redline, 0, 1.1);
    let i = 0; while (i < REFS.length - 2 && r > REFS[i + 1]) i++;
    const f = clamp((r - REFS[i]) / (REFS[i + 1] - REFS[i]), 0, 1);
    this.voices.forEach((v, k) => { v.gain.gain.setTargetAtTime(k === i ? Math.cos((f * Math.PI) / 2) : k === i + 1 ? Math.sin((f * Math.PI) / 2) : 0, t, 0.03); v.src.playbackRate.setTargetAtTime(clamp(r / REFS[k], 0.3, 3), t, 0.025); });
    this.tone.frequency.setTargetAtTime((420 + rev * 2100 + load * 3400) * (inside ? 0.5 : 1), t, 0.06);
    this.drive.gain.setTargetAtTime(running ? (0.16 + rev * 0.2 + load * 0.24) * (inside ? 0.8 : 1) : 0, t, running ? 0.05 : 0.25);
    this.intakeTone.frequency.setTargetAtTime(240 + rev * 1100, t, 0.05); this.intake.gain.setTargetAtTime(running ? load * rev * 0.16 : 0, t, 0.06);
  }
  stop() { for (const v of this.voices) v.src.stop(); this.intakeSrc.stop(); this.drive.disconnect(); this.intake.disconnect(); }
}
