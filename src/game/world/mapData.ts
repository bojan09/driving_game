/**
 * Map layout for Solenne Bay — the single source of truth for roads, blocks,
 * regions and terrain height. Road meshes, colliders, traffic lanes, the
 * minimap and GPS routing are all derived from this module.
 *
 * Coordinates: metres. +x = east, +z = south, +y = up (three.js convention,
 * so "north" on the minimap is -z).
 */
import { smoothstep } from "../util/math";

export const X_LINES = [-480, -320, -160, 0, 160, 320] as const;
export const Z_LINES = [-480, -320, -160, 0, 160, 320, 480] as const;

export const ROAD_WIDTH = 15;
export const ROAD_HALF = ROAD_WIDTH / 2;
/** Lane centre offsets from the road centreline (right-hand traffic). */
export const LANE_OFFSETS = [2.0, 5.5] as const;
export const SIDEWALK_WIDTH = 4;
export const CURB_HEIGHT = 0.15;

/** Bounds of the flat, buildable area (city + off-road park). */
export const FLAT = { minX: -780, maxX: 345, minZ: -580, maxZ: 580 } as const;
export const COAST_X = 345; // beach starts here
export const WATER_LEVEL = -0.35;
export const TERRAIN_EXTENT = 1400; // terrain mesh covers [-E, E] on x and z

export type RegionId = "downtown" | "suburbs" | "waterfront" | "industrial" | "offroad" | "hills" | "beach";

export const REGION_NAMES: Record<RegionId, string> = {
  downtown: "Downtown Solenne",
  suburbs: "Palm Grove Suburbs",
  waterfront: "Seaside Boardwalk",
  industrial: "Ironworks District",
  offroad: "Dustbowl Off-road Park",
  hills: "Highland Hills",
  beach: "Solenne Beach",
};

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  /** Indices into X_LINES / Z_LINES. */
  i: number;
  j: number;
  edges: number[];
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  length: number;
  /** "ns" edges run along z, "ew" edges along x. Used by traffic signals. */
  axis: "ns" | "ew";
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

export function buildRoadGraph(): RoadGraph {
  const nodes: RoadNode[] = [];
  const edges: RoadEdge[] = [];
  const idAt = (i: number, j: number) => j * X_LINES.length + i;
  for (let j = 0; j < Z_LINES.length; j++) {
    for (let i = 0; i < X_LINES.length; i++) {
      nodes.push({ id: idAt(i, j), x: X_LINES[i], z: Z_LINES[j], i, j, edges: [] });
    }
  }
  const addEdge = (a: number, b: number, axis: "ns" | "ew") => {
    const na = nodes[a];
    const nb = nodes[b];
    const e: RoadEdge = { id: edges.length, a, b, length: Math.hypot(nb.x - na.x, nb.z - na.z), axis };
    edges.push(e);
    na.edges.push(e.id);
    nb.edges.push(e.id);
  };
  for (let j = 0; j < Z_LINES.length; j++) {
    for (let i = 0; i < X_LINES.length; i++) {
      if (i + 1 < X_LINES.length) addEdge(idAt(i, j), idAt(i + 1, j), "ew");
      if (j + 1 < Z_LINES.length) addEdge(idAt(i, j), idAt(i, j + 1), "ns");
    }
  }
  return { nodes, edges };
}

export const otherEnd = (e: RoadEdge, node: number) => (e.a === node ? e.b : e.a);

export interface Block {
  id: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  region: RegionId;
  /** Special use of the block, if any. */
  kind: "buildings" | "park" | "plaza";
}

/** Blocks between the road lines, inset by half a road width. */
export function buildBlocks(): Block[] {
  const blocks: Block[] = [];
  for (let j = 0; j + 1 < Z_LINES.length; j++) {
    for (let i = 0; i + 1 < X_LINES.length; i++) {
      const minX = X_LINES[i] + ROAD_HALF;
      const maxX = X_LINES[i + 1] - ROAD_HALF;
      const minZ = Z_LINES[j] + ROAD_HALF;
      const maxZ = Z_LINES[j + 1] - ROAD_HALF;
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      let region: RegionId;
      if (cx > 160) region = "waterfront";
      else if (cx < -320 && cz < 0) region = "industrial";
      else if (cz < 0) region = "downtown";
      else region = "suburbs";
      let kind: Block["kind"] = "buildings";
      // Central park in the middle of downtown, a neighbourhood park in the suburbs.
      if (i === 2 && j === 2) kind = "park";
      if (i === 1 && j === 4) kind = "park";
      // Open plaza used as the driving-school / parking-challenge lot.
      if (i === 3 && j === 3) kind = "plaza";
      blocks.push({ id: blocks.length, minX, maxX, minZ, maxZ, region, kind });
    }
  }
  return blocks;
}

/** Cheap deterministic value noise from summed sines (no texture lookups). */
export function hillNoise(x: number, z: number) {
  return (
    0.5 +
    0.25 * Math.sin(x * 0.0061 + 1.3) * Math.cos(z * 0.0053 - 0.7) +
    0.15 * Math.sin(x * 0.017 + z * 0.011) +
    0.1 * Math.cos(x * 0.031 - z * 0.027 + 2.1)
  );
}

