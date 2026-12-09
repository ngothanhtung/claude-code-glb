/**
 * Layout of the asset library, shared by server and browser code (no Node imports).
 *
 * Cloud Storage for Firebase:
 *   assets/models/<id>/<id>.glb               a model (id = file name without .glb)
 *   assets/models/<id>/thumb.webp             its gallery thumbnail
 *   assets/models/<id>/animations/<name>.glb  its motion library (see animation-library.ts)
 *   assets/models/<id>/backgrounds/<file>     its own backgrounds (see backgrounds.ts)
 *   assets/backgrounds/<file>                 shared backgrounds, for every model
 *
 * Firestore indexes them with their download links, so pages never have to list the bucket:
 *   models/<id>                               the library (see manifest-store.ts)
 *   models/<id>/animations/<name>             its animations
 *   models/<id>/backgrounds/<file>            its own backgrounds
 *   models/<id>/settings/viewer               its saved look (see model-settings.ts)
 *   backgrounds/<file>                        the shared backgrounds
 */

export const MODELS_PATH = "assets/models";
export const BACKGROUNDS_PATH = "assets/backgrounds";
export const THUMBNAIL_FILE = "thumb.webp";
export const ANIMATIONS_FOLDER = "animations";
export const BACKGROUNDS_FOLDER = "backgrounds";

/** Firestore subcollection of a model's animations / own backgrounds (`id` = asset id). */
export const modelAnimationsCollection = (id: string) => `models/${id}/${ANIMATIONS_FOLDER}`;
export const modelBackgroundsCollection = (id: string) => `models/${id}/${BACKGROUNDS_FOLDER}`;
export const modelSettingsCollection = (id: string) => `models/${id}/settings`;

/** Where a library model's files live in the bucket. `name` is the .glb file name. */
export function storagePaths(name: string) {
  const folder = `${MODELS_PATH}/${assetId(name)}`;
  return {
    folder,
    model: `${folder}/${name}`,
    thumbnail: `${folder}/${THUMBNAIL_FILE}`,
    animation: (animation: string) => `${folder}/${ANIMATIONS_FOLDER}/${animation}.glb`,
    backgrounds: `${folder}/${BACKGROUNDS_FOLDER}`,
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
