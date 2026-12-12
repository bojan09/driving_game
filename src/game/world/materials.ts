/**
 * Physically based world materials built on MeshStandardMaterial with small
 * shader patches (onBeforeCompile), so they keep three.js lighting, shadows,
 * fog and image-based lighting:
 *
 *  - groundMaterial: photographic PBR textures mapped in world space
 *    (seamless across meshes), with large-scale variation to hide tiling,
 *    optional painted markings, and rain wetness/puddles.
 *  - terrainMaterial: 4-layer splat (grass / sand / rock / dirt) driven by a
 *    vertex attribute.
 *  - facadeMaterial: windows, frames, storefronts and night lighting computed
 *    per pixel from building UVs, over real wall textures; glass is glossy
 *    and reflects the sky.
 *  - roofMaterial: concrete on flat roofs, clay tiles on pitched roofs.
 */
import * as THREE from "three";
import type { PbrSet } from "../core/assets";

/** Uniforms shared by every world material (updated once per frame). */
export const worldUniforms = {
  uWet: { value: 0 },
  uNight: { value: 0 },
  /** Seconds, for wind animation. */
  uTime: { value: 0 },
  /** Top-down map of street-lamp light pools (see lampLightMap) and its world bounds (minX, minZ, size). */
  uLampMap: { value: null as THREE.Texture | null },
  uLampBounds: { value: new THREE.Vector3(-1024, -1024, 2048) },
};

/**
 * Bakes the light pools of street lamps into a top-down texture. Ground
 * materials add it (times albedo) at night: hundreds of lamps for the cost of
 * one texture fetch, instead of hundreds of real lights.
 */
export function lampLightMap(lamps: { x: number; z: number }[], bounds = { minX: -1024, minZ: -1024, size: 2048 }, px = 2048) {
  const c = document.createElement("canvas");
  c.width = px;
  c.height = px;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, px, px);
  ctx.globalCompositeOperation = "lighter";
  const k = px / bounds.size;
  for (const l of lamps) {
    const x = (l.x - bounds.minX) * k;
    const y = (l.z - bounds.minZ) * k;
    const r = 16 * k;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255, 196, 120, 0.9)");
    g.addColorStop(0.35, "rgba(255, 176, 100, 0.45)");
    g.addColorStop(1, "rgba(255, 160, 90, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  worldUniforms.uLampMap.value = t;
  worldUniforms.uLampBounds.value.set(bounds.minX, bounds.minZ, bounds.size);
  return t;
}

const LAMP_GLSL = /* glsl */ `
  uniform sampler2D uLampMap; uniform vec3 uLampBounds;
  vec3 lampPool(vec2 xz) {
    vec2 uv = (xz - uLampBounds.xy) / uLampBounds.z;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
    return texture2D(uLampMap, uv).rgb;
  }
`;

const NOISE_GLSL = /* glsl */ `
  float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float wFbm(vec2 p) { return wNoise(p) * 0.55 + wNoise(p * 2.13 + 7.1) * 0.3 + wNoise(p * 4.7 + 3.3) * 0.15; }
`;

function tag(name: string) {
  return (m: THREE.Material) => {
    m.customProgramCacheKey = () => name;
    return m;
  };
}

// ------------------------------------------------------------------ ground

export interface GroundOptions {
  /** Metres per texture repeat. */
  tile: number;
  /** Albedo tint (multiplied). */
  tint?: THREE.ColorRepresentation;
  /** Strength of large-scale brightness variation (0 = none). */
  variation?: number;
  normalScale?: number;
  /** Optional painted markings (RGBA) mapped with the mesh's own UVs. */
  markings?: THREE.Texture;
  /** How much the surface reacts to rain (puddles on roads). */
  wetResponse?: number;
  polygonOffset?: boolean;
  side?: THREE.Side;
}

