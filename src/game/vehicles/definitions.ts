/**
 * Vehicle catalogue. All brands and models are fictional.
 * Handling differences between classes come purely from this data —
 * adding a vehicle should never require new controller code.
 */

export type VehicleClass = "sports" | "super" | "sedan" | "pickup" | "suv" | "van";
export type BodyStyle = "coupe" | "sedan" | "pickup" | "suv" | "van" | "hyper";
export type Drive = "rwd" | "fwd" | "awd";

export interface VehicleDefinition {
  id: string;
  brand: string;
  model: string;
  vclass: VehicleClass;
  /** Purchase price in credits. 0 = starter vehicle. */
  price: number;
  /** Player level required to buy. */
  unlockLevel: number;
  body: {
    style: BodyStyle;
    length: number;
    width: number;
    height: number;
    /** Ground clearance of the body bottom, metres. */
    clearance: number;
  };
  mass: number;
  /** Peak total drive force at the wheels, newtons. */
  engineForce: number;
  maxSpeedKmh: number;
  /** Number of forward gears (HUD + engine audio only). */
  gears: number;
  drive: Drive;
  /** Total brake impulse budget, split across wheels. */
  brakeForce: number;
  /** Max front-wheel steer angle at standstill, radians. */
  steerMax: number;
  wheel: {
    radius: number;
    /** Longitudinal grip. */
    frictionSlip: number;
    sideStiffness: number;
    /** Distance of axles from the body centre (front, rear), metres. */
    axleFront: number;
    axleRear: number;
    track: number;
  };
  suspension: {
    restLength: number;
    stiffness: number;
    compression: number;
    relaxation: number;
    travel: number;
  };
  /** Grip multiplier on dirt / grass (1 = no loss). */
  offroadGrip: number;
  /** Visual defaults. */
  paint: string;
  /** Short line for the garage/dealership card. */
  blurb: string;
}

