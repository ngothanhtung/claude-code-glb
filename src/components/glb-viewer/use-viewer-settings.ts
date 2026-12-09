"use client";

import { useEffect, useState } from "react";
import { isFrameId } from "./look";
import { LIGHTING } from "./lighting";
import { DEFAULT_SETTINGS, type ViewerSettings } from "./types";

const STORAGE_KEY = "glb-viewer:settings";

/**
 * Viewer settings (lighting, white model, grid, exposure…) persisted in localStorage, so they
 * survive a refresh and carry over between models. Only use in client-only components
 * (the viewer is loaded with ssr: false), since the initial value reads localStorage.
 */
export function useViewerSettings() {
  const [settings, setSettings] = useState<ViewerSettings>(loadSettings);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // storage full or disabled: settings just won't persist
    }
  }, [settings]);

  return [settings, setSettings] as const;
}

function loadSettings(): ViewerSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/**
 * Settings from storage (localStorage, a model's saved look) laid over `base`: only known keys
 * with the right type are taken, so an old or hand-edited value can't break the viewer.
 */
export function sanitizeSettings(saved: unknown, base: ViewerSettings = DEFAULT_SETTINGS): ViewerSettings {
  if (!saved || typeof saved !== "object") return base;
  const next: Record<string, unknown> = { ...base };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ViewerSettings)[]) {
    const value = (saved as Record<string, unknown>)[key];
    if (typeof value === typeof DEFAULT_SETTINGS[key] && (typeof value !== "number" || Number.isFinite(value))) next[key] = value;
  }
  if (!Object.hasOwn(LIGHTING, String(next.lighting))) next.lighting = base.lighting;
  if (!isFrameId(next.frame)) next.frame = base.frame;
  return next as ViewerSettings;
}

/**
 * The settings a model saves as its look: everything on the right panel except what is about
 * the panel itself (Model info expanded).
 */
const NOT_PER_MODEL = new Set<keyof ViewerSettings>(["infoExpanded"]);

export function lookSettings(settings: ViewerSettings): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) => !NOT_PER_MODEL.has(key as keyof ViewerSettings)),
  ) as Record<string, string | number | boolean>;
}
