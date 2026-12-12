/**
 * Simple procedural humanoid with pivoted limbs for a walk/run cycle.
 * Proportions are stylised but not cartoonish; colours come from Appearance.
 */
import * as THREE from "three";
import type { Appearance } from "../save/schema";

export interface Humanoid {
  root: THREE.Group;
  setAppearance(a: Appearance): void;
  /** phase: radians of walk cycle; amount: 0 idle .. 1 full run swing. */
  animate(phase: number, amount: number, airborne: boolean, t: number): void;
  dispose(): void;
}

export function createHumanoid(a: Appearance, castShadow: boolean): Humanoid {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: a.skin, roughness: 0.7 });
  const shirt = new THREE.MeshStandardMaterial({ color: a.shirt, roughness: 0.85 });
  const pants = new THREE.MeshStandardMaterial({ color: a.pants, roughness: 0.9 });
  const hair = new THREE.MeshStandardMaterial({ color: a.hair, roughness: 0.9 });
  const shoes = new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.6 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0xe8483f, roughness: 0.8 });
  const geos: THREE.BufferGeometry[] = [];
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
    geos.push(g);
    const x = new THREE.Mesh(g, m);
    x.castShadow = castShadow;
    return x;
  };

  const hips = new THREE.Group();
  hips.position.y = 0.95;
  root.add(hips);
  const torso = mesh(new THREE.CapsuleGeometry(0.2, 0.42, 4, 10), shirt);
  torso.scale.set(1.1, 1, 0.72);
  torso.position.y = 0.33;
  hips.add(torso);
  const pelvis = mesh(new THREE.CapsuleGeometry(0.17, 0.08, 4, 8), pants);
  pelvis.scale.set(1.15, 1, 0.8);
  pelvis.position.y = 0.02;
  hips.add(pelvis);
  const neck = mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), skin);
  neck.position.y = 0.7;
  hips.add(neck);
  const head = mesh(new THREE.SphereGeometry(0.135, 16, 12), skin);
  head.scale.set(0.92, 1.08, 1);
  head.position.y = 0.86;
  hips.add(head);
  const hairCap = mesh(new THREE.SphereGeometry(0.142, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair);
  hairCap.position.y = 0.885;
  hairCap.rotation.x = -0.25;
  hips.add(hairCap);
  const hat = new THREE.Group();
  const crown = mesh(new THREE.SphereGeometry(0.15, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), hatMat);
  const brim = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 12, 1, false, -Math.PI / 2, Math.PI), hatMat);
  brim.position.set(0, 0, 0.1);
  brim.scale.set(1, 1, 1.2);
  hat.add(crown, brim);
  hat.position.y = 0.91;
  hips.add(hat);
  // Eyes give the head a facing direction.
  const eyeGeo = new THREE.SphereGeometry(0.018, 6, 6);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
  for (const sx of [-0.045, 0.045]) {
    const e = new THREE.Mesh(eyeGeo, eyeMat);
    e.position.set(sx, 0.875, 0.122);
    hips.add(e);
  }
  geos.push(eyeGeo);

  const limb = (len: number, r: number, mat: THREE.Material, footMat?: THREE.Material) => {
    const pivot = new THREE.Group();
    const upper = mesh(new THREE.CapsuleGeometry(r, len * 0.5, 4, 8), mat);
    upper.position.y = -len * 0.3;
    pivot.add(upper);
    const knee = new THREE.Group();
    knee.position.y = -len * 0.55;
    pivot.add(knee);
    const lower = mesh(new THREE.CapsuleGeometry(r * 0.9, len * 0.45, 4, 8), mat);
    lower.position.y = -len * 0.25;
    knee.add(lower);
    if (footMat) {
      const foot = mesh(new THREE.BoxGeometry(r * 2.2, r * 1.2, r * 4), footMat);
      foot.position.set(0, -len * 0.5, r * 0.9);
      knee.add(foot);
    }
    return { pivot, knee };
  };
  const legL = limb(0.9, 0.075, pants, shoes);
  const legR = limb(0.9, 0.075, pants, shoes);
  legL.pivot.position.set(0.1, 0, 0);
  legR.pivot.position.set(-0.1, 0, 0);
  hips.add(legL.pivot, legR.pivot);
  const armL = limb(0.62, 0.055, shirt);
  const armR = limb(0.62, 0.055, shirt);
  // Hands are skin coloured: recolour the forearm.
  (armL.knee.children[0] as THREE.Mesh).material = skin;
  (armR.knee.children[0] as THREE.Mesh).material = skin;
  armL.pivot.position.set(0.27, 0.58, 0);
  armR.pivot.position.set(-0.27, 0.58, 0);
  hips.add(armL.pivot, armR.pivot);

  const setAppearance = (ap: Appearance) => {
    skin.color.set(ap.skin);
    shirt.color.set(ap.shirt);
    pants.color.set(ap.pants);
    hair.color.set(ap.hair);
    hat.visible = ap.hat;
    hairCap.visible = !ap.hat;
  };
  setAppearance(a);

  return {
    root,
    setAppearance,
    animate(phase, amount, airborne, t) {
      const swing = Math.sin(phase) * 0.75 * amount;
      const idle = Math.sin(t * 1.8) * 0.02 * (1 - amount);
      if (airborne) {
        legL.pivot.rotation.x = -0.5;
        legR.pivot.rotation.x = 0.3;
        legL.knee.rotation.x = 0.9;
        legR.knee.rotation.x = 0.4;
        armL.pivot.rotation.z = 0.9;
        armR.pivot.rotation.z = -0.9;
        armL.pivot.rotation.x = armR.pivot.rotation.x = 0;
      } else {
        legL.pivot.rotation.x = swing;
        legR.pivot.rotation.x = -swing;
        legL.knee.rotation.x = Math.max(0, -Math.sin(phase)) * 1.1 * amount;
        legR.knee.rotation.x = Math.max(0, Math.sin(phase)) * 1.1 * amount;
        armL.pivot.rotation.x = -swing * 0.9;
        armR.pivot.rotation.x = swing * 0.9;
        armL.knee.rotation.x = -0.3 * amount - 0.1;
        armR.knee.rotation.x = -0.3 * amount - 0.1;
        armL.pivot.rotation.z = 0.08 + idle;
        armR.pivot.rotation.z = -0.08 - idle;
      }
      hips.position.y = 0.95 + Math.abs(Math.cos(phase)) * 0.05 * amount + idle;
      torso.rotation.x = amount * 0.12;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of [skin, shirt, pants, hair, shoes, hatMat, eyeMat]) m.dispose();
    },
  };
}
