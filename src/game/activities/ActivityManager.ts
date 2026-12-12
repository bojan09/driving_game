/**
 * Runs activities (races, deliveries, taxi fares, parking, photos) and the
 * always-on collectibles. Activities are defined as data in definitions.ts;
 * this class owns the runtime state, world markers, HUD text and rewards.
 */
import * as THREE from "three";
import type { Store } from "../core/store";
import type { SaveData } from "../save/schema";
import type { Vehicle } from "../vehicles/Vehicle";
import { getCarGeometries, type CarMaterials } from "../vehicles/carModel";
import { getVehicleDef } from "../vehicles/definitions";
import { rideHeightFor } from "../vehicles/VehiclePhysics";
import { findRoute, nearestNode, terrainHeight, type RoadGraph } from "../world/mapData";
import { ADDRESSES, COLLECTIBLES } from "../world/pois";
import { createRng } from "../util/rng";
import {
  ACTIVITIES,
  medalFor,
  rewardMultiplier,
  type ActivityDef,
  type DeliveryDef,
  type ParkingDef,
  type PhotoDef,
  type RaceDef,
  type Vec2,
} from "./definitions";
import { animateBeacon, createBay, createBeacon, createCheckpoint, createToken, disposeObject, type IconKind } from "./markers";

export interface ActivityContext {
  scene: THREE.Scene;
  store: Store;
  graph: RoadGraph;
  camera: THREE.PerspectiveCamera;
  carMaterials: CarMaterials;
  save(): SaveData;
  focus(): THREE.Vector3;
  vehicle(): Vehicle | null;
  reward(credits: number, xp: number): void;
  setGps(target: Vec2 | null): void;
  freezeVehicle(frozen: boolean): void;
  sound(name: "checkpoint" | "success" | "fail" | "count" | "go" | "pickup" | "shutter"): void;
  persist(): void;
}

type Runtime =
  | { kind: "race"; def: RaceDef; cp: number; time: number; countdown: number; gates: THREE.Group[]; ghost?: Ghost }
  | { kind: "delivery" | "taxi"; def: DeliveryDef; stage: "pickup" | "dropoff"; from: Vec2 & { name: string }; to: Vec2 & { name: string }; time: number; limit: number; beacon: THREE.Group; distance: number }
  | { kind: "parking"; def: ParkingDef; bay: number; time: number; hold: number; bays: THREE.Group[] };

interface Ghost {
  curve: THREE.CatmullRomCurve3;
  duration: number;
  mesh: THREE.Group;
  name: string;
  finished: boolean;
}

export function activityIcon(def: ActivityDef): IconKind {
  if (def.kind === "race") return def.style === "street" ? "race" : def.style === "offroad" ? "offroad" : "trial";
  return def.kind;
}

export class ActivityManager {
  private beacons = new Map<string, THREE.Group>();
  private tokens = new Map<string, THREE.Group>();
  private runtime: Runtime | null = null;
  private elapsed = 0;
  private rng = createRng(Date.now() % 100000);

  constructor(private ctx: ActivityContext) {
    for (const a of ACTIVITIES) {
      const y = terrainHeight(a.start.x, a.start.z);
      const b = createBeacon(activityIcon(a), a.start.x, Math.max(y, 0.15), a.start.z, a.kind === "photo" ? 4 : 6);
      ctx.scene.add(b);
      this.beacons.set(a.id, b);
    }
    const collected = new Set(ctx.save().collected);
    for (const c of COLLECTIBLES) {
      if (collected.has(c.id)) continue;
      const t = createToken();
      const y = c.y > 0 ? c.y : terrainHeight(c.x, c.z) + 1.2;
      t.position.set(c.x, y, c.z);
      ctx.scene.add(t);
      this.tokens.set(c.id, t);
    }
  }

  get active() {
    return this.runtime !== null;
  }

  get activeId() {
    return this.runtime?.def.id ?? null;
  }

