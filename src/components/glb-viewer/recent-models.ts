"use client";

import { useSyncExternalStore } from "react";

/** Library models opened recently, newest first (a browser preference, kept in localStorage). */
const KEY = "glb-viewer:recent-models";
const MAX = 6;
const listeners = new Set<() => void>();
const EMPTY: string[] = [];

let cache: { raw: string | null; ids: string[] } = { raw: null, ids: EMPTY };

function read(): string[] {
  const raw = localStorage.getItem(KEY);
  if (raw === cache.raw) return cache.ids; // same array while unchanged (useSyncExternalStore)
  let ids: string[] = EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) ids = parsed.filter((id): id is string => typeof id === "string").slice(0, MAX);
  } catch {
    // a broken value just starts the list over
  }
  cache = { raw, ids };
  return ids;
}

function write(ids: string[]) {
  localStorage.setItem(KEY, JSON.stringify(ids));
  listeners.forEach((listener) => listener());
}

/** Put a model id at the top of the list. */
export function addRecentModel(id: string) {
  const ids = read();
  if (ids[0] === id) return;
  write([id, ...ids.filter((x) => x !== id)].slice(0, MAX));
}

export function removeRecentModel(id: string) {
  write(read().filter((x) => x !== id));
}

export const useRecentModels = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      const onStorage = (e: StorageEvent) => e.key === KEY && listener(); // other tabs
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", onStorage);
      };
    },
    read,
    () => EMPTY,
  );
