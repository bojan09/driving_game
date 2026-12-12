/**
 * A drivable vehicle: Rapier physics + visual model, with render
 * interpolation, animated wheels, brake lights and cosmetic dirt.
 */
import * as THREE from "three";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import { clamp } from "../util/math";
import type { OwnedVehicle } from "../save/schema";
import { getVehicleDef, type VehicleDefinition } from "./definitions";
import { VehiclePhysics } from "./VehiclePhysics";
import { CarMaterials, getCarGeometries } from "./carModel";
import type { Effects } from "../render/Effects";

export type Surface = "road" | "dirt" | "sand";

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _contact = { x: 0, y: 0, z: 0 };

type RAPIER = typeof RAPIER_NS;

export class Vehicle {
  readonly def: VehicleDefinition;
  readonly physics: VehiclePhysics;
  readonly root = new THREE.Group();
  readonly owned: OwnedVehicle;
  private body: THREE.Mesh;
  private lights: THREE.Mesh;
  private wheels: THREE.Group[] = [];
  private wheelMat: THREE.MeshStandardMaterial;
  private paintMat: THREE.MeshStandardMaterial;
  private brakeMat: THREE.MeshBasicMaterial;
  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currQuat = new THREE.Quaternion();
  private basePaint = new THREE.Color();
  /** 0 = clean, 1 = very muddy. Cosmetic only. */
  dirt = 0;
  readonly eye: THREE.Vector3;
  private connections: THREE.Vector3[] = [];
  /** Headlight beam (one spot for both lamps keeps the cost to a single light). */
  private headlight: THREE.SpotLight;
  /** 0..1, set by the game from the time of day / weather. */
  lightsOn = 0;
  private steeringWheel: THREE.Mesh;
  private driverMesh: THREE.Mesh;
  private blurDiscs: THREE.Mesh[] = [];
  private blurMat: THREE.MeshStandardMaterial;
  private lastSpin = [0, 0, 0, 0];

