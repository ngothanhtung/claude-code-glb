"use client";

import { useRef } from "react";
import { ContactShadows } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { ViewerSettings } from "./types";

/**
 * What grounds the character (models are ~2 units tall, standing on y = 0):
 *
 * - Ambient: a wide, soft contact shadow — light blocked by the body from the whole sky.
 * - Contact: a tight, dark one from only what touches the floor (soles), right under the feet.
 *   This is what makes a character stand rather than float.
 * - Cast: the shadow of a key light (the sun of the background photo), long and directional.
 *   Its direction is set relative to the camera, so it keeps matching the (flat) background
 *   image while the camera orbits.
 *
 * None of them light the model: the cast light has no intensity and the model doesn't receive
 * shadows, so its look stays the HDRI's.
 */
export function GroundShadows({
  settings,
  modelKey,
  animated,
}: {
  settings: ViewerSettings;
  /** Changes with the model: baked shadows re-render. */
  modelKey: string;
  /** Animated models re-render the contact shadows every frame; static ones bake them once. */
  animated: boolean;
}) {
  const frames = animated ? Infinity : 1;
  return (
    <>
      {settings.shadow && (
        <>
          <ContactShadows
            key={`ambient-${modelKey}-${animated}-${settings.shadowSoftness}`}
            frames={frames}
            opacity={settings.shadowOpacity}
            scale={6}
            resolution={1024}
            blur={settings.shadowSoftness}
            far={3}
          />
          {settings.shadowContact > 0 && (
            <ContactShadows
              key={`contact-${modelKey}-${animated}`}
              frames={frames}
              position={[0, 0.001, 0]}
              opacity={settings.shadowContact}
              scale={3}
              resolution={1024}
              blur={0.6}
              // Only the bottom ~6 % of the figure: soles and whatever rests on the floor.
              far={0.12}
            />
          )}
        </>
      )}
      {settings.castShadow && <CastShadow settings={settings} />}
    </>
  );
}

/** Where the cast light comes from, in words (0° = from the camera, 90° = from the right). */
export function lightSideLabel(degrees: number) {
  const sides = ["front", "front-right", "right", "back-right", "back", "back-left", "left", "front-left"];
  return sides[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

const LIGHT_DISTANCE = 15;
// Scratch vectors for the per-frame light placement (one cast shadow at a time).
const toCamera = new THREE.Vector3();
const right = new THREE.Vector3();
/** Half size of the area the cast shadow can fall in (a low sun throws long shadows). */
const SHADOW_EXTENT = 7;

function CastShadow({ settings }: { settings: ViewerSettings }) {
  const light = useRef<THREE.DirectionalLight>(null);

  // Follow the camera: the light keeps its place relative to the picture.
  useFrame(({ camera }) => {
    const l = light.current;
    if (!l) return;
    toCamera.set(camera.position.x, 0, camera.position.z);
    if (toCamera.lengthSq() < 1e-6) toCamera.set(0, 0, 1); // looking straight down
    toCamera.normalize();
    right.set(toCamera.z, 0, -toCamera.x); // camera's right on the floor
    const azimuth = THREE.MathUtils.degToRad(settings.castDirection);
    const elevation = THREE.MathUtils.degToRad(settings.castElevation);
    const horizontal = toCamera.multiplyScalar(Math.cos(azimuth)).addScaledVector(right, Math.sin(azimuth));
    l.position
      .copy(horizontal)
      .multiplyScalar(Math.cos(elevation))
      .setY(Math.sin(elevation))
      .multiplyScalar(LIGHT_DISTANCE);
  });

  return (
    <>
      <directionalLight
        ref={light}
        intensity={0}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-radius={settings.castSoftness}
        shadow-blurSamples={16}
        // Variance shadow maps also draw the receiving floor into the (half-float) map, so the
        // floor is compared with its own rounded depth: errors up to ~0.00025 of the depth range,
        // which the light-bleeding cut turns into dark stripes. Bias past that (≈3 cm on a 2-unit
        // model — the soft shadow and contact shadows hide it).
        shadow-bias={-0.001}
        shadow-camera-left={-SHADOW_EXTENT}
        shadow-camera-right={SHADOW_EXTENT}
        shadow-camera-top={SHADOW_EXTENT}
        shadow-camera-bottom={-SHADOW_EXTENT}
        shadow-camera-near={1}
        shadow-camera-far={LIGHT_DISTANCE * 2}
      />
      {/* Shows only the shadow: transparent everywhere else, over the background image. */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.0005} receiveShadow>
        <planeGeometry args={[SHADOW_EXTENT * 2, SHADOW_EXTENT * 2]} />
        <shadowMaterial transparent opacity={settings.castOpacity} depthWrite={false} />
      </mesh>
    </>
  );
}
