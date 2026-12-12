/**
 * Procedural car models built from side-profile extrusions. Each car is
 * split into a few merged geometries so traffic cars cost ~3 draw calls:
 *  - body:    painted panels (material colour = paint)
 *  - details: glass, trim, grille, tyres (vertex coloured, shared material)
 *  - lights:  head/tail lamps (unlit, vertex coloured, shared material)
 *  - wheel:   one wheel (tyre + rim) for the player's animated wheels
 * Local frame: +z forward, +y up, origin at the chassis centre used by physics.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VehicleDefinition } from "./definitions";

export interface CarGeometries {
  body: THREE.BufferGeometry;
  details: THREE.BufferGeometry;
  lights: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  /** Static wheels (for traffic): 4 wheels merged, already positioned. */
  staticWheels: THREE.BufferGeometry;
  /** Wheel hub positions at rest, local frame (FL, FR, RL, RR). */
  wheelPositions: THREE.Vector3[];
  /** Driver eye position for first-person camera. */
  eye: THREE.Vector3;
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

/** Extrude a side-view shape (x = longitudinal, y = up) across the car width, centred. */
function extrudeSide(shape: THREE.Shape, width: number, bevel: number) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, width - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 10,
  });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  // x (longitudinal) -> z (forward); extrusion z -> x
  g.rotateY(-Math.PI / 2);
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

