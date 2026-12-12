/**
 * Seagulls circling over the beach: one instanced mesh, wings flapped in the
 * vertex shader (with glide phases), flight paths and banking on the CPU.
 */
import * as THREE from "three";
import { createRng } from "../util/rng";

interface Gull {
  cx: number;
  cz: number;
  r: number;
  h: number;
  speed: number; // angular speed (rad/s), sign = direction
  a: number;
  bob: number;
}

function gullGeometry() {
  // Local frame: +z forward, wings along x. `flap` = how much a vertex lifts.
  const P: number[] = [];
  const C: number[] = [];
  const F: number[] = [];
  const white = [0.92, 0.92, 0.9];
  const grey = [0.62, 0.65, 0.68];
  const black = [0.08, 0.08, 0.09];
  const tri = (a: number[], b: number[], c: number[], col: number[][], f: number[]) => {
    P.push(...a, ...b, ...c);
    for (const cc of col) C.push(...cc);
    F.push(...f);
  };
  // Body: two crossed slim diamonds.
  const nose = [0, 0, 0.32];
  const tail = [0, 0.02, -0.3];
  tri(nose, [0.06, 0, 0], tail, [white, white, white], [0, 0, 0]);
  tri(nose, tail, [-0.06, 0, 0], [white, white, white], [0, 0, 0]);
  tri(nose, [0, 0.06, 0.02], tail, [white, white, white], [0, 0, 0]);
  tri(nose, [0, -0.05, 0.02], tail, [white, white, white], [0, 0, 0]);
  // Wings: inner panel (grey) + outer panel with black tips, swept back.
  for (const s of [1, -1]) {
    const root0 = [0.05 * s, 0, 0.1];
    const root1 = [0.05 * s, 0, -0.08];
    const mid0 = [0.38 * s, 0.02, 0.06];
    const mid1 = [0.38 * s, 0.02, -0.12];
    const tip = [0.72 * s, 0, -0.18];
    const w = (v: number[]) => Math.abs(v[0]) / 0.72;
    const t = s > 0 ? (a: number[], b: number[], c: number[], col: number[][]) => tri(a, b, c, col, [w(a), w(b), w(c)]) : (a: number[], b: number[], c: number[], col: number[][]) => tri(a, c, b, [col[0], col[2], col[1]], [w(a), w(c), w(b)]);
    t(root0, mid0, root1, [grey, grey, grey]);
    t(root1, mid0, mid1, [grey, grey, grey]);
    t(mid0, tip, mid1, [grey, black, grey]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute("flap", new THREE.Float32BufferAttribute(F, 1));
  g.computeVertexNormals();
  return g;
}

export function createGulls(count: number, area: { minX: number; maxX: number; minZ: number; maxZ: number }) {
  const rng = createRng(77);
  const geo = gullGeometry();
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) phase[i] = rng.range(0, 100);
  geo.setAttribute("iPhase", new THREE.InstancedBufferAttribute(phase, 1));
  const uTime = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float flap; attribute float iPhase; uniform float uTime;",
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        // Flap ~3 Hz, with long glides between bursts of flapping.
        float glide = smoothstep(-0.3, 0.5, sin(uTime * 0.35 + iPhase));
        float beat = sin(uTime * 19.0 + iPhase * 7.0);
        float lift = mix(0.12, beat * 0.55, glide) * flap;
        transformed.y += lift * abs(transformed.x) * 1.4;
        transformed.x *= 1.0 - abs(lift) * 0.25;`,
      );
  };
  mat.customProgramCacheKey = () => "gull";
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const gulls: Gull[] = Array.from({ length: count }, () => ({
    cx: rng.range(area.minX, area.maxX),
    cz: rng.range(area.minZ, area.maxZ),
    r: rng.range(12, 45),
    h: rng.range(7, 26),
    speed: (rng.chance(0.5) ? 1 : -1) * rng.range(7, 10),
    a: rng.range(0, Math.PI * 2),
    bob: rng.range(0, 6),
  }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1.6, 1.6, 1.6); // ~1.2 m wingspan
  let t = 0;
  const update = (dt: number, night: number) => {
    mesh.visible = night < 0.6;
    if (!mesh.visible) return;
    t += dt;
    uTime.value = t;
    gulls.forEach((g, i) => {
      g.a += (g.speed / g.r) * dt;
      p.set(g.cx + Math.cos(g.a) * g.r, g.h + Math.sin(t * 0.4 + g.bob) * 2, g.cz + Math.sin(g.a) * g.r);
      // Velocity is tangent to the circle; bank into the turn.
      const dir = Math.sign(g.speed);
      const vx = -Math.sin(g.a) * dir;
      const vz = Math.cos(g.a) * dir;
      e.set(Math.cos(t * 0.4 + g.bob) * 0.08, Math.atan2(vx, vz), -dir * Math.min(0.7, (g.speed * g.speed) / (g.r * 9.81) * 0.8));
      q.setFromEuler(e);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    mesh,
    update,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
