"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Box, Upload, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { assetNameFromId, modelHref } from "@/lib/asset-paths";
import { AssetDownloadForm } from "./asset-download-form";
import { useGalleryHref } from "./gallery-location";
import { LOCAL_ROUTE, useOpenLocalModel } from "./use-open-local-model";
import { useLocalModel } from "./viewer-stores";

const MODEL_ROUTE = /^\/models\/([^/]+)$/;

/**
 * Top bar shared by every page (rendered once in the root layout, so a download keeps running
 * while you navigate). The title and Close button follow the current route.
 */
export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { pick } = useOpenLocalModel();
  const localModel = useLocalModel();
  const galleryHref = useGalleryHref();

  // Downloads outlive the render that started them: decide with the route at completion time.
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const modelId = pathname.match(MODEL_ROUTE)?.[1];
  const title = modelId
    ? assetNameFromId(decodeURIComponent(modelId))
    : pathname === LOCAL_ROUTE
      ? localModel?.name
      : undefined;

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-background/90 px-4 backdrop-blur">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/" className="flex shrink-0 items-center gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Box className="size-4" />
          </span>
          <span className="text-sm font-semibold tracking-tight">GLB Viewer</span>
        </Link>
        {title && (
          <>
            <Separator orientation="vertical" className="h-5" />
            <span className="truncate font-mono text-xs text-muted-foreground">{title}</span>
          </>
        )}
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <AssetDownloadForm
          // In the viewer, show the new model right away; in the gallery, the refreshed list is enough.
          onDownloaded={(fileName) => {
            if (pathnameRef.current !== "/") router.push(modelHref(fileName));
          }}
          className="hidden w-80 md:flex lg:w-96"
        />
        {pathname !== "/" && (
          // Back to the gallery page the model was opened from.
          <Link href={galleryHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            <X />
            Close
          </Link>
        )}
        <Button size="sm" onClick={pick}>
          <Upload />
          Open GLB
        </Button>
      </div>
    </header>
  );
}

/** Same footprint while the header (which reads the URL) is resolving during prerender. */
export function AppHeaderFallback() {
  return <div className="sticky top-0 z-30 h-14 shrink-0 border-b bg-background/90" />;
}
