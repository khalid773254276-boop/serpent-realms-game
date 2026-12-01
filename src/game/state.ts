// Authoritative game state store.
//
// The engine writes into this store; React subscribes with useSyncExternalStore. Nothing else may
// change the phase. This is what makes the boot sequence deterministic:
//
//   boot → (loading progress) → menu|playing → paused ⇄ playing → dead → playing …
//
// Rules that matter for the startup bug:
//  * Only an engine that is still alive may write (dispose() kills its write permissions).
//  * `ready` turns true exactly once, after the world and snake are fully initialised.
//  * A start request that arrives before `ready` is queued, never dropped, and never lets the
//    finished initialisation overwrite the phase back to "menu".
import type { Vector3Like } from "./types";

export type Phase = "boot" | "menu" | "playing" | "paused" | "dead";

export interface LoadingState {
  progress: number; // 0..1
  label: string;
  step: number;
  steps: number;
}

export type QualityTier = "auto" | "low" | "medium" | "high";
export type CameraMode = "steady" | "orbit" | "cinematic";

export interface Settings {
  quality: QualityTier;
  /** look sensitivity multiplier, 0.3 .. 2.5 */
  sensitivity: number;
  /** user-selected movement speed multiplier, 0.5×..2.5× */
  speedMultiplier: number;
  invertY: boolean;
  /** 0..1 master volume for the procedural ambience */
  volume: number;
  mute: boolean;
  cameraMode: CameraMode;
  showFps: boolean;
  /** invert the vertical stick axis (rare, but requested by some Android players) */
  invertStick: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: "auto",
  sensitivity: 1,
  speedMultiplier: 1,
  invertY: false,
  volume: 0.7,
  mute: false,
  cameraMode: "follow",
  showFps: false,
  invertStick: false,
};

export interface SaveData {
  version: 1;
  bestLength: number;
  bestScore: number;
  totalEaten: number;
  hunts: number;
  objectivesCompleted: number;
  regionId: string;
  settings: Settings;
}

export const DEFAULT_SAVE: SaveData = {
  version: 1,
  bestLength: 0,
  bestScore: 0,
  totalEaten: 0,
  hunts: 0,
  objectivesCompleted: 0,
  regionId: "emerald-forest",
  settings: DEFAULT_SETTINGS,
};

export interface RegionBadge {
  id: string;
  name: string;
  chapter: number;
  locked: boolean;
}

export interface GrowthBadge {
  level: number;
  title: string;
  /** 0..1 progress to the next level */
  progress: number;
  /** metres of length still needed for the next level */
  remaining: number;
}

export interface ObjectiveBadge {
  id: string;
  text: string;
  progress: number;
  goal: number;
  done: boolean;
}

/** Everything the HUD needs, refreshed ~10×/second. */
export interface HudState {
  phase: Phase;
  hunger: number;
  health: number;
  stamina: number;
  length: number;
  score: number;
  eaten: number;
  speed: number;
  maxSpeed: number;
  sensing: boolean;
  /** radians, relative to the camera forward direction (0 = ahead, + = right) */
  preyBearing: number | null;
  preyDist: number;
  message: string;
  messageId: number;
  fps: number;
  inWater: boolean;
  timeAlive: number;
  growth: GrowthBadge;
  objective: ObjectiveBadge;
  region: RegionBadge;
  /** snake heading relative to the camera, radians (0 = forward) */
  compass: number;
  bestLength: number;
  bestScore: number;
  strikeReady: boolean;
  /** camera boom state, used by the recenter button */
  lookActive: boolean;
  savedAt: number;
}

export interface GameSnapshot {
  /** bumped on every change; handy for cheap equality checks */
  revision: number;
  phase: Phase;
  /** true only once the live engine finished initialising */
  ready: boolean;
  loading: LoadingState;
  /** a start was requested before the world was ready; it will be honoured automatically */
  pendingStart: boolean;
  error: string | null;
  hud: HudState | null;
  settings: Settings;
  save: SaveData;
  region: RegionBadge;
  /** engine diagnostics surfaced in the settings panel */
  diag: {
    fps: number;
    pixelRatio: number;
    drawCalls: number;
    triangles: number;
    quality: string;
    webgl: string;
  };
}

export type Listener = () => void;

const SAVE_KEY = "serpent-realms/save/v1";

function safeStorage(): Storage | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = "__serpent_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function loadSave(): SaveData {
  const storage = safeStorage();
  if (!storage) return { ...DEFAULT_SAVE, settings: { ...DEFAULT_SETTINGS } };
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return { ...DEFAULT_SAVE, settings: { ...DEFAULT_SETTINGS } };
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return normalizeSave(parsed);
  } catch {
    return { ...DEFAULT_SAVE, settings: { ...DEFAULT_SETTINGS } };
  }
}

