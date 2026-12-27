import './style.css';
import type { Settings } from '../core/SaveManager';
import type { Weather } from '../environment/WeatherManager';
import { MEDALS, type Activity, type ActivityManager, type Result } from '../gameplay/ActivityManager';
import type { Quality } from '../render/Renderer';
import { WHEEL_NAMES } from '../vehicles/CarVisual';
import { PLAYER_VEHICLES, type Tuning, type VehicleSpec } from '../vehicles/VehicleSpecs';

export type Screen = 'none' | 'menu' | 'free' | 'pause' | 'settings' | 'garage' | 'map' | 'result';
export interface GameActions {
  play(): void; free(o: { time: number; weather: Weather; vehicle: string }): void; resume(): void; restart(): void; toMenu(): void;
  openGarage(): void; closeGarage(): void; pickVehicle(id: string): void; tune(t: Partial<Tuning>): void; repair(): void;
  setting(change: (s: Settings) => void): void; setWeather(w: Weather): void; setTime(h: number): void; eraseProgress(): void;
  mapClick(x: number, y: number): void; mapDrag(dx: number, dy: number): void; mapZoom(f: number): void; routeTo(a: Activity): void; closeMap(): void; again(a: Activity): void; click(): void;
}
export interface Hud {
  speed: number; rpm: number; redline: number; gear: string; fuel: number; name: string; clock: string; part: string; weather: Weather; heads: boolean; left: boolean; right: boolean; handbrake: boolean; damaged: boolean; street: string; walking: boolean;
}
const I = (p: string, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${p}</svg>`;
const ICON = {
  go: I('<path d="M4 12h15M13 5l7 7-7 7"/>'), head: I('<path d="M13 5c5 0 8 3 8 7s-3 7-8 7c-1.500-4-1.500-10 0-14zM9 7 3 8.500M9 12H3M9 17l-6-1.500"/>'), left: I('<path d="M11 5 4 12l7 7v-4h9V9h-9z" fill="currentColor"/>'), right: I('<path d="m13 5 7 7-7 7v-4H4V9h9z" fill="currentColor"/>'),
  brake: I('<circle cx="12" cy="12" r="7"/><path d="M12 8v5M12 16v.1M3.500 6a11 11 0 0 0 0 12M20.500 6a11 11 0 0 1 0 12"/>'), dmg: I('<path d="M12 3 2.500 20h19zM12 10v4M12 17v.1"/>'), fuel: I('<path d="M4 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M3 20h11M6 8h5M13 11h2a2 2 0 0 1 2 2v3a1.700 1.700 0 0 0 3.400 0V9L17 6"/>', 'width="22" height="22"'),
  sunny: I('<circle cx="12" cy="12" r="4.500"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.700 1.700M17.300 17.300 19 19M5 19l1.700-1.700M17.300 6.700 19 5"/>'), night: I('<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/>'),
  cloudy: I('<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 10.500 3.800 3.800 0 0 0 7 18z"/>'), rainy: I('<path d="M7 14h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.500 3.800 3.800 0 0 0 7 14zM8 17.500 7 21M12.500 17.500l-1 3.500M17 17.500 16 21"/>'), arrow: I('<path d="M12 2 20 21l-8-5-8 5z" fill="currentColor"/>'),
};
const PAINTS: [string, number][] = [['Signal red', 0x9c0a12], ['Works orange', 0xd8501a], ['Taxi yellow', 0xe0a81e], ['Verge green', 0x1f5a3a], ['Moss', 0x3f4a3c], ['Harbour blue', 0x1b4f8a], ['Slate blue', 0x27445c], ['Aubergine', 0x4a1f3f], ['Chalk', 0xe9e8e2], ['Silver', 0x9aa0a5], ['Graphite', 0x3a3f43], ['Black', 0x0b0c0d]];
const RIMS: [string, number][] = [['Silver', 0xb9bec4], ['Black', 0x17191b], ['Bronze', 0x8a5f33], ['White', 0xe8e8e4], ['Red', 0x8e1216]];
export const CONTROLS: [string, string][] = [['Accelerate', 'W'], ['Brake, then reverse', 'S'], ['Steer left', 'A'], ['Steer right', 'D'], ['Handbrake', 'Space'], ['Change camera', 'C'], ['Get in or out', 'E'], ['Headlights', 'F'], ['Horn', 'H'], ['Reset to road', 'R'], ['Pause', 'Esc'], ['Interact', 'G'], ['Map', 'M'], ['Look around', 'Drag'], ['Camera distance', 'Wheel'], ['Look back', 'V'], ['Indicate left / right', ', / .'], ['Hazard lights', '/'], ['Gear down / up (manual)', 'Z / X'], ['Next time of day', 'T'], ['Next weather', 'Y'], ['Run (on foot)', 'Shift'], ['Hide the HUD', 'U']];
const PAD: [string, string][] = [['Accelerate / brake', 'RT / LT'], ['Steer or walk', 'Left stick'], ['Look', 'Right stick'], ['Handbrake', 'A'], ['Interact', 'B'], ['Get in or out', 'X'], ['Camera', 'Y'], ['Gears', 'LB / RB'], ['Lights / reset', 'D-pad up / down'], ['Indicators', 'D-pad left / right'], ['Horn', 'Left stick click'], ['Map / pause', 'View / Menu']];

const $ = <T extends HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Menus and HUD in plain HTML. Every control calls straight into the game. */
export class UIManager {
  screen: Screen = 'none';
  settingsFrom: Screen = 'menu';
  readonly mini: HTMLCanvasElement; readonly map: HTMLCanvasElement;
  private readonly root = $('#ui'); private readonly dial: HTMLCanvasElement; private toastTimer = 0; private tab = 'Graphics'; private last: Partial<Record<string, string>> = {};
  private freeOpt = { time: 9.5, weather: 'sunny' as Weather, vehicle: PLAYER_VEHICLES[0].id };
  hudHidden = false;

  constructor(private readonly act: GameActions, private readonly get: { settings: () => Settings; weather: () => Weather; time: () => number; vehicle: () => VehicleSpec; tuning: () => Tuning; pad: () => string; hasSession: () => boolean; damaged: () => boolean }) {
    this.root.innerHTML = `
    <div id="load"><h1>Kestrel Bay</h1><p id="load-t">Starting up</p><div class="bar"><i></i></div></div>
    <section id="menu" class="screen hide" aria-label="Main menu"><div class="sign"><div><h1>Kestrel Bay</h1><p class="sub">Five districts, thirteen kilometres of road and no one telling you where to go.</p><nav>
      <button data-a="play">Play<small></small>${ICON.go}</button><button data-a="free">Free drive${ICON.go}</button><button data-a="garage">Garage${ICON.go}</button><button data-a="settings">Settings${ICON.go}</button></nav></div></div></section>
    <section id="free" class="screen hide" aria-label="Free drive"></section>
    <section id="pause" class="screen hide" aria-label="Paused"><div class="panel"><h2>Paused</h2><button class="btn main wide" data-a="resume">Resume</button><button class="btn wide" data-a="restart">Restart</button><button class="btn wide" data-a="map">Map and challenges</button><button class="btn wide" data-a="garage">Garage</button><button class="btn wide" data-a="settings">Settings</button><button class="btn wide" data-a="quit">Return to main menu</button></div></section>
    <section id="settings" class="screen hide" aria-label="Settings"></section><section id="garage" class="screen hide" aria-label="Garage"></section>
    <section id="map" class="screen hide" aria-label="Map"><canvas></canvas><aside class="panel"></aside><div class="panel tip">Click a road to set a route. Drag to move, scroll to zoom. Right-click clears.</div></section>
    <section id="result" class="screen hide" aria-label="Result"></section>
    <div id="hud" class="screen hide"><div id="fps"></div><div id="sky"><span id="w-i"></span><div><b id="clock" class="num"></b><small id="w-t"></small></div></div>
      <div id="task" class="panel hide"></div><div id="arrow" class="hide">${ICON.arrow}</div><div id="toast" role="status"><b></b><span></span></div><div id="count" class="hide"></div><div id="prompt" class="panel hide"></div>
      <div id="mini"><canvas></canvas><span id="street"></span></div>
      <div id="car"><span class="n"></span><div class="lamps"><span id="l-left">${ICON.left}</span><span id="l-head">${ICON.head}</span><span id="l-brake">${ICON.brake}</span><span id="l-dmg">${ICON.dmg}</span><span id="l-right">${ICON.right}</span></div><div class="fuel">${ICON.fuel}<i><b></b></i></div></div>
      <div id="dial"><canvas></canvas><div class="v"><b class="num">0</b><small></small></div><div class="g num"></div></div></div>`;
    // Lamp state lives on the icon itself.
    for (const id of ['left', 'head', 'brake', 'dmg', 'right']) { const s = $(`#l-${id}`), v = s.firstElementChild!; v.id = `l-${id}`; s.replaceWith(v); }
    this.mini = $('#mini canvas'); this.dial = $('#dial canvas'); this.map = $('#map canvas');
    this.root.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]'); if (b) { this.act.click(); this.command(b.dataset.a!); } });
    let from: { x: number; y: number } | null = null, moved = 0;
    this.map.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; moved = 0; });
    addEventListener('pointermove', (e) => { if (from && this.screen === 'map') { const dx = e.clientX - from.x, dy = e.clientY - from.y; moved += Math.abs(dx) + Math.abs(dy); from = { x: e.clientX, y: e.clientY }; if (moved > 5) this.act.mapDrag(dx, dy); } });
    addEventListener('pointerup', (e) => { if (from && moved <= 5 && this.screen === 'map' && e.button === 0) this.act.mapClick(e.clientX, e.clientY); from = null; });
    this.map.addEventListener('contextmenu', (e) => { e.preventDefault(); this.act.mapClick(-1, -1); });
    this.map.addEventListener('wheel', (e) => { e.preventDefault(); this.act.mapZoom(e.deltaY < 0 ? 1.15 : 0.87); }, { passive: false });
  }

  private command(a: string) {
    switch (a) {
      case 'play': this.act.play(); break;
      case 'free': this.freeOpt.vehicle = this.get.vehicle().id; this.drawFree(); this.show('free'); break;
      case 'go': this.act.free(this.freeOpt); break;
      case 'resume': this.act.resume(); break;
      case 'restart': this.act.restart(); break;
      case 'quit': this.act.toMenu(); break;
      case 'garage': this.act.openGarage(); break;
      case 'settings': this.settingsFrom = this.screen; this.drawSettings(); this.show('settings'); break;
      case 'back': this.back(); break;
      case 'map': this.show('map'); break;
      case 'repair': this.act.repair(); this.drawGarage(); break;
      case 'erase': this.act.eraseProgress(); this.toast('Progress erased', ''); break;
    }
  }
  /** Escape or a Back button: up one level. Returns false when there is nothing to leave. */
  back(): boolean {
    switch (this.screen) {
      case 'settings': this.show(this.settingsFrom); return true;
      case 'free': this.show('menu'); return true;
      case 'garage': this.act.closeGarage(); return true;
      case 'map': this.act.closeMap(); return true;
      case 'pause': case 'result': this.act.resume(); return true;
      case 'menu': return true;
      default: return false;
    }
  }
  show(s: Screen) {
    this.screen = s;
    for (const id of ['menu', 'free', 'pause', 'settings', 'garage', 'map', 'result']) $(`#${id}`).classList.toggle('hide', id !== s);
    if (s === 'menu') $('#menu small').textContent = this.get.hasSession() ? 'Pick up where you left off' : '';
    if (s === 'garage') this.drawGarage();
    (document.activeElement as HTMLElement)?.blur();
    if (s !== 'none' && s !== 'map' && s !== 'garage') $<HTMLElement>(`#${s} .btn, #${s} nav button`)?.focus({ preventScroll: true });
  }
  /** Gamepad navigation: move between buttons, press the focused one. */
  padMove(dir: 1 | -1) { const l = [...document.querySelectorAll<HTMLElement>(`#${this.screen} button`)]; if (l.length) l[(l.indexOf(document.activeElement as HTMLElement) + dir + l.length) % l.length].focus(); }
  padPress() { (document.activeElement as HTMLElement)?.click(); }

  progress(f: number, label: string) { $('#load i').style.width = `${f * 100}%`; $('#load-t').textContent = label; }
  loaded() { const l = $('#load'); l.style.opacity = '0'; setTimeout(() => l.remove(), 550); }
  failed(msg: string) { $('#load-t').textContent = msg; $('#load .bar').remove(); }

  private seg(host: HTMLElement, options: [string, string][], value: string, pick: (v: string) => void) {
    host.className = 'seg'; host.innerHTML = options.map(([v, l]) => `<button data-v="${v}" aria-pressed="${v === value}">${l}</button>`).join('');
    host.onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (!b) return; this.act.click(); for (const o of host.querySelectorAll('button')) o.setAttribute('aria-pressed', String(o === b)); pick(b.dataset.v!); };
  }
  private range(host: HTMLElement, id: string, label: string, min: number, max: number, step: number, value: number, text: (v: number) => string, input: (v: number) => void) {
    host.className = 'slide'; host.innerHTML = `<input type="range" id="${id}" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${value}"><output class="num"></output>`;
    const i = $<HTMLInputElement>('input', host), o = $('output', host), show = () => { o.textContent = text(+i.value); i.style.setProperty('--p', `${((+i.value - min) / (max - min)) * 100}%`); };
    i.oninput = () => { show(); input(+i.value); }; show();
  }
  private row(rows: HTMLElement, label: string, hint = '') { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = `<div>${label}${hint ? `<small>${hint}</small>` : ''}</div><div></div>`; rows.append(d); return d.lastElementChild as HTMLElement; }

  private drawSettings() {
    const host = $('#settings'), tabs = ['Graphics', 'Driving', 'Camera', 'World', 'Sound', 'Controls'];
    host.innerHTML = `<div class="panel box"><header><h2>Settings</h2><button class="btn main" data-a="back">Done</button></header><div class="tabs" role="tablist">${tabs.map((t) => `<button role="tab" aria-selected="${t === this.tab}">${t}</button>`).join('')}</div><div class="rows"></div></div>`;
    $('.tabs', host).onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b) { this.act.click(); this.tab = b.textContent!; this.drawSettings(); } };
    const r = $('.rows', host), s = this.get.settings(), set = this.act.setting.bind(this.act), pct = (v: number) => `${Math.round(v * 100)}%`, yes: [string, string][] = [['1', 'On'], ['0', 'Off']];
    if (this.tab === 'Graphics') {
      this.seg(this.row(r, 'Quality', 'Shadows, bloom, reflections, detail distance'), [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], s.quality, (v) => set((k) => { k.quality = v as Quality; }));
      this.range(this.row(r, 'Resolution', 'Lower this first if the game feels slow'), 's-res', 'Resolution', 0.5, 1, 0.05, s.resolution, pct, (v) => set((k) => { k.resolution = v; }));
      this.seg(this.row(r, 'Adaptive resolution', 'Drops resolution when the frame rate falls'), yes, s.adaptive ? '1' : '0', (v) => set((k) => { k.adaptive = v === '1'; }));
    } else if (this.tab === 'Driving') {
      this.seg(this.row(r, 'Gearbox'), [['0', 'Automatic'], ['1', 'Manual']], s.manual ? '1' : '0', (v) => set((k) => { k.manual = v === '1'; }));
      this.seg(this.row(r, 'Driving aids', 'Anti-lock brakes, traction and stability control'), yes, s.assist ? '1' : '0', (v) => set((k) => { k.assist = v === '1'; }));
      this.seg(this.row(r, 'Damage', 'Dents and power loss after crashes'), yes, s.damage ? '1' : '0', (v) => set((k) => { k.damage = v === '1'; }));
      this.seg(this.row(r, 'Units'), [['kmh', 'km/h'], ['mph', 'mph']], s.units, (v) => set((k) => { k.units = v as 'kmh'; }));
    } else if (this.tab === 'Camera') {
      this.range(this.row(r, 'Field of view'), 's-fov', 'Field of view', 45, 80, 1, s.fov, (v) => `${v}°`, (v) => set((k) => { k.fov = v; }));
      this.range(this.row(r, 'Chase distance'), 's-dist', 'Chase distance', 0.65, 2, 0.05, s.cameraDistance, pct, (v) => set((k) => { k.cameraDistance = v; }));
      this.range(this.row(r, 'Camera movement', 'Lean and surge under braking and cornering'), 's-mot', 'Camera movement', 0, 1.5, 0.1, s.cameraMotion, pct, (v) => set((k) => { k.cameraMotion = v; }));
    } else if (this.tab === 'World') {
      this.range(this.row(r, 'Time of day'), 's-time', 'Time of day', 0, 23.75, 0.25, this.get.time(), (v) => `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`, (v) => this.act.setTime(v));
      this.seg(this.row(r, 'Weather'), [['sunny', 'Sunny'], ['cloudy', 'Cloudy'], ['rainy', 'Rainy']], this.get.weather(), (v) => this.act.setWeather(v as Weather));
      this.seg(this.row(r, 'Length of a day', 'Real minutes'), [['0', 'Frozen'], ['12', '12'], ['24', '24'], ['60', '60']], String(s.dayLength), (v) => set((k) => { k.dayLength = +v; }));
      this.range(this.row(r, 'Traffic'), 's-traf', 'Traffic', 0, 1.25, 0.05, s.traffic, pct, (v) => set((k) => { k.traffic = v; }));
      this.range(this.row(r, 'Pedestrians'), 's-ped', 'Pedestrians', 0, 1.25, 0.05, s.pedestrians, pct, (v) => set((k) => { k.pedestrians = v; }));
      this.row(r, 'Erase progress', 'Kites, places and best times. This cannot be undone.').innerHTML = '<button class="btn" data-a="erase">Erase</button>';
    } else if (this.tab === 'Sound') {
      for (const [k, l] of [['master', 'Overall'], ['engine', 'Engine'], ['effects', 'Tyres, wind and impacts'], ['ambience', 'City, weather and traffic']] as const) this.range(this.row(r, l), `s-${k}`, l, 0, 1, 0.05, s.audio[k], pct, (v) => set((q) => { q.audio[k] = v; }));
    } else {
      const list = (l: [string, string][]) => `<div class="keys">${l.map(([a, b]) => `<div><span>${a}</span><kbd>${b}</kbd></div>`).join('')}</div>`;
      r.innerHTML = `${list(CONTROLS)}<h3 style="margin:22px 0 8px">Gamepad${this.get.pad() ? ' (connected)' : ''}</h3>${list(PAD)}`;
    }
  }

  private drawFree() {
    const host = $('#free'); host.innerHTML = `<div class="panel box"><header><h2>Free drive</h2></header><div class="rows"></div><footer><button class="btn main" data-a="go">Start driving</button><button class="btn" data-a="back">Back</button></footer></div>`;
    const r = $('.rows', host), o = this.freeOpt;
    this.seg(this.row(r, 'Car'), PLAYER_VEHICLES.map((v) => [v.id, v.name]), o.vehicle, (v) => { o.vehicle = v; });
    this.seg(this.row(r, 'Time'), [['8.5', 'Morning'], ['13.5', 'Afternoon'], ['17.75', 'Sunset'], ['22', 'Night']], [8.5, 13.5, 17.75, 22].includes(o.time) ? String(o.time) : (o.time = 8.5, '8.5'), (v) => { o.time = +v; });
    this.seg(this.row(r, 'Weather'), [['sunny', 'Sunny'], ['cloudy', 'Cloudy'], ['rainy', 'Rainy']], o.weather, (v) => { o.weather = v as Weather; });
  }

  drawGarage() {
    const host = $('#garage'), v = this.get.vehicle(), t = this.get.tuning(), d = v.drive, scroll = host.querySelector('.tune')?.scrollTop ?? 0;
    const power = Math.round(Math.max(...d.curve.map(([rpm, k]) => (d.torque * k * rpm) / 9549)) * [1, 1.12, 1.26, 1.42][t.engine] * 1.36);
    const stat = (l: string, f: number, x: string) => `<div class="stat"><span>${l}</span><i><b style="width:${Math.min(100, f * 100)}%"></b></i><span class="num">${x}</span></div>`;
    host.innerHTML = `<div class="who"><h2>${v.name}</h2><p>${v.blurb}</p></div>
      <div class="pick">${PLAYER_VEHICLES.map((k) => `<button class="btn ${k.id === v.id ? 'main' : ''}" data-v="${k.id}">${k.name}</button>`).join('')}</div>
      <div class="panel tune">${stat('Power', power / 780, `${power} hp`)}${stat('Weight', d.mass / 2400, `${d.mass} kg`)}${stat('Grip', d.gripFront / 1.3, `${d.gripFront.toFixed(2)} g`)}
      <h3>Paint</h3><div class="sw" id="g-paint">${PAINTS.map(([n, c]) => `<button style="background:${hex(c)}" data-c="${c}" title="${n}" aria-label="${n}" aria-pressed="${c === t.paint}"></button>`).join('')}</div>
      <h3>Finish</h3><div id="g-fin"></div><h3>Wheels</h3><div id="g-whl"></div>
      <h3>Wheel colour</h3><div class="sw" id="g-rim">${RIMS.map(([n, c]) => `<button style="background:${hex(c)}" data-c="${c}" title="${n}" aria-label="${n}" aria-pressed="${c === t.rim}"></button>`).join('')}</div>
      <h3>Ride height</h3><div id="g-ride"></div><h3>Spring stiffness</h3><div id="g-stiff"></div><h3>Engine</h3><div id="g-eng"></div>
      <footer><button class="btn main" data-a="back">Drive</button>${this.get.damaged() ? '<button class="btn" data-a="repair">Repair and refuel</button>' : ''}</footer></div>`;
    $('.pick', host).onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && b.dataset.v !== v.id) { this.act.click(); this.act.pickVehicle(b.dataset.v!); this.drawGarage(); } };
    const sw = (id: string, key: 'paint' | 'rim') => { $(id, host).onclick = (e) => { const b = (e.target as HTMLElement).closest('button'); if (!b) return; this.act.click(); this.act.tune({ [key]: +b.dataset.c! }); for (const o of $(id, host).children) o.setAttribute('aria-pressed', String(o === b)); }; };
    sw('#g-paint', 'paint'); sw('#g-rim', 'rim');
    this.seg($('#g-fin', host), [['gloss', 'Gloss'], ['metallic', 'Metallic'], ['matte', 'Matte']], t.finish, (x) => this.act.tune({ finish: x as Tuning['finish'] }));
    this.seg($('#g-whl', host), WHEEL_NAMES.map((n, i) => [String(i), n]), String(t.wheel), (x) => this.act.tune({ wheel: +x }));
    this.range($('#g-ride', host), 'g-r', 'Ride height', -1, 1, 0.1, t.ride, (x) => (x === 0 ? 'Stock' : `${x > 0 ? '+' : ''}${Math.round(x * 55)} mm`), (x) => this.act.tune({ ride: x }));
    this.range($('#g-stiff', host), 'g-s', 'Spring stiffness', -1, 1, 0.1, t.stiffness, (x) => (x === 0 ? 'Stock' : `${x > 0 ? '+' : ''}${Math.round(x * 35)}%`), (x) => this.act.tune({ stiffness: x }));
    this.seg($('#g-eng', host), [['0', 'Stock'], ['1', 'Street'], ['2', 'Sport'], ['3', 'Race']], String(t.engine), (x) => { this.act.tune({ engine: +x }); this.drawGarage(); });
    $('.tune', host).scrollTop = scroll;
  }

  drawMapList(a: ActivityManager, best: Record<string, number>, medals: Record<string, number>, scenic: [number, number], tokens: number) {
    const dot = { parking: '#4aa3ff', checkpoint: '#3ddc97', sprint: '#ff5a36' }, side = $('#map aside');
    side.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><h2>Map</h2><button class="btn main" data-a="back">Close</button></div><p style="margin-top:12px">${tokens} of ${a.tokens.length} kites found<br>${scenic[0]} of ${scenic[1]} places discovered</p><ul>${a.list.map((k) => `<li><span><i class="dot" style="background:${dot[k.kind]}"></i><b>${k.name}</b></span><small>${k.blurb}${best[k.id] ? ` Best ${fmt(best[k.id])}, ${MEDALS[medals[k.id] ?? 0].toLowerCase()}.` : ''}</small><button class="btn" data-id="${k.id}">Route</button></li>`).join('')}</ul>`;
    side.onclick = (e) => { const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id, k = a.list.find((q) => q.id === id); if (k) { this.act.click(); this.act.routeTo(k); } };
  }

  result(r: Result) {
    const host = $('#result'), a = r.activity;
    host.innerHTML = `<div class="panel"><h2>${a.name}</h2><p class="big num">${fmt(r.time)}</p><p style="font-size:20px;font-weight:700">${MEDALS[r.medal]}${r.best ? ', your best yet' : ''}</p>${r.detail ? `<p>${r.detail}</p>` : ''}${a.times.length ? `<p style="color:var(--dim);margin-top:10px" class="num">Gold ${fmt(a.times[0])}, silver ${fmt(a.times[1])}, bronze ${fmt(a.times[2])}</p>` : ''}<footer><button class="btn main" data-a="resume">Keep driving</button><button class="btn" id="again">Try again</button></footer></div>`;
    $('#again').onclick = () => this.act.again(a);
    this.show('result');
  }

  toast(title: string, text: string, seconds = 3) { const t = $('#toast'); t.children[0].textContent = title; t.children[1].textContent = text; t.style.opacity = '1'; this.toastTimer = seconds; }
  count(n: number | null) { const c = $('#count'); c.classList.toggle('hide', n === null); if (n !== null) c.textContent = n ? String(n) : 'Go'; }
  prompt(key: string | null, text = '') { const p = $('#prompt'), id = key ? key + text : ''; if (this.last.prompt === id) return; this.last.prompt = id; p.classList.toggle('hide', !key); if (key) { p.innerHTML = '<kbd></kbd><span></span>'; p.children[0].textContent = key; p.children[1].textContent = text; } }
  task(title: string | null, big = '', meta: string[] = []) { const t = $('#task'), id = title ? title + big + meta.join() : ''; if (this.last.task === id) return; this.last.task = id; t.classList.toggle('hide', !title); if (title) { t.innerHTML = `<b class="num"></b><div class="m num"></div>`; t.children[0].textContent = big; for (const m of [title, ...meta]) { const s = document.createElement('span'); s.textContent = m; t.children[1].append(s); } } }
  arrow(angle: number | null) { const a = $('#arrow'); a.classList.toggle('hide', angle === null); if (angle !== null) a.style.transform = `rotate(${angle}rad)`; }
  hudVisible(on: boolean) { $('#hud').classList.toggle('hide', !on || this.hudHidden); }
  private text(sel: string, v: string) { if (this.last[sel] !== v) { this.last[sel] = v; $(sel).textContent = v; } }

  tick(dt: number) { if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) $('#toast').style.opacity = '0'; }
  hud(h: Hud, fps: string) {
    const mph = this.get.settings().units === 'mph', v = Math.round(Math.abs(h.speed) * (mph ? 2.23694 : 3.6));
    $('#dial').classList.toggle('hide', h.walking); $('#car').classList.toggle('hide', h.walking);
    this.text('#dial .v b', String(v)); this.text('#dial .v small', mph ? 'mph' : 'km/h'); this.text('#dial .g', h.gear); this.text('#car .n', h.name); this.text('#clock', h.clock); this.text('#street', h.street); this.text('#fps', fps);
    const sky = h.weather === 'sunny' && h.part === 'Night' ? 'night' : h.weather; this.text('#w-t', `${h.part}, ${h.weather === 'sunny' && h.part === 'Night' ? 'clear' : h.weather}`);
    if (this.last.sky !== sky) { this.last.sky = sky; $('#w-i').innerHTML = ICON[sky]; }
    for (const [id, on] of [['head', h.heads], ['left', h.left], ['right', h.right], ['brake', h.handbrake], ['dmg', h.damaged]] as const) $(`#l-${id}`).classList.toggle('on', on);
    $('.fuel b').style.width = `${h.fuel * 100}%`; $('.fuel').classList.toggle('low', h.fuel < 0.15);
    this.drawDial(h.rpm, h.redline);
  }
  private drawDial(rpm: number, red: number) {
    const c = this.dial, d = Math.min(devicePixelRatio, 2), s = Math.round(c.clientWidth * d); if (!s) return; if (c.width !== s) c.width = c.height = s;
    const g = c.getContext('2d')!, m = s / 2, r = m * 0.86, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, max = Math.ceil((red * 1.06) / 1000) * 1000, at = (v: number) => a0 + (a1 - a0) * Math.min(v / max, 1), arc = (x: number, y: number, w: number, col: string) => { g.beginPath(); g.arc(m, m, r, x, y); g.lineWidth = w; g.strokeStyle = col; g.stroke(); };
    g.clearRect(0, 0, s, s); const bg = g.createRadialGradient(m, m, m * 0.2, m, m, m); bg.addColorStop(0, 'rgba(12,16,18,.62)'); bg.addColorStop(0.8, 'rgba(12,16,18,.5)'); bg.addColorStop(1, 'rgba(12,16,18,0)'); g.fillStyle = bg; g.fillRect(0, 0, s, s);
    arc(a0, a1, 9 * d, 'rgba(245,247,243,.2)'); arc(at(red * 0.93), a1, 9 * d, 'rgba(255,74,50,.55)'); arc(a0, at(rpm), 9 * d, rpm > red * 0.93 ? '#ff4a32' : '#f5f7f3');
    g.fillStyle = '#f5f7f3'; g.font = `700 ${12.5 * d}px Overpass, Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i <= max / 1000; i++) { const a = at(i * 1000), q = r - 19 * d; g.fillText(String(i), m + Math.cos(a) * q, m + Math.sin(a) * q); }
  }
}
export const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
