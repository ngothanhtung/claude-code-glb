/**
 * URL/file-name conventions for public/assets, shared by server and browser code.
 * No Node imports here so client components can use it.
 */

/** Thumbnails live next to the models: public/assets/thumbs/<model>.glb.webp */
export const THUMBNAIL_DIR = "thumbs";

export const thumbnailFileName = (assetName: string) => `${assetName}.webp`;

export const assetUrl = (assetName: string) => `/assets/${encodeURIComponent(assetName)}`;

/** `version` (thumbnail mtime) busts the browser cache when a thumbnail is re-rendered. */
export const thumbnailUrl = (assetName: string, version: number) =>
  `/assets/${THUMBNAIL_DIR}/${encodeURIComponent(thumbnailFileName(assetName))}?v=${version}`;

/**
 * Which horizontal axis a model faces, used for the default camera / thumbnail view.
 * glTF convention (and most tools) is +Z, but Tripo exports observed so far face +X,
 * so a front view of those has to look down the X axis.
 */
export type FrontAxis = "x" | "z";

export const modelFrontAxis = (fileName: string): FrontAxis => (/^tripo_/i.test(fileName) ? "x" : "z");

/** Route id of a library model: its file name without ".glb" (file names are already URL-safe). */
export const assetId = (assetName: string) => assetName.replace(/\.glb$/i, "");

export const assetNameFromId = (id: string) => `${id}.glb`;

/** Detail page of a library model. */
export const modelHref = (assetName: string) => `/models/${encodeURIComponent(assetId(assetName))}`;
