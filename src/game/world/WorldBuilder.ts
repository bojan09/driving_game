/**
 * Builds the static world of Solenne Bay from mapData: terrain, roads,
 * sidewalks, buildings, props, coast and landmarks, plus matching Rapier
 * colliders. Geometry is merged per district/material to keep draw calls low.
 */
import * as THREE from "three";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import { GeoBuilder } from "../util/GeoBuilder";
import { createRng, type Rng } from "../util/rng";
import {
  buildBlocks,
  buildRoadGraph,
  COAST_X,
  CURB_HEIGHT,
  OFFROAD,
  ROAD_HALF,
  ROAD_WIDTH,
  SIDEWALK_WIDTH,
  TERRAIN_EXTENT,
  terrainHeight,
  WATER_LEVEL,
  X_LINES,
  Z_LINES,
  type Block,
  type RoadGraph,
} from "./mapData";
import {
  benchGeometry,
  bushGeometry,
  createInstanced,
  lampHeadGeometry,
  lampPoleGeometry,
  palmGeometry,
  pineGeometry,
  railPostGeometry,
  rockGeometry,
  sailboatGeometry,
  treeGeometry,
  umbrellaGeometry,
} from "./props";
import {
  dirtTexture,
  facadeTexture,
  grassTexture,
  detailTexture,
  intersectionTexture,
  plazaTexture,
  ROAD_REPEAT,
  roadTexture,
  sandTexture,
  sidewalkTexture,
} from "./textures";

type RAPIER = typeof RAPIER_NS;

export interface WorldQuality {
  anisotropy: number;
  shadows: boolean;
  /** 0..1 multiplier on decorative prop counts. */
  propDensity: number;
}

export interface WorldHandles {
  group: THREE.Group;
  graph: RoadGraph;
  blocks: Block[];
  /** Per-frame animation and day/night response. */
  update(dt: number, night: number, wetness: number): void;
  dispose(): void;
}

const PROMENADE = { minX: X_LINES[X_LINES.length - 1] + ROAD_HALF, maxX: COAST_X };
const PIER = { z: -100, halfWidth: 7, minX: COAST_X, maxX: 530, deckY: CURB_HEIGHT };
const JETTY = { z: 400, halfWidth: 4, minX: COAST_X, maxX: 470 };

