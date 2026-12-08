"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

/**
 * Drag handles on bone chains, for trying them out and for recording motion by hand:
 * - grab any joint but the first (it hangs from the body) and drag it in the view plane;
 *   the bones above it, up to the chain's top, turn to follow (CCD inverse kinematics);
 * - with `spring` on, a released chain swings back to rest like cloth, keeping the momentum
 *   it was let go with;
 * - while `recorder.recording`, every frame's local rotations are captured.
 * Rendered in the model's root space, inside the layout transform.
 */

export type Recorder = {
  recording: boolean;
  /** Seconds since recording started, and every chain bone's local rotation, per frame. */
  frames: { t: number; q: Float32Array }[];
  start: number;
};

export type PoseHandlesProps = {
  /** Chain bones in order, per chain (the first hangs from the body). */
  chains: THREE.Bone[][];
  spring: boolean;
  /** Spring stiffness: higher swings faster. */
  stiffness: number;
  recorder: { current: Recorder };
  /** Handles hidden and inert (e.g. while a take plays back). */
  disabled?: boolean;
};

const GRAB_RADIUS = 14;
const IK_ITERATIONS = 8;
/** Share of critical damping: low = lively flutter. */
const DAMPING_RATIO = 0.18;
/** Fastest swing (rad/s) a released bone keeps. */
const MAX_SPEED = 25;

type BoneState = {
  bone: THREE.Bone;
  rest: THREE.Quaternion;
  /** Rotation away from rest (axis × angle, local) and its rate. */
  offset: THREE.Vector3;
  velocity: THREE.Vector3;
};

/** Imperative three.js buffers, re-uploaded every frame. */
function reupload(...attributes: THREE.BufferAttribute[]) {
  for (const attribute of attributes) attribute.needsUpdate = true;
}

