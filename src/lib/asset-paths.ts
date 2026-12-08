/**
 * Layout of the asset library in Cloud Storage for Firebase, shared by server and browser
 * code (no Node imports). The same paths the files used to have under public/:
 *
 *   assets/models/<id>/<id>.glb               a model (id = file name without .glb)
 *   assets/models/<id>/thumb.webp             its gallery thumbnail
 *   assets/models/<id>/animations/<name>.glb  its motion library (see animation-library.ts)
 *   assets/backgrounds/<file>                 preset backgrounds (see backgrounds.ts)
 *
 * Firestore indexes them (collections "models", "animations", "backgrounds") with their
 * download links, so pages never have to list the bucket.
 */

export const MODELS_PATH = "assets/models";
export const BACKGROUNDS_PATH = "assets/backgrounds";
export const THUMBNAIL_FILE = "thumb.webp";
export const ANIMATIONS_FOLDER = "animations";

/** Where a library model's files live in the bucket. `name` is the .glb file name. */
export function storagePaths(name: string) {
  const folder = `${MODELS_PATH}/${assetId(name)}`;
  return {
    folder,
    model: `${folder}/${name}`,
    thumbnail: `${folder}/${THUMBNAIL_FILE}`,
    animation: (animation: string) => `${folder}/${ANIMATIONS_FOLDER}/${animation}.glb`,
  };
}

/** Where a model's files are, for messages: `assets/models/<id>`. */
export const modelFolderLabel = (id: string) => `${MODELS_PATH}/${id}`;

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
