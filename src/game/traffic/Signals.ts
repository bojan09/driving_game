/**
 * Traffic signals at every intersection with 3+ approaches. Two phases
 * (north-south / east-west), each green -> amber -> all-red.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CURB_HEIGHT, otherEnd, ROAD_HALF, type RoadGraph } from "../world/mapData";

export const GREEN = 11;
export const AMBER = 2.5;
export const ALL_RED = 1.5;
export const CYCLE = (GREEN + AMBER + ALL_RED) * 2;

export type Light = "green" | "amber" | "red";

/** Signal state for an approach along `axis` at time t (seconds, offset per node). */
export function signalState(axis: "ns" | "ew", t: number): Light {
  const c = ((t % CYCLE) + CYCLE) % CYCLE;
  const half = GREEN + AMBER + ALL_RED;
  const local = axis === "ns" ? c : (c + half) % CYCLE;
  if (local < GREEN) return "green";
  if (local < GREEN + AMBER) return "amber";
  return "red";
}

interface Head {
  node: number;
  axis: "ns" | "ew";
}

export class Signals {
  readonly group = new THREE.Group();
  private offsets: number[];
  private signalled: boolean[];
  private heads: Head[] = [];
  private lamps: THREE.InstancedMesh;
  private lastStates: string[] = [];
  private time = 0;
  private colors = {
    green: new THREE.Color(0.2, 1.6, 0.5),
    amber: new THREE.Color(1.8, 1.1, 0.1),
    red: new THREE.Color(1.9, 0.12, 0.1),
    off: new THREE.Color(0.08, 0.08, 0.08),
  };

  constructor(private graph: RoadGraph) {
    this.offsets = graph.nodes.map((n) => ((n.i * 7 + n.j * 13) % 5) * 2.3);
    this.signalled = graph.nodes.map((n) => n.edges.length >= 3);

    const poleParts: THREE.BufferGeometry[] = [];
    const lampMatrices: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4();
    for (const n of graph.nodes) {
      if (!this.signalled[n.id]) continue;
      for (const eid of n.edges) {
        const e = this.graph.edges[eid];
        const from = this.graph.nodes[otherEnd(e, n.id)];
        // Approach direction d (towards the node); pole on the far-right corner.
        const len = Math.hypot(n.x - from.x, n.z - from.z);
        const dx = (n.x - from.x) / len;
        const dz = (n.z - from.z) / len;
        const rx = -dz;
        const rz = dx;
        const px = n.x - dx * (ROAD_HALF + 1.2) + rx * (ROAD_HALF + 1.2);
        const pz = n.z - dz * (ROAD_HALF + 1.2) + rz * (ROAD_HALF + 1.2);
        const pole = new THREE.CylinderGeometry(0.1, 0.12, 5.2, 6);
        pole.translate(px, CURB_HEIGHT + 2.6, pz);
        const box = new THREE.BoxGeometry(0.45, 1.3, 0.35);
        const yaw = Math.atan2(-dx, -dz); // face oncoming traffic
        box.rotateY(yaw);
        box.translate(px - rx * 0.1, CURB_HEIGHT + 4.6, pz - rz * 0.1);
        poleParts.push(pole, box);
        this.heads.push({ node: n.id, axis: e.axis });
        for (let k = 0; k < 3; k++) {
          m.makeTranslation(px - rx * 0.1 - dx * 0.2, CURB_HEIGHT + 5.0 - k * 0.4, pz - rz * 0.1 - dz * 0.2);
          lampMatrices.push(m.clone());
        }
      }
    }
    const poles = new THREE.Mesh(
      mergeGeometries(poleParts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
        g.deleteAttribute("uv");
        return g;
      }))!,
      new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.7 }),
    );
    poles.matrixAutoUpdate = false;
    this.group.add(poles);
    const lampGeo = new THREE.SphereGeometry(0.15, 8, 6);
    this.lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ toneMapped: false }), lampMatrices.length);
    lampMatrices.forEach((mm, i) => {
      this.lamps.setMatrixAt(i, mm);
      this.lamps.setColorAt(i, this.colors.off);
    });
    this.lamps.computeBoundingSphere();
    this.group.add(this.lamps);
  }

  /** Is node `node` signalled, and what does an approach along `axis` see? */
  state(node: number, axis: "ns" | "ew"): Light {
    if (!this.signalled[node]) return "green";
    return signalState(axis, this.time + this.offsets[node]);
  }

  update(dt: number) {
    this.time += dt;
    let dirty = false;
    this.heads.forEach((h, i) => {
      const s = this.state(h.node, h.axis);
      if (this.lastStates[i] === s) return;
      this.lastStates[i] = s;
      dirty = true;
      this.lamps.setColorAt(i * 3, s === "red" ? this.colors.red : this.colors.off);
      this.lamps.setColorAt(i * 3 + 1, s === "amber" ? this.colors.amber : this.colors.off);
      this.lamps.setColorAt(i * 3 + 2, s === "green" ? this.colors.green : this.colors.off);
    });
    if (dirty && this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
