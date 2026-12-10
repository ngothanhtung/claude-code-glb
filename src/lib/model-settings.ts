/**
 * A model's saved look — the viewer's right-panel settings and its background choice — in one
 * document of the model's "settings" subcollection:
 *
 *   models/<id>/settings/viewer   { settings: { lighting, exposure, fov, frame, shadow… },
 *                                   background: { kind: "own" | "shared", file } | { kind: "none" } | null,
 *                                   camera: { yaw, pitch, zoom, pan, shift, fov } | null,
 *                                   updatedAt, updatedBy }
 *
 * Editors save it from the viewer (the camera only with the panel's Save button); everyone
 * (guests, share links) opens the model with it.
 * `settings` is stored as given (flat values only); the viewer validates it when loading, so
 * settings added later simply fall back to their defaults.
 */

import { modelSettingsCollection } from "./asset-paths.ts";
import { commit, getDocument } from "./firestore-rest.ts";

const DOC = "viewer";
const MAX_KEYS = 60;

export type BackgroundChoice = { kind: "own" | "shared"; file: string } | { kind: "none" };

/**
 * The camera set-up the model opens with — same shape as the viewer's CameraView
 * (free-orbit-controls.tsx): angles relative to the model's front, zoom and pan relative to
 * its framed size, so it fits any screen.
 */
export type SavedCamera = {
  yaw: number;
  pitch: number;
  zoom: number;
  pan: [number, number, number];
  shift: { x: number; y: number };
  fov: number;
};

export type ModelLook = {
  settings: Record<string, string | number | boolean>;
  background: BackgroundChoice | null;
  camera: SavedCamera | null;
  updatedAt: string | null;
};

const isModelId = (id: string) => /^[A-Za-z0-9._-]+$/.test(id) && !id.startsWith(".");

function parseSettings(raw: unknown): Record<string, string | number | boolean> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    ([key, value]) =>
      /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key) &&
      (typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value)) ||
        (typeof value === "string" && value.length <= 100)),
  ) as [string, string | number | boolean][];
  return entries.length > 0 && entries.length <= MAX_KEYS ? Object.fromEntries(entries) : null;
}

function parseBackground(raw: unknown): BackgroundChoice | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return undefined;
  const choice = raw as { kind?: unknown; file?: unknown };
  if (choice.kind === "none") return { kind: "none" };
  if ((choice.kind === "own" || choice.kind === "shared") && typeof choice.file === "string" && choice.file.length <= 200) {
    return { kind: choice.kind, file: choice.file };
  }
  return undefined;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function parseCamera(raw: unknown): SavedCamera | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  const pan = c.pan;
  const shift = c.shift as Record<string, unknown> | null | undefined;
  if (
    ![c.yaw, c.pitch, c.zoom, c.fov].every(finite) ||
    !Array.isArray(pan) ||
    pan.length !== 3 ||
    !pan.every(finite) ||
    !shift ||
    typeof shift !== "object" ||
    !finite(shift.x) ||
    !finite(shift.y)
  ) {
    return undefined;
  }
  return {
    yaw: c.yaw as number,
    pitch: c.pitch as number,
    zoom: c.zoom as number,
    pan: [pan[0], pan[1], pan[2]],
    shift: { x: shift.x, y: shift.y },
    fov: c.fov as number,
  };
}

/** The model's saved look, or null if nothing was saved yet. */
export async function readModelLook(model: string, idToken: string): Promise<ModelLook | null> {
  if (!isModelId(model)) throw new Error("Invalid model id");
  const doc = await getDocument(modelSettingsCollection(model), DOC, idToken);
  if (!doc) return null;
  return {
    settings: parseSettings(doc.settings) ?? {},
    background: parseBackground(doc.background) ?? null,
    camera: parseCamera(doc.camera) ?? null,
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : null,
  };
}

/** Save the settings, the background choice and/or the camera (what is left out is kept). */
export async function saveModelLook(
  model: string,
  change: { settings?: unknown; background?: unknown; camera?: unknown },
  user: string,
  idToken: string,
): Promise<ModelLook> {
  if (!isModelId(model)) throw new Error("Invalid model id");
  if (!(await getDocument("models", model, idToken))) throw new Error(`No model "${model}" in the library`);
  const settings = change.settings === undefined ? undefined : parseSettings(change.settings);
  if (settings === null) throw new Error("Invalid settings");
  const background = change.background === undefined ? undefined : parseBackground(change.background);
  if (change.background !== undefined && background === undefined) throw new Error("Invalid background");
  const camera = change.camera === undefined ? undefined : parseCamera(change.camera);
  if (change.camera !== undefined && camera === undefined) throw new Error("Invalid camera");

  // Autosaves and the explicit Save may overlap. Each write owns only its supplied fields.
  const data = {
    ...(settings !== undefined && { settings }),
    ...(background !== undefined && { background }),
    ...(camera !== undefined && { camera }),
    updatedAt: new Date().toISOString(),
    updatedBy: user,
  };
  await commit([{ patch: { collection: modelSettingsCollection(model), id: DOC, data, upsert: true } }], idToken);
  const saved = await readModelLook(model, idToken);
  if (!saved) throw new Error("Saved settings could not be read");
  return saved;
}
