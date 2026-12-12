/**
 * Renderer-agnostic vehicle physics on top of Rapier's raycast vehicle
 * controller. Owns the chassis rigid body and applies driving assists.
 * Runs identically in the browser and in Node (see scripts/sim-vehicle.mjs).
 *
 * Chassis local frame: +z forward, +y up, +x left.
 * Wheels: 0 front-left, 1 front-right, 2 rear-left, 3 rear-right.
 */
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import { clamp } from "../util/math";
import type { VehicleDefinition } from "./definitions";
import { driveCommand, driveSplit, type DriveInput } from "./tuning";

type RAPIER = typeof RAPIER_NS;

export const GROUP_VEHICLE = 0x0002;

export interface VehicleState {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** Signed speed along the chassis forward axis, m/s. */
  forwardSpeed: number;
  speed: number;
  grounded: number; // wheels in contact
}

export function bodyHeightFor(def: VehicleDefinition) {
  return Math.max(0.5, (def.body.height - def.body.clearance) * 0.62);
}
export function rideHeightFor(def: VehicleDefinition) {
  return def.body.clearance + bodyHeightFor(def) / 2;
}

const ZERO_INPUT: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

export class VehiclePhysics {
  readonly body: RAPIER_NS.RigidBody;
  readonly collider: RAPIER_NS.Collider;
  readonly controller: RAPIER_NS.DynamicRayCastVehicleController;
  readonly def: VehicleDefinition;
  readonly bodyHeight: number;
  /** Rest height of the chassis origin above the ground. */
  readonly rideHeight: number;
  input: DriveInput = { ...ZERO_INPUT };
  /** Grip multiplier supplied by the world (surface type). */
  surfaceGrip = 1;
  private steerCurrent = 0;
  private uprightTimer = 0;
  private readonly split: [number, number, number, number];
  private readonly R: RAPIER;
  private readonly world: RAPIER_NS.World;

