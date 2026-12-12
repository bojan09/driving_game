import { describe, expect, it } from "vitest";
import {
  buildBlocks, buildRoadGraph, findRoute, nearestNode, nearestRoad, regionAt, terrainHeight,
  X_LINES, Z_LINES, ROAD_HALF,
} from "./mapData";

describe("road graph", () => {
  const g = buildRoadGraph();
  it("has a node per grid intersection and connected edges", () => {
    expect(g.nodes.length).toBe(X_LINES.length * Z_LINES.length);
    const expectedEdges = (X_LINES.length - 1) * Z_LINES.length + X_LINES.length * (Z_LINES.length - 1);
    expect(g.edges.length).toBe(expectedEdges);
    for (const n of g.nodes) expect(n.edges.length).toBeGreaterThanOrEqual(2);
  });
  it("routes between opposite corners with a Manhattan-length path", () => {
    const from = 0;
    const to = g.nodes.length - 1;
    const path = findRoute(g, from, to);
    expect(path[0]).toBe(from);
    expect(path[path.length - 1]).toBe(to);
    expect(path.length).toBe(X_LINES.length + Z_LINES.length - 1);
  });
  it("finds the nearest road and lane side", () => {
    const hit = nearestRoad(g, 3, 80); // just east of the x=0 road
    expect(hit.distance).toBeCloseTo(3, 5);
    const edge = g.edges[hit.edge];
    expect(edge.axis).toBe("ns");
    expect(Math.abs(hit.lateral)).toBeCloseTo(3, 5);
  });
  it("nearestNode returns an intersection", () => {
    const n = g.nodes[nearestNode(g, 158, -2)];
    expect([n.x, n.z]).toEqual([160, 0]);
  });
});

describe("blocks and regions", () => {
  it("creates blocks between roads that never overlap a road", () => {
    const blocks = buildBlocks();
    expect(blocks.length).toBe((X_LINES.length - 1) * (Z_LINES.length - 1));
    for (const b of blocks) {
      for (const x of X_LINES) expect(x <= b.minX - ROAD_HALF + 1e-9 || x >= b.maxX + ROAD_HALF - 1e-9).toBe(true);
    }
    expect(blocks.some((b) => b.kind === "park")).toBe(true);
  });
  it("classifies regions", () => {
    expect(regionAt(0, -200)).toBe("downtown");
    expect(regionAt(0, 200)).toBe("suburbs");
    expect(regionAt(250, 0)).toBe("waterfront");
    expect(regionAt(-400, -400)).toBe("industrial");
    expect(regionAt(-600, 0)).toBe("offroad");
    expect(regionAt(400, 0)).toBe("beach");
    expect(regionAt(-1000, 0)).toBe("hills");
  });
  it("keeps the city flat and the sea below water", () => {
    expect(terrainHeight(0, 0)).toBe(0);
    expect(terrainHeight(-770, 500)).toBe(0);
    expect(terrainHeight(-650, -120)).toBeGreaterThan(5);
    expect(terrainHeight(600, 0)).toBeLessThan(-2);
    expect(terrainHeight(-1100, 0)).toBeGreaterThan(10);
  });
});
