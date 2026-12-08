"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { assetUrl, modelFrontAxis, thumbnailUrl } from "@/lib/asset-paths";
import type { AssetList, GlbAsset } from "@/lib/glb-assets";
import { renderThumbnail } from "./thumbnail-renderer";
import { onAssetsChanged } from "./viewer-stores";

export type ThumbnailState = "ready" | "rendering" | "queued" | "failed";

export type AssetItem = GlbAsset & {
  thumbnailUrl: string | null;
  thumbnailState: ThumbnailState;
};

/**
 * The public/assets/models model list, plus a background queue that renders a thumbnail for every
 * model that lacks one — one at a time, since each render loads a full ~20 MB model.
 * Thumbnails are saved to disk in development; where saving isn't possible (production)
 * they are kept in memory for the session instead.
 */
export function useAssets() {
  const [assets, setAssets] = useState<GlbAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionThumbs, setSessionThumbs] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, true>>({});
  const [rendering, setRendering] = useState<string | null>(null);
  const [queueTick, setQueueTick] = useState(0);
  const busy = useRef(false);

  /** Persist a new gallery order to public/assets/models/data.json (development only). */
  const saveOrder = useCallback(async (order: string[]) => {
    const res = await fetch("/api/assets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order }),
    });
    const data = (await res.json()) as AssetList | { error: string };
    if ("error" in data) throw new Error(data.error);
    setAssets(data.assets);
  }, []);

  const refresh = useCallback(async (): Promise<GlbAsset[]> => {
    const list = await loadAssets();
    setAssets(list);
    setLoading(false);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAssets()
      .then((list) => {
        if (cancelled) return;
        setAssets(list);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
        toast.error("Could not load assets list");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A download finished (top bar): reload the list.
  useEffect(
    () =>
      onAssetsChanged(() => {
        loadAssets()
          .then(setAssets)
          .catch(() => toast.error("Could not load assets list"));
      }),
    [],
  );

  const nextPending = useMemo(
    () => assets.find((a) => a.thumbnailVersion === null && !sessionThumbs[a.name] && !failed[a.name]) ?? null,
    [assets, sessionThumbs, failed],
  );

  useEffect(() => {
    if (busy.current || !nextPending) return;
    busy.current = true;
    const { name } = nextPending;

    Promise.resolve()
      .then(() => setRendering(name))
      .then(() => renderThumbnail(assetUrl(name), modelFrontAxis(name)))
      .then(async (blob) => {
        const res = await fetch(`/api/assets/thumbnail?name=${encodeURIComponent(name)}`, {
          method: "POST",
          headers: { "Content-Type": blob.type },
          body: blob,
        }).catch(() => null);
        if (res?.ok) {
          const { thumbnailVersion } = (await res.json()) as { thumbnailVersion: number };
          setAssets((prev) => prev.map((a) => (a.name === name ? { ...a, thumbnailVersion } : a)));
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

  const items = useMemo<AssetItem[]>(
    () =>
      assets.map((a) => {
        const url = a.thumbnailVersion !== null ? thumbnailUrl(a.name, a.thumbnailVersion) : (sessionThumbs[a.name] ?? null);
        const thumbnailState: ThumbnailState = url
          ? "ready"
          : failed[a.name]
            ? "failed"
            : rendering === a.name
              ? "rendering"
              : "queued";
        return { ...a, thumbnailUrl: url, thumbnailState };
      }),
    [assets, sessionThumbs, failed, rendering],
  );

  return { items, loading, refresh, saveOrder };
}

async function loadAssets(): Promise<GlbAsset[]> {
  const res = await fetch("/api/assets", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: AssetList = await res.json();
  if (data.manifestError) {
    // Shown once per message: a broken hand edit of data.json falls back to newest-first.
    toast.warning("data.json ignored", { id: "manifest-error", description: data.manifestError });
  }
  return data.assets;
}
