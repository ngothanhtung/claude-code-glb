/**
 * Layout of the model library, shared by server and browser code (no Node imports, so client
 * components can use it). One folder per model, named by its id (file name without .glb):
 *
 *   public/assets/models/data.json                  gallery order (see asset-manifest.ts)
 *   public/assets/models/<id>/<id>.glb              the model
 *   public/assets/models/<id>/thumb.webp            its gallery thumbnail
 *   public/assets/models/<id>/animations/<name>.glb its motion library (see animation-library.ts)
 */

/** The library folder, relative to public/ (also its URL path). */
export const MODELS_PATH = "assets/models";
export const THUMBNAIL_FILE = "thumb.webp";
export const ANIMATIONS_FOLDER = "animations";

const folderUrl = (id: string) => `/${MODELS_PATH}/${encodeURIComponent(id)}`;

export const assetUrl = (assetName: string) => `${folderUrl(assetId(assetName))}/${encodeURIComponent(assetName)}`;

/** `version` (thumbnail mtime) busts the browser cache when a thumbnail is re-rendered. */
export const thumbnailUrl = (assetName: string, version: number) =>
  `${folderUrl(assetId(assetName))}/${THUMBNAIL_FILE}?v=${version}`;

/** URL of a model's animations folder. */
export const animationsUrl = (id: string) => `${folderUrl(id)}/${ANIMATIONS_FOLDER}`;

/** Where a model's files are, for messages: `public/assets/models/<id>`. */
export const modelFolderLabel = (id: string) => `public/${MODELS_PATH}/${id}`;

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
