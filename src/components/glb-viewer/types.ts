import type { LightingId } from "./lighting";

export type ViewerSettings = {
  autoRotate: boolean;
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
  showGrid: true,
  clay: false,
  exposure: 1,
  envIntensity: 1,
  envRotation: 0,
  lighting: "studio",
  infoExpanded: false,
};
