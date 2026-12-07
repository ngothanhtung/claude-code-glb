/**
 * Image-based lighting presets (Poly Haven CC0 HDRIs, 1K — lighting only, never shown as a backdrop).
 * The first group mirrors Tripo's "Surrounding" list; the others add seasonal and outdoor moods.
 */
const PRESETS = {
  // Basic
  beach: { label: "Beach", group: "basic", file: "/hdri/spiaggia_di_mondello_1k.hdr" },
  desert: { label: "Desert", group: "basic", file: "/hdri/goegap_1k.hdr" },
  forest: { label: "Forest", group: "basic", file: "/hdri/je_gray_02_1k.hdr" },
  interior: { label: "Interior", group: "basic", file: "/hdri/lebombo_1k.hdr" },
  night: { label: "Night", group: "basic", file: "/hdri/cobblestone_street_night_1k.hdr" },
  studio: { label: "Studio", group: "basic", file: "/hdri/studio_small_09_1k.hdr" },
  // Seasons
  spring: { label: "Spring", group: "seasons", file: "/hdri/meadow_2_1k.hdr" },
  summer: { label: "Summer", group: "seasons", file: "/hdri/sunflowers_1k.hdr" },
  autumn: { label: "Autumn", group: "seasons", file: "/hdri/autumn_forest_04_1k.hdr" },
  winter: { label: "Winter", group: "seasons", file: "/hdri/snowy_forest_path_01_1k.hdr" },
  // Nature
  mountain: { label: "Mountain", group: "nature", file: "/hdri/alps_field_1k.hdr" },
  lake: { label: "Lake", group: "nature", file: "/hdri/lakeside_1k.hdr" },
  mistyPines: { label: "Misty pines", group: "nature", file: "/hdri/misty_pines_1k.hdr" },
  rainforest: { label: "Rainforest", group: "nature", file: "/hdri/rainforest_trail_1k.hdr" },
  sunset: { label: "Sunset", group: "nature", file: "/hdri/grasslands_sunset_1k.hdr" },
} as const;

export type LightingId = keyof typeof PRESETS;
export type LightingGroup = (typeof PRESETS)[LightingId]["group"];

export const LIGHTING: Record<LightingId, { label: string; group: LightingGroup; file: string }> = PRESETS;
export const LIGHTING_IDS = Object.keys(LIGHTING) as LightingId[];

export const LIGHTING_GROUPS: { id: LightingGroup; label: string }[] = [
  { id: "basic", label: "Basic" },
  { id: "seasons", label: "Seasons" },
  { id: "nature", label: "Nature" },
];
