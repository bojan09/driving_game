/**
 * Game orchestrator: owns the renderer, physics world and all systems, runs
 * a fixed-timestep simulation (60 Hz) with interpolated rendering, and
 * exposes a small command API for the React UI.
 */
import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { Store } from "./store";
import { QUALITY, type QualityConfig } from "./quality";
import { Input } from "../input/Input";
import { Environment } from "../world/Environment";
import { buildWorld, type WorldHandles } from "../world/WorldBuilder";
import { terrainHeight } from "../world/mapData";
import { findRoute, nearestNode, regionAt, REGION_NAMES, WATER_LEVEL, COAST_X, type RegionId } from "../world/mapData";
import { POIS, type Poi } from "../world/pois";
import { Signals } from "../traffic/Signals";
import { Traffic } from "../traffic/Traffic";
import { Pedestrians } from "../traffic/Pedestrians";
import { Player } from "../player/Player";
import { CameraRig } from "../camera/CameraRig";
import { Vehicle } from "../vehicles/Vehicle";
import { CarMaterials } from "../vehicles/carModel";
import { getVehicleDef, PAINT_COLORS, REPAINT_PRICE, RIM_PRICE, VEHICLES } from "../vehicles/definitions";
import { gearAndRpm, KMH } from "../vehicles/tuning";
import { ActivityManager } from "../activities/ActivityManager";
import { ACTIVITIES, type ActivityDef, type Vec2 } from "../activities/definitions";
import { createBeacon, animateBeacon, type IconKind } from "../activities/markers";
import { AudioEngine } from "../audio/AudioEngine";
import { levelFromXp, levelUpBonus } from "../progression";
import { newSave, type Appearance, type SaveData, type Settings } from "../save/schema";
import { loadSave, requestPersistence, writeSave } from "../save/storage";
import { clamp } from "../util/math";
import { loadAssets, type GameAssets } from "./assets";
import { Effects } from "../render/Effects";
import { PostFX } from "../render/PostFX";

const STEP = 1 / 60;
const BOOST_DRAIN = 0.28; // per second
const BOOST_REFILL = 0.06;

export interface MapState {
  x: number;
  z: number;
  heading: number;
  route: Vec2[];
  gps: Vec2 | null;
  markers: { x: number; z: number; kind: IconKind; id: string; name: string }[];
  traffic: THREE.Vector3[];
  tokens: THREE.Vector3[];
}

export class Game {
  readonly store = new Store();
  readonly input = new Input();
  readonly audio = new AudioEngine();
  private renderer!: THREE.WebGLRenderer;
  private post!: PostFX;
  private assets!: GameAssets;
  private scene = new THREE.Scene();
  private world!: RAPIER.World;
  private env!: Environment;
  private map!: WorldHandles;
  private signals!: Signals;
  private traffic!: Traffic;
  private fx!: Effects;
  private peds!: Pedestrians;
  private player!: Player;
  private rig!: CameraRig;
  private carMats!: CarMaterials;
  private vehicle: Vehicle | null = null;
  private activities!: ActivityManager;
  private poiBeacons: THREE.Group[] = [];
  private saveData: SaveData = newSave();
  private quality!: QualityConfig;
  private driving = false;
  private frozen = false;
  private boost = 1;
  private boosting = false;
  private accumulator = 0;
  private lastTime = 0;
  private hudTimer = 0;
  private promptTimer = 0;
  private saveTimer = 0;
  private gpsTimer = 0;
  private gps: Vec2 | null = null;
  private userWaypoint: Vec2 | null = null;
  private route: Vec2[] = [];
  private region: RegionId | null = null;
  private renderScale = 1;
  private frameTimes: number[] = [];
  private perfTimer = 0;
  private fps = 60;
  private menuOrbit = 0;
  private running = false;
  private disposed = false;
  private booting = false;
  private tornDown = false;
  private canvas!: HTMLCanvasElement;
  private resizeObserver: ResizeObserver | null = null;
  private onVisibility = () => this.handleVisibility();
  private currentPrompt: { id: string; label: string; run: () => void } | null = null;

  /** Load save, build the world and start rendering the menu backdrop. */
  async boot(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.booting = true;
    try {
      await this.bootInner(canvas);
    } finally {
      this.booting = false;
      if (this.disposed) this.teardown();
    }
  }

