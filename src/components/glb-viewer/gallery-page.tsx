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
 * Each page is loaded from the server when it is shown. Reads the URL, so render it inside
 * <Suspense> (see GalleryFallback).
 */
export function GalleryPage() {
  const canEdit = useCanEdit();
  const pageSize = usePageSize();

  const searchParams = useSearchParams();
  const requested = parsePage(searchParams.get("page"));
  // `page` is the one served: a page past the end comes back as the last one.
  const { items, total, page, loading, allItems, loadAll, releaseAll, saveOrder } = useAssets(requested, pageSize);

  // Paging fetches the new page itself: update the URL without a route navigation.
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
  // Restored once, when the first page has rendered (it loads after mount), then tracked —
  // not again on later pages, which start at the top.
  const listed = total !== null;
  useEffect(() => {
    if (!listed) return;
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
  }, [listed]);

  return (
    // Guests only browse: no dropping files, reordering or deleting.
    <main className="relative flex flex-1 flex-col" {...(canEdit ? handlers : {})}>
      {total === null || total > 0 ? (
        <AssetGallery
          items={items}
          total={total}
          loading={loading}
          page={page}
          onPageChange={goToPage}
          pageSize={pageSize}
          onPageSizeChange={changePageSize}
          onSaveOrder={canEdit ? saveOrder : undefined}
          allItems={allItems}
          onLoadAll={canEdit ? loadAll : undefined}
          onReleaseAll={releaseAll}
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
      <AssetGallery items={[]} total={null} loading page={1} onPageChange={() => {}} pageSize={DEFAULT_PAGE_SIZE} />
    </main>
  );
}
