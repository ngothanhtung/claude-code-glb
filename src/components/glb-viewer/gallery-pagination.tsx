"use client";

import type { MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ImageIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "cn";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { CARD_SIZE, galleryHref, PAGE_SIZES, setCardSize, useCardSize } from "./gallery-location";

const PAGE_SIZE_ITEMS = PAGE_SIZES.map((n) => ({ value: n, label: String(n) }));

type GalleryPaginationProps = {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  /** Switch pages without a route navigation (the list is already loaded). */
  onNavigate: (page: number) => void;
  /** Omit to hide the "Per page" choice. */
  onPageSizeChange?: (size: number) => void;
};

/**
 * "Showing 25–41 of 41", "Per page [24]", ‹ 1 … 4 5 6 … 12 › and a thumbnail size slider. The page links are real hrefs,
 * so Cmd/Ctrl/middle-click open a page in a new tab; a plain click switches in place.
 * Shown while there is more than one page, or a page size to go back to.
 */
export function GalleryPagination({
  page,
  pageCount,
  pageSize,
  total,
  onNavigate,
  onPageSizeChange,
}: GalleryPaginationProps) {
  if (pageCount <= 1 && !(onPageSizeChange && total > PAGE_SIZES[0])) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <nav
      aria-label="Gallery pages"
      className="mt-8 flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:justify-between"
    >
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <p className="tabular-nums">
          Showing {first}–{last} of {total}
        </p>
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <span aria-hidden>Per page</span>
            <Select items={PAGE_SIZE_ITEMS} value={pageSize} onValueChange={(v) => v && onPageSizeChange(v)}>
              <SelectTrigger size="sm" className="w-18 tabular-nums" aria-label="Models per page">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value} className="tabular-nums">
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {pageCount > 1 && (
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
      )}
      <CardSizeSlider />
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

/** Thumbnail size, like the zoom slider in Finder or Photos: small icon ◂━━●━━▸ large icon. */
function CardSizeSlider() {
  const size = useCardSize();
  return (
    <div className="flex w-44 items-center gap-2 text-muted-foreground">
      <ImageIcon className="size-3 shrink-0" aria-hidden />
      <Slider
        aria-label="Thumbnail size"
        min={CARD_SIZE.min}
        max={CARD_SIZE.max}
        step={CARD_SIZE.step}
        value={size}
        onValueChange={(v) => setCardSize(typeof v === "number" ? v : v[0])}
      />
      <ImageIcon className="size-4.5 shrink-0" aria-hidden />
    </div>
  );
}
