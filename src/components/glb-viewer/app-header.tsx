"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
import { assetNameFromId } from "@/lib/asset-paths";
import { useGalleryHref } from "./gallery-location";
import { GuestDownloadDialog } from "./guest-download-dialog";
import { BACKGROUNDS_ROUTE } from "./backgrounds-route";
import { DOWNLOAD_ROUTE } from "./download-batch";
import { TRASH_ROUTE } from "./trash-route";
import { LOCAL_ROUTE } from "./use-open-local-model";
import { QuickDownloadForm } from "./quick-download-form";
import { useLocalModel } from "./viewer-stores";

const MODEL_ROUTE = /^\/models\/([^/]+)$/;

/**
 * Top bar of every signed-in page (rendered once in the (app) layout, so a download keeps running
 * while you navigate): sidebar toggle, where you are, Close — for editors the quick download box,
 * for guests on a model the Download button that explains they can't.
 */
export function AppHeader() {
  const pathname = usePathname();
  const localModel = useLocalModel();
  const galleryHref = useGalleryHref();
  const canEdit = useCanEdit();

  const modelId = pathname.match(MODEL_ROUTE)?.[1];
  const title = modelId
    ? assetNameFromId(decodeURIComponent(modelId))
    : pathname === LOCAL_ROUTE
      ? localModel?.name
      : undefined;
  // A page of the app rather than a file: no monospace.
  const section =
    pathname === TRASH_ROUTE
      ? "Trash"
      : pathname === DOWNLOAD_ROUTE
        ? "Download"
        : pathname === BACKGROUNDS_ROUTE
          ? "Backgrounds"
          : undefined;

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
        {/* One link at a time, without leaving the page; the Download page handles batches. */}
        {canEdit && <QuickDownloadForm className="hidden w-80 md:flex lg:w-96" />}
        {/* Guests can't download: the button explains it and points to the owner. */}
        {!canEdit && modelId && title && <GuestDownloadDialog name={title} />}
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
