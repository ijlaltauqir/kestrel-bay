/** Physical and visual description of every car. Units are SI. */
export type BodyStyle = 'sports' | 'sedan' | 'suv' | 'hatch' | 'van';
export interface BodyShape {
  length: number; width: number; height: number;
  wheelbase: number; track: number; wheelRadius: number; wheelWidth: number;
  /** Fractions of length measured from the nose. */
  hoodEnd: number; roofStart: number; roofEnd: number; tailStart: number;
  /** Heights in metres above ground. */
  clearance: number; noseY: number; beltY: number; tailY: number; cowlY: number;
  /** Roof half width as a share of body half width. */
  tumblehome: number;
  /** Nose and tail plan-view rounding, 0 square to 1 very round. */
  round: number;
}
export interface DriveSpec {
  mass: number;
  /** Centre of mass height above ground. */
  comY: number;
  /** Share of weight on the front axle. */
  frontWeight: number;
  /** Peak torque in Nm and the shape of the curve as [rpm, share]. */
  torque: number; curve: [number, number][];
  idle: number; redline: number;
  gears: number[]; reverse: number; final: number;
  /** Share of drive sent to the front wheels. */
  frontDrive: number;
  brake: number; brakeFront: number; handbrake: number;
  gripFront: number; gripRear: number;
  springHz: number; damping: number; travel: number; antiRoll: number;
  maxSteer: number; dragArea: number; downforce: number;
}
export interface VehicleSpec {
  id: string; name: string; style: BodyStyle; blurb: string;
  body: BodyShape; drive: DriveSpec; cylinders: 4 | 6 | 8; paint: number; tank: number;
}

export const PLAYER_VEHICLES: readonly VehicleSpec[] = [
  {
    id: 'veloce', name: 'Corvid GT', style: 'sports', cylinders: 8, paint: 0x9c0a12, tank: 62,
    blurb: 'Rear-wheel drive V8. Sharp and quick, and it will slide if you ask it to.',
    body: {
      length: 4.52, width: 1.95, height: 1.24, wheelbase: 2.65, track: 1.64, wheelRadius: 0.345, wheelWidth: 0.29,
      hoodEnd: 0.33, roofStart: 0.5, roofEnd: 0.63, tailStart: 0.89, clearance: 0.17, noseY: 0.6, beltY: 0.84, tailY: 0.9, cowlY: 0.86, tumblehome: 0.66, round: 0.62,
    },
    drive: {
      mass: 1440, comY: 0.44, frontWeight: 0.47, torque: 560, idle: 850, redline: 7600,
      curve: [[800, 0.5], [2200, 0.78], [4200, 0.98], [5400, 1], [6800, 0.93], [7600, 0.78], [8200, 0.4]],
      gears: [3.1, 2.12, 1.58, 1.24, 1.0, 0.82], reverse: 3.0, final: 3.55, frontDrive: 0,
      brake: 17500, brakeFront: 0.62, handbrake: 7600, gripFront: 1.24, gripRear: 1.27, springHz: 2.3, damping: 0.42, travel: 0.17, antiRoll: 9500,
      maxSteer: 0.51, dragArea: 0.68, downforce: 0.9,
    },
  },
  {
    id: 'meridian', name: 'Halden Meridian', style: 'sedan', cylinders: 4, paint: 0x27445c, tank: 55,
    blurb: 'Front-wheel drive saloon. Calm, predictable and easy to place in traffic.',
    body: {
      length: 4.78, width: 1.86, height: 1.45, wheelbase: 2.82, track: 1.58, wheelRadius: 0.335, wheelWidth: 0.225,
      hoodEnd: 0.27, roofStart: 0.43, roofEnd: 0.67, tailStart: 0.84, clearance: 0.2, noseY: 0.74, beltY: 0.95, tailY: 1.04, cowlY: 0.97, tumblehome: 0.7, round: 0.5,
    },
    drive: {
      mass: 1520, comY: 0.52, frontWeight: 0.59, torque: 330, idle: 780, redline: 6400,
      curve: [[800, 0.55], [1700, 0.95], [3000, 1], [4600, 0.95], [5800, 0.8], [6400, 0.66], [7000, 0.3]],
      gears: [3.6, 2.15, 1.45, 1.08, 0.84, 0.68], reverse: 3.4, final: 3.75, frontDrive: 1,
      brake: 15200, brakeFront: 0.66, handbrake: 6200, gripFront: 1.0, gripRear: 1.06, springHz: 1.75, damping: 0.36, travel: 0.21, antiRoll: 5500,
      maxSteer: 0.53, dragArea: 0.66, downforce: 0.1,
    },
  },
  {
    id: 'ridgeback', name: 'Torrent Ridgeback', style: 'suv', cylinders: 6, paint: 0x3f4a3c, tank: 80,
    blurb: 'All-wheel drive with long-travel suspension. Heavy in corners, happy on grass.',
    body: {
      length: 4.86, width: 2.0, height: 1.82, wheelbase: 2.86, track: 1.68, wheelRadius: 0.395, wheelWidth: 0.265,
      hoodEnd: 0.25, roofStart: 0.38, roofEnd: 0.87, tailStart: 0.955, clearance: 0.29, noseY: 1.0, beltY: 1.17, tailY: 1.2, cowlY: 1.19, tumblehome: 0.77, round: 0.36,
    },
    drive: {
      mass: 2180, comY: 0.7, frontWeight: 0.53, torque: 510, idle: 720, redline: 5800,
      curve: [[700, 0.6], [1600, 0.95], [2600, 1], [4000, 0.95], [5200, 0.78], [5800, 0.62], [6400, 0.3]],
      gears: [4.1, 2.4, 1.55, 1.16, 0.86, 0.68], reverse: 3.8, final: 3.45, frontDrive: 0.44,
      brake: 20500, brakeFront: 0.6, handbrake: 8800, gripFront: 0.95, gripRear: 0.99, springHz: 1.45, damping: 0.33, travel: 0.3, antiRoll: 11000,
      maxSteer: 0.51, dragArea: 1.0, downforce: 0,
    },
  },
];

