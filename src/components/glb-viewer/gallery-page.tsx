"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useCanEdit } from "@/components/auth/use-guest";
import { AssetGallery } from "./asset-gallery";
import { DropOverlay, EmptyState } from "./empty-state";
import {
  DEFAULT_PAGE_SIZE,
  galleryHref,
  pageCountFor,
  parsePage,
  rememberGalleryHref,
  setPageSize,
  usePageSize,
} from "./gallery-location";
import { useAssets } from "./use-assets";
import { useDeleteAsset } from "./use-delete-asset";
import { useFileDrop } from "./use-file-drop";
import { useOpenLocalModel } from "./use-open-local-model";

const SCROLL_KEY = "glb-viewer:gallery-scroll";

/**
 * `/` — the model library, paged with `?page=N` (refresh-safe; the viewer's Close returns here).
 * Reads the URL, so render it inside <Suspense> (see GalleryFallback).
 */
export function GalleryPage() {
  const { items, loading, saveOrder } = useAssets();
  const canEdit = useCanEdit();
  const pageSize = usePageSize();

  const searchParams = useSearchParams();
  const requested = parsePage(searchParams.get("page"));
  // Until the list arrives there is nothing to clamp against.
  const page = loading ? requested : Math.min(requested, pageCountFor(items.length, pageSize));

  // Paging only re-slices the loaded list: update the URL without a route navigation.
  // useSearchParams catches up in a transition, so scroll once the new page has rendered.
  const scrollToTop = useRef(false);
  const goToPage = (next: number) => {
    scrollToTop.current = true;
    window.history.pushState(null, "", galleryHref(next));
  };
  // A new page size keeps the first card of the current page on screen.
  const changePageSize = (size: number) => {
    const firstIndex = (page - 1) * pageSize;
    setPageSize(size);
    scrollToTop.current = true;
    window.history.replaceState(null, "", galleryHref(Math.floor(firstIndex / size) + 1));
  };
  useEffect(() => {
    if (!scrollToTop.current) return;
    scrollToTop.current = false;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [page, pageSize]);

  // Canonical URL (page past the end → last page, ?page=1 or junk → /), remembered for Close.
  useEffect(() => {
    if (loading) return;
    const href = galleryHref(page);
    if (`${window.location.pathname}${window.location.search}` !== href) window.history.replaceState(null, "", href);
    rememberGalleryHref(href);
  }, [loading, page]);
  const { open, pick } = useOpenLocalModel();
  const deleteAsset = useDeleteAsset();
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
    // Guests only browse: no dropping files, reordering or deleting.
    <main className="relative flex flex-1 flex-col" {...(canEdit ? handlers : {})}>
      {loading || items.length > 0 ? (
        <AssetGallery
          items={items}
          loading={loading}
          page={page}
          onPageChange={goToPage}
          pageSize={pageSize}
          onPageSizeChange={changePageSize}
          onSaveOrder={canEdit ? saveOrder : undefined}
          onDelete={canEdit ? (name) => void deleteAsset(name) : undefined}
          canDrop={canEdit}
        />
      ) : canEdit ? (
        <EmptyState
          title="Drop a .glb file here"
          hint="Or choose one from your computer — files never leave your browser."
          onBrowse={pick}
        />
      ) : (
        <EmptyState title="No models yet" hint="Models added to the library show up here." />
      )}
      {canEdit && dragging && <DropOverlay fixed>Drop a .glb to preview it</DropOverlay>}
    </main>
  );
}

/** Static shell while the URL (page number) is read on the client. */
export function GalleryFallback() {
  return (
    <main className="relative flex flex-1 flex-col">
      <AssetGallery items={[]} loading page={1} onPageChange={() => {}} pageSize={DEFAULT_PAGE_SIZE} />
    </main>
  );
}