export function buildWorld(R: RAPIER, world: RAPIER_NS.World, quality: WorldQuality, onProgress?: (p: number) => void): WorldHandles {
  const group = new THREE.Group();
  group.name = "world";
  const graph = buildRoadGraph();
  const blocks = buildBlocks();
  const disposables: { dispose(): void }[] = [];
  const animators: ((dt: number, night: number, wet: number) => void)[] = [];
  const fixed = world.createRigidBody(R.RigidBodyDesc.fixed());
  const cuboid = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, friction = 0.9) => {
    world.createCollider(
      R.ColliderDesc.cuboid((maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2)
        .setTranslation((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2)
        .setFriction(friction),
      fixed,
    );
  };
  const track = <T extends { dispose(): void }>(x: T) => {
    disposables.push(x);
    return x;
  };
  const A = quality.anisotropy;

  // ---------- Materials ----------
  const roadTex = track(roadTexture(A));
  const roadMat = track(new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const interTex = track(intersectionTexture(A));
  const interMat = track(new THREE.MeshStandardMaterial({ map: interTex, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const sidewalkTex = track(sidewalkTexture(A));
  const sidewalkMat = track(new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 0.95, vertexColors: true }));
  const curbMat = track(new THREE.MeshStandardMaterial({ color: 0xa9a49a, roughness: 0.9 }));
  const grassTex = track(grassTexture(A));
  const grassMat = track(new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, vertexColors: true }));
  const plazaTex = track(plazaTexture(A));
  const plazaMat = track(new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.95, vertexColors: true }));
  const sandTex = track(sandTexture(A));
  const dirtTex = track(dirtTexture(A));
  const roofMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, vertexColors: true }));
  const propMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  const propMatDouble = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
  const lampHeadMat = track(new THREE.MeshStandardMaterial({ color: 0xf3f0e6, emissive: 0xffd9a0, emissiveIntensity: 0 }));
  const facadeStyles = (["glass", "office", "residential", "warehouse"] as const).map((style) => {
    const tex = facadeTexture(style, A);
    track(tex.map);
    track(tex.emissive);
    return track(
      new THREE.MeshStandardMaterial({
        map: tex.map,
        emissiveMap: tex.emissive,
        emissive: 0xffffff,
        emissiveIntensity: 0,
        roughness: style === "glass" ? 0.25 : 0.8,
        metalness: style === "glass" ? 0.35 : 0,
        vertexColors: true,
      }),
    );
  });
  const [glassMat, officeMat, residentialMat, warehouseMat] = facadeStyles;
  const windowMats = [glassMat, officeMat, residentialMat];

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], opts: { cast?: boolean; receive?: boolean } = {}) => {
    track(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = !!opts.cast && quality.shadows;
    m.receiveShadow = opts.receive ?? true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    group.add(m);
    return m;
  };

  // ---------- Terrain ----------
  onProgress?.(0.1);
  {
    const cell = 20;
    const n = Math.round((TERRAIN_EXTENT * 2) / cell);
    const verts = n + 1;
    const positions = new Float32Array(verts * verts * 3);
    const colors = new Float32Array(verts * verts * 3);
    const uvs = new Float32Array(verts * verts * 2);
    const c = new THREE.Color();
    const grass = new THREE.Color(0x7fa356);
    const dryGrass = new THREE.Color(0xa9a365);
    const rock = new THREE.Color(0x8e8576);
    const sand = new THREE.Color(0xe8d6a8);
    const wetSand = new THREE.Color(0xb59e70);
    for (let j = 0; j < verts; j++) {
      for (let i = 0; i < verts; i++) {
        const x = -TERRAIN_EXTENT + i * cell;
        const z = -TERRAIN_EXTENT + j * cell;
        const h = terrainHeight(x, z);
        const k = j * verts + i;
        positions.set([x, h, z], k * 3);
        uvs.set([x / 8, z / 8], k * 2);
        if (x >= COAST_X - 6) c.copy(h < WATER_LEVEL + 0.3 ? wetSand : sand);
        else if (h > 45) c.copy(rock);
        else c.copy(grass).lerp(dryGrass, Math.min(1, Math.max(0, (h - 10) / 30)));
        colors.set([c.r, c.g, c.b], k * 3);
      }
    }
    const index: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x0 = -TERRAIN_EXTENT + i * cell;
        const z0 = -TERRAIN_EXTENT + j * cell;
        // Hole where the higher-resolution off-road mesh sits.
        if (x0 >= OFFROAD.minX && x0 + cell <= OFFROAD.maxX && z0 >= OFFROAD.minZ && z0 + cell <= OFFROAD.maxZ) continue;
        const a = j * verts + i;
        const b = a + 1;
        const cc = a + verts;
        const d = cc + 1;
        index.push(a, cc, b, b, cc, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const terrainMat = track(new THREE.MeshStandardMaterial({ map: track(detailTexture(A)), vertexColors: true, roughness: 1 }));
    // Use neutral detail: grass texture tinted by vertex colour reads well on sand and rock too.
    terrainMat.color.setRGB(1.25, 1.2, 1.25);
    addMesh(geo, terrainMat);
    world.createCollider(R.ColliderDesc.trimesh(positions, new Uint32Array(index)).setFriction(0.9), fixed);

    // Off-road park at 4 m resolution.
    const oc = 4;
    const nx = Math.round((OFFROAD.maxX - OFFROAD.minX) / oc);
    const nz = Math.round((OFFROAD.maxZ - OFFROAD.minZ) / oc);
    const opos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const ouv = new Float32Array((nx + 1) * (nz + 1) * 2);
    const ocol = new Float32Array((nx + 1) * (nz + 1) * 3);
    const dirt = new THREE.Color(0xc59a6a);
    const dirtDark = new THREE.Color(0x9e7a52);
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = OFFROAD.minX + i * oc;
        const z = OFFROAD.minZ + j * oc;
        const h = terrainHeight(x, z);
        const k = j * (nx + 1) + i;
        opos.set([x, h, z], k * 3);
        ouv.set([x / 6, z / 6], k * 2);
        c.copy(dirt).lerp(dirtDark, Math.min(1, h / 8));
        const edge = Math.min(x - OFFROAD.minX, OFFROAD.maxX - x, z - OFFROAD.minZ, OFFROAD.maxZ - z);
        if (edge < 12) c.lerp(grass, 1 - edge / 12);
        ocol.set([c.r, c.g, c.b], k * 3);
      }
    }
    const oidx: number[] = [];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const cc = a + nx + 1;
        const d = cc + 1;
        oidx.push(a, cc, b, b, cc, d);
      }
    }
    const ogeo = new THREE.BufferGeometry();
    ogeo.setAttribute("position", new THREE.BufferAttribute(opos, 3));
    ogeo.setAttribute("uv", new THREE.BufferAttribute(ouv, 2));
    ogeo.setAttribute("color", new THREE.BufferAttribute(ocol, 3));
    ogeo.setIndex(oidx);
    ogeo.computeVertexNormals();
    addMesh(ogeo, track(new THREE.MeshStandardMaterial({ map: dirtTex, vertexColors: true, roughness: 1 })));
    world.createCollider(R.ColliderDesc.trimesh(opos, new Uint32Array(oidx)).setFriction(0.8), fixed);

    // Beach sand detail layer (visual only, sits on the terrain).
    void sandTex;
  }

  // ---------- Roads ----------
  onProgress?.(0.25);
  {
    const roads = new GeoBuilder();
    const inters = new GeoBuilder();
    const y = 0.03;
    for (const e of graph.edges) {
      const a = graph.nodes[e.a];
      const b = graph.nodes[e.b];
      const dx = (b.x - a.x) / e.length;
      const dz = (b.z - a.z) / e.length;
      const rx = -dz; // right vector
      const rz = dx;
      const sx = a.x + dx * ROAD_HALF;
      const sz = a.z + dz * ROAD_HALF;
      const ex = b.x - dx * ROAD_HALF;
      const ez = b.z - dz * ROAD_HALF;
      const len = e.length - ROAD_WIDTH;
      const v = len / ROAD_REPEAT;
      // left edge (u=0) is -right
      roads.quad(
        0,
        { x: sx - rx * ROAD_HALF, y, z: sz - rz * ROAD_HALF },
        { x: sx + rx * ROAD_HALF, y, z: sz + rz * ROAD_HALF },
        { x: ex + rx * ROAD_HALF, y, z: ez + rz * ROAD_HALF },
        { x: ex - rx * ROAD_HALF, y, z: ez - rz * ROAD_HALF },
        [0, 0, 1, 0, 1, v, 0, v],
      );
    }
    for (const n of graph.nodes) {
      inters.quad(
        0,
        { x: n.x - ROAD_HALF, y, z: n.z + ROAD_HALF },
        { x: n.x + ROAD_HALF, y, z: n.z + ROAD_HALF },
        { x: n.x + ROAD_HALF, y, z: n.z - ROAD_HALF },
        { x: n.x - ROAD_HALF, y, z: n.z - ROAD_HALF },
        [0, 0, 1, 0, 1, 1, 0, 1],
      );
    }
    const roadMesh = addMesh(roads.build(), roadMat);
    roadMesh.geometry.computeVertexNormals();
    // GeoBuilder quads face up only if CCW from above; ensure correct by using DoubleSide-free check:
    roadMat.side = THREE.DoubleSide;
    interMat.side = THREE.DoubleSide;
    addMesh(inters.build(), interMat);
    // Asphalt under the whole road grid is the flat terrain (y = 0) — no extra colliders needed.
  }

  // ---------- Blocks: sidewalks + inner ground ----------
  onProgress?.(0.4);
  const rng = createRng(1337);
  {
    const slabs = new GeoBuilder();
    const lawns = new GeoBuilder();
    const plazas = new GeoBuilder();
    const white = new THREE.Color(1, 1, 1);
    for (const b of blocks) {
      slabs.box(b.minX, 0, b.minZ, b.maxX, CURB_HEIGHT, b.maxZ, { uScale: 4, vScale: 4, topScale: 4, topGroup: 0, color: white });
      cuboid(b.minX, -0.5, b.minZ, b.maxX, CURB_HEIGHT, b.maxZ);
      const inner = { minX: b.minX + SIDEWALK_WIDTH, maxX: b.maxX - SIDEWALK_WIDTH, minZ: b.minZ + SIDEWALK_WIDTH, maxZ: b.maxZ - SIDEWALK_WIDTH };
      const y = CURB_HEIGHT + 0.01;
      const target = b.kind === "park" || b.region === "suburbs" ? lawns : plazas;
      const tint =
        b.region === "industrial" ? new THREE.Color(0.72, 0.72, 0.74) : b.kind === "plaza" ? new THREE.Color(0.95, 0.93, 0.9) : white;
      target.quad(
        0,
        { x: inner.minX, y, z: inner.maxZ },
        { x: inner.maxX, y, z: inner.maxZ },
        { x: inner.maxX, y, z: inner.minZ },
        { x: inner.minX, y, z: inner.minZ },
        [inner.minX / 6, inner.maxZ / 6, inner.maxX / 6, inner.maxZ / 6, inner.maxX / 6, inner.minZ / 6, inner.minX / 6, inner.minZ / 6],
        tint,
      );
    }
    // Promenade along the coast + pier + jetty decks.
    slabs.box(PROMENADE.minX, 0, Z_LINES[0] - 120, PROMENADE.maxX, CURB_HEIGHT, Z_LINES[Z_LINES.length - 1] + 120, {
      uScale: 4,
      vScale: 4,
      topScale: 4,
      topGroup: 0,
      color: new THREE.Color(1.0, 0.95, 0.88),
    });
    cuboid(PROMENADE.minX, -0.5, Z_LINES[0] - 120, PROMENADE.maxX, CURB_HEIGHT, Z_LINES[Z_LINES.length - 1] + 120);
    slabs.box(PIER.minX, -3, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY, PIER.z + PIER.halfWidth, {
      uScale: 4, vScale: 4, topScale: 3, topGroup: 0, color: new THREE.Color(0.85, 0.7, 0.55),
    });
    cuboid(PIER.minX, -3, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY, PIER.z + PIER.halfWidth);
    slabs.box(JETTY.minX, -3, JETTY.z - JETTY.halfWidth, JETTY.maxX, 0.6, JETTY.z + JETTY.halfWidth, {
      uScale: 4, vScale: 4, topScale: 3, topGroup: 0, color: new THREE.Color(0.75, 0.74, 0.72),
    });
    cuboid(JETTY.minX, -3, JETTY.z - JETTY.halfWidth, JETTY.maxX, 0.6, JETTY.z + JETTY.halfWidth);
    addMesh(slabs.build(), sidewalkMat);
    addMesh(lawns.build(), grassMat);
    addMesh(plazas.build(), plazaMat);
    void curbMat;
  }

  // ---------- Buildings ----------
  onProgress?.(0.55);
  {
    // One builder per facade style; walls + roofs in two groups each.
    const builders = { glass: new GeoBuilder(), office: new GeoBuilder(), residential: new GeoBuilder(), warehouse: new GeoBuilder() };
    const base = CURB_HEIGHT;
    const addBuilding = (
      style: keyof typeof builders,
      minX: number,
      minZ: number,
      maxX: number,
      maxZ: number,
      height: number,
      tint: THREE.Color,
      roofTint: THREE.Color,
      gable = false,
    ) => {
      const bay = style === "glass" ? 3.2 : style === "warehouse" ? 6 : 4;
      const floor = style === "warehouse" ? height : 3.4;
      const gb = builders[style];
      gb.box(minX, base, minZ, maxX, base + height, maxZ, { uScale: bay * 4, vScale: floor * 4, topScale: 10, topGroup: 1, color: tint });
      if (gable) gb.gableRoof(minX, minZ, maxX, maxZ, base + height, Math.min(maxX - minX, maxZ - minZ) * 0.35, roofTint);
      else if (style === "glass" && height > 40) {
        // Crown: smaller box on top for a more interesting skyline.
        const ix = (maxX - minX) * 0.2;
        const iz = (maxZ - minZ) * 0.2;
        gb.box(minX + ix, base + height, minZ + iz, maxX - ix, base + height + Math.min(10, height * 0.12), maxZ - iz, {
          uScale: bay * 4, vScale: floor * 4, topScale: 10, topGroup: 1, color: tint,
        });
      }
      cuboid(minX, 0, minZ, maxX, base + height, maxZ, 0.6);
    };

    for (const b of blocks) {
      const r = createRng(b.id * 7919 + 17);
      const inner = { minX: b.minX + SIDEWALK_WIDTH + 1, maxX: b.maxX - SIDEWALK_WIDTH - 1, minZ: b.minZ + SIDEWALK_WIDTH + 1, maxZ: b.maxZ - SIDEWALK_WIDTH - 1 };
      if (b.kind !== "buildings") continue;
      const W = inner.maxX - inner.minX;
      const D = inner.maxZ - inner.minZ;
      if (b.region === "downtown" || b.region === "waterfront") {
        // Grid of lots; towers taller towards the downtown core.
        const cols = 3;
        const rows = 3;
        const lw = W / cols;
        const ld = D / rows;
        const cx = (b.minX + b.maxX) / 2;
        const cz = (b.minZ + b.maxZ) / 2;
        const core = Math.max(0, 1 - Math.hypot(cx - 0, cz + 240) / 420);
        for (let i = 0; i < cols; i++) {
          for (let j = 0; j < rows; j++) {
            if (i === 1 && j === 1 && r.chance(0.6)) continue; // courtyard
            const gap = r.range(2, 5);
            const x0 = inner.minX + i * lw + gap / 2;
            const z0 = inner.minZ + j * ld + gap / 2;
            const x1 = x0 + lw - gap;
            const z1 = z0 + ld - gap;
            let style: "glass" | "office" | "residential";
            let h: number;
            if (b.region === "downtown") {
              style = r.chance(0.55 + core * 0.3) ? "glass" : "office";
              h = r.range(18, 40) + core * r.range(30, 95);
            } else {
              style = r.chance(0.5) ? "residential" : "office";
              h = r.range(10, 28);
            }
            const tint = pickTint(r, style);
            addBuilding(style, x0, z0, x1, z1, h, tint, new THREE.Color(0.55, 0.56, 0.58));
          }
        }
      } else if (b.region === "industrial") {
        const n = 2;
        for (let i = 0; i < n; i++) {
          const z0 = inner.minZ + (i * D) / n + 6;
          const z1 = inner.minZ + ((i + 1) * D) / n - 6;
          addBuilding("warehouse", inner.minX + 6, z0, inner.maxX - r.range(20, 40), z1, r.range(9, 15), pickTint(r, "warehouse"), new THREE.Color(0.6, 0.62, 0.65));
        }
      } else {
        // Suburbs: houses around the perimeter facing the street.
        const lot = 22;
        const houseTint = () => pickTint(r, "residential");
        const roofColors = [new THREE.Color(0.62, 0.3, 0.24), new THREE.Color(0.35, 0.37, 0.42), new THREE.Color(0.5, 0.36, 0.28), new THREE.Color(0.28, 0.42, 0.5)];
        const placeRow = (along: "x" | "z", fixedMin: number, fixedMax: number, from: number, to: number) => {
          for (let p = from; p + lot <= to; p += lot) {
            if (r.chance(0.12)) continue;
            const w = r.range(11, 15);
            const d = r.range(9, 12);
            const o = (lot - w) / 2;
            const h = r.range(5.5, 7.5);
            if (along === "x") {
              const zc = (fixedMin + fixedMax) / 2;
              addBuilding("residential", p + o, zc - d / 2, p + o + w, zc + d / 2, h, houseTint(), r.pick(roofColors), true);
            } else {
              const xc = (fixedMin + fixedMax) / 2;
              addBuilding("residential", xc - d / 2, p + o, xc + d / 2, p + o + w, h, houseTint(), r.pick(roofColors), true);
            }
          }
        };
        placeRow("x", inner.minZ + 2, inner.minZ + 20, inner.minX + 2, inner.maxX - 2);
        placeRow("x", inner.maxZ - 20, inner.maxZ - 2, inner.minX + 2, inner.maxX - 2);
        placeRow("z", inner.minX + 2, inner.minX + 20, inner.minZ + 26, inner.maxZ - 26);
        placeRow("z", inner.maxX - 20, inner.maxX - 2, inner.minZ + 26, inner.maxZ - 26);
      }
    }
    // Landmark: Home Garage building next to the promenade marker is part of the waterfront block.
    const styleMat = { glass: glassMat, office: officeMat, residential: residentialMat, warehouse: warehouseMat };
    for (const [style, gb] of Object.entries(builders) as [keyof typeof builders, GeoBuilder][]) {
      if (gb.isEmpty) continue;
      addMesh(gb.build(), [styleMat[style], roofMat], { cast: true });
    }
  }

  // ---------- Props ----------
  onProgress?.(0.7);
  {
    const density = quality.propDensity;
    const palms: { x: number; y: number; z: number; rot: number; scale: number }[] = [];
    const trees: typeof palms = [];
    const pines: typeof palms = [];
    const bushes: typeof palms = [];
    const lamps: typeof palms = [];
    const benches: typeof palms = [];
    const rocks: typeof palms = [];
    const y = CURB_HEIGHT;

    // Street lamps along every road edge (both sides), facing the road.
    for (const e of graph.edges) {
      const a = graph.nodes[e.a];
      const b = graph.nodes[e.b];
      const dx = (b.x - a.x) / e.length;
      const dz = (b.z - a.z) / e.length;
      const spacing = 36;
      for (let t = ROAD_HALF + 14; t < e.length - ROAD_HALF - 8; t += spacing) {
        for (const side of [-1, 1]) {
          const off = ROAD_HALF + 0.8;
          const x = a.x + dx * t + -dz * off * side;
          const z = a.z + dz * t + dx * off * side;
          if (x > PROMENADE.minX - 1 && side === 1 && e.axis === "ns" && a.x === X_LINES[X_LINES.length - 1]) continue;
          // Arm points towards the road centre.
          const rot = Math.atan2(dz * side, -dx * side) + Math.PI;
          lamps.push({ x, y, z, rot: rot + Math.PI / 2 - Math.PI / 2, scale: 1 });
        }
      }
    }
    // Lamp arm geometry points +x; rotate so +x faces road centre.
    for (const l of lamps) {
      const toCenter = nearestAxisDir(graph, l.x, l.z);
      l.rot = Math.atan2(-toCenter.z, toCenter.x);
    }

    // Palms on the promenade and waterfront sidewalks.
    for (let z = Z_LINES[0] - 100; z < Z_LINES[Z_LINES.length - 1] + 100; z += 22 / Math.max(0.4, density)) {
      if (Math.abs(z - PIER.z) < 12) continue;
      palms.push({ x: PROMENADE.maxX - 2.5, y, z, rot: rng.range(0, 6.28), scale: rng.range(0.85, 1.2) });
      palms.push({ x: PROMENADE.minX + 2.0, y, z: z + 11, rot: rng.range(0, 6.28), scale: rng.range(0.8, 1.1) });
    }
    for (const b of blocks) {
      const inner = { minX: b.minX + SIDEWALK_WIDTH, maxX: b.maxX - SIDEWALK_WIDTH, minZ: b.minZ + SIDEWALK_WIDTH, maxZ: b.maxZ - SIDEWALK_WIDTH };
      const r = createRng(b.id * 31 + 5);
      if (b.region === "waterfront" || b.region === "downtown") {
        // Sidewalk trees every ~30 m.
        for (let x = b.minX + 12; x < b.maxX - 8; x += 30) {
          const list = b.region === "waterfront" ? palms : trees;
          list.push({ x, y, z: b.minZ + 2, rot: r.range(0, 6), scale: r.range(0.7, 0.9) });
          list.push({ x, y, z: b.maxZ - 2, rot: r.range(0, 6), scale: r.range(0.7, 0.9) });
        }
      }
      if (b.kind === "park") {
        const n = Math.round(45 * density);
        for (let i = 0; i < n; i++) {
          const x = r.range(inner.minX + 4, inner.maxX - 4);
          const z = r.range(inner.minZ + 4, inner.maxZ - 4);
          // keep a cross-shaped path clear
          if (Math.abs(x - (inner.minX + inner.maxX) / 2) < 6 || Math.abs(z - (inner.minZ + inner.maxZ) / 2) < 6) continue;
          (r.chance(0.7) ? trees : bushes).push({ x, y, z, rot: r.range(0, 6), scale: r.range(0.8, 1.3) });
        }
        for (let i = 0; i < 10; i++) {
          const cx = (inner.minX + inner.maxX) / 2;
          const cz = (inner.minZ + inner.maxZ) / 2;
          benches.push({ x: cx + (i % 2 ? 7.5 : -7.5), y, z: cz - 40 + i * 9, rot: i % 2 ? -Math.PI / 2 : Math.PI / 2, scale: 1 });
        }
      }
      if (b.region === "suburbs" && b.kind === "buildings") {
        const n = Math.round(26 * density);
        for (let i = 0; i < n; i++) {
          const x = r.range(inner.minX + 24, inner.maxX - 24);
          const z = r.range(inner.minZ + 24, inner.maxZ - 24);
          (r.chance(0.6) ? trees : bushes).push({ x, y, z, rot: r.range(0, 6), scale: r.range(0.8, 1.2) });
        }
        // front-yard trees along sidewalks
        for (let x = b.minX + 10; x < b.maxX - 6; x += 24) {
          trees.push({ x, y, z: b.minZ + 2.2, rot: r.range(0, 6), scale: r.range(0.6, 0.8) });
          trees.push({ x, y, z: b.maxZ - 2.2, rot: r.range(0, 6), scale: r.range(0.6, 0.8) });
        }
      }
    }
    // Hills: pines and rocks scattered on the terrain outside the city.
    const hillRng = createRng(99);
    const pineCount = Math.round(900 * density);
    for (let i = 0; i < pineCount; i++) {
      const x = hillRng.range(-TERRAIN_EXTENT + 50, 330);
      const z = hillRng.range(-TERRAIN_EXTENT + 50, TERRAIN_EXTENT - 50);
      const inCity = x > -800 && z > -600 && z < 600;
      if (inCity) continue;
      const h = terrainHeight(x, z);
      if (h < 2) continue;
      pines.push({ x, y: h - 0.3, z, rot: hillRng.range(0, 6), scale: hillRng.range(0.9, 1.8) });
    }
    for (let i = 0; i < 90 * density; i++) {
      const x = hillRng.range(OFFROAD.minX + 10, OFFROAD.maxX - 10);
      const z = hillRng.range(OFFROAD.minZ + 10, OFFROAD.maxZ - 10);
      rocks.push({ x, y: terrainHeight(x, z), z, rot: hillRng.range(0, 6), scale: hillRng.range(0.6, 2) });
    }
    group.add(createInstanced(track(palmGeometry()), propMatDouble, palms, { castShadow: quality.shadows }));
    group.add(createInstanced(track(treeGeometry()), propMat, trees, { castShadow: quality.shadows }));
    group.add(createInstanced(track(pineGeometry()), propMat, pines));
    group.add(createInstanced(track(bushGeometry()), propMat, bushes));
    group.add(createInstanced(track(lampPoleGeometry()), propMat, lamps, { castShadow: quality.shadows }));
    group.add(createInstanced(track(lampHeadGeometry()), lampHeadMat, lamps));
    group.add(createInstanced(track(benchGeometry()), propMat, benches));
    group.add(createInstanced(track(rockGeometry()), propMat, rocks, { receiveShadow: true }));
    // Rocks are solid.
    for (const r of rocks) {
      world.createCollider(R.ColliderDesc.ball(0.9 * (r.scale ?? 1)).setTranslation(r.x, r.y, r.z), fixed);
    }
    // Tree trunks and lamp poles are solid (thin cylinders).
    for (const t of [...palms, ...trees]) {
      world.createCollider(R.ColliderDesc.cylinder(3, 0.3).setTranslation(t.x, t.y + 3, t.z), fixed);
    }
    for (const l of lamps) {
      world.createCollider(R.ColliderDesc.cylinder(3.5, 0.15).setTranslation(l.x, l.y + 3.5, l.z), fixed);
    }

    // Promenade railing and beach umbrellas.
    const rails: typeof palms = [];
    for (let z = Z_LINES[0] - 120; z < Z_LINES[Z_LINES.length - 1] + 116; z += 4) {
      if (Math.abs(z - PIER.z) < PIER.halfWidth + 2 || Math.abs(z - JETTY.z) < JETTY.halfWidth + 2) continue;
      rails.push({ x: PROMENADE.maxX - 0.3, y, z, rot: 0, scale: 1 });
    }
    group.add(createInstanced(track(railPostGeometry()), propMat, rails));
    // Low invisible wall so cars don't fall onto the sand from the promenade, with gaps at pier/jetty.
    const railSegs: [number, number][] = [
      [Z_LINES[0] - 120, PIER.z - PIER.halfWidth - 2],
      [PIER.z + PIER.halfWidth + 2, JETTY.z - JETTY.halfWidth - 2],
      [JETTY.z + JETTY.halfWidth + 2, Z_LINES[Z_LINES.length - 1] + 120],
    ];
    for (const [z0, z1] of railSegs) cuboid(PROMENADE.maxX - 0.4, 0, z0, PROMENADE.maxX - 0.2, 1.1, z1);

    const umbrellas: { x: number; y: number; z: number; rot: number; color: THREE.Color }[] = [];
    const ucolors = ["#e8483f", "#f2b632", "#2f8fd8", "#33b28a", "#ef7aa6", "#ffffff"];
    const ur = createRng(404);
    for (let i = 0; i < 70 * density; i++) {
      const x = ur.range(COAST_X + 12, 405);
      const z = ur.range(-500, 500);
      if (Math.abs(z - PIER.z) < 20) continue;
      umbrellas.push({ x, y: terrainHeight(x, z), z, rot: ur.range(0, 6), color: new THREE.Color(ur.pick(ucolors)) });
    }
    group.add(createInstanced(track(umbrellaGeometry()), propMatDouble, umbrellas));

    // Sailboats bobbing offshore.
    const boats = createInstanced(
      track(sailboatGeometry()),
      propMatDouble,
      Array.from({ length: 9 }, (_, i) => ({ x: 560 + (i % 3) * 140 + ur.range(-30, 30), y: WATER_LEVEL, z: -420 + i * 100 + ur.range(-20, 20), rot: ur.range(0, 6) })),
    );
    group.add(boats);
    const boatBase = Array.from({ length: boats.count }, (_, i) => {
      const m = new THREE.Matrix4();
      boats.getMatrixAt(i, m);
      return m;
    });
    let boatT = 0;
    const bm = new THREE.Matrix4();
    const bq = new THREE.Quaternion();
    animators.push((dt) => {
      boatT += dt;
      for (let i = 0; i < boats.count; i++) {
        bq.setFromEuler(new THREE.Euler(Math.sin(boatT * 0.9 + i) * 0.06, 0, Math.cos(boatT * 0.7 + i * 2) * 0.08));
        bm.makeRotationFromQuaternion(bq).premultiply(boatBase[i]);
        bm.elements[13] += Math.sin(boatT * 1.1 + i) * 0.15;
        boats.setMatrixAt(i, bm);
      }
      boats.instanceMatrix.needsUpdate = true;
    });

    // Lamps glow at night.
    animators.push((_dt, night) => {
      lampHeadMat.emissiveIntensity = night > 0.35 ? 2.2 * night : 0;
    });
  }

  // ---------- Landmarks: Ferris wheel, lighthouse, pier pillars, mountains ----------
  onProgress?.(0.85);
  {
    const wheel = new THREE.Group();
    const wheelR = 22;
    const ringMat = track(new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.4, metalness: 0.3 }));
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(wheelR, 0.35, 6, 48)), ringMat);
    const ring2 = ring.clone();
    ring.position.z = -1.2;
    ring2.position.z = 1.2;
    wheel.add(ring, ring2);
    const spokeGeo = track(new THREE.CylinderGeometry(0.12, 0.12, wheelR * 2, 5));
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Mesh(spokeGeo, ringMat);
      s.rotation.z = (i / 12) * Math.PI;
      wheel.add(s);
    }
    const cabinGeo = track(new THREE.BoxGeometry(2.2, 2.2, 2.2));
    const cabinColors = [0xe8483f, 0xf2b632, 0x2f8fd8, 0x33b28a, 0xef7aa6, 0x8b5cf6];
    const cabins: THREE.Mesh[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const cab = new THREE.Mesh(cabinGeo, track(new THREE.MeshStandardMaterial({ color: cabinColors[i % cabinColors.length], roughness: 0.5, emissive: cabinColors[i % cabinColors.length], emissiveIntensity: 0 })));
      cab.position.set(Math.cos(a) * wheelR, Math.sin(a) * wheelR, 0);
      wheel.add(cab);
      cabins.push(cab);
    }
    const wheelBase = new THREE.Group();
    wheelBase.position.set(495, PIER.deckY + wheelR + 3, PIER.z);
    wheelBase.rotation.y = Math.PI / 2;
    wheelBase.add(wheel);
    const legGeo = track(new THREE.CylinderGeometry(0.4, 0.6, wheelR + 4, 6));
    for (const [sx, sz] of [[-6, -2.5], [6, -2.5], [-6, 2.5], [6, 2.5]]) {
      const leg = new THREE.Mesh(legGeo, ringMat);
      leg.position.set(sx * 0.5, -(wheelR + 3) / 2, sz);
      leg.rotation.z = sx > 0 ? -0.22 : 0.22;
      wheelBase.add(leg);
    }
    group.add(wheelBase);
    cuboid(490, 0, PIER.z - 3, 500, 30, PIER.z + 3);
    animators.push((dt, night) => {
      wheel.rotation.z += dt * 0.05;
      for (const c of cabins) {
        c.rotation.z = -wheel.rotation.z;
        (c.material as THREE.MeshStandardMaterial).emissiveIntensity = night * 0.9;
      }
    });

    // Pier pillars.
    const pillars: { x: number; y: number; z: number }[] = [];
    for (let x = PIER.minX + 6; x < PIER.maxX; x += 10) {
      pillars.push({ x, y: -4, z: PIER.z - PIER.halfWidth + 0.5 }, { x, y: -4, z: PIER.z + PIER.halfWidth - 0.5 });
    }
    const pillarGeo = track(new THREE.CylinderGeometry(0.35, 0.35, 4, 6));
    pillarGeo.translate(0, 2, 0);
    group.add(createInstanced(pillarGeo, track(new THREE.MeshStandardMaterial({ color: 0x6b5a48, roughness: 0.9 })), pillars));
    // Pier railings (solid) along both sides.
    cuboid(PIER.minX + 2, PIER.deckY, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY + 1.1, PIER.z - PIER.halfWidth + 0.3);
    cuboid(PIER.minX + 2, PIER.deckY, PIER.z + PIER.halfWidth - 0.3, PIER.maxX, PIER.deckY + 1.1, PIER.z + PIER.halfWidth);
    cuboid(PIER.maxX - 0.3, PIER.deckY, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY + 1.1, PIER.z + PIER.halfWidth);
    const pierRails: { x: number; y: number; z: number; rot: number }[] = [];
    for (let x = PIER.minX + 2; x < PIER.maxX - 2; x += 4) {
      pierRails.push({ x, y: PIER.deckY, z: PIER.z - PIER.halfWidth + 0.15, rot: Math.PI / 2 });
      pierRails.push({ x, y: PIER.deckY, z: PIER.z + PIER.halfWidth - 0.15, rot: Math.PI / 2 });
    }
    group.add(createInstanced(track(railPostGeometry()), propMat, pierRails));

    // Lighthouse at the end of the jetty.
    const lh = new THREE.Group();
    const towerGeo = track(new THREE.CylinderGeometry(2.2, 3.2, 20, 16));
    const stripeTex = (() => {
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 64;
      const ctx = c.getContext("2d")!;
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 ? "#ffffff" : "#d8352a";
        ctx.fillRect(0, i * 16, 16, 16);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return track(t);
    })();
    const tower = new THREE.Mesh(towerGeo, track(new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6 })));
    tower.position.y = 10.6;
    tower.castShadow = quality.shadows;
    const lampMat = track(new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xfff0b0, emissiveIntensity: 0.3 }));
    const lamp = new THREE.Mesh(track(new THREE.CylinderGeometry(1.8, 1.8, 2.4, 12)), lampMat);
    lamp.position.y = 21.8;
    const cap = new THREE.Mesh(track(new THREE.ConeGeometry(2.4, 2.2, 12)), track(new THREE.MeshStandardMaterial({ color: 0x2b2f36 })));
    cap.position.y = 24.1;
    lh.add(tower, lamp, cap);
    lh.position.set(JETTY.maxX - 6, 0.6, JETTY.z);
    group.add(lh);
    world.createCollider(R.ColliderDesc.cylinder(10, 3.2).setTranslation(JETTY.maxX - 6, 10.6, JETTY.z), fixed);
    animators.push((_dt, night) => {
      lampMat.emissiveIntensity = 0.3 + night * 4;
    });

    // Distant mountain range (no collision; beyond the playable hills).
    const mountains = new THREE.Group();
    const mr = createRng(2024);
    const mGeoParts: THREE.BufferGeometry[] = [];
    const placeMountain = (x: number, z: number, h: number, r: number) => {
      const g = new THREE.ConeGeometry(r, h, 11, 6);
      const pos = g.getAttribute("position") as THREE.BufferAttribute;
      const cols = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const py = pos.getY(i);
        const k = (py + h / 2) / h;
        if (k > 0.02 && k < 0.98) {
          pos.setX(i, pos.getX(i) * mr.range(0.85, 1.15));
          pos.setZ(i, pos.getZ(i) * mr.range(0.85, 1.15));
          pos.setY(i, py + mr.range(-0.05, 0.05) * h);
        }
        const snow = k > 0.8;
        const c = snow ? new THREE.Color(0.95, 0.96, 1) : new THREE.Color(0.24, 0.34, 0.26).lerp(new THREE.Color(0.46, 0.43, 0.4), k);
        cols.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      g.deleteAttribute("uv");
      g.computeVertexNormals();
      g.translate(x, h / 2 - 20, z);
      mGeoParts.push(g);
    };
    for (let i = 0; i < 26; i++) {
      // Arc from north through west to south (not over the sea).
      const a = Math.PI * 0.45 + (i / 25) * Math.PI * 1.1;
      const dist = mr.range(1900, 2500);
      placeMountain(Math.cos(a) * dist - 200, Math.sin(a) * dist * -1, mr.range(280, 620), mr.range(300, 520));
    }
    // A snowy headland visible across the bay to the north-east (as seen from the boardwalk).
    placeMountain(1300, -2100, 650, 520);
    placeMountain(1700, -1900, 480, 420);
    const mGeo = mergeAll(mGeoParts);
    track(mGeo);
    const mMat = track(
      new THREE.MeshLambertMaterial({ vertexColors: true, fog: false }),
    );
    const hazeUniform = { value: new THREE.Color(0.75, 0.84, 0.92) };
    const hazeAmount = { value: 0.32 };
    mMat.onBeforeCompile = (shader) => {
      shader.uniforms.uHaze = hazeUniform;
      shader.uniforms.uHazeAmt = hazeAmount;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform vec3 uHaze; uniform float uHazeAmt;\nvoid main() {")
        .replace("#include <opaque_fragment>", "outgoingLight = mix(outgoingLight, uHaze, uHazeAmt);\n#include <opaque_fragment>");
    };
    const mMesh = new THREE.Mesh(mGeo, mMat);
    mountains.add(mMesh);
    group.add(mountains);
    animators.push(() => {
      const fog = (group.parent as THREE.Scene | null)?.fog as THREE.FogExp2 | undefined;
      if (fog) {
        hazeUniform.value.copy(fog.color);
        hazeAmount.value = Math.min(0.85, 0.35 + fog.density * 120);
      }
    });
  }

  // Window lights at night; roads get glossier in the rain.
  animators.push((_dt, night, wet) => {
    for (const m of windowMats) m.emissiveIntensity = night > 0.25 ? night * 1.6 : 0;
    roadMat.roughness = 0.92 - wet * 0.6;
    interMat.roughness = roadMat.roughness;
    roadMat.color.setScalar(1 - wet * 0.3);
    interMat.color.copy(roadMat.color);
  });

  onProgress?.(1);
  return {
    group,
    graph,
    blocks,
    update(dt, night, wet) {
      for (const a of animators) a(dt, night, wet);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

function pickTint(r: Rng, style: "glass" | "office" | "residential" | "warehouse") {
  const palettes: Record<string, number[][]> = {
    glass: [[1, 1, 1], [0.85, 0.95, 1.05], [0.9, 0.9, 0.95], [1.05, 1.0, 0.92]],
    office: [[1, 1, 1], [0.95, 0.88, 0.8], [0.85, 0.85, 0.88], [1.0, 0.92, 0.84]],
    residential: [[1, 1, 1], [1.0, 0.9, 0.78], [0.86, 0.93, 1.0], [0.95, 1.0, 0.9], [1.0, 0.85, 0.82], [1.0, 0.96, 0.8]],
    warehouse: [[1, 1, 1], [0.9, 0.95, 1.0], [1.0, 0.95, 0.88]],
  };
  const p = r.pick(palettes[style]);
  return new THREE.Color(p[0], p[1], p[2]);
}

function nearestAxisDir(graph: RoadGraph, x: number, z: number) {
  // Direction from (x, z) to the closest road centreline, axis-aligned.
  let best = { x: 0, z: 0, d: Infinity };
  for (const lx of X_LINES) {
    const d = Math.abs(x - lx);
    if (d < best.d) best = { x: Math.sign(lx - x), z: 0, d };
  }
  for (const lz of Z_LINES) {
    const d = Math.abs(z - lz);
    if (d < best.d) best = { x: 0, z: Math.sign(lz - z), d };
  }
  void graph;
  return best;
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  const nonIndexed = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  let count = 0;
  for (const p of nonIndexed) count += p.getAttribute("position").count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (const p of nonIndexed) {
    pos.set(p.getAttribute("position").array as Float32Array, o * 3);
    nor.set(p.getAttribute("normal").array as Float32Array, o * 3);
    col.set(p.getAttribute("color").array as Float32Array, o * 3);
    o += p.getAttribute("position").count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}
