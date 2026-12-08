"use client";

import { useSyncExternalStore } from "react";

/** Cards per gallery page — divisible by 2, 3, 4, 6 and 8, so full pages fill whole rows. */
export const PAGE_SIZE = 24;

export const pageCountFor = (total: number) => Math.max(1, Math.ceil(total / PAGE_SIZE));

/** `?page=` value → page number (1-based). Anything malformed is page 1. */
export function parsePage(value: string | null): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 1 ? n : 1;
}

/** Canonical gallery URL for a page: page 1 is plain `/`. */
export const galleryHref = (page: number) => (page > 1 ? `/?page=${page}` : "/");

/* ---------- the gallery page last viewed, so "Close" in the viewer goes back to it ---------- */

const LAST_KEY = "glb-viewer:gallery-href";
const listeners = new Set<() => void>();

export function rememberGalleryHref(href: string) {
  if (sessionStorage.getItem(LAST_KEY) === href) return;
  sessionStorage.setItem(LAST_KEY, href);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Survives refreshes of the model page (sessionStorage); `/` until the gallery has been seen. */
export const useGalleryHref = () =>
  useSyncExternalStore(subscribe, () => sessionStorage.getItem(LAST_KEY) ?? "/", () => "/");
