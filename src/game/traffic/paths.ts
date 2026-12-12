/**
 * Lane geometry for AI vehicles: straight lane segments along road edges and
 * quadratic-Bezier turns through intersections. Pure functions (tested).
 */
import { LANE_OFFSETS, otherEnd, ROAD_HALF, type RoadGraph } from "../world/mapData";

export interface Vec2 {
  x: number;
  z: number;
}

export interface Segment {
  kind: "straight" | "turn";
  p0: Vec2;
  p1: Vec2; // control point for turns (unused for straight)
  p2: Vec2;
  length: number;
  /** For straight segments: the edge being driven and the node at its end. */
  edge: number;
  toNode: number;
  fromNode: number;
}

export const STOP_GAP = 2.5; // stop line distance from the intersection edge

export function laneDir(graph: RoadGraph, from: number, to: number): Vec2 {
  const a = graph.nodes[from];
  const b = graph.nodes[to];
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
}

export function straightSegment(graph: RoadGraph, edge: number, from: number, lane: number): Segment {
  const e = graph.edges[edge];
  const to = otherEnd(e, from);
  const a = graph.nodes[from];
  const b = graph.nodes[to];
  const d = laneDir(graph, from, to);
  const r = { x: -d.z, z: d.x };
  const o = LANE_OFFSETS[lane];
  const inset = ROAD_HALF + STOP_GAP;
  const p0 = { x: a.x + d.x * inset + r.x * o, z: a.z + d.z * inset + r.z * o };
  const p2 = { x: b.x - d.x * inset + r.x * o, z: b.z - d.z * inset + r.z * o };
  return { kind: "straight", p0, p1: p0, p2, length: Math.hypot(p2.x - p0.x, p2.z - p0.z), edge, toNode: to, fromNode: from };
}

export function turnSegment(graph: RoadGraph, via: number, from: number, to: number, laneIn: number, laneOut: number): Segment {
  const n = graph.nodes[via];
  const d1 = laneDir(graph, from, via);
  const d2 = laneDir(graph, via, to);
  const r1 = { x: -d1.z, z: d1.x };
  const r2 = { x: -d2.z, z: d2.x };
  const o1 = LANE_OFFSETS[laneIn];
  const o2 = LANE_OFFSETS[laneOut];
  const inset = ROAD_HALF + STOP_GAP;
  const p0 = { x: n.x - d1.x * inset + r1.x * o1, z: n.z - d1.z * inset + r1.z * o1 };
  const p2 = { x: n.x + d2.x * inset + r2.x * o2, z: n.z + d2.z * inset + r2.z * o2 };
  const dot = d1.x * d2.x + d1.z * d2.z;
  let p1: Vec2;
  if (dot > 0.9) p1 = { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
  else {
    // Intersection of the two lane lines.
    p1 = { x: n.x + r1.x * o1 + r2.x * o2, z: n.z + r1.z * o1 + r2.z * o2 };
  }
  return { kind: "turn", p0, p1, p2, length: bezierLength(p0, p1, p2), edge: -1, toNode: to, fromNode: via };
}

export function bezierPoint(s: Segment, t: number, out: Vec2 = { x: 0, z: 0 }): Vec2 {
  if (s.kind === "straight") {
    out.x = s.p0.x + (s.p2.x - s.p0.x) * t;
    out.z = s.p0.z + (s.p2.z - s.p0.z) * t;
    return out;
  }
  const u = 1 - t;
  out.x = u * u * s.p0.x + 2 * u * t * s.p1.x + t * t * s.p2.x;
  out.z = u * u * s.p0.z + 2 * u * t * s.p1.z + t * t * s.p2.z;
  return out;
}

export function bezierTangent(s: Segment, t: number): Vec2 {
  let x: number, z: number;
  if (s.kind === "straight") {
    x = s.p2.x - s.p0.x;
    z = s.p2.z - s.p0.z;
  } else {
    x = 2 * (1 - t) * (s.p1.x - s.p0.x) + 2 * t * (s.p2.x - s.p1.x);
    z = 2 * (1 - t) * (s.p1.z - s.p0.z) + 2 * t * (s.p2.z - s.p1.z);
  }
  const l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
}

function bezierLength(p0: Vec2, p1: Vec2, p2: Vec2) {
  let len = 0;
  let px = p0.x;
  let pz = p0.z;
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x;
    const z = u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z;
    len += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
  }
  return len;
}

/** Choose the next node at an intersection: never U-turn unless it's a dead end. */
export function chooseNext(graph: RoadGraph, at: number, cameFrom: number, rand: number): number {
  const options = graph.nodes[at].edges.map((e) => otherEnd(graph.edges[e], at)).filter((n) => n !== cameFrom);
  if (options.length === 0) return cameFrom;
  return options[Math.floor(rand * options.length) % options.length];
}

export function edgeBetween(graph: RoadGraph, a: number, b: number): number {
  for (const e of graph.nodes[a].edges) if (otherEnd(graph.edges[e], a) === b) return e;
  return -1;
}
