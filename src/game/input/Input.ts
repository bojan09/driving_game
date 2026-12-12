/**
 * Input intent layer. Gameplay reads intents only (move, steer, throttle...),
 * never devices. Keyboard, gamepad, on-screen touch controls and device tilt
 * all write into the same structure.
 */
import { clamp } from "../util/math";

export interface Intents {
  moveX: number; // -1..1 strafe (on foot)
  moveY: number; // -1..1 forward (on foot)
  sprint: boolean;
  jump: boolean;
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  boost: boolean;
  lookX: number; // accumulated camera delta (pixels), consumed each frame
  lookY: number;
}

type Action = "interact" | "camera" | "menu" | "reset" | "map";

export class Input {
  /** Touch UI writes here directly (no React re-renders on the hot path). */
  readonly touch = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    jump: false,
    left: false,
    right: false,
    throttle: false,
    brake: false,
    handbrake: false,
    boost: false,
  };
  tiltSteering = false;
  private tilt = 0;
  private keys = new Set<string>();
  private look = { x: 0, y: 0 };
  private actionQueue: Action[] = [];
  private gpPrev: boolean[] = [];
  private disposers: (() => void)[] = [];
  lastDevice: "keyboard" | "touch" | "gamepad" = "keyboard";

  /** Called by on-screen buttons. */
  setTouch(key: "left" | "right" | "throttle" | "brake" | "handbrake" | "boost" | "jump" | "sprint", down: boolean) {
    this.touch[key] = down;
    if (down) this.lastDevice = "touch";
  }

  /** Called by the on-screen joystick; values in [-1, 1], +y = forward. */
  setMove(x: number, y: number) {
    this.touch.moveX = x;
    this.touch.moveY = y;
    if (x || y) this.lastDevice = "touch";
  }

  attach(target: HTMLElement) {
    const kd = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      this.lastDevice = "keyboard";
      if (!this.keys.has(e.code)) {
        if (e.code === "KeyE" || e.code === "KeyF" || e.code === "Enter") this.actionQueue.push("interact");
        if (e.code === "KeyC" || e.code === "KeyV") this.actionQueue.push("camera");
        if (e.code === "Escape" || e.code === "KeyP") this.actionQueue.push("menu");
        if (e.code === "KeyR") this.actionQueue.push("reset");
        if (e.code === "KeyM") this.actionQueue.push("map");
      }
      this.keys.add(e.code);
      if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
    };
    const ku = (e: KeyboardEvent) => this.keys.delete(e.code);
    const blur = () => this.keys.clear();

    // Camera drag: mouse or any touch that starts on the canvas itself.
    let dragId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    const pd = (e: PointerEvent) => {
      if (dragId !== null) return;
      dragId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      if (e.pointerType === "touch") this.lastDevice = "touch";
    };
    const pm = (e: PointerEvent) => {
      if (e.pointerId !== dragId) return;
      this.look.x += e.clientX - lastX;
      this.look.y += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const pu = (e: PointerEvent) => {
      if (e.pointerId === dragId) dragId = null;
    };
    const orient = (e: DeviceOrientationEvent) => {
      // Landscape: device "beta" becomes the steering axis. Sign depends on rotation direction.
      const angle = (screen.orientation?.angle ?? 0) === 270 || (screen.orientation?.angle ?? 0) === -90 ? -1 : 1;
      if (e.beta == null) return;
      this.tilt = clamp((e.beta / 28) * angle, -1, 1);
    };

    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", blur);
    target.addEventListener("pointerdown", pd);
    window.addEventListener("pointermove", pm);
    window.addEventListener("pointerup", pu);
    window.addEventListener("pointercancel", pu);
    window.addEventListener("deviceorientation", orient);
    this.disposers.push(() => {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", blur);
      target.removeEventListener("pointerdown", pd);
      window.removeEventListener("pointermove", pm);
      window.removeEventListener("pointerup", pu);
      window.removeEventListener("pointercancel", pu);
      window.removeEventListener("deviceorientation", orient);
    });
  }

  /** iOS requires an explicit permission prompt from a user gesture. */
  async enableTilt(): Promise<boolean> {
    const DOE = (globalThis as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } })
      .DeviceOrientationEvent;
    try {
      if (DOE?.requestPermission) {
        const res = await DOE.requestPermission();
        if (res !== "granted") return false;
      }
      this.tiltSteering = true;
      return true;
    } catch {
      return false;
    }
  }

  push(action: Action) {
    this.actionQueue.push(action);
  }

  /** Returns and clears queued one-shot actions. */
  consumeActions(): Action[] {
    this.pollGamepadButtons();
    const a = this.actionQueue;
    this.actionQueue = [];
    return a;
  }

  private gamepad(): Gamepad | null {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
    for (const gp of navigator.getGamepads()) if (gp && gp.connected) return gp;
    return null;
  }

  private pollGamepadButtons() {
    const gp = this.gamepad();
    if (!gp) return;
    const pressed = gp.buttons.map((b) => b.pressed);
    const edge = (i: number) => pressed[i] && !this.gpPrev[i];
    if (edge(3) || edge(2)) this.actionQueue.push("interact"); // Y / X
    if (edge(5)) this.actionQueue.push("camera"); // RB
    if (edge(9)) this.actionQueue.push("menu"); // Start
    if (edge(8)) this.actionQueue.push("map"); // Select
    if (pressed.some(Boolean)) this.lastDevice = "gamepad";
    this.gpPrev = pressed;
  }

  read(): Intents {
    const k = this.keys;
    const t = this.touch;
    const gp = this.gamepad();
    const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);

    let moveX = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    let moveY = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    moveX += t.moveX;
    moveY += t.moveY;
    let steer = moveX;
    if (t.left || t.right) steer = (t.right ? 1 : 0) - (t.left ? 1 : 0);
    if (this.tiltSteering && !k.size) steer = this.tilt;
    let throttle = k.has("KeyW") || k.has("ArrowUp") || t.throttle ? 1 : 0;
    let brake = k.has("KeyS") || k.has("ArrowDown") || t.brake ? 1 : 0;
    let lookX = this.look.x;
    let lookY = this.look.y;

    if (gp) {
      const lx = dz(gp.axes[0] ?? 0);
      const ly = dz(gp.axes[1] ?? 0);
      moveX += lx;
      moveY -= ly;
      steer += lx;
      throttle = Math.max(throttle, gp.buttons[7]?.value ?? 0);
      brake = Math.max(brake, gp.buttons[6]?.value ?? 0);
      lookX += dz(gp.axes[2] ?? 0) * 12;
      lookY += dz(gp.axes[3] ?? 0) * 8;
    }
    this.look.x = 0;
    this.look.y = 0;

    return {
      moveX: clamp(moveX, -1, 1),
      moveY: clamp(moveY, -1, 1),
      sprint: k.has("ShiftLeft") || k.has("ShiftRight") || t.sprint || !!gp?.buttons[10]?.pressed || !!gp?.buttons[1]?.pressed,
      jump: k.has("Space") || t.jump || !!gp?.buttons[0]?.pressed,
      throttle: clamp(throttle, 0, 1),
      brake: clamp(brake, 0, 1),
      steer: clamp(steer, -1, 1),
      handbrake: k.has("Space") || t.handbrake || !!gp?.buttons[0]?.pressed,
      boost: k.has("ShiftLeft") || k.has("ShiftRight") || t.boost || !!gp?.buttons[1]?.pressed,
      lookX,
      lookY,
    };
  }

  dispose() {
    for (const d of this.disposers) d();
    this.disposers = [];
  }
}