  constructor(R: RAPIER, world: RAPIER_NS.World, def: VehicleDefinition, x: number, y: number, z: number, heading: number) {
    this.R = R;
    this.world = world;
    this.def = def;
    this.split = driveSplit(def);
    const { body: b, wheel: w, suspension: s } = def;
    this.bodyHeight = bodyHeightFor(def);
    this.rideHeight = rideHeightFor(def);

    const q = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) };
    this.body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y + this.rideHeight + 0.2, z)
        .setRotation(q)
        .setLinearDamping(0.05)
        .setAngularDamping(0.6)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    const hx = (b.width / 2) * 0.96;
    const hy = this.bodyHeight / 2;
    const hz = b.length / 2;
    const m = def.mass;
    // Box inertia, inflated for stability; centre of mass lowered to resist rollover.
    const inertia = {
      x: (m / 12) * (4 * hy * hy + 4 * hz * hz) * 1.4,
      y: (m / 12) * (4 * hx * hx + 4 * hz * hz) * 1.2,
      z: (m / 12) * (4 * hx * hx + 4 * hy * hy) * 1.6,
    };
    this.collider = world.createCollider(
      R.ColliderDesc.cuboid(hx, hy, hz)
        .setMassProperties(m, { x: 0, y: -hy * 0.9, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 })
        .setFriction(0.4)
        .setRestitution(0.1)
        .setCollisionGroups((GROUP_VEHICLE << 16) | 0xffff),
      this.body,
    );

    const vc = world.createVehicleController(this.body);
    vc.indexUpAxis = 1;
    vc.setIndexForwardAxis = 2;
    const connY = -this.rideHeight + w.radius + s.restLength * 0.95;
    const halfTrack = w.track / 2;
    const points = [
      { x: halfTrack, y: connY, z: w.axleFront },
      { x: -halfTrack, y: connY, z: w.axleFront },
      { x: halfTrack, y: connY, z: -w.axleRear },
      { x: -halfTrack, y: connY, z: -w.axleRear },
    ];
    for (const p of points) {
      vc.addWheel(p, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, s.restLength, w.radius);
    }
    for (let i = 0; i < 4; i++) {
      vc.setWheelSuspensionStiffness(i, s.stiffness);
      vc.setWheelSuspensionCompression(i, s.compression);
      vc.setWheelSuspensionRelaxation(i, s.relaxation);
      vc.setWheelMaxSuspensionTravel(i, s.travel);
      vc.setWheelMaxSuspensionForce(i, m * 40);
      vc.setWheelFrictionSlip(i, w.frictionSlip);
      vc.setWheelSideFrictionStiffness(i, w.sideStiffness);
    }
    this.controller = vc;
  }

  /** Fixed-step update. `dt` is the physics step (1/60 s). */
  step(dt: number) {
    const vc = this.controller;
    const def = this.def;
    // Rapier user forces persist between steps; clear last step's downforce.
    this.body.resetForces(false);
    const lin = this.body.linvel();
    const rot = this.body.rotation();
    const fwd = rotateVec(rot, 0, 0, 1);
    const up = rotateVec(rot, 0, 1, 0);
    const right = rotateVec(rot, -1, 0, 0);
    const forwardSpeed = lin.x * fwd.x + lin.y * fwd.y + lin.z * fwd.z;
    const lateralSpeed = lin.x * right.x + lin.y * right.y + lin.z * right.z;
    const speed = Math.hypot(lin.x, lin.y, lin.z);

    const cmd = driveCommand(def, forwardSpeed, this.input);
    // Smooth steering so digital (button) input feels analogue.
    const steerRate = Math.abs(cmd.steerAngle) > Math.abs(this.steerCurrent) ? 3.2 : 5.5;
    this.steerCurrent += clamp(cmd.steerAngle - this.steerCurrent, -steerRate * dt, steerRate * dt);

    let grounded = 0;
    for (let i = 0; i < 4; i++) if (vc.wheelIsInContact(i)) grounded++;

    const grip = def.wheel.frictionSlip * this.surfaceGrip;
    for (let i = 0; i < 4; i++) {
      // Rapier steering: positive = left. Our input: positive = right.
      vc.setWheelSteering(i, i < 2 ? -this.steerCurrent : 0);
      vc.setWheelEngineForce(i, cmd.engineForce * this.split[i]);
      vc.setWheelBrake(i, i < 2 ? cmd.brakeFront : cmd.brakeRear);
      const rearSlide = i >= 2 && this.input.handbrake ? 0.45 : 1;
      vc.setWheelFrictionSlip(i, grip * rearSlide);
      vc.setWheelSideFrictionStiffness(i, def.wheel.sideStiffness * this.surfaceGrip * rearSlide);
    }

    vc.updateVehicle(dt);

    const m = def.mass;
    if (grounded > 0) {
      // Downforce keeps fast cars planted over crests.
      const down = Math.min(speed * speed * 0.9, m * 9.81 * 0.8);
      this.body.addForce({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);
      // Traction assist: bleed off sideways slide unless drifting with the handbrake.
      if (!this.input.handbrake) {
        const assist = clamp(Math.abs(lateralSpeed) * 0.35, 0, 6) * Math.sign(lateralSpeed) * m * dt * 2.2;
        this.body.applyImpulse({ x: -right.x * assist, y: 0, z: -right.z * assist }, true);
      }
      // Yaw stability: limit spin rate relative to speed.
      const av = this.body.angvel();
      const maxYaw = 0.6 + Math.min(speed, 30) * 0.06;
      if (Math.abs(av.y) > maxYaw && !this.input.handbrake) {
        this.body.setAngvel({ x: av.x, y: Math.sign(av.y) * maxYaw, z: av.z }, true);
      }
    } else {
      // In the air: damp tumbling so jumps tend to land on four wheels.
      const av = this.body.angvel();
      const k = 1 - 2.2 * dt;
      this.body.setAngvel({ x: av.x * k, y: av.y, z: av.z * k }, true);
    }

    // Auto-recover when stuck on the roof or side.
    if (up.y < 0.35 && speed < 3) {
      this.uprightTimer += dt;
      if (this.uprightTimer > 1.8) this.resetUpright();
    } else {
      this.uprightTimer = 0;
    }
  }

  /** Put the car back on its wheels where it is, facing its current heading. */
  resetUpright(heightOffset = 1.2) {
    const t = this.body.translation();
    const heading = this.heading();
    this.placeAt(t.x, t.y + heightOffset, t.z, heading);
  }

  placeAt(x: number, y: number, z: number, heading: number) {
    this.body.setTranslation({ x, y: y + this.rideHeight, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.uprightTimer = 0;
    this.steerCurrent = 0;
  }

  /** Heading angle around +y; 0 = facing +z. */
  heading(): number {
    const f = rotateVec(this.body.rotation(), 0, 0, 1);
    return Math.atan2(f.x, f.z);
  }

  state(): VehicleState {
    const t = this.body.translation();
    const r = this.body.rotation();
    const v = this.body.linvel();
    const f = rotateVec(r, 0, 0, 1);
    let grounded = 0;
    for (let i = 0; i < 4; i++) if (this.controller.wheelIsInContact(i)) grounded++;
    return {
      x: t.x,
      y: t.y,
      z: t.z,
      qx: r.x,
      qy: r.y,
      qz: r.z,
      qw: r.w,
      forwardSpeed: v.x * f.x + v.y * f.y + v.z * f.z,
      speed: Math.hypot(v.x, v.y, v.z),
      grounded,
    };
  }

  get steer() {
    return this.steerCurrent;
  }

  /** Brake and release controls (used when the driver gets out). */
  park() {
    this.input = { ...ZERO_INPUT };
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelEngineForce(i, 0);
      this.controller.setWheelBrake(i, this.def.brakeForce);
    }
  }

  dispose() {
    this.world.removeVehicleController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}

/** Rotate vector (x, y, z) by quaternion q. */
export function rotateVec(q: { x: number; y: number; z: number; w: number }, x: number, y: number, z: number) {
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}
