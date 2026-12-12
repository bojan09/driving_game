/**
 * Pure driving-model functions. Kept free of three.js / Rapier so they can be
 * unit-tested and tuned in isolation.
 */
import { clamp, lerp, smoothstep } from "../util/math";
import type { VehicleDefinition } from "./definitions";

export const KMH = 3.6;
export const BOOST_FORCE_MULT = 1.45;
export const BOOST_SPEED_MULT = 1.15;
export const REVERSE_MAX_KMH = 30;

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1  (also reverse when stopped)
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
  boost: boolean;
}

export interface DriveCommand {
  /** Total drive force (N), negative = reverse. */
  engineForce: number;
  /** Brake impulse per wheel for the front and rear axle. */
  brakeFront: number;
  brakeRear: number;
  /** Front wheel steer angle, radians (positive = left in Rapier's frame is handled by caller). */
  steerAngle: number;
}

/** Drive force available at a given forward speed: tapers to zero at top speed. */
export function availableForce(def: VehicleDefinition, speedMs: number, boost: boolean): number {
  const vmax = (def.maxSpeedKmh / KMH) * (boost ? BOOST_SPEED_MULT : 1);
  const ratio = clamp(Math.abs(speedMs) / vmax, 0, 1);
  // Flat torque up to ~55% of top speed, then quadratic falloff.
  const falloff = ratio < 0.55 ? 1 : 1 - smoothstep(0.55, 1, ratio) ** 1.4;
  return def.engineForce * falloff * (boost ? BOOST_FORCE_MULT : 1);
}

/** Speed-sensitive steering: full lock in car parks, gentle at motorway speed. */
export function steerAngle(def: VehicleDefinition, speedMs: number, steer: number): number {
  const s = Math.abs(speedMs);
  const limit = lerp(1, 0.22, smoothstep(2, 42, s));
  return clamp(steer, -1, 1) * def.steerMax * limit;
}

/**
 * Maps player input + current forward speed to engine/brake commands.
 * Brake doubles as reverse once the car has (nearly) stopped — standard in
 * accessible driving games and essential for two-pedal touch controls.
 */
export function driveCommand(def: VehicleDefinition, forwardSpeed: number, input: DriveInput): DriveCommand {
  const steer = steerAngle(def, forwardSpeed, input.steer);
  let engineForce = 0;
  let brake = 0;
  const throttle = clamp(input.throttle, 0, 1);
  const brakeIn = clamp(input.brake, 0, 1);

  if (throttle > 0.01 && forwardSpeed > -1.0) {
    engineForce = availableForce(def, forwardSpeed, input.boost) * throttle;
  } else if (throttle > 0.01 && forwardSpeed <= -1.0) {
    brake = def.brakeForce * throttle; // was reversing, wants to go forward: brake first
  }

  if (brakeIn > 0.01) {
    if (forwardSpeed > 1.0) {
      brake = Math.max(brake, def.brakeForce * brakeIn);
      engineForce = 0;
    } else if (throttle <= 0.01) {
      const reverseLimit = REVERSE_MAX_KMH / KMH;
      const t = 1 - clamp(-forwardSpeed / reverseLimit, 0, 1);
      engineForce = -def.engineForce * 0.55 * brakeIn * t;
    }
  }

  // Gentle engine braking when coasting keeps the car from rolling forever.
  if (throttle <= 0.01 && brakeIn <= 0.01) {
    brake = Math.max(brake, def.brakeForce * 0.04);
  }

  const brakeFront = brake * 0.6;
  let brakeRear = brake * 0.4;
  if (input.handbrake) {
    brakeRear = Math.max(brakeRear, def.brakeForce * 0.9);
    engineForce = Math.min(engineForce, availableForce(def, forwardSpeed, false) * 0.3);
  }
  return { engineForce, brakeFront, brakeRear, steerAngle: steer };
}

/** Gear and normalised RPM, derived from speed. Used by the HUD and engine audio. */
export function gearAndRpm(def: VehicleDefinition, speedMs: number): { gear: number; rpm: number } {
  const kmh = Math.abs(speedMs) * KMH;
  if (speedMs < -0.5) return { gear: -1, rpm: clamp(kmh / REVERSE_MAX_KMH, 0.15, 1) };
  const vmax = def.maxSpeedKmh;
  // Gear bands widen in higher gears, like real gearboxes.
  let lower = 0;
  for (let g = 1; g <= def.gears; g++) {
    const upper = vmax * (g / def.gears) ** 0.8;
    if (kmh < upper || g === def.gears) {
      const rpm = clamp(0.2 + 0.8 * ((kmh - lower) / Math.max(upper - lower, 1)), 0.18, 1);
      return { gear: kmh < 1 ? 0 : g, rpm: kmh < 1 ? 0.12 : rpm };
    }
    lower = upper * 0.82;
  }
  return { gear: def.gears, rpm: 1 };
}

/** Distribute drive force over wheel indices according to drivetrain. Wheels: 0 FL, 1 FR, 2 RL, 3 RR. */
export function driveSplit(def: VehicleDefinition): [number, number, number, number] {
  switch (def.drive) {
    case "fwd":
      return [0.5, 0.5, 0, 0];
    case "rwd":
      return [0, 0, 0.5, 0.5];
    case "awd":
      return [0.2, 0.2, 0.3, 0.3];
  }
}
