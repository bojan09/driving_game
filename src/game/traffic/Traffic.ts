/**
 * Civilian traffic. Cars follow lanes on the road graph, obey signals, keep
 * their distance from anything ahead (including the player) and are recycled
 * around the player so the city always feels busy without simulating it all.
 * Bodies are kinematic: they push the player's car gently but never get pushed.
 */
import * as THREE from "three";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import { createRng } from "../util/rng";
import { clamp } from "../util/math";
import { getVehicleDef, PAINT_COLORS } from "../vehicles/definitions";
import { getCarGeometries, type CarMaterials } from "../vehicles/carModel";
import { rideHeightFor } from "../vehicles/VehiclePhysics";
import { type RoadGraph } from "../world/mapData";
import { bezierPoint, bezierTangent, chooseNext, straightSegment, turnSegment, type Segment } from "./paths";
import type { Signals } from "./Signals";

type RAPIER = typeof RAPIER_NS;

const TRAFFIC_MODELS = ["meridian-civa", "meridian-civa", "terra-rover", "kestrel-ridge", "parcel-hopper", "aurora-vela"];
const ACCEL = 3.2;
const DECEL = 7;
const VISIBLE_RANGE = 420;
const RECYCLE_RANGE = 560;

export interface Obstacle {
  x: number;
  z: number;
}

interface Car {
  seg: Segment;
  s: number;
  lane: number;
  next: number;
  speed: number;
  vmax: number;
  body: RAPIER_NS.RigidBody;
  group: THREE.Group;
  ride: number;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  heading: number;
  prevHeading: number;
  halfLen: number;
}

export class Traffic {
  readonly group = new THREE.Group();
  private cars: Car[] = [];
  private rng = createRng(77);
  private tmp = { x: 0, z: 0 };

  constructor(
    private R: RAPIER,
    private world: RAPIER_NS.World,
    private graph: RoadGraph,
    private signals: Signals,
    private mats: CarMaterials,
    count: number,
    near: THREE.Vector3,
  ) {
    for (let i = 0; i < count; i++) this.spawn(near, 30, 400, true);
  }

