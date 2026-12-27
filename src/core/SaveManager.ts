import type { AudioLevels } from '../audio/AudioManager';
import type { Weather } from '../environment/WeatherManager';
import type { Quality } from '../render/Renderer';
import { PLAYER_VEHICLES, defaultTuning, type Tuning } from '../vehicles/VehicleSpecs';

export interface Settings {
  quality: Quality; resolution: number; adaptive: boolean; traffic: number; pedestrians: number;
  fov: number; cameraDistance: number; cameraMotion: number;
  manual: boolean; assist: boolean; damage: boolean; units: 'kmh' | 'mph'; dayLength: number; audio: AudioLevels;
}
export interface SaveData {
  version: 1; settings: Settings; vehicle: string; tuning: Record<string, Tuning>;
  progress: { tokens: number[]; scenic: string[]; best: Record<string, number>; medals: Record<string, number>; metres: number };
  session: { x: number; y: number; z: number; heading: number; time: number; weather: Weather; fuel: number } | null;
}
const KEY = 'kestrel-bay';
export const defaults = (): SaveData => ({
  version: 1,
  settings: { quality: 'high', resolution: 1, adaptive: true, traffic: 1, pedestrians: 1, fov: 58, cameraDistance: 1, cameraMotion: 1, manual: false, assist: true, damage: true, units: 'kmh', dayLength: 24, audio: { master: 0.8, engine: 0.8, effects: 0.9, ambience: 0.7 } },
  vehicle: PLAYER_VEHICLES[0].id, tuning: Object.fromEntries(PLAYER_VEHICLES.map((v) => [v.id, defaultTuning(v)])),
  progress: { tokens: [], scenic: [], best: {}, medals: {}, metres: 0 }, session: null,
});

/** Settings and progress in local storage. The game still runs if storage is blocked. */
export class SaveManager {
  data = defaults();
  constructor() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SaveData> | null;
      if (raw?.version !== 1) return;
      const d = this.data;
      Object.assign(d.settings, raw.settings, { audio: { ...d.settings.audio, ...raw.settings?.audio } });
      for (const k of Object.keys(d.tuning)) Object.assign(d.tuning[k], raw.tuning?.[k]);
      Object.assign(d.progress, raw.progress); d.session = raw.session ?? null;
      if (PLAYER_VEHICLES.some((v) => v.id === raw.vehicle)) d.vehicle = raw.vehicle!;
    } catch { /* Unreadable save: start fresh. */ }
  }
  write() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* Storage blocked. */ } }
  clearProgress() { this.data.progress = defaults().progress; this.data.session = null; this.write(); }
}
