/**
 * Vegetation: palms, broadleaf trees, pines and bushes.
 *
 * Foliage is built from alpha-tested cards that sample a procedurally painted
 * atlas (palm fronds, leaf clusters, pine branches), with normals bent
 * outwards from each canopy centre so crowns shade as soft volumes rather than
 * flat planes. Trunks are curved tubes with a painted bark atlas. Everything
 * is instanced (one draw call per part), and leaves sway in the wind.
 *
 * Atlas layout (UV space, v up):
 *   foliage: frond      u 0.00-0.25, v 0-1
 *            pine       u 0.25-0.75, v 0-0.5
 *            leaves     u 0.25-0.75, v 0.5-1
 *            dry frond  u 0.75-1.00, v 0-1
 *   bark:    palm rings u 0-0.5, tree bark u 0.5-1
 */
import * as THREE from "three";
import { createRng, type Rng } from "../util/rng";
import { worldUniforms } from "./materials";

type Rect = [number, number, number, number]; // u0, v0, u1, v1
const FROND: Rect = [0, 0, 0.25, 1];
const PINE: Rect = [0.25, 0, 0.75, 0.5];
const LEAVES: Rect = [0.25, 0.5, 0.75, 1];
const DRY: Rect = [0.75, 0, 1, 1];
const PALM_BARK: Rect = [0, 0, 0.5, 1];
const TREE_BARK: Rect = [0.5, 0, 1, 1];

// ------------------------------------------------------------------ textures

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext("2d")! };
}

function hsl(h: number, s: number, l: number, a = 1) {
  return `hsla(${h.toFixed(1)}, ${(s * 100).toFixed(1)}%, ${(l * 100).toFixed(1)}%, ${a})`;
}

/** Paint one palm frond along the region's v axis (base at v0, tip at v1). */
function paintFrond(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, rng: Rng, dry: boolean) {
  const cx = x0 + w / 2;
  // Rachis (centre rib), drawn bottom (base) to top (tip).
  ctx.strokeStyle = dry ? hsl(32, 0.35, 0.32) : hsl(70, 0.35, 0.35);
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx, y0 + h);
  ctx.lineTo(cx, y0 + 6);
  ctx.stroke();
  const n = 64;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n; // 0 base .. 1 tip
    const y = y0 + h - t * (h - 10);
    const len = (w / 2 - 3) * (0.45 + 0.55 * Math.sin(Math.min(1, t * 1.1) * Math.PI * 0.95)) * rng.range(0.9, 1.04);
    for (const side of [-1, 1]) {
      const droop = len * rng.range(0.25, 0.45);
      const hue = dry ? rng.range(28, 38) : rng.range(82, 104);
      const light = dry ? rng.range(0.3, 0.42) : rng.range(0.2, 0.33) + t * 0.05;
      ctx.fillStyle = hsl(hue, dry ? 0.4 : rng.range(0.45, 0.6), light);
      // Leaflet: thin tapered blade from the rib outwards and towards the tip.
      const bw = Math.max(4, 11 * (1 - t * 0.45));
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.quadraticCurveTo(cx + side * len * 0.5, y - droop * 0.6 - bw, cx + side * len, y - droop);
      ctx.quadraticCurveTo(cx + side * len * 0.5, y - droop * 0.6 + bw, cx, y + bw * 0.8);
      ctx.closePath();
      ctx.fill();
      // Highlight along the leaflet's midrib.
      ctx.strokeStyle = dry ? hsl(35, 0.3, 0.5, 0.35) : hsl(80, 0.4, 0.45, 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.quadraticCurveTo(cx + side * len * 0.5, y - droop * 0.6, cx + side * len * 0.95, y - droop * 0.97);
      ctx.stroke();
    }
  }
}