  private spawn(near: THREE.Vector3, minD: number, maxD: number, initial: boolean, car?: Car) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const edge = this.rng.int(0, this.graph.edges.length - 1);
      const e = this.graph.edges[edge];
      const from = this.rng.chance(0.5) ? e.a : e.b;
      const lane = this.rng.chance(0.5) ? 0 : 1;
      const seg = straightSegment(this.graph, edge, from, lane);
      const s = this.rng.range(0, seg.length * 0.8);
      const p = bezierPoint(seg, s / seg.length);
      const d = Math.hypot(p.x - near.x, p.z - near.z);
      if (d < minD || d > maxD) continue;
      if (this.cars.some((c) => c !== car && Math.hypot(c.pos.x - p.x, c.pos.z - p.z) < 14)) continue;
      const next = chooseNext(this.graph, seg.toNode, from, this.rng.next());
      if (car) {
        car.seg = seg;
        car.s = s;
        car.lane = lane;
        car.next = next;
        car.speed = car.vmax * 0.6;
        this.place(car, true);
        return;
      }
      const def = getVehicleDef(this.rng.pick(TRAFFIC_MODELS));
      const ride = rideHeightFor(def);
      const geos = getCarGeometries(def, ride);
      const paint = def.id === "parcel-hopper" && this.rng.chance(0.6) ? "#f2f2ee" : this.rng.pick(PAINT_COLORS).hex;
      const group = new THREE.Group();
      const body = new THREE.Mesh(geos.body, this.mats.paint(paint));
      body.castShadow = false;
      group.add(body, new THREE.Mesh(geos.glass, this.mats.glass), new THREE.Mesh(geos.details, this.mats.details), new THREE.Mesh(geos.lights, this.mats.lights), new THREE.Mesh(geos.staticWheels, this.mats.wheel), new THREE.Mesh(geos.occupant, this.mats.details));
      this.group.add(group);
      const rb = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, ride, p.z));
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(def.body.width / 2, (def.body.height - def.body.clearance) / 2, def.body.length / 2)
          .setTranslation(0, (def.body.height + def.body.clearance) / 2 - ride, 0)
          .setFriction(0.3),
        rb,
      );
      const c: Car = {
        seg,
        s,
        lane,
        next,
        speed: initial ? 8 : 0,
        vmax: this.rng.range(11.5, 15.5),
        body: rb,
        group,
        ride,
        pos: new THREE.Vector3(p.x, ride, p.z),
        prev: new THREE.Vector3(p.x, ride, p.z),
        heading: 0,
        prevHeading: 0,
        halfLen: def.body.length / 2,
      };
      this.cars.push(c);
      this.place(c, true);
      return;
    }
  }

  private place(c: Car, snap: boolean) {
    const t = clamp(c.s / c.seg.length, 0, 1);
    const p = bezierPoint(c.seg, t, this.tmp);
    const d = bezierTangent(c.seg, t);
    c.prev.copy(c.pos);
    c.prevHeading = c.heading;
    c.pos.set(p.x, c.ride, p.z);
    c.heading = Math.atan2(d.x, d.z);
    if (snap) {
      c.prev.copy(c.pos);
      c.prevHeading = c.heading;
      c.body.setTranslation({ x: p.x, y: c.ride, z: p.z }, true);
    }
    const q = { x: 0, y: Math.sin(c.heading / 2), z: 0, w: Math.cos(c.heading / 2) };
    c.body.setNextKinematicTranslation({ x: p.x, y: c.ride, z: p.z });
    c.body.setNextKinematicRotation(q);
  }

  /** Fixed-step simulation. `obstacles` = player, player's car, etc. */
  step(dt: number, focus: THREE.Vector3, obstacles: Obstacle[]) {
    for (const c of this.cars) {
      const dFocus = Math.hypot(c.pos.x - focus.x, c.pos.z - focus.z);
      if (dFocus > RECYCLE_RANGE) {
        this.spawn(focus, 200, 420, false, c);
        continue;
      }
      const fx = Math.sin(c.heading);
      const fz = Math.cos(c.heading);
      // Distance we may drive before stopping.
      let stopDist = Infinity;
      if (c.seg.kind === "straight") {
        const remaining = c.seg.length - c.s;
        const axis = this.graph.edges[c.seg.edge].axis;
        const light = this.signals.state(c.seg.toNode, axis);
        if (light === "red" || (light === "amber" && remaining > 10)) stopDist = remaining - 0.5;
      }
      // Anything ahead in our lane?
      const check = (ox: number, oz: number, extra: number) => {
        const rx = ox - c.pos.x;
        const rz = oz - c.pos.z;
        const along = rx * fx + rz * fz;
        if (along <= 0 || along > 40) return;
        const lat = Math.abs(rx * fz - rz * fx);
        if (lat > 2.3) return;
        stopDist = Math.min(stopDist, along - c.halfLen - extra - 2.5);
      };
      for (const o of this.cars) if (o !== c) check(o.pos.x, o.pos.z, o.halfLen);
      for (const o of obstacles) check(o.x, o.z, 2.2);

      const target = Math.min(c.vmax * (c.seg.kind === "turn" ? 0.55 : 1), Math.sqrt(2 * DECEL * 0.6 * Math.max(0, stopDist)));
      if (c.speed < target) c.speed = Math.min(target, c.speed + ACCEL * dt);
      else c.speed = Math.max(target, c.speed - DECEL * 1.4 * dt);
      c.s += c.speed * dt;

      while (c.s >= c.seg.length) {
        c.s -= c.seg.length;
        if (c.seg.kind === "straight") {
          const via = c.seg.toNode;
          c.seg = turnSegment(this.graph, via, c.seg.fromNode, c.next, c.lane, c.lane);
        } else {
          const via = c.seg.fromNode;
          const to = c.seg.toNode;
          const edge = this.graph.nodes[via].edges.find((e) => {
            const ed = this.graph.edges[e];
            return (ed.a === via && ed.b === to) || (ed.b === via && ed.a === to);
          })!;
          c.seg = straightSegment(this.graph, edge, via, c.lane);
          c.next = chooseNext(this.graph, c.seg.toNode, via, this.rng.next());
        }
      }
      this.place(c, false);
    }
  }

  /** Render interpolation + visibility culling. */
  render(alpha: number, camPos: THREE.Vector3) {
    for (const c of this.cars) {
      const visible = Math.hypot(c.pos.x - camPos.x, c.pos.z - camPos.z) < VISIBLE_RANGE;
      c.group.visible = visible;
      if (!visible) continue;
      c.group.position.lerpVectors(c.prev, c.pos, alpha);
      let dh = c.heading - c.prevHeading;
      if (dh > Math.PI) dh -= Math.PI * 2;
      if (dh < -Math.PI) dh += Math.PI * 2;
      c.group.rotation.y = c.prevHeading + dh * alpha;
    }
  }

  /** Positions for the minimap and pedestrian avoidance. */
  positions(): THREE.Vector3[] {
    return this.cars.map((c) => c.pos);
  }

  dispose() {
    for (const c of this.cars) this.world.removeRigidBody(c.body);
    this.cars = [];
  }
}
