import { PLOTS, RIVER } from '../world/cityPlan';
import type { WorldManager } from '../world/WorldManager';

export interface MapMarker { x: number; z: number; color: string; shape: 'dot' | 'ring' | 'diamond' | 'square' | 'fuel' | 'target'; label?: string; edge?: boolean }
const X0 = -760, Z0 = -560, W = 1720, H = 1130, K = 1.5;
const ink = { land: '#dfe3d3', city: '#e9e7de', block: '#cfccc2', water: '#8fc1d1', park: '#b4d29b', road: '#ffffff', edge: '#a9a89f', hwy: '#f2b84b', hwyEdge: '#b88424' };

/** One pre-drawn city plan, shown rotated in the HUD and flat on the full-screen map. */
export class Minimap {
  private readonly plan: HTMLCanvasElement;
  route: { x: number; z: number }[] = [];
  view = { x: 40, z: 0, k: 1 };

  constructor(world: WorldManager) {
    const c = (this.plan = document.createElement('canvas')); c.width = W * K; c.height = H * K;
    const g = c.getContext('2d')!; g.scale(K, K); g.translate(-X0, -Z0);
    g.fillStyle = ink.land; g.fillRect(X0, Z0, W, H);
    g.fillStyle = ink.water; g.fillRect(RIVER.x - RIVER.half, Z0, RIVER.half * 2, H); g.fillRect(X0, 470, W, 200);
    g.fillStyle = '#ead9b4'; g.fillRect(X0, 448, W, 24); g.fillStyle = ink.water; g.fillRect(RIVER.x - RIVER.half, 440, RIVER.half * 2, 60);
    g.fillStyle = ink.city; g.fillRect(-200, -230, 540, 490);
    for (const r of world.city.taken) { g.save(); g.translate(r.x, r.z); g.rotate(-r.rot); g.fillStyle = ink.block; g.fillRect(-r.hw, -r.hd, r.hw * 2, r.hd * 2); g.restore(); }
    for (const p of PLOTS) { g.save(); g.translate(p.x, p.z); g.rotate(-p.rot); g.fillStyle = p.kind === 'park' ? ink.park : p.kind === 'parking' ? '#c3cfdd' : p.kind === 'petrol' ? '#efc3ab' : '#ded5c0'; g.fillRect(-p.w / 2, -p.d / 2, p.w, p.d); g.restore(); }
    g.fillStyle = ink.water; g.beginPath(); g.ellipse(-141, 49, 19, 13, 0, 0, 7); g.fill();
    g.lineCap = g.lineJoin = 'round';
    const edges = [...world.roads.edges].sort((a, b) => a.spec.half - b.spec.half);
    for (const pass of [0, 1]) for (const e of edges) {
      const h = e.def.type === 'highway'; g.beginPath(); e.stations.forEach((s, i) => (i ? g.lineTo(s.x, s.z) : g.moveTo(s.x, s.z)));
      g.lineWidth = Math.max(e.spec.half * 2, 11) + (pass ? 0 : 5); g.strokeStyle = pass ? (h ? ink.hwy : ink.road) : h ? ink.hwyEdge : ink.edge; g.stroke();
    }
    for (const n of world.roads.nodes.values()) if (n.kind === 'roundabout') { g.beginPath(); g.arc(n.x, n.z, n.radius, 0, 7); g.fillStyle = ink.road; g.fill(); g.beginPath(); g.arc(n.x, n.z, n.island, 0, 7); g.fillStyle = ink.park; g.fill(); }
  }

