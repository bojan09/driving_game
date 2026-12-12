/**
 * Procedural car models with a lofted, smoothly curved body. Each car is
 * split into a few merged geometries so traffic cars cost ~5 draw calls:
 *  - body:    painted panels (material colour = paint)
 *  - glass:   windows (shared glossy material)
 *  - details: trim, grille, wheel wells, plates (vertex coloured, shared material)
 *  - lights:  head/tail lamps (unlit, vertex coloured, shared material)
 *  - wheel:   one wheel (tyre + rim) for the player's animated wheels
 *  - steering/driver: interior parts that are animated or toggled separately
 * The cabin has an interior (dash, seats, door cards) seen through tinted glass.
 * Local frame: +z forward, +y up, origin at the chassis centre used by physics.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VehicleDefinition } from "./definitions";

export interface CarGeometries {
  body: THREE.BufferGeometry;
  /** Windows (shared glossy glass material). */
  glass: THREE.BufferGeometry;
  details: THREE.BufferGeometry;
  lights: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  /** Static wheels (for traffic): 4 wheels merged, already positioned. */
  staticWheels: THREE.BufferGeometry;
  /** Wheel hub positions at rest, local frame (FL, FR, RL, RR). */
  wheelPositions: THREE.Vector3[];
  /** Driver eye position for first-person camera. */
  eye: THREE.Vector3;
  /** Steering wheel centred on its hub, facing +z; place with `steeringPos`/`steeringTilt`. */
  steering: THREE.BufferGeometry;
  steeringPos: THREE.Vector3;
  /** Rotation about x that tilts the wheel towards the driver. */
  steeringTilt: number;
  /** Seated driver figure (vertex coloured), shown when the car is occupied. */
  driver: THREE.BufferGeometry;
  /** Driver + steering wheel merged in place (static; for traffic cars). */
  occupant: THREE.BufferGeometry;
  /** Spinning-rim blur disc on the outer (+x) face of a wheel, axle along x. */
  wheelBlur: THREE.BufferGeometry;
}

interface Profile {
  belt: number; // beltline height (fraction of height above clearance)
  hoodLen: number; // fraction of length
  trunkLen: number;
  roofFront: number; // fraction of length from front where roof starts
  roofRear: number; // fraction from front where roof ends
  noseH: number; // nose height fraction
  tailH: number;
  cabinTaper: number; // width multiplier of greenhouse
  cargo?: boolean; // van: painted cargo box instead of rear glass
  bed?: boolean; // pickup bed
}

const PROFILES: Record<VehicleDefinition["body"]["style"], Profile> = {
  sedan: { belt: 0.52, hoodLen: 0.27, trunkLen: 0.2, roofFront: 0.38, roofRear: 0.7, noseH: 0.36, tailH: 0.5, cabinTaper: 0.86 },
  coupe: { belt: 0.58, hoodLen: 0.33, trunkLen: 0.12, roofFront: 0.44, roofRear: 0.68, noseH: 0.46, tailH: 0.56, cabinTaper: 0.8 },
  hyper: { belt: 0.6, hoodLen: 0.3, trunkLen: 0.1, roofFront: 0.42, roofRear: 0.62, noseH: 0.45, tailH: 0.6, cabinTaper: 0.74 },
  suv: { belt: 0.55, hoodLen: 0.24, trunkLen: 0.04, roofFront: 0.32, roofRear: 0.93, noseH: 0.48, tailH: 0.55, cabinTaper: 0.9 },
  pickup: { belt: 0.6, hoodLen: 0.25, trunkLen: 0.0, roofFront: 0.34, roofRear: 0.55, noseH: 0.52, tailH: 0.6, cabinTaper: 0.9, bed: true },
  van: { belt: 0.45, hoodLen: 0.12, trunkLen: 0.0, roofFront: 0.2, roofRear: 0.98, noseH: 0.42, tailH: 0.5, cabinTaper: 0.96, cargo: true },
};

function colorize(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  if (g.getAttribute("uv")) g.deleteAttribute("uv");
  return g;
}

/** Rounded-rectangle slab facing +z (lamp lenses, grille, plate), depth along z. */
function roundedSlab(w: number, h: number, depth: number, radius: number) {
  const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001);
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r);
  s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r);
  s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  return g;
}

const cache = new Map<string, CarGeometries>();