/** Body shapes used only by traffic and parked cars. */
export const TRAFFIC_SHAPES: Record<'sedan' | 'hatch' | 'suv' | 'van', { style: BodyStyle; body: BodyShape; mass: number }> = {
  sedan: { style: 'sedan', body: PLAYER_VEHICLES[1].body, mass: 1500 },
  suv: { style: 'suv', body: PLAYER_VEHICLES[2].body, mass: 2100 },
  hatch: {
    style: 'hatch', mass: 1250,
    body: {
      length: 4.12, width: 1.79, height: 1.47, wheelbase: 2.58, track: 1.53, wheelRadius: 0.32, wheelWidth: 0.21,
      hoodEnd: 0.25, roofStart: 0.42, roofEnd: 0.82, tailStart: 0.95, clearance: 0.2, noseY: 0.76, beltY: 0.97, tailY: 1.03, cowlY: 0.99, tumblehome: 0.72, round: 0.5,
    },
  },
  van: {
    style: 'van', mass: 2300,
    body: {
      length: 5.3, width: 2.02, height: 2.3, wheelbase: 3.3, track: 1.72, wheelRadius: 0.36, wheelWidth: 0.23,
      hoodEnd: 0.13, roofStart: 0.3, roofEnd: 0.95, tailStart: 0.985, clearance: 0.24, noseY: 1.08, beltY: 1.28, tailY: 1.32, cowlY: 1.3, tumblehome: 0.86, round: 0.3,
    },
  },
};
/** Player-tunable setup, saved per vehicle. */
export interface Tuning {
  paint: number; finish: 'gloss' | 'matte' | 'metallic'; wheel: number; rim: number;
  /** -1 low and stiff … 1 high and soft. */
  ride: number; stiffness: number;
  /** 0 standard, 1 street, 2 sport, 3 race. */
  engine: number;
}
export const defaultTuning = (v: VehicleSpec): Tuning => ({ paint: v.paint, finish: 'gloss', wheel: 0, rim: 0xb9bec4, ride: 0, stiffness: 0, engine: 0 });