  private marker(g: CanvasRenderingContext2D, m: MapMarker, x: number, y: number, s: number) {
    g.fillStyle = m.color; g.strokeStyle = '#14181a'; g.lineWidth = 2 * s; g.beginPath();
    if (m.shape === 'diamond') { g.moveTo(x, y - 7 * s); g.lineTo(x + 6 * s, y); g.lineTo(x, y + 7 * s); g.lineTo(x - 6 * s, y); g.closePath(); }
    else if (m.shape === 'square' || m.shape === 'fuel') g.rect(x - 7 * s, y - 7 * s, 14 * s, 14 * s);
    else g.arc(x, y, (m.shape === 'target' ? 9 : m.shape === 'ring' ? 7 : 4) * s, 0, 7);
    g.fill(); g.stroke();
    if (m.shape === 'target') { g.beginPath(); g.fillStyle = '#fff'; g.arc(x, y, 3.4 * s, 0, 7); g.fill(); }
    if (m.shape === 'fuel' || m.shape === 'square') { g.fillStyle = '#14181a'; g.font = `900 ${11 * s}px Overpass, Arial`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.shape === 'fuel' ? 'F' : 'G', x, y + s); }
  }
  private line(g: CanvasRenderingContext2D, width: number) {
    if (this.route.length < 2) return;
    g.beginPath(); this.route.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z))); g.lineWidth = width; g.strokeStyle = '#7b2ff0'; g.lineJoin = g.lineCap = 'round'; g.stroke();
  }
  private arrow(g: CanvasRenderingContext2D, x: number, y: number, a: number, s: number) { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, -10 * s); g.lineTo(7.5 * s, 8 * s); g.lineTo(0, 4 * s); g.lineTo(-7.5 * s, 8 * s); g.closePath(); g.fillStyle = '#ff5a36'; g.strokeStyle = '#fff'; g.lineWidth = 2.4 * s; g.stroke(); g.fill(); g.restore(); }

  /** Heading-up view around the player. */
  draw(c: HTMLCanvasElement, x: number, z: number, heading: number, speed: number, markers: readonly MapMarker[], night: number) {
    const d = Math.min(devicePixelRatio, 2), w = c.clientWidth * d, h = c.clientHeight * d;
    if (c.width !== Math.round(w)) { c.width = Math.round(w); c.height = Math.round(h); }
    const g = c.getContext('2d')!, k = (0.98 - Math.min(speed, 50) * 0.0085) * d, cy = h * 0.62, rot = heading - Math.PI;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = ink.land; g.fillRect(0, 0, w, h);
    g.save(); g.translate(w / 2, cy); g.rotate(rot); g.scale(k, k); g.translate(-x, -z); g.drawImage(this.plan, X0, Z0, W, H); this.line(g, 7 / k * d); g.restore();
    if (night > 0.05) { g.fillStyle = `rgba(14,24,38,${night * 0.42})`; g.fillRect(0, 0, w, h); }
    const co = Math.cos(rot), si = Math.sin(rot);
    for (const m of markers) {
      const dx = (m.x - x) * k, dz = (m.z - z) * k; let px = w / 2 + dx * co - dz * si, py = cy + dx * si + dz * co; const pad = 11 * d;
      if (px < pad || px > w - pad || py < pad || py > h - pad) { if (!m.edge) continue; px = Math.min(Math.max(px, pad), w - pad); py = Math.min(Math.max(py, pad), h - pad); }
      this.marker(g, m, px, py, d * 0.9);
    }
    this.arrow(g, w / 2, cy, 0, d);
    const nx = Math.sin(rot), ny = -Math.cos(rot), r = Math.min((w / 2 - 13 * d) / Math.max(Math.abs(nx), 0.01), ((ny < 0 ? cy : h - cy) - 13 * d) / Math.max(Math.abs(ny), 0.01));
    g.fillStyle = '#14181a'; g.beginPath(); g.arc(w / 2 + nx * r, cy + ny * r, 10 * d, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = `900 ${12 * d}px Overpass, Arial`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', w / 2 + nx * r, cy + ny * r + d);
  }

  /** North-up full map. */
  drawFull(c: HTMLCanvasElement, x: number, z: number, heading: number, markers: readonly MapMarker[]) {
    const d = Math.min(devicePixelRatio, 2), w = innerWidth * d, h = innerHeight * d; if (c.width !== Math.round(w) || c.height !== Math.round(h)) { c.width = Math.round(w); c.height = Math.round(h); }
    const g = c.getContext('2d')!, k = this.scale() * d; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = ink.land; g.fillRect(0, 0, w, h);
    g.save(); g.translate(w / 2, h / 2); g.scale(k, k); g.translate(-this.view.x, -this.view.z); g.fillStyle = ink.water; g.fillRect(-4000, 470, 9000, 4000); g.drawImage(this.plan, X0, Z0, W, H); this.line(g, (6 * d) / k); g.restore();
    const at = (mx: number, mz: number): [number, number] => [w / 2 + (mx - this.view.x) * k, h / 2 + (mz - this.view.z) * k];
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${17 * d}px Overpass, Arial`;
    for (const [t, tx, tz] of [['Downtown', 130, -80], ['Hillfoot', 75, -180], ['Market Quarter', 60, 215], ['Westfield', -375, 40], ['Ironworks', 580, 90], ['The Quay', 25, 402], ['Hillfoot Tunnel', -280, -420]] as [string, number, number][]) { const [px, py] = at(tx, tz); g.lineWidth = 5 * d; g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeText(t, px, py); g.fillStyle = '#14181a'; g.fillText(t, px, py); }
    for (const m of markers) { const [px, py] = at(m.x, m.z); this.marker(g, m, px, py, d * 1.15); if (m.label && this.view.k > 1.35) { g.font = `600 ${13 * d}px Overpass, Arial`; g.lineWidth = 4 * d; g.strokeStyle = '#fff'; g.strokeText(m.label, px, py + 19 * d); g.fillStyle = '#14181a'; g.fillText(m.label, px, py + 19 * d); } }
    const [px, py] = at(x, z); this.arrow(g, px, py, Math.PI - heading, d * 1.4);
  }
  private scale() { return Math.min(innerWidth / 1500, innerHeight / 960) * this.view.k; }
  toWorld(px: number, py: number) { const k = this.scale(); return { x: this.view.x + (px - innerWidth / 2) / k, z: this.view.z + (py - innerHeight / 2) / k }; }
  pan(dx: number, dy: number) { const k = this.scale(); this.view.x = Math.min(Math.max(this.view.x - dx / k, -600), 800); this.view.z = Math.min(Math.max(this.view.z - dy / k, -480), 480); }
  zoom(f: number) { this.view.k = Math.min(Math.max(this.view.k * f, 0.8), 5); }
}
