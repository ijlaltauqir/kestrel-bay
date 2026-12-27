/**
 * The city as data: junctions, roads and reserved plots.
 * x points east, z points south, units are metres. Traffic drives on the right.
 */
export type RoadType = 'highway' | 'avenue' | 'street' | 'narrow' | 'industrial';
export type NodeKind = 'signal' | 'stop' | 'roundabout' | 'end';

export interface RoadSpec {
  /** Kerb-to-centre distance. */
  half: number;
  /** Lane centre offsets, inner lane first. */
  lanes: number[];
  /** Speed limit in m/s. */
  speed: number;
  sidewalk: number;
  parking: boolean;
}
export const ROAD_SPECS: Record<RoadType, RoadSpec> = {
  highway: { half: 11, lanes: [3.1, 6.8], speed: 25, sidewalk: 0, parking: false },
  avenue: { half: 7.5, lanes: [1.9, 5.5], speed: 14, sidewalk: 4, parking: false },
  street: { half: 5.6, lanes: [1.75], speed: 11.5, sidewalk: 3.2, parking: true },
  narrow: { half: 3.6, lanes: [1.8], speed: 9, sidewalk: 2.2, parking: false },
  industrial: { half: 4.8, lanes: [2.3], speed: 12, sidewalk: 2.2, parking: false },
};

export interface NodeDef { id: string; x: number; z: number; kind: NodeKind }
export interface EdgeDef {
  a: string; b: string; type: RoadType; name: string;
  /** Corner points between a and b, rounded with `fillet`. */
  via?: [number, number][];
  fillet?: number;
  /** Dead ends are for the player only. */
  noTraffic?: boolean;
}

const COLS: Record<string, number> = { A: -200, B: -90, C: 20, D: 130, E: 240, F: 340 };
const ROWS: Record<string, number> = { 1: -230, 2: -130, 3: -30, 4: 70, 5: 170, 6: 260 };
const COL_NAMES: Record<string, string> = {
  A: 'Parkside Road', B: 'Mercer Street', C: 'Central Avenue', D: 'Foundry Street', E: 'Lantern Street', F: 'Riverside Drive',
};
const ROW_NAMES: Record<string, string> = {
  1: 'Hillfoot Street', 2: 'Orchard Street', 3: 'Grand Avenue', 4: 'Exchange Street', 5: 'Market Street', 6: 'Harbour Street',
};
export const HIGHWAY_NORTH_Z = -384;
export const HIGHWAY_SOUTH_Z = 352;
export const RIVER = { x: 432, half: 32 };
export const WATER_Y = -2.6;
export const TUNNEL = { x0: -360, x1: -200, z: HIGHWAY_NORTH_Z, half: 16 };
/** Highway deck height over Central Avenue. */
export const OVERPASS = { x: 20, flat: 32, ramp: 130, height: 7 };

const nodes: NodeDef[] = [];
const edges: EdgeDef[] = [];
const signals = new Set(['B2', 'C1', 'C2', 'D2', 'E2', 'B3', 'C3', 'D3', 'E3', 'F3', 'B4', 'C4', 'D4', 'E4', 'B5', 'C5', 'D5', 'E5', 'F5', 'C6', 'A5']);
for (const c of Object.keys(COLS)) {
  for (const r of Object.keys(ROWS)) {
    const id = c + r;
    nodes.push({ id, x: COLS[c], z: ROWS[r], kind: id === 'A3' ? 'roundabout' : signals.has(id) ? 'signal' : 'stop' });
  }
}
const colIds = Object.keys(COLS), rowIds = Object.keys(ROWS);
/** Left out on purpose: they merge blocks into the park, a plaza and larger plots. */
const missing = new Set(['A4B4', 'D1D2', 'E5E6']);
for (const r of rowIds) {
  for (let i = 0; i < colIds.length - 1; i++) {
    const a = colIds[i] + r, b = colIds[i + 1] + r;
    if (missing.has(a + b)) continue;
    const type: RoadType = r === '3' ? 'avenue' : r === '6' && i < 2 ? 'narrow' : 'street';
    edges.push({ a, b, type, name: ROW_NAMES[r] });
  }
}
for (const c of colIds) {
  for (let i = 0; i < rowIds.length - 1; i++) {
    const a = c + rowIds[i], b = c + rowIds[i + 1];
    if (missing.has(a + b)) continue;
    const type: RoadType = c === 'C' ? 'avenue' : c === 'D' && i >= 3 ? 'narrow' : 'street';
    edges.push({ a, b, type, name: COL_NAMES[c] });
  }
}
const add = (id: string, x: number, z: number, kind: NodeKind) => nodes.push({ id, x, z, kind });
// Highway junctions
add('HN', 20, HIGHWAY_NORTH_Z, 'signal');
add('HE', 740, -30, 'signal');
add('HS', 240, HIGHWAY_SOUTH_Z, 'signal');
add('HT', -200, HIGHWAY_SOUTH_Z, 'signal');
add('HW', -540, -30, 'signal');
// Residential west
add('W1', -320, -30, 'stop');
add('W2', -440, -30, 'stop');
add('W3', -320, -190, 'stop');
add('W4', -440, -140, 'stop');
add('W5', -310, 120, 'stop');
add('W6', -440, 130, 'stop');
// Industrial east
add('G2', 520, -150, 'stop');
add('G3', 520, -30, 'signal');
add('G5', 520, 170, 'stop');
add('I2', 640, -150, 'stop');
add('I3', 640, -30, 'roundabout');
add('I5', 640, 170, 'stop');
// Waterfront
add('Q0', 20, 424, 'stop');
add('QW', -120, 424, 'end');
add('QE', 170, 424, 'end');

