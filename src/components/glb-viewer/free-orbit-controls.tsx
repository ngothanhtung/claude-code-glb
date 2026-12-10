"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { FrontAxis } from "@/lib/asset-paths";

/** Orbit centre and bounding radius of the model, in scene units. */
export type OrbitFrame = { target: THREE.Vector3; radius: number };

/**
 * A camera set-up, independent of the model's size and facing: angles relative to the model's
 * front, distance and pan relative to the framed size, plus lens shift and field of view.
 */
export type CameraView = {
  /** Radians around the model, 0 = head-on. */
  yaw: number;
  /** Radians above (+) or below (−) the model. */
  pitch: number;
  /** Distance as a multiple of the Fit to view distance. */
  zoom: number;
  /** Orbit centre offset from the model's centre, in model radii. */
  pan: [number, number, number];
  /** Where the model sits in the frame (move mode), as a share of the canvas. */
  shift: { x: number; y: number };
  /** Vertical field of view, degrees. */
  fov: number;
};

/** Preset angles (yaw, pitch) relative to the model's front. */
export const CAMERA_PRESETS = {
  front: { label: "Front", yaw: 0, pitch: Math.atan(0.06) },
  threeQuarter: { label: "¾", yaw: Math.PI / 4, pitch: 0.2 },
  side: { label: "Side", yaw: Math.PI / 2, pitch: Math.atan(0.06) },
  back: { label: "Back", yaw: Math.PI, pitch: Math.atan(0.06) },
  top: { label: "Top", yaw: 0, pitch: Math.PI / 2 - 0.001 },
  low: { label: "Low", yaw: Math.PI / 8, pitch: -0.3 },
} as const;
export type CameraPreset = keyof typeof CAMERA_PRESETS;

/** Read and drive the camera from outside the canvas (the Camera card). */
export type CameraControls = {
  /** The current set-up (null before the model is framed). */
  getView(): CameraView | null;
  /**
   * Glide to a set-up (or jump there with `instant`, e.g. a saved view on load); fields left
   * out keep their current value.
   */
  setView(view: Partial<CameraView>, options?: { instant?: boolean }): void;
};

export const isCameraView = (v: unknown): v is CameraView => {
  const c = v as CameraView | null;
  return (
    !!c &&
    [c.yaw, c.pitch, c.zoom, c.fov, c.shift?.x, c.shift?.y, ...(Array.isArray(c.pan) ? c.pan : [NaN])].every(
      (n) => typeof n === "number" && Number.isFinite(n),
    ) &&
    c.pan.length === 3
  );
};