export function getCarGeometries(def: VehicleDefinition, rideHeight: number): CarGeometries {
  const key = `${def.id}:${rideHeight.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const g = buildCar(def, rideHeight);
  cache.set(key, g);
  return g;
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * The body is a lofted skin: cross-section rings swept along the car's length
 * (rear to front), each ring shaped from the side profile (roof/hood line),
 * the plan (width) and a tumblehome greenhouse, closed by rounded end caps.
 * Wheel arches are carved by pushing skin vertices out of a circle around each
 * axle. Triangles are then sorted into paint, glass and dark trim by position
 * and normal, so one smooth surface yields all three.
 */
function buildCar(def: VehicleDefinition, rideHeight: number): CarGeometries {
  const { length: L, width: W, height: H, clearance: C, style } = def.body;
  const P = PROFILES[style];
  const r = def.wheel.radius;
  const yBase = -rideHeight; // ground level in local frame
  const bot = yBase + C;
  const bodyH = H - C;
  const belt = bot + bodyH * P.belt;
  const roof = yBase + H;
  const front = L / 2;
  const rear = -L / 2;
  const xF = def.wheel.axleFront;
  const xR = -def.wheel.axleRear;
  const wheelY = yBase + r;
  const archR = r + 0.075;
  const noseTop = bot + bodyH * P.noseH;
  const tailTop = bot + bodyH * P.tailH;
  const wsBase = front - L * P.hoodLen;
  const roofF = front - L * P.roofFront;
  const roofR = front - L * P.roofRear;
  const deckStart = rear + L * P.trunkLen;
  const ghRear = P.cargo || P.bed ? roofR : Math.max(deckStart, roofR - L * 0.14);
  const deckH = Math.max(belt + 0.03, tailTop);
  const hw0 = W / 2;

  // ---- Profile functions (z = longitudinal) ----
  const topAt = (z: number): number => {
    if (z >= wsBase) {
      const t = (front - z) / Math.max(0.01, front - wsBase);
      return noseTop + (belt + 0.04 - noseTop) * (1 - (1 - t) * (1 - t));
    }
    if (z >= roofF) {
      const t = (wsBase - z) / Math.max(0.01, wsBase - roofF);
      return belt + 0.04 + (roof - belt - 0.04) * (t * (1.25 - 0.25 * t));
    }
    if (z >= roofR) {
      const m = (roofF + roofR) / 2;
      const hl = Math.max(0.01, (roofF - roofR) / 2);
      return roof - 0.035 * ((z - m) / hl) ** 2;
    }
    if (P.bed) {
      // Cab back wall drops steeply to the bed rails.
      const t = (roofR - z) / 0.08;
      return t < 1 ? roof - 0.035 - (roof - 0.035 - belt - 0.02) * smooth(t) : belt + 0.02;
    }
    if (z >= ghRear) {
      const t = (roofR - z) / Math.max(0.01, roofR - ghRear);
      return roof - 0.035 - (roof - 0.035 - deckH) * (t * (0.7 + 0.3 * t));
    }
    const t = (ghRear - z) / Math.max(0.01, ghRear - rear);
    return deckH + (tailTop - deckH) * t * t;
  };
  const planAt = (z: number) => {
    const e = Math.min(front - z, z - rear);
    return 0.86 + 0.14 * Math.sqrt(Math.min(1, Math.max(0, e) / 0.45));
  };
  const bottomAt = (z: number) => {
    const e = Math.min(front - z, z - rear);
    return bot + 0.1 * (1 - smooth(e / 0.45));
  };
  const hasGlassZ = (z: number) => z <= wsBase && z >= ghRear;
  const shoulderAt = (z: number) => Math.min(belt, topAt(z) - 0.05);

  /** Half ring (right side, x >= 0) from bottom centre up to roof centre. */
  const halfRing = (z: number): [number, number][] => {
    const hw = hw0 * planAt(z);
    const b = bottomAt(z);
    const top = topAt(z);
    const sh = Math.max(b + 0.1, shoulderAt(z));
    // 0 on the hood/deck, 1 where a full-height greenhouse exists (continuous).
    const gh = hasGlassZ(z) ? smooth((top - sh - 0.08) / 0.25) : 0;
    const rhw = hw * (0.9 + (P.cabinTaper - 0.9) * gh);
    const pts: [number, number][] = [
      [0, b],
      [hw * 0.55, b],
      [hw * 0.86, b + 0.005],
      [hw * 0.97, b + 0.05],
      [hw, b + (sh - b) * 0.3],
      [hw * 1.003, b + (sh - b) * 0.55],
      [hw * 0.995, b + (sh - b) * 0.8],
      [hw * 0.975, sh],
      [hw * 0.972, sh + Math.min(0.025, (top - sh) * 0.1)], // window line
    ];
    // Greenhouse / hood surface from the window line to the roof edge.
    const wl = pts[8][1];
    const edgeY = top - Math.min(0.06, (top - sh) * 0.3);
    for (let k = 1; k <= 5; k++) {
      const t = k / 5;
      const tt = t + (Math.sqrt(t) - t) * (1 - gh);
      pts.push([hw * 0.972 + (rhw - hw * 0.972) * tt, wl + (edgeY - wl) * t]);
    }
    pts.push([rhw * 0.8, top - 0.012], [rhw * 0.5, top - 0.003], [rhw * 0.22, top]);
    pts.push([0, top]);
    return pts;
  };
  const HALF = halfRing(0).length;
  const RING = HALF * 2 - 2;
  const fullRing = (z: number) => {
    const h = halfRing(z);
    const ring: [number, number][] = [...h];
    for (let i = HALF - 2; i >= 1; i--) ring.push([-h[i][0], h[i][1]]);
    return ring;
  };

  // ---- Sections: rear cap, body, front cap ----
  const NS = Math.max(60, Math.round(L / 0.055));
  type Section = { z: number; ring: [number, number][]; cap: boolean };
  const sections: Section[] = [];
  const capRings = (z: number, sign: 1 | -1, scales: number[]) => {
    const base = fullRing(z);
    const cy = (bottomAt(z) + topAt(z)) / 2;
    for (const sc of scales) {
      const bulge = 0.03 * (1 - sc * sc);
      sections.push({ z: z + sign * bulge, ring: base.map(([x, y]) => [x * sc, cy + (y - cy) * sc]), cap: true });
    }
  };
  capRings(rear, -1, [0, 0.35, 0.62, 0.84, 0.96]);
  for (let j = 0; j <= NS; j++) {
    const z = rear + (L * j) / NS;
    sections.push({ z, ring: fullRing(z), cap: false });
  }
  capRings(front, 1, [0.96, 0.84, 0.62, 0.35, 0]);

  const nSec = sections.length;
  const pos = new Float32Array(nSec * RING * 3);
  const carved = new Uint8Array(nSec * RING);
  for (let j = 0; j < nSec; j++) {
    const sct = sections[j];
    for (let i = 0; i < RING; i++) {
      const x = sct.ring[i][0];
      let y = sct.ring[i][1];
      let z = sct.z;
      if (!sct.cap) {
        // Carve the wheel arches.
        for (const wz of [xF, xR]) {
          const dz = z - wz;
          const dy = y - wheelY;
          if (Math.abs(dz) >= archR) continue;
          if (dy >= 0) {
            const d = Math.hypot(dz, dy);
            if (d < archR) {
              const k = archR / Math.max(d, 1e-4);
              z = wz + dz * k;
              y = wheelY + dy * k;
              carved[j * RING + i] = 1;
            }
          } else {
            z = wz + Math.sign(dz || 1) * archR;
            carved[j * RING + i] = 1;
          }
        }
      }
      pos.set([x, y, z], (j * RING + i) * 3);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nSec - 1; j++) {
    for (let i = 0; i < RING; i++) {
      const a = j * RING + i;
      const b = j * RING + ((i + 1) % RING);
      const c = a + RING;
      const d = b + RING;
      idx.push(a, b, c, b, d, c);
    }
  }
  const skin = new THREE.BufferGeometry();
  skin.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  skin.setIndex(idx);
  skin.computeVertexNormals();
  const nor = skin.getAttribute("normal").array as Float32Array;

  // ---- Classify triangles ----
  const paintP: number[] = [];
  const paintN: number[] = [];
  const glassP: number[] = [];
  const glassN: number[] = [];
  const trimP: number[] = [];
  const trimN: number[] = [];
  const trimC: number[] = [];
  const DARK = new THREE.Color("#0c0d0f");
  const WELL = new THREE.Color("#060607");
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const bPillar = (roofF + roofR) / 2 + (roofF - roofR) * 0.08;
  const vanGlassRear = P.cargo ? roofF - 0.95 : -Infinity;
  // Ring rows (half-ring quad index): 8..11 side glass, 12 frame/pillar, 13..16 roof.
  const quadRow = (i: number) => (i < HALF - 1 ? i : RING - i - 1);
  const classify = (j: number, i: number, ia: number, ib: number, ic: number): "paint" | "glass" | "dark" | "well" | null => {
    va.fromArray(pos, ia * 3);
    vb.fromArray(pos, ib * 3);
    vc.fromArray(pos, ic * 3);
    fn.subVectors(vb, va).cross(vc.clone().sub(va));
    if (fn.lengthSq() < 1e-12) return null; // degenerate (cap centre, collapsed arch)
    fn.normalize();
    if (carved[ia] && carved[ib] && carved[ic]) return "well";
    if (fn.y < -0.6) return "dark";
    const cx = (va.x + vb.x + vc.x) / 3;
    const cy = (va.y + vb.y + vc.y) / 3;
    const sct = sections[j];
    const zq = (sct.z + sections[j + 1].z) / 2;
    const row = quadRow(i);
    if (sct.cap || sections[j + 1].cap) {
      // Hatch / rear-door windows on the rear cap.
      if ((style === "suv" || style === "van") && fn.z < -0.6 && cy > belt + 0.06 && cy < roof - 0.08 && Math.abs(cx) < hw0 * 0.72) return "glass";
      if (fn.z > 0.6 && cy < bot + (noseTop - bot) * 0.32 && Math.abs(cx) < hw0 * 0.7) return "dark";
      return "paint";
    }
    if (P.bed && fn.z < -0.6 && cy > belt + 0.08 && Math.abs(cx) < hw0 * 0.6) return "glass"; // cab back window
    if (row >= 8 && row <= 11 && zq > ghRear + 0.05 && zq < wsBase - 0.08 && zq > vanGlassRear) {
      return !P.cargo && Math.abs(zq - bPillar) < 0.055 ? "dark" : "glass";
    }
    if (row >= 13) {
      if (zq > roofF + 0.02 && zq < wsBase - 0.03) return "glass"; // windshield
      if (!P.cargo && !P.bed && zq > ghRear + 0.03 && zq < roofR - 0.02) return "glass"; // rear window
    }
    return "paint";
  };
  for (let j = 0; j < nSec - 1; j++) {
    for (let i = 0; i < RING; i++) {
      const a = j * RING + i;
      const b = j * RING + ((i + 1) % RING);
      const c = a + RING;
      const d = b + RING;
      for (const [ia, ib, ic] of [
        [a, b, c],
        [b, d, c],
      ]) {
        const kind = classify(j, i, ia, ib, ic);
        if (!kind) continue;
        const tp = kind === "paint" ? paintP : kind === "glass" ? glassP : trimP;
        const tn = kind === "paint" ? paintN : kind === "glass" ? glassN : trimN;
        for (const k of [ia, ib, ic]) {
          tp.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
          tn.push(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]);
          if (tp === trimP) {
            const col = kind === "well" ? WELL : DARK;
            trimC.push(col.r, col.g, col.b);
          }
        }
      }
    }
  }
  // ---- Panel gaps and door handles ----
  const handles: THREE.BufferGeometry[] = [];
  // Thin dark strips laid 2 mm proud of the skin, following its curvature.
  const seamC = new THREE.Color("#07080a");
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3) => {
    for (const v of [a, b, c]) {
      trimP.push(v.x, v.y, v.z);
      trimN.push(n.x, n.y, n.z);
      trimC.push(seamC.r, seamC.g, seamC.b);
    }
  };
  const realStart = 5; // sections before this are the rear cap
  const sectionAt = (z: number) => {
    let best = realStart;
    for (let j = realStart; j < nSec - 5; j++) if (Math.abs(sections[j].z - z) < Math.abs(sections[best].z - z)) best = j;
    return best;
  };
  /** Vertical seam at length position z, over ring rows [r0, r1] on both sides. */
  const vSeam = (z: number, r0: number, r1: number) => {
    const j = sectionAt(z);
    for (const side of [1, -1]) {
      for (let row = r0; row < r1; row++) {
        const i0 = side > 0 ? row : RING - row;
        const i1 = side > 0 ? row + 1 : RING - row - 1;
        const P = (i: number) => new THREE.Vector3().fromArray(pos, (j * RING + (i % RING)) * 3);
        const Nn = (i: number) => new THREE.Vector3().fromArray(nor, (j * RING + (i % RING)) * 3);
        const a = P(i0).addScaledVector(Nn(i0), 0.002);
        const b = P(i1).addScaledVector(Nn(i1), 0.002);
        if (carved[j * RING + (i0 % RING)] || carved[j * RING + (i1 % RING)]) continue;
        const w = 0.004;
        const n = Nn(i0);
        const a0 = a.clone().setZ(a.z - w), a1 = a.clone().setZ(a.z + w);
        const b0 = b.clone().setZ(b.z - w), b1 = b.clone().setZ(b.z + w);
        if (side > 0) {
          pushTri(a0, a1, b1, n);
          pushTri(a0, b1, b0, n);
        } else {
          pushTri(a0, b1, a1, n);
          pushTri(a0, b0, b1, n);
        }
      }
    }
  };
  if (!P.bed && !P.cargo) {
    const frontDoor = Math.min(xF - archR - 0.08, wsBase - 0.05);
    const rearDoorEnd = Math.max(xR + archR + 0.05, roofR - 0.1);
    vSeam(frontDoor, 3, 12);
    if (style !== "coupe" && style !== "hyper") vSeam(bPillar, 3, 12);
    vSeam(rearDoorEnd, 3, 8);
    // Door handles.
    const handleY = belt - 0.07;
    for (const sx of [-1, 1]) {
      const zs = style === "coupe" || style === "hyper" ? [rearDoorEnd + 0.35] : [bPillar - 0.25, rearDoorEnd + 0.3];
      for (const hz of zs) {
        const hdl = new THREE.BoxGeometry(0.03, 0.03, 0.2);
        hdl.translate(sx * (hw0 * planAt(hz) * 0.985 + 0.01), handleY, hz);
        handles.push(colorize(hdl, "#9ea3aa"));
      }
    }
  } else {
    vSeam(Math.min(xF - archR - 0.08, wsBase - 0.05), 3, 12);
  }
  // Hood and boot lid shut lines across the top.
  const hSeam = (z: number) => {
    const j = sectionAt(z);
    for (let row = 9; row < RING - 9; row++) {
      if (quadRow(row) < 9) continue;
      const a = new THREE.Vector3().fromArray(pos, (j * RING + row) * 3);
      const b = new THREE.Vector3().fromArray(pos, (j * RING + row + 1) * 3);
      const n = new THREE.Vector3().fromArray(nor, (j * RING + row) * 3);
      a.addScaledVector(n, 0.002);
      b.addScaledVector(n, 0.002);
      const w = 0.004;
      pushTri(a.clone().setZ(a.z - w), b.clone().setZ(b.z + w), a.clone().setZ(a.z + w), n);
      pushTri(a.clone().setZ(a.z - w), b.clone().setZ(b.z - w), b.clone().setZ(b.z + w), n);
    }
  };
  hSeam(wsBase + 0.04);
  if (!P.cargo && !P.bed && style !== "suv") hSeam(ghRear - 0.04);

  const soup = (p: number[], n: number[], c?: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
    if (c) g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    return g;
  };
  const shellFront = front + 0.05;
  const shellRear = rear - 0.05;
  const bodyParts: THREE.BufferGeometry[] = [soup(paintP, paintN)];
  const detailParts: THREE.BufferGeometry[] = [soup(trimP, trimN, trimC)];
  detailParts.push(...handles);

  // Wheel-well liners (dark half-cylinders inside the arches).
  for (const wz of [xF, xR]) {
    // Top half of an open cylinder around the axle; mirrored so its inside faces the wheel.
    const liner = new THREE.CylinderGeometry(archR - 0.01, archR - 0.01, W * 0.86, 20, 1, true, 0, Math.PI);
    liner.rotateZ(Math.PI / 2);
    liner.scale(-1, 1, 1);
    liner.translate(0, wheelY, wz);
    detailParts.push(colorize(liner, "#050506"));
  }

  // Side mirrors (painted housings on dark stalks).
  for (const sx of [-1, 1]) {
    const m = new THREE.SphereGeometry(0.1, 10, 6);
    m.scale(1.1, 0.75, 0.7);
    m.translate(sx * (hw0 * planAt(wsBase) + 0.1), belt + 0.11, wsBase - 0.2);
    bodyParts.push(stripUv(m));
    const stalk = new THREE.BoxGeometry(0.12, 0.03, 0.06);
    stalk.translate(sx * (hw0 * planAt(wsBase) + 0.02), belt + 0.08, wsBase - 0.2);
    detailParts.push(colorize(stalk, "#111214"));
  }

  // ---- Trim: grille, plate, exhaust, wing, bed ----
  const noseZ = front + 0.035;
  const grille = roundedSlab(W * 0.46, (noseTop - bot) * 0.26, 0.04, 0.04);
  grille.translate(0, bot + (noseTop - bot) * 0.5, noseZ);
  detailParts.push(colorize(grille, "#0b0c0e"));
  const fplate = roundedSlab(0.5, 0.11, 0.02, 0.01);
  fplate.translate(0, bot + (noseTop - bot) * 0.28, noseZ + 0.02);
  detailParts.push(colorize(fplate, "#ecece6"));
  const rplate = roundedSlab(0.5, 0.11, 0.02, 0.01);
  rplate.rotateY(Math.PI);
  rplate.translate(0, bot + (tailTop - bot) * 0.42, rear - 0.045);
  detailParts.push(colorize(rplate, "#ecece6"));
  if (style === "hyper" || style === "coupe") {
    const wing = roundedSlab(W * 0.86, 0.3, 0.04, 0.05);
    wing.rotateX(-Math.PI / 2 + 0.08);
    wing.translate(0, tailTop + (style === "hyper" ? 0.22 : 0.04), rear + 0.24);
    detailParts.push(colorize(wing, "#101114"));
    if (style === "hyper") {
      for (const sx of [-0.3, 0.3]) {
        const post = new THREE.BoxGeometry(0.04, 0.22, 0.1);
        post.translate(sx * W, tailTop + 0.1, rear + 0.26);
        detailParts.push(colorize(post, "#101114"));
      }
    }
  }
  for (const sx of [-0.25, 0.25]) {
    const ex = new THREE.CylinderGeometry(0.045, 0.05, 0.14, 12);
    ex.rotateX(Math.PI / 2);
    ex.translate(sx * W, bot + 0.07, rear - 0.02);
    detailParts.push(colorize(ex, "#b9bcc2"));
  }
  if (P.bed) {
    const bedFloor = new THREE.BoxGeometry(W - 0.3, 0.03, roofR - rear - 0.3);
    bedFloor.translate(0, belt + 0.035, (roofR + rear) / 2 - 0.02);
    detailParts.push(colorize(bedFloor, "#1d1e21"));
  }

  // ---- Lamps: chrome reflector housings with emitters (unlit) behind ----
  const lightParts: THREE.BufferGeometry[] = [];
  const hlY = bot + (noseTop - bot) * 0.78;
  const hlW = W * 0.2;
  for (const sx of [-1, 1]) {
    const place = (g: THREE.BufferGeometry, dz: number) => {
      g.rotateY(sx * 0.18);
      g.translate(sx * W * 0.29, hlY, front + dz);
      return g;
    };
    // Housing: polished reflector bowl, black bezel band at the bottom.
    detailParts.push(colorize(place(roundedSlab(hlW, 0.1, 0.05, 0.035), 0.004), "#c9ced6"));
    const bezel = roundedSlab(hlW * 0.96, 0.024, 0.052, 0.01);
    bezel.translate(0, -0.028, 0);
    detailParts.push(colorize(place(bezel, 0.006), "#0d0e10"));
    // Twin projector lenses + an LED daytime-running strip along the top.
    for (const k of [-0.22, 0.2]) {
      const proj = new THREE.CylinderGeometry(0.026, 0.026, 0.02, 16);
      proj.rotateX(Math.PI / 2);
      proj.translate(k * hlW, 0.008, 0);
      lightParts.push(colorize(place(proj, 0.03), "#f6f8ff"));
    }
    const drl = roundedSlab(hlW * 0.9, 0.012, 0.02, 0.005);
    drl.translate(0, 0.038, 0);
    lightParts.push(colorize(place(drl, 0.03), "#ffffff"));
    // Amber indicator at the outer end.
    const ind = roundedSlab(0.04, 0.03, 0.02, 0.008);
    ind.translate(sx * hlW * 0.42, -0.012, 0);
    lightParts.push(colorize(place(ind, 0.03), "#ff9a1f"));
  }
  const tlY = bot + (tailTop - bot) * 0.8;
  // Light bar: dark red lens with a thin LED line inside.
  const barLens = roundedSlab(W * 0.5, 0.04, 0.05, 0.015);
  barLens.translate(0, tlY, rear - 0.025);
  detailParts.push(colorize(barLens, "#3a0607"));
  const bar = roundedSlab(W * 0.48, 0.01, 0.02, 0.004);
  bar.translate(0, tlY, rear - 0.052);
  lightParts.push(colorize(bar, "#ff2a2a"));
  for (const sx of [-1, 1]) {
    const place = (g: THREE.BufferGeometry, dz: number) => {
      g.rotateY(Math.PI - sx * 0.2);
      g.translate(sx * W * 0.33, tlY - 0.01, rear + dz);
      return g;
    };
    detailParts.push(colorize(place(roundedSlab(W * 0.2, 0.085, 0.05, 0.025), -0.012), "#4a0809"));
    // Three stacked LED strips and a white reversing lamp.
    for (let k = 0; k < 3; k++) {
      const strip = roundedSlab(W * 0.17, 0.011, 0.02, 0.004);
      strip.translate(0, 0.024 - k * 0.022, 0);
      lightParts.push(colorize(place(strip, -0.04), "#ff3030"));
    }
    const rev = roundedSlab(0.05, 0.022, 0.02, 0.006);
    rev.translate(-sx * W * 0.07, -0.03, 0);
    lightParts.push(colorize(place(rev, -0.041), "#dfe3ea"));
  }

  // ---- Interior (seen through the glass) ----
  const eye = new THREE.Vector3(0.38 * Math.min(1, W / 1.9), belt + (roof - belt) * 0.55, (wsBase + roofR) / 2 - 0.1);
  const cabHW = hw0 * P.cabinTaper * 0.9;
  const trim = "#1c1d20";
  const seatC = style === "hyper" || style === "coupe" ? "#2a1512" : "#2b2c30";
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    detailParts.push(colorize(g, color));
  };
  const cushionY = Math.max(bot + 0.2, eye.y - 0.72);
  // Floor tub, dashboard (with a binnacle and centre screen) and door cards.
  box(cabHW * 2, 0.04, Math.max(0.4, wsBase - roofR), 0, bot + 0.14, (wsBase + roofR) / 2 - 0.1, "#141416");
  const dashZ = wsBase - 0.18;
  box(cabHW * 2, 0.16, 0.42, 0, belt - 0.05, dashZ, trim);
  box(0.34, 0.07, 0.14, eye.x, belt + 0.04, dashZ - 0.12, "#0b0b0d");
  box(0.26, 0.15, 0.03, 0, belt + 0.04, dashZ - 0.2, "#0e1622", -0.3);
  box(0.24, 0.3, 0.3, 0, cushionY + 0.02, eye.z - 0.05, trim); // centre console
  for (const sx of [-1, 1]) box(0.04, 0.34, Math.max(0.4, wsBase - roofR) * 0.95, sx * (cabHW - 0.02), belt - 0.12, (wsBase + roofR) / 2 - 0.1, "#232428");
  // Seats: cushion, reclined backrest, headrest.
  const seat = (x: number, z: number, w: number) => {
    box(w, 0.12, 0.5, x, cushionY, z, seatC);
    box(w, 0.6, 0.12, x, cushionY + 0.33, z - 0.3, seatC, -0.22);
    box(w * 0.55, 0.16, 0.1, x, cushionY + 0.72, z - 0.39, seatC, -0.22);
  };
  for (const sx of [-1, 1]) seat(sx * eye.x, eye.z + 0.05, Math.min(0.5, cabHW * 0.8));
  const rearZ = eye.z - 0.85;
  if (!P.bed && style !== "hyper" && rearZ > ghRear + 0.15) {
    box(cabHW * 1.7, 0.12, 0.48, 0, cushionY + 0.02, rearZ, seatC);
    box(cabHW * 1.7, 0.55, 0.12, 0, cushionY + 0.33, rearZ - 0.3, seatC, -0.2);
  }
  // Steering wheel (own geometry, animated): rim, three spokes, hub.
  const steeringParts: THREE.BufferGeometry[] = [];
  const rim = new THREE.TorusGeometry(0.17, 0.018, 8, 28);
  steeringParts.push(colorize(rim, "#121214"));
  for (const a of [Math.PI / 2 + Math.PI, 0, Math.PI]) {
    const sp = new THREE.BoxGeometry(0.15, 0.03, 0.015);
    sp.translate(0.075, 0, 0);
    sp.rotateZ(a);
    steeringParts.push(colorize(sp, "#1a1a1d"));
  }
  const hubS = new THREE.CylinderGeometry(0.055, 0.06, 0.05, 16);
  hubS.rotateX(Math.PI / 2);
  steeringParts.push(colorize(hubS, "#1a1a1d"));
  const steering = mergeGeometries(steeringParts.map((g) => stripNormals(g.index ? g.toNonIndexed() : g)).map(stripUv))!;
  const steeringPos = new THREE.Vector3(eye.x, eye.y - 0.3, eye.z + 0.45);
  const steeringTilt = -0.45;
  // Column from the dash to the wheel.
  const col = new THREE.CylinderGeometry(0.025, 0.03, 0.3, 8);
  col.rotateX(Math.PI / 2 + steeringTilt);
  col.translate(steeringPos.x, steeringPos.y + 0.04, steeringPos.z + 0.15);
  detailParts.push(colorize(col, "#0f0f11"));

  // Driver: torso, head with hair, arms reaching for the wheel.
  const shirtCols = ["#2e4a7a", "#7a2e2e", "#3d6b4a", "#d8d4cc", "#444a52", "#b07a2a"];
  let hsh = 0;
  for (const ch of def.id) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const shirt = shirtCols[hsh % shirtCols.length];
  const skinCols = ["#c58c63", "#8d5a3b", "#e2b896", "#5d3a26"];
  const skinC = skinCols[(hsh >> 3) % skinCols.length];
  const drv: THREE.BufferGeometry[] = [];
  const dpush = (g: THREE.BufferGeometry, c: string) => drv.push(colorize(g, c));
  const torso = new THREE.CapsuleGeometry(0.16, 0.3, 4, 10);
  torso.scale(1.15, 1, 0.75);
  torso.rotateX(-0.2);
  torso.translate(eye.x, cushionY + 0.38, eye.z - 0.12);
  dpush(torso, shirt);
  const neck = new THREE.CylinderGeometry(0.05, 0.055, 0.1, 8);
  neck.translate(eye.x, eye.y - 0.16, eye.z - 0.06);
  dpush(neck, skinC);
  const head = new THREE.SphereGeometry(0.11, 14, 10);
  head.scale(0.92, 1.1, 1);
  head.translate(eye.x, eye.y - 0.04, eye.z - 0.05);
  dpush(head, skinC);
  const hairG = new THREE.SphereGeometry(0.116, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  hairG.rotateX(-0.35);
  hairG.translate(eye.x, eye.y - 0.02, eye.z - 0.06);
  dpush(hairG, ["#1f1510", "#4a2f1d", "#8a6a3a", "#2a2a2a"][(hsh >> 5) % 4]);
  for (const sx of [-1, 1]) {
    const sh = new THREE.Vector3(eye.x + sx * 0.18, eye.y - 0.26, eye.z - 0.1);
    const hand = new THREE.Vector3(steeringPos.x + sx * 0.15, steeringPos.y + 0.02, steeringPos.z - 0.03);
    const len = sh.distanceTo(hand);
    const arm = new THREE.CapsuleGeometry(0.045, len - 0.09, 4, 8);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), hand.clone().sub(sh).normalize());
    arm.applyQuaternion(q);
    arm.translate((sh.x + hand.x) / 2, (sh.y + hand.y) / 2, (sh.z + hand.z) / 2);
    dpush(arm, shirt);
    const hd = new THREE.SphereGeometry(0.04, 8, 6);
    hd.translate(hand.x, hand.y, hand.z);
    dpush(hd, skinC);
  }
  const driver = mergeGeometries(drv.map((g) => stripNormals(g.index ? g.toNonIndexed() : g)).map(stripUv))!;

  // ---- Wheels ----
  const wheelWidth = def.body.style === "pickup" || def.body.style === "suv" ? 0.3 : 0.25;
  const wheel = buildWheel(r, wheelWidth);
  const wheelBlur = new THREE.CylinderGeometry(r * 0.69, r * 0.69, 0.01, 28);
  wheelBlur.rotateZ(Math.PI / 2);
  wheelBlur.translate(wheelWidth * 0.46, 0, 0);
  stripUv(wheelBlur);
  const halfTrack = def.wheel.track / 2;
  const restY = wheelY + 0.02;
  const wheelPositions = [
    new THREE.Vector3(halfTrack, restY, xF),
    new THREE.Vector3(-halfTrack, restY, xF),
    new THREE.Vector3(halfTrack, restY, xR),
    new THREE.Vector3(-halfTrack, restY, xR),
  ];
  const staticWheels = mergeGeometries(
    wheelPositions.map((p, i) => {
      const w = wheel.clone();
      if (i % 2 === 1) w.rotateY(Math.PI);
      w.translate(p.x, p.y, p.z);
      return w;
    }),
  )!;

  const body = mergeGeometries(bodyParts.map((b) => (b.index ? b.toNonIndexed() : b)).map(stripUv))!;
  void shellFront;
  void shellRear;
  const result: CarGeometries = {
    body,
    glass: soup(glassP, glassN),
    details: mergeGeometries(detailParts.map((g) => stripNormals(g.index ? g.toNonIndexed() : g)).map(stripUv))!,
    lights: mergeGeometries(lightParts.map((g) => (g.index ? g.toNonIndexed() : g)).map(stripUv))!,
    wheel,
    staticWheels,
    wheelPositions,
    eye,
    steering,
    steeringPos,
    steeringTilt,
    driver,
    occupant: mergeGeometries([
      driver,
      steering.clone().applyMatrix4(new THREE.Matrix4().compose(steeringPos, new THREE.Quaternion().setFromEuler(new THREE.Euler(steeringTilt, 0, 0)), new THREE.Vector3(1, 1, 1))),
    ])!,
    wheelBlur,
  };
  return result;
}

function stripUv(g: THREE.BufferGeometry) {
  if (g.getAttribute("uv")) g.deleteAttribute("uv");
  return g;
}

function stripNormals(g: THREE.BufferGeometry) {
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  return g;
}

/**
 * Tyre (lathed, rounded sidewalls) + alloy rim with spokes, axle along x.
 * Dark vertex colours render as rubber, light ones as metal (see CarMaterials).
 */
function buildWheel(radius: number, width: number) {
  const parts: THREE.BufferGeometry[] = [];
  const rimR = radius * 0.7;
  const hw = width / 2;
  // Tyre cross-section (x = radius, y = axial), lathed around y then turned to x.
  const prof: THREE.Vector2[] = [];
  prof.push(new THREE.Vector2(rimR * 0.98, -hw * 0.92));
  for (let i = 0; i <= 8; i++) {
    const a = -Math.PI / 2 + (i / 8) * Math.PI;
    prof.push(new THREE.Vector2(radius - 0.04 + Math.cos(a) * 0.04, Math.sin(a) * hw * 0.98));
  }
  prof.push(new THREE.Vector2(rimR * 0.98, hw * 0.92));
  const tyre = new THREE.LatheGeometry(prof, 36);
  tyre.rotateZ(Math.PI / 2);
  parts.push(colorize(tyre, "#161618"));
  // Inner barrel (dark) and outer lip (metal).
  const barrel = new THREE.CylinderGeometry(rimR, rimR, width * 0.9, 28, 1, true);
  barrel.rotateZ(Math.PI / 2);
  parts.push(colorize(barrel, "#2a2c30"));
  const lip = new THREE.TorusGeometry(rimR, 0.012, 6, 32);
  lip.rotateY(Math.PI / 2);
  lip.translate(hw * 0.88, 0, 0);
  parts.push(colorize(lip, "#d6dae0"));
  // Brake disc + caliper behind the spokes.
  const disc = new THREE.CylinderGeometry(rimR * 0.78, rimR * 0.78, 0.03, 24);
  disc.rotateZ(Math.PI / 2);
  disc.translate(hw * 0.2, 0, 0);
  parts.push(colorize(disc, "#55585e"));
  // Spokes: 5 twin spokes from hub to lip, slightly dished.
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2 ? 0.12 : -0.12);
    const spoke = new THREE.BoxGeometry(0.03, rimR * 0.82, radius * 0.07);
    spoke.translate(0, rimR * 0.5, 0);
    spoke.rotateZ(0.12); // dish toward the face
    spoke.rotateX(a);
    spoke.translate(hw * 0.8, 0, 0);
    parts.push(colorize(spoke, "#cdd2d9"));
  }
  const hub = new THREE.CylinderGeometry(radius * 0.17, radius * 0.19, 0.05, 16);
  hub.rotateZ(Math.PI / 2);
  hub.translate(hw * 0.84, 0, 0);
  parts.push(colorize(hub, "#c4c8ce"));
  return mergeGeometries(parts.map((g) => stripNormals(g.index ? g.toNonIndexed() : g)).map(stripUv))!;
}

/**
 * Vertex-coloured parts carry no per-vertex roughness/metalness, so they are
 * derived from colour brightness: dark = rubber/plastic, light = polished metal.
 */
function metalByBrightness(m: THREE.MeshStandardMaterial, dark: [number, number], light: [number, number]) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float lumV = 0.0;
        #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          lumV = dot(vColor.rgb, vec3(0.299, 0.587, 0.114));
        #endif
        float metalSel = smoothstep(0.12, 0.3, lumV);
        roughnessFactor = mix(${dark[0].toFixed(3)}, ${light[0].toFixed(3)}, metalSel);`,
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        metalnessFactor = mix(${dark[1].toFixed(3)}, ${light[1].toFixed(3)}, metalSel);`,
      );
  };
  m.customProgramCacheKey = () => `car-metal-${dark}-${light}`;
  return m;
}

/** Shared materials for car parts (one set for the whole game). */
export class CarMaterials {
  readonly details: THREE.MeshStandardMaterial;
  readonly glass: THREE.MeshStandardMaterial;
  readonly lights: THREE.MeshBasicMaterial;
  readonly brakeLights: THREE.MeshBasicMaterial;
  readonly wheel: THREE.MeshStandardMaterial;
  private paints = new Map<string, THREE.MeshStandardMaterial>();
  constructor(private highQuality: boolean) {
    // Trim: dark = plastic/rubber, bright = chrome (handles, lamp reflectors, exhaust).
    this.details = metalByBrightness(new THREE.MeshStandardMaterial({ vertexColors: true }), [0.62, 0], [0.18, 0.9]);
    // Tinted glass: the cabin shows through face-on, and Fresnel makes it more
    // opaque and mirror-like at grazing angles.
    const glassOpts = { color: 0x1a232c, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.6, depthWrite: false };
    this.glass = highQuality
      ? new THREE.MeshPhysicalMaterial({ ...glassOpts, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.8 })
      : new THREE.MeshStandardMaterial({ ...glassOpts, envMapIntensity: 1.6 });
    this.glass.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `float glassF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
        diffuseColor.a = mix(diffuseColor.a, 1.0, glassF);
        #include <opaque_fragment>`,
      );
    };
    this.glass.customProgramCacheKey = () => "car-glass";
    this.lights = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.lights.color.setScalar(1.4);
    this.brakeLights = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.wheel = metalByBrightness(new THREE.MeshStandardMaterial({ vertexColors: true }), [0.88, 0], [0.28, 0.9]);
  }

  /** Paint materials are cached by colour so traffic cars share them. */
  paint(hex: string): THREE.MeshStandardMaterial {
    let m = this.paints.get(hex);
    if (!m) {
      m = this.highQuality
        ? new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.42, metalness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.06, envMapIntensity: 0.75 })
        : new THREE.MeshStandardMaterial({ color: hex, roughness: 0.28, metalness: 0.5 });
      this.paints.set(hex, m);
    }
    return m;
  }

  wheelMaterial(rimHex: string) {
    const m = metalByBrightness(new THREE.MeshStandardMaterial({ vertexColors: true }), [0.88, 0], [0.28, 0.9]);
    m.color.set(rimHex).lerp(new THREE.Color(1, 1, 1), 0.35);
    return m;
  }

  dispose() {
    this.details.dispose();
    this.glass.dispose();
    this.lights.dispose();
    this.brakeLights.dispose();
    this.wheel.dispose();
    for (const p of this.paints.values()) p.dispose();
  }
}