  /** Activity whose start marker the player is standing/driving in, if any. */
  nearbyStart(pos: THREE.Vector3): ActivityDef | null {
    if (this.runtime) return null;
    for (const a of ACTIVITIES) {
      const r = a.kind === "photo" ? 5 : 8;
      if (Math.hypot(pos.x - a.start.x, pos.z - a.start.z) < r) return a;
    }
    return null;
  }

  requiresVehicle(a: ActivityDef) {
    return a.kind !== "photo";
  }

  start(a: ActivityDef, playerLevel: number): string | null {
    if (this.runtime) return "Finish your current activity first.";
    if (a.unlockLevel > playerLevel) return `Unlocks at level ${a.unlockLevel}.`;
    const v = this.ctx.vehicle();
    if (this.requiresVehicle(a) && !v) return "You need a vehicle for this activity.";
    for (const b of this.beacons.values()) b.visible = false;

    if (a.kind === "race") {
      v!.teleport(a.start.x, terrainHeight(a.start.x, a.start.z) + 0.05, a.start.z, a.start.heading);
      const gates = [0, 1].map(() => {
        const g = createCheckpoint(a.style === "offroad" ? 16 : 13);
        this.ctx.scene.add(g);
        return g;
      });
      let ghost: Ghost | undefined;
      if (a.rival) ghost = this.createGhost(a);
      this.runtime = { kind: "race", def: a, cp: 0, time: 0, countdown: 3.5, gates, ghost };
      this.ctx.freezeVehicle(true);
      this.layoutGates();
      this.ctx.sound("count");
    } else if (a.kind === "delivery" || a.kind === "taxi") {
      const startPos = { x: a.start.x, z: a.start.z };
      const pick = () => {
        let best = ADDRESSES[0];
        for (let i = 0; i < 20; i++) {
          const c = ADDRESSES[Math.floor(this.rng.next() * ADDRESSES.length)];
          if (Math.hypot(c.x - startPos.x, c.z - startPos.z) > 250) {
            best = c;
            break;
          }
        }
        return best;
      };
      let from: Vec2 & { name: string } = { ...startPos, name: "Parcel Hub" };
      let to: Vec2 & { name: string } = pick();
      let stage: "pickup" | "dropoff" = "dropoff";
      if (a.kind === "taxi") {
        const pickup = pick();
        const far = ADDRESSES.filter((x) => Math.hypot(x.x - pickup.x, x.z - pickup.z) > 300);
        from = { ...pickup };
        to = far.length ? far[Math.floor(this.rng.next() * far.length)] : pick();
        stage = "pickup";
      }
      const target = stage === "pickup" ? from : to;
      const routeLen = this.routeLength(startPos, to) + (stage === "pickup" ? this.routeLength(startPos, from) : 0);
      const limit = Math.round(routeLen / 10.5 + 30);
      const beacon = createBeacon(a.kind === "taxi" ? "taxi" : "target", target.x, 0.15, target.z, 5);
      this.ctx.scene.add(beacon);
      this.runtime = { kind: a.kind, def: a, stage, from, to, time: 0, limit, beacon, distance: routeLen };
      this.ctx.store.toast({ title: a.kind === "taxi" ? "Passenger waiting" : "Parcel loaded", body: stage === "pickup" ? `Pick up at ${from.name}` : `Deliver to ${to.name}`, kind: "info" });
    } else if (a.kind === "parking") {
      const bays = a.bays.map((b, i) => {
        const g = createBay(i === 0);
        g.position.set(b.x, 0, b.z);
        g.rotation.y = b.heading;
        this.ctx.scene.add(g);
        return g;
      });
      this.runtime = { kind: "parking", def: a, bay: 0, time: 0, hold: 0, bays };
      this.ctx.store.toast({ title: "Parking challenge", body: "Stop fully inside each glowing bay.", kind: "info" });
    } else if (a.kind === "photo") {
      this.takePhoto(a);
      for (const b of this.beacons.values()) b.visible = true;
      return null;
    }
    this.ctx.sound("go");
    this.updateHud();
    return null;
  }

