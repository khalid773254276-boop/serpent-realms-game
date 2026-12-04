// Device detection + quality tiers. Pure functions (no DOM side effects) so they are testable.
import type { QualityTier, Settings } from "./state";

export interface Quality {
  tier: Exclude<QualityTier, "auto">;
  mobile: boolean;
  pixelRatioCap: number;
  shadowMap: number;
  shadowExtent: number;
  snakeTex: number;
  groundTex: number;
  worldDensity: number;
  aniso: number;
  view: number;
  /** radial ring segments of the snake tube */
  snakeRadial: number;
  /** additional surface detail (clearcoat / iridescence / extra cards) */
  richMaterials: boolean;
  shadows: boolean;
  dust: number;
  /** target frame time used by the adaptive resolution controller */
  targetFrame: number;
}

export interface DeviceInfo {
  memory: number;
  cores: number;
  mobile: boolean;
  coarsePointer: boolean;
  dpr: number;
  screenPixels: number;
}

export function detectDevice(): DeviceInfo {
  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number; hardwareConcurrency?: number }) | undefined;
  const memory = nav?.deviceMemory ?? 8;
  const cores = nav?.hardwareConcurrency ?? 8;
  const ua = nav?.userAgent ?? "";
  const coarsePointer = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia("(pointer: coarse)").matches : false;
  const mobile = /Android|iPhone|iPad|Mobile|Tablet/i.test(ua) || coarsePointer;
  const dpr = globalThis.devicePixelRatio || 1;
  const w = globalThis.innerWidth || 1280;
  const h = globalThis.innerHeight || 720;
  return { memory, cores, mobile, coarsePointer, dpr, screenPixels: w * h };
}

/** Resolve the effective tier from the settings + device. "auto" picks the best safe tier. */
export function resolveTier(settings: Settings, device: DeviceInfo): Exclude<QualityTier, "auto"> {
  if (settings.quality !== "auto") return settings.quality;
  if (!device.mobile) return "high";
  const weak = device.memory <= 4;
  const veryWeak = device.memory <= 2;
  if (veryWeak) return "low";
  return weak ? "low" : "medium";
}

export function qualityFor(tier: Exclude<QualityTier, "auto">, device: DeviceInfo): Quality {
  const mobile = device.mobile;
  if (tier === "high") {
    return {
      tier, mobile, pixelRatioCap: 2, shadowMap: 2048, shadowExtent: 34, snakeTex: 1024, groundTex: 512,
      worldDensity: 1, aniso: 8, view: 1, snakeRadial: 32, richMaterials: true, shadows: true, dust: 1, targetFrame: 1 / 60,
    };
  }
  if (tier === "medium") {
    return {
      tier, mobile, pixelRatioCap: 1.5, shadowMap: 1024, shadowExtent: 26, snakeTex: 1024, groundTex: 512,
      worldDensity: 0.7, aniso: 4, view: 0.72, snakeRadial: 24, richMaterials: true, shadows: true, dust: 0.6, targetFrame: 1 / 45,
    };
  }
  return {
    tier, mobile, pixelRatioCap: 1.25, shadowMap: 1024, shadowExtent: 20, snakeTex: 512, groundTex: 256,
    worldDensity: 0.45, aniso: 2, view: 0.55, snakeRadial: 18, richMaterials: false, shadows: true, dust: 0.35, targetFrame: 1 / 30,
  };
}

export function describeWebgl(renderer: { capabilities?: { isWebGL2?: boolean }; getContext?: () => WebGLRenderingContext | WebGL2RenderingContext | null }): string {
  try {
    const gl = renderer.getContext?.();
    if (!gl) return "unavailable";
    const is2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const name = dbg ? String(gl.getParameter((dbg as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL)) : "GPU";
    return `${is2 ? "WebGL2" : "WebGL1"} · ${name}`.slice(0, 90);
  } catch {
    return "unknown";
  }
}