/** A roughly round cluster of small leaves. */
function paintLeaves(ctx: CanvasRenderingContext2D, x0: number, y0: number, s: number, rng: Rng) {
  const cx = x0 + s / 2;
  const cy = y0 + s / 2;
  for (let i = 0; i < 900; i++) {
    const a = rng.range(0, Math.PI * 2);
    const rr = Math.sqrt(rng.next()) * s * 0.44;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    const depth = rr / (s * 0.44); // outer leaves are lit, inner ones shaded
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rng.range(0, Math.PI * 2));
    ctx.fillStyle = hsl(rng.range(88, 112), rng.range(0.38, 0.55), 0.13 + depth * 0.16 + rng.range(-0.03, 0.04));
    const L = rng.range(9, 15);
    ctx.beginPath();
    ctx.ellipse(0, 0, L, L * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Twigs peeking through.
  ctx.strokeStyle = hsl(25, 0.3, 0.2, 0.7);
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const a = rng.range(0, Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * s * 0.3, cy + Math.sin(a) * s * 0.3);
    ctx.stroke();
  }
}

/** A conifer branch: twig along the region's u axis (base at u0) with needles. */
function paintPine(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, rng: Rng) {
  const cy = y0 + h / 2;
  for (let b = 0; b < 14; b++) {
    const t = b / 14;
    const x = x0 + 8 + t * (w - 30);
    const len = (h / 2 - 8) * (1 - t * 0.7);
    ctx.strokeStyle = hsl(25, 0.3, 0.22);
    ctx.lineWidth = 2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.lineTo(x + len * 0.6, cy + side * len);
      ctx.stroke();
      for (let k = 0; k < 26; k++) {
        const s = k / 26;
        const px = x + len * 0.6 * s;
        const py = cy + side * len * s;
        ctx.strokeStyle = hsl(rng.range(120, 150), rng.range(0.3, 0.45), rng.range(0.12, 0.24));
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + rng.range(4, 10), py + rng.range(-9, 9));
        ctx.stroke();
      }
    }
  }
  ctx.strokeStyle = hsl(25, 0.3, 0.2);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x0 + 4, cy);
  ctx.lineTo(x0 + w - 16, cy);
  ctx.stroke();
}

