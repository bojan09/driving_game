/**
 * Driving effects: billboard particles (tyre smoke, dust, rain spray, exhaust)
 * and skid marks. Textures are SVG files (public/assets/fx) rasterised into
 * canvases once at start-up. Each system is a single draw call.
 */
import * as THREE from "three";
import { ASSET_BASE } from "../core/assets";

/** Load an SVG file into a CanvasTexture (drawn when the image arrives). */
export function svgTexture(url: string, w: number, h: number, repeat = false) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const img = new Image(w, h);
  img.onload = () => {
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    tex.needsUpdate = true;
  };
  img.src = url;
  return tex;
}

export type ParticleKind = "smoke" | "dust" | "sand" | "spray" | "exhaust";

interface Spec {
  color: [number, number, number];
  life: [number, number];
  size: [number, number]; // start, end (metres)
  alpha: number;
  rise: number; // upward acceleration (buoyancy), m/s²
  drag: number;
}

const SPECS: Record<ParticleKind, Spec> = {
  smoke: { color: [0.86, 0.86, 0.87], life: [1.8, 3.2], size: [0.6, 3.6], alpha: 0.55, rise: 0.5, drag: 1.6 },
  dust: { color: [0.62, 0.52, 0.38], life: [1.4, 2.6], size: [0.6, 3.2], alpha: 0.5, rise: 0.15, drag: 1.4 },
  sand: { color: [0.83, 0.74, 0.56], life: [0.8, 1.5], size: [0.4, 1.8], alpha: 0.45, rise: -1.5, drag: 1.2 },
  spray: { color: [0.8, 0.84, 0.88], life: [0.5, 1.0], size: [0.4, 2.0], alpha: 0.32, rise: -0.6, drag: 2.5 },
  exhaust: { color: [0.62, 0.63, 0.65], life: [0.6, 1.1], size: [0.12, 0.7], alpha: 0.16, rise: 0.35, drag: 2.2 },
};

const MAX = 600;

export class Particles {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private kind: ParticleKind[] = new Array(MAX).fill("smoke");
  private seedRot = new Float32Array(MAX);
  private aPos: THREE.InstancedBufferAttribute;
  private aSize: THREE.InstancedBufferAttribute;
  private aAlpha: THREE.InstancedBufferAttribute;
  private aRot: THREE.InstancedBufferAttribute;
  private aColor: THREE.InstancedBufferAttribute;
  private next = 0;
  private live = 0;
  private material: THREE.ShaderMaterial;

