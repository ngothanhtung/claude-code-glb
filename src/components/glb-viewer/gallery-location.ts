"use client";

import { useSyncExternalStore } from "react";

/** Cards-per-page choices — each divisible by 2, 3, 4 and 6, so full pages fill whole rows. */
export const PAGE_SIZES = [12, 24, 48, 96] as const;
export const DEFAULT_PAGE_SIZE = 24;

export const pageCountFor = (total: number, pageSize: number) => Math.max(1, Math.ceil(total / pageSize));

/* ---------- card size (min card width, px; a browser preference, kept in localStorage) ---------- */

export const CARD_SIZE = { min: 140, max: 420, step: 20, default: 240 } as const;

const CARD_SIZE_KEY = "glb-viewer:card-size";
const cardSizeListeners = new Set<() => void>();

function readCardSize(): number {
  const saved = Number(localStorage.getItem(CARD_SIZE_KEY));
  return saved >= CARD_SIZE.min && saved <= CARD_SIZE.max ? saved : CARD_SIZE.default;
}

export function setCardSize(size: number) {
  localStorage.setItem(CARD_SIZE_KEY, String(size));
  cardSizeListeners.forEach((listener) => listener());
}

export const useCardSize = () =>
  useSyncExternalStore(
    (listener) => {
      cardSizeListeners.add(listener);
      return () => {
        cardSizeListeners.delete(listener);
      };
    },
    readCardSize,
    () => CARD_SIZE.default,
  );

/* ---------- cards per page (a browser preference, kept in localStorage) ---------- */

const PAGE_SIZE_KEY = "glb-viewer:page-size";
const pageSizeListeners = new Set<() => void>();

function readPageSize(): number {
  const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
  return (PAGE_SIZES as readonly number[]).includes(saved) ? saved : DEFAULT_PAGE_SIZE;
}

export function setPageSize(size: number) {
  localStorage.setItem(PAGE_SIZE_KEY, String(size));
  pageSizeListeners.forEach((listener) => listener());
}

export const usePageSize = () =>
  useSyncExternalStore(
    (listener) => {
      pageSizeListeners.add(listener);
      return () => {
        pageSizeListeners.delete(listener);
      };
    },
    readPageSize,
    () => DEFAULT_PAGE_SIZE,
  );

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
