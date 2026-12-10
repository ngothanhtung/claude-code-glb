"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BackgroundChoice, ModelLook, SavedCamera } from "@/lib/model-settings";

export type { BackgroundChoice, ModelLook, SavedCamera } from "@/lib/model-settings";

/** Settings are saved this long after the last change (sliders send many). */
const SAVE_DELAY = 800;

export type SaveStatus = "idle" | "saving" | "saved" | "error";

const endpoint = (model: string) => `/api/assets/settings?model=${encodeURIComponent(model)}`;

async function put(model: string, body: unknown, keepalive = false): Promise<void> {
  const res = await fetch(endpoint(model), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive,
  });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { error?: string };
  if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
}

/**
 * A library model's saved look (models/<id>/settings/viewer): loaded when the model opens;
 * editors save changes to it (settings debounced, the background choice at once).
 * `look` is undefined while loading, null when nothing was saved yet.
 */
export function useModelLook(model: string | null, canEdit: boolean) {
  const [loaded, setLoaded] = useState<{ model: string; look: ModelLook | null } | null>(null);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const look = model && loaded?.model === model ? loaded.look : undefined;

  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    fetch(endpoint(model), { cache: "no-store" })
      .then((res) => res.json() as Promise<{ look?: ModelLook | null; error?: string }>)
      .then((data) => !cancelled && setLoaded({ model, look: data.look ?? null }))
      .catch(() => !cancelled && setLoaded({ model, look: null }));
    return () => {
      cancelled = true;
    };
  }, [model]);

  /** What the model has stored (JSON), so unchanged settings aren't written again. */
  const baseline = useRef<string | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; model: string; settings: unknown } | null>(null);

  const flush = useCallback(async (keepalive = false) => {
    const job = pending.current;
    if (!job) return;
    clearTimeout(job.timer);
    pending.current = null;
    const json = JSON.stringify(job.settings);
    if (json === baseline.current) return;
    setStatus("saving");
    try {
      await put(job.model, { settings: job.settings }, keepalive);
      baseline.current = json;
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, []);

  /** The settings now on screen are the model's saved ones (just loaded, or a fresh model). */
  const markSaved = useCallback((settings: unknown) => {
    baseline.current = JSON.stringify(settings);
  }, []);

  /** Save the right-panel settings (editors), a moment after the last change. */
  const saveSettings = useCallback(
    (settings: Record<string, unknown>) => {
      if (!model || !canEdit) return;
      if (pending.current) clearTimeout(pending.current.timer);
      else if (JSON.stringify(settings) === baseline.current) return;
      pending.current = { model, settings, timer: setTimeout(() => void flush(), SAVE_DELAY) };
    },
    [model, canEdit, flush],
  );

  /** Save which background the model opens with (editors). */
  const saveBackground = useCallback(
    (background: BackgroundChoice) => {
      if (!model || !canEdit) return;
      setStatus("saving");
      put(model, { background })
        .then(() => setStatus("saved"))
        .catch(() => setStatus("error"));
    },
    [model, canEdit],
  );

  /**
   * Save the whole look now (editors) — settings and background, even if unchanged, plus the
   * camera when given (the Save button) — e.g. before sharing, so a model never saved yet
   * doesn't show defaults on its share link. Without a camera, the saved one is kept.
   */
  const saveNow = useCallback(
    async (settings: Record<string, unknown>, background: BackgroundChoice | null, camera?: SavedCamera | null) => {
      if (!model || !canEdit) return;
      if (pending.current) {
        clearTimeout(pending.current.timer);
        pending.current = null;
      }
      setStatus("saving");
      try {
        await put(model, { settings, ...(background && { background }), ...(camera && { camera }) });
        baseline.current = JSON.stringify(settings);
        setStatus("saved");
      } catch (error) {
        setStatus("error");
        throw error;
      }
    },
    [model, canEdit],
  );

  // Leaving the model (or the page): write what is still waiting.
  useEffect(() => {
    const onHide = () => void flush(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void flush(true);
    };
  }, [model, flush]);

  return { look, status, markSaved, saveSettings, saveBackground, saveNow };
}