export function groundMaterial(set: PbrSet, o: GroundOptions): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    normalScale: new THREE.Vector2(o.normalScale ?? 1, o.normalScale ?? 1),
    roughnessMap: set.arm,
    metalnessMap: set.arm,
    aoMap: set.arm,
    aoMapIntensity: 0.9,
    roughness: 1,
    metalness: 1, // metalness map (blue) is ~0 for these surfaces
    color: new THREE.Color(o.tint ?? 0xffffff),
    side: o.side ?? THREE.FrontSide,
    polygonOffset: !!o.polygonOffset,
    polygonOffsetFactor: o.polygonOffset ? -2 : 0,
    polygonOffsetUnits: o.polygonOffset ? -2 : 0,
  });
  const uTile = { value: 1 / o.tile };
  const uVar = { value: o.variation ?? 0.18 };
  const uWetResp = { value: o.wetResponse ?? 1 };
  const uMarks = { value: o.markings ?? null };
  const hasMarks = !!o.markings;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, worldUniforms, { uTile, uVar, uWetResp, uMarks });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTile;\nvarying vec2 vWXZ;\nvarying vec2 vOwnUv;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vec4 wpos4 = modelMatrix * vec4(position, 1.0);
        #ifdef USE_INSTANCING
          wpos4 = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #endif
        vWXZ = wpos4.xz;
        vec3 wN = normalize(mat3(modelMatrix) * normal);
        // Planar XZ on flat faces; vertical faces (kerbs, pier sides) use (x+z, y).
        vec2 wuv = (abs(wN.y) > 0.5 ? wpos4.xz : vec2(wpos4.x + wpos4.z, wpos4.y)) * uTile;
        vOwnUv = uv;
        vMapUv = wuv; vNormalMapUv = wuv; vRoughnessMapUv = wuv; vMetalnessMapUv = wuv; vAoMapUv = wuv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uVar; uniform float uWet; uniform float uWetResp; uniform sampler2D uMarks; uniform float uNight;
        varying vec2 vWXZ; varying vec2 vOwnUv;
        ${NOISE_GLSL}
        ${LAMP_GLSL}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float macroN = wFbm(vWXZ * 0.035);
        diffuseColor.rgb *= 1.0 + (macroN - 0.5) * 2.0 * uVar;
        float markA = 0.0;
        ${hasMarks ? "vec4 mk = texture2D(uMarks, vOwnUv); markA = mk.a; diffuseColor.rgb = mix(diffuseColor.rgb, mk.rgb, mk.a);" : ""}
        float puddle = smoothstep(0.47, 0.63, wFbm(vWXZ * 0.12 + 5.0)) * uWet * uWetResp;
        float wetAmt = clamp(uWet * uWetResp * 0.7 + puddle, 0.0, 1.0);
        // Water darkens porous surfaces strongly (less diffuse scattering).
        diffuseColor.rgb *= 1.0 - wetAmt * 0.7;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.6, markA);
        // A water film makes the surface glossy; standing puddles become mirrors.
        roughnessFactor = mix(roughnessFactor, 0.2, clamp(uWet * uWetResp, 0.0, 1.0));
        roughnessFactor = mix(roughnessFactor, 0.03, clamp(puddle * 1.4, 0.0, 1.0));`,
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        metalnessFactor = min(metalnessFactor, 0.05);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * lampPool(vWXZ) * smoothstep(0.3, 0.8, uNight) * 2.2;`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, clamp(puddle * 1.5 + markA * 0.5, 0.0, 1.0)));`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        // The IBL sky is unoccluded, but streets sit between buildings: damp
        // the wet film's sky reflection so it reads dark and glossy, and keep
        // the puddles as bright mirrors.
        reflectedLight.indirectSpecular *= mix(1.0, mix(0.35, 0.6, clamp(puddle * 1.4, 0.0, 1.0)), clamp(uWet * uWetResp, 0.0, 1.0));`,
      );
  };
  return tag(`ground-${hasMarks}`)(m) as THREE.MeshStandardMaterial;
}

// ------------------------------------------------------------------ terrain

/**
 * Splat terrain. Geometry needs a vec4 `splat` attribute (grass, sand, rock, dirt weights).
 */