function foliageTexture(aniso: number) {
  const S = 1024;
  const { c, ctx } = makeCanvas(S, S);
  const rng = createRng(4711);
  const px = (r: Rect) => [r[0] * S, (1 - r[3]) * S, (r[2] - r[0]) * S, (r[3] - r[1]) * S] as const;
  {
    const [x, y, w, h] = px(FROND);
    paintFrond(ctx, x, y, w, h, rng, false);
  }
  {
    const [x, y, w, h] = px(DRY);
    paintFrond(ctx, x, y, w, h, rng, true);
  }
  {
    const [x, y, s] = px(LEAVES);
    paintLeaves(ctx, x, y, s, rng);
  }
  {
    const [x, y, w, h] = px(PINE);
    paintPine(ctx, x, y, w, h, rng);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

function barkTexture(aniso: number) {
  const W = 256;
  const H = 512;
  const { c, ctx } = makeCanvas(W, H);
  const rng = createRng(99);
  // Palm: grey-brown with horizontal leaf-scar rings.
  ctx.fillStyle = hsl(30, 0.18, 0.38);
  ctx.fillRect(0, 0, W / 2, H);
  for (let y = 0; y < H; y += 14) {
    ctx.fillStyle = hsl(28, 0.2, rng.range(0.22, 0.3));
    ctx.fillRect(0, y + rng.range(-1, 1), W / 2, rng.range(3, 6));
    ctx.fillStyle = hsl(32, 0.15, rng.range(0.44, 0.52), 0.6);
    ctx.fillRect(0, y + 6, W / 2, 2);
  }
  // Tree bark: vertical fissures.
  ctx.fillStyle = hsl(25, 0.22, 0.28);
  ctx.fillRect(W / 2, 0, W / 2, H);
  for (let i = 0; i < 160; i++) {
    const x = W / 2 + rng.next() * (W / 2);
    const y = rng.next() * H;
    ctx.strokeStyle = hsl(24, 0.25, rng.range(0.12, 0.4), 0.7);
    ctx.lineWidth = rng.range(1, 3);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rng.range(-3, 3), y + rng.range(20, 70));
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

// ------------------------------------------------------------------ geometry

class Mesher {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  /** Per-vertex sway weight (0 = rigid). */
  sway: number[] = [];
  private idx: number[] = [];
  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, sway: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.sway.push(sway);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("sway", new THREE.Float32BufferAttribute(this.sway, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Tube along a spine, radius per spine point; bark UVs inside `rect`. */
function tube(m: Mesher, spine: THREE.Vector3[], radii: number[], rect: Rect, radial = 8, vPerMetre = 0.5, sway = 0) {
  const up = new THREE.Vector3(0, 1, 0);
  let v = 0;
  const rings: number[][] = [];
  for (let i = 0; i < spine.length; i++) {
    const p = spine[i];
    const dir = (i < spine.length - 1 ? spine[i + 1].clone().sub(p) : p.clone().sub(spine[i - 1])).normalize();
    const side = Math.abs(dir.dot(up)) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().crossVectors(up, dir).normalize();
    const fwd = new THREE.Vector3().crossVectors(dir, side).normalize();
    if (i > 0) v += spine[i].distanceTo(spine[i - 1]) * vPerMetre;
    const ring: number[] = [];
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(fwd, Math.sin(a));
      const q = p.clone().addScaledVector(n, radii[i]);
      ring.push(m.vert(q, n, lerp(rect[0], rect[2], k / radial), v, sway * (i / (spine.length - 1))));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < radial; k++) m.quad(rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]);
  }
}

/** Camera-independent foliage card; normals bent away from `centre`. */
function card(m: Mesher, c: THREE.Vector3, right: THREE.Vector3, upv: THREE.Vector3, w: number, h: number, rect: Rect, centre: THREE.Vector3, bend: number, sway: number) {
  const face = new THREE.Vector3().crossVectors(right, upv).normalize();
  const corners: [number, number][] = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  const ids = corners.map(([sx, sy]) => {
    const p = c.clone().addScaledVector(right, sx * w).addScaledVector(upv, sy * h);
    const radial = p.clone().sub(centre).normalize();
    const n = radial.lerp(face.clone().multiplyScalar(Math.sign(face.dot(radial)) || 1), 1 - bend).normalize();
    return m.vert(p, n, lerp(rect[0], rect[2], sx + 0.5), lerp(rect[1], rect[3], sy + 0.5), sway);
  });
  m.quad(ids[0], ids[1], ids[2], ids[3]);
}

export interface PlantParts {
  trunk: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry;
}

export function palmParts(seed = 1): PlantParts {
  const rng = createRng(seed);
  const trunk = new Mesher();
  const leaves = new Mesher();
  const H = 9;
  const lean = rng.range(0.6, 1.1);
  const spine: THREE.Vector3[] = [];
  const radii: number[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    spine.push(new THREE.Vector3(lean * t * t, t * H, 0));
    radii.push(0.2 + 0.09 * (1 - t) + 0.12 * Math.max(0, 1 - t * 8)); // flared base
  }
  tube(trunk, spine, radii, PALM_BARK, 10, 0.5, 0.25);
  const top = spine[spine.length - 1].clone();
  // Crown boss.
  const boss: THREE.Vector3[] = [top.clone().add(new THREE.Vector3(0, -0.6, 0)), top.clone().add(new THREE.Vector3(0, 0.25, 0))];
  tube(trunk, boss, [0.3, 0.12], PALM_BARK, 8, 1, 0.3);

  // Fronds: two whorls (upper rising, lower drooping) + a few dry hanging ones.
  const frond = (yaw: number, pitch: number, len: number, rect: Rect, dry: boolean) => {
    const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const segs = 10;
    const half = 0.85;
    const rows: number[][] = [];
    const centre = top.clone().add(new THREE.Vector3(0, -1, 0));
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const along = t * len;
      // Arc: start at `pitch`, droop under gravity towards the tip.
      const y = Math.sin(pitch) * along - (dry ? 0.5 : 0.28) * along * along * (1 - Math.sin(pitch) * 0.3);
      const p = top.clone().addScaledVector(dir, along * Math.cos(pitch * 0.6)).add(new THREE.Vector3(0, y, 0));
      const fold = half * 0.35 * (1 - t * 0.5); // leaflets angle up into a V
      const l = p.clone().addScaledVector(side, -half).add(new THREE.Vector3(0, fold, 0));
      const r = p.clone().addScaledVector(side, half).add(new THREE.Vector3(0, fold, 0));
      const v = lerp(rect[1], rect[3], t);
      const nUp = p.clone().sub(centre).normalize().lerp(new THREE.Vector3(0, 1, 0), 0.5).normalize();
      const sw = 0.4 + t;
      rows.push([leaves.vert(l, nUp, rect[0], v, sw), leaves.vert(p, nUp, (rect[0] + rect[2]) / 2, v, sw), leaves.vert(r, nUp, rect[2], v, sw)]);
    }
    for (let s = 0; s < segs; s++) {
      leaves.quad(rows[s][0], rows[s][1], rows[s + 1][1], rows[s + 1][0]);
      leaves.quad(rows[s][1], rows[s][2], rows[s + 1][2], rows[s + 1][1]);
    }
  };
  const n1 = 9;
  for (let f = 0; f < n1; f++) frond((f / n1) * Math.PI * 2 + rng.range(-0.15, 0.15), rng.range(0.35, 0.7), rng.range(3.6, 4.4), FROND, false);
  const n2 = 7;
  for (let f = 0; f < n2; f++) frond(((f + 0.5) / n2) * Math.PI * 2 + rng.range(-0.2, 0.2), rng.range(-0.15, 0.15), rng.range(3.2, 4.0), FROND, false);
  for (let f = 0; f < 3; f++) frond(rng.range(0, Math.PI * 2), -0.9, 2.6, DRY, true);
  return { trunk: trunk.build(), foliage: leaves.build() };
}

export function treeParts(seed = 2): PlantParts {
  const rng = createRng(seed);
  const trunk = new Mesher();
  const leaves = new Mesher();
  const H = 3.2;
  tube(trunk, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.05, H * 0.5, 0), new THREE.Vector3(0, H, 0.05)], [0.3, 0.24, 0.2], TREE_BARK, 9, 0.5);
  const crown = new THREE.Vector3(0, H + 1.9, 0);
  // Main limbs.
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const end = new THREE.Vector3(Math.cos(a) * 1.6, H + rng.range(1.2, 2.4), Math.sin(a) * 1.6);
    tube(trunk, [new THREE.Vector3(0, H - 0.2, 0), new THREE.Vector3(end.x * 0.5, (H + end.y) / 2 + 0.2, end.z * 0.5), end], [0.14, 0.1, 0.05], TREE_BARK, 6, 0.5, 0.2);
  }
  // Canopy: cards scattered through an ellipsoid, facing roughly outwards.
  const n = 60;
  for (let i = 0; i < n; i++) {
    const u = rng.next() * 2 - 1;
    const th = rng.range(0, Math.PI * 2);
    const rr = Math.cbrt(rng.range(0.25, 1));
    const dir = new THREE.Vector3(Math.sqrt(1 - u * u) * Math.cos(th), u * 0.8, Math.sqrt(1 - u * u) * Math.sin(th));
    const c = crown.clone().add(dir.clone().multiply(new THREE.Vector3(2.5, 2.0, 2.5)).multiplyScalar(rr));
    const right = new THREE.Vector3(rng.range(-1, 1), rng.range(-0.4, 0.4), rng.range(-1, 1)).normalize();
    const upv = new THREE.Vector3().crossVectors(dir, right).normalize();
    if (upv.lengthSq() < 0.01) continue;
    const s = rng.range(1.6, 2.4);
    card(leaves, c, right, upv, s, s, LEAVES, crown, 0.25, 0.5 + rr * 0.5);
  }
  return { trunk: trunk.build(), foliage: leaves.build() };
}