/** Off-road park: a finer-resolution area of dirt mounds west of the city. */
export const OFFROAD = { minX: -760, maxX: -500, minZ: -540, maxZ: 540 } as const;

const MOUNDS: [number, number, number, number][] = [
  // x, z, radius, height
  [-600, -420, 45, 7],
  [-690, -300, 35, 5],
  [-560, -200, 30, 4],
  [-650, -120, 55, 9],
  [-700, 40, 40, 6],
  [-590, 110, 28, 3.5],
  [-640, 230, 50, 8],
  [-560, 330, 35, 5],
  [-700, 420, 45, 7],
];

export function offroadHeight(x: number, z: number): number {
  if (x < OFFROAD.minX || x > OFFROAD.maxX || z < OFFROAD.minZ || z > OFFROAD.maxZ) return 0;
  const edge = Math.min(x - OFFROAD.minX, OFFROAD.maxX - x, z - OFFROAD.minZ, OFFROAD.maxZ - z);
  const fade = smoothstep(0, 25, edge);
  let h = 0;
  for (const [mx, mz, r, mh] of MOUNDS) {
    const d2 = ((x - mx) ** 2 + (z - mz) ** 2) / (r * r);
    h += mh * Math.exp(-d2 * 2.2);
  }
  h += 0.35 * Math.sin(x * 0.21) * Math.cos(z * 0.17);
  return Math.max(0, h) * fade;
}

/** Terrain height at (x, z). Flat city, sloping beach to the east, hills elsewhere. */
export function terrainHeight(x: number, z: number): number {
  if (x >= OFFROAD.minX && x <= OFFROAD.maxX && z >= OFFROAD.minZ && z <= OFFROAD.maxZ) return offroadHeight(x, z);
  const dx = Math.max(FLAT.minX - x, 0, x - FLAT.maxX);
  const dz = Math.max(FLAT.minZ - z, 0, z - FLAT.maxZ);
  const outside = Math.hypot(dx, dz);
  const hills = smoothstep(0, 260, outside) * (18 + 40 * hillNoise(x, z));
  const landMask = 1 - smoothstep(330, 420, x);
  // Beach slopes from 0 at the coast to below sea level, then the sea floor.
  const beach = -smoothstep(COAST_X + 5, 450, x) * 2.4 - smoothstep(450, 700, x) * 5;
  return hills * landMask + beach;
}

export function regionAt(x: number, z: number): RegionId {
  if (x > COAST_X) return "beach";
  if (x < FLAT.minX || z < FLAT.minZ || z > FLAT.maxZ) return "hills";
  if (x < X_LINES[0] - ROAD_HALF) return "offroad";
  if (x > 160) return "waterfront";
  if (x < -320 && z < 0) return "industrial";
  if (z < 0) return "downtown";
  return "suburbs";
}

export interface RoadHit {
  edge: number;
  /** Distance along the edge from node a, metres. */
  t: number;
  /** Signed lateral offset from the centreline (positive = right of a->b). */
  lateral: number;
  distance: number;
}

/** Nearest point on the road network to (x, z). */
export function nearestRoad(graph: RoadGraph, x: number, z: number): RoadHit {
  let best: RoadHit = { edge: 0, t: 0, lateral: 0, distance: Infinity };
  for (const e of graph.edges) {
    const a = graph.nodes[e.a];
    const b = graph.nodes[e.b];
    const dx = (b.x - a.x) / e.length;
    const dz = (b.z - a.z) / e.length;
    const px = x - a.x;
    const pz = z - a.z;
    const t = Math.max(0, Math.min(e.length, px * dx + pz * dz));
    const cx = a.x + dx * t;
    const cz = a.z + dz * t;
    const d = Math.hypot(x - cx, z - cz);
    if (d < best.distance) {
      // right vector of (dx, dz) is (-dz, dx)
      best = { edge: e.id, t, lateral: px * -dz + pz * dx, distance: d };
    }
  }
  return best;
}

export function nearestNode(graph: RoadGraph, x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (const n of graph.nodes) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = n.id;
    }
  }
  return best;
}

/** Dijkstra over the road graph. Returns the node ids from `from` to `to` inclusive. */
export function findRoute(graph: RoadGraph, from: number, to: number): number[] {
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[from] = 0;
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    let ud = Infinity;
    for (let k = 0; k < n; k++) {
      if (!done[k] && dist[k] < ud) {
        ud = dist[k];
        u = k;
      }
    }
    if (u === -1 || u === to) break;
    done[u] = 1;
    for (const eid of graph.nodes[u].edges) {
      const e = graph.edges[eid];
      const v = otherEnd(e, u);
      const nd = ud + e.length;
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
      }
    }
  }
  if (from !== to && prev[to] === -1) return [];
  const path: number[] = [];
  for (let v = to; v !== -1; v = prev[v]) path.unshift(v);
  return path;
}
