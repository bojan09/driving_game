/**
 * Save-game schema. Runtime objects are never serialised directly: the game
 * reads/writes this plain data structure, which is versioned and migrated.
 * Bump SAVE_VERSION and add a migration whenever the shape changes.
 */
import { STARTER_VEHICLE_ID } from "../vehicles/definitions";

export const SAVE_VERSION = 1;

export type QualityPreset = "low" | "medium" | "high";
export type SteeringMode = "buttons" | "tilt";
export type CameraMode = "chase" | "far" | "first";

export interface OwnedVehicle {
  /** Unique per owned car (the player may own two of the same model later). */
  uid: string;
  defId: string;
  paint: string;
  rims: string;
}

export interface Appearance {
  skin: string;
  shirt: string;
  pants: string;
  hair: string;
  hat: boolean;
}

export interface Settings {
  quality: QualityPreset;
  adaptiveResolution: boolean;
  steering: SteeringMode;
  camera: CameraMode;
  masterVolume: number;
  musicVolume: number;
  showFps: boolean;
  invertCameraY: boolean;
}

export interface SaveData {
  version: number;
  createdAt: number;
  updatedAt: number;
  playerName: string;
  credits: number;
  xp: number;
  appearance: Appearance;
  garage: OwnedVehicle[];
  activeVehicle: string; // uid
  /** Where the player was last; restored on Continue. */
  position: { x: number; y: number; z: number; heading: number; inVehicle: boolean };
  collected: string[];
  discoveredRegions: string[];
  activityBest: Record<string, number>; // activity id -> best time (s) / score
  activityMedals: Record<string, "gold" | "silver" | "bronze">;
  stats: { distanceKm: number; deliveries: number; racesWon: number; playSeconds: number };
  timeOfDay: number;
  settings: Settings;
}

export function defaultSettings(): Settings {
  return {
    quality: "medium",
    adaptiveResolution: true,
    steering: "buttons",
    camera: "chase",
    masterVolume: 0.8,
    musicVolume: 0.5,
    showFps: false,
    invertCameraY: false,
  };
}

export function newSave(now = Date.now()): SaveData {
  return {
    version: SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    playerName: "Driver",
    credits: 5000,
    xp: 0,
    appearance: { skin: "#c98e66", shirt: "#3a7bd5", pants: "#2d3340", hair: "#2a1d14", hat: false },
    garage: [{ uid: "v1", defId: STARTER_VEHICLE_ID, paint: "#2f6fd6", rims: "#c9ccd1" }],
    activeVehicle: "v1",
    position: { x: 300, y: 1, z: 20, heading: Math.PI, inVehicle: false },
    collected: [],
    discoveredRegions: [],
    activityBest: {},
    activityMedals: {},
    stats: { distanceKm: 0, deliveries: 0, racesWon: 0, playSeconds: 0 },
    timeOfDay: 16.5,
    settings: defaultSettings(),
  };
}

type Migration = (data: Record<string, unknown>) => Record<string, unknown>;

/** migrations[n] upgrades a save from version n to n + 1. */
const migrations: Record<number, Migration> = {
  // 1: (d) => ({ ...d, version: 2, newField: ... }),
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Validates and upgrades raw JSON into a SaveData. Unknown or corrupt input
 * returns null (caller falls back to a new save) rather than crashing.
 * Missing fields are filled from defaults so partial saves still load.
 */
export function migrateSave(raw: unknown): SaveData | null {
  if (!isObj(raw)) return null;
  let data: Record<string, unknown> = raw;
  let version = typeof data.version === "number" ? data.version : 0;
  if (version < 1 || version > SAVE_VERSION) return null;
  while (version < SAVE_VERSION) {
    const m = migrations[version];
    if (!m) return null;
    data = m(data);
    version++;
  }
  const base = newSave(typeof data.createdAt === "number" ? data.createdAt : Date.now());
  const merged: SaveData = {
    ...base,
    ...(data as Partial<SaveData>),
    appearance: { ...base.appearance, ...(isObj(data.appearance) ? data.appearance : {}) },
    position: { ...base.position, ...(isObj(data.position) ? data.position : {}) },
    stats: { ...base.stats, ...(isObj(data.stats) ? data.stats : {}) },
    settings: { ...base.settings, ...(isObj(data.settings) ? data.settings : {}) },
    version: SAVE_VERSION,
  };
  if (!Array.isArray(merged.garage) || merged.garage.length === 0) merged.garage = base.garage;
  if (!merged.garage.some((g) => g.uid === merged.activeVehicle)) merged.activeVehicle = merged.garage[0].uid;
  if (!Array.isArray(merged.collected)) merged.collected = [];
  if (!Array.isArray(merged.discoveredRegions)) merged.discoveredRegions = [];
  if (typeof merged.credits !== "number" || !Number.isFinite(merged.credits)) merged.credits = base.credits;
  if (typeof merged.xp !== "number" || !Number.isFinite(merged.xp)) merged.xp = 0;
  return merged;
}
