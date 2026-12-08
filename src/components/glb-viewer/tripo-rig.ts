import type * as THREE from "three";

/**
 * Tripo's auto-rig: a 78-bone biped (BoneRoot, Hip, Waist, Spine01, L_Thigh, R_Upperarm, …).
 * Animations exported from Tripo for one rigged model use the same bone names, which is what
 * lets the motion library map them onto it (see motion-library.ts).
 */
const REQUIRED = ["Hip", "Spine01", "L_Thigh", "R_Thigh", "L_Calf", "R_Calf", "L_Upperarm", "R_Upperarm", "L_Forearm", "R_Forearm"];

/** The rig's bones by name, or null when the model doesn't carry a Tripo rig. */
export function findRig(root: THREE.Object3D): Map<string, THREE.Object3D> | null {
  const bones = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && !bones.has(o.name)) bones.set(o.name, o);
  });
  return REQUIRED.every((name) => bones.has(name)) ? bones : null;
}
