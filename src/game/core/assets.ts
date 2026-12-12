/**
 * Runtime asset loading: CC0 PBR textures and sky panoramas from public/assets
 * (produced by scripts/fetch_assets.py) and street-furniture models
 * (produced by scripts/build_props.mjs). Everything is loaded once at boot and
 * shared; materials clone textures only to change tiling.
 */
import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export const ASSET_BASE = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/assets`;

export const TEXTURE_SETS = [
  "asphalt",
  "sidewalk",
  "promenade",
  "plaza",
  "grass",
  "sand",
  "dirt",
  "rock",
  "facade_concrete",
  "facade_plaster",
  "roof",
  "planks",
  "roof_tiles",
  "metal_sheet",
  "facade_paint",
] as const;
export type TextureSetName = (typeof TEXTURE_SETS)[number];

/** Albedo (sRGB), OpenGL normal map, and packed AO/roughness/metalness (R/G/B). */
export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  arm: THREE.Texture;
}

export interface SkyKeyframe {
  key: string;
  /** In-game hour this panorama represents; -1 for the overcast weather sky. */
  hour: number;
  /** Direction of the sun in the panorama (equirect azimuth, radians) and its elevation. */
  sunAzimuth: number;
  sunElevation: number;
  /** Linear-space average colour just above the horizon (fog colour). */
  horizon: THREE.Color;
  background: THREE.Texture;
  lighting: THREE.DataTexture;
}

export const PROP_MODELS = ["lamp", "bench", "bin", "utility_box", "hydrant"] as const;
export type PropModelName = (typeof PROP_MODELS)[number];

/** A prop model flattened into (geometry, material) pairs, ready to instance. */
export interface PropModel {
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[];
}

export interface GameAssets {
  textures: Record<TextureSetName, PbrSet>;
  props: Record<PropModelName, PropModel>;
  skies: SkyKeyframe[];
  overcast: SkyKeyframe;
  dispose(): void;
}

interface SkyManifest {
  crop: number;
  skies: { key: string; hour: number; sunAzimuth: number; sunElevation: number; horizon: [number, number, number] }[];
}

export let SKY_CROP = 0.56;

export async function loadAssets(anisotropy: number, onProgress: (p: number) => void): Promise<GameAssets> {
  const texLoader = new THREE.TextureLoader();
  const hdrLoader = new HDRLoader();
  const all: THREE.Texture[] = [];
  let done = 0;
  let total = 1;
  const tick = () => onProgress(Math.min(1, ++done / total));

  const loadTex = (url: string, srgb: boolean) =>
    texLoader.loadAsync(url).then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = anisotropy;
      all.push(t);
      tick();
      return t;
    });

  const manifest = (await (await fetch(`${ASSET_BASE}/sky/skies.json`)).json()) as SkyManifest;
  SKY_CROP = manifest.crop;
  total = TEXTURE_SETS.length * 3 + manifest.skies.length * 2 + PROP_MODELS.length;

  const gltfLoader = new GLTFLoader();
  const disposables: { dispose(): void }[] = [];
  const propEntries = Promise.all(
    PROP_MODELS.map(async (name) => {
      const gltf = await gltfLoader.loadAsync(`${ASSET_BASE}/props/${name}.glb`);
      gltf.scene.updateMatrixWorld(true);
      const parts: PropModel["parts"] = [];
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        // Bake the node transform so every part instances from the model origin.
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        const material = mesh.material as THREE.MeshStandardMaterial;
        for (const t of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap])
          if (t) t.anisotropy = anisotropy;
        parts.push({ geometry, material });
        disposables.push(geometry, material);
        mesh.geometry.dispose();
      });
      tick();
      return [name, { parts }] as const;
    }),
  );

  const textureEntries = Promise.all(
    TEXTURE_SETS.map(async (name) => {
      const [map, normalMap, arm] = await Promise.all([
        loadTex(`${ASSET_BASE}/tex/${name}_diff.jpg`, true),
        loadTex(`${ASSET_BASE}/tex/${name}_nor.jpg`, false),
        loadTex(`${ASSET_BASE}/tex/${name}_arm.jpg`, false),
      ]);
      return [name, { map, normalMap, arm }] as const;
    }),
  );

  const skyEntries = Promise.all(
    manifest.skies.map(async (s) => {
      const [background, lighting] = await Promise.all([
        loadTex(`${ASSET_BASE}/sky/${s.key}.jpg`, true).then((t) => {
          t.wrapT = THREE.ClampToEdgeWrapping;
          t.anisotropy = 1;
          t.generateMipmaps = false;
          t.minFilter = THREE.LinearFilter;
          return t;
        }),
        hdrLoader.loadAsync(`${ASSET_BASE}/sky/${s.key}_env.hdr`).then((t) => {
          t.wrapS = THREE.RepeatWrapping;
          t.minFilter = THREE.LinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = false;
          t.needsUpdate = true;
          all.push(t);
          tick();
          return t;
        }),
      ]);
      const horizon = new THREE.Color().setRGB(s.horizon[0], s.horizon[1], s.horizon[2], THREE.SRGBColorSpace);
      return { key: s.key, hour: s.hour, sunAzimuth: s.sunAzimuth, sunElevation: s.sunElevation, horizon, background, lighting } satisfies SkyKeyframe;
    }),
  );

  const [textures, skies, props] = await Promise.all([textureEntries, skyEntries, propEntries]);
  const overcast = skies.find((s) => s.hour < 0)!;
  return {
    textures: Object.fromEntries(textures) as Record<TextureSetName, PbrSet>,
    props: Object.fromEntries(props) as Record<PropModelName, PropModel>,
    skies: skies.filter((s) => s.hour >= 0).sort((a, b) => a.hour - b.hour),
    overcast,
    dispose() {
      for (const t of all) t.dispose();
      for (const d of disposables) d.dispose();
      for (const [, { parts }] of props)
        for (const { material } of parts) {
          const m = material as THREE.MeshStandardMaterial;
          for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap]) t?.dispose();
        }
    },
  };
}

/**
 * Standard PBR material from a texture set, tiled every `tileMeters` metres
 * (geometry UVs are in metres). Textures are cloned so tiling is per material.
 */
export function pbrMaterial(
  set: PbrSet,
  tileMeters: number,
  opts: THREE.MeshStandardMaterialParameters & { normalStrength?: number } = {},
): THREE.MeshStandardMaterial {
  const rep = 1 / tileMeters;
  const clone = (t: THREE.Texture) => {
    const c = t.clone();
    c.repeat.set(rep, rep);
    c.needsUpdate = true;
    return c;
  };
  const arm = clone(set.arm);
  const { normalStrength = 1, ...rest } = opts;
  const m = new THREE.MeshStandardMaterial({
    map: clone(set.map),
    normalMap: clone(set.normalMap),
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: arm,
    metalnessMap: arm,
    aoMap: arm,
    aoMapIntensity: 0.8,
    roughness: 1,
    metalness: 0,
    ...rest,
  });
  return m;
}

/** Dispose a material made by pbrMaterial (its cloned textures included). */
export function disposePbr(m: THREE.MeshStandardMaterial) {
  m.map?.dispose();
  m.normalMap?.dispose();
  m.roughnessMap?.dispose();
  m.dispose();
}
