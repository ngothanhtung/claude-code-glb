"use client";

import { useSyncExternalStore } from "react";

/**
 * Session-wide client state that must survive client-side navigation between pages
 * (a page's own React state is dropped when the route changes). Blob URLs can't survive
 * a full reload, so these reset on refresh by design.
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

export type Background = { name: string; url: string };

const backgroundStore = createStore<Background | null>(null);

export function setBackground(next: Background | null) {
  const prev = backgroundStore.get();
  if (prev && prev.url !== next?.url) revokeLater(prev.url);
  backgroundStore.set(next);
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
