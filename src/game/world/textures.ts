/**
 * Procedurally generated textures (canvas). No external image files, so the
 * repo stays light and fully original/CC0. Generated once at load.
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

export function sidewalkTexture(aniso: number) {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = "#b9b4aa";
  ctx.fillRect(0, 0, S, S);
  speckle(ctx, S, S, 21, 3000, ["#9d988f", "#cfcac0", "#a8a398"], 2);
  ctx.strokeStyle = "rgba(90,85,78,0.45)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= S; i += S / 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, S);
    ctx.moveTo(0, i);
    ctx.lineTo(S, i);
    ctx.stroke();
  }
  return toTexture(c, { aniso });
}

/** Neutral light-grey speckle: tinted by terrain vertex colours (grass, sand, rock). */
export function detailTexture(aniso: number) {
  return noiseTexture(77, "#e6e6e6", ["#cfcfcf", "#f4f4f4", "#d9d9d9", "#bdbdbd"], 5000, 2, aniso);
}

function noiseTexture(seed: number, base: string, colors: string[], n: number, size: number, aniso: number) {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);
  speckle(ctx, S, S, seed, n, colors, size);
  return toTexture(c, { aniso });
}

export const grassTexture = (aniso: number) =>
  noiseTexture(31, "#6f9a48", ["#5a8738", "#86ad57", "#4d7a30", "#9bbb65"], 6000, 4, aniso);
export const sandTexture = (aniso: number) =>
  noiseTexture(32, "#e3cf9f", ["#d4bd88", "#efdfb5", "#c9b07a"], 6000, 2, aniso);
export const dirtTexture = (aniso: number) =>
  noiseTexture(33, "#a07a52", ["#8a6643", "#b58d61", "#6f5236", "#c49c6c"], 7000, 4, aniso);
export const plazaTexture = (aniso: number) =>
  noiseTexture(34, "#c9c2b5", ["#b3ab9d", "#ddd6c9"], 3000, 3, aniso);

export interface FacadeTextures {
  map: THREE.Texture;
  emissive: THREE.Texture;
}

/**
 * Building facade: `bays` x `floors` grid of windows. Map UVs so 1 unit = one
 * tile of the texture (bayWidth metres x floorHeight metres per window).
 */
export function facadeTexture(style: "glass" | "office" | "residential" | "warehouse", aniso: number): FacadeTextures {
  const W = 256;
  const H = 256;
  const bays = 4;
  const floors = 4;
  const { c, ctx } = canvas(W, H);
  const e = canvas(W, H);
  const rng = createRng(style.length * 97);
  e.ctx.fillStyle = "#000";
  e.ctx.fillRect(0, 0, W, H);
  const bw = W / bays;
  const fh = H / floors;

  if (style === "warehouse") {
    ctx.fillStyle = "#d9d6cf";
    ctx.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 8) {
      ctx.fillStyle = x % 16 === 0 ? "#c6c2ba" : "#e4e1db";
      ctx.fillRect(x, 0, 4, H);
    }
    ctx.fillStyle = "#8fb3c9";
    ctx.fillRect(0, 10, W, 18);
    return { map: toTexture(c, { aniso }), emissive: toTexture(e.c, { aniso }) };
  }

  const wall = style === "glass" ? "#9fb7c8" : style === "office" ? "#e6dccb" : "#f1e7d6";
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, W, H);
  speckle(ctx, W, H, 41, 1500, ["#ffffff", "#c8bfb0"], 2);
  for (let f = 0; f < floors; f++) {
    for (let b = 0; b < bays; b++) {
      let x: number, y: number, w: number, h: number;
      if (style === "glass") {
        x = b * bw + 3;
        y = f * fh + 4;
        w = bw - 6;
        h = fh - 10;
      } else if (style === "office") {
        x = b * bw + 8;
        y = f * fh + 12;
        w = bw - 16;
        h = fh - 26;
      } else {
        x = b * bw + 16;
        y = f * fh + 16;
        w = bw - 32;
        h = fh - 30;
      }
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, style === "glass" ? "#5f87a8" : "#4c6a86");
      g.addColorStop(1, style === "glass" ? "#26405a" : "#22313f");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      if (style === "residential") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x - 3, y + h, w + 6, 4);
        ctx.fillRect(x + w / 2 - 1, y, 2, h);
      }
      if (rng.chance(style === "glass" ? 0.35 : 0.45)) {
        const warm = rng.chance(0.75);
        e.ctx.fillStyle = warm ? "#ffd59a" : "#cfe4ff";
        e.ctx.globalAlpha = rng.range(0.55, 1);
        e.ctx.fillRect(x, y, w, h);
        e.ctx.globalAlpha = 1;
      }
    }
    if (style === "glass") {
      ctx.fillStyle = "#c8d6df";
      ctx.fillRect(0, f * fh, W, 3);
    }
  }
  return { map: toTexture(c, { aniso }), emissive: toTexture(e.c, { aniso }) };
}

/** Small round glow sprite used for lamp heads and headlight flares. */
export function glowTexture() {
  const S = 64;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,236,190,0.7)");
  g.addColorStop(1, "rgba(255,220,160,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return toTexture(c, { repeat: false });
}
