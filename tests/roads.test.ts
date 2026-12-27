/** Checks the road graph: everything connects and every lane leads somewhere. */
import { RoadSystem } from '../src/world/RoadSystem';
const r = new RoadSystem();
let bad = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { bad++; console.log('FAIL', msg); } };
const seen = new Set([r.nodes.get('C3')!]); const q = [...seen];
while (q.length) for (const a of q.pop()!.arms) for (const n of [a.edge.a, a.edge.b]) if (!seen.has(n)) { seen.add(n); q.push(n); }
for (const n of r.nodes.values()) {
  check(seen.has(n), `${n.id} unreachable`);
  check(n.arms.length > 1 || n.kind === 'end', `${n.id} has ${n.arms.length} arm(s)`);
}
for (const e of r.edges) check(e.length - e.trimA - e.trimB > 20, `${e.def.a}-${e.def.b} usable ${(e.length - e.trimA - e.trimB).toFixed(1)}`);
for (const l of r.lanes) {
  check(l.next.length > 0, `lane ${l.edge.def.a}-${l.edge.def.b} dead end`);
  for (const c of l.next) {
    const p = c.path.pts;
    check(Math.hypot(p[0].x - l.path.at(l.path.length).x, p[0].z - l.path.at(l.path.length).z) < 0.01, 'connector start gap');
    const e = c.to.path.at(0), z = p[p.length - 1];
    check(Math.hypot(z.x - e.x, z.z - e.z) < 0.01, 'connector end gap');
    for (let i = 2; i < p.length; i++) {
      const a = Math.atan2(p[i - 1].x - p[i - 2].x, p[i - 1].z - p[i - 2].z), b = Math.atan2(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
      check(Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) < 0.7, `kink at ${c.node.id} ${c.turn}`);
    }
  }
}
// Traffic circulates: nearly every lane is reachable (a few are only filled by spawning).
const start = r.lanes[0], reach = new Set([start]), s2 = [start];
while (s2.length) for (const c of s2.pop()!.next) if (!reach.has(c.to)) { reach.add(c.to); s2.push(c.to); }
check(reach.size > r.lanes.length * 0.93, `lanes reachable ${reach.size}/${r.lanes.length}`);
const route = r.route(-430, 120, 640, 150);
check(route.length > 20, 'route');
let gap = 0; for (let i = 1; i < route.length; i++) gap = Math.max(gap, Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z));
check(gap < 7, `route gap ${gap}`);
const km = r.edges.reduce((a, e) => a + e.length, 0) / 1000;
console.log(`${r.nodes.size} junctions, ${r.edges.length} roads, ${km.toFixed(1)} km, ${r.lanes.length} lanes, ${bad} problems`);
process.exit(bad ? 1 : 0);