export function terrainMaterial(grass: PbrSet, sand: PbrSet, rock: PbrSet, dirt: PbrSet): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    map: grass.map,
    normalMap: grass.normalMap,
    roughness: 1,
    metalness: 0,
  });
  const u = {
    tSand: { value: sand.map },
    tRock: { value: rock.map },
    tDirt: { value: dirt.map },
    nSand: { value: sand.normalMap },
    nRock: { value: rock.normalMap },
    nDirt: { value: dirt.normalMap },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, worldUniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vWP;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vec4 wp4 = modelMatrix * vec4(position, 1.0);
        vWP = wp4.xyz;
        vSplat = splat;
        vMapUv = wp4.xz / 3.0; vNormalMapUv = vMapUv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D tSand; uniform sampler2D tRock; uniform sampler2D tDirt;
        uniform sampler2D nSand; uniform sampler2D nRock; uniform sampler2D nDirt;
        uniform float uWet;
        varying vec4 vSplat; varying vec3 vWP;
        ${NOISE_GLSL}
        vec4 splatW() {
          // Break up straight blend borders with noise.
          float n = wFbm(vWP.xz * 0.08) - 0.5;
          vec4 w = max(vSplat + vec4(n, -n, n * 0.6, -n * 0.6) * 0.5 * step(0.01, vSplat) , 0.0);
          w = pow(w, vec4(2.0));
          return w / max(dot(w, vec4(1.0)), 1e-4);
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `vec4 sw = splatW();
        vec2 uvA = vMapUv; vec2 uvB = vWP.xz / 11.0; // two scales to hide repetition
        float far = smoothstep(25.0, 140.0, length(vWP - cameraPosition));
        vec3 cG = mix(texture2D(map, uvA).rgb, texture2D(map, uvB).rgb, 0.35 + far * 0.5);
        vec3 cS = texture2D(tSand, uvA * 1.4).rgb;
        vec3 cR = mix(texture2D(tRock, uvA * 0.5).rgb, texture2D(tRock, uvB * 0.5).rgb, 0.5);
        vec3 cD = mix(texture2D(tDirt, uvA).rgb, texture2D(tDirt, mat2(0.8, -0.6, 0.6, 0.8) * uvA * 0.43 + 0.31).rgb, 0.5);
        vec3 albedo = cG * sw.x + cS * sw.y + cR * sw.z + cD * sw.w;
        albedo *= 0.85 + wFbm(vWP.xz * 0.01) * 0.3;
        diffuseColor.rgb *= albedo;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix(0.95, 0.35, uWet * 0.6) * (sw.x + sw.w) + 0.92 * sw.y + 0.8 * sw.z;`,
      )
      .replace(
        "vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;",
        `vec3 mapN = (texture2D(normalMap, vNormalMapUv).xyz * sw.x + texture2D(nSand, vNormalMapUv * 1.4).xyz * sw.y
          + texture2D(nRock, vNormalMapUv * 0.5).xyz * sw.z + texture2D(nDirt, vNormalMapUv).xyz * sw.w) * 2.0 - 1.0;`,
      );
  };
  return tag("terrain")(m) as THREE.MeshStandardMaterial;
}

// ------------------------------------------------------------------ facades

export type FacadeStyle = "glass" | "office" | "residential" | "house" | "warehouse";

interface FacadeParams {
  /** Window rectangle inside a bay/floor cell: [left, right, bottom, top] (0..1). */
  win: [number, number, number, number];
  glassTint: [number, number, number];
  glassMetal: number;
  wallTile: number;
  frame: [number, number, number];
  /** 1 = ground floor is a glazed storefront. */
  storefront: number;
  litRatio: number;
  /** Horizontal mullion count per window (0 = none). */
  mullions: number;
}

const FACADES: Record<FacadeStyle, FacadeParams> = {
  glass: { win: [0.04, 0.96, 0.1, 0.97], glassTint: [0.2, 0.3, 0.38], glassMetal: 0.65, wallTile: 3, frame: [0.55, 0.58, 0.6], storefront: 1, litRatio: 0.38, mullions: 1 },
  office: { win: [0.12, 0.88, 0.22, 0.86], glassTint: [0.16, 0.2, 0.24], glassMetal: 0.45, wallTile: 3, frame: [0.25, 0.26, 0.28], storefront: 1, litRatio: 0.45, mullions: 1 },
  residential: { win: [0.24, 0.76, 0.25, 0.8], glassTint: [0.12, 0.14, 0.16], glassMetal: 0.3, wallTile: 2.5, frame: [0.92, 0.92, 0.9], storefront: 1, litRatio: 0.5, mullions: 1 },
  house: { win: [0.3, 0.7, 0.3, 0.78], glassTint: [0.1, 0.12, 0.14], glassMetal: 0.25, wallTile: 2.5, frame: [0.95, 0.95, 0.93], storefront: 0, litRatio: 0.55, mullions: 1 },
  warehouse: { win: [0.05, 0.95, 0.78, 0.92], glassTint: [0.3, 0.35, 0.38], glassMetal: 0.3, wallTile: 2, frame: [0.4, 0.42, 0.44], storefront: 0, litRatio: 0.2, mullions: 0 },
};

