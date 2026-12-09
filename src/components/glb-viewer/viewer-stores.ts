"use client";

import { useSyncExternalStore } from "react";

/**
 * Session-wide client state that must survive client-side navigation between pages
 * (a page's own React state is dropped when the route changes). Blob URLs can't survive
 * a full reload, so these reset on refresh by design (a preset background is the exception).
 */
function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Revoke a blob URL a little later, after any viewer still using it has unmounted. */
const revokeLater = (url: string) => setTimeout(() => URL.revokeObjectURL(url), 5000);

/* ---------- background image (shown behind the canvas, kept while switching models) ---------- */

/**
 * `preset` is the file name of a stored background and `source` its download link; `owner` is
 * the model it belongs to (a model's own background, see backgrounds.ts) — none for a shared
 * one. Without `preset`, `url` is a blob URL of an image the user picked, which only lives for
 * the session.
 *
 * Remembered across reloads: the last shared choice (or none). What a library model opens with
 * is saved in its look instead (see useModelBackgrounds, model-look.ts).
 */
export type Background = { name: string; url: string; preset?: string; source?: string; owner?: string };

const BACKGROUND_KEY = "glb-viewer:background";

/** The optimized (resized, WebP/AVIF) copy of a preset, big enough to cover a 4K stage. */
export const presetBackgroundUrl = (url: string) => `/_next/image?url=${encodeURIComponent(url)}&w=3840&q=75`;

export const presetBackground = (preset: { file: string; name: string; url: string }, owner?: string): Background => ({
  name: preset.name,
  url: presetBackgroundUrl(preset.url),
  preset: preset.file,
  source: preset.url,
  ...(owner && { owner }),
});

function readJson(key: string): unknown {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable (private mode): the choice just isn't remembered
  }
}

/** The remembered shared background (or null for none). */
export function sharedBackgroundChoice(): Background | null {
  const saved = readJson(BACKGROUND_KEY) as { file?: unknown; name?: unknown; url?: unknown } | null;
  if (typeof saved?.file !== "string" || typeof saved.name !== "string" || typeof saved.url !== "string") return null;
  return presetBackground({ file: saved.file, name: saved.name, url: saved.url });
}

const backgroundStore = createStore<Background | null>(sharedBackgroundChoice());

export function setBackground(next: Background | null) {
  const prev = backgroundStore.get();
  if (prev?.url.startsWith("blob:") && prev.url !== next?.url) revokeLater(prev.url);
  backgroundStore.set(next);
  // A model's own background belongs to that model's look, not to the shared choice.
  if (next?.owner) return;
  writeJson(BACKGROUND_KEY, next?.preset && next.source ? { file: next.preset, name: next.name, url: next.source } : null);
}

export const useBackground = () => useSyncExternalStore(backgroundStore.subscribe, backgroundStore.get, () => null);

/* ---------- a .glb opened from disk (shown on /local; never uploaded) ---------- */

export type LocalModel = { name: string; size: number; url: string };

const localModelStore = createStore<LocalModel | null>(null);

export function setLocalModel(file: File) {
  const prev = localModelStore.get();
  if (prev) revokeLater(prev.url);
  localModelStore.set({ name: file.name, size: file.size, url: URL.createObjectURL(file) });
}

export const useLocalModel = () => useSyncExternalStore(localModelStore.subscribe, localModelStore.get, () => null);

/* ---------- "the asset list changed" signal (download finished → gallery refreshes) ---------- */

const ASSETS_CHANGED = "glb-assets-changed";

export const notifyAssetsChanged = () => window.dispatchEvent(new Event(ASSETS_CHANGED));

export function onAssetsChanged(listener: () => void) {
  window.addEventListener(ASSETS_CHANGED, listener);
  return () => window.removeEventListener(ASSETS_CHANGED, listener);
}