type FreeOrbitControlsProps = {
  frame: OrbitFrame | null;
  initialView?: CameraView | null;
  /** Axis the model faces; the camera starts (and resets) head-on from that side. */
  front: FrontAxis;
  /** Bumping this re-frames the model (Fit to view). */
  resetSignal: number;
  autoRotate: boolean;
  /** Turns per minute (same unit as OrbitControls). */
  autoRotateSpeed?: number;
  /**
   * Move mode: a left drag / one-finger drag moves the character in the frame (to compose a
   * screenshot) instead of rotating. Done with a lens shift, so the camera still orbits and
   * zooms around the model and the perspective doesn't change. Fit to view re-centres it.
   */
  moveMode?: boolean;
  /** Vertical field of view in degrees (the lens). */
  fov?: number;
  /** Hands out the camera API once mounted. */
  onReady?: (controls: CameraControls) => void;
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
 * Move mode: left drag / one finger = move the character in the frame.
 */
export function FreeOrbitControls({
  frame,
  initialView,
  front,
  resetSignal,
  autoRotate,
  autoRotateSpeed = 1.5,
  moveMode = false,
  fov = 40,
  onReady,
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
  /** Lens shift: where the model sits in the frame, as a share of the canvas size (0 = centred). */
  const shift = useRef({ x: 0, y: 0 });
  const moveModeRef = useRef(moveMode);
  /** The framed model: what views are relative to. */
  const fitted = useRef<{ frame: OrbitFrame; frontYaw: number; distance: number } | null>(null);

  useEffect(() => {
    moveModeRef.current = moveMode;
    get().gl.domElement.style.cursor = moveMode ? "move" : "";
  }, [moveMode, get]);

  // Frame the model head-on from its front side (on load and on "Fit to view").
  useEffect(() => {
    if (!frame) return;
    const camera = get().camera as THREE.PerspectiveCamera;
    // Fit the narrower of the two angles: in a tall frame (9:16…) that is the horizontal one.
    const vertical = THREE.MathUtils.degToRad(camera.fov);
    const aspect = Number.isFinite(camera.aspect) && camera.aspect > 0 ? camera.aspect : 1;
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
    const distance = (frame.radius / Math.sin(Math.min(vertical, horizontal) / 2)) * 1.05;

    const v = view.current;
    fitted.current = { frame, frontYaw: front === "x" ? Math.PI / 2 : 0, distance };
    v.yaw = front === "x" ? Math.PI / 2 : 0;
    v.pitch = INITIAL_PITCH;
    v.distance = distance;
    v.minDistance = frame.radius * 0.3;
    v.maxDistance = distance * 6;
    v.target.copy(frame.target);
    pending.current = { yaw: 0, pitch: 0, zoom: 1 };
    shift.current = { x: 0, y: 0 };

    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
  }, [frame, front, resetSignal, get]);

  // The lens, as a photographer changes it: step back for a longer lens (closer for a wider
  // one) so the character keeps its size on screen — what changes is the perspective (a wide
  // lens close up exaggerates it, a long one from afar flattens it) and the background blur.
  // Zooming, by contrast, changes the size. Zoom level and saved views stay relative to the fit.
  useEffect(() => {
    const camera = get().camera as THREE.PerspectiveCamera;
    const previous = camera.fov;
    camera.fov = fov;
    const f = fitted.current;
    if (f && previous !== fov) {
      const half = (deg: number) => Math.tan(THREE.MathUtils.degToRad(deg) / 2);
      const k = half(previous) / half(fov);
      const v = view.current;
      v.distance *= k;
      v.minDistance *= k;
      v.maxDistance *= k;
      f.distance *= k;
      camera.near = f.distance / 100;
      camera.far = f.distance * 100;
    }
    camera.updateProjectionMatrix();
  }, [fov, get]);

  // The camera API for the Camera card.
  const controls = useMemo<CameraControls>(() => ({
    getView() {
      const f = fitted.current;
      if (!f) return null;
      const v = view.current;
      const offset = v.target.clone().sub(f.frame.target).divideScalar(f.frame.radius);
      return {
        yaw: wrapAngle(v.yaw - f.frontYaw),
        pitch: wrapAngle(v.pitch),
        zoom: v.distance / f.distance,
        pan: [offset.x, offset.y, offset.z],
        shift: { ...shift.current },
        fov: (get().camera as THREE.PerspectiveCamera).fov,
      };
    },
    setView(next, options) {
      const f = fitted.current;
      if (!f) return;
      const v = view.current;
      const p = pending.current;
      if (options?.instant) {
        // Land there on the next frame: nothing left to glide.
        if (next.yaw !== undefined) v.yaw = wrapAngle(next.yaw + f.frontYaw);
        if (next.pitch !== undefined) v.pitch = wrapAngle(next.pitch);
        if (next.zoom !== undefined) v.distance = THREE.MathUtils.clamp(next.zoom * f.distance, v.minDistance, v.maxDistance);
        pending.current = { yaw: 0, pitch: 0, zoom: 1 };
        if (next.pan) v.target.copy(f.frame.target).addScaledVector(new THREE.Vector3(...next.pan), f.frame.radius);
        if (next.shift) shift.current = { ...next.shift };
        return;
      }
      // Angles and distance glide there (the inertia drains the difference); the rest jumps.
      if (next.yaw !== undefined) p.yaw = wrapAngle(next.yaw + f.frontYaw - v.yaw);
      if (next.pitch !== undefined) p.pitch = wrapAngle(next.pitch - v.pitch);
      if (next.zoom !== undefined) {
        const distance = THREE.MathUtils.clamp(next.zoom * f.distance, v.minDistance, v.maxDistance);
        p.zoom = distance / v.distance;
      }
      if (next.pan) v.target.copy(f.frame.target).addScaledVector(new THREE.Vector3(...next.pan), f.frame.radius);
      if (next.shift) shift.current = { ...next.shift };
    },
  }), [get]);

  useEffect(() => {
    if (frame && initialView) controls.setView(initialView, { instant: true });
  }, [controls, frame, initialView]);

  useEffect(() => {
    if (frame) onReady?.(controls);
  }, [controls, frame, onReady]);

  // Pointer / wheel input on the canvas.
  useEffect(() => {
    const el = get().gl.domElement;
    el.style.touchAction = "none"; // let touch drags rotate instead of scrolling the page

    const pointers = new Map<number, { x: number; y: number }>();
    let mode: "rotate" | "pan" | "move" | null = null;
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

    /** Move the character with the cursor, in screen space. */
    const move = (dx: number, dy: number) => {
      const s = shift.current;
      // Keep at least a sliver of the model's centre on the canvas.
      s.x = THREE.MathUtils.clamp(s.x + dx / (el.clientWidth || 1), -0.5, 0.5);
      s.y = THREE.MathUtils.clamp(s.y + dy / height(), -0.5, 0.5);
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
        const panning = e.button === 1 || e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey;
        mode = panning ? "pan" : moveModeRef.current ? "move" : "rotate";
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
      else if (mode === "move") move(dx, dy);
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinchSpread = pointers.size >= 2 ? spread() : 0;
      if (pointers.size === 0) {
        mode = null;
        interacting.current = false;
      } else if (pointers.size === 1) {
        mode = moveModeRef.current ? "move" : "rotate";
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

  /**
   * A pan moves the orbit centre off the character, so a turntable spin would swing it around
   * the screen. Put the centre back on the character's vertical axis and turn the pan into a
   * lens shift instead: the character stays where it was in the frame and spins in place.
   */
  const recentre = (camera: THREE.PerspectiveCamera, size: { width: number; height: number }, frame: OrbitFrame) => {
    const v = view.current;
    const axis = new THREE.Vector3(frame.target.x, v.target.y, frame.target.z); // the height stays
    if (axis.distanceToSquared(v.target) < (frame.radius * 1e-3) ** 2) return;

    // The axis point in camera space, from where the camera is now.
    const local = axis.clone().sub(camera.position).applyQuaternion(camera.quaternion.clone().invert());
    const depth = -local.z;
    if (depth < v.minDistance) return; // the camera is too close / past it: leave the pan alone

    // Orbit the axis point from the same depth; the camera slides sideways by (local.x, local.y)…
    v.target.copy(axis);
    v.distance = depth;
    // …and the lens shift puts the character back where it was on screen.
    const halfHeight = depth * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const aspect = size.width / (size.height || 1);
    shift.current = {
      x: shift.current.x + local.x / (2 * halfHeight * aspect),
      y: shift.current.y - local.y / (2 * halfHeight),
    };
  };

  useFrame(({ camera, size }, delta) => {
    const v = view.current;
    const p = pending.current;
    // Frame-rate independent version of "apply DAMPING of what's left each 60 Hz frame".
    const step = 1 - Math.pow(1 - DAMPING, Math.min(delta, 0.1) * 60);

    if (autoRotate && !interacting.current) {
      // Spin around the character even after a pan moved it aside.
      if (fitted.current) recentre(camera as THREE.PerspectiveCamera, size, fitted.current.frame);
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

    // Lens shift: render the frame offset, so the model appears where it was dragged to.
    const cam = camera as THREE.PerspectiveCamera;
    const { x, y } = shift.current;
    if (x !== 0 || y !== 0) {
      cam.setViewOffset(size.width, size.height, -x * size.width, -y * size.height, size.width, size.height);
    } else if (cam.view?.enabled) {
      cam.clearViewOffset();
    }
  });

  return null;
}

/** Keep angles in (-π, π] so they never lose float precision after many turns. */
function wrapAngle(a: number) {
  return a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
}
