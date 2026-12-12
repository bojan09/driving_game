/**
 * Accumulates many boxes/quads into one BufferGeometry so a whole district
 * renders in a couple of draw calls. Supports two material groups
 * (0 = walls/main, 1 = roofs/secondary) and per-vertex colour tint.
 */
import * as THREE from "three";

export class GeoBuilder {
  private pos: number[][] = [[], []];
  private nor: number[][] = [[], []];
  private uv: number[][] = [[], []];
  private col: number[][] = [[], []];

  /** Quad from 4 corners (counter-clockwise when viewed from the front). */
  quad(
    group: 0 | 1,
    a: THREE.Vector3Like,
    b: THREE.Vector3Like,
    c: THREE.Vector3Like,
    d: THREE.Vector3Like,
    uvs: [number, number, number, number, number, number, number, number],
    color: THREE.Color = WHITE,
  ) {
    const n = new THREE.Vector3()
      .subVectors(b as THREE.Vector3, a as THREE.Vector3)
      .cross(new THREE.Vector3().subVectors(d as THREE.Vector3, a as THREE.Vector3))
      .normalize();
    const P = this.pos[group];
    const N = this.nor[group];
    const U = this.uv[group];
    const C = this.col[group];
    const verts = [a, b, c, a, c, d];
    const uvIdx = [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 6; i++) {
      const v = verts[i];
      P.push(v.x, v.y, v.z);
      N.push(n.x, n.y, n.z);
      U.push(uvs[uvIdx[i] * 2], uvs[uvIdx[i] * 2 + 1]);
      C.push(color.r, color.g, color.b);
    }
  }

  /**
   * Axis-aligned box. Side UVs are in "tiles": u = metres / uScale, v = metres / vScale.
   * Top face goes to `topGroup` with UVs in metres / topScale.
   */
  box(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    opts: { uScale?: number; vScale?: number; topScale?: number; topGroup?: 0 | 1; color?: THREE.Color; bottom?: boolean; sides?: boolean } = {},
  ) {
    const us = opts.uScale ?? 1;
    const vs = opts.vScale ?? 1;
    const ts = opts.topScale ?? 1;
    const color = opts.color ?? WHITE;
    const tg = opts.topGroup ?? 1;
    const w = maxX - minX;
    const d = maxZ - minZ;
    const h = maxY - minY;
    const V = (x: number, y: number, z: number) => ({ x, y, z });
    if (opts.sides !== false) {
      // +z face
      this.quad(0, V(minX, minY, maxZ), V(maxX, minY, maxZ), V(maxX, maxY, maxZ), V(minX, maxY, maxZ), [0, 0, w / us, 0, w / us, h / vs, 0, h / vs], color);
      // -z face
      this.quad(0, V(maxX, minY, minZ), V(minX, minY, minZ), V(minX, maxY, minZ), V(maxX, maxY, minZ), [0, 0, w / us, 0, w / us, h / vs, 0, h / vs], color);
      // +x face
      this.quad(0, V(maxX, minY, maxZ), V(maxX, minY, minZ), V(maxX, maxY, minZ), V(maxX, maxY, maxZ), [0, 0, d / us, 0, d / us, h / vs, 0, h / vs], color);
      // -x face
      this.quad(0, V(minX, minY, minZ), V(minX, minY, maxZ), V(minX, maxY, maxZ), V(minX, maxY, minZ), [0, 0, d / us, 0, d / us, h / vs, 0, h / vs], color);
    }
    // top
    this.quad(tg, V(minX, maxY, maxZ), V(maxX, maxY, maxZ), V(maxX, maxY, minZ), V(minX, maxY, minZ), [minX / ts, maxZ / ts, maxX / ts, maxZ / ts, maxX / ts, minZ / ts, minX / ts, minZ / ts], color);
    if (opts.bottom) {
      this.quad(tg, V(minX, minY, minZ), V(maxX, minY, minZ), V(maxX, minY, maxZ), V(minX, minY, maxZ), [0, 0, 1, 0, 1, 1, 0, 1], color);
    }
  }

  /** Pitched (gable) roof over a box footprint, ridge along the longer axis. */
  gableRoof(minX: number, minZ: number, maxX: number, maxZ: number, y: number, height: number, color: THREE.Color) {
    const alongX = maxX - minX >= maxZ - minZ;
    const o = 0.4; // overhang
    const x0 = minX - o, x1 = maxX + o, z0 = minZ - o, z1 = maxZ + o;
    const top = y + height;
    const V = (x: number, yy: number, z: number) => ({ x, y: yy, z });
    if (alongX) {
      const zm = (minZ + maxZ) / 2;
      this.quad(1, V(x0, y, z1), V(x1, y, z1), V(x1, top, zm), V(x0, top, zm), [0, 0, 1, 0, 1, 1, 0, 1], color);
      this.quad(1, V(x1, y, z0), V(x0, y, z0), V(x0, top, zm), V(x1, top, zm), [0, 0, 1, 0, 1, 1, 0, 1], color);
      // gable ends (triangles as degenerate quads)
      this.quad(0, V(minX, y, minZ), V(minX, y, maxZ), V(minX, top, zm), V(minX, top, zm), [0, 0, 1, 0, 0.5, 0.6, 0.5, 0.6], WHITE);
      this.quad(0, V(maxX, y, maxZ), V(maxX, y, minZ), V(maxX, top, zm), V(maxX, top, zm), [0, 0, 1, 0, 0.5, 0.6, 0.5, 0.6], WHITE);
    } else {
      const xm = (minX + maxX) / 2;
      this.quad(1, V(x1, y, z1), V(x1, y, z0), V(xm, top, z0), V(xm, top, z1), [0, 0, 1, 0, 1, 1, 0, 1], color);
      this.quad(1, V(x0, y, z0), V(x0, y, z1), V(xm, top, z1), V(xm, top, z0), [0, 0, 1, 0, 1, 1, 0, 1], color);
      this.quad(0, V(maxX, y, minZ), V(minX, y, minZ), V(xm, top, minZ), V(xm, top, minZ), [0, 0, 1, 0, 0.5, 0.6, 0.5, 0.6], WHITE);
      this.quad(0, V(minX, y, maxZ), V(maxX, y, maxZ), V(xm, top, maxZ), V(xm, top, maxZ), [0, 0, 1, 0, 0.5, 0.6, 0.5, 0.6], WHITE);
    }
  }

  get isEmpty() {
    return this.pos[0].length === 0 && this.pos[1].length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n0 = this.pos[0].length / 3;
    const n1 = this.pos[1].length / 3;
    g.setAttribute("position", new THREE.Float32BufferAttribute([...this.pos[0], ...this.pos[1]], 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute([...this.nor[0], ...this.nor[1]], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([...this.uv[0], ...this.uv[1]], 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute([...this.col[0], ...this.col[1]], 3));
    if (n0) g.addGroup(0, n0, 0);
    if (n1) g.addGroup(n0, n1, 1);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
