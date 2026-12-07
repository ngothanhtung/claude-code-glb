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
};

export type ModelStats = {
  meshes: number;
  materials: number;
  vertices: number;
  triangles: number;
  textures: number;
  animations: string[];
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
};
