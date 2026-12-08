"use client";

import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "cn";
import { galleryHref, PAGE_SIZE } from "./gallery-location";

type GalleryPaginationProps = {
  page: number;
  pageCount: number;
  total: number;
  /** Switch pages without a route navigation (the list is already loaded). */
  onNavigate: (page: number) => void;
};

/**
 * "Showing 25–41 of 41" and ‹ 1 … 4 5 6 … 12 ›. The page links are real hrefs, so
 * Cmd/Ctrl/middle-click open a page in a new tab; a plain click switches in place.
 */
export function GalleryPagination({ page, pageCount, total, onNavigate }: GalleryPaginationProps) {
  if (pageCount <= 1) return null;
  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);

  return (
    <nav
      aria-label="Gallery pages"
      className="mt-8 flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:justify-between"
    >
      <p className="text-sm text-muted-foreground tabular-nums">
        Showing {first}–{last} of {total}
      </p>
      <div className="flex items-center gap-1">
        <PageLink page={page - 1} disabled={page <= 1} onNavigate={onNavigate} label="Previous page" className="pl-1.5">
          <ChevronLeft />
          <span className="hidden sm:inline">Previous</span>
        </PageLink>
        {pageList(page, pageCount).map((item, i) =>
          item === "gap" ? (
            <span key={`gap-${i}`} aria-hidden className="w-6 text-center text-sm text-muted-foreground">
              …
            </span>
          ) : (
            <PageLink
              key={item}
              page={item}
              current={item === page}
              onNavigate={onNavigate}
              label={`Page ${item}`}
              className="min-w-8 px-2 tabular-nums"
            >
              {item}
            </PageLink>
          ),
        )}
        <PageLink page={page + 1} disabled={page >= pageCount} onNavigate={onNavigate} label="Next page" className="pr-1.5">
          <span className="hidden sm:inline">Next</span>
          <ChevronRight />
        </PageLink>
      </div>
    </nav>
  );
}

function PageLink({
  page,
  current,
  disabled,
  onNavigate,
  label,
  className,
  children,
}: {
  page: number;
  current?: boolean;
  disabled?: boolean;
  onNavigate: (page: number) => void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const classes = cn(buttonVariants({ variant: current ? "outline" : "ghost" }), className);
  if (disabled) {
    return (
      <span aria-disabled className={cn(classes, "pointer-events-none opacity-40")}>
        {children}
      </span>
    );
  }

  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab / window
    e.preventDefault();
    if (!current) onNavigate(page);
  };

  return (
    <Link
      href={galleryHref(page)}
      prefetch={false}
      onClick={onClick}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      className={classes}
    >
      {children}
    </Link>
  );
}

/** First, last, and the current page ±1, with gaps — never more than 7 slots. */
function pageList(page: number, count: number): (number | "gap")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const start = Math.max(2, Math.min(page - 1, count - 4));
  const end = Math.min(count - 1, Math.max(page + 1, 5));
  const middle = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  return [1, ...(start > 2 ? ["gap" as const] : []), ...middle, ...(end < count - 1 ? ["gap" as const] : []), count];
}
