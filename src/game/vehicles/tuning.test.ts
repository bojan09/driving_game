import { describe, expect, it } from "vitest";
import { getVehicleDef } from "./definitions";
import { availableForce, driveCommand, gearAndRpm, steerAngle } from "./tuning";

const def = getVehicleDef("aurora-vela");
const input = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

describe("tuning", () => {
  it("force tapers to zero at top speed and boost adds force", () => {
    expect(availableForce(def, 0, false)).toBe(def.engineForce);
    expect(availableForce(def, def.maxSpeedKmh / 3.6, false)).toBeCloseTo(0, 5);
    expect(availableForce(def, 10, true)).toBeGreaterThan(availableForce(def, 10, false));
  });
  it("steering narrows with speed", () => {
    expect(Math.abs(steerAngle(def, 0, 1))).toBeCloseTo(def.steerMax);
    expect(Math.abs(steerAngle(def, 50, 1))).toBeLessThan(def.steerMax * 0.3);
  });
  it("brake pedal brakes when moving and reverses when stopped", () => {
    const moving = driveCommand(def, 20, { ...input, brake: 1 });
    expect(moving.engineForce).toBe(0);
    expect(moving.brakeFront).toBeGreaterThan(0);
    const stopped = driveCommand(def, 0, { ...input, brake: 1 });
    expect(stopped.engineForce).toBeLessThan(0);
  });
  it("throttle while reversing brakes first", () => {
    const c = driveCommand(def, -5, { ...input, throttle: 1 });
    expect(c.engineForce).toBe(0);
    expect(c.brakeFront).toBeGreaterThan(0);
  });
  it("reports gears", () => {
    expect(gearAndRpm(def, 0).gear).toBe(0);
    expect(gearAndRpm(def, -3).gear).toBe(-1);
    expect(gearAndRpm(def, 30).gear).toBeGreaterThan(1);
    expect(gearAndRpm(def, def.maxSpeedKmh / 3.6).gear).toBe(def.gears);
  });
});