  constructor(
    R: RAPIER,
    world: RAPIER_NS.World,
    private mats: CarMaterials,
    owned: OwnedVehicle,
    x: number,
    y: number,
    z: number,
    heading: number,
    castShadow: boolean,
  ) {
    this.owned = owned;
    this.def = getVehicleDef(owned.defId);
    this.physics = new VehiclePhysics(R, world, this.def, x, y, z, heading);
    const geos = getCarGeometries(this.def, this.physics.rideHeight);
    this.eye = geos.eye.clone();

    // The player's car gets its own paint material (dirt is per-car).
    const shared = mats.paint(owned.paint);
    this.paintMat = shared.clone();
    this.basePaint.set(owned.paint);
    this.body = new THREE.Mesh(geos.body, this.paintMat);
    this.body.castShadow = castShadow;
    const details = new THREE.Mesh(geos.details, mats.details);
    details.castShadow = castShadow;
    this.brakeMat = mats.lights.clone();
    this.lights = new THREE.Mesh(geos.lights, this.brakeMat);
    const glass = new THREE.Mesh(geos.glass, mats.glass);
    glass.castShadow = castShadow;
    this.root.add(this.body, glass, details, this.lights);
    const front = this.def.body.length / 2;
    this.headlight = new THREE.SpotLight(0xfff1dc, 0, 80, 0.62, 0.55, 1.4);
    this.headlight.position.set(0, 0.1, front - 0.2);
    this.headlight.target.position.set(0, -0.9, front + 14);
    this.headlight.visible = false;
    this.root.add(this.headlight, this.headlight.target);

    // Interior: animated steering wheel and a driver shown while the car is driven.
    this.steeringWheel = new THREE.Mesh(geos.steering, mats.details);
    this.steeringWheel.position.copy(geos.steeringPos);
    this.steeringWheel.rotation.order = "XYZ";
    this.steeringWheel.rotation.x = geos.steeringTilt;
    this.driverMesh = new THREE.Mesh(geos.driver, mats.details);
    this.driverMesh.visible = false;
    this.root.add(this.steeringWheel, this.driverMesh);

    this.wheelMat = mats.wheelMaterial(owned.rims);
    // Spinning rims smear into a disc at speed (cheap motion blur).
    this.blurMat = new THREE.MeshStandardMaterial({ color: this.wheelMat.color, roughness: 0.45, metalness: 0.7, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group(); // steering + suspension
      const spin = new THREE.Mesh(geos.wheel, this.wheelMat);
      spin.castShadow = castShadow;
      if (i % 2 === 1) spin.rotation.y = Math.PI; // mirror rim to face outwards
      const holder = new THREE.Group(); // spin
      holder.add(spin);
      pivot.add(holder);
      const blur = new THREE.Mesh(geos.wheelBlur, this.blurMat);
      if (i % 2 === 1) blur.rotation.y = Math.PI;
      blur.visible = false;
      pivot.add(blur);
      this.blurDiscs.push(blur);
      pivot.position.copy(geos.wheelPositions[i]);
      this.root.add(pivot);
      this.wheels.push(pivot);
      const c = this.physics.controller.wheelChassisConnectionPointCs(i)!;
      this.connections.push(new THREE.Vector3(c.x, c.y, c.z));
    }
    this.snapshot();
    this.snapshot();
    this.applyTransform(1);
  }

  /** Store the physics transform; call once per physics step (after world.step). */
  snapshot() {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    const t = this.physics.body.translation();
    const r = this.physics.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }

  /** Teleport without interpolation smear. */
  teleport(x: number, y: number, z: number, heading: number) {
    this.physics.placeAt(x, y, z, heading);
    this.snapshot();
    this.snapshot();
  }

  private applyTransform(alpha: number) {
    this.root.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.root.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
  }

  /** Per render frame. */
  render(alpha: number, dt: number, driving: boolean) {
    this.applyTransform(alpha);
    const vc = this.physics.controller;
    let spinRate = 0;
    for (let i = 0; i < 4; i++) {
      const rot = vc.wheelRotation(i) ?? 0;
      spinRate = Math.max(spinRate, Math.abs(rot - this.lastSpin[i]) / Math.max(dt, 1e-3));
      this.lastSpin[i] = rot;
      const pivot = this.wheels[i];
      const susp = vc.wheelSuspensionLength(i) ?? this.def.suspension.restLength;
      const c = this.connections[i];
      pivot.position.set(c.x, c.y - susp, c.z);
      pivot.rotation.y = vc.wheelSteering(i) ?? 0;
      const holder = pivot.children[0];
      holder.rotation.x = vc.wheelRotation(i) ?? 0;
    }
    // Rim blur fades in from ~25 km/h; the spokes fade behind it.
    const blurA = clamp((spinRate - 18) / 40, 0, 0.85);
    this.blurMat.opacity = blurA;
    for (const b of this.blurDiscs) b.visible = blurA > 0.02;
    // Steering wheel turns ~14x the road-wheel angle.
    this.steeringWheel.rotation.z = -(vc.wheelSteering(0) ?? 0) * 14;
    this.driverMesh.visible = driving;

    // Brake lights glow brighter when braking or reversing.
    const braking = driving && (this.physics.input.brake > 0.1 || this.physics.input.handbrake);
    const target = braking ? 3.2 : 1.2;
    const cur = this.brakeMat.color.r;
    this.brakeMat.color.setScalar(cur + (target - cur) * clamp(dt * 12, 0, 1));

    // Headlights at night (beam + brighter lenses).
    this.headlight.visible = this.lightsOn > 0.05;
    this.headlight.intensity = 900 * this.lightsOn;

    // Dirt: muddy tint + rougher paint.
    const mud = new THREE.Color(0.42, 0.33, 0.24);
    this.paintMat.color.copy(this.basePaint).lerp(mud, this.dirt * 0.55);
    this.paintMat.roughness = 0.3 + this.dirt * 0.5;
  }

  private emitAcc = [0, 0, 0, 0, 0];

  /**
   * Tyre smoke and skid marks when sliding, locking or spinning the wheels;
   * dust or sand off-road; spray on wet roads; exhaust puffs on throttle.
   */
  effects(fx: Effects, dt: number, driving: boolean, surface: Surface, wetness: number) {
    if (dt <= 0) return;
    const vc = this.physics.controller;
    const lv = this.physics.body.linvel();
    _v.set(lv.x, lv.y, lv.z);
    const q = this.root.quaternion;
    _fwd.set(0, 0, 1).applyQuaternion(q);
    _right.set(-1, 0, 0).applyQuaternion(q);
    const speed = _v.length();
    const fwdSpeed = _v.dot(_fwd);
    const lateral = Math.abs(_v.dot(_right));
    const inp = this.physics.input;
    const drift = clamp((lateral - 2) / 4, 0, 1) + (inp.handbrake && speed > 4 ? 0.6 : 0);
    const lock = inp.brake > 0.85 && fwdSpeed > 9 ? 0.7 : 0;
    const burnout = driving && inp.throttle > 0.9 && Math.abs(fwdSpeed) < 5 ? 1 : 0;
    for (let i = 0; i < 4; i++) {
      const inContact = vc.wheelIsInContact(i);
      const c = inContact ? vc.wheelContactPoint(i, _contact as never) : null;
      const rear = i >= 2;
      const slip = Math.min(1, drift * (rear ? 1 : 0.6) + lock + (rear ? burnout : 0));
      if (!c) {
        fx.skids.mark(i, 0, 0, 0, 0);
        continue;
      }
      // Marks only on paved surfaces; off-road the wheels throw dirt instead.
      fx.skids.mark(i, c.x, c.y, c.z, surface === "road" && slip > 0.15 && speed > 2 ? slip : 0);
      let rate = 0;
      let kind: "smoke" | "dust" | "sand" | "spray" = "smoke";
      if (surface === "road") {
        if (slip > 0.15) rate = 35 * slip;
        else if (wetness > 0.3 && speed > 8 && rear) {
          kind = "spray";
          rate = clamp((speed - 8) * 2.2, 0, 40) * wetness;
        }
      } else if (speed > 3 || slip > 0.2) {
        kind = surface === "sand" ? "sand" : "dust";
        rate = clamp(speed * 1.6 + slip * 25, 0, 45) * (rear ? 1 : 0.4);
      }
      this.emitAcc[i] += rate * dt;
      while (this.emitAcc[i] >= 1) {
        this.emitAcc[i] -= 1;
        const r = () => Math.random() - 0.5;
        fx.particles.emit(kind, c.x + r() * 0.3, c.y + 0.15, c.z + r() * 0.3, -_v.x * 0.25 + r() * 1.5, 0.6 + Math.random() * 0.8, -_v.z * 0.25 + r() * 1.5);
      }
    }
    // Exhaust puffs: idle trickle, more on throttle.
    if (driving) {
      this.emitAcc[4] += (3 + inp.throttle * 16) * dt;
      const L = this.def.body.length;
      const yEx = -this.physics.rideHeight + this.def.body.clearance + 0.07;
      while (this.emitAcc[4] >= 1) {
        this.emitAcc[4] -= 1;
        const sx = (Math.random() < 0.5 ? -0.25 : 0.25) * this.def.body.width;
        const p = new THREE.Vector3(sx, yEx, -L / 2 - 0.12).applyQuaternion(q).add(this.root.position);
        fx.particles.emit("exhaust", p.x, p.y, p.z, _v.x * 0.6 - _fwd.x * 1.2, 0.2, _v.z * 0.6 - _fwd.z * 1.2);
      }
    }
  }

  setPaint(hex: string) {
    this.owned.paint = hex;
    this.basePaint.set(hex);
  }

  setRims(hex: string) {
    this.owned.rims = hex;
    this.wheelMat.color.set(hex).lerp(new THREE.Color(1, 1, 1), 0.2);
    this.blurMat.color.copy(this.wheelMat.color);
  }

  get position() {
    return this.root.position;
  }

  heading() {
    return this.physics.heading();
  }

  dispose(scene: THREE.Object3D) {
    scene.remove(this.root);
    this.paintMat.dispose();
    this.brakeMat.dispose();
    this.wheelMat.dispose();
    this.blurMat.dispose();
    this.physics.dispose();
  }
}
