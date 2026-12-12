/**
 * Data-driven activity catalogue. New races/challenges are added here only.
 */
import { LANE_OFFSETS, X_LINES, Z_LINES } from "../world/mapData";

export interface Vec2 {
  x: number;
  z: number;
}

export interface Medals {
  gold: number;
  silver: number;
  bronze: number;
}

interface Base {
  id: string;
  name: string;
  description: string;
  start: Vec2 & { heading: number };
  unlockLevel: number;
  reward: { credits: number; xp: number };
}

export interface RaceDef extends Base {
  kind: "race";
  /** "street" races include a rival; "trial" races are against the clock. */
  style: "street" | "trial" | "offroad";
  checkpoints: Vec2[];
  medals: Medals;
  rival?: string;
}

export interface DeliveryDef extends Base {
  kind: "delivery" | "taxi";
}

export interface ParkingDef extends Base {
  kind: "parking";
  bays: (Vec2 & { heading: number })[];
  medals: Medals;
}

export interface PhotoDef extends Base {
  kind: "photo";
  subject: Vec2 & { y: number };
}

export type ActivityDef = RaceDef | DeliveryDef | ParkingDef | PhotoDef;

/** Build checkpoints along road-grid nodes given as [i, j] indices, on the right-hand lanes. */
function gridRoute(nodes: [number, number][], spacing = 160): { start: Vec2 & { heading: number }; checkpoints: Vec2[] } {
  const pts = nodes.map(([i, j]) => ({ x: X_LINES[i], z: Z_LINES[j] }));
  const cps: Vec2[] = [];
  const lane = (LANE_OFFSETS[0] + LANE_OFFSETS[1]) / 2;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = (b.x - a.x) / len;
    const dz = (b.z - a.z) / len;
    const rx = -dz;
    const rz = dx;
    const steps = Math.max(1, Math.round(len / spacing));
    for (let s = 1; s <= steps; s++) {
      const t = (s / steps) * len;
      // Checkpoints sit at the lane centre except at the final corner node (road centre).
      const isNode = s === steps;
      cps.push({ x: a.x + dx * t + (isNode ? 0 : rx * lane), z: a.z + dz * t + (isNode ? 0 : rz * lane) });
    }
  }
  const a = pts[0];
  const b = pts[1];
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const dx = (b.x - a.x) / len;
  const dz = (b.z - a.z) / len;
  const start = { x: a.x + dx * 18 + -dz * lane, z: a.z + dz * 18 + dx * lane, heading: Math.atan2(dx, dz) };
  return { start, checkpoints: cps };
}

const coastal = gridRoute([[5, 0], [5, 6], [3, 6], [3, 3], [5, 3]]);
const downtown = gridRoute([[3, 3], [3, 1], [1, 1], [1, 2], [2, 2], [2, 3], [3, 3]], 120);
const ironworks = gridRoute([[1, 0], [0, 0], [0, 3], [1, 3], [1, 0]], 120);
const suburbs = gridRoute([[0, 3], [0, 6], [2, 6], [2, 4], [4, 4], [4, 6], [5, 6]], 120);

