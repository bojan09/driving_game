/**
 * Headless handling tests: run the real Rapier vehicle on a flat plane and
 * check acceleration, top speed, braking, cornering stability and steering
 * direction for every vehicle in the catalogue.
 */
import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it } from "vitest";
import { VEHICLES, type VehicleDefinition } from "./definitions";
import { VehiclePhysics, rotateVec } from "./VehiclePhysics";
import type { DriveInput } from "./tuning";

const DT = 1 / 60;

beforeAll(async () => {
  await RAPIER.init();
});

function setup(def: VehicleDefinition) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0).setFriction(1), ground);
  const car = new VehiclePhysics(RAPIER, world, def, 0, 0, 0, 0);
  const run = (seconds: number, input: Partial<DriveInput>) => {
    car.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, ...input };
    const steps = Math.round(seconds / DT);
    for (let i = 0; i < steps; i++) {
      car.step(DT);
      world.step();
    }
    return car.state();
  };
  return { world, car, run };
}

describe.each(VEHICLES.map((v) => [v.id, v] as const))("%s handling", (_id, def) => {
  it("settles on its wheels", () => {
    const { run } = setup(def);
    const s = run(2, {});
    expect(s.grounded).toBe(4);
    expect(s.speed).toBeLessThan(0.3);
  });

  it("accelerates to a sensible top speed", () => {
    const { run } = setup(def);
    run(1, {});
    const after5 = run(5, { throttle: 1 });
    const kmh5 = after5.forwardSpeed * 3.6;
    expect(kmh5).toBeGreaterThan(60);
    const top = run(40, { throttle: 1 });
    const topKmh = top.forwardSpeed * 3.6;
    expect(topKmh).toBeGreaterThan(def.maxSpeedKmh * 0.75);
    expect(topKmh).toBeLessThan(def.maxSpeedKmh * 1.08);
    console.log(`${def.id}: 0-5s ${kmh5.toFixed(0)} km/h, top ${topKmh.toFixed(0)} km/h (spec ${def.maxSpeedKmh})`);
  });

  it("brakes from 100 km/h in a reasonable distance", () => {
    const { run, car } = setup(def);
    run(1, {});
    for (let i = 0; i < 60 * 30 && car.state().forwardSpeed < 100 / 3.6; i++) run(DT, { throttle: 1 });
    const start = car.state();
    let s = start;
    for (let i = 0; i < 60 * 10 && s.forwardSpeed > 0.5; i++) s = run(DT, { brake: 1 });
    const dist = Math.hypot(s.x - start.x, s.z - start.z);
    console.log(`${def.id}: 100-0 in ${dist.toFixed(1)} m`);
    expect(dist).toBeLessThan(75);
    expect(dist).toBeGreaterThan(15);
  });

  it("turns right when steering right and stays upright at speed", () => {
    const { run, car } = setup(def);
    run(1, {});
    for (let i = 0; i < 60 * 30 && car.state().forwardSpeed < 90 / 3.6; i++) run(DT, { throttle: 1 });
    const h0 = car.heading();
    const s = run(2.5, { throttle: 0.6, steer: 1 });
    const up = rotateVec({ x: s.qx, y: s.qy, z: s.qz, w: s.qw }, 0, 1, 0);
    expect(up.y).toBeGreaterThan(0.85);
    // Heading 0 faces +z; a right turn (towards -x when facing +z) reduces atan2(fx, fz).
    const dh = Math.atan2(Math.sin(car.heading() - h0), Math.cos(car.heading() - h0));
    expect(dh).toBeLessThan(-0.3);
  });

  it("reverses when braking from standstill", () => {
    const { run } = setup(def);
    run(1, {});
    const s = run(3, { brake: 1 });
    expect(s.forwardSpeed).toBeLessThan(-2);
    expect(s.forwardSpeed * -3.6).toBeLessThan(35);
  });
});
