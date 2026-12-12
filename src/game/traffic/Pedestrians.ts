/**
 * Ambient pedestrians walking around block sidewalks and the promenade.
 * Fully instanced (4 draw calls for everyone). They step aside when a car
 * approaches — there is no way to hit a pedestrian in this game.
 */
import * as THREE from "three";
import { createRng } from "../util/rng";
import { CURB_HEIGHT, COAST_X, X_LINES, ROAD_HALF, Z_LINES, type Block } from "../world/mapData";

interface Ped {
  /** Rectangle loop the pedestrian walks around (sidewalk centreline). */
  loop: { minX: number; maxX: number; minZ: number; maxZ: number };
  t: number;
  dir: 1 | -1;
  speed: number;
  dodge: number;
  dodgeSide: number;
  phase: number;
  x: number;
  z: number;
  heading: number;
  promenade: boolean;
}

const SHIRTS = ["#e8483f", "#2f8fd8", "#f2b632", "#33b28a", "#f4f4f4", "#8b5cf6", "#ef7aa6", "#3d3f46", "#ff8a3d"];
const SKINS = ["#f1c7a5", "#d9a27e", "#b97a57", "#8d5a3b", "#5f3b26", "#e8b896"];
const PANTS = ["#2d3340", "#3b4a63", "#6b5a48", "#1f2228", "#c9b79c"];

export class Pedestrians {
  readonly group = new THREE.Group();
  private peds: Ped[] = [];
  private torso: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor(private blocks: Block[], count: number, focus: THREE.Vector3) {
    const rng = createRng(555);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    const torsoGeo = new THREE.CapsuleGeometry(0.2, 0.45, 3, 8);
    torsoGeo.scale(1.05, 1, 0.7);
    torsoGeo.translate(0, 1.25, 0);
    const headGeo = new THREE.SphereGeometry(0.13, 10, 8);
    headGeo.translate(0, 1.72, 0);
    const legGeo = new THREE.CapsuleGeometry(0.075, 0.7, 3, 6);
    legGeo.translate(0, -0.42, 0);
    this.torso = new THREE.InstancedMesh(torsoGeo, mat, count);
    this.head = new THREE.InstancedMesh(headGeo, mat, count);
    this.legs = new THREE.InstancedMesh(legGeo, mat, count * 2);
    for (let i = 0; i < count; i++) {
      this.torso.setColorAt(i, new THREE.Color(rng.pick(SHIRTS)));
      this.head.setColorAt(i, new THREE.Color(rng.pick(SKINS)));
      const pc = new THREE.Color(rng.pick(PANTS));
      this.legs.setColorAt(i * 2, pc);
      this.legs.setColorAt(i * 2 + 1, pc);
      const promenade = i % 4 === 0;
      const ped: Ped = {
        loop: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
        t: 0,
        dir: rng.chance(0.5) ? 1 : -1,
        speed: rng.range(1.1, 1.6),
        dodge: 0,
        dodgeSide: 1,
        phase: rng.range(0, 6),
        x: 0,
        z: 0,
        heading: 0,
        promenade,
      };
      this.assign(ped, focus, rng.next());
      this.peds.push(ped);
    }
    for (const im of [this.torso, this.head, this.legs]) {
      im.frustumCulled = false;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.group.add(im);
    }
  }

  private assign(p: Ped, focus: THREE.Vector3, r: number) {
    if (p.promenade) {
      const mid = (X_LINES[X_LINES.length - 1] + ROAD_HALF + COAST_X) / 2;
      p.loop = { minX: mid - 3, maxX: mid + 3, minZ: Z_LINES[0], maxZ: Z_LINES[Z_LINES.length - 1] };
    } else {
      // Choose a block near the focus point.
      const candidates = this.blocks
        .map((b) => ({ b, d: Math.hypot((b.minX + b.maxX) / 2 - focus.x, (b.minZ + b.maxZ) / 2 - focus.z) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 6);
      const b = candidates[Math.floor(r * candidates.length)].b;
      p.loop = { minX: b.minX + 2, maxX: b.maxX - 2, minZ: b.minZ + 2, maxZ: b.maxZ - 2 };
    }
    p.t = r * 4;
  }

  /** Position on the rectangle perimeter for parameter t in [0, 4). */
  private onLoop(p: Ped): { x: number; z: number; hx: number; hz: number } {
    const L = p.loop;
    const t = ((p.t % 4) + 4) % 4;
    const seg = Math.floor(t);
    const f = t - seg;
    switch (seg) {
      case 0:
        return { x: L.minX + (L.maxX - L.minX) * f, z: L.minZ, hx: 1, hz: 0 };
      case 1:
        return { x: L.maxX, z: L.minZ + (L.maxZ - L.minZ) * f, hx: 0, hz: 1 };
      case 2:
        return { x: L.maxX - (L.maxX - L.minX) * f, z: L.maxZ, hx: -1, hz: 0 };
      default:
        return { x: L.minX, z: L.maxZ - (L.maxZ - L.minZ) * f, hx: 0, hz: -1 };
    }
  }

  update(dt: number, focus: THREE.Vector3, cars: { x: number; z: number; speed: number }[]) {
    const reassign = createRng(Math.floor(performance.now()));
    this.peds.forEach((p, i) => {
      const L = p.loop;
      const sideLen = (L.maxX - L.minX + (L.maxZ - L.minZ)) / 2;
      p.t += (p.dir * p.speed * dt) / sideLen;
      const pos = this.onLoop(p);
      // Step aside from nearby moving cars.
      let threat = false;
      for (const c of cars) {
        if (c.speed < 1.5) continue;
        const d = Math.hypot(c.x - pos.x, c.z - pos.z);
        if (d < 7) {
          threat = true;
          const side = (c.x - pos.x) * -pos.hz + (c.z - pos.z) * pos.hx;
          p.dodgeSide = side > 0 ? -1 : 1;
        }
      }
      p.dodge += ((threat ? 1 : 0) - p.dodge) * Math.min(1, dt * (threat ? 8 : 1.5));
      const off = p.dodge * 2.6 * p.dodgeSide;
      p.x = pos.x + -pos.hz * off;
      p.z = pos.z + pos.hx * off;
      p.heading = Math.atan2(pos.hx * p.dir, pos.hz * p.dir);
      p.phase += dt * p.speed * 5.5;

      if (!p.promenade && Math.hypot(p.x - focus.x, p.z - focus.z) > 380) this.assign(p, focus, reassign.next());

      const y = CURB_HEIGHT;
      this.q.setFromEuler(this.e.set(0, p.heading, 0));
      this.m.compose(this.v.set(p.x, y + Math.abs(Math.sin(p.phase)) * 0.04, p.z), this.q, this.s);
      this.torso.setMatrixAt(i, this.m);
      this.head.setMatrixAt(i, this.m);
      for (let k = 0; k < 2; k++) {
        const swing = Math.sin(p.phase + k * Math.PI) * 0.5;
        this.q.setFromEuler(this.e.set(swing, p.heading, 0, "YXZ"));
        const sideX = (k ? -0.1 : 0.1) * Math.cos(p.heading);
        const sideZ = (k ? 0.1 : -0.1) * Math.sin(p.heading);
        this.m.compose(this.v.set(p.x + sideX, y + 0.92, p.z + sideZ), this.q, this.s);
        this.legs.setMatrixAt(i * 2 + k, this.m);
      }
    });
    this.torso.instanceMatrix.needsUpdate = true;
    this.head.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const im of [this.torso, this.head, this.legs]) im.geometry.dispose();
    (this.torso.material as THREE.Material).dispose();
  }
}
