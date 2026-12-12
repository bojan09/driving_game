/**
 * Tiny observable store bridging the imperative game engine and React UI.
 * The engine writes at a throttled rate (~10 Hz for HUD values); React reads
 * via useSyncExternalStore. No state library needed.
 */
import type { SaveData } from "../save/schema";

export type Phase = "boot" | "loading" | "menu" | "playing" | "paused";
export type PlayerMode = "foot" | "drive";

export interface Prompt {
  id: string;
  label: string;
}

export interface ActivityHud {
  id: string;
  title: string;
  detail: string;
  timer?: number;
  progress?: string;
  /** Countdown before start (3, 2, 1). */
  countdown?: number;
}

export interface Toast {
  id: number;
  title: string;
  body?: string;
  kind: "info" | "reward" | "level" | "discover";
}

export interface ResultCard {
  title: string;
  lines: string[];
  credits: number;
  xp: number;
  medal?: "gold" | "silver" | "bronze" | null;
}

export interface GameUiState {
  phase: Phase;
  loading: { progress: number; label: string };
  hasSave: boolean;
  mode: PlayerMode;
  speedKmh: number;
  gear: number;
  rpm: number;
  boost: number;
  vehicleName: string;
  prompt: Prompt | null;
  activity: ActivityHud | null;
  /** Suggested next thing to do (nearest activity marker). */
  hint: { title: string; distance: number } | null;
  region: string;
  clock: string;
  weather: string;
  fps: number;
  renderScale: number;
  toasts: Toast[];
  result: ResultCard | null;
  save: SaveData | null;
  /** Garage / dealership panel open from the world (POI). */
  panel: "none" | "garage" | "character" | "activities" | "settings" | "map";
  error: string | null;
}

const initial: GameUiState = {
  phase: "boot",
  loading: { progress: 0, label: "Starting" },
  hasSave: false,
  mode: "foot",
  speedKmh: 0,
  gear: 0,
  rpm: 0,
  boost: 1,
  vehicleName: "",
  prompt: null,
  activity: null,
  hint: null,
  region: "",
  clock: "",
  weather: "",
  fps: 0,
  renderScale: 1,
  toasts: [],
  result: null,
  save: null,
  panel: "none",
  error: null,
};

type Listener = () => void;

export class Store {
  private state: GameUiState = initial;
  private listeners = new Set<Listener>();
  private toastId = 1;

  get = () => this.state;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  set(patch: Partial<GameUiState>) {
    let changed = false;
    for (const k in patch) {
      const key = k as keyof GameUiState;
      if (!Object.is(this.state[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  toast(t: Omit<Toast, "id">, ttlMs = 3500) {
    const toast = { ...t, id: this.toastId++ };
    this.set({ toasts: [...this.state.toasts, toast].slice(-4) });
    setTimeout(() => this.set({ toasts: this.state.toasts.filter((x) => x.id !== toast.id) }), ttlMs);
  }
}

export const initialUiState = initial;
