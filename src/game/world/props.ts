/**
 * Procedural prop geometries (road lamps, umbrellas, rocks, boats...) and
 * instancing helpers. Vegetation lives in vegetation.ts; CC0 street
 * furniture models are loaded in core/assets.ts.
 * Each prop is one merged, vertex-coloured geometry rendered as an
 * InstancedMesh, so hundreds of props cost one draw call per type.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PropModel } from "../core/assets";

function colored(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute("uv");
  return g;
}

/** Lamp pole + arm (head is a separate emissive instanced mesh). */
export function lampPoleGeometry() {
  const pole = new THREE.CylinderGeometry(0.09, 0.13, 7, 6);
  pole.translate(0, 3.5, 0);
  const arm = new THREE.CylinderGeometry(0.05, 0.05, 1.8, 5);
  arm.rotateZ(Math.PI / 2);
  arm.translate(0.85, 6.9, 0);
  return mergeGeometries([colored(pole, "#3c4148"), colored(arm, "#3c4148")])!;
}

export function lampHeadGeometry() {
  const head = new THREE.BoxGeometry(0.7, 0.18, 0.35);
  head.translate(1.65, 6.82, 0);
  return head;
}

/** Glowing core inside the street_lamp_01 lantern glass (y 3.14-3.51 m). */
export function lanternGlowGeometry() {
  const core = new THREE.CylinderGeometry(0.11, 0.08, 0.3, 8);
  core.translate(0, 3.32, 0);
  return core;
}

export function umbrellaGeometry() {
  const pole = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5);
  pole.translate(0, 1.2, 0);
  const top = new THREE.ConeGeometry(1.4, 0.6, 8, 1, true);
  top.translate(0, 2.5, 0);
  return mergeGeometries([colored(pole, "#eeeeee"), colored(top, "#ffffff")])!;
}

export function rockGeometry() {
  const r = new THREE.DodecahedronGeometry(1, 0);
  r.scale(1.4, 0.8, 1.1);
  return colored(r, "#8d8579");
}

export function railPostGeometry() {
  const post = new THREE.BoxGeometry(0.1, 1.0, 0.1);
  post.translate(0, 0.5, 0);
  const rail = new THREE.BoxGeometry(0.08, 0.08, 4);
  rail.translate(0, 1.0, 2);
  const rail2 = rail.clone();
  rail2.translate(0, -0.45, 0);
  return mergeGeometries([colored(post, "#f4f1ea"), colored(rail, "#f4f1ea"), colored(rail2, "#f4f1ea")])!;
}

export function sailboatGeometry() {
  const hull = new THREE.BoxGeometry(2, 0.8, 6);
  const pos = hull.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > 0 && pos.getY(i) < 0) pos.setX(i, pos.getX(i) * 0.3);
    if (pos.getY(i) < 0) pos.setX(i, pos.getX(i) * 0.6);
  }
  hull.computeVertexNormals();
  hull.translate(0, 0.3, 0);
  const mast = new THREE.CylinderGeometry(0.06, 0.06, 7, 5);
  mast.translate(0, 4.1, 0.3);
  const sail = new THREE.BufferGeometry();
  sail.setAttribute("position", new THREE.Float32BufferAttribute([0, 1.2, 0.4, 0, 7.3, 0.4, 0, 1.2, -2.6, 0, 1.2, -2.6, 0, 7.3, 0.4, 0, 1.2, 0.4], 3));
  sail.computeVertexNormals();
  return mergeGeometries([colored(hull, "#f7f7f5"), colored(mast, "#cccccc"), colored(sail, "#fbfbf8")])!;
}

export function createInstanced(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  transforms: { x: number; y: number; z: number; rot?: number; scale?: number; color?: THREE.ColorRepresentation }[],
  opts: { castShadow?: boolean; receiveShadow?: boolean } = {},
) {
  const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, transforms.length));
  mesh.count = transforms.length;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  transforms.forEach((t, i) => {
    q.setFromAxisAngle(up, t.rot ?? 0);
    s.setScalar(t.scale ?? 1);
    p.set(t.x, t.y, t.z);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (t.color !== undefined) mesh.setColorAt(i, new THREE.Color(t.color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = opts.receiveShadow ?? false;
  mesh.computeBoundingSphere();
  return mesh;
}

/** Instance every part of a loaded prop model with the same transforms. */
export function instanceModel(
  model: PropModel,
  transforms: Parameters<typeof createInstanced>[2],
  opts: Parameters<typeof createInstanced>[3] = {},
) {
  const g = new THREE.Group();
  for (const p of model.parts) g.add(createInstanced(p.geometry, p.material, transforms, opts));
  return g;
}
