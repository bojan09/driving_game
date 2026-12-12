/**
 * World-space markers: activity start beacons, checkpoint rings, parking bays,
 * collectible tokens and floating icons. Icons are drawn on canvas (no assets).
 */
import * as THREE from "three";

export type IconKind = "race" | "trial" | "offroad" | "delivery" | "taxi" | "parking" | "photo" | "garage" | "dealership" | "fuel" | "depot" | "school" | "viewpoint" | "target";

export const ICON_COLORS: Record<IconKind, string> = {
  race: "#ffb020",
  trial: "#4cc3ff",
  offroad: "#d98a3d",
  delivery: "#6ad46a",
  taxi: "#ffd23f",
  parking: "#9b8cff",
  photo: "#ff6fb1",
  garage: "#4cc3ff",
  dealership: "#ffb020",
  fuel: "#6ad46a",
  depot: "#6ad46a",
  school: "#9b8cff",
  viewpoint: "#ff6fb1",
  target: "#ffe14d",
};

const GLYPHS: Record<IconKind, string> = {
  race: "flag",
  trial: "clock",
  offroad: "mount",
  delivery: "box",
  taxi: "taxi",
  parking: "P",
  photo: "cam",
  garage: "house",
  dealership: "car",
  fuel: "drop",
  depot: "box",
  school: "P",
  viewpoint: "cam",
  target: "pin",
};

const iconCache = new Map<IconKind, THREE.Texture>();

