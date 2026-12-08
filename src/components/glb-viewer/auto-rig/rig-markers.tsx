"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { boneSpecs, MARKER_IDS, MARKER_LABELS, type BodyAxes, type MarkerId, type Markers } from "./rig-template";

export type RigMarkersProps = {
  markers: Markers;
  axes: BodyAxes;
  /** Body height in root units (marker size, bone lengths). */
  height: number;
  /** The model, for snapping a dropped marker into the middle of the part under it. */
  model: THREE.Object3D;
  snap: boolean;
  /** Called when a drag ends (and after snapping). */
  onMove: (id: MarkerId, position: THREE.Vector3) => void;
};

const COLORS = { center: "#fbbf24", L: "#38bdf8", R: "#f472b6" } as const;
const colorOf = (id: MarkerId) => (id.startsWith("L_") ? COLORS.L : id.startsWith("R_") ? COLORS.R : COLORS.center);
/** Thinnest body part a joint can snap into, as a share of body height (thinner = cloth). */
const MIN_PART_THICKNESS = 0.03;
/**
 * Markers on thin parts that touch the body (fingertips resting on a hip): snap just under the
 * first surface, this deep (share of body height), instead of into the middle of what is behind.
 */
const SURFACE_DEPTH: Partial<Record<MarkerId, number>> = { L_hand: 0.008, R_hand: 0.008 };
/** How close (CSS px) the pointer must be to grab a marker. */
const GRAB_RADIUS = 14;

/**
 * Joint markers drawn over the model (no depth test) with the bones they make. Drag a marker to
 * move it in the view plane; on release it can snap to the middle of the body part under it
 * (between where the view ray enters and leaves the surface, skipping thin cloth). Rotate the view between drags to
 * fix depth. Dragging a marker never orbits the camera: grabs are caught before the controls.
 *
 * Rendered in the model's root space (next to the scene object, inside the layout transform).
 */
