import * as THREE from 'three';
import { AudioManager } from '../audio/AudioManager';
import { CAMERA_NAMES, CameraController, type CameraTarget } from '../camera/CameraController';
import { DayNightManager } from '../environment/DayNightManager';
import { WEATHER_NAMES, WeatherManager, type Weather } from '../environment/WeatherManager';
import { ActivityManager, type Activity, type Runner } from '../gameplay/ActivityManager';
import { PedestrianManager } from '../pedestrians/PedestrianManager';
import { PlayerCharacter } from '../pedestrians/PlayerCharacter';
import { Effects } from '../render/Effects';
import { QUALITY, Renderer } from '../render/Renderer';
import { TrafficManager, type Obstacle } from '../traffic/TrafficManager';
import { Minimap, type MapMarker } from '../ui/Minimap';
import { UIManager, fmt, type GameActions } from '../ui/UIManager';
import { IDLE_INPUT, VehicleManager } from '../vehicles/VehicleManager';
import type { DriveInput } from '../vehicles/VehiclePhysics';
import { DISTRICT_NAMES, districtAt } from '../world/cityPlan';
import { WORLD_BOUNDS } from '../world/Terrain';
import { WorldManager } from '../world/WorldManager';
import { InputManager, type Action } from './InputManager';
import { Physics } from './Physics';
import { SaveManager, type Settings } from './SaveManager';
import { clamp, damp, wrapAngle } from './math';

type State = 'loading' | 'menu' | 'driving' | 'paused' | 'garage';
const TICK = 1 / 60;