/**
 * Facade material. Geometry UVs must be in "4 bays × 4 floors per repeat"
 * (GeoBuilder.box with uScale = bay*4, vScale = floor*4); `bay`/`floor` give metres.
 */
export function facadeMaterial(style: FacadeStyle, wall: PbrSet, bay: number, floor: number): THREE.MeshStandardMaterial {
  const p = FACADES[style];
  const m = new THREE.MeshStandardMaterial({
    map: wall.map,
    normalMap: wall.normalMap,
    roughnessMap: wall.arm,
    aoMap: wall.arm,
    aoMapIntensity: 0.6,
    roughness: 1,
    metalness: 0,
    vertexColors: true,
    emissive: 0xffffff,
  });
  const u = {
    uCell: { value: new THREE.Vector2(bay, floor) },
    uWin: { value: new THREE.Vector4(...p.win) },
    uGlass: { value: new THREE.Color(...p.glassTint) },
    uGlassMetal: { value: p.glassMetal },
    uFrame: { value: new THREE.Color(...p.frame) },
    uWallTile: { value: p.wallTile },
    uStore: { value: p.storefront },
    uLit: { value: p.litRatio },
    uMull: { value: p.mullions },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, worldUniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec2 uCell; uniform float uWallTile;\nvarying vec2 vCell;\nvarying vec3 vWP;\nvarying vec3 vWN;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vCell = uv * 4.0; // bays, floors
        vec2 metres = vCell * uCell;
        vMapUv = metres / uWallTile; vNormalMapUv = vMapUv; vRoughnessMapUv = vMapUv; vAoMapUv = vMapUv;
        vWP = (modelMatrix * vec4(position, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * normal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWN;
        uniform vec4 uWin; uniform vec3 uGlass; uniform float uGlassMetal; uniform vec3 uFrame;
        uniform float uStore; uniform float uLit; uniform float uMull; uniform float uNight; uniform float uWet; uniform vec2 uCell;
        varying vec2 vCell; varying vec3 vWP;
        ${NOISE_GLSL}
        float rectMask(vec2 f, vec4 r, float aa) {
          vec2 lo = smoothstep(r.xz - aa, r.xz + aa, f);
          vec2 hi = 1.0 - smoothstep(r.yw - aa, r.yw + aa, f);
          return lo.x * lo.y * hi.x * hi.y;
        }
        // Interior mapping: ray-trace a box room behind each window (width = bay,
        // height = floor, depth ~ bay) and shade its walls, floor, ceiling and a
        // piece of furniture. Gives real parallax depth at the cost of a few ALU ops.
        vec3 roomColor(vec2 f, vec2 cellId, float seed, float store, float lit, out float ceilLight) {
          vec3 N = normalize(vWN);
          vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
          vec3 V = normalize(vWP - cameraPosition);
          float W = uCell.x;
          float H = uCell.y;
          float D = max(3.5, W) * (store > 0.5 ? 1.8 : 1.0);
          vec3 p = vec3(f.x * W, f.y * H, 0.0);
          vec3 d = vec3(dot(V, T), V.y, max(1e-3, -dot(V, N)));
          float tx = d.x > 0.0 ? (W - p.x) / d.x : (d.x < 0.0 ? -p.x / d.x : 1e5);
          float ty = d.y > 0.0 ? (H - p.y) / d.y : (d.y < 0.0 ? -p.y / d.y : 1e5);
          float tz = D / d.z;
          float t = min(tz, min(tx, ty));
          vec3 h = p + d * t;
          float rs = wHash(cellId * 7.31 + seed * 17.0);
          vec3 wallC = mix(vec3(0.78, 0.74, 0.66), vec3(0.62, 0.68, 0.74), rs);
          if (store > 0.5) wallC = mix(vec3(0.9, 0.88, 0.84), vec3(0.85, 0.75, 0.6), rs);
          vec3 floorC = mix(vec3(0.38, 0.27, 0.18), vec3(0.5, 0.5, 0.52), step(0.5, wHash(cellId + 3.3)));
          vec3 c;
          ceilLight = 0.0;
          if (t == tz) {
            c = wallC * 0.85;
            // Furniture / shelving silhouette against the back wall.
            float fx0 = 0.15 + 0.3 * rs;
            if (h.x > fx0 * W && h.x < (fx0 + 0.45) * W && h.y < (store > 0.5 ? 1.8 : 0.85)) c = mix(vec3(0.16, 0.14, 0.13), vec3(0.35, 0.3, 0.26), rs);
            // Picture / screen.
            if (h.y > 1.3 && h.y < 1.9 && abs(h.x - W * (0.75 - 0.4 * rs)) < 0.4) c = vec3(0.12, 0.13, 0.16);
          } else if (t == tx) {
            c = wallC * 0.68;
          } else if (d.y < 0.0) {
            c = floorC * (0.6 + 0.2 * step(0.5, fract(h.x * 1.5 + h.z * 0.25)));
          } else {
            c = vec3(0.88);
            vec2 lp = vec2(h.x - W * 0.5, h.z - D * 0.45);
            ceilLight = 1.0 - smoothstep(0.35, 0.45, max(abs(lp.x) / 1.2, abs(lp.y) / 0.6));
          }
          // Darker deeper inside the room.
          c *= mix(1.0, 0.55, clamp(h.z / D, 0.0, 1.0));
          return c;
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec2 cellId = floor(vCell);
        vec2 f = fract(vCell);
        bool isWall = abs(vWN.y) < 0.5;
        // Per-building seed from the tint colour, per-window seed from the cell.
        // Quantised: interpolation jitter through the hash would otherwise turn into per-pixel noise.
        float bSeed = wHash(vec2(dot(floor(vColor.rgb * 64.0 + 0.5), vec3(1.0, 67.0, 4489.0)) * 0.001, 3.7));
        float wSeed = wHash(cellId + bSeed * 91.0);
        vec4 wr = uWin;
        float ground = step(cellId.y, 0.5) * uStore;
        if (ground > 0.5) wr = vec4(0.03, 0.97, 0.06, 0.78);
        float aa = fwidth(vCell.x) * 1.2;
        float winM = isWall ? rectMask(f, wr, aa) : 0.0;
        float frameM = isWall ? rectMask(f, wr + vec4(-0.035, 0.035, -0.04, 0.04), aa) - winM : 0.0;
        // Mullions split the glass.
        float mull = 0.0;
        if (uMull > 0.5 && winM > 0.0) {
          float mx = abs(f.x - (wr.x + wr.y) * 0.5);
          mull = 1.0 - smoothstep(0.008, 0.008 + aa, mx);
          if (ground > 0.5) mull = max(mull, 1.0 - smoothstep(0.008, 0.008 + aa, abs(fract(f.x * 3.0) - 0.5) / 3.0));
        }
        // Glass: tinted, reflective; the room behind it is added as emission below.
        float blinds = step(0.72, wSeed);
        float blindLevel = blinds * (0.25 + 0.6 * wHash(cellId * 2.9 + 1.0));
        float blindM = step(1.0 - blindLevel, (f.y - wr.z) / max(0.01, wr.w - wr.z));
        vec3 interior = uGlass;
        // Storefront band: dark sign fascia above the glass.
        float fascia = ground * step(wr.w + 0.02, f.y) * step(f.y, 0.93);
        vec3 wallCol = diffuseColor.rgb;
        vec3 col = mix(wallCol, uFrame, clamp(frameM + mull, 0.0, 1.0));
        col = mix(col, interior, winM * (1.0 - mull));
        col = mix(col, vec3(0.08, 0.09, 0.1), fascia);
        // Grime: darker near the ground and under window sills.
        float grime = (1.0 - smoothstep(0.0, 3.0, vWP.y)) * 0.25 + wFbm(vWP.xz * 0.3 + vWP.y * 0.2) * 0.12;
        col *= 1.0 - grime * (1.0 - winM);
        diffuseColor.rgb = col;
        float glassM = winM * (1.0 - mull);
        float litRoom = step(1.0 - uLit * 0.75, wHash(cellId * 3.1 + bSeed * 13.0));
        float ceilL = 0.0;
        vec3 room = glassM > 0.0 ? roomColor(f, cellId, bSeed, ground, litRoom, ceilL) : vec3(0.0);
        room = mix(room, vec3(0.82, 0.78, 0.7), blindM);`,
      )
      .replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR )
          diffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), glassM);
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.05, glassM);
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.5, uWet);`,
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        metalnessFactor = glassM * uGlassMetal * (0.8 + 0.4 * wSeed);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, clamp(glassM + frameM, 0.0, 1.0)));`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `float nightK = smoothstep(0.35, 0.85, uNight);
        float lit = max(litRoom, ground * step(0.3, wSeed) * 0.55) * glassM;
        vec3 warm = mix(vec3(1.0, 0.78, 0.55), vec3(0.85, 0.9, 1.0), step(0.75, wHash(cellId + 9.0)));
        // What is seen through the glass: rooms in daylight (dim relative to outside),
        // lit rooms with a ceiling fixture at night. Reflective glass shows less.
        float through = 1.0 - uGlassMetal * 0.75;
        vec3 dayRoom = room * 0.11 * (1.0 + ground * 0.25);
        vec3 nightRoom = room * warm * lit * (0.55 + 0.6 * pow(wHash(cellId * 5.3), 2.0)) + warm * ceilL * lit * 2.5;
        totalEmissiveRadiance = (dayRoom * (1.0 - nightK) + nightRoom * nightK) * glassM * through;
        totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * fascia * step(0.5, wSeed) * 0.5 * nightK;`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#ifdef USE_AOMAP
          float ambientOcclusion = mix((texture2D(aoMap, vAoMapUv).r - 1.0) * aoMapIntensity + 1.0, 1.0, glassM);
          reflectedLight.indirectDiffuse *= ambientOcclusion;
        #endif`,
      );
  };
  return tag(`facade-${style}`)(m) as THREE.MeshStandardMaterial;
}