export function RigMarkers({ markers, axes, height, model, snap, onMove }: RigMarkersProps) {
  const { gl, camera } = useThree();
  const group = useRef<THREE.Group>(null);
  const [draft, setDraft] = useState<{ id: MarkerId; position: THREE.Vector3 } | null>(null);
  const [hovered, setHovered] = useState<MarkerId | null>(null);
  const shown = useMemo(
    () => (draft ? { ...markers, [draft.id]: draft.position } : markers),
    [markers, draft],
  );

  // Latest values for the DOM listeners below (registered once).
  const live = useRef({ shown, snap, onMove, height });
  useEffect(() => {
    live.current = { shown, snap, onMove, height };
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const host = canvas.parentElement ?? canvas;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const toWorld = () => group.current!.matrixWorld;
    const toRoot = () => group.current!.matrixWorld.clone().invert();
    /** Root units → world units (the layout scales the model to a fixed size). */
    const worldScale = () => group.current!.matrixWorld.getMaxScaleOnAxis();

    const pointerNdc = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      return rect;
    };

    /** Marker under the pointer (nearest on screen within GRAB_RADIUS). */
    const pick = (e: PointerEvent): MarkerId | null => {
      if (!group.current) return null;
      const rect = pointerNdc(e);
      let best: MarkerId | null = null;
      let bestD = GRAB_RADIUS;
      const p = new THREE.Vector3();
      for (const id of MARKER_IDS) {
        p.copy(live.current.shown[id]).applyMatrix4(toWorld()).project(camera);
        if (p.z > 1) continue; // behind the camera
        const dx = ((p.x - ndc.x) / 2) * rect.width;
        const dy = ((p.y - ndc.y) / 2) * rect.height;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = id;
        }
      }
      return best;
    };

    let drag: { id: MarkerId; plane: THREE.Plane; position: THREE.Vector3 } | null = null;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const id = pick(e);
      if (!id) return;
      // Ours: keep it from the orbit controls (they listen on the canvas, below this element).
      e.stopPropagation();
      e.preventDefault();
      const world = live.current.shown[id].clone().applyMatrix4(toWorld());
      const normal = camera.getWorldDirection(new THREE.Vector3());
      drag = { id, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, world), position: live.current.shown[id].clone() };
      host.style.cursor = "grabbing";
      window.addEventListener("pointermove", onDragMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    const onDragMove = (e: PointerEvent) => {
      if (!drag) return;
      pointerNdc(e);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (!hit) return;
      drag.position = hit.applyMatrix4(toRoot());
      setDraft({ id: drag.id, position: drag.position });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!drag) return;
      const { id } = drag;
      let position = drag.position;
      if (live.current.snap) position = snapToPart(id, position) ?? position;
      drag = null;
      host.style.cursor = "";
      setDraft(null);
      live.current.onMove(id, position);
    };

    /** Middle of the first stretch of the model the view ray passes through at `position`. */
    const snapToPart = (id: MarkerId, position: THREE.Vector3): THREE.Vector3 | null => {
      const world = position.clone().applyMatrix4(toWorld());
      const origin = camera.getWorldPosition(new THREE.Vector3());
      raycaster.set(origin, world.clone().sub(origin).normalize());
      // Back faces too, to find where the ray leaves the part.
      const sides: [THREE.Material, THREE.Side][] = [];
      model.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            sides.push([m, m.side]);
            m.side = THREE.DoubleSide;
          }
        }
      });
      const hits = raycaster.intersectObject(model, true);
      sides.forEach(([m, side]) => (m.side = side));
      const scale = live.current.height * worldScale();
      const depth = SURFACE_DEPTH[id];
      if (depth !== undefined) {
        if (hits.length < 2) return null;
        const along = Math.min(depth * scale, (hits[1].distance - hits[0].distance) / 2);
        return raycaster.ray.at(hits[0].distance + along, new THREE.Vector3()).applyMatrix4(toRoot());
      }
      // Entry/exit pairs along the ray. Skip thin shells — skirt panels, capes, sleeves hanging
      // in front of a limb — and take the first part thick enough to hold a joint.
      const minThickness = MIN_PART_THICKNESS * scale;
      for (let i = 0; i + 1 < hits.length; i += 2) {
        if (hits[i + 1].distance - hits[i].distance >= minThickness) {
          return hits[i].point.clone().add(hits[i + 1].point).multiplyScalar(0.5).applyMatrix4(toRoot());
        }
      }
      return null;
    };

    const onHover = (e: PointerEvent) => {
      if (drag || e.buttons) return;
      const id = pick(e);
      setHovered(id);
      host.style.cursor = id ? "grab" : "";
    };

    host.addEventListener("pointerdown", onDown, { capture: true });
    host.addEventListener("pointermove", onHover);
    return () => {
      host.removeEventListener("pointerdown", onDown, { capture: true });
      host.removeEventListener("pointermove", onHover);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      host.style.cursor = "";
    };
  }, [gl, camera, model]);

  const bones = useMemo(() => {
    const specs = boneSpecs(shown, axes, height).filter((s) => s.deform);
    const points = new Float32Array(specs.length * 6);
    specs.forEach((s, i) => {
      s.head.toArray(points, i * 6);
      s.tail.toArray(points, i * 6 + 3);
    });
    return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(points, 3));
  }, [shown, axes, height]);
  useEffect(() => () => bones.dispose(), [bones]);

  const radius = height * 0.011;
  const active = draft?.id ?? hovered;

  return (
    <group ref={group}>
      <lineSegments geometry={bones} renderOrder={998}>
        <lineBasicMaterial color="#e2e8f0" transparent opacity={0.75} depthTest={false} />
      </lineSegments>
      {MARKER_IDS.map((id) => (
        <mesh key={id} position={shown[id]} renderOrder={999} scale={id === active ? 1.5 : 1}>
          <sphereGeometry args={[radius, 16, 12]} />
          <meshBasicMaterial color={colorOf(id)} transparent opacity={0.95} depthTest={false} />
        </mesh>
      ))}
      {active && (
        <Html position={shown[active]} center zIndexRange={[20, 10]} style={{ pointerEvents: "none" }}>
          <div className="-translate-y-6 rounded-md bg-black/80 px-2 py-0.5 text-xs whitespace-nowrap text-white">
            {MARKER_LABELS[active]}
          </div>
        </Html>
      )}
    </group>
  );
}