/** Owns every system, runs the fixed-step loop and moves the game between menu, driving, pause and garage. */
export class GameManager implements GameActions {
  state: State = 'loading';
  readonly scene = new THREE.Scene(); readonly camera = new THREE.PerspectiveCamera(58, 1, 0.25, 2600);
  readonly save = new SaveManager(); readonly audio = new AudioManager();
  physics!: Physics; renderer!: Renderer; world!: WorldManager; weather!: WeatherManager; day!: DayNightManager; effects!: Effects;
  vehicles!: VehicleManager; traffic!: TrafficManager; people!: PedestrianManager; walker!: PlayerCharacter; activities!: ActivityManager; cam!: CameraController; input!: InputManager; ui!: UIManager; map!: Minimap;
  /** Render loop switch, used by the automated tests. */
  manual = false;
  private mirrorFrame = 0;
  waypoint: { x: number; z: number } | null = null;
  private acc = 0; private lastTime = 0; private frames = 0; private frameTime = 0; private fps = 60; private slow = 0; private autoScale = 1; private saveTimer = 0; private hudTimer = 0; private routeTimer = 0;
  private tunnel = 0; private garageBack: { x: number; y: number; z: number; heading: number } | null = null; private garageFrom: 'menu' | 'pause' | 'drive' = 'menu'; private garageYaw = 0.7; private menuAngle = 0; private started = false; private flipped = 0; private startMetres = 0; private countTimer = 0;
  private readonly car: Obstacle = { x: 0, z: 0, vx: 0, vz: 0, r: 0.95, half: 2.3, hx: 0, hz: 1, y: 0 }; private readonly me: Obstacle = { x: 0, z: 0, vx: 0, vz: 0, r: 0.4, half: 0.3, hx: 0, hz: 1, y: 0 };
  private readonly target: CameraTarget = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), heading: 0, velocity: new THREE.Vector3(), speed: 0, accelLong: 0, accelLat: 0, eye: new THREE.Vector3(), height: 1.4, length: 4.5, walking: false };
  private readonly v = new THREE.Vector3(); private drive: DriveInput = { ...IDLE_INPUT };

  async start(host: HTMLElement) {
    this.ui = new UIManager(this, { settings: () => this.save.data.settings, weather: () => this.weather.current, time: () => this.day.time, vehicle: () => this.vehicles.spec, tuning: () => this.vehicles.tuning[this.vehicles.spec.id], pad: () => this.input.padName, hasSession: () => !!this.save.data.session, damaged: () => this.vehicles.physics.health < 0.995 || this.vehicles.physics.fuel < this.vehicles.spec.tank * 0.98 });
    const step = async (f: number, label: string) => { this.ui.progress(f, label); await new Promise((r) => setTimeout(r, 16)); };
    await step(0.02, 'Starting the physics engine');
    await Physics.init(); this.physics = new Physics();
    this.renderer = new Renderer(host, this.scene, this.camera);
    this.world = new WorldManager(this.scene, this.physics); await this.world.build(step);
    this.weather = new WeatherManager(this.scene); this.day = new DayNightManager(this.scene, this.renderer.gl, this.weather); this.effects = new Effects(this.scene);
    this.renderer.overlays.push(this.day.sky.mesh, this.weather.mesh, this.effects.particles);
    this.vehicles = new VehicleManager(this.scene, this.physics, this.world.roads, this.effects); Object.assign(this.vehicles.tuning, this.save.data.tuning);
    await step(0.88, 'Letting the traffic out');
    this.traffic = new TrafficManager(this.world.roads, this.world.signals, this.physics, this.scene); this.people = new PedestrianManager(this.world.roads, this.world.signals, this.scene); this.walker = new PlayerCharacter(this.physics);
    this.activities = new ActivityManager(this.world.roads, this.world.city, this.save.data, this.scene); this.map = new Minimap(this.world);
    this.input = new InputManager(this.renderer.gl.domElement); this.cam = new CameraController(this.camera, this.physics, this.world.height);
    this.vehicles.select(this.save.data.vehicle, this.home()); this.audio.setEngine(this.vehicles.spec.cylinders);
    this.wire(); this.applySettings();
    this.traffic.populate(20, 0); this.people.populate(20, 0);
    await step(0.96, 'Warming up');
    this.enterMenu(); this.frame(TICK);
    this.ui.loaded();
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { void this.audio.start().then(() => this.audio.setMuted(this.state !== 'driving')); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (this.state === 'driving') this.pause(); this.audio.setMuted(true); this.store(); } });
    addEventListener('beforeunload', () => this.store());
    if (!this.manual) this.renderer.gl.setAnimationLoop((t) => { const dt = Math.min((t - this.lastTime) / 1000, 0.1); this.lastTime = t; if (dt > 0) this.frame(dt); });
  }

  private wire() {
    const a = this.activities, u = this.ui, s = this.audio;
    this.vehicles.onImpact = (i) => { s.crash(i.strength); if (a.current) a.hits++; };
    this.vehicles.onTouch = (other, dv) => { this.traffic.hit(other, dv / 7); };
    this.traffic.onHonk = (p) => s.honk(0.06, clamp((p.x - this.target.pos.x) / 20, -0.8, 0.8), 0.45);
    a.onToken = (n, t) => { s.pickup(); u.toast('Kite found', `${n} of ${t}`, 2.2); this.store(); };
    a.onScenic = (p, n, t) => { s.success(); u.toast(p.name, `Place discovered, ${n} of ${t}`, 3.6); this.store(); };
    a.onGate = () => { s.ui(); this.routeTimer = 0; }; a.onCount = (n) => { s.beep(n === 0); u.count(n); this.countTimer = n === 0 ? 0.8 : 1.4; };
    a.onFinish = (r) => { if (r.medal) s.success(); else s.fail(); this.store(); this.map.route = []; this.state = 'paused'; u.result(r); };
    a.onFail = (w) => { s.fail(); u.toast(w, 'Drive back to the marker to try again', 4); };
  }
  /** On the garage forecourt, nose towards the street. */
  private home() { const g = this.world.city.garage; return { x: g.x, y: 0.17, z: g.z, heading: g.rot }; }

  // Menu actions -------------------------------------------------------------------------------------------------------
  play() {
    const s = this.save.data.session;
    if (!s) { this.free({ time: 9.5, weather: 'sunny', vehicle: this.save.data.vehicle }); return; }
    this.day.time = s.time; this.weather.set(s.weather, true); this.begin(s); this.vehicles.physics.fuel = clamp(s.fuel, 0, this.vehicles.spec.tank);
  }
  free(o: { time: number; weather: Weather; vehicle: string }) {
    if (o.vehicle !== this.vehicles.spec.id) this.pickVehicle(o.vehicle);
    this.day.time = o.time; this.weather.set(o.weather, true); this.vehicles.repair(); this.world.loose.restoreAll();
    this.begin(this.home()); this.vehicles.physics.fuel = this.vehicles.spec.tank;
    this.ui.toast('Kestrel Bay', 'Turn left or right out of the garage. Press M for the map.', 5);
  }
  private begin(p: { x: number; y: number; z: number; heading: number }) {
    this.walker.remove(); this.vehicles.physics.engineOn = true; this.vehicles.place(p); this.activities.quit(); this.setWaypoint(null); this.effects.clearSkids();
    this.traffic.populate(p.x, p.z); this.people.populate(p.x, p.z);
    this.vehicles.headlights = this.day.time < 6.4 || this.day.time > 17.9; this.cam.setMode('chase'); this.startMetres = this.vehicles.physics.odometer; this.started = true; this.resume();
  }
  resume() { this.state = 'driving'; this.ui.show('none'); this.ui.hudVisible(true); this.input.enabled = true; this.audio.setMuted(false); }
  private pause() { if (this.state !== 'driving') return; this.state = 'paused'; this.ui.show('pause'); this.ui.count(null); this.audio.setMuted(true); this.store(); }
  restart() {
    const a = this.activities.current;
    if (a) { this.startActivity(a); this.resume(); } else { this.vehicles.repair(); this.world.loose.restoreAll(); this.begin(this.home()); this.vehicles.physics.fuel = this.vehicles.spec.tank; }
  }
  toMenu() { this.store(); this.enterMenu(); }
  private enterMenu() {
    this.state = 'menu'; this.activities.quit(); this.map.route = []; this.waypoint = null; if (this.walker.active) this.enterCar(); this.ui.count(null);
    this.ui.show('menu'); this.ui.hudVisible(false); this.audio.setMuted(true); this.menuAngle = 0; this.input.enabled = false;
  }
  openGarage() {
    this.garageFrom = this.state === 'menu' ? 'menu' : this.state === 'paused' ? 'pause' : 'drive';
    if (this.walker.active) this.enterCar(); this.activities.quit();
    const p = this.vehicles.physics; this.garageBack = { x: p.position.x, y: p.position.y - p.comOffset.y, z: p.position.z, heading: p.heading };
    this.vehicles.place(this.home()); this.settle(); this.state = 'garage'; this.garageYaw = 0.75; this.ui.show('garage'); this.ui.hudVisible(false); this.audio.setMuted(true);
  }
  closeGarage() {
    this.store();
    if (this.garageFrom === 'menu') { this.enterMenu(); return; }
    if (this.garageFrom === 'pause' && this.garageBack) this.vehicles.place(this.garageBack);
    this.cam.cut(); this.resume();
  }
  /** Let the suspension find its height before the car is shown. */
  private settle() { for (let i = 0; i < 90; i++) { this.vehicles.fixedUpdate(IDLE_INPUT, this.physics.step); this.physics.advance(); this.vehicles.afterStep(); } this.vehicles.beginTick(); this.physics.events.clear(); }
  pickVehicle(id: string) {
    const p = this.vehicles.physics, pose = { x: p.position.x, y: p.position.y - p.comOffset.y, z: p.position.z, heading: p.heading };
    this.vehicles.select(id, this.state === 'garage' ? this.home() : pose); this.save.data.vehicle = id; this.applySettings(); this.audio.setEngine(this.vehicles.spec.cylinders); if (this.state === 'garage') this.settle();
  }
  tune(t: Partial<import('../vehicles/VehicleSpecs').Tuning>) { Object.assign(this.vehicles.tuning[this.vehicles.spec.id], t); this.vehicles.retune(); if (this.state === 'garage') this.settle(); }
  repair() { this.vehicles.repair(); this.vehicles.physics.fuel = this.vehicles.spec.tank; this.audio.ui(); }
  setting(change: (s: Settings) => void) { const before = JSON.stringify(this.save.data.settings); change(this.save.data.settings); if (before !== JSON.stringify(this.save.data.settings)) { this.autoScale = 1; this.applySettings(); this.save.write(); } }
  setWeather(w: Weather) { this.weather.set(w); }
  setTime(h: number) { this.day.time = h; }
  eraseProgress() { this.save.clearProgress(); this.activities.resetProgress(); }
  click() { this.audio.ui(); }
  again(a: Activity) { this.startActivity(a); this.resume(); }

  private applied = '';
  private applySettings() {
    const s = this.save.data.settings, q = QUALITY[s.quality], key = `${s.quality}|${s.resolution}|${this.autoScale}`;
    if (key !== this.applied) { this.applied = key; this.renderer.configure(q, s.resolution * this.autoScale); this.day.setShadows(q.shadow, q.shadowRange); }
    this.traffic.population = Math.round(q.traffic * s.traffic); this.people.population = Math.round(q.pedestrians * s.pedestrians);
    Object.assign(this.vehicles, { manual: s.manual, assist: s.assist, damageOn: s.damage }); if (!s.damage) this.vehicles.repair();
    this.cam.baseFov = s.fov; this.cam.distance = s.cameraDistance; this.cam.motion = s.cameraMotion; this.day.dayLength = s.dayLength; this.audio.levels = s.audio;
  }
  private store() {
    if (!this.vehicles) return;
    const d = this.save.data, p = this.vehicles.physics; d.tuning = this.vehicles.tuning; d.settings.cameraDistance = this.cam.distance;
    if (this.state !== 'menu' && this.state !== 'garage' && this.started) { d.session = { x: p.position.x, y: Math.max(0, p.position.y - p.comOffset.y), z: p.position.z, heading: p.heading, time: this.day.time, weather: this.weather.current, fuel: p.fuel }; d.progress.metres += p.odometer - this.startMetres; this.startMetres = p.odometer; }
    this.save.write();
  }

  // Map ----------------------------------------------------------------------------------------------------------------
  private openMap() { this.state = 'paused'; this.audio.setMuted(true); this.map.view = { x: innerWidth > 800 ? 220 : 60, z: 0, k: 1 }; this.ui.show('map'); this.ui.hudVisible(false); this.refreshMap(); }
  private refreshMap() { const p = this.save.data.progress; this.ui.drawMapList(this.activities, p.best, p.medals, [p.scenic.length, this.world.city.scenic.length], p.tokens.length); }
  closeMap() { this.resume(); }
  mapClick(x: number, y: number) { this.setWaypoint(x < 0 ? null : this.map.toWorld(x, y)); }
  mapDrag(dx: number, dy: number) { this.map.pan(dx, dy); }
  mapZoom(f: number) { this.map.zoom(f); }
  routeTo(a: Activity) { this.setWaypoint(a.start); }
  private setWaypoint(p: { x: number; z: number } | null) { this.waypoint = p ? { x: p.x, z: p.z } : null; this.routeTimer = 0; this.updateRoute(0); }
  private updateRoute(dt: number) {
    if ((this.routeTimer -= dt) > 0) return;
    this.routeTimer = 0.7; const goal = this.activities.target ?? this.waypoint, p = this.target.pos;
    if (this.waypoint && !this.activities.current && Math.hypot(this.waypoint.x - p.x, this.waypoint.z - p.z) < 16) { this.waypoint = null; this.map.route = []; return; }
    this.map.route = goal ? this.world.roads.route(p.x, p.z, goal.x, goal.z) : [];
  }
  private markers(full: boolean): MapMarker[] {
    const c = this.world.city, a = this.activities, out: MapMarker[] = [], col = { parking: '#4aa3ff', checkpoint: '#3ddc97', sprint: '#ff5a36' };
    if (!a.current) for (const k of a.list) out.push({ x: k.start.x, z: k.start.z, color: col[k.kind], shape: 'ring', label: full ? k.name : undefined });
    const pumps = new Set<string>(); for (const f of c.fuel) if (!pumps.has(f.name)) { pumps.add(f.name); out.push({ x: f.x, z: f.z, color: '#ffd9a0', shape: 'fuel' }); }
    out.push({ x: c.garage.x, z: c.garage.z, color: '#ffffff', shape: 'square', label: full ? 'Garage' : undefined });
    for (const p of c.scenic) if (this.save.data.progress.scenic.includes(p.name)) out.push({ x: p.x, z: p.z, color: '#c8a2ff', shape: 'dot', label: full ? p.name : undefined });
    if (!full) for (const t of a.tokens) if (!t.taken && Math.hypot(t.x - this.target.pos.x, t.z - this.target.pos.z) < 110) out.push({ x: t.x, z: t.z, color: '#ffb347', shape: 'diamond' });
    if (this.walker.active) out.push({ x: this.vehicles.pos.x, z: this.vehicles.pos.z, color: '#14181a', shape: 'square', edge: true });
    const goal = a.target ?? this.waypoint; if (goal) out.push({ x: goal.x, z: goal.z, color: '#7b2ff0', shape: 'target', edge: true });
    return out;
  }

  // Driving actions ----------------------------------------------------------------------------------------------------
  private startActivity(a: Activity) {
    if (this.walker.active) this.enterCar();
    const y = this.world.roads.nearest(a.start.x, a.start.z)!.edge.at(0).y; this.vehicles.place({ ...a.start, y }); this.cam.cut(); this.setWaypoint(null); this.activities.begin(a); this.routeTimer = 0;
    if (a.kind === 'parking') this.ui.toast(a.name, 'Stop inside the marked bay', 3);
  }
  private toggleVehicle() {
    const p = this.vehicles.physics, w = this.walker;
    if (w.active) { if (Math.hypot(w.pose.x - p.position.x, w.pose.z - p.position.z) < 4.2) this.enterCar(); else this.ui.toast('Too far away', 'Walk up to your car first', 1.8); return; }
    if (Math.abs(p.speed) > 2.5) { this.ui.toast('Stop first', 'Slow down before getting out', 1.8); return; }
    if (this.activities.current) { this.ui.toast('Challenge running', 'Finish or quit it first', 2); return; }
    // Prefer the driver's side, then the other side, then behind.
    const off = p.spec.body.width / 2 + 0.62, h = p.heading;
    for (const [sx, sz] of [[off, 0.2], [-off, 0.2], [0, -p.spec.body.length / 2 - 0.8]]) {
      const x = p.position.x + Math.cos(h) * sx + Math.sin(h) * sz, z = p.position.z - Math.sin(h) * sx + Math.cos(h) * sz, l = Math.hypot(sx, sz);
      this.v.set(x - p.position.x, 0, z - p.position.z).normalize();
      if (this.physics.cast(p.position.x, p.position.y + 0.4, p.position.z, this.v.x, 0, this.v.z, l + 0.45, 2, { distance: 0, nx: 0, ny: 0, nz: 0, surface: 'road', collider: 0 })) continue;
      w.spawn(x, Math.max(this.world.height(x, z), p.position.y - p.comOffset.y) + 0.12, z, h); p.engineOn = false; this.vehicles.signal = null; this.audio.door(); this.cam.cut(); return;
    }
    this.ui.toast('No room', 'Both doors are blocked', 1.8);
  }
  private enterCar() { this.walker.remove(); this.vehicles.physics.engineOn = true; this.audio.door(); this.cam.cut(); }

  private handle(a: Action) {
    if (this.state !== 'driving') {
      if (a === 'pause' || (a === 'map' && this.ui.screen === 'map')) this.ui.back();
      else if (this.input.padName) { if (a === 'reset') this.ui.padMove(1); else if (a === 'lights') this.ui.padMove(-1); else if (a === 'interact') this.ui.back(); }
      return;
    }
    const c = this.vehicles, u = this.ui, onFoot = this.walker.active;
    switch (a) {
      case 'pause': this.pause(); break;
      case 'camera': if (!onFoot) { this.cam.cycle(); u.toast('', CAMERA_NAMES[this.cam.mode], 1.2); } break;
      case 'vehicle': this.toggleVehicle(); break;
      case 'lights': c.headlights = !c.headlights; this.audio.ui(); break;
      case 'reset': if (!onFoot) this.reset('Back on the road'); break;
      case 'map': this.openMap(); break;
      case 'time': this.day.nextPart(); u.toast(this.day.part, this.day.clock, 1.6); break;
      case 'weather': this.weather.next(); u.toast(WEATHER_NAMES[this.weather.current], 'Weather changing', 1.8); break;
      case 'gearUp': if (c.manual) c.physics.shift(1); break;
      case 'gearDown': if (c.manual) c.physics.shift(-1); break;
      case 'signalLeft': c.toggleSignal('left'); break;
      case 'signalRight': c.toggleSignal('right'); break;
      case 'hazard': c.toggleSignal('hazard'); break;
      case 'photo': u.hudHidden = !u.hudHidden; u.hudVisible(true); break;
      case 'interact': this.interact(); break;
    }
  }
  private reset(msg: string) { this.vehicles.resetToRoad(); this.cam.cut(); this.flipped = 0; if (msg) this.ui.toast('', msg, 1.5); }
  private pumpNear() { const p = this.vehicles.physics; return !this.walker.active && Math.abs(p.speed) < 1.2 && this.world.city.fuel.some((f) => Math.hypot(f.x - p.position.x, f.z - p.position.z) < f.r); }
  private garageNear() { const p = this.vehicles.physics, g = this.world.city.garage; return !this.walker.active && Math.abs(p.speed) < 3 && Math.hypot(g.x - p.position.x, g.z - p.position.z) < g.r; }
  private interact() {
    if (this.activities.current) { this.activities.quit(); this.ui.count(null); this.map.route = []; this.ui.toast('Challenge ended', 'Back to free driving', 2); return; }
    const a = this.activities.near(this.runner());
    if (a) this.startActivity(a); else if (this.garageNear()) this.openGarage();
  }
  private runner(): Runner {
    const w = this.walker, p = this.vehicles.physics, on = w.active, b = p.spec.body;
    // Parking and checkpoints use the middle of the car, not its centre of mass.
    const o = on ? 0 : this.vehicles.visual.chassis.position.z;
    return { x: on ? w.pose.x : p.position.x + p.forward.x * o, y: on ? w.pose.y : p.position.y - p.comOffset.y, z: on ? w.pose.z : p.position.z + p.forward.z * o, heading: on ? w.pose.heading : p.heading, speed: p.speed, length: b.length, width: b.width, handbrake: p.handbrake, walking: on };
  }

  // Simulation ---------------------------------------------------------------------------------------------------------
  private tick() {
    const p = this.vehicles.physics, w = this.walker, live = this.state === 'driving', i = this.input;
    this.traffic.hazards = [this.car, ...(w.active ? [this.me] : []), ...this.people.onRoad()];
    const o = this.car, b = p.spec.body, z = this.vehicles.visual.chassis.position.z; o.x = p.position.x + p.forward.x * z; o.z = p.position.z + p.forward.z * z; o.y = p.position.y - 0.5; o.vx = p.velocity.x; o.vz = p.velocity.z; o.hx = Math.sin(p.heading); o.hz = Math.cos(p.heading); o.half = b.length / 2; o.r = b.width / 2;
    this.me.x = w.pose.x; this.me.z = w.pose.z; this.me.y = w.pose.y;
    this.traffic.fixedUpdate(TICK);
    if (live && !w.active && !this.activities.locked) Object.assign(this.drive, { throttle: i.throttle, brake: i.brake, steer: i.steer, handbrake: i.handbrake, analogue: i.analogue });
    else Object.assign(this.drive, IDLE_INPUT, this.activities.locked ? { throttle: 0 } : {});
    if (w.active) w.fixedUpdate(TICK, live ? i.moveX : 0, live ? i.moveY : 0, i.run, this.cam.viewYaw);
    this.vehicles.beginTick();
    for (let k = 0; k < 2; k++) {
      this.vehicles.fixedUpdate(this.drive, this.physics.step); this.physics.advance(); this.vehicles.afterStep();
      this.physics.events.drainContactForceEvents((e) => { this.vehicles.contact(e.collider1(), e.collider2(), e.totalForceMagnitude()); });
    }
    w.afterStep();
  }

  /** Advance the simulation and present one frame. */
  frame(dt: number, draw = true) {
    for (const a of this.input.poll()) this.handle(a);
    if (this.ui.screen !== 'none' && this.input.handbrake && this.input.padName && !this.padDown) this.ui.padPress(); this.padDown = this.input.handbrake;
    const running = this.state === 'driving' || this.state === 'menu';
    if (running) { this.acc += dt; let n = 0; while (this.acc >= TICK && n++ < 7) { this.acc -= TICK; this.tick(); } if (n >= 7) this.acc = 0; }
    this.present(running ? dt : 0, dt);
    if (draw && this.state === 'driving' && this.cam.mode === 'cockpit' && !this.walker.active && this.mirrorFrame++ % 2 === 0) {
      const c = this.vehicles, b = c.spec.body; this.v.set(0, b.height - 0.17, -b.length * 0.1).add(c.visual.chassis.position).applyQuaternion(c.quat).add(c.pos);
      this.renderer.drawRearView(this.v, new THREE.Vector3(0, b.height - 0.9, -14).add(c.visual.chassis.position).applyQuaternion(c.quat).add(c.pos), c.visual.root, this.day.sky.mesh);
    }
    if (draw) this.renderer.render(this.day.night, clamp(1 - Math.abs(this.day.dir.y - 0.12) * 4, 0, 1) * (1 - this.weather.grey), this.day.sky.mesh);
    this.measure(dt);
  }
  private padDown = false;

  private present(sim: number, dt: number) {
    const c = this.vehicles, p = c.physics, w = this.walker, t = this.target, alpha = this.acc / TICK;
    c.update(sim, this.state === 'garage' ? 1 : alpha, this.weather.wet * (1 - this.tunnel)); if (sim) this.guard(sim);
    t.walking = w.active; t.heading = w.active ? w.pose.heading : p.heading;
    if (w.active) { t.pos.copy(w.centre); t.velocity.copy(w.velocity); t.speed = 0; t.height = 1.8; }
    else { t.pos.copy(c.pos); t.quat.copy(c.quat); t.velocity.copy(p.velocity); t.speed = p.speed; t.accelLong = p.accelLong; t.accelLat = p.accelLat; t.height = p.spec.body.height; t.length = p.spec.body.length; t.eye.copy(c.visual.interior.eye).add(c.visual.chassis.position); }
    if (this.state === 'menu') this.menuCamera(dt); else if (this.state === 'garage') this.garageCamera(dt); else if (this.state === 'driving') this.cam.update(t, this.input, dt);
    this.camera.updateMatrixWorld();
    const eye = this.camera.position, inside = this.state === 'driving' && !w.active && this.cam.mode === 'cockpit', focus = this.state === 'menu' ? eye : t.pos;
    c.visual.setCockpit(inside);
    this.tunnel += ((this.world.roads.inTunnel(t.pos.x, t.pos.z) && this.state !== 'menu' ? 1 : 0) - this.tunnel) * damp(5, dt);
    const detail = this.renderer.preset.detail;
    this.weather.update(sim, eye, t.velocity, this.day.night, this.tunnel); this.day.update(sim, focus, this.tunnel); this.world.update(sim, eye, this.day.night, detail); this.effects.light.value = 1 - this.day.night * 0.8; this.effects.update(sim, this.weather.wind);
    if (sim) { this.traffic.update(sim, this.camera, focus, this.day.night, this.acc); this.people.update(sim, this.camera, focus, w.active ? null : this.car, this.traffic.cars); }
    this.people.draw(this.camera, w.active ? { pose: w.pose, look: w.look } : null, detail);
    if (this.state === 'driving') this.gameplay(dt);
    if (this.ui.screen === 'map') this.map.drawFull(this.ui.map, t.pos.x, t.pos.z, t.heading, this.markers(true));
    this.ui.tick(dt); this.sound(dt, inside);
  }

  /** Keeps the player in the world: river, map edge, and cars left on their roof. */
  private guard(dt: number) {
    const p = this.vehicles.physics, q = p.position;
    if (this.walker.active) { const w = this.walker.pose; if (w.y < -2 || !(w.x > WORLD_BOUNDS.x0 && w.x < WORLD_BOUNDS.x1 && w.z > WORLD_BOUNDS.z0)) { this.enterCar(); this.ui.toast('', 'Back at your car', 2); } }
    if (q.y < -2.2) { this.audio.splash(); this.reset('Pulled out of the water'); }
    else if (!(q.x > WORLD_BOUNDS.x0 && q.x < WORLD_BOUNDS.x1 && q.z > WORLD_BOUNDS.z0 && q.z < WORLD_BOUNDS.z1) || Number.isNaN(q.x)) this.reset('Back on the road');
    this.flipped = p.stuckTime > 0 ? this.flipped + dt : 0;
    if (this.flipped > 2.6) this.reset('Back on your wheels');
  }

  private menuCamera(dt: number) {
    this.menuAngle += dt * 0.035; const a = this.menuAngle + 0.5, cx = 90, cz = 30;
    this.camera.position.set(cx + Math.sin(a) * 330, 96 + Math.sin(a * 1.7) * 26, cz + Math.cos(a) * 330); this.camera.lookAt(cx - Math.cos(a) * 60, 22, cz + Math.sin(a) * 60); this.camera.near = 1; this.camera.fov = 44; this.camera.updateProjectionMatrix();
  }
  private garageCamera(dt: number) {
    const i = this.input, c = this.vehicles; this.garageYaw += i.looking ? -i.lookX * 0.007 : dt * 0.11; i.lookX = i.lookY = i.zoom = 0;
    const a = c.physics.heading + this.garageYaw, L = c.spec.body.length, r = L * 1.42 + 1.2; this.camera.near = 0.2; this.camera.fov = 40;
    const side = innerWidth > 900 ? 0.62 : 0, px = c.pos.x - Math.cos(a) * -side, pz = c.pos.z - Math.sin(a) * side;
    this.camera.position.set(px + Math.sin(a) * r, 1.55, pz + Math.cos(a) * r); this.camera.lookAt(px, 0.72, pz); this.camera.updateProjectionMatrix();
  }

  private gameplay(dt: number) {
    const a = this.activities, r = this.runner(), u = this.ui, c = this.vehicles, p = c.physics, w = this.walker;
    a.update(dt, r); if (this.state !== 'driving') return;
    if (this.countTimer > 0 && (this.countTimer -= dt) <= 0) u.count(null);
    this.updateRoute(dt); if ((this.saveTimer += dt) > 20) { this.saveTimer = 0; this.store(); }
    // Refuelling happens on its own while parked at a pump.
    const pump = this.pumpNear() && p.fuel < p.spec.tank - 0.05; if (pump) p.fuel = Math.min(p.spec.tank, p.fuel + dt * 7);
    const near = a.near(r);
    if (a.current) u.prompt('G', 'Quit challenge'); else if (near) u.prompt('G', `Start ${near.name}`); else if (pump) u.prompt('...', `Filling up, ${Math.round((p.fuel / p.spec.tank) * 100)}%`); else if (this.garageNear()) u.prompt('G', 'Open the garage'); else if (w.active && Math.hypot(w.pose.x - p.position.x, w.pose.z - p.position.z) < 4.2) u.prompt('E', 'Get in'); else if (p.fuel <= 0 && !w.active) u.prompt('!', 'Out of fuel. The car will limp to a petrol station.'); else u.prompt(null);
    if (a.current) { const k = a.current, fit = k.kind === 'parking' ? a.parkingFit(r) : 0; u.task(k.name, fmt(a.time), k.kind === 'parking' ? [fit ? `${Math.round(fit * 100)}% straight` : 'Get inside the lines'] : [`Checkpoint ${Math.min(a.gate + 1, k.gates.length)} of ${k.gates.length}`, ...(k.times.length ? [a.time < k.times[0] ? `Gold ${fmt(k.times[0])}` : a.time < k.times[1] ? `Silver ${fmt(k.times[1])}` : `Bronze ${fmt(k.times[2])}`] : [`${a.hits} contacts`])]); } else u.task(null);
    const goal = a.target; if (goal) { this.v.copy(this.camera.position); const look = this.camera.getWorldDirection(new THREE.Vector3()); u.arrow(-wrapAngle(Math.atan2(goal.x - r.x, goal.z - r.z) - Math.atan2(look.x, look.z))); } else u.arrow(null);
    if ((this.hudTimer -= dt) > 0) return;
    this.hudTimer = 1 / 30;
    const n = this.world.roads.nearest(r.x, r.z, 1), d = DISTRICT_NAMES[districtAt(r.x, r.z)], street = r.y > 3 && r.z > 300 ? 'Bay Ring Highway' : n && n.dist < n.edge.spec.half + 5 ? n.edge.def.name : d, g = p.gear;
    u.hud({ speed: p.speed, rpm: p.engineOn ? p.rpm : 0, redline: p.spec.drive.redline, gear: g < 0 ? 'R' : g === 0 ? 'N' : c.manual ? `M${g}` : `D${g}`, fuel: p.fuel / p.spec.tank, name: p.spec.name, clock: this.day.clock, part: this.day.part, weather: this.weather.current, heads: c.headlights, left: c.indicatorOn && c.signal !== 'right', right: c.indicatorOn && c.signal !== 'left', handbrake: p.handbrake, damaged: p.health < 0.7, street, walking: w.active }, this.save.data.settings.adaptive && this.autoScale < 1 ? `${Math.round(this.fps)} fps, ${Math.round(this.autoScale * 100)}% resolution` : `${Math.round(this.fps)} fps`);
    this.map.draw(u.mini, r.x, r.z, r.heading, Math.abs(r.speed), this.markers(false), this.day.night);
  }

  private sound(dt: number, inside: boolean) {
    if (!this.audio.running) return;
    const p = this.vehicles.physics, w = this.walker, t = this.target, live = this.state === 'driving', x = t.pos.x, z = t.pos.z, d = districtAt(x, z), look = this.camera.getWorldDirection(this.v);
    const near = p.wheels.reduce((m, k) => Math.max(m, k.grounded ? k.slide : 0), 0), dense = d === 'downtown' ? 1 : d === 'commercial' || d === 'midtown' ? 0.7 : d === 'industrial' ? 0.55 : 0.25;
    this.audio.update({ driving: !w.active, rpm: p.rpm, load: p.throttle * (p.shiftTimer > 0 ? 0.2 : 1), redline: p.spec.drive.redline, engineOn: p.engineOn, speed: w.active ? 0 : p.speed, slide: near, braking: p.braking, grass: p.wheels.some((k) => k.grounded && (k.surface === 'grass' || k.surface === 'sand')), horn: live && this.input.horn && !w.active, indicator: this.vehicles.indicatorOn, inside, rain: this.weather.rain, night: this.day.night, tunnel: this.tunnel, city: dense * (1 - this.tunnel), water: clamp((z - 350) / 90, 0, 1) + clamp(1 - Math.abs(x - 432) / 90, 0, 1) * 0.4, nature: d === 'residential' || d === 'outskirts' ? 1 : d === 'waterfront' ? 0.6 : Math.hypot((x + 145) / 60, (z - 71) / 100) < 1.2 ? 0.9 : 0.12, listener: t.pos, yaw: Math.atan2(look.x, look.z), steps: w.active ? w.pose.gait : 0, traffic: this.traffic.cars }, dt, live);
  }

  /** Frame rate read-out and the adaptive resolution control. */
  private measure(dt: number) {
    this.frames++; this.frameTime += dt; if (this.frameTime < 0.5) return;
    this.fps = this.frames / this.frameTime; this.frames = 0; this.frameTime = 0;
    if (this.manual || !this.save.data.settings.adaptive || this.state !== 'driving') return;
    this.slow = this.fps < 45 ? this.slow + 1 : this.fps > 57 ? Math.min(this.slow, 0) - 0.12 : 0;
    const next = this.slow >= 4 ? Math.max(0.55, this.autoScale - 0.12) : this.slow <= -5 ? Math.min(1, this.autoScale + 0.06) : this.autoScale;
    if (next !== this.autoScale) { this.autoScale = next; this.slow = 0; this.applySettings(); } else if (Math.abs(this.slow) > 5) this.slow = 0;
  }
}
