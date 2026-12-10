"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { sessionIsGuest } from "@/components/auth/use-guest";
import { modelFrontAxis } from "@/lib/asset-paths";
import type { AssetList, AssetPage, GlbAsset } from "@/lib/glb-assets";
import { renderThumbnail } from "./thumbnail-renderer";
import { onAssetsChanged } from "./viewer-stores";

export type ThumbnailState = "ready" | "rendering" | "queued" | "failed";

export type AssetItem = GlbAsset & {
  thumbnailUrl: string | null;
  thumbnailState: ThumbnailState;
};

/** A page as served, plus the request(s) it answers (the one asked for, and the page served). */
type Shown = { keys: string[]; assets: GlbAsset[]; total: number; page: number };

const keyOf = (page: number, pageSize: number) => `${page}:${pageSize}`;

/**
 * One page of the model library, loaded from the server on demand (`/api/assets?page=`), plus a
 * background queue that renders a thumbnail for every model on that page that lacks one — one
 * at a time, since each render loads a full ~20 MB model. Thumbnails are saved to Storage; if
 * saving fails they are kept in memory for the session instead.
 *
 * Reordering works on the whole library: `loadAll` fetches it (`allItems`), `releaseAll` drops it.
 */
export function useAssets(page: number, pageSize: number) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [all, setAll] = useState<GlbAsset[] | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [sessionThumbs, setSessionThumbs] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});
  const [rendering, setRendering] = useState<string | null>(null);
  const [queueTick, setQueueTick] = useState(0);
  const busy = useRef(false);

  const key = keyOf(page, pageSize);
  // Until the requested page arrives, the previous one is not shown (wrong cards, wrong count).
  const loading = !shown?.keys.includes(key);

  useEffect(() => {
    const controller = new AbortController();
    loadPage(page, pageSize, controller.signal)
      .then((data) =>
        setShown({
          keys: [keyOf(page, pageSize), keyOf(data.page, data.pageSize)],
          assets: data.assets,
          total: data.total,
          page: data.page,
        }),
      )
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        toast.error("Could not load assets list", { id: "assets-error", description: error.message });
        setShown({ keys: [keyOf(page, pageSize)], assets: [], total: 0, page });
      });
    return () => controller.abort();
  }, [page, pageSize, reloadTick]);

  // A download finished (Download page), a model was deleted or restored: reload this page.
  useEffect(() => onAssetsChanged(() => setReloadTick((n) => n + 1)), []);

  /** Fetch every model (for reordering them across pages). */
  const loadAll = useCallback(async () => {
    const res = await fetch("/api/assets", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: AssetList = await res.json();
    if (data.manifestError) throw new Error(data.manifestError);
    setAll(data.assets);
  }, []);

  const releaseAll = useCallback(() => setAll(null), []);

  /** Persist a new gallery order (Firestore), then reload the page. */
  const saveOrder = useCallback(async (order: string[]) => {
    const res = await fetch("/api/assets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order }),
    });
    const data = (await res.json()) as AssetList | { error: string };
    if ("error" in data) throw new Error(data.error);
    setAll(data.assets);
    setReloadTick((n) => n + 1);
  }, []);

  const assets = useMemo(() => (loading ? [] : (shown?.assets ?? [])), [loading, shown]);

  // Only models on the page being viewed get a preview rendered.
  const nextPending = useMemo(
    () => assets.find((a) => a.thumbnailVersion === null && !sessionThumbs[a.name] && !failed[a.name]) ?? null,
    [assets, sessionThumbs, failed],
  );

  useEffect(() => {
    if (busy.current || !nextPending) return;
    busy.current = true;
    const { name, url: modelUrl } = nextPending;

    Promise.resolve()
      .then(() => setRendering(name))
      .then(() => renderThumbnail(modelUrl, modelFrontAxis(name)))
      .then(async (blob) => {
        // Guests may not write to the library: their previews stay in this tab.
        const res = sessionIsGuest()
          ? null
          : await fetch(`/api/assets/thumbnail?name=${encodeURIComponent(name)}`, {
              method: "POST",
              headers: { "Content-Type": blob.type },
              body: blob,
            }).catch(() => null);
        if (res?.ok) {
          const { thumbnailUrl, thumbnailVersion } = (await res.json()) as { thumbnailUrl: string; thumbnailVersion: number };
          const update = (list: GlbAsset[]) =>
            list.map((a) => (a.name === name ? { ...a, thumbnailUrl, thumbnailVersion } : a));
          setShown((prev) => prev && { ...prev, assets: update(prev.assets) });
          setAll((prev) => prev && update(prev));
        } else {
          setSessionThumbs((prev) => ({ ...prev, [name]: URL.createObjectURL(blob) }));
        }
      })
      .catch((error: Error) => {
        console.warn(`Thumbnail for ${name} failed:`, error);
        setFailed((prev) => ({ ...prev, [name]: true }));
      })
      .finally(() => {
        busy.current = false;
        setRendering(null);
        setQueueTick((n) => n + 1); // pick up the next pending model
      });
  }, [nextPending, queueTick]);

  const toItems = useCallback(
    (list: GlbAsset[]): AssetItem[] =>
      list.map((a) => {
        const url = a.thumbnailUrl ?? sessionThumbs[a.name] ?? null;
        const thumbnailState: ThumbnailState = url
          ? "ready"
          : failed[a.name]
            ? "failed"
            : rendering === a.name
              ? "rendering"
              : "queued";
        return { ...a, thumbnailUrl: url, thumbnailState };
      }),
    [sessionThumbs, failed, rendering],
  );

  const items = useMemo(() => toItems(assets), [toItems, assets]);
  const allItems = useMemo(() => all && toItems(all), [toItems, all]);

  return {
    /** The models on the page (empty while it loads). */
    items,
    /** Models in the whole library; null until the first page has arrived. */
    total: shown ? shown.total : null,
    /** The page served: the one asked for, or the last page if that was past the end. */
    page: loading ? page : (shown?.page ?? page),
    loading,
    allItems,
    loadAll,
    releaseAll,
    saveOrder,
  };
}

async function loadPage(page: number, pageSize: number, signal: AbortSignal): Promise<AssetPage> {
  const res = await fetch(`/api/assets?page=${page}&pageSize=${pageSize}`, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: AssetPage = await res.json();
  if (data.manifestError) {
    // Shown once per message: the library index couldn't be read.
    toast.warning("Gallery unavailable", { id: "manifest-error", description: data.manifestError });
  }
  return data;
}