export const VEHICLES: readonly VehicleDefinition[] = [
  {
    id: "meridian-civa",
    brand: "Meridian",
    model: "Civa",
    vclass: "sedan",
    price: 0,
    unlockLevel: 1,
    body: { style: "sedan", length: 4.6, width: 1.85, height: 1.45, clearance: 0.18 },
    mass: 1350,
    engineForce: 7200,
    maxSpeedKmh: 185,
    gears: 6,
    drive: "fwd",
    brakeForce: 70,
    steerMax: 0.6,
    wheel: { radius: 0.34, frictionSlip: 2.6, sideStiffness: 1.25, axleFront: 1.38, axleRear: 1.32, track: 1.58 },
    suspension: { restLength: 0.32, stiffness: 28, compression: 2.6, relaxation: 3.0, travel: 0.25 },
    offroadGrip: 0.8,
    paint: "#2f6fd6",
    blurb: "Comfortable, forgiving and great for learning the roads.",
  },
  {
    id: "aurora-vela",
    brand: "Aurora",
    model: "Vela GT",
    vclass: "sports",
    price: 18000,
    unlockLevel: 2,
    body: { style: "coupe", length: 4.45, width: 1.95, height: 1.22, clearance: 0.14 },
    mass: 1420,
    engineForce: 11500,
    maxSpeedKmh: 245,
    gears: 7,
    drive: "rwd",
    brakeForce: 95,
    steerMax: 0.58,
    wheel: { radius: 0.35, frictionSlip: 3.2, sideStiffness: 1.45, axleFront: 1.4, axleRear: 1.28, track: 1.66 },
    suspension: { restLength: 0.26, stiffness: 40, compression: 3.2, relaxation: 3.6, travel: 0.18 },
    offroadGrip: 0.65,
    paint: "#d3202a",
    blurb: "Sharp turn-in, rear-drive and a soundtrack to match.",
  },
  {
    id: "kestrel-ridge",
    brand: "Kestrel",
    model: "Ridge 4x4",
    vclass: "pickup",
    price: 14000,
    unlockLevel: 2,
    body: { style: "pickup", length: 5.4, width: 2.05, height: 1.9, clearance: 0.32 },
    mass: 2100,
    engineForce: 10500,
    maxSpeedKmh: 175,
    gears: 6,
    drive: "awd",
    brakeForce: 110,
    steerMax: 0.55,
    wheel: { radius: 0.44, frictionSlip: 2.5, sideStiffness: 1.1, axleFront: 1.75, axleRear: 1.65, track: 1.74 },
    suspension: { restLength: 0.45, stiffness: 22, compression: 2.4, relaxation: 2.8, travel: 0.35 },
    offroadGrip: 1.0,
    paint: "#2449a8",
    blurb: "Tough four-wheel drive. Dirt tracks are its playground.",
  },
  {
    id: "terra-rover",
    brand: "Terra",
    model: "Rover Trail",
    vclass: "suv",
    price: 22000,
    unlockLevel: 3,
    body: { style: "suv", length: 4.8, width: 2.0, height: 1.8, clearance: 0.3 },
    mass: 1950,
    engineForce: 10800,
    maxSpeedKmh: 190,
    gears: 6,
    drive: "awd",
    brakeForce: 105,
    steerMax: 0.56,
    wheel: { radius: 0.42, frictionSlip: 2.7, sideStiffness: 1.2, axleFront: 1.5, axleRear: 1.45, track: 1.7 },
    suspension: { restLength: 0.42, stiffness: 24, compression: 2.5, relaxation: 2.9, travel: 0.32 },
    offroadGrip: 0.95,
    paint: "#3c7d4a",
    blurb: "Family adventurer equally happy on beach roads and hill trails.",
  },
  {
    id: "parcel-hopper",
    brand: "Parcel",
    model: "Hopper Van",
    vclass: "van",
    price: 9000,
    unlockLevel: 1,
    body: { style: "van", length: 5.2, width: 2.0, height: 2.3, clearance: 0.22 },
    mass: 2200,
    engineForce: 9200,
    maxSpeedKmh: 150,
    gears: 5,
    drive: "fwd",
    brakeForce: 100,
    steerMax: 0.6,
    wheel: { radius: 0.36, frictionSlip: 2.4, sideStiffness: 1.05, axleFront: 1.75, axleRear: 1.7, track: 1.7 },
    suspension: { restLength: 0.34, stiffness: 26, compression: 2.6, relaxation: 3.0, travel: 0.25 },
    offroadGrip: 0.75,
    paint: "#f2f2ee",
    blurb: "Delivery favourite. Earns a bonus on delivery jobs.",
  },
  {
    id: "vantor-sable",
    brand: "Vantor",
    model: "Sable R",
    vclass: "super",
    price: 60000,
    unlockLevel: 5,
    body: { style: "hyper", length: 4.6, width: 2.02, height: 1.14, clearance: 0.11 },
    mass: 1380,
    engineForce: 16500,
    maxSpeedKmh: 310,
    gears: 7,
    drive: "awd",
    brakeForce: 125,
    steerMax: 0.55,
    wheel: { radius: 0.36, frictionSlip: 3.6, sideStiffness: 1.6, axleFront: 1.45, axleRear: 1.35, track: 1.72 },
    suspension: { restLength: 0.22, stiffness: 48, compression: 3.6, relaxation: 4.0, travel: 0.14 },
    offroadGrip: 0.55,
    paint: "#f0b323",
    blurb: "The top of the collection. Earn it, then hold on tight.",
  },
];

export const STARTER_VEHICLE_ID = "meridian-civa";

export function getVehicleDef(id: string): VehicleDefinition {
  const def = VEHICLES.find((v) => v.id === id);
  if (!def) throw new Error(`Unknown vehicle: ${id}`);
  return def;
}

/** Paint options offered in the garage. Price per repaint. */
export const PAINT_COLORS = [
  { name: "Racing Red", hex: "#d3202a" },
  { name: "Ocean Blue", hex: "#2f6fd6" },
  { name: "Sunset Orange", hex: "#ef7a1a" },
  { name: "Lime Zest", hex: "#7cc531" },
  { name: "Pearl White", hex: "#f2f2ee" },
  { name: "Midnight", hex: "#1d2030" },
  { name: "Golden Hour", hex: "#f0b323" },
  { name: "Lagoon Teal", hex: "#18a39b" },
  { name: "Berry", hex: "#a2307a" },
  { name: "Graphite", hex: "#5b6068" },
] as const;
export const REPAINT_PRICE = 500;

export const RIM_COLORS = [
  { name: "Silver", hex: "#c9ccd1" },
  { name: "Black", hex: "#1b1c1f" },
  { name: "Gold", hex: "#d6a536" },
  { name: "White", hex: "#f4f4f4" },
  { name: "Bronze", hex: "#8a5a33" },
] as const;
export const RIM_PRICE = 300;
