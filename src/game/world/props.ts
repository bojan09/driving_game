/**
 * Procedural prop geometries (palms, trees, lamps, umbrellas, rocks...).
 * Each prop is one merged, vertex-coloured geometry rendered as an
 * InstancedMesh, so hundreds of props cost one draw call per type.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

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

export function palmGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  // Slightly curved trunk from stacked segments.
  const segs = 6;
  const height = 9;
  for (let i = 0; i < segs; i++) {
    const y0 = (i / segs) * height;
    const r0 = 0.28 - i * 0.025;
    const seg = new THREE.CylinderGeometry(r0 - 0.03, r0, height / segs + 0.05, 7);
    seg.translate(Math.sin(i * 0.35) * 0.35, y0 + height / segs / 2, 0);
    parts.push(colored(seg, i % 2 ? "#8a6a48" : "#7a5c3d"));
  }
  const topX = Math.sin((segs - 1) * 0.35) * 0.35;
  // Fronds: drooping leaf strips.
  const fronds = 8;
  for (let f = 0; f < fronds; f++) {
    const leaf = new THREE.BufferGeometry();
    const pts: number[] = [];
    const len = 4.2;
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const w0 = Math.sin(t0 * Math.PI) * 0.75 + 0.05;
      const w1 = Math.sin(t1 * Math.PI) * 0.75 + 0.05;
      const y0 = Math.sin(t0 * 1.2) * 1.0 - t0 * t0 * 2.4;
      const y1 = Math.sin(t1 * 1.2) * 1.0 - t1 * t1 * 2.4;
      const x0 = t0 * len;
      const x1 = t1 * len;
      pts.push(x0, y0, -w0, x1, y1, -w1, x1, y1, w1, x0, y0, -w0, x1, y1, w1, x0, y0, w0);
    }
    leaf.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    leaf.computeVertexNormals();
    leaf.rotateY((f / fronds) * Math.PI * 2 + f * 0.2);
    leaf.translate(topX, height, 0);
    parts.push(colored(leaf, f % 2 ? "#3f8a3a" : "#4e9b41"));
  }
  const coconut = new THREE.IcosahedronGeometry(0.35, 0);
  coconut.translate(topX, height - 0.3, 0);
  parts.push(colored(coconut, "#5b4a2a"));
  return mergeGeometries(parts)!;
}

export function treeGeometry() {
  const trunk = new THREE.CylinderGeometry(0.22, 0.32, 3, 7);
  trunk.translate(0, 1.5, 0);
  const c1 = new THREE.IcosahedronGeometry(2.4, 1);
  c1.translate(0, 4.4, 0);
  const c2 = new THREE.IcosahedronGeometry(1.8, 1);
  c2.translate(0.9, 5.6, 0.4);
  const c3 = new THREE.IcosahedronGeometry(1.6, 1);
  c3.translate(-0.8, 5.2, -0.6);
  return mergeGeometries([colored(trunk, "#6b4d33"), colored(c1, "#4f8a3c"), colored(c2, "#5c9a44"), colored(c3, "#467d36")])!;
}

export function pineGeometry() {
  const trunk = new THREE.CylinderGeometry(0.2, 0.3, 2.5, 6);
  trunk.translate(0, 1.25, 0);
  const parts = [colored(trunk, "#5e4430")];
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.ConeGeometry(2.4 - i * 0.6, 3.2, 8);
    cone.translate(0, 3.2 + i * 1.9, 0);
    parts.push(colored(cone, i % 2 ? "#2f6b3a" : "#2a5f34"));
  }
  return mergeGeometries(parts)!;
}

export function bushGeometry() {
  const a = new THREE.IcosahedronGeometry(1, 1);
  a.scale(1.3, 0.8, 1.1);
  a.translate(0, 0.6, 0);
  const b = new THREE.IcosahedronGeometry(0.8, 1);
  b.translate(0.8, 0.55, 0.3);
  return mergeGeometries([colored(a, "#4a8a3a"), colored(b, "#5a9a46")])!;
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

export function benchGeometry() {
  const seat = new THREE.BoxGeometry(1.8, 0.08, 0.5);
  seat.translate(0, 0.45, 0);
  const back = new THREE.BoxGeometry(1.8, 0.45, 0.06);
  back.translate(0, 0.75, -0.22);
  const l1 = new THREE.BoxGeometry(0.08, 0.45, 0.45);
  l1.translate(-0.8, 0.22, 0);
  const l2 = l1.clone();
  l2.translate(1.6, 0, 0);
  return mergeGeometries([colored(seat, "#8a5a33"), colored(back, "#8a5a33"), colored(l1, "#30343a"), colored(l2, "#30343a")])!;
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
