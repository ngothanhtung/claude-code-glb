"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useCanEdit } from "@/components/auth/use-guest";
import { assetNameFromId, modelHref } from "@/lib/asset-paths";
import { AssetDownloadForm } from "./asset-download-form";
import { useGalleryHref } from "./gallery-location";
import { TRASH_ROUTE } from "./trash-route";
import { LOCAL_ROUTE } from "./use-open-local-model";
import { useLocalModel } from "./viewer-stores";

const MODEL_ROUTE = /^\/models\/([^/]+)$/;

/**
 * Top bar of every signed-in page (rendered once in the (app) layout, so a download keeps
 * running while you navigate): sidebar toggle, where you are, download box and Close.
 */
export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const localModel = useLocalModel();
  const galleryHref = useGalleryHref();
  const canEdit = useCanEdit();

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
  // A page of the app rather than a file: no monospace.
  const section = pathname === TRASH_ROUTE ? "Trash" : undefined;

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-background/90 px-4 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-2 data-vertical:h-4 data-vertical:self-auto" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {title || section ? (
              <>
                <BreadcrumbItem className="hidden md:block">
                  <BreadcrumbLink render={<Link href={galleryHref} />}>Gallery</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:block" />
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className={title ? "truncate font-mono text-xs" : "truncate"}>{title ?? section}</BreadcrumbPage>
                </BreadcrumbItem>
              </>
            ) : (
              <BreadcrumbItem>
                <BreadcrumbPage>Gallery</BreadcrumbPage>
              </BreadcrumbItem>
            )}
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        {canEdit && (
          <AssetDownloadForm
            // In the viewer, show the new model right away; in the gallery, the refreshed list is enough.
            onDownloaded={(fileName) => {
              if (pathnameRef.current !== "/") router.push(modelHref(fileName));
            }}
            className="hidden w-80 md:flex lg:w-96"
          />
        )}
        {pathname !== "/" && (
          // Back to the gallery page the model was opened from.
          <Link href={galleryHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            <X />
            Close
          </Link>
        )}
      </div>
    </header>
  );
}

/** Same footprint while the header (which reads the URL) is resolving during prerender. */
export function AppHeaderFallback() {
  return <div className="sticky top-0 z-30 h-14 shrink-0 border-b bg-background/90" />;
}
