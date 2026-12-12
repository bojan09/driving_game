import type { QualityPreset } from "../save/schema";

export interface QualityConfig {
  /** Max device pixel ratio used for rendering. */
  maxPixelRatio: number;
  minRenderScale: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  anisotropy: number;
  propDensity: number;
  traffic: number;
  pedestrians: number;
  rainDrops: number;
  physicalPaint: boolean;
  viewDistance: number;
  /** Post-processing: 0 off, 1 bloom/grading/SMAA, 2 + ambient occlusion. */
  post: 0 | 1 | 2;
}

export const QUALITY: Record<QualityPreset, QualityConfig> = {
  low: {
    maxPixelRatio: 1,
    minRenderScale: 0.5,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    anisotropy: 1,
    propDensity: 0.45,
    traffic: 10,
    pedestrians: 20,
    rainDrops: 600,
    physicalPaint: false,
    viewDistance: 1400,
    post: 0,
  },
  medium: {
    maxPixelRatio: 1.5,
    minRenderScale: 0.6,
    antialias: false,
    shadows: true,
    shadowMapSize: 1024,
    anisotropy: 4,
    propDensity: 0.75,
    traffic: 16,
    pedestrians: 36,
    rainDrops: 1200,
    physicalPaint: false,
    viewDistance: 2400,
    post: 1,
  },
  high: {
    maxPixelRatio: 2,
    minRenderScale: 0.7,
    antialias: false, // SMAA in the post chain
    shadows: true,
    shadowMapSize: 2048,
    anisotropy: 8,
    propDensity: 1,
    traffic: 24,
    pedestrians: 60,
    rainDrops: 2000,
    physicalPaint: true,
    viewDistance: 3200,
    post: 2,
  },
};

/** Guess a sensible default from the device (touch + small screens => lower). */
export function detectQuality(): QualityPreset {
  if (typeof window === "undefined") return "medium";
  const touch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (touch && (mem <= 3 || cores <= 4)) return "low";
  if (touch) return "medium";
  return cores >= 8 ? "high" : "medium";
}
