import * as THREE from "three";

/**
 * The auto-rig's skeleton: 17 joint markers placed on the model (guessed, then dragged by the
 * user) expand to a 24-bone biped that uses Tripo's bone names, so the motion library's clips
 * (Tripo exports) map onto it like onto a Tripo rig. All positions are in the model's root
 * space (the glTF scene), y up.
 */

export const MARKER_IDS = [
  "chin",
  "neck",
  "pelvis",
  "L_shoulder",
  "R_shoulder",
  "L_elbow",
  "R_elbow",
  "L_wrist",
  "R_wrist",
  "L_hand",
  "R_hand",
  "L_knee",
  "R_knee",
  "L_ankle",
  "R_ankle",
  "L_toe",
  "R_toe",
] as const;

export type MarkerId = (typeof MARKER_IDS)[number];
export type Markers = Record<MarkerId, THREE.Vector3>;

export const MARKER_LABELS: Record<MarkerId, string> = {
  chin: "Chin",
  neck: "Neck (base)",
  pelvis: "Pelvis (crotch height)",
  L_shoulder: "Left shoulder",
  R_shoulder: "Right shoulder",
  L_elbow: "Left elbow",
  R_elbow: "Right elbow",
  L_wrist: "Left wrist",
  R_wrist: "Right wrist",
  L_hand: "Left fingertips",
  R_hand: "Right fingertips",
  L_knee: "Left knee",
  R_knee: "Right knee",
  L_ankle: "Left ankle",
  R_ankle: "Right ankle",
  L_toe: "Left toes",
  R_toe: "Right toes",
};

/** The other side's marker (for mirroring), or null for the centre line. */
export const mirrorOf = (id: MarkerId): MarkerId | null =>
  id.startsWith("L_") ? (`R_${id.slice(2)}` as MarkerId) : id.startsWith("R_") ? (`L_${id.slice(2)}` as MarkerId) : null;

/** The character's own axes in root space. `left` = up × forward. */
export type BodyAxes = { up: THREE.Vector3; forward: THREE.Vector3; left: THREE.Vector3 };

export function bodyAxes(front: "x" | "z"): BodyAxes {
  const up = new THREE.Vector3(0, 1, 0);
  const forward = front === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  return { up, forward, left: new THREE.Vector3().crossVectors(up, forward) };
}

/**
 * A-pose proportions (fractions of body height; side = to the character's left, front = forward),
 * measured on a Tripo rig. Right-side markers are the mirror image.
 */
const TEMPLATE: Record<MarkerId, [side: number, height: number, front: number]> = {
  chin: [0, 0.89, 0.01],
  neck: [0, 0.83, 0],
  pelvis: [0, 0.54, 0],
  L_shoulder: [0.11, 0.79, 0],
  R_shoulder: [-0.11, 0.79, 0],
  L_elbow: [0.22, 0.68, 0],
  R_elbow: [-0.22, 0.68, 0],
  L_wrist: [0.32, 0.63, 0.03],
  R_wrist: [-0.32, 0.63, 0.03],
  L_hand: [0.4, 0.59, 0.03],
  R_hand: [-0.4, 0.59, 0.03],
  L_knee: [0.065, 0.31, 0.01],
  R_knee: [-0.065, 0.31, 0.01],
  L_ankle: [0.07, 0.07, -0.02],
  R_ankle: [-0.07, 0.07, -0.02],
  L_toe: [0.075, 0.02, 0.06],
  R_toe: [-0.075, 0.02, 0.06],
};

/**
 * First guess: the A-pose template stretched over the model's bounds, centred on its vertex
 * centroid. Posed characters need the markers moved; standing ones are usually close.
 */
export function guessMarkers(bounds: THREE.Box3, centroid: THREE.Vector3, axes: BodyAxes): Markers {
  const height = bounds.max.y - bounds.min.y;
  const floor = bounds.min.y;
  const out = {} as Markers;
  for (const id of MARKER_IDS) {
    const [side, h, front] = TEMPLATE[id];
    out[id] = new THREE.Vector3(centroid.x, floor + h * height, centroid.z)
      .addScaledVector(axes.left, side * height)
      .addScaledVector(axes.forward, front * height);
  }
  return out;
}

/** Reflect a point across the body's mid plane (through the pelvis marker, normal = left). */
export function mirrorPoint(p: THREE.Vector3, markers: Markers, axes: BodyAxes): THREE.Vector3 {
  const d = p.clone().sub(markers.pelvis).dot(axes.left);
  return p.clone().addScaledVector(axes.left, -2 * d);
}

/* ---------- bones ---------- */

export type BoneSpec = {
  name: string;
  parent: string | null;
  head: THREE.Vector3;
  tail: THREE.Vector3;
  /** Gets skin weights (BoneRoot / Hip only carry the others). */
  deform: boolean;
};

const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
const extend = (from: THREE.Vector3, to: THREE.Vector3, length: number) =>
  to.clone().add(to.clone().sub(from).normalize().multiplyScalar(length));

