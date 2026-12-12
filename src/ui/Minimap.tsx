"use client";

import { useEffect, useRef } from "react";
import type { Game, MapState } from "@/game/core/Game";
import { drawGlyph, ICON_COLORS } from "@/game/activities/markers";
import { COAST_X, ROAD_WIDTH, OFFROAD, type RoadGraph } from "@/game/world/mapData";

const WORLD_MIN = -1000;
const WORLD_SIZE = 1600;

/** Pre-render the static map (roads, coast, parks) once into an offscreen canvas. */
export function renderBaseMap(graph: RoadGraph, px: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = px;
  c.height = px;
  const ctx = c.getContext("2d")!;
  const s = px / WORLD_SIZE;
  const X = (x: number) => (x - WORLD_MIN) * s;
  const Z = (z: number) => (z - WORLD_MIN + 200) * s;
  ctx.fillStyle = "#5f8f52";
  ctx.fillRect(0, 0, px, px);
  // Off-road park
  ctx.fillStyle = "#b08a5d";
  ctx.fillRect(X(OFFROAD.minX), Z(OFFROAD.minZ), (OFFROAD.maxX - OFFROAD.minX) * s, (OFFROAD.maxZ - OFFROAD.minZ) * s);
  // City ground
  ctx.fillStyle = "#cfcabd";
  ctx.fillRect(X(-490), Z(-490), 820 * s, 980 * s);
  // Beach + sea
  ctx.fillStyle = "#ecd9a8";
  ctx.fillRect(X(COAST_X), 0, 80 * s, px);
  ctx.fillStyle = "#3a9cc8";
  ctx.fillRect(X(COAST_X + 75), 0, px, px);
  // Pier + jetty
  ctx.fillStyle = "#a07b55";
  ctx.fillRect(X(COAST_X), Z(-107), 185 * s, 14 * s);
  ctx.fillRect(X(COAST_X), Z(396), 125 * s, 8 * s);
  // Roads
  ctx.strokeStyle = "#f7f4ec";
  ctx.lineCap = "square";
  ctx.lineWidth = Math.max(2, ROAD_WIDTH * s * 1.2);
  ctx.beginPath();
  for (const e of graph.edges) {
    const a = graph.nodes[e.a];
    const b = graph.nodes[e.b];
    ctx.moveTo(X(a.x), Z(a.z));
    ctx.lineTo(X(b.x), Z(b.z));
  }
  ctx.stroke();
  // Parks
  ctx.fillStyle = "#79b062";
  ctx.fillRect(X(-152.5 + 4), Z(-152.5 + 4), 137 * s, 137 * s);
  ctx.fillRect(X(-312.5 + 4), Z(167.5 + 4), 137 * s, 137 * s);
  return c;
}

export function worldToMap(x: number, z: number, px: number) {
  const s = px / WORLD_SIZE;
  return { x: (x - WORLD_MIN) * s, y: (z - WORLD_MIN + 200) * s };
}

export function mapToWorld(mx: number, my: number, px: number) {
  const s = px / WORLD_SIZE;
  return { x: mx / s + WORLD_MIN, z: my / s + WORLD_MIN - 200 };
}

export function drawOverlay(ctx: CanvasRenderingContext2D, st: MapState, px: number, scale: number) {
  // GPS route
  if (st.route.length > 1) {
    ctx.strokeStyle = "#ffcf2e";
    ctx.lineWidth = 5 / scale;
    ctx.lineJoin = "round";
    ctx.beginPath();
    st.route.forEach((p, i) => {
      const m = worldToMap(p.x, p.z, px);
      if (i === 0) ctx.moveTo(m.x, m.y);
      else ctx.lineTo(m.x, m.y);
    });
    ctx.stroke();
  }
  // Traffic dots
  ctx.fillStyle = "rgba(40,48,60,0.65)";
  for (const t of st.traffic) {
    const m = worldToMap(t.x, t.z, px);
    ctx.fillRect(m.x - 2 / scale, m.y - 2 / scale, 4 / scale, 4 / scale);
  }
  // Tokens
  ctx.fillStyle = "#ffc83a";
  for (const t of st.tokens) {
    const m = worldToMap(t.x, t.z, px);
    ctx.beginPath();
    ctx.arc(m.x, m.y, 3.2 / scale, 0, Math.PI * 2);
    ctx.fill();
  }
  // Markers
  for (const mk of st.markers) {
    const m = worldToMap(mk.x, mk.z, px);
    const r = 9 / scale;
    ctx.fillStyle = "rgba(10,14,22,0.85)";
    ctx.beginPath();
    ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ICON_COLORS[mk.kind];
    ctx.lineWidth = 2 / scale;
    ctx.stroke();
    drawGlyph(ctx, mk.kind, m.x, m.y, r * 1.1, ICON_COLORS[mk.kind]);
  }
  if (st.gps) {
    const m = worldToMap(st.gps.x, st.gps.z, px);
    drawGlyph(ctx, "target", m.x, m.y - 8 / scale, 18 / scale, "#ffcf2e");
  }
}

export function drawPlayerArrow(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  // heading 0 faces +z, which is "down" on the map.
  ctx.rotate(-heading + Math.PI);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#1677ff";
  ctx.lineWidth = size * 0.18;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.7, size * 0.7);
  ctx.lineTo(0, size * 0.35);
  ctx.lineTo(-size * 0.7, size * 0.7);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

/** Rotating, player-centred circular minimap. */
export default function Minimap({ game, onOpen }: { game: Game; onOpen: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const BASE = 2048;
    const base = renderBaseMap(game.graph, BASE);
    let raf = 0;
    let last = 0;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 66) return; // ~15 fps is plenty for a minimap
      last = t;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = canvas.clientWidth * dpr;
      if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      const st = game.mapState();
      const zoom = 2.4; // map px per base px
      const p = worldToMap(st.x, st.z, BASE);
      ctx.save();
      ctx.clearRect(0, 0, size, size);
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(size / 2, size / 2);
      // Heading-up map.
      ctx.rotate(st.heading - Math.PI);
      const sc = (zoom * size) / 320;
      ctx.scale(sc, sc);
      ctx.translate(-p.x, -p.y);
      ctx.drawImage(base, 0, 0);
      drawOverlay(ctx, st, BASE, sc);
      ctx.restore();
      drawPlayerArrow(ctx, size / 2, size / 2, Math.PI, size * 0.06);
      // North indicator
      const a = st.heading - Math.PI - Math.PI / 2;
      const r = size / 2 - size * 0.07;
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${size * 0.08}px system-ui`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("N", size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [game]);

  return (
    <button
      onClick={onOpen}
      aria-label="Open map"
      className="relative block aspect-square w-[clamp(96px,18vh,170px)] rounded-full border-[3px] border-white/85 shadow-[0_4px_18px_rgba(0,0,0,0.45)] overflow-hidden bg-[#5f8f52]"
    >
      <canvas ref={ref} className="h-full w-full" />
    </button>
  );
}
