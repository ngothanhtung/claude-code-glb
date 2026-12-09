"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MAX_BACKGROUND_BYTES, type BackgroundList, type BackgroundPreset } from "@/lib/backgrounds";
import type { BackgroundChoice } from "./model-look";
import { presetBackground, setBackground, sharedBackgroundChoice, useBackground, type Background } from "./viewer-stores";

export type { BackgroundPreset } from "@/lib/backgrounds";

/** One list of backgrounds: the shared ones, or with `model` that model's own. */
export async function fetchBackgrounds(model?: string | null): Promise<BackgroundList> {
  try {
    const res = await fetch(`/api/backgrounds${model ? `?model=${encodeURIComponent(model)}` : ""}`, { cache: "no-store" });
    const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as BackgroundList | { error: string };
    return "error" in data ? { items: [], manifestError: data.error } : data;
  } catch (error) {
    return { items: [], manifestError: (error as Error).message };
  }
}

/** Upload an image to the shared list, or with `model` to that model's own. */
export async function uploadBackground(file: File, model?: string | null): Promise<BackgroundPreset> {
  if (!file.type.startsWith("image/")) throw new Error("Please pick an image (JPG, PNG, WebP or AVIF)");
  if (file.size > MAX_BACKGROUND_BYTES) throw new Error(`${file.name} is larger than 9 MB`);
  const form = new FormData();
  form.set("file", file);
  if (model) form.set("model", model);
  const res = await fetch("/api/backgrounds", { method: "POST", body: form });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { item: BackgroundPreset } | { error: string };
  if ("error" in data) throw new Error(data.error);
  return data.item;
}

/** Delete a background for good (its image too). */
export async function deleteBackground(file: string, model?: string | null): Promise<void> {
  const params = new URLSearchParams({ file, ...(model && { model }) });
  const res = await fetch(`/api/backgrounds?${params}`, { method: "DELETE" });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { ok: true } | { error: string };
  if ("error" in data) throw new Error(data.error);
}

/** How a background is saved in a model's look. A local image can't be (null). */
export function choiceOf(background: Background | null): BackgroundChoice | null {
  if (!background) return { kind: "none" };
  if (!background.preset) return null;
  return { kind: background.owner ? "own" : "shared", file: background.preset };
}

const same = (a: Background | null, b: Background | null) =>
  a?.url === b?.url && a?.name === b?.name && a?.owner === b?.owner;

/**
 * The backgrounds offered with a model: the shared ones and (for a library model, `model` =
 * its asset id) its own — fetched each time a viewer mounts, so uploads elsewhere show up.
 *
 * Opening a model picks its background: the one saved in its look (`saved`; undefined while
 * that loads), else its first own background, else the shared choice every model uses. A
 * background of another model is never carried over. Renamed or removed backgrounds are
 * reconciled. With `persist` (editors), a choice is saved to the model's look.
 */
export function useModelBackgrounds(
  model: string | null,
  saved?: BackgroundChoice | null,
  persist?: (choice: BackgroundChoice) => void,
) {
  const background = useBackground();
  const [shared, setShared] = useState<BackgroundList | null>(null);
  const [own, setOwn] = useState<{ model: string; list: BackgroundList } | null>(null);
  const [uploading, setUploading] = useState(false);
  const ownList = model && own?.model === model ? own.list : null;

  useEffect(() => {
    let cancelled = false;
    void fetchBackgrounds().then((list) => !cancelled && setShared(list));
    return () => {
      cancelled = true;
    };
  }, []);

  const reloadOwn = useCallback(async () => {
    if (!model) return;
    const list = await fetchBackgrounds(model);
    setOwn({ model, list });
  }, [model]);

  useEffect(() => {
    let cancelled = false;
    if (model) void fetchBackgrounds(model).then((list) => !cancelled && setOwn({ model, list }));
    return () => {
      cancelled = true;
    };
  }, [model]);

  /** The shared choice, if it still exists. */
  const sharedChoice = useCallback((): Background | null => {
    const saved = sharedBackgroundChoice();
    const preset = saved && shared?.items.find((p) => p.file === saved.preset);
    return preset ? presetBackground(preset) : null;
  }, [shared]);

  // Pick the background once both lists are in, for each model opened — and again when a page
  // kept in the background (back / forward navigation) is shown again: its effects re-run, its
  // refs don't reset by themselves.
  const applied = useRef<string | null>(null);
  useEffect(
    () => () => {
      applied.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!shared || (model && (!ownList || saved === undefined))) return;
    const key = model ?? "";
    if (applied.current === key) return;
    applied.current = key;

    const current = background;
    let next: Background | null | undefined; // undefined: keep the current one
    if (model && ownList) {
      const remembered = saved;
      if (remembered?.kind === "none") next = null;
      else if (remembered?.kind === "own") {
        const preset = ownList.items.find((p) => p.file === remembered.file);
        if (preset) next = presetBackground(preset, model);
      } else if (remembered?.kind === "shared") {
        const preset = shared.items.find((p) => p.file === remembered.file);
        if (preset) next = presetBackground(preset);
      }
      if (next === undefined && ownList.items.length > 0) next = presetBackground(ownList.items[0], model);
    }
    if (next === undefined && current?.owner && current.owner !== model) next = sharedChoice();
    if (next !== undefined && !same(next, current)) setBackground(next);
  }, [model, shared, ownList, saved, background, sharedChoice]);

  // Keep the current stored background in step with its list (renamed / re-uploaded / removed).
  useEffect(() => {
    if (!background?.preset || applied.current !== (model ?? "")) return;
    const list = background.owner ? (background.owner === model ? ownList : null) : shared;
    if (!list || list.manifestError) return;
    const current = list.items.find((p) => p.file === background.preset);
    const next = current ? presetBackground(current, background.owner) : background.owner ? sharedChoice() : null;
    if (!same(next, background)) setBackground(next);
  }, [model, shared, ownList, background, sharedChoice]);

  /** Show a background (and, for an editor, save it as the one this model opens with). */
  const choose = useCallback(
    (next: Background | null) => {
      setBackground(next);
      const choice = choiceOf(next);
      if (model && choice) persist?.(choice);
    },
    [model, persist],
  );

  /** Upload an image as this model's own background, and show it. */
  const upload = useCallback(
    async (file: File) => {
      if (!model) return;
      setUploading(true);
      try {
        const item = await uploadBackground(file, model);
        await reloadOwn();
        choose(presetBackground(item, model));
        toast.success("Background saved to this model", { description: item.name });
      } catch (error) {
        toast.error("Could not upload the background", { description: (error as Error).message });
      } finally {
        setUploading(false);
      }
    },
    [model, reloadOwn, choose],
  );

  /** Delete one of this model's own backgrounds. */
  const remove = useCallback(
    async (preset: BackgroundPreset) => {
      if (!model) return;
      try {
        await deleteBackground(preset.file, model);
        const rest = (ownList?.items ?? []).filter((p) => p.file !== preset.file);
        setOwn({ model, list: { items: rest, manifestError: null } });
        if (background?.owner === model && background.preset === preset.file) {
          choose(rest[0] ? presetBackground(rest[0], model) : sharedChoice());
        }
        toast.success("Background deleted", { description: preset.name });
      } catch (error) {
        toast.error("Could not delete the background", { description: (error as Error).message });
      }
    },
    [model, ownList, background, sharedChoice, choose],
  );

  return { shared, own: ownList, choose, upload, remove, uploading };
}