  private async bootInner(canvas: HTMLCanvasElement) {
    const step = (progress: number, label: string) => this.store.set({ phase: "loading", loading: { progress, label } });
    step(0.02, "Loading save");
    const existing = await loadSave();
    if (this.disposed) return;
    if (existing) this.saveData = existing;
    this.store.set({ hasSave: !!existing, save: this.saveData });
    this.quality = QUALITY[this.saveData.settings.quality];

    step(0.08, "Starting physics");
    await RAPIER.init();
    if (this.disposed) return;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = STEP;

    step(0.12, "Preparing renderer");
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality.antialias, powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderScale = 1;
    this.applyPixelRatio();

    this.rig = new CameraRig(RAPIER, this.world, 16 / 9);
    this.rig.driveMode = this.saveData.settings.camera;
    this.rig.invertY = this.saveData.settings.invertCameraY;
    this.rig.camera.far = this.quality.viewDistance;
    this.post = new PostFX(this.renderer, this.scene, this.rig.camera);
    this.post.setLevel(this.quality.post);
    this.resize();

    step(0.14, "Loading textures");
    this.assets = await loadAssets(this.quality.anisotropy, (p) => step(0.14 + p * 0.12, "Loading textures"));
    if (this.disposed) return;

    step(0.26, "Painting the sky");
    this.env = new Environment(this.scene, this.renderer, this.assets, { shadows: this.quality.shadows, shadowMapSize: this.quality.shadowMapSize, rainDrops: this.quality.rainDrops }, this.saveData.timeOfDay);

    step(0.25, "Building Solenne Bay");
    await nextFrame();
    if (this.disposed) return;
    this.map = buildWorld(RAPIER, this.world, { anisotropy: this.quality.anisotropy, shadows: this.quality.shadows, propDensity: this.quality.propDensity }, this.assets, (p) =>
      this.store.set({ loading: { progress: 0.25 + p * 0.45, label: "Building Solenne Bay" } }),
    );
    this.scene.add(this.map.group);
    if (this.disposed) return;

    step(0.75, "Filling the streets");
    await nextFrame();
    if (this.disposed) return;
    this.carMats = new CarMaterials(this.quality.physicalPaint);
    this.signals = new Signals(this.map.graph);
    this.scene.add(this.signals.group);
    const pos = this.saveData.position;
    const focus = new THREE.Vector3(pos.x, 0, pos.z);
    this.traffic = new Traffic(RAPIER, this.world, this.map.graph, this.signals, this.carMats, this.quality.traffic, focus);
    this.scene.add(this.traffic.group);
    this.fx = new Effects();
    this.scene.add(this.fx.group);
    this.peds = new Pedestrians(this.map.blocks, this.quality.pedestrians, focus);
    this.scene.add(this.peds.group);

    step(0.85, "Meeting the locals");
    this.player = new Player(RAPIER, this.world, this.saveData.appearance, pos.x, pos.y, pos.z, this.quality.shadows);
    this.player.heading = pos.heading;
    this.scene.add(this.player.model.root);
    this.spawnActiveVehicle();

    for (const poi of POIS) {
      if (poi.kind === "depot" || poi.kind === "school" || poi.kind === "viewpoint") continue; // shown by activity beacons
      const b = createBeacon(poi.kind as IconKind, poi.x, 0.15, poi.z, poi.radius * 0.8);
      this.scene.add(b);
      this.poiBeacons.push(b);
    }
    this.activities = new ActivityManager({
      scene: this.scene,
      store: this.store,
      graph: this.map.graph,
      camera: this.rig.camera,
      carMaterials: this.carMats,
      save: () => this.saveData,
      focus: () => this.focus(),
      vehicle: () => (this.driving ? this.vehicle : null),
      reward: (c, x) => this.reward(c, x),
      setGps: (t) => this.setGps(t),
      freezeVehicle: (f) => (this.frozen = f),
      sound: (n) => this.audio.play(n),
      persist: () => void this.persist(),
    });

    step(0.95, "Warming up engines");
    this.input.attach(canvas);
    this.applySettings(this.saveData.settings);
    // Settle physics so cars rest on their wheels before the first frame.
    for (let i = 0; i < 30; i++) this.world.step();
    this.vehicle?.snapshot();
    this.vehicle?.snapshot();
    this.renderer.compile(this.scene, this.rig.camera);

    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onVisibility);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.store.set({ phase: "menu", loading: { progress: 1, label: "Ready" } });
    void requestPersistence();
    this.running = true;
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- lifecycle

  /** Begin play from the menu. `fresh` starts a new save. */
  async play(fresh: boolean) {
    this.audio.unlock();
    this.audio.play("click");
    if (fresh) {
      const settings = this.saveData.settings;
      this.saveData = newSave();
      this.saveData.settings = settings;
      this.rebuildCollectibles();
      const p = this.saveData.position;
      if (this.driving) this.exitVehicle(true);
      this.player.teleport(p.x, p.y, p.z, p.heading);
      this.player.model.setAppearance(this.saveData.appearance);
      this.spawnActiveVehicle();
      this.env.timeOfDay = this.saveData.timeOfDay;
      await this.persist();
    } else if (this.saveData.position.inVehicle && this.vehicle) {
      this.enterVehicle(true);
    }
    this.rig.snapBehind(this.driving && this.vehicle ? this.vehicle.heading() : this.player.heading);
    this.store.set({ phase: "playing", hasSave: true, save: { ...this.saveData }, panel: "none" });
    if (fresh) {
      this.store.toast({ title: "Welcome to Solenne Bay!", body: "Walk to your car and press the car button (or E) to get in.", kind: "info" }, 7000);
    }
  }

  pause() {
    if (this.store.get().phase !== "playing") return;
    this.store.set({ phase: "paused" });
    void this.persist();
  }

