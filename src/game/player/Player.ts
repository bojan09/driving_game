/**
 * On-foot player: Rapier kinematic character controller (capsule) + humanoid.
 * Movement is camera-relative; the character turns to face its motion.
 */
import * as THREE from "three";
import type RAPIER_NS from "@dimforge/rapier3d-compat";
import { clamp, dampAngle } from "../util/math";
import type { Appearance } from "../save/schema";
import { createHumanoid, type Humanoid } from "./humanoid";

type RAPIER = typeof RAPIER_NS;

export const WALK_SPEED = 2.4;
export const RUN_SPEED = 6.2;
const JUMP_SPEED = 5.2;
const GRAVITY = 20;
const HALF_HEIGHT = 0.5;
const RADIUS = 0.32;

export class Player {
  readonly body: RAPIER_NS.RigidBody;
  readonly collider: RAPIER_NS.Collider;
  readonly controller: RAPIER_NS.KinematicCharacterController;
  readonly model: Humanoid;
  heading = 0;
  private vy = 0;
  private grounded = true;
  private phase = 0;
  private speed = 0;
  private prev = new THREE.Vector3();
  private curr = new THREE.Vector3();
  private elapsed = 0;
  active = true;

  constructor(R: RAPIER, private world: RAPIER_NS.World, appearance: Appearance, x: number, y: number, z: number, castShadow: boolean) {
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + HALF_HEIGHT + RADIUS, z));
    this.collider = world.createCollider(R.ColliderDesc.capsule(HALF_HEIGHT, RADIUS).setFriction(0), this.body);
    this.controller = world.createCharacterController(0.02);
    this.controller.enableAutostep(0.45, 0.2, false);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(70);
    this.model = createHumanoid(appearance, castShadow);
    this.curr.set(x, y, z);
    this.prev.copy(this.curr);
  }

  /** Fixed-step movement. `move` is world-space desired direction (x, z), length 0..1. */
  step(dt: number, moveX: number, moveZ: number, sprint: boolean, jump: boolean) {
    this.prev.copy(this.curr);
    const len = Math.min(1, Math.hypot(moveX, moveZ));
    const targetSpeed = len * (sprint ? RUN_SPEED : WALK_SPEED);
    this.speed += clamp(targetSpeed - this.speed, -30 * dt, 18 * dt);
    if (len > 0.05) this.heading = dampAngle(this.heading, Math.atan2(moveX, moveZ), 12, dt);
    const dirX = len > 0.05 ? moveX / len : Math.sin(this.heading);
    const dirZ = len > 0.05 ? moveZ / len : Math.cos(this.heading);

    if (this.grounded && jump) {
      this.vy = JUMP_SPEED;
      this.grounded = false;
    }
    this.vy -= GRAVITY * dt;
    if (this.vy < -40) this.vy = -40;
    const desired = { x: dirX * this.speed * dt, y: this.vy * dt, z: dirZ * this.speed * dt };
    this.controller.computeColliderMovement(this.collider, desired);
    const mv = this.controller.computedMovement();
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z });
    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.vy < 0) this.vy = 0;
    if (!wasGrounded && !this.grounded && mv.y > desired.y + 0.001 && this.vy > 0) this.vy = 0; // bonked head
    this.curr.set(t.x + mv.x, t.y + mv.y - HALF_HEIGHT - RADIUS, t.z + mv.z);
    // Fell out of the world (e.g. into the sea floor gap): put back on land.
    if (this.curr.y < -20) this.teleport(330, 0.3, 0, this.heading);
  }

  render(alpha: number, dt: number) {
    this.elapsed += dt;
    this.model.root.position.lerpVectors(this.prev, this.curr, alpha);
    this.model.root.rotation.y = this.heading;
    const amount = clamp(this.speed / RUN_SPEED, 0, 1);
    this.phase += dt * (4 + this.speed * 1.6);
    this.model.animate(this.phase, Math.min(1, amount * 1.4), !this.grounded, this.elapsed);
  }

  teleport(x: number, y: number, z: number, heading: number) {
    this.body.setTranslation({ x, y: y + HALF_HEIGHT + RADIUS + 0.05, z }, true);
    this.body.setNextKinematicTranslation({ x, y: y + HALF_HEIGHT + RADIUS + 0.05, z });
    this.curr.set(x, y, z);
    this.prev.copy(this.curr);
    this.heading = heading;
    this.vy = 0;
    this.speed = 0;
  }

  /** Remove from physics while driving (so it doesn't collide with its own car). */
  setActive(active: boolean) {
    this.active = active;
    this.collider.setEnabled(active);
    this.model.root.visible = active;
  }

  get position() {
    return this.curr;
  }

  get moving() {
    return this.speed > 0.3;
  }

  dispose() {
    this.world.removeCharacterController(this.controller);
    this.world.removeRigidBody(this.body);
    this.model.dispose();
  }
}
