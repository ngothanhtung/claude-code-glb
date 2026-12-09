"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { ViewerSettings } from "./types";

/* ---------- lens: background blur (depth of field) ---------- */

/** Full stops a lens offers, widest first. */
export const F_STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16, 22] as const;

/** 35 mm-equivalent focal length of a vertical field of view (24 mm frame height). */
export const focalLength = (fov: number) => Math.round(12 / Math.tan(THREE.MathUtils.degToRad(fov) / 2));

/**
 * How much the background image blurs, as a share of the picture height — like a real lens
 * focused on the character: the blur disc grows with the square of the focal length and with
 * the aperture (1 / f-number). 50 mm f/2.8 ≈ 1.2 %, 85 mm f/1.4 ≈ 7 %, 24 mm f/16 ≈ none.
 */
export function backgroundBlur(fov: number, fNumber: number): number {
  const share = 0.012 * (focalLength(fov) / 50) ** 2 * (2.8 / fNumber);
  return Math.min(share, 0.08);
}

/** Field of view with Focus (the focal length) off: a standard, natural-looking view (≈ 33 mm). */
export const STANDARD_FOV = 40;

/** The camera's field of view: the lens's, or the standard one with the lens off. */
export const lensFov = (s: Pick<ViewerSettings, "lens" | "fov">) => (s.lens ? s.fov : STANDARD_FOV);

/** Background blur (share of the picture height), with the focal length in use; none with Blur off. */
export const lensBlurShare = (s: Pick<ViewerSettings, "lens" | "lensBlur" | "fov" | "aperture">) =>
  s.lensBlur ? backgroundBlur(lensFov(s), s.aperture) : 0;

/* ---------- white balance (colour temperature) ---------- */

/** No correction. */
export const NEUTRAL_KELVIN = 6500;

/** Linear RGB of a black body at `kelvin` (Tanner Helland's fit), each channel 0–1. */
function blackBody(kelvin: number): [number, number, number] {
  const t = kelvin / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map((c) => (THREE.MathUtils.clamp(c, 1, 255) / 255) ** 2.2) as [number, number, number];
}

/**
 * Channel gains for a white balance set to `kelvin`, like a camera or Lightroom's Temp: below
 * 6500 K the picture turns cooler (bluer), above it warmer. Brightness is kept.
 */
export function whiteBalance(kelvin: number): THREE.Vector3 {
  // Telling the camera the light was `kelvin` divides that colour out: a higher setting
  // (bluer light assumed) boosts red, so the picture warms up — as in Lightroom.
  const neutral = blackBody(NEUTRAL_KELVIN);
  const light = blackBody(kelvin);
  const [r, g, b] = neutral.map((n, i) => n / light[i]);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return new THREE.Vector3(r / luma, g / luma, b / luma);
}

/** One uniform shared by every patched material: moving the slider recompiles nothing. */
const WHITE_BALANCE = { value: new THREE.Vector3(1, 1, 1) };

function patch(material: THREE.Material) {
  if (material.userData.whiteBalance) return;
  material.userData.whiteBalance = true;
  const before = material.onBeforeCompile.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    if (!shader.fragmentShader.includes("#include <tonemapping_fragment>")) return;
    shader.uniforms.uWhiteBalance = WHITE_BALANCE;
    shader.fragmentShader = `uniform vec3 uWhiteBalance;\n${shader.fragmentShader.replace(
      "#include <tonemapping_fragment>",
      // In linear light, before tone mapping: like a camera's white balance.
      "gl_FragColor.rgb *= uWhiteBalance;\n#include <tonemapping_fragment>",
    )}`;
  };
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}|white-balance`;
  material.needsUpdate = true;
}

/**
 * Colour temperature of the render (model, reflections, shadow); the background image is left
 * alone. Materials are patched only once the temperature leaves neutral, so the default costs
 * nothing; new materials (another model, white model mode) are picked up as they appear.
 */
export function WhiteBalance({ kelvin }: { kelvin: number }) {
  const scene = useThree((s) => s.scene);
  const active = kelvin !== NEUTRAL_KELVIN;

  useEffect(() => {
    WHITE_BALANCE.value.copy(active ? whiteBalance(kelvin) : new THREE.Vector3(1, 1, 1));
  }, [kelvin, active]);

  const frames = useRef(0);
  useFrame(() => {
    if (!active || frames.current++ % 15 !== 0) return; // a few times a second is plenty
    scene.traverse((object) => {
      const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(material)) material.forEach(patch);
      else if (material) patch(material);
    });
  });

  return null;
}

/* ---------- frame: the picture's aspect ratio (preview and screenshot) ---------- */

/**
 * Picture shapes offered for a shot; `ratio` is width / height. Free (null) takes the shape of
 * the background image, or fills the stage when there is none.
 */
export const FRAMES = [
  { id: "free", label: "Free", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "5:7", label: "5:7", ratio: 5 / 7 },
  { id: "3:4", label: "3:4", ratio: 3 / 4 },
  { id: "2:3", label: "2:3", ratio: 2 / 3 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
] as const;
export type FrameId = (typeof FRAMES)[number]["id"];

export const isFrameId = (id: unknown): id is FrameId => FRAMES.some((f) => f.id === id);
/** The picture's ratio for a frame; Free follows the background image (`backgroundRatio`), or null = the whole stage. */
export const frameRatio = (id: FrameId, backgroundRatio: number | null = null): number | null =>
  FRAMES.find((f) => f.id === id)?.ratio ?? backgroundRatio;

/** Margin around a framed picture on the stage, px. */
const FRAME_MARGIN = 24;

/** The largest rectangle of `ratio` centred on the stage (inside a margin); the whole stage for Free. */
export function frameRect(stage: { width: number; height: number }, ratio: number | null) {
  if (!ratio || stage.width <= 0 || stage.height <= 0) return { left: 0, top: 0, width: stage.width, height: stage.height };
  const availW = Math.max(stage.width - 2 * FRAME_MARGIN, 1);
  const availH = Math.max(stage.height - 2 * FRAME_MARGIN, 1);
  const width = Math.min(availW, availH * ratio);
  const height = width / ratio;
  return { left: (stage.width - width) / 2, top: (stage.height - height) / 2, width, height };
}

/** Screenshots are rendered with at least this many pixels on their long side. */
export const SCREENSHOT_LONG_EDGE = 2400;

/** Pixel ratio a screenshot is rendered at: the screen's (up to 2×), raised to reach SCREENSHOT_LONG_EDGE (up to 4×). */
export function screenshotScale(width: number, height: number, devicePixelRatio = 1) {
  const longEdge = Math.max(width, height, 1);
  return Math.min(Math.max(Math.min(devicePixelRatio, 2), SCREENSHOT_LONG_EDGE / longEdge), 4);
}