export const ACTIVITIES: readonly ActivityDef[] = [
  {
    id: "race-coastal",
    kind: "race",
    style: "street",
    name: "Coastal Sprint",
    description: "Race Kai down the boardwalk, through the suburbs and back to the sea.",
    start: coastal.start,
    checkpoints: coastal.checkpoints,
    medals: { gold: 88, silver: 104, bronze: 128 },
    rival: "Kai",
    unlockLevel: 1,
    reward: { credits: 2500, xp: 450 },
  },
  {
    id: "trial-downtown",
    kind: "race",
    style: "trial",
    name: "Downtown Dash",
    description: "Time trial through the downtown grid. Brake early, exit fast.",
    start: downtown.start,
    checkpoints: downtown.checkpoints,
    medals: { gold: 66, silver: 78, bronze: 95 },
    unlockLevel: 1,
    reward: { credits: 1800, xp: 350 },
  },
  {
    id: "race-ironworks",
    kind: "race",
    style: "street",
    name: "Ironworks Run",
    description: "Wide industrial roads and long straights. Rival: Mira.",
    start: ironworks.start,
    checkpoints: ironworks.checkpoints,
    medals: { gold: 62, silver: 74, bronze: 92 },
    rival: "Mira",
    unlockLevel: 2,
    reward: { credits: 2200, xp: 400 },
  },
  {
    id: "trial-suburbs",
    kind: "race",
    style: "trial",
    name: "Palm Grove Loop",
    description: "A relaxed lap of the suburbs. Mind the school zone corners!",
    start: suburbs.start,
    checkpoints: suburbs.checkpoints,
    medals: { gold: 82, silver: 98, bronze: 120 },
    unlockLevel: 2,
    reward: { credits: 2000, xp: 380 },
  },
  {
    id: "rally-dustbowl",
    kind: "race",
    style: "offroad",
    name: "Dustbowl Rally",
    description: "Off-road checkpoints over the mounds. Four-wheel drive recommended.",
    start: { x: -520, z: -470, heading: -Math.PI / 2 },
    checkpoints: [
      { x: -600, z: -470 },
      { x: -690, z: -380 },
      { x: -700, z: -220 },
      { x: -600, z: -150 },
      { x: -560, z: -40 },
      { x: -660, z: 60 },
      { x: -720, z: 180 },
      { x: -620, z: 300 },
      { x: -700, z: 470 },
      { x: -560, z: 480 },
    ],
    medals: { gold: 78, silver: 95, bronze: 120 },
    unlockLevel: 1,
    reward: { credits: 2400, xp: 450 },
  },
  {
    id: "delivery",
    kind: "delivery",
    name: "Parcel Hub Deliveries",
    description: "Deliver parcels across Solenne Bay before the timer runs out. Vans earn +50%.",
    start: { x: -330, z: -250, heading: 0 },
    unlockLevel: 1,
    reward: { credits: 700, xp: 160 },
  },
  {
    id: "taxi",
    kind: "taxi",
    name: "Bay Cabs",
    description: "Pick up passengers and drive them to their destination. Smooth driving earns tips.",
    start: { x: -9.5, z: -90, heading: 0 },
    unlockLevel: 1,
    reward: { credits: 650, xp: 150 },
  },
  {
    id: "parking",
    kind: "parking",
    name: "Driving School: Parking",
    description: "Park neatly in three bays as quickly as you can.",
    start: { x: 22, z: 22, heading: 0 },
    bays: [
      { x: 60, z: 40, heading: 0 },
      { x: 110, z: 70, heading: Math.PI / 2 },
      { x: 45, z: 120, heading: Math.PI },
    ],
    medals: { gold: 45, silver: 60, bronze: 85 },
    unlockLevel: 1,
    reward: { credits: 1200, xp: 250 },
  },
  {
    id: "photo-wheel",
    kind: "photo",
    name: "Photo: Bay Wheel",
    description: "Snap the Ferris wheel from the boardwalk.",
    start: { x: 338, z: -60, heading: 0 },
    subject: { x: 495, y: 25, z: -100 },
    unlockLevel: 1,
    reward: { credits: 400, xp: 120 },
  },
  {
    id: "photo-lighthouse",
    kind: "photo",
    name: "Photo: Old Lighthouse",
    description: "Capture the lighthouse at the end of the jetty.",
    start: { x: 338, z: 360, heading: 0 },
    subject: { x: 464, y: 14, z: 400 },
    unlockLevel: 1,
    reward: { credits: 400, xp: 120 },
  },
  {
    id: "photo-skyline",
    kind: "photo",
    name: "Photo: City Skyline",
    description: "Find the hilltop west of the Dustbowl and shoot the downtown skyline.",
    start: { x: -880, z: -160, heading: 0 },
    subject: { x: 0, y: 60, z: -240 },
    unlockLevel: 1,
    reward: { credits: 600, xp: 200 },
  },
];

export function getActivity(id: string) {
  return ACTIVITIES.find((a) => a.id === id);
}

export function medalFor(time: number, m: Medals): "gold" | "silver" | "bronze" | null {
  if (time <= m.gold) return "gold";
  if (time <= m.silver) return "silver";
  if (time <= m.bronze) return "bronze";
  return null;
}

export function rewardMultiplier(medal: "gold" | "silver" | "bronze" | null) {
  return medal === "gold" ? 1 : medal === "silver" ? 0.7 : medal === "bronze" ? 0.5 : 0.25;
}