// ------------------------------------------------------------------ roofs

export function roofMaterial(flat: PbrSet, tiles: PbrSet): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    map: flat.map,
    normalMap: flat.normalMap,
    roughnessMap: flat.arm,
    roughness: 1,
    metalness: 0,
    vertexColors: true,
  });
  const u = { tTiles: { value: tiles.map }, nTiles: { value: tiles.normalMap }, aTiles: { value: tiles.arm } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, worldUniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;")
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        vWP = (modelMatrix * vec4(position, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * normal);
        // Flat roofs: world XZ. Pitched roofs: along the eaves × up the slope.
        vec2 ruv = abs(vWN.y) > 0.97 ? vWP.xz / 4.0 : vec2(abs(vWN.x) > abs(vWN.z) ? vWP.z : vWP.x, vWP.y / max(0.3, length(vWN.xz)) ) / 2.2;
        vMapUv = ruv; vNormalMapUv = ruv; vRoughnessMapUv = ruv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D tTiles; uniform sampler2D nTiles; uniform sampler2D aTiles; uniform float uWet;\nvarying vec3 vWP; varying vec3 vWN;")
      .replace(
        "#include <map_fragment>",
        `float pitched = 1.0 - step(0.97, abs(vWN.y));
        vec4 roofTex = mix(texture2D(map, vMapUv), texture2D(tTiles, vMapUv), pitched);
        diffuseColor *= roofTex;`,
      )
      .replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR )
          diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb * 1.25, pitched);
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix(texture2D(roughnessMap, vRoughnessMapUv).g, texture2D(aTiles, vRoughnessMapUv).g, pitched);
        roughnessFactor = mix(roughnessFactor, 0.15, uWet * 0.7);`,
      )
      .replace("vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;", "vec3 mapN = mix(texture2D(normalMap, vNormalMapUv).xyz, texture2D(nTiles, vNormalMapUv).xyz, pitched) * 2.0 - 1.0;");
  };
  return tag("roof")(m) as THREE.MeshStandardMaterial;
}
