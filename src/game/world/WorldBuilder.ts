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
  createInstanced,
  instanceModel,
  lampHeadGeometry,
  lampPoleGeometry,
  lanternGlowGeometry,
  railPostGeometry,
  rockGeometry,
  sailboatGeometry,
  umbrellaGeometry,
} from "./props";
import { intersectionTexture, ROAD_REPEAT, roadTexture } from "./textures";
import { createVegetation } from "./vegetation";
import { createGulls } from "./birds";
import type { GameAssets } from "../core/assets";
import { facadeMaterial, groundMaterial, lampLightMap, roofMaterial, terrainMaterial, worldUniforms, type FacadeStyle } from "./materials";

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

export function buildWorld(
  R: RAPIER,
  world: RAPIER_NS.World,
  quality: WorldQuality,
  assets: GameAssets,
  onProgress?: (p: number) => void,
): WorldHandles {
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
  // Photographic CC0 PBR sets (see public/assets/SOURCES.json); textures are
  // owned by GameAssets, materials by this world.
  const T = assets.textures;
  const roadMarks = track(roadTexture(A, true));
  const interMarks = track(intersectionTexture(A, true));
  const roadMat = track(
    groundMaterial(T.asphalt, { tile: 6, markings: roadMarks, variation: 0.22, polygonOffset: true, side: THREE.DoubleSide, wetResponse: 1.2 }),
  );
  const interMat = track(
    groundMaterial(T.asphalt, { tile: 6, markings: interMarks, variation: 0.22, polygonOffset: true, side: THREE.DoubleSide, wetResponse: 1.2 }),
  );
  const sidewalkMat = track(groundMaterial(T.sidewalk, { tile: 3, variation: 0.12, tint: 0xf2efe9 }));
  const promenadeMat = track(groundMaterial(T.promenade, { tile: 2.5, variation: 0.1 }));
  const pierMat = track(groundMaterial(T.planks, { tile: 3, variation: 0.15, wetResponse: 0.8 }));
  const jettyMat = track(groundMaterial(T.sidewalk, { tile: 4, variation: 0.2, tint: 0xd8d6d0 }));
  // Irrigated city lawns are greener than the dry hillside grass texture.
  const grassMat = track(groundMaterial(T.grass, { tile: 3, variation: 0.25, wetResponse: 0.3, tint: new THREE.Color(0.72, 1.0, 0.48) }));
  const plazaMat = track(groundMaterial(T.plaza, { tile: 3, variation: 0.12 }));
  const roofMat = track(roofMaterial(T.roof, T.roof_tiles));
  const trimLightMat = track(groundMaterial(T.facade_concrete, { tile: 2.5, variation: 0.1, tint: 0xe4e1da, wetResponse: 0.4 }));
  const trimDarkMat = track(
    new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7, normalMap: T.metal_sheet.normalMap, normalScale: new THREE.Vector2(0.3, 0.3) }),
  );
  const propMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  const propMatDouble = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
  const lampHeadMat = track(new THREE.MeshStandardMaterial({ color: 0xf3f0e6, emissive: 0xffd9a0, emissiveIntensity: 0 }));
  const BAY: Record<FacadeStyle, number> = { glass: 3.2, office: 4, residential: 4, house: 4.2, warehouse: 6 };
  const FLOOR = 3.4;
  const facadeMats: Record<FacadeStyle, THREE.MeshStandardMaterial> = {
    glass: track(facadeMaterial("glass", T.facade_concrete, BAY.glass, FLOOR)),
    office: track(facadeMaterial("office", T.facade_concrete, BAY.office, FLOOR)),
    residential: track(facadeMaterial("residential", T.facade_plaster, BAY.residential, FLOOR)),
    house: track(facadeMaterial("house", T.facade_paint, BAY.house, FLOOR)),
    // Warehouses use one "floor" per building; the shader gets metres from uCell per material,
    // so a fixed nominal height is used and the window band sits near the top of each wall.
    warehouse: track(facadeMaterial("warehouse", T.metal_sheet, BAY.warehouse, 12)),
  };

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
  const terrainMat = track(terrainMaterial(T.grass, T.sand, T.rock, T.dirt));
  onProgress?.(0.1);
  {
    const cell = 20;
    const n = Math.round((TERRAIN_EXTENT * 2) / cell);
    const verts = n + 1;
    const positions = new Float32Array(verts * verts * 3);
    const splat = new Float32Array(verts * verts * 4);
    const uvs = new Float32Array(verts * verts * 2);
    for (let j = 0; j < verts; j++) {
      for (let i = 0; i < verts; i++) {
        const x = -TERRAIN_EXTENT + i * cell;
        const z = -TERRAIN_EXTENT + j * cell;
        const h = terrainHeight(x, z);
        const k = j * verts + i;
        positions.set([x, h, z], k * 3);
        uvs.set([x / 8, z / 8], k * 2);
        splat.set(terrainSplat(x, z, h), k * 4);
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
    geo.setAttribute("splat", new THREE.BufferAttribute(splat, 4));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    addMesh(geo, terrainMat);
    world.createCollider(R.ColliderDesc.trimesh(positions, new Uint32Array(index)).setFriction(0.9), fixed);

    // Off-road park at 4 m resolution.
    const oc = 4;
    const nx = Math.round((OFFROAD.maxX - OFFROAD.minX) / oc);
    const nz = Math.round((OFFROAD.maxZ - OFFROAD.minZ) / oc);
    const opos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const ouv = new Float32Array((nx + 1) * (nz + 1) * 2);
    const osplat = new Float32Array((nx + 1) * (nz + 1) * 4);
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = OFFROAD.minX + i * oc;
        const z = OFFROAD.minZ + j * oc;
        const h = terrainHeight(x, z);
        const k = j * (nx + 1) + i;
        opos.set([x, h, z], k * 3);
        ouv.set([x / 6, z / 6], k * 2);
        const edge = Math.min(x - OFFROAD.minX, OFFROAD.maxX - x, z - OFFROAD.minZ, OFFROAD.maxZ - z);
        const g = edge < 12 ? 1 - edge / 12 : 0;
        osplat.set([g, 0, (1 - g) * Math.min(0.35, h / 20), (1 - g) * (1 - Math.min(0.35, h / 20))], k * 4);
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
    ogeo.setAttribute("splat", new THREE.BufferAttribute(osplat, 4));
    ogeo.setIndex(oidx);
    ogeo.computeVertexNormals();
    addMesh(ogeo, terrainMat);
    world.createCollider(R.ColliderDesc.trimesh(opos, new Uint32Array(oidx)).setFriction(0.8), fixed);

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
  let lanternGlass: THREE.MeshStandardMaterial | null = null;
  {
    const slabs = new GeoBuilder();
    const lawns = new GeoBuilder();
    const plazas = new GeoBuilder();
    const paths = new GeoBuilder();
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
      if (b.kind === "park") {
        // Paved cross-shaped footpaths (benches and lanterns line them).
        const cx = (inner.minX + inner.maxX) / 2;
        const cz = (inner.minZ + inner.maxZ) / 2;
        const py = y + 0.02;
        const strip = (x0: number, z0: number, x1: number, z1: number) =>
          paths.quad(0, { x: x0, y: py, z: z1 }, { x: x1, y: py, z: z1 }, { x: x1, y: py, z: z0 }, { x: x0, y: py, z: z0 }, [0, 0, 1, 0, 1, 1, 0, 1], white);
        strip(cx - 2.5, inner.minZ, cx + 2.5, inner.maxZ);
        strip(inner.minX, cz - 2.5, cx - 2.5, cz + 2.5);
        strip(cx + 2.5, cz - 2.5, inner.maxX, cz + 2.5);
      }
    }
    // Promenade along the coast + pier + jetty decks.
    const prom = new GeoBuilder();
    const pier = new GeoBuilder();
    const jetty = new GeoBuilder();
    prom.box(PROMENADE.minX, 0, Z_LINES[0] - 120, PROMENADE.maxX, CURB_HEIGHT, Z_LINES[Z_LINES.length - 1] + 120, {
      uScale: 4,
      vScale: 4,
      topScale: 4,
      topGroup: 0,
      color: new THREE.Color(1.0, 0.95, 0.88),
    });
    cuboid(PROMENADE.minX, -0.5, Z_LINES[0] - 120, PROMENADE.maxX, CURB_HEIGHT, Z_LINES[Z_LINES.length - 1] + 120);
    pier.box(PIER.minX, -3, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY, PIER.z + PIER.halfWidth, {
      uScale: 4, vScale: 4, topScale: 3, topGroup: 0, color: new THREE.Color(0.85, 0.7, 0.55),
    });
    cuboid(PIER.minX, -3, PIER.z - PIER.halfWidth, PIER.maxX, PIER.deckY, PIER.z + PIER.halfWidth);
    jetty.box(JETTY.minX, -3, JETTY.z - JETTY.halfWidth, JETTY.maxX, 0.6, JETTY.z + JETTY.halfWidth, {
      uScale: 4, vScale: 4, topScale: 3, topGroup: 0, color: new THREE.Color(0.75, 0.74, 0.72),
    });
    cuboid(JETTY.minX, -3, JETTY.z - JETTY.halfWidth, JETTY.maxX, 0.6, JETTY.z + JETTY.halfWidth);
    addMesh(slabs.build(), sidewalkMat);
    addMesh(prom.build(), promenadeMat);
    addMesh(pier.build(), pierMat);
    addMesh(jetty.build(), jettyMat);
    addMesh(lawns.build(), grassMat);
    addMesh(paths.build(), promenadeMat);
    addMesh(plazas.build(), plazaMat);
  }

  // ---------- Buildings ----------
  onProgress?.(0.55);
  {
    // One builder per facade style; walls + roofs in two groups each.
    const builders: Record<FacadeStyle, GeoBuilder> = {
      glass: new GeoBuilder(),
      office: new GeoBuilder(),
      residential: new GeoBuilder(),
      house: new GeoBuilder(),
      warehouse: new GeoBuilder(),
    };
    const base = CURB_HEIGHT;
    // Architectural detail: light concrete trim (ledges, parapets, balconies,
    // penthouses) and dark metal (curtain-wall fins, railings, rooftop plant).
    const trimLight = new GeoBuilder();
    const trimDark = new GeoBuilder();
    const drives = new GeoBuilder();
    const detailRng = createRng(4242);
    const ring = (gb: GeoBuilder, minX: number, minZ: number, maxX: number, maxZ: number, y0: number, y1: number, t: number) => {
      // Four thin walls along a footprint's edge (parapets, ledges).
      gb.box(minX, y0, minZ, maxX, y1, minZ + t, { bottom: true });
      gb.box(minX, y0, maxZ - t, maxX, y1, maxZ, { bottom: true });
      gb.box(minX, y0, minZ + t, minX + t, y1, maxZ - t, { bottom: true });
      gb.box(maxX - t, y0, minZ + t, maxX, y1, maxZ - t, { bottom: true });
    };
    const rooftop = (minX: number, minZ: number, maxX: number, maxZ: number, y: number, big: boolean) => {
      const w = maxX - minX;
      const d = maxZ - minZ;
      if (big) {
        // Stair/lift penthouse.
        const pw = Math.min(8, w * 0.35);
        const pd = Math.min(6, d * 0.3);
        const px = minX + w * detailRng.range(0.25, 0.55);
        const pz = minZ + d * detailRng.range(0.25, 0.55);
        trimLight.box(px, y, pz, px + pw, y + 3.2, pz + pd);
      }
      // HVAC units and vents.
      const n = Math.max(1, Math.round((w * d) / 220));
      for (let i = 0; i < Math.min(n, 6); i++) {
        const ux = minX + 1.5 + detailRng.next() * Math.max(0.1, w - 5);
        const uz = minZ + 1.5 + detailRng.next() * Math.max(0.1, d - 4);
        const uw = detailRng.range(1.4, 3);
        trimDark.box(ux, y, uz, ux + uw, y + detailRng.range(0.9, 1.6), uz + uw * detailRng.range(0.6, 1));
      }
    };
    const addBuilding = (
      style: FacadeStyle,
      minX: number,
      minZ: number,
      maxX: number,
      maxZ: number,
      height: number,
      tint: THREE.Color,
      roofTint: THREE.Color,
      gable = false,
      y0 = base,
      floorsBelow = 0,
    ) => {
      const bay = BAY[style];
      const floor = style === "warehouse" ? height : FLOOR;
      // Snap the height to whole floors so the top row of windows is never cut.
      if (style !== "warehouse") height = Math.max(1, Math.round(height / floor)) * floor + 0.6;
      const gb = builders[style];
      const vOffset = floorsBelow / 4;
      const top = y0 + height;
      gb.box(minX, y0, minZ, maxX, top, maxZ, { uScale: bay * 4, vScale: floor * 4, topScale: 10, topGroup: 1, color: tint, vOffset });
      if (gable) {
        gb.gableRoof(minX, minZ, maxX, maxZ, top, Math.min(maxX - minX, maxZ - minZ) * 0.35, roofTint, {
          color: tint,
          uScale: bay * 4,
          vScale: floor * 4,
          y0,
        });
        // Chimney.
        if (detailRng.chance(0.6)) {
          const cx = detailRng.chance(0.5) ? minX + 1.2 : maxX - 2.0;
          const cz = (minZ + maxZ) / 2 + detailRng.range(-1.5, 1.5);
          trimLight.box(cx, top, cz, cx + 0.8, top + Math.min(maxX - minX, maxZ - minZ) * 0.35 + 0.9, cz + 0.8);
        }
      } else if (style !== "warehouse") {
        // Parapet with coping.
        ring(trimLight, minX - 0.08, minZ - 0.08, maxX + 0.08, maxZ + 0.08, top, top + 0.9, 0.3);
        rooftop(minX + 0.5, minZ + 0.5, maxX - 0.5, maxZ - 0.5, top, height > 14);
      } else {
        rooftop(minX + 2, minZ + 2, maxX - 2, maxZ - 2, top, false);
      }
      const floors = Math.round((height - 0.6) / floor);
      if (style === "office" || style === "residential") {
        // Slab edges between floors (and a deeper one over the shopfronts).
        for (let f = 1; f < floors; f++) {
          const y = y0 + f * floor - 0.12;
          const o = f === 1 && floorsBelow === 0 ? 0.45 : 0.1;
          trimLight.box(minX - o, y, minZ - o, maxX + o, y + (f === 1 ? 0.35 : 0.22), maxZ + o, { bottom: true });
        }
      }
      if (style === "glass") {
        // Curtain-wall mullion fins on every bay line.
        const fin = (x: number, z: number, nx: number, nz: number) => {
          const hx = nz !== 0 ? 0.06 : 0.28;
          const hz = nx !== 0 ? 0.06 : 0.28;
          trimDark.box(x - hx + nx * 0.22, y0 + (floorsBelow === 0 ? floor : 0), z - hz + nz * 0.22, x + hx + nx * 0.22, top, z + hz + nz * 0.22, { bottom: true });
        };
        for (let x = minX + bay; x < maxX - 0.5; x += bay) {
          fin(x, minZ, 0, -1);
          fin(x, maxZ, 0, 1);
        }
        for (let z = minZ + bay; z < maxZ - 0.5; z += bay) {
          fin(minX, z, -1, 0);
          fin(maxX, z, 1, 0);
        }
      }
      if (style === "residential" && floors > 2) {
        // Balconies: concrete slab + metal railing, in vertical stacks on the street faces.
        const stacks = detailRng.chance(0.7) ? 2 : 0;
        for (let k = 0; k < stacks; k++) {
          const alongX = detailRng.chance(0.5);
          const span = alongX ? maxX - minX : maxZ - minZ;
          const cells = Math.floor(span / bay);
          if (cells < 3) continue;
          const c0 = 1 + Math.floor(detailRng.next() * (cells - 2));
          const a0 = (alongX ? minX : minZ) + c0 * bay + 0.2;
          const a1 = a0 + bay - 0.4;
          const side = detailRng.chance(0.5) ? -1 : 1;
          for (let f = 1; f < floors; f++) {
            const y = y0 + f * floor;
            const dep = 1.3;
            if (alongX) {
              const zf = side < 0 ? minZ : maxZ;
              const z0 = side < 0 ? zf - dep : zf;
              const z1 = side < 0 ? zf : zf + dep;
              trimLight.box(a0, y - 0.18, z0, a1, y, z1, { bottom: true });
              const zr = side < 0 ? z0 : z1 - 0.05;
              trimDark.box(a0, y, zr, a1, y + 1.0, zr + 0.05);
            } else {
              const xf = side < 0 ? minX : maxX;
              const x0 = side < 0 ? xf - dep : xf;
              const x1 = side < 0 ? xf : xf + dep;
              trimLight.box(x0, y - 0.18, a0, x1, y, a1, { bottom: true });
              const xr = side < 0 ? x0 : x1 - 0.05;
              trimDark.box(xr, y, a0, xr + 0.05, y + 1.0, a1);
            }
          }
        }
      }
      cuboid(minX, 0, minZ, maxX, top, maxZ, 0.6);
      return top;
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
            if (b.region === "downtown" && h > 34 && x1 - x0 > 22 && z1 - z0 > 22) {
              // Podium with shops, tower set back on top.
              const podTop = addBuilding("office", x0, z0, x1, z1, 2 * FLOOR, pickTint(r, "office"), new THREE.Color(0.55, 0.56, 0.58));
              const ix = (x1 - x0) * r.range(0.12, 0.22);
              const iz = (z1 - z0) * r.range(0.12, 0.22);
              addBuilding(style, x0 + ix, z0 + iz, x1 - ix, z1 - iz, h - 2 * FLOOR, tint, new THREE.Color(0.55, 0.56, 0.58), false, podTop, 2);
            } else addBuilding(style, x0, z0, x1, z1, h, tint, new THREE.Color(0.55, 0.56, 0.58));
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
        // Front door, porch canopy and a driveway to the street for each house.
        const houseExtras = (minX: number, minZ: number, maxX: number, maxZ: number, along: "x" | "z", front: number, edge: number) => {
          const y = base;
          if (along === "x") {
            const zf = front < 0 ? minZ : maxZ;
            const dx = minX + (maxX - minX) * r.range(0.3, 0.45);
            trimDark.box(dx, y, zf - 0.06, dx + 1.0, y + 2.1, zf + 0.06);
            const c0 = front < 0 ? zf - 1.4 : zf;
            trimLight.box(dx - 0.6, y + 2.5, c0, dx + 1.6, y + 2.68, c0 + 1.4, { bottom: true });
            const gx = front < 0 ? maxX - 3.6 : minX + 0.6;
            const z0 = Math.min(zf, edge);
            const z1 = Math.max(zf, edge);
            drives.box(gx, 0, z0, gx + 3, base + 0.02, z1, { sides: false });
          } else {
            const xf = front < 0 ? minX : maxX;
            const dz = minZ + (maxZ - minZ) * r.range(0.3, 0.45);
            trimDark.box(xf - 0.06, y, dz, xf + 0.06, y + 2.1, dz + 1.0);
            const c0 = front < 0 ? xf - 1.4 : xf;
            trimLight.box(c0, y + 2.5, dz - 0.6, c0 + 1.4, y + 2.68, dz + 1.6, { bottom: true });
            const gz = front < 0 ? maxZ - 3.6 : minZ + 0.6;
            const x0 = Math.min(xf, edge);
            const x1 = Math.max(xf, edge);
            drives.box(x0, 0, gz, x1, base + 0.02, gz + 3, { sides: false });
          }
        };
        const placeRow = (along: "x" | "z", fixedMin: number, fixedMax: number, from: number, to: number, front: number, edge: number) => {
          for (let p = from; p + lot <= to; p += lot) {
            if (r.chance(0.12)) continue;
            const w = r.range(11, 15);
            const d = r.range(9, 12);
            const o = (lot - w) / 2;
            const h = r.range(5.5, 7.5);
            if (along === "x") {
              const zc = (fixedMin + fixedMax) / 2;
              addBuilding("house", p + o, zc - d / 2, p + o + w, zc + d / 2, h, houseTint(), r.pick(roofColors), true);
              houseExtras(p + o, zc - d / 2, p + o + w, zc + d / 2, "x", front, edge);
            } else {
              const xc = (fixedMin + fixedMax) / 2;
              addBuilding("house", xc - d / 2, p + o, xc + d / 2, p + o + w, h, houseTint(), r.pick(roofColors), true);
              houseExtras(xc - d / 2, p + o, xc + d / 2, p + o + w, "z", front, edge);
            }
          }
        };
        placeRow("x", inner.minZ + 2, inner.minZ + 20, inner.minX + 2, inner.maxX - 2, -1, b.minZ + SIDEWALK_WIDTH);
        placeRow("x", inner.maxZ - 20, inner.maxZ - 2, inner.minX + 2, inner.maxX - 2, 1, b.maxZ - SIDEWALK_WIDTH);
        placeRow("z", inner.minX + 2, inner.minX + 20, inner.minZ + 26, inner.maxZ - 26, -1, b.minX + SIDEWALK_WIDTH);
        placeRow("z", inner.maxX - 20, inner.maxX - 2, inner.minZ + 26, inner.maxZ - 26, 1, b.maxX - SIDEWALK_WIDTH);
      }
    }
    // Landmark: Home Garage building next to the promenade marker is part of the waterfront block.
    addMesh(trimLight.build(), trimLightMat, { cast: true });
    if (!drives.isEmpty) addMesh(drives.build(), jettyMat);
    addMesh(trimDark.build(), trimDarkMat, { cast: true });
    for (const [style, gb] of Object.entries(builders) as [FacadeStyle, GeoBuilder][]) {
      if (gb.isEmpty) continue;
      addMesh(gb.build(), [facadeMats[style], roofMat], { cast: true });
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
    const bins: typeof palms = [];
    const parkLamps: typeof palms = [];
    const hydrants: typeof palms = [];
    const boxes: typeof palms = [];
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
    // Seafront: lanterns between the palms, benches facing the sea with a bin beside them.
    for (let z = Z_LINES[0] - 100 + 11; z < Z_LINES[Z_LINES.length - 1] + 100; z += 22) {
      if (Math.abs(z - PIER.z) < PIER.halfWidth + 4 || Math.abs(z - JETTY.z) < JETTY.halfWidth + 4) continue;
      parkLamps.push({ x: PROMENADE.maxX - 1.4, y, z, rot: 0, scale: 1 });
      if (Math.round(z) % 44 === Math.round(Z_LINES[0] - 89) % 44) {
        benches.push({ x: PROMENADE.maxX - 2.2, y, z: z + 5, rot: Math.PI / 2, scale: 1 });
        bins.push({ x: PROMENADE.maxX - 1.2, y, z: z + 6.6, rot: rng.range(0, 6), scale: 1 });
      }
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
      if (b.kind === "buildings" && b.region !== "industrial") {
        // Street furniture near the corners, on the kerb side of the sidewalk.
        hydrants.push({ x: b.minX + 3.2, y, z: b.minZ + 0.7, rot: r.range(0, 6), scale: 1 });
        if (r.chance(0.7)) boxes.push({ x: b.maxX - 3.4, y, z: b.minZ + 0.75, rot: 0, scale: 1 });
        if (b.region !== "suburbs") {
          bins.push({ x: b.minX + 6.5, y, z: b.maxZ - 0.7, rot: r.range(0, 6), scale: 1 });
          bins.push({ x: b.maxX - 6.5, y, z: b.minZ + 0.7, rot: r.range(0, 6), scale: 1 });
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
        const cx = (inner.minX + inner.maxX) / 2;
        const cz = (inner.minZ + inner.maxZ) / 2;
        for (let i = 0; i < 10; i++) {
          // Benches face the north-south path; a bin beside every other one.
          const sx = i % 2 ? 1 : -1;
          const bz = cz - 40 + i * 9;
          benches.push({ x: cx + sx * 3.2, y, z: bz, rot: -sx * Math.PI / 2, scale: 1 });
          if (i % 2 === 0) bins.push({ x: cx + sx * 3.2, y, z: bz + 1.2, rot: r.range(0, 6), scale: 1 });
        }
        // Lanterns line both paths.
        for (let d = -48; d <= 48; d += 16) {
          if (Math.abs(d) < 8) continue;
          const lz = cz + d + 4;
          if (!benches.some((bn) => Math.abs(bn.z - lz) < 2.5 && Math.abs(bn.x - (cx + 3)) < 1)) parkLamps.push({ x: cx + 3.0, y, z: lz, rot: 0, scale: 1 });
          parkLamps.push({ x: cx + d, y, z: cz - 3.0, rot: 0, scale: 1 });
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
    // Lamp heads sit 1.65 m along the arm (+x rotated by rot); lanterns are over their post.
    track(lampLightMap([...lamps.map((l) => ({ x: l.x + Math.cos(l.rot) * 1.65, z: l.z - Math.sin(l.rot) * 1.65 })), ...parkLamps]));
    const veg = track(createVegetation(A));
    // Per-instance foliage tint variation (instance colour multiplies the texture).
    const tint = (list: typeof palms, base: [number, number, number], seed: number) => {
      const tr = createRng(seed);
      return list.map((t) => ({ ...t, color: new THREE.Color(base[0] * tr.range(0.85, 1.1), base[1] * tr.range(0.9, 1.08), base[2] * tr.range(0.85, 1.1)) }));
    };
    const shadows = { castShadow: quality.shadows, receiveShadow: true };
    group.add(createInstanced(veg.palm.trunk, veg.barkMat, palms, shadows));
    group.add(createInstanced(veg.palm.foliage, veg.foliageMat, tint(palms, [1, 1, 0.95], 11), shadows));
    group.add(createInstanced(veg.tree.trunk, veg.barkMat, trees, shadows));
    group.add(createInstanced(veg.tree.foliage, veg.foliageMat, tint(trees, [1, 1, 1], 12), shadows));
    group.add(createInstanced(veg.pine.trunk, veg.barkMat, pines, { receiveShadow: true }));
    group.add(createInstanced(veg.pine.foliage, veg.foliageMat, tint(pines, [0.95, 1, 0.95], 13), { receiveShadow: true }));
    group.add(createInstanced(veg.bush, veg.foliageMat, tint(bushes, [1, 1, 1], 14), { receiveShadow: true }));
    group.add(createInstanced(track(lampPoleGeometry()), propMat, lamps, { castShadow: quality.shadows }));
    group.add(createInstanced(track(lampHeadGeometry()), lampHeadMat, lamps));
    // CC0 street furniture (scripts/build_props.mjs).
    const P = assets.props;
    // The lantern glass is blended over the glow core, so it glows itself at night.
    lanternGlass = P.lamp.parts.map((p) => p.material as THREE.MeshStandardMaterial).find((m) => m.name.includes("glass")) ?? null;
    lanternGlass?.emissive.set(0xffd9a0);
    group.add(instanceModel(P.lamp, parkLamps, { castShadow: quality.shadows }));
    group.add(createInstanced(track(lanternGlowGeometry()), lampHeadMat, parkLamps));
    group.add(instanceModel(P.bench, benches, { castShadow: quality.shadows, receiveShadow: true }));
    group.add(instanceModel(P.bin, bins, { castShadow: quality.shadows }));
    group.add(instanceModel(P.hydrant, hydrants, { castShadow: quality.shadows }));
    group.add(instanceModel(P.utility_box, boxes, { castShadow: quality.shadows, receiveShadow: true }));
    for (const t of [...parkLamps, ...hydrants]) world.createCollider(R.ColliderDesc.cylinder(0.6, 0.15).setTranslation(t.x, t.y + 0.6, t.z), fixed);
    for (const t of bins) world.createCollider(R.ColliderDesc.cylinder(0.55, 0.3).setTranslation(t.x, t.y + 0.55, t.z), fixed);
    for (const t of boxes) world.createCollider(R.ColliderDesc.cuboid(0.27, 0.56, 0.22).setTranslation(t.x, t.y + 0.56, t.z), fixed);
    for (const t of benches)
      world.createCollider(R.ColliderDesc.cuboid(0.58, 0.45, 0.25).setTranslation(t.x, t.y + 0.45, t.z).setRotation({ x: 0, y: Math.sin(t.rot / 2), z: 0, w: Math.cos(t.rot / 2) }), fixed);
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
    // Seagulls circling over the beach and the shallows.
    const gulls = track(createGulls(Math.round(14 + 16 * density), { minX: COAST_X - 5, maxX: COAST_X + 160, minZ: -420, maxZ: 420 }));
    group.add(gulls.mesh);
    animators.push((dt, night) => gulls.update(dt, night));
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
      if (lanternGlass) lanternGlass.emissiveIntensity = night > 0.35 ? 1.6 * night : 0;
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

    // Distant mountain range: a ridged-noise heightfield ring around the
    // playable area (no collision), shaded with the same splat terrain
    // material so it picks up IBL, shadows-free sun and distance fog haze.
    const mRingGeo = mountainRing();
    track(mRingGeo);
    const mMesh = new THREE.Mesh(mRingGeo, terrainMat);
    mMesh.matrixAutoUpdate = false;
    mMesh.receiveShadow = false;
    group.add(mMesh);
  }

  // Window lights at night; roads get glossier in the rain.
  animators.push((_dt, night, wet) => {
    worldUniforms.uNight.value = night;
    worldUniforms.uTime.value += _dt;
    worldUniforms.uWet.value = wet;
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

/** Terrain layer weights (grass, sand, rock, dirt) from position, height and slope. */
function terrainSplat(x: number, z: number, h: number): [number, number, number, number] {
  const e = 6;
  const slope = Math.hypot(terrainHeight(x + e, z) - terrainHeight(x - e, z), terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  const ss = (a: number, b: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const sand = ss(COAST_X - 14, COAST_X - 2, x);
  const rock = (1 - sand) * Math.max(ss(0.45, 0.85, slope), ss(38, 60, h));
  // Dry, worn patches on the hills, from cheap trig "noise".
  const n = 0.5 + 0.25 * Math.sin(x * 0.021 + Math.sin(z * 0.013) * 2) + 0.25 * Math.sin(z * 0.017 - x * 0.006);
  const dirt = (1 - sand) * (1 - rock) * ss(0.62, 0.85, n) * ss(4, 14, h) * 0.8;
  const grass = Math.max(0, 1 - sand - rock - dirt);
  void WATER_LEVEL;
  return [grass, sand, rock, dirt];
}

// ---------- Distant mountains ----------

function hash2(i: number, j: number) {
  const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function valueNoise(x: number, z: number) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j);
  const b = hash2(i + 1, j);
  const c = hash2(i, j + 1);
  const d = hash2(i + 1, j + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
/** Ridged multifractal, 0..~1. */
function ridged(x: number, z: number) {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let prev = 1;
  for (let o = 0; o < 6; o++) {
    let n = 1 - Math.abs(valueNoise(x * freq, z * freq) * 2 - 1);
    n *= n;
    sum += n * amp * prev;
    prev = Math.min(1, n * 1.6);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
export function mountainHeight(x: number, z: number) {
  const ss = (a: number, b: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const r = Math.hypot(x, z);
  const land = (1 - ss(150, 800, x)) * ss(1350, 2300, r);
  const headland = Math.exp(-((x - 1500) ** 2 + (z + 2300) ** 2) / 800 ** 2) * ss(1500, 2000, r);
  const env = Math.max(land, headland);
  const h = env * (120 + 720 * ridged(x / 1500 + 3.1, z / 1500 - 1.7) * (0.55 + 0.45 * ss(1800, 2900, r)));
  return h - (1 - env) * 30;
}

function mountainRing(): THREE.BufferGeometry {
  const rIn = 1300;
  const rOut = 3100;
  const nr = 70;
  const na = 420;
  const verts = (nr + 1) * na;
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const splat = new Float32Array(verts * 4);
  const heights = new Float32Array(verts);
  for (let j = 0; j <= nr; j++) {
    // Denser rings near the inside, where detail is visible.
    const t = j / nr;
    const r = rIn + (rOut - rIn) * t * t * 0.4 + (rOut - rIn) * t * 0.6;
    for (let i = 0; i < na; i++) {
      const a = (i / na) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const k = j * na + i;
      const h = mountainHeight(x, z);
      heights[k] = h;
      pos.set([x, h, z], k * 3);
      uv.set([x / 8, z / 8], k * 2);
    }
  }
  for (let j = 0; j <= nr; j++) {
    for (let i = 0; i < na; i++) {
      const k = j * na + i;
      const x = pos[k * 3];
      const z = pos[k * 3 + 2];
      const h = heights[k];
      const e = 25;
      const slope = Math.hypot(mountainHeight(x + e, z) - mountainHeight(x - e, z), mountainHeight(x, z + e) - mountainHeight(x, z - e)) / (2 * e);
      const rock = Math.min(1, Math.max(0, (slope - 0.35) / 0.4) + Math.max(0, (h - 450) / 250));
      const dirt = (1 - rock) * Math.min(1, Math.max(0, (slope - 0.2) / 0.3)) * 0.6;
      splat.set([Math.max(0, 1 - rock - dirt), 0, rock, dirt], k * 4);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < nr; j++) {
    for (let i = 0; i < na; i++) {
      const a = j * na + i;
      const b = j * na + ((i + 1) % na);
      const c = a + na;
      const d = b + na;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("splat", new THREE.BufferAttribute(splat, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