export function normalizeSave(input: Partial<SaveData> | null | undefined): SaveData {
  const s = input ?? {};
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const settings = { ...DEFAULT_SETTINGS, ...(s.settings ?? {}) };
  return {
    version: 1,
    bestLength: Math.max(0, num(s.bestLength, 0)),
    bestScore: Math.max(0, num(s.bestScore, 0)),
    totalEaten: Math.max(0, num(s.totalEaten, 0)),
    hunts: Math.max(0, num(s.hunts, 0)),
    objectivesCompleted: Math.max(0, num(s.objectivesCompleted, 0)),
    regionId: typeof s.regionId === "string" ? s.regionId : DEFAULT_SAVE.regionId,
    settings: normalizeSettings(settings),
  };
}

export function normalizeSettings(input: Partial<Settings> | null | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(input ?? {}) } as Settings;
  const q = ["auto", "low", "medium", "high"] as const;
  if (!q.includes(s.quality)) s.quality = "auto";
  if ((s.cameraMode as string) === "follow") s.cameraMode = "steady";
  if (!["steady", "orbit", "cinematic"].includes(s.cameraMode)) s.cameraMode = "steady";
  s.sensitivity = clampRange(s.sensitivity, 0.3, 2.5, 1);
  s.speedMultiplier = clampRange(s.speedMultiplier, 0.5, 2.5, 1);
  s.volume = clampRange(s.volume, 0, 1, 0.7);
  s.invertY = !!s.invertY;
  s.mute = !!s.mute;
  s.showFps = !!s.showFps;
  s.invertStick = !!s.invertStick;
  return s;
}

function clampRange(v: unknown, a: number, b: number, fallback: number) {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return v < a ? a : v > b ? b : v;
}

export function writeSave(save: SaveData) {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* storage full / private mode — progression simply stays in memory */
  }
}

export interface Position {
  x: number;
  y: number;
  z: number;
}

export class GameStore {
  private snap: GameSnapshot;
  private listeners = new Set<Listener>();

  constructor(save?: SaveData, region?: RegionBadge) {
    const loaded = save ?? loadSave();
    this.snap = {
      revision: 0,
      phase: "boot",
      ready: false,
      loading: { progress: 0, label: "Starting up", step: 0, steps: 8 },
      pendingStart: false,
      error: null,
      hud: null,
      settings: loaded.settings,
      save: loaded,
      region: region ?? { id: loaded.regionId, name: "Emerald Forest", chapter: 1, locked: false },
      diag: { fps: 0, pixelRatio: 1, drawCalls: 0, triangles: 0, quality: "auto", webgl: "" },
    };
  }

  subscribe = (cb: Listener) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): GameSnapshot => this.snap;

  private set(patch: Partial<GameSnapshot>, notify = true) {
    this.snap = { ...this.snap, ...patch, revision: this.snap.revision + 1 };
    if (notify) for (const l of this.listeners) l();
  }

  /** Merge into the current snapshot without forcing a React render (used for throttled diagnostics). */
  patchDiag(patch: Partial<GameSnapshot["diag"]>, notify = true) {
    this.set({ diag: { ...this.snap.diag, ...patch } }, notify);
  }

  setPhase(phase: Phase) {
    if (this.snap.phase === phase) return;
    this.set({ phase });
  }

  setLoading(progress: number, label: string, step = 0, steps = 8) {
    const p = Math.max(0, Math.min(1, progress));
    this.set({ loading: { progress: p, label, step, steps } });
  }

  setReady() {
    this.set({ ready: true });
  }

  setError(message: string | null) {
    this.set({ error: message });
  }

  setHud(hud: HudState) {
    this.set({ hud });
  }

  setPendingStart(pending: boolean) {
    this.set({ pendingStart: pending });
  }

  setSettings(settings: Settings) {
    this.set({ settings, save: { ...this.snap.save, settings } });
    writeSave(this.snap.save);
  }

  setSave(save: SaveData) {
    this.set({ save });
    writeSave(save);
  }

  setRegion(region: RegionBadge) {
    this.set({ region });
  }

  /** Reset only progression, keep settings. */
  resetProgress() {
    const fresh: SaveData = { ...DEFAULT_SAVE, settings: this.snap.settings };
    this.set({ save: fresh });
    writeSave(fresh);
  }
}

/** Utility used by both engine and UI for smooth interpolation of the loading bar. */
export function easeProgress(p: number) {
  const t = Math.max(0, Math.min(1, p));
  return t * t * (3 - 2 * t);
}

export type Vec3 = Vector3Like;