export function PoseHandles({ chains, spring, stiffness, recorder, disabled, model }: PoseHandlesProps & { model: THREE.Object3D }) {
  const { gl, camera } = useThree();
  const group = useRef<THREE.Group>(null);
  const all = useMemo(() => chains.flat(), [chains]);
  const states = useMemo(
    () =>
      new Map<THREE.Bone, BoneState>(
        all.map((bone) => [bone, { bone, rest: bone.quaternion.clone(), offset: new THREE.Vector3(), velocity: new THREE.Vector3() }]),
      ),
    [all],
  );
  // Bones back at rest (and still) when the handles come back after playback, and when they go away.
  useEffect(() => {
    const reset = () =>
      states.forEach((s) => {
        s.bone.quaternion.copy(s.rest);
        s.offset.set(0, 0, 0);
        s.velocity.set(0, 0, 0);
      });
    if (!disabled) reset();
    return reset;
  }, [states, disabled]);

  const drag = useRef<{ chain: THREE.Bone[]; index: number; plane: THREE.Plane; target: THREE.Vector3 | null } | null>(null);
  const live = useRef({ chains, disabled });
  useEffect(() => {
    live.current = { chains, disabled };
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const host = canvas.parentElement ?? canvas;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const p = new THREE.Vector3();

    const pointerNdc = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      return rect;
    };
    const pick = (e: PointerEvent) => {
      const rect = pointerNdc(e);
      let best: { chain: THREE.Bone[]; index: number } | null = null;
      let bestD = GRAB_RADIUS;
      for (const chain of live.current.chains) {
        chain.forEach((bone, index) => {
          if (index === 0) return;
          bone.getWorldPosition(p).project(camera);
          if (p.z > 1) return;
          const d = Math.hypot(((p.x - ndc.x) / 2) * rect.width, ((p.y - ndc.y) / 2) * rect.height);
          if (d < bestD) {
            bestD = d;
            best = { chain, index };
          }
        });
      }
      return best as { chain: THREE.Bone[]; index: number } | null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || live.current.disabled) return;
      const hit = pick(e);
      if (!hit) return;
      e.stopPropagation(); // ours, not the orbit controls'
      e.preventDefault();
      const world = hit.chain[hit.index].getWorldPosition(new THREE.Vector3());
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), world);
      drag.current = { ...hit, plane, target: null };
      host.style.cursor = "grabbing";
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };
    const onMove = (e: PointerEvent) => {
      if (!drag.current) return;
      pointerNdc(e);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.ray.intersectPlane(drag.current.plane, new THREE.Vector3());
      if (hit) drag.current.target = hit;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      drag.current = null;
      host.style.cursor = "";
    };
    const onHover = (e: PointerEvent) => {
      if (drag.current || e.buttons || live.current.disabled) return;
      host.style.cursor = pick(e) ? "grab" : "";
    };

    host.addEventListener("pointerdown", onDown, { capture: true });
    host.addEventListener("pointermove", onHover);
    return () => {
      host.removeEventListener("pointerdown", onDown, { capture: true });
      host.removeEventListener("pointermove", onHover);
      onUp();
    };
  }, [gl, camera]);

  // Joint dots + bone lines, refreshed every frame from the bones.
  const overlay = useMemo(() => {
    const points = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(all.length * 3), 3));
    const segments = chains.reduce((n, c) => n + c.length - 1, 0);
    const lines = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(segments * 6), 3));
    return { points, lines };
  }, [all, chains]);
  useEffect(() => () => (overlay.points.dispose(), overlay.lines.dispose()), [overlay]);

  const scratch = useMemo(
    () => ({ q: new THREE.Quaternion(), parentQ: new THREE.Quaternion(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Matrix4() }),
    [],
  );

  useFrame((_, delta) => {
    if (disabled) return; // something else (a take playing back) drives the bones
    const dt = Math.min(delta, 1 / 30);
    const { q, parentQ, a, b, c, m } = scratch;
    const active = new Set<THREE.Bone>();

    // ---- dragging: CCD from the grabbed joint's parent bone up to the chain's top ----
    const d = drag.current;
    if (d?.target) {
      const effector = d.chain[d.index];
      for (let iteration = 0; iteration < IK_ITERATIONS; iteration++) {
        for (let j = d.index - 1; j >= 0; j--) {
          const bone = d.chain[j];
          active.add(bone);
          bone.getWorldPosition(a);
          effector.getWorldPosition(b).sub(a);
          c.copy(d.target).sub(a);
          if (b.lengthSq() < 1e-12 || c.lengthSq() < 1e-12) continue;
          q.setFromUnitVectors(b.normalize(), c.normalize());
          bone.parent!.getWorldQuaternion(parentQ);
          // world' = q · world  →  local' = parent⁻¹ · q · parent · local
          bone.quaternion.premultiply(parentQ.clone().invert().multiply(q).multiply(parentQ)).normalize();
          bone.updateMatrixWorld(true);
        }
      }
    }

    // ---- springs (and the motion of dragged bones, kept as velocity for the release) ----
    const omega = Math.sqrt(stiffness);
    const damping = 2 * DAMPING_RATIO * omega;
    for (const s of states.values()) {
      if (active.has(s.bone) || !spring) {
        // Follow the bone where it was put; a dragged bone carries its swing speed into the release.
        q.copy(s.rest).invert().multiply(s.bone.quaternion);
        if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        const angle = 2 * Math.acos(Math.min(1, q.w));
        const offset = a.set(q.x, q.y, q.z);
        if (offset.lengthSq() > 1e-12) offset.normalize().multiplyScalar(angle);
        else offset.set(0, 0, 0);
        if (active.has(s.bone) && dt > 0) s.velocity.copy(offset).sub(s.offset).divideScalar(dt).clampLength(0, MAX_SPEED);
        else s.velocity.set(0, 0, 0);
        s.offset.copy(offset);
      } else {
        // θ'' = −k θ − c θ'
        s.velocity.addScaledVector(s.offset, -stiffness * dt).addScaledVector(s.velocity, -damping * dt);
        s.offset.addScaledVector(s.velocity, dt);
        const angle = s.offset.length();
        q.setFromAxisAngle(angle > 1e-9 ? a.copy(s.offset).divideScalar(angle) : a.set(1, 0, 0), angle);
        s.bone.quaternion.copy(s.rest).multiply(q);
      }
    }

    // ---- recording ----
    const r = recorder.current;
    if (r.recording) {
      const frame = new Float32Array(all.length * 4);
      all.forEach((bone, i) => bone.quaternion.toArray(frame, i * 4));
      r.frames.push({ t: (performance.now() - r.start) / 1000, q: frame });
    }

    // ---- overlay ----
    if (!group.current) return;
    model.updateMatrixWorld();
    m.copy(group.current.matrixWorld).invert();
    const points = overlay.points.attributes.position as THREE.BufferAttribute;
    const lines = overlay.lines.attributes.position as THREE.BufferAttribute;
    let i = 0;
    let l = 0;
    for (const chain of chains) {
      chain.forEach((bone, k) => {
        bone.getWorldPosition(a).applyMatrix4(m);
        points.setXYZ(i++, a.x, a.y, a.z);
        if (k > 0) {
          chain[k - 1].getWorldPosition(b).applyMatrix4(m);
          lines.setXYZ(l++, b.x, b.y, b.z);
          lines.setXYZ(l++, a.x, a.y, a.z);
        }
      });
    }
    reupload(points, lines);
  });

  return (
    <group ref={group} visible={!disabled}>
      <lineSegments geometry={overlay.lines} renderOrder={998} frustumCulled={false}>
        <lineBasicMaterial color="#38bdf8" depthTest={false} transparent />
      </lineSegments>
      <points geometry={overlay.points} renderOrder={999} frustumCulled={false}>
        <pointsMaterial color="#fbbf24" size={9} sizeAttenuation={false} depthTest={false} transparent />
      </points>
    </group>
  );
}
