import type { LightingId } from "./lighting";
import type { FrameId } from "./look";

export type ViewerSettings = {
  autoRotate: boolean;
  /** Auto rotate speed in turns per minute. */
  autoRotateSpeed: number;
  showGrid: boolean;
  /** Replace all materials with a plain gray clay material (geometry-only view) */
  clay: boolean;
  exposure: number;
  envIntensity: number;
  /** Degrees around the Y axis */
  envRotation: number;
  lighting: LightingId;
  /** Model info panel expanded (collapsed shows only the name and a one-line summary). */
  infoExpanded: boolean;
  /** Contact shadow under the model. */
  shadow: boolean;
  /** 0–1. */
  shadowOpacity: number;
  /** Blur of the contact shadow (0 = hard). */
  shadowSoftness: number;
  /** 0–1: the dark shadow right under the feet (what touches the floor); 0 = off. */
  shadowContact: number;
  /** A key light's shadow on the floor (like the sun of the background photo). */
  castShadow: boolean;
  /** Where that light comes from, degrees around the model relative to the camera: 0 = from the camera, 90 = from the right, 180 = from behind. */
  castDirection: number;
  /** Its height above the horizon, degrees (low = long shadow). */
  castElevation: number;
  /** 0–1. */
  castOpacity: number;
  /** Blur radius of the cast shadow. */
  castSoftness: number;
  /** Vertical field of view of the camera, degrees. */
  fov: number;
  /** "Focus": use the focal length (`fov`); off: a standard view (STANDARD_FOV). Independent of the blur. */
  lens: boolean;
  /** "Blur": blur the background image like a lens focused on the character (off: it stays sharp). */
  lensBlur: boolean;
  /** Lens aperture (f-number): with the focal length, how much the background image blurs. */
  aperture: number;
  /** White balance in kelvin (6500 = neutral; lower cooler, higher warmer). */
  temperature: number;
  /** Shape of the picture: the stage shows it framed, screenshots come out in it. */
  frame: FrameId;
};

export type ModelStats = {
  meshes: number;
  materials: number;
  vertices: number;
  triangles: number;
  textures: number;
  /** Clips stored in the file. */
  animations: string[];
  /** Bones in the model's skeleton(s); 0 when it isn't rigged. */
  bones: number;
  /** Carries a Tripo rig: animations from the character's motion library can play on it. */
  tripoRig: boolean;
  size: { x: number; y: number; z: number };
};

export const DEFAULT_SETTINGS: ViewerSettings = {
  autoRotate: false,
  autoRotateSpeed: 1.5,
  showGrid: true,
  clay: false,
  exposure: 1,
  envIntensity: 1,
  envRotation: 0,
  lighting: "studio",
  infoExpanded: false,
  shadow: true,
  shadowOpacity: 0.5,
  shadowSoftness: 2.4,
  shadowContact: 0.7,
  castShadow: false,
  castDirection: 135,
  castElevation: 45,
  castOpacity: 0.45,
  castSoftness: 4,
  fov: 40,
  lens: true,
  lensBlur: true,
  aperture: 16,
  temperature: 6500,
  frame: "free",
};
