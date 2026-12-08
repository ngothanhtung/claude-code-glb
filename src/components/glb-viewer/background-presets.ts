"use client";

import { useEffect, useState } from "react";
import type { BackgroundList } from "@/lib/backgrounds";
import { presetBackground, setBackground, useBackground } from "./viewer-stores";

export type { BackgroundPreset } from "@/lib/backgrounds";

/**
 * The preset backgrounds (public/assets/backgrounds, ordered and named by backgrounds.json),
 * fetched each time a viewer mounts so edits to the folder or JSON show up without a rebuild.
 * Also reconciles the remembered preset: renamed → new name, removed → no background.
 */
export function useBackgroundPresets(): BackgroundList | null {
  const [list, setList] = useState<BackgroundList | null>(null);
  const background = useBackground();

  useEffect(() => {
    let cancelled = false;
    fetch("/api/backgrounds")
      .then((res) => (res.ok ? (res.json() as Promise<BackgroundList>) : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => !cancelled && setList(data))
      .catch((error: Error) => !cancelled && setList({ items: [], manifestError: error.message }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!list || list.manifestError || !background?.preset) return;
    const current = list.items.find((p) => p.file === background.preset);
    if (!current) setBackground(null);
    else if (current.name !== background.name) setBackground(presetBackground(current));
  }, [list, background]);

  return list;
}
