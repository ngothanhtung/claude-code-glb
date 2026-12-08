"use client";

import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Chain } from "./chains";

export type ChainEditorProps = {
  /** Finished chains (drawn for reference). */
  chains: Chain[];
  /** Points of the chain being drawn, or null when not drawing. */
  draft: THREE.Vector3[] | null;
  /** Body height in root units (sizes, cloth thickness). */
  height: number;
  /** A click on the model while drawing: the new point (root space). */
  onAddPoint: (point: THREE.Vector3) => void;
};

/** Thicker than this (share of body height) is a body part: the point goes just under its surface. */
const CLOTH_THICKNESS = 0.03;
/** Pointer travel (CSS px) under which a press-release is a click, not an orbit drag. */
const CLICK_SLOP = 5;

/**
 * Draws the bone chains while they are edited, and — while drawing one — turns clicks on the
 * model into chain points. A point lands in the middle of thin cloth under the pointer (between
 * where the view ray enters and leaves it), or just under the surface of a thick part. Dragging
 * still orbits the camera. Rendered in the model's root space, inside the layout transform.
 */
export function ChainEditor({ chains, draft, height, model, onAddPoint }: ChainEditorProps & { model: THREE.Object3D }) {
  const { gl, camera } = useThree();
  const group = useRef<THREE.Group>(null);
  const live = useRef({ drawing: draft !== null, onAddPoint, height });
  useEffect(() => {
    live.current = { drawing: draft !== null, onAddPoint, height };
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const raycaster = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;

    const onDown = (e: PointerEvent) => {
      down = e.button === 0 && live.current.drawing ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      if (!down || !group.current || !live.current.drawing) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > CLICK_SLOP) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const point = pointUnder(raycaster, model, live.current.height * CLOTH_THICKNESS * group.current.matrixWorld.getMaxScaleOnAxis());
      if (point) live.current.onAddPoint(point.applyMatrix4(group.current.matrixWorld.clone().invert()));
    };

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
    };
  }, [gl, camera, model]);

  const lines = useMemo(() => {
    const all = [...chains.map((c) => ({ points: c.points, draft: false })), ...(draft ? [{ points: draft, draft: true }] : [])];
    return all.map(({ points, draft: isDraft }) => ({
      draft: isDraft,
      points,
      geometry: new THREE.BufferGeometry().setFromPoints(points.flatMap((p, k) => (k > 0 ? [points[k - 1], p] : []))),
    }));
  }, [chains, draft]);
  useEffect(() => () => lines.forEach((l) => l.geometry.dispose()), [lines]);

  const radius = height * 0.008;
  return (
    <group ref={group}>
      {lines.map((line, i) => (
        <group key={i}>
          <lineSegments geometry={line.geometry} renderOrder={998}>
            <lineBasicMaterial color={line.draft ? "#fbbf24" : "#38bdf8"} depthTest={false} transparent />
          </lineSegments>
          {line.points.map((p, k) => (
            <mesh key={k} position={p} renderOrder={999} scale={k === 0 ? 1.4 : 1}>
              <sphereGeometry args={[radius, 12, 8]} />
              <meshBasicMaterial color={line.draft ? "#fbbf24" : "#38bdf8"} depthTest={false} transparent opacity={0.95} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

/** World point for a chain joint under the ray: mid-cloth, or just inside a thick part. */
function pointUnder(raycaster: THREE.Raycaster, model: THREE.Object3D, clothThickness: number): THREE.Vector3 | null {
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
  if (hits.length === 0) return null;
  if (hits.length > 1 && hits[1].distance - hits[0].distance < clothThickness) {
    return hits[0].point.clone().add(hits[1].point).multiplyScalar(0.5);
  }
  return raycaster.ray.at(hits[0].distance + clothThickness * 0.15, new THREE.Vector3());
}