const road = (a: string, b: string, type: RoadType, name: string, extra: Partial<EdgeDef> = {}) =>
  edges.push({ a, b, type, name, ...extra });
const HWY = 'Bay Ring Highway';
road('HN', 'HE', 'highway', HWY, { via: [[740, HIGHWAY_NORTH_Z]], fillet: 120 });
road('HE', 'HS', 'highway', HWY, { via: [[740, HIGHWAY_SOUTH_Z]], fillet: 120 });
road('HS', 'HT', 'highway', HWY);
road('HT', 'HW', 'highway', HWY, { via: [[-540, HIGHWAY_SOUTH_Z]], fillet: 120 });
road('HW', 'HN', 'highway', HWY, { via: [[-540, HIGHWAY_NORTH_Z]], fillet: 120 });
road('C1', 'HN', 'avenue', 'Central Avenue');
road('A6', 'HT', 'street', 'Parkside Road');
road('E6', 'HS', 'street', 'Lantern Street');
road('C6', 'Q0', 'street', 'Quay Approach', { noTraffic: true });
road('Q0', 'QW', 'street', 'Promenade', { noTraffic: true });
road('Q0', 'QE', 'street', 'Promenade', { noTraffic: true });
// Residential
road('A3', 'W1', 'street', 'Grand Avenue West');
road('W1', 'W2', 'street', 'Grand Avenue West');
road('W2', 'HW', 'street', 'Grand Avenue West');
road('A2', 'W3', 'narrow', 'Alder Lane', { via: [[-262, -130], [-262, -190]], fillet: 24 });
road('W3', 'W1', 'narrow', 'Willow Lane', { via: [[-336, -110]], fillet: 120 });
road('W3', 'W4', 'narrow', 'Hillcrest', { via: [[-440, -210]], fillet: 45 });
road('W4', 'W2', 'narrow', 'Cedar Lane');
road('W1', 'W5', 'narrow', 'Maple Lane', { via: [[-338, 40]], fillet: 120 });
road('W2', 'W6', 'narrow', 'Birch Lane', { via: [[-462, 50]], fillet: 140 });
road('W5', 'W6', 'narrow', 'Rowan Close');
road('W5', 'A5', 'narrow', 'Rowan Close', { via: [[-270, 170]], fillet: 40 });
road('W6', 'A6', 'narrow', 'Southfield Lane', { via: [[-440, 260]], fillet: 60 });
// Industrial
road('F3', 'G3', 'avenue', 'Grand Avenue Bridge');
road('G3', 'I3', 'avenue', 'Grand Avenue East');
road('I3', 'HE', 'avenue', 'Grand Avenue East');
road('F5', 'G5', 'street', 'Ironworks Bridge');
road('G5', 'I5', 'industrial', 'Dockyard Road');
road('G3', 'G5', 'industrial', 'Smelter Road');
road('I3', 'I5', 'industrial', 'Container Road');
road('G2', 'G3', 'industrial', 'Smelter Road');
road('I2', 'I3', 'industrial', 'Container Road');
road('G2', 'I2', 'industrial', 'Gasworks Road');

export const CITY_NODES: readonly NodeDef[] = nodes;
export const CITY_EDGES: readonly EdgeDef[] = edges;

export type District = 'downtown' | 'midtown' | 'commercial' | 'residential' | 'industrial' | 'waterfront' | 'outskirts';
export const DISTRICT_NAMES: Record<District, string> = {
  downtown: 'Downtown', midtown: 'Hillfoot', commercial: 'Market Quarter', residential: 'Westfield',
  industrial: 'Ironworks', waterfront: 'The Quay', outskirts: 'Ring Highway',
};
export function districtAt(x: number, z: number): District {
  if (z > 385 && x > -200 && x < 260) return 'waterfront';
  if (z < -345 || z > 325 || x < -505 || x > 705) return 'outskirts';
  if (x > RIVER.x) return 'industrial';
  if (x < -212) return 'residential';
  if (z > 120) return 'commercial';
  if (x > -90 && z > -130) return 'downtown';
  return 'midtown';
}

/** Plots kept clear of ordinary buildings. rot turns the plot so its front (+z side) faces the road. */
export interface Plot {
  kind: 'park' | 'petrol' | 'parking' | 'garage' | 'plaza' | 'viewpoint' | 'yard';
  name: string; x: number; z: number; w: number; d: number; rot: number;
}
export const PLOTS: readonly Plot[] = [
  { kind: 'park', name: 'Kestrel Park', x: -145, z: 71, w: 91, d: 178, rot: 0 },
  { kind: 'garage', name: 'Your garage', x: -40, z: 147, w: 34, d: 28, rot: 0 },
  { kind: 'plaza', name: 'Exchange Plaza', x: 185, z: 43, w: 70, d: 36, rot: 0 },
  { kind: 'parking', name: 'Market Street car park', x: 73, z: 139, w: 64, d: 44, rot: 0 },
  { kind: 'parking', name: 'Riverside car park', x: 311, z: -94, w: 52, d: 40, rot: Math.PI / 2 },
  { kind: 'parking', name: 'Quay car park', x: 118, z: 398, w: 70, d: 34, rot: 0 },
  { kind: 'petrol', name: 'Meridian Fuel, Harbour Street', x: 190, z: 232, w: 40, d: 38, rot: 0 },
  { kind: 'petrol', name: 'Meridian Fuel, Westfield', x: -245, z: -4, w: 40, d: 34, rot: Math.PI },
  { kind: 'petrol', name: 'Meridian Fuel, Ironworks', x: 582, z: 0, w: 44, d: 36, rot: Math.PI },
];
