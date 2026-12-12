/**
 * Camera modes: on-foot orbit, driving chase (near/far) and first-person.
 * Drag/right-stick orbits; when driving the camera re-centres behind the car
 * after a short delay. A physics ray keeps the camera out of walls.
 */
import * as THREE from "three";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import type { CameraMode } from "../save/schema";
import { clamp, damp, dampAngle } from "../util/math";

type RAPIER = typeof RAPIER_NS;

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  yaw = 0;
  pitch = 0.32;
  driveMode: CameraMode = "chase";
  invertY = false;
  private lookIdle = 10;
  private target = new THREE.Vector3();
  private smoothedTarget = new THREE.Vector3();
  private dist = 5;
  private fov = 62;
  private shake = 0;
  private ray: RAPIER_NS.Ray;

  constructor(
    private R: RAPIER,
    private world: RAPIER_NS.World,
    aspect: number,
  ) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.15, 3200);
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  }

  addLook(dx: number, dy: number) {
    if (dx === 0 && dy === 0) return;
    this.yaw -= dx * 0.005;
    this.pitch = clamp(this.pitch + dy * 0.004 * (this.invertY ? -1 : 1), -0.35, 1.2);
    this.lookIdle = 0;
  }

  cycleDriveMode(): CameraMode {
    this.driveMode = this.driveMode === "chase" ? "far" : this.driveMode === "far" ? "first" : "chase";
    return this.driveMode;
  }

  /** Snap behind a heading (used when entering/exiting vehicles). */
  snapBehind(heading: number) {
    this.yaw = heading + Math.PI;
    this.lookIdle = 10;
  }

  private collide(from: THREE.Vector3, to: THREE.Vector3, exclude?: RAPIER_NS.RigidBody, excludeCollider?: RAPIER_NS.Collider) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 0.01) return to;
    dir.divideScalar(len);
    this.ray.origin = { x: from.x, y: from.y, z: from.z };
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
    const hit = this.world.castRay(this.ray, len, true, this.R.QueryFilterFlags.EXCLUDE_KINEMATIC, undefined, excludeCollider, exclude);
    if (hit) return from.clone().addScaledVector(dir, Math.max(0.4, hit.timeOfImpact - 0.3));
    return to;
  }

  updateFoot(dt: number, pos: THREE.Vector3, playerCollider?: RAPIER_NS.Collider) {
    this.lookIdle += dt;
    this.target.set(pos.x, pos.y + 1.6, pos.z);
    this.smoothedTarget.lerp(this.target, 1 - Math.exp(-14 * dt));
    if (this.smoothedTarget.distanceToSquared(this.target) > 100) this.smoothedTarget.copy(this.target);
    this.dist = damp(this.dist, 4.6, 4, dt);
    this.fov = damp(this.fov, 62, 3, dt);
    const offset = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ).multiplyScalar(this.dist);
    const desired = this.smoothedTarget.clone().add(offset);
    const p = this.collide(this.smoothedTarget, desired, undefined, playerCollider);
    this.camera.position.copy(p);
    this.camera.lookAt(this.smoothedTarget);
    this.applyFov();
  }

  updateDrive(
    dt: number,
    root: THREE.Object3D,
    heading: number,
    speed: number,
    boosting: boolean,
    eye: THREE.Vector3,
    body: RAPIER_NS.RigidBody,
  ) {
    this.lookIdle += dt;
    const speedK = clamp(speed / 50, 0, 1);
    this.shake = damp(this.shake, boosting ? 0.05 : speedK * 0.012, 4, dt);
    if (this.driveMode === "first") {
      const p = eye.clone().applyQuaternion(root.quaternion).add(root.position);
      this.camera.position.copy(p);
      const look = new THREE.Vector3(Math.sin(heading + (this.yaw - heading - Math.PI) * 0.0), 0, Math.cos(heading));
      if (this.lookIdle < 1.5) {
        // Free look inside the cabin.
        const yawOff = this.yaw - (heading + Math.PI);
        look.set(Math.sin(heading + yawOff), -0.05, Math.cos(heading + yawOff));
      } else {
        this.yaw = heading + Math.PI;
        look.set(Math.sin(heading), -0.05, Math.cos(heading));
      }
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion);
      look.y += fwd.y; // follow pitch of the car on hills
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(p.clone().add(look));
      this.fov = damp(this.fov, 72 + speedK * 10 + (boosting ? 6 : 0), 3, dt);
      this.applyFov();
      return;
    }
    // Re-centre behind the car after the player stops looking around.
    if (this.lookIdle > 1.4) {
      const k = speed > 2 ? 3.2 : 0.8;
      this.yaw = dampAngle(this.yaw, heading + Math.PI, k, dt);
      this.pitch = damp(this.pitch, 0.22, 2, dt);
    }
    const far = this.driveMode === "far";
    const baseDist = (far ? 9.5 : 6.4) + speedK * 1.6;
    this.dist = damp(this.dist, baseDist, 3, dt);
    const height = far ? 2.6 : 1.7;
    this.target.set(root.position.x, root.position.y + height * 0.55, root.position.z);
    this.smoothedTarget.lerp(this.target, 1 - Math.exp(-20 * dt));
    if (this.smoothedTarget.distanceToSquared(this.target) > 100) this.smoothedTarget.copy(this.target);
    const offset = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch) + 0.08,
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ).multiplyScalar(this.dist);
    const desired = this.smoothedTarget.clone().add(offset);
    const p = this.collide(this.smoothedTarget, desired, body);
    if (this.shake > 0.001) {
      p.x += (Math.random() - 0.5) * this.shake;
      p.y += (Math.random() - 0.5) * this.shake;
    }
    this.camera.position.copy(p);
    const lookAt = this.smoothedTarget.clone();
    lookAt.y += 0.4;
    this.camera.lookAt(lookAt);
    this.fov = damp(this.fov, 60 + speedK * 14 + (boosting ? 8 : 0), 3, dt);
    this.applyFov();
  }

  private applyFov() {
    if (Math.abs(this.camera.fov - this.fov) > 0.05) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
