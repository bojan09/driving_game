/**
 * Points of interest. Positions sit on sidewalks/promenade next to roads so
 * they are reachable on foot and by car.
 */
export type PoiKind = "garage" | "dealership" | "fuel" | "depot" | "school" | "viewpoint";

export interface Poi {
  id: string;
  kind: PoiKind;
  name: string;
  x: number;
  z: number;
  /** Interaction radius, metres. */
  radius: number;
}

export const POIS: readonly Poi[] = [
  { id: "home-garage", kind: "garage", name: "Home Garage", x: 338, z: 32, radius: 6 },
  { id: "dealership", kind: "dealership", name: "Horizon Motors Dealership", x: 170, z: -82, radius: 6 },
  { id: "fuel-palm", kind: "fuel", name: "Palm Fuel & Wash", x: -150, z: 82, radius: 7 },
  { id: "parcel-depot", kind: "depot", name: "Parcel Hub", x: -330, z: -250, radius: 7 },
  { id: "driving-school", kind: "school", name: "Solenne Driving School", x: 22, z: 22, radius: 7 },
  { id: "pier-view", kind: "viewpoint", name: "Pier Lookout", x: 515, z: -100, radius: 8 },
];

/** Delivery addresses (sidewalk positions). */
export const ADDRESSES: readonly { name: string; x: number; z: number }[] = [
  { name: "12 Palm Grove Lane", x: -170, z: 230 },
  { name: "48 Seaview Terrace", x: 170, z: 260 },
  { name: "7 Juniper Court", x: -310, z: 420 },
  { name: "Solenne Town Hall", x: -10, z: -250 },
  { name: "Harbor Cafe", x: 310, z: -300 },
  { name: "Lighthouse Bakery", x: 330, z: 400 },
  { name: "Ironworks Supply", x: -470, z: -100 },
  { name: "Sunset Apartments", x: 10, z: 330 },
  { name: "Bayfront Hotel", x: 310, z: -180 },
  { name: "Maple Street School", x: -150, z: 390 },
  { name: "Central Park Kiosk", x: -90, z: -150 },
  { name: "Dustbowl Ranger Hut", x: -515, z: 20 },
];

/** Collectible "Sun Tokens" — hidden around the map, including off the roads. */
export const COLLECTIBLES: readonly { id: string; x: number; y: number; z: number }[] = [
  { id: "t01", x: -80, y: 1.2, z: -80 }, // central park
  { id: "t02", x: 515, y: 1.6, z: -100 }, // pier end
  { id: "t03", x: 395, y: 0.6, z: 200 }, // beach
  { id: "t04", x: 400, y: 0.6, z: -350 }, // beach north
  { id: "t05", x: -650, y: 10.5, z: -120 }, // big mound summit
  { id: "t06", x: -640, y: 9.5, z: 230 }, // mound
  { id: "t07", x: -600, y: 8.5, z: -420 },
  { id: "t08", x: -90, y: 1.2, z: 240 }, // suburb park
  { id: "t09", x: 80, y: 1.2, z: 80 }, // driving school plaza
  { id: "t10", x: -400, y: 1.2, z: -400 }, // ironworks yard
  { id: "t11", x: 440, y: 1.8, z: 400 }, // jetty / lighthouse
  { id: "t12", x: 0, y: 1.2, z: 480 }, // south road
  { id: "t13", x: -480, y: 1.2, z: 480 }, // SW corner
  { id: "t14", x: -480, y: 1.2, z: -480 }, // NW corner
  { id: "t15", x: 320, y: 1.2, z: -480 }, // NE corner
  { id: "t16", x: -900, y: 0, z: 0 }, // hills west (y resolved from terrain)
  { id: "t17", x: 0, y: 0, z: -760 }, // hills north
  { id: "t18", x: -300, y: 0, z: 760 }, // hills south
  { id: "t19", x: 240, y: 1.2, z: 0 }, // waterfront crossing
  { id: "t20", x: -240, y: 1.2, z: -240 }, // downtown west
];
