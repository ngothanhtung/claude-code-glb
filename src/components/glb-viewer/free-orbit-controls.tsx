"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { FrontAxis } from "@/lib/asset-paths";

/** Orbit centre and bounding radius of the model, in scene units. */
export type OrbitFrame = { target: THREE.Vector3; radius: number };

type FreeOrbitControlsProps = {
  frame: OrbitFrame | null;
  /** Axis the model faces; the camera starts (and resets) head-on from that side. */
  front: FrontAxis;
  /** Bumping this re-frames the model (Fit to view). */
  resetSignal: number;
  autoRotate: boolean;
  /** Same unit as OrbitControls: 1 = one turn per minute. */
  autoRotateSpeed?: number;
};

/** Dragging the full canvas height turns the model this many revolutions. */
const ROTATE_SPEED = 0.8;
/** Share of the remaining motion applied per 60 Hz frame (inertia). */
const DAMPING = 0.15;
/** Camera almost level, a touch above the model's mid height — like Tripo. */
const INITIAL_PITCH = Math.atan(0.06);

const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);

/**
 * Unrestricted 360° orbit, in both directions:
 * - horizontal drag spins around the model's vertical axis (a turntable, never tilts the spin axis);
 * - vertical drag tumbles over the top and underneath without stopping at the poles.
 * OrbitControls can't do the second part: it clamps the polar angle to [0, π] and locks at the poles.
 * Camera orientation is built from one yaw·pitch quaternion, so there is no gimbal lock and
 * "up" simply flips when the camera passes over the top.
 *
 * Mouse: left = rotate, right / middle / Shift+left = pan, wheel = zoom.
 * Touch: one finger = rotate, two fingers = pan + pinch zoom.
 */
export function FreeOrbitControls({
  frame,
  front,
  resetSignal,
  autoRotate,
  autoRotateSpeed = 1.5,
}: FreeOrbitControlsProps) {
  const get = useThree((s) => s.get);
  const view = useRef({
    yaw: 0,
    pitch: INITIAL_PITCH,
    distance: 5,
    minDistance: 0.1,
    maxDistance: 100,
    target: new THREE.Vector3(0, 1, 0),
  });
  /** Motion still to be applied; drained a little every frame for smooth inertia. */
  const pending = useRef({ yaw: 0, pitch: 0, zoom: 1 });
  const interacting = useRef(false);

  // Frame the model head-on from its front side (on load and on "Fit to view").
  useEffect(() => {
    if (!frame) return;
    const camera = get().camera as THREE.PerspectiveCamera;
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const distance = (frame.radius / Math.sin(fov / 2)) * 1.05;

    const v = view.current;
    v.yaw = front === "x" ? Math.PI / 2 : 0;
    v.pitch = INITIAL_PITCH;
    v.distance = distance;
    v.minDistance = frame.radius * 0.3;
    v.maxDistance = distance * 6;
    v.target.copy(frame.target);
    pending.current = { yaw: 0, pitch: 0, zoom: 1 };

    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
  }, [frame, front, resetSignal, get]);

  // Pointer / wheel input on the canvas.
  useEffect(() => {
    const el = get().gl.domElement;
    el.style.touchAction = "none"; // let touch drags rotate instead of scrolling the page

    const pointers = new Map<number, { x: number; y: number }>();
    let mode: "rotate" | "pan" | null = null;
    let pinchSpread = 0;

    const height = () => el.clientHeight || 1;

    const rotate = (dx: number, dy: number) => {
      const k = (2 * Math.PI * ROTATE_SPEED) / height();
      const p = pending.current;
      // Upside down (after tumbling over the top), screen-left is world-right: keep the spin
      // following the cursor.
      const upright = Math.cos(view.current.pitch + p.pitch) >= 0 ? 1 : -1;
      p.yaw -= dx * k * upright;
      p.pitch += dy * k;
    };

    const pan = (dx: number, dy: number) => {
      const camera = get().camera as THREE.PerspectiveCamera;
      const v = view.current;
      const perPixel = (2 * v.distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
      v.target.addScaledVector(right, -dx * perPixel).addScaledVector(up, dy * perPixel);
    };

    const centroid = () => {
      let x = 0;
      let y = 0;
      pointers.forEach((p) => {
        x += p.x;
        y += p.y;
      });
      return { x: x / pointers.size, y: y / pointers.size };
    };
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };

    const onPointerDown = (e: PointerEvent) => {
      try {
        el.setPointerCapture(e.pointerId); // keep receiving moves when the cursor leaves the canvas
      } catch {
        // pointer already released
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      interacting.current = true;
      if (pointers.size === 1) {
        mode = e.button === 1 || e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey ? "pan" : "rotate";
      } else {
        mode = "pan";
        pinchSpread = spread();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;

      if (pointers.size >= 2) {
        const before = centroid();
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const after = centroid();
        pan(after.x - before.x, after.y - before.y);
        const s = spread();
        if (pinchSpread > 0 && s > 0) pending.current.zoom *= pinchSpread / s;
        pinchSpread = s;
        return;
      }

      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (mode === "rotate") rotate(dx, dy);
      else if (mode === "pan") pan(dx, dy);
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinchSpread = pointers.size >= 2 ? spread() : 0;
      if (pointers.size === 0) {
        mode = null;
        interacting.current = false;
      } else if (pointers.size === 1) {
        mode = "rotate";
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Trackpad pinch arrives as ctrl+wheel with small deltas.
      const sensitivity = e.ctrlKey ? 0.01 : 0.0015;
      pending.current.zoom *= Math.exp(e.deltaY * sensitivity);
    };

    const onContextMenu = (e: Event) => e.preventDefault();

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerUp);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onContextMenu);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onContextMenu);
    };
  }, [get]);

  const orientation = useRef(new THREE.Quaternion());
  const pitchRotation = useRef(new THREE.Quaternion());

  useFrame(({ camera }, delta) => {
    const v = view.current;
    const p = pending.current;
    // Frame-rate independent version of "apply DAMPING of what's left each 60 Hz frame".
    const step = 1 - Math.pow(1 - DAMPING, Math.min(delta, 0.1) * 60);

    if (autoRotate && !interacting.current) {
      v.yaw -= ((2 * Math.PI) / 60) * autoRotateSpeed * delta;
    }

    v.yaw = wrapAngle(v.yaw + p.yaw * step);
    v.pitch = wrapAngle(v.pitch + p.pitch * step);
    p.yaw *= 1 - step;
    p.pitch *= 1 - step;

    const zoomStep = Math.pow(p.zoom, step);
    const distance = THREE.MathUtils.clamp(v.distance * zoomStep, v.minDistance, v.maxDistance);
    p.zoom = distance === v.distance * zoomStep ? p.zoom / zoomStep : 1; // drop zoom pushing past a limit
    v.distance = distance;

    // Camera sits on +Z of the yaw·pitch frame, looking back at the target.
    const q = orientation.current
      .setFromAxisAngle(AXIS_Y, v.yaw)
      .multiply(pitchRotation.current.setFromAxisAngle(AXIS_X, -v.pitch));
    camera.position.set(0, 0, v.distance).applyQuaternion(q).add(v.target);
    camera.quaternion.copy(q);
  });

  return null;
}

/** Keep angles in (-π, π] so they never lose float precision after many turns. */
function wrapAngle(a: number) {
  return a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
}
