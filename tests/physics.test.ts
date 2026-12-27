/** Drives each car on a flat pad and measures the numbers a road tester would. */
import { Physics } from '../src/core/Physics';
import { VehiclePhysics, type DriveInput } from '../src/vehicles/VehiclePhysics';
import { PLAYER_VEHICLES, defaultTuning } from '../src/vehicles/VehicleSpecs';
await Physics.init();
let bad = 0;
const check = (ok: boolean, m: string) => { if (!ok) { bad++; console.log('   FAIL', m); } };
const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, analogue: false };
for (const spec of PLAYER_VEHICLES) {
  const make = (wet = 0) => {
    const p = new Physics();
    p.addBox(0, -1, 0, 3000, 1, 3000, 0, 'road', 0.7);
    p.addBox(0, 2, 60, 30, 2, 1);
    const v = new VehiclePhysics(p, spec, defaultTuning(spec));
    v.wetness = wet;
    v.setPose(500, 0, 0, 0);
    const run = (t: number, i: Partial<DriveInput>, each?: () => boolean | void) => {
      for (let k = 0; k < t * 120; k++) { v.update({ ...idle, ...i }, p.step); p.advance(); v.sync(); if (each?.()) return k / 120; }
      return t;
    };
    return { p, v, run };
  };
  const row: Record<string, string> = {};
  { const { v, run } = make(); run(3, {}); const y = v.position.y - v.comOffset.y;
    row.settle = y.toFixed(3); check(Math.abs(y) < 0.05, 'ride height'); check(Math.hypot(v.velocity.x, v.velocity.z) < 0.02 && v.wheels.every((w) => w.grounded), 'does not rest');
    const x0 = v.position.clone(); run(10, {}); check(v.position.distanceTo(x0) < 0.05, `creeps ${v.position.distanceTo(x0)}`); }
  { const { v, run } = make(); run(1, {}); const t = run(25, { throttle: 1 }, () => v.speed > 27.8); row['0-100'] = t.toFixed(1) + 's'; check(t < 14, '0-100');
    run(40, { throttle: 1 }); row.top = (v.speed * 3.6).toFixed(0); row.gear = String(v.gear); check(Math.abs(v.position.x - 500) < 3, 'tracks straight');
  }
  { const { v, run } = make(); run(1, {}); run(25, { throttle: 1 }, () => v.speed > 27.8); const z = v.position.z; run(12, { brake: 1 }, () => v.speed < 0.3);
    row['100-0'] = (v.position.z - z).toFixed(0) + 'm'; check(v.position.z - z < 62, 'braking');
    run(3, { brake: 1 }); check(v.speed < -3, 'reverse'); row.rev = (v.speed * 3.6).toFixed(0); }
  { const { v, run } = make(1); run(1, {}); run(30, { throttle: 1 }, () => v.speed > 27.8); const z = v.position.z; run(14, { brake: 1 }, () => v.speed < 0.3); row.wetstop = (v.position.z - z).toFixed(0) + 'm'; }
  { const { v, run } = make(); run(1, {}); let a = 1e9, b = -1e9; run(16, { throttle: 0.12, steer: 1 }, () => { a = Math.min(a, v.position.x); b = Math.max(b, v.position.x); }); row.circle = (b - a).toFixed(1) + 'm'; check(b - a < 16, 'turning circle'); }
  { // Hard cornering at 80 km/h: stays upright, no spin, direction left for +steer.
    const { v, run } = make(); run(1, {}); run(25, { throttle: 1 }, () => v.speed > 22); let maxG = 0, minUp = 1, drift = 0;
    run(4, { steer: 1, throttle: 0.5 }, () => { maxG = Math.max(maxG, Math.abs(v.accelLat) / 9.81); minUp = Math.min(minUp, v.up.y); drift = Math.max(drift, Math.abs(v.driftAngle)); });
    row.latG = maxG.toFixed(2); row.roll = ((Math.acos(minUp) * 180) / Math.PI).toFixed(1); row.slip = ((drift * 180) / Math.PI).toFixed(0); check(minUp > 0.95, 'rolls over'); check(v.position.x > 500, 'left is +x'); check(drift < 0.5, 'spins in grip turn'); }
  { // Handbrake turn rotates the car, then it recovers when released.
    const { v, run } = make(); run(1, {}); run(25, { throttle: 1 }, () => v.speed > 19); let drift = 0;
    run(0.9, { steer: 1, handbrake: true }, () => { drift = Math.max(drift, Math.abs(v.driftAngle)); }); run(2.5, { throttle: 0.6 });
    row.hb = ((drift * 180) / Math.PI).toFixed(0); row.rec = ((Math.abs(v.driftAngle) * 180) / Math.PI).toFixed(0); check(drift > 0.3, 'handbrake drift'); check(Math.abs(v.driftAngle) < 0.2, 'recovers'); check(v.up.y > 0.95, 'upright'); }
  { // Slalom flicks.
    const { v, run } = make(); run(1, {}); run(25, { throttle: 1 }, () => v.speed > 25); let up = 1; for (let i = 0; i < 6; i++) run(0.7, { steer: i % 2 ? 1 : -1, throttle: 0.6 }, () => { up = Math.min(up, v.up.y); }); check(up > 0.93, `slalom ${up}`); }
  { // Wall at speed.
    const { v, run } = make(); v.setPose(0, 0, -60, 0); run(9, { throttle: 1 }); row.wall = v.position.z.toFixed(1); check(v.position.z < 60, 'went through the wall'); run(4, { brake: 1 }); check(v.position.z < 50, 'cannot back out'); }
  console.log(spec.name.padEnd(18), Object.entries(row).map(([k, x]) => `${k} ${x}`).join('  '));
}
console.log(bad ? `${bad} problems` : 'all good');
process.exit(bad ? 1 : 0);
