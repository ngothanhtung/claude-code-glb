"use client";

import { useEffect, useState } from "react";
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
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!saved || typeof saved !== "object") return DEFAULT_SETTINGS;
    const next: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    // Keep only known keys with the right type, so an old or hand-edited value can't break the viewer.
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ViewerSettings)[]) {
      const value = (saved as Record<string, unknown>)[key];
      if (typeof value === typeof DEFAULT_SETTINGS[key]) next[key] = value;
    }
    if (!Object.hasOwn(LIGHTING, String(next.lighting))) next.lighting = DEFAULT_SETTINGS.lighting;
    return next as ViewerSettings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}