export function pineParts(seed = 3): PlantParts {
  const rng = createRng(seed);
  const trunk = new Mesher();
  const leaves = new Mesher();
  const H = 9;
  tube(trunk, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, H, 0)], [0.25, 0.05], TREE_BARK, 6, 0.5);
  const tiers = 9;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const y = 1.6 + t * (H - 1.8);
    const R = lerp(2.4, 0.5, t);
    const count = Math.max(4, Math.round(lerp(9, 4, t)));
    const centre = new THREE.Vector3(0, y - 0.5, 0);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + i * 0.7 + rng.range(-0.2, 0.2);
      const radial = new THREE.Vector3(Math.cos(a), -0.35, Math.sin(a)).normalize();
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      // Card spans from the trunk outwards (u along the branch), tilted to droop.
      const c = new THREE.Vector3(0, y, 0).addScaledVector(radial, R / 2);
      const tilt = side.clone().multiplyScalar(0.9).add(new THREE.Vector3(0, 0.45, 0)).normalize();
      card(leaves, c, radial, tilt, R, R * 0.8, PINE, centre, 0.4, 0.3 + t);
    }
  }
  return { trunk: trunk.build(), foliage: leaves.build() };
}

export function bushParts(seed = 4): THREE.BufferGeometry {
  const rng = createRng(seed);
  const leaves = new Mesher();
  const centre = new THREE.Vector3(0, 0.55, 0);
  for (let i = 0; i < 16; i++) {
    const th = rng.range(0, Math.PI * 2);
    const u = rng.range(-0.2, 1);
    const dir = new THREE.Vector3(Math.cos(th) * Math.sqrt(1 - u * u), u * 0.6, Math.sin(th) * Math.sqrt(1 - u * u));
    const c = centre.clone().add(dir.clone().multiply(new THREE.Vector3(0.9, 0.5, 0.9)));
    const right = new THREE.Vector3(-Math.sin(th), rng.range(-0.3, 0.3), Math.cos(th)).normalize();
    const upv = new THREE.Vector3().crossVectors(dir, right).normalize();
    const s = rng.range(1.0, 1.4);
    card(leaves, c, right, upv, s, s, LEAVES, centre.clone().add(new THREE.Vector3(0, -0.4, 0)), 0.2, 0.25);
  }
  return leaves.build();
}