  private routeLength(a: Vec2, b: Vec2) {
    const g = this.ctx.graph;
    const path = findRoute(g, nearestNode(g, a.x, a.z), nearestNode(g, b.x, b.z));
    let len = 0;
    for (let i = 1; i < path.length; i++) {
      const p = g.nodes[path[i - 1]];
      const q = g.nodes[path[i]];
      len += Math.hypot(q.x - p.x, q.z - p.z);
    }
    return len + 60;
  }

  private createGhost(a: RaceDef): Ghost {
    const pts = [a.start, ...a.checkpoints].map((p) => new THREE.Vector3(p.x, 0, p.z));
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.3);
    const def = getVehicleDef("aurora-vela");
    const geos = getCarGeometries(def, rideHeightFor(def));
    const mat = new THREE.MeshBasicMaterial({ color: 0xff7a3d, transparent: true, opacity: 0.45, depthWrite: false });
    const mesh = new THREE.Group();
    mesh.add(new THREE.Mesh(geos.body, mat), new THREE.Mesh(geos.glass, mat), new THREE.Mesh(geos.staticWheels, mat));
    this.ctx.scene.add(mesh);
    const pos = curve.getPointAt(0);
    mesh.position.set(pos.x, rideHeightFor(def), pos.z);
    return { curve, duration: a.medals.gold * 0.97, mesh, name: a.rival!, finished: false };
  }

  private layoutGates() {
    const r = this.runtime;
    if (!r || r.kind !== "race") return;
    const cps = r.def.checkpoints;
    r.gates.forEach((g, k) => {
      const i = r.cp + k;
      g.visible = i < cps.length;
      if (!g.visible) return;
      const p = cps[i];
      const prev = i === 0 ? r.def.start : cps[i - 1];
      const heading = Math.atan2(p.x - prev.x, p.z - prev.z);
      g.position.set(p.x, terrainHeight(p.x, p.z) + 0.1, p.z);
      g.rotation.y = heading;
      g.scale.setScalar(k === 0 ? 1 : 0.7);
      g.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && "opacity" in m) m.color.set(i === cps.length - 1 ? 0xffd23f : k === 0 ? 0x4cc3ff : 0x9fdcff);
      });
    });
    this.ctx.setGps(cps[r.cp] ?? null);
  }

  abort(reason = "Activity cancelled") {
    if (!this.runtime) return;
    this.ctx.store.toast({ title: reason, kind: "info" });
    this.cleanup();
  }

  private cleanup() {
    const r = this.runtime;
    if (!r) return;
    if (r.kind === "race") {
      for (const g of r.gates) {
        this.ctx.scene.remove(g);
        disposeObject(g);
      }
      if (r.ghost) {
        this.ctx.scene.remove(r.ghost.mesh);
        ((r.ghost.mesh.children[0] as THREE.Mesh).material as THREE.Material).dispose();
      }
      this.ctx.freezeVehicle(false);
    } else if (r.kind === "delivery" || r.kind === "taxi") {
      this.ctx.scene.remove(r.beacon);
      disposeObject(r.beacon);
    } else if (r.kind === "parking") {
      for (const b of r.bays) {
        this.ctx.scene.remove(b);
        disposeObject(b);
      }
    }
    this.runtime = null;
    for (const b of this.beacons.values()) b.visible = true;
    this.ctx.setGps(null);
    this.ctx.store.set({ activity: null });
  }

  private finish(title: string, lines: string[], credits: number, xp: number, medal?: "gold" | "silver" | "bronze" | null) {
    this.ctx.reward(credits, xp);
    this.ctx.store.set({ result: { title, lines, credits, xp, medal } });
    this.ctx.sound(medal === null ? "fail" : "success");
    this.cleanup();
    this.ctx.persist();
  }

  private takePhoto(a: PhotoDef) {
    const cam = this.ctx.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const to = new THREE.Vector3(a.subject.x, a.subject.y, a.subject.z).sub(cam.position);
    const dist = to.length();
    const angle = dir.angleTo(to.normalize());
    this.ctx.sound("shutter");
    if (angle < 0.38 && dist < 1500) {
      const save = this.ctx.save();
      const first = !save.activityMedals[a.id];
      save.activityMedals[a.id] = "gold";
      this.finish("Great shot!", [a.name, first ? "New photo added to your album" : "Already in your album — no extra reward"], first ? a.reward.credits : 0, first ? a.reward.xp : 10, "gold");
    } else {
      this.ctx.store.toast({ title: "Not quite in frame", body: "Drag to aim the camera at the subject, then try again.", kind: "info" });
    }
  }

  /** Fixed-rate update (called every frame with dt). */
  update(dt: number) {
    this.elapsed += dt;
    for (const b of this.beacons.values()) if (b.visible) animateBeacon(b, this.elapsed);
    const focus = this.ctx.focus();

    // Collectibles.
    for (const [id, t] of this.tokens) {
      t.rotation.y += dt * 2.2;
      t.position.y += Math.sin(this.elapsed * 2 + t.position.x) * 0.004;
      if (Math.abs(t.position.x - focus.x) < 3.2 && Math.abs(t.position.z - focus.z) < 3.2 && Math.abs(t.position.y - focus.y) < 4) {
        this.ctx.scene.remove(t);
        disposeObject(t);
        this.tokens.delete(id);
        const save = this.ctx.save();
        save.collected.push(id);
        this.ctx.reward(250, 100);
        this.ctx.sound("pickup");
        this.ctx.store.toast({ title: "Sun Token found!", body: `${save.collected.length} / ${COLLECTIBLES.length} collected`, kind: "reward" });
        if (save.collected.length === COLLECTIBLES.length) {
          this.ctx.reward(10000, 2000);
          this.ctx.store.toast({ title: "All Sun Tokens found!", body: "+10,000 credits", kind: "level" }, 6000);
        }
        this.ctx.persist();
      }
    }

    const r = this.runtime;
    if (!r) return;
    const v = this.ctx.vehicle();
    if (!v && r.kind !== "parking") {
      // Leaving the vehicle cancels driving activities.
      this.abort("Activity cancelled — you left the vehicle");
      return;
    }

    if (r.kind === "race") {
      if (r.countdown > 0) {
        const before = Math.ceil(r.countdown);
        r.countdown -= dt;
        const after = Math.ceil(r.countdown);
        if (after !== before && after > 0) this.ctx.sound("count");
        if (r.countdown <= 0) {
          this.ctx.freezeVehicle(false);
          this.ctx.sound("go");
        }
      } else {
        r.time += dt;
        const cp = r.def.checkpoints[r.cp];
        const radius = r.def.style === "offroad" ? 11 : 9.5;
        if (Math.hypot(focus.x - cp.x, focus.z - cp.z) < radius) {
          r.cp++;
          this.ctx.sound("checkpoint");
          if (r.cp >= r.def.checkpoints.length) {
            this.completeRace(r);
            return;
          }
          this.layoutGates();
        }
      }
      if (r.ghost && r.countdown <= 0) {
        const u = Math.min(1, r.time / r.ghost.duration);
        const p = r.ghost.curve.getPointAt(u);
        const tan = r.ghost.curve.getTangentAt(Math.min(0.999, u));
        r.ghost.mesh.position.set(p.x, terrainHeight(p.x, p.z) + 0.55, p.z);
        r.ghost.mesh.rotation.y = Math.atan2(tan.x, tan.z);
        if (u >= 1) r.ghost.finished = true;
      }
    } else if (r.kind === "delivery" || r.kind === "taxi") {
      r.time += dt;
      const target = r.stage === "pickup" ? r.from : r.to;
      this.ctx.setGps(target);
      const speed = v ? v.physics.state().speed : 0;
      if (Math.hypot(focus.x - target.x, focus.z - target.z) < 9 && speed < 4) {
        if (r.stage === "pickup") {
          r.stage = "dropoff";
          r.beacon.position.set(r.to.x, 0.15, r.to.z);
          this.ctx.sound("checkpoint");
          this.ctx.store.toast({ title: "Passenger on board", body: `Drive to ${r.to.name}`, kind: "info" });
        } else {
          const left = Math.max(0, r.limit - r.time);
          const van = v?.def.vclass === "van" && r.kind === "delivery";
          const base = r.def.reward.credits + Math.round(r.distance * 0.5);
          const tip = Math.round(left * 12);
          const credits = Math.round((base + tip) * (van ? 1.5 : 1));
          const save = this.ctx.save();
          save.stats.deliveries++;
          this.finish(r.kind === "taxi" ? "Fare complete!" : "Delivered!", [`${r.to.name}`, `Time ${fmt(r.time)} (limit ${fmt(r.limit)})`, tip ? `Speed bonus +${tip}` : "No time bonus", van ? "Van bonus ×1.5" : ""].filter(Boolean), credits, r.def.reward.xp, "gold");
          return;
        }
      }
      if (r.time > r.limit) {
        this.finish("Out of time", ["The customer will still pay a little.", "Try a faster route — follow the GPS!"], Math.round(r.def.reward.credits * 0.25), Math.round(r.def.reward.xp * 0.3), null);
        return;
      }
    } else if (r.kind === "parking") {
      r.time += dt;
      const bay = r.def.bays[r.bay];
      this.ctx.setGps(bay);
      if (v) {
        const s = v.physics.state();
        const dx = s.x - bay.x;
        const dz = s.z - bay.z;
        const c = Math.cos(-bay.heading);
        const sn = Math.sin(-bay.heading);
        const lx = dx * c + dz * sn;
        const lz = -dx * sn + dz * c;
        let dh = Math.abs(((v.heading() - bay.heading) % Math.PI + Math.PI) % Math.PI);
        dh = Math.min(dh, Math.PI - dh);
        const inside = Math.abs(lx) < 0.9 && Math.abs(lz) < 1.6 && dh < 0.3;
        if (inside && s.speed < 0.6) r.hold += dt;
        else r.hold = 0;
        if (r.hold > 1) {
          this.ctx.sound("checkpoint");
          r.bays[r.bay].visible = false;
          r.bay++;
          r.hold = 0;
          if (r.bay >= r.def.bays.length) {
            const medal = medalFor(r.time, r.def.medals);
            this.saveResult(r.def.id, r.time, medal);
            const mult = rewardMultiplier(medal);
            this.finish("Parked like a pro!", [`Time ${fmt(r.time)}`, medalLine(medal, r.def.medals)], Math.round(r.def.reward.credits * mult), Math.round(r.def.reward.xp * mult), medal);
            return;
          }
          const next = r.bays[r.bay];
          this.ctx.scene.remove(next);
          disposeObject(next);
          const b = r.def.bays[r.bay];
          const g = createBay(true);
          g.position.set(b.x, 0, b.z);
          g.rotation.y = b.heading;
          this.ctx.scene.add(g);
          r.bays[r.bay] = g;
        }
      }
    }
    this.updateHud();
  }

  private saveResult(id: string, time: number, medal: "gold" | "silver" | "bronze" | null) {
    const save = this.ctx.save();
    const best = save.activityBest[id];
    if (best === undefined || time < best) save.activityBest[id] = Math.round(time * 100) / 100;
    const rank = { gold: 3, silver: 2, bronze: 1 } as const;
    const prev = save.activityMedals[id];
    if (medal && (!prev || rank[medal] > rank[prev])) save.activityMedals[id] = medal;
  }

  private completeRace(r: Extract<Runtime, { kind: "race" }>) {
    const medal = medalFor(r.time, r.def.medals);
    const prevBest = this.ctx.save().activityBest[r.def.id];
    this.saveResult(r.def.id, r.time, medal);
    const lines = [`Time ${fmt(r.time)}`, medalLine(medal, r.def.medals)];
    if (prevBest !== undefined && r.time < prevBest) lines.push(`New personal best! (was ${fmt(prevBest)})`);
    let mult = rewardMultiplier(medal);
    let title = r.def.name + " complete";
    if (r.ghost) {
      const beat = r.time < r.ghost.duration;
      if (beat) {
        this.ctx.save().stats.racesWon++;
        title = `You beat ${r.ghost.name}!`;
        mult *= 1.2;
      } else {
        title = `${r.ghost.name} wins this time`;
        lines.push(`${r.ghost.name}'s time: ${fmt(r.ghost.duration)}`);
      }
    }
    this.finish(title, lines, Math.round(r.def.reward.credits * mult), Math.round(r.def.reward.xp * mult), medal);
  }

  private updateHud() {
    const r = this.runtime;
    if (!r) return;
    if (r.kind === "race") {
      this.ctx.store.set({
        activity: {
          id: r.def.id,
          title: r.def.name,
          detail: r.ghost ? `Rival: ${r.ghost.name}` : `Gold ${fmt(r.def.medals.gold)}`,
          timer: r.time,
          progress: `Checkpoint ${Math.min(r.cp + 1, r.def.checkpoints.length)}/${r.def.checkpoints.length}`,
          countdown: r.countdown > 0 ? Math.ceil(r.countdown) : undefined,
        },
      });
    } else if (r.kind === "delivery" || r.kind === "taxi") {
      const target = r.stage === "pickup" ? r.from : r.to;
      this.ctx.store.set({
        activity: {
          id: r.def.id,
          title: r.kind === "taxi" ? (r.stage === "pickup" ? "Pick up passenger" : "Drive passenger") : "Deliver parcel",
          detail: target.name,
          timer: Math.max(0, r.limit - r.time),
          progress: `${Math.round(Math.hypot(this.ctx.focus().x - target.x, this.ctx.focus().z - target.z))} m`,
        },
      });
    } else if (r.kind === "parking") {
      this.ctx.store.set({
        activity: { id: r.def.id, title: r.def.name, detail: "Stop inside the glowing bay", timer: r.time, progress: `Bay ${r.bay + 1}/${r.def.bays.length}` },
      });
    }
  }

  /** Suggest the nearest activity the player hasn't mastered. */
  suggestion(pos: THREE.Vector3, level: number): { title: string; distance: number; x: number; z: number } | null {
    if (this.runtime) return null;
    const save = this.ctx.save();
    let best: { title: string; distance: number; x: number; z: number } | null = null;
    for (const a of ACTIVITIES) {
      if (a.unlockLevel > level || save.activityMedals[a.id] === "gold") continue;
      const d = Math.hypot(pos.x - a.start.x, pos.z - a.start.z);
      if (!best || d < best.distance) best = { title: a.name, distance: d, x: a.start.x, z: a.start.z };
    }
    return best;
  }

  /** Remaining collectible positions (for the map). */
  tokenPositions() {
    return [...this.tokens.values()].map((t) => t.position);
  }

  dispose() {
    this.cleanup();
    for (const b of this.beacons.values()) {
      this.ctx.scene.remove(b);
      disposeObject(b);
    }
    for (const t of this.tokens.values()) {
      this.ctx.scene.remove(t);
      disposeObject(t);
    }
  }
}

export function fmt(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

function medalLine(medal: "gold" | "silver" | "bronze" | null, m: { gold: number; silver: number; bronze: number }) {
  if (medal === "gold") return "Gold medal!";
  if (medal === "silver") return `Silver — gold needs ${fmt(m.gold)}`;
  if (medal === "bronze") return `Bronze — silver needs ${fmt(m.silver)}`;
  return `No medal — bronze needs ${fmt(m.bronze)}`;
}