function buildCar(def: VehicleDefinition, rideHeight: number): CarGeometries {
  const { length: L, width: W, height: H, clearance: C, style } = def.body;
  const P = PROFILES[style];
  const r = def.wheel.radius;
  const yBase = -rideHeight; // ground level in local frame
  const bodyBottom = yBase + C;
  const bodyH = H - C;
  const belt = bodyBottom + bodyH * P.belt;
  const roof = yBase + H;
  const front = L / 2;
  const rear = -L / 2;
  const xF = def.wheel.axleFront;
  const xR = -def.wheel.axleRear;
  const wheelY = yBase + r;
  const arch = r + 0.07;

  // ---- Lower body (painted) with wheel arches ----
  const noseTop = bodyBottom + bodyH * P.noseH;
  const tailTop = bodyBottom + bodyH * P.tailH;
  // Arches are flattened if they would cut through the hood/deck line.
  const archLimit = Math.min(noseTop, belt, tailTop) - 0.05;
  const archY = Math.max(0.12, Math.min(arch, archLimit - wheelY));
  const s = new THREE.Shape();
  s.moveTo(rear + 0.12, bodyBottom);
  // bottom edge rear -> front with arches (arcs go over the wheels)
  s.lineTo(xR - arch, bodyBottom);
  s.absellipse(xR, wheelY, arch, archY, Math.PI, 0, true, 0);
  s.lineTo(xF - arch, bodyBottom);
  s.absellipse(xF, wheelY, arch, archY, Math.PI, 0, true, 0);
  s.lineTo(front - 0.12, bodyBottom);
  // nose
  s.quadraticCurveTo(front + 0.02, bodyBottom + 0.05, front, bodyBottom + (noseTop - bodyBottom) * 0.55);
  s.quadraticCurveTo(front - 0.02, noseTop, front - 0.25, noseTop + 0.03);
  // hood up to windshield base
  const wsBase = front - L * P.hoodLen;
  s.quadraticCurveTo(wsBase + (front - wsBase) * 0.4, belt + 0.02, wsBase, belt);
  // beltline to rear deck
  const deckStart = rear + L * P.trunkLen;
  s.lineTo(deckStart, belt);
  s.quadraticCurveTo(rear + 0.06, Math.max(belt, tailTop) + 0.02, rear, tailTop);
  s.quadraticCurveTo(rear - 0.03, bodyBottom + 0.1, rear + 0.12, bodyBottom);
  const lowerBody = extrudeSide(s, W, 0.07);
  lowerBody.computeBoundingBox();
  // The bevel pushes the painted shell slightly past the nominal length; lamps,
  // grille and plate sit on the real outer surface so they are never buried.
  const shellFront = lowerBody.boundingBox!.max.z;
  const shellRear = lowerBody.boundingBox!.min.z;
  const bodyParts: THREE.BufferGeometry[] = [lowerBody];

  // ---- Greenhouse (glass) ----
  const roofF = front - L * P.roofFront;
  const roofR = front - L * P.roofRear;
  const gh = new THREE.Shape();
  const ghRear = P.cargo || P.bed ? roofR : Math.max(deckStart, roofR - L * 0.12);
  gh.moveTo(ghRear, belt - 0.02);
  gh.lineTo(wsBase, belt - 0.02);
  gh.lineTo(roofF, roof - 0.04);
  gh.lineTo(roofR, roof - 0.04);
  gh.lineTo(ghRear, belt - 0.02);
  const glassW = W * P.cabinTaper;
  const detailParts: THREE.BufferGeometry[] = [colorize(extrudeSide(gh, glassW, 0.04), "#17212c")];

  // Roof panel (painted) and pillars.
  const roofPanel = new THREE.BoxGeometry(glassW + 0.02, 0.06, roofF - roofR + 0.05);
  roofPanel.translate(0, roof - 0.02, (roofF + roofR) / 2);
  bodyParts.push(roofPanel);
  if (P.cargo) {
    // Van cargo box behind the cab.
    const box = new THREE.BoxGeometry(W - 0.04, roof - belt + 0.02, roofR - rear - 0.25 + (roofF - roofR) * 0.72);
    const zc = rear + 0.1 + (roofR - rear + (roofF - roofR) * 0.72) / 2;
    box.translate(0, (roof + belt) / 2 - 0.01, zc);
    bodyParts.push(box);
  }
  if (P.bed) {
    const bedFloor = new THREE.BoxGeometry(W - 0.25, 0.05, roofR - rear - 0.25);
    bedFloor.translate(0, belt - 0.25, (roofR + rear) / 2 + 0.02);
    detailParts.push(colorize(bedFloor, "#2a2b2e"));
  }

  // Side mirrors.
  for (const sx of [-1, 1]) {
    const m = new THREE.BoxGeometry(0.22, 0.12, 0.1);
    m.translate(sx * (W / 2 + 0.08), belt + 0.08, wsBase - 0.15);
    bodyParts.push(m);
  }

  // ---- Trim: grille, bumpers, underbody, plate ----
  const grille = new THREE.BoxGeometry(W * 0.55, (noseTop - bodyBottom) * 0.35, 0.06);
  grille.translate(0, bodyBottom + (noseTop - bodyBottom) * 0.3, shellFront - 0.02);
  detailParts.push(colorize(grille, "#121316"));
  const under = new THREE.BoxGeometry(W * 0.9, 0.05, L * 0.9);
  under.translate(0, bodyBottom + 0.02, 0);
  detailParts.push(colorize(under, "#18191c"));
  const diff = new THREE.BoxGeometry(W * 0.7, (tailTop - bodyBottom) * 0.22, 0.08);
  diff.translate(0, bodyBottom + 0.08, rear + 0.04);
  detailParts.push(colorize(diff, "#141518"));
  const plate = new THREE.BoxGeometry(0.52, 0.12, 0.03);
  plate.translate(0, bodyBottom + (tailTop - bodyBottom) * 0.42, shellRear + 0.005);
  detailParts.push(colorize(plate, "#f1f1ec"));
  if (style === "hyper" || style === "coupe") {
    // Rear wing / spoiler.
    const wing = new THREE.BoxGeometry(W * 0.86, 0.04, 0.32);
    wing.translate(0, tailTop + (style === "hyper" ? 0.22 : 0.06), rear + 0.22);
    detailParts.push(colorize(wing, "#121316"));
    if (style === "hyper") {
      for (const sx of [-0.3, 0.3]) {
        const post = new THREE.BoxGeometry(0.05, 0.2, 0.08);
        post.translate(sx * W, tailTop + 0.11, rear + 0.24);
        detailParts.push(colorize(post, "#121316"));
      }
    }
  }
  // Exhaust tips.
  for (const sx of [-0.22, 0.22]) {
    const ex = new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8);
    ex.rotateX(Math.PI / 2);
    ex.translate(sx * W, bodyBottom + 0.1, rear - 0.02);
    detailParts.push(colorize(ex, "#8a8c90"));
  }

  // ---- Lights (unlit material) ----
  const lightParts: THREE.BufferGeometry[] = [];
  const hlY = bodyBottom + (noseTop - bodyBottom) * 0.78;
  for (const sx of [-1, 1]) {
    const hl = new THREE.BoxGeometry(W * 0.2, 0.08, 0.16);
    hl.translate(sx * W * 0.32, hlY, shellFront - 0.1);
    lightParts.push(colorize(hl, "#f4f7ff"));
  }
  // Full-width tail light bar like modern cars + corner lamps.
  const tlY = bodyBottom + (tailTop - bodyBottom) * 0.8;
  const bar = new THREE.BoxGeometry(W * 0.82, 0.05, 0.06);
  bar.translate(0, tlY, shellRear + 0.02);
  lightParts.push(colorize(bar, "#ff2a2a"));
  for (const sx of [-1, 1]) {
    const tl = new THREE.BoxGeometry(W * 0.16, 0.11, 0.08);
    tl.translate(sx * W * 0.38, tlY - 0.01, shellRear + 0.025);
    lightParts.push(colorize(tl, "#ff3030"));
  }

  // ---- Wheels ----
  const wheel = buildWheel(r, def.body.style === "pickup" || def.body.style === "suv" ? 0.3 : 0.25);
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
  body.computeVertexNormals();
  const result: CarGeometries = {
    body,
    details: mergeGeometries(detailParts.map(stripNormals))!,
    lights: mergeGeometries(lightParts)!,
    wheel,
    staticWheels,
    wheelPositions,
    eye: new THREE.Vector3(0.38, belt + (roof - belt) * 0.55, (wsBase + roofR) / 2 - 0.1),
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

/** Tyre + rim with spokes, axle along x. Vertex colour rim = white (tinted by material). */
function buildWheel(radius: number, width: number) {
  const parts: THREE.BufferGeometry[] = [];
  const tyre = new THREE.CylinderGeometry(radius, radius, width, 20, 1);
  tyre.rotateZ(Math.PI / 2);
  parts.push(colorize(tyre, "#1b1c1e"));
  const rim = new THREE.CylinderGeometry(radius * 0.66, radius * 0.66, width + 0.02, 16, 1);
  rim.rotateZ(Math.PI / 2);
  parts.push(colorize(rim, "#9aa0a8"));
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.BoxGeometry(0.04, radius * 1.2, radius * 0.16);
    spoke.rotateX((i / 5) * Math.PI);
    spoke.translate(width / 2 + 0.015, 0, 0);
    parts.push(colorize(spoke, "#d8dce2"));
  }
  const hub = new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, 0.05, 8);
  hub.rotateZ(Math.PI / 2);
  hub.translate(width / 2 + 0.03, 0, 0);
  parts.push(colorize(hub, "#3a3d42"));
  return mergeGeometries(parts.map(stripUv))!;
}