// ------------------------------------------------------------------ materials

function addWind(m: THREE.MeshStandardMaterial, amount: number, foliage: boolean) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = worldUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nattribute float sway;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          float ph = ip.x * 0.37 + ip.z * 0.23;
          float gust = 0.6 + 0.4 * sin(uTime * 0.4 + ip.x * 0.01);
          float w = sway * ${amount.toFixed(3)} * gust;
          transformed.x += (sin(uTime * 1.3 + ph) + 0.35 * sin(uTime * 3.1 + ph * 2.0 + position.y)) * w;
          transformed.z += (cos(uTime * 1.1 + ph * 1.3) * 0.6 + 0.3 * sin(uTime * 2.7 + position.x * 2.0)) * w;
          transformed.y += sin(uTime * 2.3 + ph + position.x) * w * 0.3;
        }`,
      );
    if (foliage) {
      // Keep the bent canopy normals on both faces (no back-face flip).
      // Alpha-tested foliage thins out in lower mip levels (averaged alpha drops
      // below the cutoff), so boost alpha with the mip level to keep coverage.
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <normal_fragment_begin>",
          `#include <normal_fragment_begin>
          normal = normalize(vNormal);`,
        )
        .replace(
          "#include <alphatest_fragment>",
          `#ifdef USE_MAP
            vec2 texel = vMapUv * 1024.0;
            vec2 ddx = dFdx(texel);
            vec2 ddy = dFdy(texel);
            float mipLevel = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
            diffuseColor.a *= 1.0 + mipLevel * 0.35;
          #endif
          #include <alphatest_fragment>`,
        );
    }
  };
  m.customProgramCacheKey = () => `veg-${amount}-${foliage}`;
}

export interface VegetationKit {
  foliageMat: THREE.MeshStandardMaterial;
  barkMat: THREE.MeshStandardMaterial;
  palm: PlantParts;
  tree: PlantParts;
  pine: PlantParts;
  bush: THREE.BufferGeometry;
  dispose(): void;
}

export function createVegetation(aniso: number): VegetationKit {
  const foliageTex = foliageTexture(aniso);
  const barkTex = barkTexture(aniso);
  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliageTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.7,
    metalness: 0,
  });
  addWind(foliageMat, 0.12, true);
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.95, metalness: 0 });
  addWind(barkMat, 0.12, false);
  const kit: VegetationKit = {
    foliageMat,
    barkMat,
    palm: palmParts(),
    tree: treeParts(),
    pine: pineParts(),
    bush: bushParts(),
    dispose() {
      foliageTex.dispose();
      barkTex.dispose();
      foliageMat.dispose();
      barkMat.dispose();
      for (const g of [kit.palm.trunk, kit.palm.foliage, kit.tree.trunk, kit.tree.foliage, kit.pine.trunk, kit.pine.foliage, kit.bush]) g.dispose();
    },
  };
  return kit;
}
