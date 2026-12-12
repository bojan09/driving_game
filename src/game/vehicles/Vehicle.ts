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

    this.wheelMat = mats.wheelMaterial(owned.rims);
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group(); // steering + suspension
      const spin = new THREE.Mesh(geos.wheel, this.wheelMat);
      spin.castShadow = castShadow;
      if (i % 2 === 1) spin.rotation.y = Math.PI; // mirror rim to face outwards
      const holder = new THREE.Group(); // spin
      holder.add(spin);
      pivot.add(holder);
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
    for (let i = 0; i < 4; i++) {
      const pivot = this.wheels[i];
      const susp = vc.wheelSuspensionLength(i) ?? this.def.suspension.restLength;
      const c = this.connections[i];
      pivot.position.set(c.x, c.y - susp, c.z);
      pivot.rotation.y = vc.wheelSteering(i) ?? 0;
      const holder = pivot.children[0];
      holder.rotation.x = vc.wheelRotation(i) ?? 0;
    }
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

  setPaint(hex: string) {
    this.owned.paint = hex;
    this.basePaint.set(hex);
  }

  setRims(hex: string) {
    this.owned.rims = hex;
    this.wheelMat.color.set(hex).lerp(new THREE.Color(1, 1, 1), 0.2);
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
    this.physics.dispose();
  }
}
