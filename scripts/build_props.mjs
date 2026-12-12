#!/usr/bin/env node
/**
 * Download CC0 Poly Haven street-furniture models and bake them into small,
 * game-ready GLB files under public/assets/props/.
 *
 * Each source model is flattened, joined per material, welded, simplified
 * with meshoptimizer to a triangle budget, and its textures are resized and
 * re-encoded as WebP. The output is committed, so this script only needs to
 * run when a prop is added or changed.
 *
 *     node scripts/build_props.mjs            # build missing props
 *     node scripts/build_props.mjs --force    # rebuild everything
 *
 * All sources are CC0 (public domain): https://polyhaven.com/license
 */
import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { center, dedup, flatten, join as joinMeshes, prune, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "assets", "props");
const CACHE = join(ROOT, ".asset-cache", "models");
const UA = { "User-Agent": "solenne-bay-asset-fetch/1.0" };
const FORCE = process.argv.includes("--force");

/**
 * [poly haven id, output name, triangle budget, texture size, nodes to drop]
 * Some sources ship several variants side by side; `drop` removes the
 * unwanted ones (matched on node name) before the model is re-centred.
 */
export const PROPS = [
  ["street_lamp_01", "lamp", 2400, 512, null],
  ["painted_wooden_bench", "bench", 1200, 512, null],
  ["metal_trash_can", "bin", 1000, 512, /rust|lid/],
  ["utility_box_01", "utility_box", 900, 512, null],
  ["fire_hydrant", "hydrant", 900, 256, /aged/],
];

async function get(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** Download the 1k glTF and every file it references into the cache. */
async function download(id) {
  const dir = join(CACHE, id);
  const files = JSON.parse((await get(`https://api.polyhaven.com/files/${id}`)).toString());
  const entry = files.gltf["1k"].gltf;
  const main = join(dir, `${id}.gltf`);
  if (!(await exists(main))) {
    await mkdir(dir, { recursive: true });
    for (const [rel, f] of Object.entries(entry.include)) {
      const p = join(dir, rel);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, await get(f.url));
    }
    await writeFile(main, await get(entry.url));
  }
  return main;
}

function triangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : prim.getAttribute("POSITION").getCount()) / 3;
    }
  return n;
}

async function main() {
  await MeshoptSimplifier.ready;
  await mkdir(OUT, { recursive: true });
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const report = {};
  for (const [id, name, budget, texSize, drop] of PROPS) {
    const out = join(OUT, `${name}.glb`);
    if (!FORCE && (await exists(out))) {
      console.log(`skip ${name}`);
      continue;
    }
    const doc = await io.read(await download(id));
    if (drop) for (const node of doc.getRoot().listNodes()) if (drop.test(node.getName())) node.dispose();
    await doc.transform(prune());
    const before = triangles(doc);
    await doc.transform(flatten(), center({ pivot: "below" }), joinMeshes(), weld(), prune(), dedup());
    const ratio = Math.min(1, budget / triangles(doc));
    if (ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01, lockBorder: false }), prune());
    await doc.transform(textureCompress({ encoder: sharp, targetFormat: "webp", resize: [texSize, texSize], quality: 82 }));
    await io.write(out, doc);
    const bytes = (await readFile(out)).length;
    report[name] = { source: `https://polyhaven.com/a/${id}`, triangles: Math.round(triangles(doc)), sourceTriangles: Math.round(before), bytes };
    console.log(`${name}: ${Math.round(before)} -> ${Math.round(triangles(doc))} tris, ${(bytes / 1024).toFixed(0)} KiB`);
  }
  const srcPath = join(OUT, "SOURCES.json");
  const prev = (await exists(srcPath)) ? JSON.parse(await readFile(srcPath, "utf8")) : {};
  await writeFile(
    srcPath,
    JSON.stringify({ license: "CC0 1.0 (public domain) — https://polyhaven.com/license", props: { ...prev.props, ...report } }, null, 2) + "\n",
  );
}

await main();