/** Shared materials for car parts (one set for the whole game). */
export class CarMaterials {
  readonly details: THREE.MeshStandardMaterial;
  readonly lights: THREE.MeshBasicMaterial;
  readonly brakeLights: THREE.MeshBasicMaterial;
  readonly wheel: THREE.MeshStandardMaterial;
  private paints = new Map<string, THREE.MeshStandardMaterial>();
  constructor(private highQuality: boolean) {
    this.details = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.35 });
    this.lights = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.lights.color.setScalar(1.4);
    this.brakeLights = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.wheel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 });
  }

  /** Paint materials are cached by colour so traffic cars share them. */
  paint(hex: string): THREE.MeshStandardMaterial {
    let m = this.paints.get(hex);
    if (!m) {
      m = this.highQuality
        ? new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.32, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 })
        : new THREE.MeshStandardMaterial({ color: hex, roughness: 0.3, metalness: 0.5 });
      this.paints.set(hex, m);
    }
    return m;
  }

  wheelMaterial(rimHex: string) {
    const m = this.wheel.clone();
    m.color.set(rimHex).lerp(new THREE.Color(1, 1, 1), 0.2);
    return m;
  }

  dispose() {
    this.details.dispose();
    this.lights.dispose();
    this.brakeLights.dispose();
    this.wheel.dispose();
    for (const p of this.paints.values()) p.dispose();
  }
}
