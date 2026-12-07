"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { AssetGallery } from "./asset-gallery";
import { DropOverlay, EmptyState } from "./empty-state";
import { useAssets } from "./use-assets";
import { useFileDrop } from "./use-file-drop";
import { useOpenLocalModel } from "./use-open-local-model";

const SCROLL_KEY = "glb-viewer:gallery-scroll";

/** `/` — the model library. */
export function GalleryPage() {
  const { items, loading, saveOrder } = useAssets();
  const { open, pick } = useOpenLocalModel();
  const { dragging, handlers } = useFileDrop((file) => {
    if (file.type.startsWith("image/")) {
      toast.info("Open a model first", { description: "Images can be dropped onto the viewer as a background." });
      return;
    }
    open(file);
  });

  // Keep the scroll position across refreshes and when coming back from a model page.
  // Restored only once the list has rendered (it loads after mount), then tracked.
  useEffect(() => {
    if (loading) return;
    const saved = Number(sessionStorage.getItem(SCROLL_KEY));
    if (saved > 0) window.scrollTo({ top: saved, behavior: "instant" });

    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => sessionStorage.setItem(SCROLL_KEY, String(Math.round(window.scrollY))));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [loading]);

  return (
    <main className="relative flex flex-1 flex-col" {...handlers}>
      {loading || items.length > 0 ? (
        <AssetGallery
          items={items}
          loading={loading}
          // data.json can only be written by the dev server (public/ is read-only once deployed).
          onSaveOrder={process.env.NODE_ENV !== "production" ? saveOrder : undefined}
        />
      ) : (
        <EmptyState
          title="Drop a .glb file here"
          hint="or click to browse — files never leave your browser"
          onBrowse={pick}
        />
      )}
      {dragging && <DropOverlay fixed>Drop a .glb to preview it</DropOverlay>}
    </main>
  );
}