  /** Save and return to the title screen (world keeps rendering behind it). */
  async quitToMenu() {
    this.activities.abort();
    await this.persist();
    this.store.set({ phase: "menu", panel: "none", result: null, hasSave: true });
  }

  resume() {
    this.audio.unlock();
    this.store.set({ phase: "playing", panel: "none" });
  }

  openPanel(panel: ReturnType<Store["get"]>["panel"]) {
    this.audio.unlock();
    this.audio.play("click");
    this.store.set({ panel });
  }

  closePanel() {
    this.store.set({ panel: "none" });
  }

  private handleVisibility() {
    if (document.visibilityState === "hidden") {
      void this.persist();
      this.audio.suspend(true);
      if (this.store.get().phase === "playing") this.store.set({ phase: "paused" });
    } else {
      this.audio.suspend(false);
      this.lastTime = performance.now();
    }
  }

  private resize() {
    if (!this.renderer) return;
    const parent = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.rig.resize(w / h);
    this.post?.setSize(w, h);
  }

  private applyPixelRatio() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.renderer.setPixelRatio(dpr * this.renderScale);
    if (this.canvas) {
      const parent = this.canvas.parentElement ?? this.canvas;
      this.post?.setSize(Math.max(1, parent.clientWidth), Math.max(1, parent.clientHeight));
    }
  }

  // ---------------------------------------------------------------- main loop

  private frame(now: number) {
    if (!this.running || this.disposed) return;
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.25) dt = 0.25; // tab switch / hitch: don't spiral
    this.trackPerformance(dt);
    const phase = this.store.get().phase;
    const simulate = phase === "playing" || phase === "menu";

    if (simulate) {
      if (phase === "playing") this.handleActions();
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= STEP && steps < 4) {
        this.fixedStep(phase === "playing");
        this.accumulator -= STEP;
        steps++;
      }
      if (steps === 4) this.accumulator = 0;
    }
    const alpha = this.accumulator / STEP;
    this.renderFrame(simulate ? dt : 0, alpha, phase);
  }

  private fixedStep(playing: boolean) {
    const intents = this.input.read();
    if (playing) {
      if (this.driving && this.vehicle) {
        const want = intents.boost && this.boost > 0.02 && intents.throttle > 0.1;
        this.boosting = want;
        this.boost = clamp(this.boost + (want ? -BOOST_DRAIN : BOOST_REFILL) * STEP, 0, 1);
        this.vehicle.physics.input = this.frozen
          ? { throttle: 0, brake: 0, steer: intents.steer, handbrake: true, boost: false }
          : { throttle: intents.throttle, brake: intents.brake, steer: intents.steer, handbrake: intents.handbrake, boost: want };
        this.rig.addLook(intents.lookX, intents.lookY);
      } else {
        this.boosting = false;
        this.boost = clamp(this.boost + BOOST_REFILL * STEP, 0, 1);
        if (this.vehicle) this.vehicle.physics.input = { throttle: 0, brake: 0, steer: 0, handbrake: true, boost: false };
        // Camera-relative movement.
        const fx = -Math.sin(this.rig.yaw);
        const fz = -Math.cos(this.rig.yaw);
        const rx = -fz;
        const rz = fx;
        const mx = fx * intents.moveY + rx * intents.moveX;
        const mz = fz * intents.moveY + rz * intents.moveX;
        this.player.step(STEP, mx, mz, intents.sprint, intents.jump);
        this.rig.addLook(intents.lookX, intents.lookY);
      }
    }
    if (this.vehicle) {
      const st = this.vehicle.physics.state();
      const region = regionAt(st.x, st.z);
      const offroad = region === "offroad" || region === "hills";
      const sand = region === "beach";
      this.vehicle.physics.surfaceGrip = offroad ? this.vehicle.def.offroadGrip : sand ? 0.7 : 1;
      if ((offroad || sand) && st.speed > 3) this.vehicle.dirt = Math.min(1, this.vehicle.dirt + st.speed * 0.00004);
      this.vehicle.physics.step(STEP);
    }
    const focus = this.focus();
    const obstacles: { x: number; z: number }[] = [];
    if (this.vehicle) obstacles.push({ x: this.vehicle.physics.state().x, z: this.vehicle.physics.state().z });
    if (!this.driving) obstacles.push({ x: this.player.position.x, z: this.player.position.z });
    this.traffic.step(STEP, focus, obstacles);
    this.signals.update(STEP);
    this.world.step();
    this.vehicle?.snapshot();

    // Car in the sea? Tow it back to the boardwalk (kid-friendly, no "wasted").
    if (this.vehicle) {
      const s = this.vehicle.physics.state();
      if (s.y < WATER_LEVEL - 0.6 || s.y < -30) {
        const z = clamp(s.z, -460, 460);
        this.vehicle.teleport(COAST_X - 6, 0.2, z, Math.PI);
        if (playing) this.store.toast({ title: "Splash! Towed back to the boardwalk", kind: "info" });
      }
    }
  }

  private renderFrame(dt: number, alpha: number, phase: string) {
    const playing = phase === "playing";
    const focus = this.focus();
    this.env.update(dt, focus);
    this.map.update(dt, this.env.nightFactor, this.env.wetness);
    if (this.vehicle) {
      this.vehicle.lightsOn = Math.min(1, Math.max(0, (this.env.nightFactor - 0.25) / 0.4) + this.env.wetness * 0.5);
      this.vehicle.render(alpha, dt, this.driving);
      const vp = this.vehicle.position;
      const reg = regionAt(vp.x, vp.z);
      const surface = reg === "offroad" || reg === "hills" ? "dirt" : reg === "beach" ? "sand" : "road";
      this.vehicle.effects(this.fx, dt, this.driving, surface, this.env.wetness);
    }
    this.fx.update(dt, 1 - this.env.nightFactor * 0.8);
    if (!this.driving) this.player.render(alpha, dt);
    this.traffic.render(alpha, this.rig.camera.position);
    const cars = this.traffic.positions().map((p) => ({ x: p.x, z: p.z, speed: 8 }));
    if (this.vehicle) {
      const s = this.vehicle.physics.state();
      cars.push({ x: s.x, z: s.z, speed: s.speed });
    }
    this.peds.update(dt, focus, cars);
    for (const b of this.poiBeacons) animateBeacon(b, performance.now() / 1000);
    if (playing) this.activities.update(dt);

    // Camera.
    if (phase === "menu") {
      this.menuOrbit += dt * 0.04;
      const cx = 250;
      const cz = -40;
      this.rig.camera.position.set(cx + Math.cos(this.menuOrbit) * 120, 38, cz + Math.sin(this.menuOrbit) * 120);
      this.rig.camera.lookAt(60, 30, -160);
    } else if (this.driving && this.vehicle) {
      const s = this.vehicle.physics.state();
      this.rig.updateDrive(dt, this.vehicle.root, this.vehicle.heading(), s.speed, this.boosting, this.vehicle.eye, this.vehicle.physics.body);
    } else if (dt > 0) {
      this.rig.updateFoot(dt, this.player.model.root.position, this.player.collider);
    }

    if (this.camOverride) {
      // Debug/screenshot camera, relative to the current focus (car or player).
      const f = this.focus();
      const o = this.camOverride;
      this.rig.camera.position.set(f.x + o[0], f.y + o[1], f.z + o[2]);
      this.rig.camera.lookAt(f.x + o[3], f.y + o[4], f.z + o[5]);
    }
    this.post.setNight(this.env.nightFactor);
    this.post.render(dt);

    if (playing) {
      this.promptTimer -= dt;
      if (this.promptTimer <= 0) {
        this.promptTimer = 0.2;
        this.updatePrompt();
      }
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.hudTimer = 0.1;
        this.updateHud();
      }
      this.gpsTimer -= dt;
      if (this.gpsTimer <= 0) {
        this.gpsTimer = 1;
        this.updateRoute();
      }
      this.saveTimer += dt;
      this.saveData.stats.playSeconds += dt;
      if (this.saveTimer > 20) {
        this.saveTimer = 0;
        void this.persist();
      }
    }
    this.updateAudio(playing);
  }

  private trackPerformance(dt: number) {
    if (dt <= 0) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 60) this.frameTimes.shift();
    this.perfTimer += dt;
    if (this.perfTimer < 1) return;
    this.perfTimer = 0;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.fps = Math.round(1 / avg);
    if (!this.saveData.settings.adaptiveResolution || this.store.get().phase !== "playing") return;
    // Adaptive resolution: hold ~30+ fps on phones, scale back up when there is headroom.
    if (avg > 1 / 28 && this.renderScale > this.quality.minRenderScale) {
      this.renderScale = Math.max(this.quality.minRenderScale, this.renderScale - 0.1);
      this.applyPixelRatio();
    } else if (avg < 1 / 50 && this.renderScale < 1) {
      this.renderScale = Math.min(1, this.renderScale + 0.05);
      this.applyPixelRatio();
    }
  }

  // ---------------------------------------------------------------- gameplay

  focus(): THREE.Vector3 {
    if (this.driving && this.vehicle) return this.vehicle.root.position;
    return this.player.position;
  }

  private spawnActiveVehicle() {
    if (this.vehicle) {
      if (this.driving) this.exitVehicle(true);
      this.vehicle.dispose(this.scene);
      this.vehicle = null;
    }
    const owned = this.saveData.garage.find((g) => g.uid === this.saveData.activeVehicle) ?? this.saveData.garage[0];
    const p = this.saveData.position;
    // Park beside the player, facing the same way.
    const side = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading)).multiplyScalar(3.5);
    this.vehicle = new Vehicle(RAPIER, this.world, this.carMats, owned, p.x + side.x, Math.max(0.15, p.y), p.z + side.z, p.heading, this.quality.shadows);
    this.scene.add(this.vehicle.root);
  }

  /** Bring the active vehicle to the player (garage "valet" delivery). */
  private deliverVehicleToPlayer() {
    const owned = this.saveData.garage.find((g) => g.uid === this.saveData.activeVehicle)!;
    if (this.vehicle) this.vehicle.dispose(this.scene);
    const pp = this.player.position;
    const h = this.player.heading;
    const side = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h)).multiplyScalar(3.5);
    this.vehicle = new Vehicle(RAPIER, this.world, this.carMats, owned, pp.x + side.x, pp.y + 0.3, pp.z + side.z, h, this.quality.shadows);
    this.scene.add(this.vehicle.root);
  }

  private enterVehicle(silent = false) {
    if (!this.vehicle) return;
    this.driving = true;
    this.player.setActive(false);
    this.rig.snapBehind(this.vehicle.heading());
    this.boost = Math.max(this.boost, 0.5);
    if (!silent) this.audio.play("door");
    this.store.set({ mode: "drive", vehicleName: `${this.vehicle.def.brand} ${this.vehicle.def.model}` });
  }

  private exitVehicle(force = false) {
    if (!this.vehicle || !this.driving) return;
    const s = this.vehicle.physics.state();
    if (!force && s.speed > 4) {
      this.store.toast({ title: "Slow down to get out", kind: "info" });
      return;
    }
    if (this.activities.active && !force) this.activities.abort("Activity cancelled — you left the vehicle");
    this.vehicle.physics.park();
    const h = this.vehicle.heading();
    // Driver's door is on the car's left (+x in local frame).
    const left = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h));
    const p = this.vehicle.root.position.clone().addScaledVector(left, this.vehicle.def.body.width / 2 + 0.9);
    this.player.teleport(p.x, Math.max(p.y - this.vehicle.physics.rideHeight, 0.2), p.z, h);
    this.player.setActive(true);
    this.driving = false;
    this.rig.snapBehind(h);
    if (!force) this.audio.play("door");
    this.store.set({ mode: "foot" });
  }

  private handleActions() {
    for (const a of this.input.consumeActions()) {
      if (a === "interact") this.interact();
      else if (a === "camera" && this.driving) {
        const mode = this.rig.cycleDriveMode();
        this.saveData.settings.camera = mode;
      } else if (a === "menu") this.pause();
      else if (a === "reset" && this.driving && this.vehicle) this.vehicle.physics.resetUpright(1.5);
      else if (a === "map") this.openPanel("map");
    }
  }

  interact() {
    this.audio.unlock();
    if (this.currentPrompt) this.currentPrompt.run();
  }

  private updatePrompt() {
    const pos = this.focus();
    let prompt: Game["currentPrompt"] = null;
    const activity = this.activities.nearbyStart(pos);
    const level = levelFromXp(this.saveData.xp);
    if (activity && (this.driving || !this.activities.requiresVehicle(activity))) {
      prompt = {
        id: `act:${activity.id}`,
        label: activity.unlockLevel > level ? `${activity.name} (Lv ${activity.unlockLevel})` : activity.kind === "photo" ? `Take photo` : `Start ${activity.name}`,
        run: () => this.startActivity(activity),
      };
    }
    if (!prompt) {
      const poi = POIS.find((p) => Math.hypot(pos.x - p.x, pos.z - p.z) < p.radius);
      if (poi) prompt = this.poiPrompt(poi);
    }
    if (!prompt && this.driving) {
      prompt = { id: "exit", label: "Get out", run: () => this.exitVehicle() };
    }
    if (!prompt && !this.driving && this.vehicle) {
      const d = this.vehicle.root.position.distanceTo(this.player.position);
      if (d < 4.2) prompt = { id: "enter", label: `Drive ${this.vehicle.def.model}`, run: () => this.enterVehicle() };
      else if (activity && this.activities.requiresVehicle(activity)) prompt = null;
    }
    if (!prompt && !this.driving && activity) {
      prompt = { id: "need-car", label: "Bring a vehicle to start", run: () => this.store.toast({ title: "This activity needs a vehicle", body: "Use the Garage to deliver your car.", kind: "info" }) };
    }
    this.currentPrompt = prompt;
    const cur = this.store.get().prompt;
    if ((cur?.id ?? null) !== (prompt?.id ?? null) || cur?.label !== prompt?.label) {
      this.store.set({ prompt: prompt ? { id: prompt.id, label: prompt.label } : null });
    }
  }

  private poiPrompt(poi: Poi): Game["currentPrompt"] {
    switch (poi.kind) {
      case "garage":
        return { id: `poi:${poi.id}`, label: "Open garage", run: () => this.openPanel("garage") };
      case "dealership":
        return { id: `poi:${poi.id}`, label: "Browse dealership", run: () => this.openPanel("garage") };
      case "fuel":
        return {
          id: `poi:${poi.id}`,
          label: this.driving ? "Car wash (free)" : "Palm Fuel & Wash",
          run: () => {
            if (this.vehicle && this.driving) {
              this.vehicle.dirt = 0;
              this.audio.play("success");
              this.store.toast({ title: "Sparkling clean!", kind: "info" });
            } else this.store.toast({ title: "Drive in for a free car wash", kind: "info" });
          },
        };
      default:
        return null;
    }
  }

  startActivity(a: ActivityDef) {
    const err = this.activities.start(a, levelFromXp(this.saveData.xp));
    if (err) this.store.toast({ title: err, kind: "info" });
  }

  abortActivity() {
    this.activities.abort();
  }

  dismissResult() {
    this.store.set({ result: null });
  }

  private reward(credits: number, xp: number, silent = false) {
    const before = levelFromXp(this.saveData.xp);
    this.saveData.credits += credits;
    this.saveData.xp += xp;
    const after = levelFromXp(this.saveData.xp);
    if (after > before) {
      let bonus = 0;
      for (let l = before + 1; l <= after; l++) bonus += levelUpBonus(l);
      this.saveData.credits += bonus;
      this.audio.play("levelup");
      const unlocks = VEHICLES.filter((v) => v.unlockLevel === after).map((v) => `${v.brand} ${v.model}`);
      const acts = ACTIVITIES.filter((a) => a.unlockLevel === after).map((a) => a.name);
      this.store.toast({ title: `Level ${after}!`, body: [`+${bonus.toLocaleString()} credits`, ...unlocks.map((u) => `Unlocked: ${u}`), ...acts.map((u) => `New activity: ${u}`)].join(" · "), kind: "level" }, 6000);
    } else if (!silent && (credits > 0 || xp > 0)) {
      this.store.toast({ title: `+${credits.toLocaleString()} credits`, body: `+${xp} XP`, kind: "reward" }, 2500);
    }
    this.store.set({ save: { ...this.saveData } });
  }

  private updateHud() {
    const st = this.store;
    const pos = this.focus();
    const region = regionAt(pos.x, pos.z);
    if (region !== this.region) {
      this.region = region;
      if (!this.saveData.discoveredRegions.includes(region)) {
        this.saveData.discoveredRegions.push(region);
        this.store.toast({ title: `Discovered: ${REGION_NAMES[region]}`, body: "+300 XP", kind: "discover" }, 4000);
        this.reward(0, 300, true);
      }
    }
    let speedKmh = 0;
    let gear = 0;
    let rpm = 0;
    if (this.driving && this.vehicle) {
      const s = this.vehicle.physics.state();
      speedKmh = Math.round(Math.abs(s.forwardSpeed) * KMH);
      const g = gearAndRpm(this.vehicle.def, s.forwardSpeed);
      gear = g.gear;
      rpm = g.rpm;
      this.saveData.stats.distanceKm += (s.speed * 0.1) / 1000;
    }
    const level = levelFromXp(this.saveData.xp);
    const hint = this.activities.suggestion(pos, level);
    st.set({
      speedKmh,
      gear,
      rpm,
      boost: this.boost,
      region: REGION_NAMES[region],
      clock: this.env.clockString(),
      weather: this.env.weather,
      fps: this.fps,
      renderScale: this.renderScale,
      hint: hint ? { title: hint.title, distance: Math.round(hint.distance) } : null,
    });
  }

  private updateAudio(playing: boolean) {
    if (!this.vehicle) return;
    const s = this.vehicle.physics.state();
    const g = gearAndRpm(this.vehicle.def, s.forwardSpeed);
    const slip = this.vehicle.physics.input.handbrake && s.speed > 5 ? 8 : Math.abs(this.lateralSpeed()) * 1.2;
    const pos = this.focus();
    const coast = clamp(1 - Math.abs(pos.x - 380) / 160, 0, 1);
    const region = regionAt(pos.x, pos.z);
    const city = region === "downtown" || region === "industrial" ? 1 : region === "suburbs" || region === "waterfront" ? 0.5 : 0;
    this.audio.update({
      driving: playing && this.driving,
      rpm: g.rpm,
      throttle: this.vehicle.physics.input.throttle,
      speed: this.driving ? s.speed : 0,
      slip,
      coast: playing ? coast : 0,
      city: playing ? city : 0,
      boost: this.boosting,
    });
  }

  private lateralSpeed() {
    if (!this.vehicle) return 0;
    const v = this.vehicle.physics.body.linvel();
    const h = this.vehicle.heading();
    return v.x * Math.cos(h) - v.z * Math.sin(h);
  }

  // ---------------------------------------------------------------- GPS & map

  private setGps(target: Vec2 | null) {
    const changed = (target?.x ?? NaN) !== (this.gps?.x ?? NaN) || (target?.z ?? NaN) !== (this.gps?.z ?? NaN);
    this.gps = target ?? this.userWaypoint;
    if (changed) this.updateRoute();
  }

  setWaypoint(target: Vec2 | null) {
    this.userWaypoint = target;
    if (!this.activities.active) this.setGps(target);
    this.audio.play("click");
  }

  private updateRoute() {
    if (!this.gps) {
      this.route = [];
      return;
    }
    const pos = this.focus();
    const g = this.map.graph;
    const a = nearestNode(g, pos.x, pos.z);
    const b = nearestNode(g, this.gps.x, this.gps.z);
    const direct = Math.hypot(pos.x - this.gps.x, pos.z - this.gps.z);
    if (direct < 120 || regionAt(this.gps.x, this.gps.z) === "offroad" || regionAt(this.gps.x, this.gps.z) === "hills") {
      this.route = [{ x: pos.x, z: pos.z }, this.gps];
      return;
    }
    const nodes = findRoute(g, a, b).map((id) => ({ x: g.nodes[id].x, z: g.nodes[id].z }));
    this.route = [{ x: pos.x, z: pos.z }, ...nodes, this.gps];
    if (this.userWaypoint && !this.activities.active && direct < 15) {
      this.userWaypoint = null;
      this.gps = null;
      this.route = [];
      this.store.toast({ title: "You have arrived", kind: "info" });
    }
  }

  mapState(): MapState {
    const pos = this.focus();
    const heading = this.driving && this.vehicle ? this.vehicle.heading() : this.player.heading;
    const markers: MapState["markers"] = [];
    for (const a of ACTIVITIES) {
      markers.push({ x: a.start.x, z: a.start.z, id: a.id, name: a.name, kind: a.kind === "race" ? (a.style === "street" ? "race" : a.style === "offroad" ? "offroad" : "trial") : a.kind });
    }
    for (const p of POIS) {
      if (p.kind === "depot" || p.kind === "school" || p.kind === "viewpoint") continue;
      markers.push({ x: p.x, z: p.z, id: p.id, name: p.name, kind: p.kind });
    }
    return { x: pos.x, z: pos.z, heading, route: this.route, gps: this.gps, markers, traffic: this.traffic.positions(), tokens: this.activities.tokenPositions() };
  }

  get graph() {
    return this.map.graph;
  }

  // ---------------------------------------------------------------- garage & character

  switchVehicle(uid: string) {
    if (!this.saveData.garage.some((g) => g.uid === uid)) return;
    if (this.activities.active) {
      this.store.toast({ title: "Finish your activity first", kind: "info" });
      return;
    }
    const wasDriving = this.driving;
    if (wasDriving) this.exitVehicle(true);
    this.saveData.activeVehicle = uid;
    this.deliverVehicleToPlayer();
    if (wasDriving) this.enterVehicle(true);
    this.audio.play("door");
    this.store.toast({ title: `${this.vehicle!.def.brand} ${this.vehicle!.def.model} delivered`, kind: "info" });
    this.store.set({ save: { ...this.saveData } });
    void this.persist();
  }

  buyVehicle(defId: string): string | null {
    const def = getVehicleDef(defId);
    const level = levelFromXp(this.saveData.xp);
    if (level < def.unlockLevel) return `Requires level ${def.unlockLevel}`;
    if (this.saveData.credits < def.price) return "Not enough credits";
    if (this.saveData.garage.some((g) => g.defId === defId)) return "Already owned";
    this.saveData.credits -= def.price;
    const uid = `v${Date.now().toString(36)}`;
    this.saveData.garage.push({ uid, defId, paint: def.paint, rims: "#c9ccd1" });
    this.audio.play("buy");
    this.store.toast({ title: `You bought the ${def.brand} ${def.model}!`, kind: "reward" });
    this.store.set({ save: { ...this.saveData } });
    this.switchVehicle(uid);
    return null;
  }

  paintVehicle(uid: string, hex: string): string | null {
    const owned = this.saveData.garage.find((g) => g.uid === uid);
    if (!owned) return "Unknown vehicle";
    if (!PAINT_COLORS.some((p) => p.hex === hex)) return "Unknown colour";
    if (owned.paint === hex) return null;
    if (this.saveData.credits < REPAINT_PRICE) return "Not enough credits";
    this.saveData.credits -= REPAINT_PRICE;
    owned.paint = hex;
    if (this.vehicle?.owned.uid === uid) this.vehicle.setPaint(hex);
    this.audio.play("buy");
    this.store.set({ save: { ...this.saveData } });
    void this.persist();
    return null;
  }

  rimVehicle(uid: string, hex: string): string | null {
    const owned = this.saveData.garage.find((g) => g.uid === uid);
    if (!owned) return "Unknown vehicle";
    if (owned.rims === hex) return null;
    if (this.saveData.credits < RIM_PRICE) return "Not enough credits";
    this.saveData.credits -= RIM_PRICE;
    owned.rims = hex;
    if (this.vehicle?.owned.uid === uid) this.vehicle.setRims(hex);
    this.audio.play("buy");
    this.store.set({ save: { ...this.saveData } });
    void this.persist();
    return null;
  }

  setAppearance(a: Appearance, name: string) {
    this.saveData.appearance = { ...a };
    this.saveData.playerName = name.slice(0, 20) || "Driver";
    this.player.model.setAppearance(a);
    this.store.set({ save: { ...this.saveData } });
    void this.persist();
  }

  // ---------------------------------------------------------------- settings & saving

  applySettings(s: Settings) {
    const prevQuality = this.saveData.settings.quality;
    this.saveData.settings = { ...s };
    this.rig.driveMode = s.camera;
    this.rig.invertY = s.invertCameraY;
    this.input.tiltSteering = s.steering === "tilt";
    this.audio.setVolumes(s.masterVolume, s.musicVolume);
    if (prevQuality !== s.quality || this.quality !== QUALITY[s.quality]) {
      // Live-applicable parts of a quality change; densities apply on next launch.
      this.quality = QUALITY[s.quality];
      this.renderer.shadowMap.enabled = this.quality.shadows;
      this.post.setLevel(this.quality.post);
      this.env.setShadows(this.quality.shadows, this.quality.shadowMapSize);
      this.rig.camera.far = this.quality.viewDistance;
      this.rig.camera.updateProjectionMatrix();
      this.renderScale = 1;
      this.applyPixelRatio();
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
      });
    }
    if (!s.adaptiveResolution && this.renderScale !== 1) {
      this.renderScale = 1;
      this.applyPixelRatio();
    }
    this.store.set({ save: { ...this.saveData } });
  }

  async enableTilt() {
    return this.input.enableTilt();
  }

  async persist() {
    if (!this.player) return;
    const inVehicle = this.driving && !!this.vehicle;
    const p = inVehicle ? this.vehicle!.root.position : this.player.position;
    this.saveData.position = {
      x: p.x,
      y: Math.max(0.15, inVehicle ? p.y - this.vehicle!.physics.rideHeight : p.y),
      z: p.z,
      heading: inVehicle ? this.vehicle!.heading() : this.player.heading,
      inVehicle,
    };
    this.saveData.timeOfDay = this.env.timeOfDay;
    await writeSave(this.saveData);
  }

  /** Replace the current save (import). */
  async loadSaveData(data: SaveData) {
    this.saveData = data;
    this.rebuildCollectibles();
    if (this.driving) this.exitVehicle(true);
    const p = data.position;
    this.player.teleport(p.x, p.y, p.z, p.heading);
    this.player.model.setAppearance(data.appearance);
    this.spawnActiveVehicle();
    this.applySettings(data.settings);
    await this.persist();
    this.store.set({ save: { ...this.saveData }, hasSave: true });
  }

  private rebuildCollectibles() {
    if (!this.activities) return;
    this.activities.dispose();
    this.activities = new ActivityManager({
      scene: this.scene,
      store: this.store,
      graph: this.map.graph,
      camera: this.rig.camera,
      carMaterials: this.carMats,
      save: () => this.saveData,
      focus: () => this.focus(),
      vehicle: () => (this.driving ? this.vehicle : null),
      reward: (c, x) => this.reward(c, x),
      setGps: (t) => this.setGps(t),
      freezeVehicle: (f) => (this.frozen = f),
      sound: (n) => this.audio.play(n),
      persist: () => void this.persist(),
    });
  }

  get saveSnapshot() {
    return this.saveData;
  }

  /** Debug/testing hook: teleport and time controls (used by smoke tests). */
  private camOverride: [number, number, number, number, number, number] | null = null;

  debug = {
    setTime: (h: number) => {
      this.env.timeOfDay = h;
    },
    setWeather: (w: "clear" | "cloudy" | "rain" | "fog", instant = false) => {
      this.env.setWeather(w);
      if (instant) this.env.update(0, this.focus(), true);
    },
    enter: () => this.enterVehicle(),
    /** Move the player's car (debug/screenshots). */
    teleport: (x: number, z: number, heading: number) => this.vehicle?.teleport(x, terrainHeight(x, z) + 1, z, heading),
    /** Launch the player's car forward at `mps` (headless tests run at a few fps). */
    setSpeed: (mps: number) => {
      const v = this.vehicle;
      if (!v) return;
      const f = new THREE.Vector3(0, 0, 1).applyQuaternion(v.root.quaternion);
      v.physics.body.setLinvel({ x: f.x * mps, y: 0, z: f.z * mps }, true);
    },
    fxDebug: () => this.fx,
    state: () => ({ fx: this.fx.particles.count, driving: this.driving, pos: this.focus().toArray(), speed: this.vehicle?.physics.state().speed ?? 0, fps: this.fps }),
    /** Pin the camera at an offset from the focus (null to release). */
    orbit: (o: [number, number, number, number, number, number] | null) => {
      this.camOverride = o;
    },
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    void this.persist();
    // Mid-boot: bootInner returns at its next checkpoint and boot() tears down.
    if (!this.booting) this.teardown();
  }

  private teardown() {
    if (this.tornDown) return;
    this.tornDown = true;
    this.renderer?.setAnimationLoop(null);
    this.post?.dispose();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onVisibility);
    this.resizeObserver?.disconnect();
    this.input.dispose();
    this.audio.dispose();
    this.activities?.dispose();
    this.traffic?.dispose();
    this.peds?.dispose();
    this.signals?.dispose();
    this.player?.dispose();
    this.vehicle?.dispose(this.scene);
    this.carMats?.dispose();
    this.env?.dispose();
    this.map?.dispose();
    this.fx?.dispose();
    this.assets?.dispose();
    this.renderer?.dispose();
    this.world?.free();
  }
}

function nextFrame() {
  return new Promise<void>((r) => requestAnimationFrame(() => r()));
}
