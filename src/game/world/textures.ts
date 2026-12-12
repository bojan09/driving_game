/**
 * Procedurally painted road markings (canvas), layered over the
 * photographic asphalt in materials.ts. Generated once at load.
 */
import * as THREE from "three";
import { createRng } from "../util/rng";
import { LANE_OFFSETS, ROAD_HALF, ROAD_WIDTH } from "./mapData";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return { c, ctx };
}

function toTexture(c: HTMLCanvasElement, opts: { repeat?: boolean; srgb?: boolean; aniso?: number } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (opts.repeat !== false) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso ?? 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, n: number, colors: string[], size = 2) {
  const rng = createRng(seed);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = rng.pick(colors);
    ctx.globalAlpha = rng.range(0.05, 0.25);
    ctx.fillRect(rng.next() * w, rng.next() * h, rng.range(1, size), rng.range(1, size));
  }
  ctx.globalAlpha = 1;
}

/** Road texture across the full road width (U) and ROAD_REPEAT metres along (V). */
export const ROAD_REPEAT = 12;
/**
 * With `marksOnly`, the texture is transparent except for paint and tyre wear
 * (alpha), to be layered over a photographic asphalt material.
 */
export function roadTexture(aniso: number, marksOnly = false) {
  const W = 512;
  const H = 1024;
  const { c, ctx } = canvas(W, H);
  if (!marksOnly) {
    ctx.fillStyle = "#3a3d42";
    ctx.fillRect(0, 0, W, H);
    speckle(ctx, W, H, 11, 9000, ["#2a2c30", "#55585e", "#1f2124", "#6a6d72"], 3);
  }
  // Subtle tyre wear in each lane.
  const px = (m: number) => ((m + ROAD_HALF) / ROAD_WIDTH) * W;
  ctx.globalAlpha = marksOnly ? 0.16 : 0.08;
  ctx.fillStyle = "#15171a";
  for (const side of [-1, 1]) for (const lane of LANE_OFFSETS) {
    for (const w of [-0.8, 0.8]) ctx.fillRect(px(side * lane + w) - 8, 0, 16, H);
  }
  ctx.globalAlpha = 1;
  const mPerPx = ROAD_REPEAT / H;
  const line = (m: number, width: number, color: string, dash?: [number, number]) => {
    ctx.fillStyle = color;
    const x = px(m) - (width / ROAD_WIDTH) * W * 0.5;
    const w = (width / ROAD_WIDTH) * W;
    if (!dash) ctx.fillRect(x, 0, w, H);
    else {
      const on = dash[0] / mPerPx;
      const period = (dash[0] + dash[1]) / mPerPx;
      for (let y = 0; y < H; y += period) ctx.fillRect(x, y, w, on);
    }
  };
  // Double yellow centre line, white lane dashes, solid edge lines.
  line(-0.18, 0.14, "#e6b52e");
  line(0.18, 0.14, "#e6b52e");
  const divider = (LANE_OFFSETS[0] + LANE_OFFSETS[1]) / 2;
  line(-divider, 0.14, "#e9e9e6", [3, 3]);
  line(divider, 0.14, "#e9e9e6", [3, 3]);
  line(-ROAD_HALF + 0.45, 0.16, "#e9e9e6");
  line(ROAD_HALF - 0.45, 0.16, "#e9e9e6");
  if (marksOnly) wearPaint(ctx, W, H, 31);
  return toTexture(c, { aniso });
}

/** Knock random holes into paint so markings look worn. */
function wearPaint(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const rng = createRng(seed);
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 9000; i++) {
    ctx.globalAlpha = rng.range(0.15, 0.7);
    const s = rng.range(1, 3.5);
    ctx.fillRect(rng.next() * w, rng.next() * h, s, s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

/** Intersection square: plain asphalt with zebra crossings on all four sides. */
export function intersectionTexture(aniso: number, marksOnly = false) {
  const S = 512;
  const { c, ctx } = canvas(S, S);
  if (!marksOnly) {
    ctx.fillStyle = "#3a3d42";
    ctx.fillRect(0, 0, S, S);
    speckle(ctx, S, S, 12, 9000, ["#2a2c30", "#55585e", "#1f2124", "#6a6d72"], 3);
  }
  ctx.fillStyle = "#e9e9e6";
  const stripe = S / 26;
  const depth = S * 0.13;
  for (let i = 2; i < 24; i += 2) {
    ctx.fillRect(i * stripe, 4, stripe, depth);
    ctx.fillRect(i * stripe, S - depth - 4, stripe, depth);
    ctx.fillRect(4, i * stripe, depth, stripe);
    ctx.fillRect(S - depth - 4, i * stripe, depth, stripe);
  }
  if (marksOnly) wearPaint(ctx, S, S, 32);
  return toTexture(c, { aniso, repeat: false });
}