/** The 24 bones, parents first, from the markers. `height` = body height (sets small lengths). */
export function boneSpecs(m: Markers, axes: BodyAxes, height: number): BoneSpec[] {
  const { up } = axes;
  const waist = lerp(m.pelvis, m.neck, 0.16);
  const spine01 = lerp(m.pelvis, m.neck, 0.41);
  const spine02 = lerp(m.pelvis, m.neck, 0.66);
  const headTop = extend(m.neck, m.chin, 0.11 * height);
  const thigh = (side: 1 | -1) =>
    m.pelvis.clone().addScaledVector(axes.left, side * 0.06 * height).addScaledVector(up, -0.005 * height);

  const specs: BoneSpec[] = [
    { name: "BoneRoot", parent: null, head: m.pelvis.clone(), tail: m.pelvis.clone().addScaledVector(up, 0.1 * height), deform: false },
    { name: "Hip", parent: "BoneRoot", head: m.pelvis.clone(), tail: m.pelvis.clone().addScaledVector(up, 0.1 * height), deform: false },
    { name: "Pelvis", parent: "Hip", head: m.pelvis.clone(), tail: m.pelvis.clone().addScaledVector(up, -0.07 * height), deform: true },
    { name: "Waist", parent: "Hip", head: waist, tail: spine01, deform: true },
    { name: "Spine01", parent: "Waist", head: spine01, tail: spine02, deform: true },
    { name: "Spine02", parent: "Spine01", head: spine02, tail: m.neck.clone(), deform: true },
    { name: "NeckTwist01", parent: "Spine02", head: m.neck.clone(), tail: m.chin.clone(), deform: true },
    { name: "Head", parent: "NeckTwist01", head: m.chin.clone(), tail: headTop, deform: true },
  ];
  for (const [side, s] of [
    ["L", 1],
    ["R", -1],
  ] as const) {
    const shoulder = m[`${side}_shoulder`];
    const elbow = m[`${side}_elbow`];
    const wrist = m[`${side}_wrist`];
    const knee = m[`${side}_knee`];
    const ankle = m[`${side}_ankle`];
    const toe = m[`${side}_toe`];
    const hip = thigh(s);
    specs.push(
      { name: `${side}_Thigh`, parent: "Pelvis", head: hip, tail: knee.clone(), deform: true },
      { name: `${side}_Calf`, parent: `${side}_Thigh`, head: knee.clone(), tail: ankle.clone(), deform: true },
      { name: `${side}_Foot`, parent: `${side}_Calf`, head: ankle.clone(), tail: toe.clone(), deform: true },
      { name: `${side}_ToeBase`, parent: `${side}_Foot`, head: toe.clone(), tail: extend(ankle, toe, 0.04 * height), deform: true },
      { name: `${side}_Clavicle`, parent: "Spine02", head: lerp(m.neck, shoulder, 0.3), tail: shoulder.clone(), deform: true },
      { name: `${side}_Upperarm`, parent: `${side}_Clavicle`, head: shoulder.clone(), tail: elbow.clone(), deform: true },
      { name: `${side}_Forearm`, parent: `${side}_Upperarm`, head: elbow.clone(), tail: wrist.clone(), deform: true },
      { name: `${side}_Hand`, parent: `${side}_Forearm`, head: wrist.clone(), tail: m[`${side}_hand`].clone(), deform: true },
    );
  }
  return specs;
}

/**
 * Root-space rotation of a bone: Y along the bone (head → tail, the Tripo convention), Z towards
 * the character's front (or up, for bones that point forward like feet).
 */
export function boneRotation(spec: BoneSpec, axes: BodyAxes): THREE.Quaternion {
  const y = spec.tail.clone().sub(spec.head);
  if (y.lengthSq() < 1e-12) y.copy(axes.up);
  y.normalize();
  let z = axes.forward.clone().addScaledVector(y, -axes.forward.dot(y));
  if (z.lengthSq() < 0.25) z = axes.up.clone().addScaledVector(y, -axes.up.dot(y));
  z.normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** Bone nodes for the specs, as a hierarchy under `BoneRoot` (local to the model root). */
export function createBones(specs: BoneSpec[], axes: BodyAxes): Map<string, THREE.Bone> {
  const bones = new Map<string, THREE.Bone>();
  const world = new Map<string, THREE.Matrix4>();
  for (const spec of specs) {
    const matrix = new THREE.Matrix4().compose(spec.head, boneRotation(spec, axes), new THREE.Vector3(1, 1, 1));
    const bone = new THREE.Bone();
    bone.name = spec.name;
    const local = spec.parent ? world.get(spec.parent)!.clone().invert().multiply(matrix) : matrix;
    local.decompose(bone.position, bone.quaternion, bone.scale);
    if (spec.parent) bones.get(spec.parent)!.add(bone);
    bones.set(spec.name, bone);
    world.set(spec.name, matrix);
  }
  return bones;
}