/** Draw an icon glyph with simple vector shapes (also used by the minimap). */
export function drawGlyph(ctx: CanvasRenderingContext2D, kind: IconKind, cx: number, cy: number, s: number, color = "#ffffff") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = s * 0.12;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const g = GLYPHS[kind];
  switch (g) {
    case "flag":
      ctx.beginPath();
      ctx.moveTo(-s * 0.35, s * 0.5);
      ctx.lineTo(-s * 0.35, -s * 0.5);
      ctx.stroke();
      ctx.fillRect(-s * 0.3, -s * 0.5, s * 0.7, s * 0.45);
      break;
    case "clock":
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -s * 0.28);
      ctx.moveTo(0, 0);
      ctx.lineTo(s * 0.2, s * 0.1);
      ctx.stroke();
      break;
    case "mount":
      ctx.beginPath();
      ctx.moveTo(-s * 0.5, s * 0.4);
      ctx.lineTo(-s * 0.1, -s * 0.35);
      ctx.lineTo(s * 0.1, 0);
      ctx.lineTo(s * 0.25, -s * 0.15);
      ctx.lineTo(s * 0.5, s * 0.4);
      ctx.closePath();
      ctx.fill();
      break;
    case "box":
      ctx.fillRect(-s * 0.4, -s * 0.3, s * 0.8, s * 0.65);
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(-s * 0.06, -s * 0.3, s * 0.12, s * 0.65);
      break;
    case "taxi":
      ctx.fillRect(-s * 0.45, -s * 0.05, s * 0.9, s * 0.35);
      ctx.fillRect(-s * 0.28, -s * 0.3, s * 0.56, s * 0.28);
      ctx.fillRect(-s * 0.1, -s * 0.45, s * 0.2, s * 0.12);
      break;
    case "car":
      ctx.fillRect(-s * 0.45, -s * 0.05, s * 0.9, s * 0.32);
      ctx.beginPath();
      ctx.moveTo(-s * 0.3, -s * 0.05);
      ctx.lineTo(-s * 0.15, -s * 0.3);
      ctx.lineTo(s * 0.2, -s * 0.3);
      ctx.lineTo(s * 0.32, -s * 0.05);
      ctx.fill();
      break;
    case "house":
      ctx.beginPath();
      ctx.moveTo(-s * 0.45, 0);
      ctx.lineTo(0, -s * 0.45);
      ctx.lineTo(s * 0.45, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(-s * 0.32, 0, s * 0.64, s * 0.42);
      break;
    case "drop":
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.5);
      ctx.quadraticCurveTo(s * 0.45, 0, s * 0.3, s * 0.25);
      ctx.arc(0, s * 0.18, s * 0.3, 0.2, Math.PI - 0.2);
      ctx.quadraticCurveTo(-s * 0.45, 0, 0, -s * 0.5);
      ctx.fill();
      break;
    case "cam":
      ctx.fillRect(-s * 0.45, -s * 0.22, s * 0.9, s * 0.55);
      ctx.fillRect(-s * 0.15, -s * 0.35, s * 0.3, s * 0.15);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.arc(0, s * 0.05, s * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "pin":
      ctx.beginPath();
      ctx.arc(0, -s * 0.12, s * 0.3, Math.PI, 0);
      ctx.lineTo(0, s * 0.5);
      ctx.closePath();
      ctx.fill();
      break;
    case "P":
    default:
      ctx.font = `bold ${s}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(g, 0, s * 0.05);
  }
  ctx.restore();
}

export function iconTexture(kind: IconKind) {
  let t = iconCache.get(kind);
  if (t) return t;
  const S = 128;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(10,14,22,0.82)";
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.44, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = ICON_COLORS[kind];
  ctx.stroke();
  drawGlyph(ctx, kind, S / 2, S / 2, S * 0.45, ICON_COLORS[kind]);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  iconCache.set(kind, t);
  return t;
}

/** Start beacon: translucent light column + ground ring + floating icon. */
export function createBeacon(kind: IconKind, x: number, y: number, z: number, radius = 6) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const color = new THREE.Color(ICON_COLORS[kind]);
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, 14, 24, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }),
  );
  column.position.y = 7;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.8, radius, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.25;
  const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(kind), depthWrite: false, toneMapped: false }));
  icon.scale.setScalar(3.2);
  icon.position.y = 5;
  g.add(column, ring, icon);
  g.userData.icon = icon;
  return g;
}

export function animateBeacon(g: THREE.Object3D, t: number) {
  const icon = g.userData.icon as THREE.Sprite | undefined;
  if (icon) icon.position.y = 5 + Math.sin(t * 2) * 0.3;
}

/** Checkpoint gate ring facing `heading`. */
export function createCheckpoint(width = 13) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x4cc3ff, transparent: true, opacity: 0.75, toneMapped: false, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(width / 2, 0.35, 8, 40, Math.PI), mat);
  ring.position.y = 0;
  g.add(ring);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(width, width / 2),
    new THREE.MeshBasicMaterial({ color: 0x4cc3ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
  );
  glow.position.y = width / 4;
  g.add(glow);
  return g;
}

/** Parking bay outline on the ground (5.5 x 2.8 m). */
export function createBay(active: boolean) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: active ? 0x9b8cff : 0xffffff, toneMapped: false, transparent: true, opacity: 0.9 });
  const w = 2.9;
  const l = 5.8;
  const t = 0.15;
  const parts: [number, number, number, number][] = [
    [0, l / 2, w, t],
    [0, -l / 2, w, t],
    [w / 2, 0, t, l],
    [-w / 2, 0, t, l],
  ];
  for (const [x, z, sx, sz] of parts) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.2, z);
    g.add(m);
  }
  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(w, l),
    new THREE.MeshBasicMaterial({ color: 0x9b8cff, transparent: true, opacity: active ? 0.25 : 0, depthWrite: false, toneMapped: false }),
  );
  fill.rotation.x = -Math.PI / 2;
  fill.position.y = 0.19;
  g.add(fill);
  return g;
}

/** Spinning collectible "Sun Token". */
export function createToken() {
  const g = new THREE.Group();
  const coin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.7, 0.7, 0.14, 24),
    new THREE.MeshStandardMaterial({ color: 0xffc83a, emissive: 0xff9a00, emissiveIntensity: 0.6, metalness: 0.8, roughness: 0.25 }),
  );
  coin.rotation.x = Math.PI / 2;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffd36a, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false }));
  halo.scale.setScalar(3);
  g.add(coin, halo);
  return g;
}

export function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat && !(mat as THREE.SpriteMaterial).map) mat.dispose();
  });
}