  constructor(texture: THREE.Texture) {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute("position", base.getAttribute("position"));
    g.setAttribute("uv", base.getAttribute("uv"));
    const inst = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    this.aPos = inst(3);
    this.aSize = inst(1);
    this.aAlpha = inst(1);
    this.aRot = inst(1);
    this.aColor = inst(3);
    g.setAttribute("iPos", this.aPos);
    g.setAttribute("iSize", this.aSize);
    g.setAttribute("iAlpha", this.aAlpha);
    g.setAttribute("iRot", this.aRot);
    g.setAttribute("iColor", this.aColor);
    g.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsLib.fog, map: { value: texture }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute float iSize; attribute float iAlpha; attribute float iRot; attribute vec3 iColor;
        varying vec2 vUv; varying float vAlpha; varying vec3 vCol;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vAlpha = iAlpha; vCol = iColor;
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(iRot), s = sin(iRot);
          vec2 p = mat2(c, -s, s, c) * position.xy * iSize;
          vec4 mvPosition = viewMatrix * vec4(iPos + right * p.x + up * p.y, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; uniform float uLight;
        varying vec2 vUv; varying float vAlpha; varying vec3 vCol;
        #include <fog_pars_fragment>
        void main() {
          float a = texture2D(map, vUv).a * vAlpha;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol * uLight, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  emit(kind: ParticleKind, x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const s = SPECS[kind];
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.age[i] = 0;
    this.life[i] = s.life[0] + Math.random() * (s.life[1] - s.life[0]);
    this.kind[i] = kind;
    this.seedRot[i] = Math.random() * Math.PI * 2;
  }

  /** `light` scales particle colour with the ambient light level (dark at night). */
  update(dt: number, light: number) {
    this.material.uniforms.uLight.value = light;
    let n = 0;
    const P = this.aPos.array as Float32Array;
    const S = this.aSize.array as Float32Array;
    const A = this.aAlpha.array as Float32Array;
    const Rt = this.aRot.array as Float32Array;
    const C = this.aColor.array as Float32Array;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.life[i] = 0;
        continue;
      }
      const s = SPECS[this.kind[i]];
      const k = Math.exp(-s.drag * dt);
      const o = i * 3;
      this.vel[o] *= k;
      this.vel[o + 2] *= k;
      this.vel[o + 1] = this.vel[o + 1] * k + s.rise * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] = Math.max(this.pos[o + 1] + this.vel[o + 1] * dt, this.pos[o + 1] - 0.5);
      this.pos[o + 2] += this.vel[o + 2] * dt;
      P[n * 3] = this.pos[o];
      P[n * 3 + 1] = this.pos[o + 1];
      P[n * 3 + 2] = this.pos[o + 2];
      // Grow fast then slowly (ease-out), fade in quickly and out smoothly.
      S[n] = s.size[0] + (s.size[1] - s.size[0]) * (1 - (1 - t) * (1 - t));
      A[n] = s.alpha * Math.min(1, t * 8) * (1 - t) * (1 - t);
      Rt[n] = this.seedRot[i] + t * 0.6;
      C[n * 3] = s.color[0];
      C[n * 3 + 1] = s.color[1];
      C[n * 3 + 2] = s.color[2];
      n++;
    }
    this.live = n;
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry;
    g.instanceCount = n;
    for (const a of [this.aPos, this.aSize, this.aAlpha, this.aRot, this.aColor]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  get count() {
    return this.live;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

const SEGMENTS = 1400;

/** Ring buffer of tyre-mark quads laid on the ground. */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private uv: Float32Array;
  private col: Float32Array;
  private next = 0;
  private dirty = false;
  private tracks: ({ x: number; y: number; z: number; v: number } | null)[] = [];

  constructor(texture: THREE.Texture) {
    this.pos = new Float32Array(SEGMENTS * 4 * 3);
    this.uv = new Float32Array(SEGMENTS * 4 * 2);
    this.col = new Float32Array(SEGMENTS * 4 * 4);
    const idx: number[] = [];
    for (let s = 0; s < SEGMENTS; s++) {
      const b = s * 4;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const nrm = new Float32Array(SEGMENTS * 4 * 3);
    for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({
      color: 0x050505,
      roughness: 0.75,
      map: texture, // white RGB, alpha carries the mark
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  /** Extend track `id` to the contact point, or break it (`strength` 0). */
  mark(id: number, x: number, y: number, z: number, strength: number, width = 0.22) {
    const last = this.tracks[id];
    if (strength <= 0) {
      this.tracks[id] = null;
      return;
    }
    if (!last) {
      this.tracks[id] = { x, y, z, v: 0 };
      return;
    }
    const dx = x - last.x;
    const dz = z - last.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.25) return;
    if (d > 8) {
      this.tracks[id] = { x, y, z, v: 0 };
      return;
    }
    const sx = (-dz / d) * width * 0.5;
    const sz = (dx / d) * width * 0.5;
    const s = this.next;
    this.next = (this.next + 1) % SEGMENTS;
    const v1 = last.v + d / 0.6;
    // Road meshes sit ~3-4 cm above their colliders (contact points).
    const y0 = last.y + 0.045;
    const y1 = y + 0.045;
    this.pos.set([last.x + sx, y0, last.z + sz, last.x - sx, y0, last.z - sz, x + sx, y1, z + sz, x - sx, y1, z - sz], s * 12);
    this.uv.set([0, last.v, 1, last.v, 0, v1, 1, v1], s * 8);
    const a = 0.45 + Math.min(1, strength) * 0.5;
    for (let k = 0; k < 4; k++) this.col.set([1, 1, 1, a], (s * 4 + k) * 4);
    this.tracks[id] = { x, y, z, v: v1 % 64 };
    this.dirty = true;
  }

  update() {
    if (!this.dirty) return;
    this.dirty = false;
    const g = this.mesh.geometry;
    for (const n of ["position", "uv", "color"]) g.getAttribute(n).needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Shared effects container owned by the game. */
export class Effects {
  readonly group = new THREE.Group();
  readonly particles: Particles;
  readonly skids: SkidMarks;
  private textures: THREE.Texture[];

  constructor() {
    const smoke = svgTexture(`${ASSET_BASE}/fx/smoke.svg`, 128, 128);
    const skid = svgTexture(`${ASSET_BASE}/fx/skid.svg`, 64, 128, true);
    this.textures = [smoke, skid];
    this.particles = new Particles(smoke);
    this.skids = new SkidMarks(skid);
    this.group.add(this.skids.mesh, this.particles.mesh);
  }

  update(dt: number, light: number) {
    this.particles.update(dt, light);
    this.skids.update();
  }

  dispose() {
    this.particles.dispose();
    this.skids.dispose();
    for (const t of this.textures) t.dispose();
  }
}
