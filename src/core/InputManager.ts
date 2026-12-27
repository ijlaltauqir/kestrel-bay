import { clamp } from './math';

export type Action =
  | 'camera' | 'vehicle' | 'lights' | 'reset' | 'pause' | 'map' | 'interact' | 'time' | 'weather'
  | 'gearUp' | 'gearDown' | 'signalLeft' | 'signalRight' | 'hazard' | 'photo';
const KEYS: Record<string, Action> = {
  KeyC: 'camera', KeyE: 'vehicle', KeyF: 'lights', KeyR: 'reset', Escape: 'pause', KeyP: 'pause', KeyM: 'map', KeyG: 'interact',
  KeyT: 'time', KeyY: 'weather', KeyX: 'gearUp', KeyZ: 'gearDown', Comma: 'signalLeft', Period: 'signalRight', Slash: 'hazard', KeyU: 'photo',
};
/** Standard gamepad layout. */
const PAD: Record<number, Action> = { 3: 'camera', 2: 'vehicle', 8: 'map', 9: 'pause', 12: 'lights', 13: 'reset', 1: 'interact', 5: 'gearUp', 4: 'gearDown', 14: 'signalLeft', 15: 'signalRight' };

/** Merges keyboard, mouse and gamepad into one set of driving axes and one-shot actions. */
export class InputManager {
  throttle = 0; brake = 0; steer = 0; handbrake = false; horn = false; run = false; lookBack = false; analogue = false;
  /** Walking axes: x right, y forward. */
  moveX = 0; moveY = 0;
  lookX = 0; lookY = 0; zoom = 0; looking = false;
  enabled = false;
  padName = '';
  private readonly held = new Set<string>();
  private readonly queue: Action[] = [];
  private readonly padHeld = new Set<number>();

  constructor(surface: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (this.enabled && /^(Space|Arrow|Slash|Tab)/.test(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      const a = KEYS[e.code];
      if (a) this.queue.push(a);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => this.held.clear());
    surface.addEventListener('pointerdown', () => { this.looking = true; });
    addEventListener('pointerup', () => { this.looking = false; });
    addEventListener('pointermove', (e) => { if (this.looking) { this.lookX += e.movementX; this.lookY += e.movementY; } });
    surface.addEventListener('wheel', (e) => { this.zoom += Math.sign(e.deltaY); }, { passive: true });
  }
  /** Used by tests and by the UI to trigger an action. */
  press(a: Action) { this.queue.push(a); }
  hold(code: string, on: boolean) { if (on) this.held.add(code); else this.held.delete(code); }

  poll(): Action[] {
    const h = (...c: string[]) => c.some((k) => this.held.has(k));
    this.throttle = h('KeyW', 'ArrowUp') ? 1 : 0;
    this.brake = h('KeyS', 'ArrowDown') ? 1 : 0;
    this.steer = (h('KeyA', 'ArrowLeft') ? 1 : 0) - (h('KeyD', 'ArrowRight') ? 1 : 0);
    this.handbrake = h('Space'); this.horn = h('KeyH'); this.run = h('ShiftLeft', 'ShiftRight'); this.lookBack = h('KeyV', 'KeyB');
    this.moveX = -this.steer; this.moveY = this.throttle - this.brake;
    this.analogue = false;
    this.pollPad();
    return this.queue.splice(0);
  }
  private pollPad() {
    const pad = navigator.getGamepads?.().find((p) => p && p.mapping === 'standard');
    this.padName = pad?.id ?? '';
    if (!pad) return;
    const dead = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
    const b = (i: number) => pad.buttons[i]?.value ?? 0, x = dead(pad.axes[0] ?? 0);
    this.throttle = Math.max(this.throttle, b(7)); this.brake = Math.max(this.brake, b(6));
    if (x) { this.steer = clamp(-Math.sign(x) * Math.abs(x) ** 1.5, -1, 1); this.analogue = true; }
    this.handbrake ||= b(0) > 0.5; this.horn ||= b(10) > 0.5; this.lookBack ||= b(11) > 0.5; this.run ||= b(0) > 0.5;
    if (x || pad.axes[1]) { this.moveX = this.moveX || x; this.moveY = this.moveY || -dead(pad.axes[1] ?? 0); }
    this.lookX += dead(pad.axes[2] ?? 0) * 14; this.lookY += dead(pad.axes[3] ?? 0) * 9;
    for (const [i, a] of Object.entries(PAD)) {
      const n = Number(i), on = b(n) > 0.5;
      if (on && !this.padHeld.has(n)) this.queue.push(a);
      if (on) this.padHeld.add(n); else this.padHeld.delete(n);
    }
  }
}
