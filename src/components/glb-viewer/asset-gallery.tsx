"use client";

import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDownUp, CalendarArrowDown, Check, FileBox, GripVertical, Rotate3d, Trash2 } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelHref } from "@/lib/asset-paths";
import { cn } from "cn";
import { pageCountFor, useCardSize } from "./gallery-location";
import { ConfirmDelete } from "./confirm-delete";
import { GalleryPagination } from "./gallery-pagination";
import type { AssetItem } from "./use-assets";

/**
 * Card backdrop: dark warm vignette with a soft floor glow, like a character gallery.
 * Inside a `group` (gallery card) the glow brightens and the render zooms gently on hover.
 */
export function AssetThumb({ item, className }: { item: AssetItem; className?: string }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden bg-[radial-gradient(ellipse_90%_70%_at_50%_95%,#3d2c20_0%,#1b1410_55%,#0d0a08_100%)]",
        className,
      )}
    >
      <div
        aria-hidden
        className="absolute bottom-[6%] left-1/2 h-[9%] w-3/4 -translate-x-1/2 rounded-[50%] bg-amber-100/15 blur-xl transition-[background-color,width] duration-500 group-hover:w-[85%] group-hover:bg-amber-100/30"
      />
      {item.thumbnailUrl ? (
        // key: a new URL (session blob → saved file) gets a fresh fade-in.
        <ThumbImage key={item.thumbnailUrl} src={item.thumbnailUrl} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-white/40">
          {item.thumbnailState === "failed" ? (
            <FileBox className="size-5" />
          ) : item.thumbnailState === "rendering" ? (
            <Spinner className="size-5" />
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Fades in once decoded instead of popping in line by line. Inside a gallery card (`group`),
 * hovering zooms the character in a touch.
 */
function ThumbImage({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    // Thumbnails are pre-sized renders (or session blob URLs); Next image optimization adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      draggable={false}
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      data-loaded={loaded || undefined}
      className="absolute inset-0 size-full origin-[50%_60%] scale-[0.97] object-contain opacity-0 transition-[opacity,scale] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] data-loaded:scale-100 data-loaded:opacity-100 motion-safe:group-hover:scale-[1.045]"
    />
  );
}

type AssetGalleryProps = {
  /** The models on this page (loaded page by page from the server). */
  items: AssetItem[];
  /** Models in the whole library; null until known. */
  total: number | null;
  /** The page is loading: show placeholders instead of `items`. */
  loading: boolean;
  /** 1-based page shown. */
  page: number;
  onPageChange: (page: number) => void;
  /** Cards per page. */
  pageSize: number;
  /** Pick another page size; omit to hide the choice. */
  onPageSizeChange?: (size: number) => void;
  /** Persist a new order (Firestore). Omit to hide reordering (e.g. in production). */
  onSaveOrder?: (order: string[]) => Promise<void>;
  /** Every model, for reordering across pages; null until `onLoadAll` has fetched it. */
  allItems?: AssetItem[] | null;
  /** Fetch every model (entering reorder mode). */
  onLoadAll?: () => Promise<void>;
  /** Drop the full list (leaving reorder mode). */
  onReleaseAll?: () => void;
  /** Delete a model (two-click confirm on each card). Omit to hide (e.g. in production). */
  onDelete?: (name: string) => void;
  /** Mention that a .glb can be dropped anywhere (not for guests). */
  canDrop?: boolean;
};

/**
 * Full-width card wall in the stored order, one page (`pageSize` cards) at a time. "Reorder"
 * loads every model and switches to drag-and-drop mode over all of them at once, so cards can
 * move across pages (mouse, touch or keyboard: focus a card, Space, arrows, Space); "Save
 * order" stores it in Firestore.
 */
export function AssetGallery({
  items,
  total,
  loading,
  page,
  onPageChange,
  pageSize,
  onPageSizeChange,
  onSaveOrder,
  allItems = null,
  onLoadAll,
  onReleaseAll,
  onDelete,
  canDrop,
}: AssetGalleryProps) {
  const pending = items.filter((i) => i.thumbnailState === "queued" || i.thumbnailState === "rendering").length;

  /** Working order while reordering; null when not in reorder mode. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const editing = draft !== null && allItems !== null;

  // Live item data (thumbnails keep updating) in draft order; models added meanwhile go last.
  const everything = useMemo(() => allItems ?? [], [allItems]);
  const ordered = useMemo(() => {
    if (!draft) return everything;
    const byName = new Map(everything.map((i) => [i.name, i]));
    const inDraft = new Set(draft);
    return [...draft.flatMap((name) => byName.get(name) ?? []), ...everything.filter((i) => !inDraft.has(i.name))];
  }, [everything, draft]);
  const dirty = editing && ordered.some((item, i) => item.name !== everything[i]?.name);

  const cardSize = useCardSize();
  const pageCount = pageCountFor(total ?? 0, pageSize);
  // Placeholders for the cards this page will hold (a few until the library size is known).
  const placeholders = total === null ? 6 : Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize));

  const startReorder = async () => {
    if (!onLoadAll) return;
    setStarting(true);
    try {
      await onLoadAll();
      setDraft([]); // `ordered` starts as the stored order
    } catch (error) {
      toast.error("Could not load every model", { description: (error as Error).message });
    } finally {
      setStarting(false);
    }
  };

  const stopReorder = () => {
    setDraft(null);
    onReleaseAll?.();
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const names = ordered.map((i) => i.name);
    setDraft(arrayMove(names, names.indexOf(String(active.id)), names.indexOf(String(over.id))));
  };

  const save = async () => {
    if (!onSaveOrder) return;
    setSaving(true);
    try {
      await onSaveOrder(ordered.map((i) => i.name));
      toast.success("Order saved", { description: "Firestore · models" });
      stopReorder();
    } catch (error) {
      toast.error("Could not save order", {
        description: (error as Error).message,
      });
    } finally {
      setSaving(false);
    }
  };

  const sortNewestFirst = () =>
    setDraft([...ordered].sort((a, b) => b.added.localeCompare(a.added)).map((i) => i.name));

  return (
    // Scrolls with the page (not an inner box), so the scroll position can be restored.
    <div className="bg-background" style={{ "--card-min": `${cardSize}px` } as CSSProperties}>
      <div className="p-4">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight">Models</h2>
            <p className="text-sm text-muted-foreground">
              {editing
                ? `All ${ordered.length} models on one page — drag cards to arrange them, then save (stored in Firestore)`
                : `${total === null ? "Loading…" : `${total} in the library`} · click a card to open${canDrop ? ", or drop a .glb anywhere" : ""}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pending > 0 && !editing && (
              <span className="mr-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                Rendering previews · {pending} left
              </span>
            )}
            {onSaveOrder &&
              (editing ? (
                <>
                  <Button variant="ghost" size="sm" onClick={sortNewestFirst} disabled={saving}>
                    <CalendarArrowDown />
                    Newest first
                  </Button>
                  <Button variant="outline" size="sm" onClick={stopReorder} disabled={saving}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={save} disabled={!dirty || saving}>
                    {saving ? <Spinner /> : <Check />}
                    Save order
                  </Button>
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void startReorder()}
                  disabled={starting || !onLoadAll || total === null || total < 2}
                >
                  {starting ? <Spinner /> : <ArrowDownUp />}
                  Reorder
                </Button>
              ))}
          </div>
        </div>

        {editing ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={ordered.map((i) => i.name)} strategy={rectSortingStrategy}>
              <div className={GRID}>
                {ordered.map((item, index) => (
                  <SortableCard key={item.name} item={item} position={index + 1} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : (
          <div className={GRID}>
            {loading &&
              Array.from({ length: placeholders }, (_, i) => (
                <Skeleton key={i} className="aspect-[3/4] rounded-xl bg-muted/40" />
              ))}

            {items.map((item, index) => (
              <GalleryCard key={item.name} item={item} index={index} onDelete={onDelete} />
            ))}
          </div>
        )}

        {/* Stays up while the next page loads, so the controls don't jump. */}
        {!editing && total !== null && (
          <GalleryPagination
            page={page}
            pageCount={pageCount}
            pageSize={pageSize}
            total={total}
            onNavigate={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        )}
      </div>
    </div>
  );
}

/** Card width follows the size slider (`--card-min`, set on the gallery). */
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(var(--card-min,240px),45%),1fr))] gap-4";

/** Max card tilt in degrees while hovering — subtle, since the character itself turns too. */
const TILT = 3;

/**
 * Image-only card (name and size live in the viewer's Model info panel).
 * Enters with a short staggered rise. On hover the character turns slightly (CSS, see
 * ThumbImage), and the card lifts, tilts a little and picks up a soft cursor-following
 * highlight. Motion is skipped with prefers-reduced-motion.
 */
function GalleryCard({ item, index, onDelete }: { item: AssetItem; index: number; onDelete?: (name: string) => void }) {
  const onPointerMove = (e: PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); // 0..1
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    el.style.setProperty("--mx", `${x * 100}%`);
    el.style.setProperty("--my", `${y * 100}%`);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.style.setProperty("--rx", `${(0.5 - y) * TILT * 2}deg`);
    el.style.setProperty("--ry", `${(x - 0.5) * TILT * 2}deg`);
  };
  const onPointerLeave = (e: PointerEvent<HTMLAnchorElement>) => {
    const el = e.currentTarget;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  };

  return (
    // The wrapper is the hover group, so the delete button (a sibling: no buttons inside a link)
    // keeps the card in its hover state.
    <div
      // Stagger the first rows only, so long lists don't keep animating in.
      style={{ animationDelay: `${Math.min(index, 16) * 35}ms` }}
      className="group relative fill-mode-both motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-500"
    >
      {/* A real link: the model page has its own URL (refresh-safe, middle-click opens a new tab). */}
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href={modelHref(item.name)}
              onPointerMove={onPointerMove}
              onPointerLeave={onPointerLeave}
              aria-label={`Open ${item.name}`}
              className="relative block rounded-xl text-left outline-none perspective-[1000px]"
            />
          }
        >
          <div className="relative overflow-hidden rounded-xl ring-1 ring-white/5 transition-[translate,scale,transform,box-shadow] duration-300 ease-out transform-[rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))] group-hover:shadow-[0_22px_45px_-18px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_255_255/0.14)] group-has-focus-visible:ring-2 group-has-focus-visible:ring-ring motion-safe:group-hover:-translate-y-1.5 motion-safe:group-active:scale-[0.98]">
            <AssetThumb item={item} className="aspect-[3/4]" />
            {/* Soft highlight that follows the cursor. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_var(--mx,50%)_var(--my,30%),rgb(255_244_230/0.12),transparent_55%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            />
            {/* "Opens in 3D" hint. */}
            <span
              aria-hidden
              className="absolute right-2.5 bottom-2.5 flex size-8 translate-y-1 items-center justify-center rounded-full bg-black/55 text-white/90 opacity-0 ring-1 ring-white/15 backdrop-blur transition-[opacity,translate] duration-300 group-hover:translate-y-0 group-hover:opacity-100 group-has-focus-visible:translate-y-0 group-has-focus-visible:opacity-100"
            >
              <Rotate3d className="size-4" />
            </span>
          </div>
        </TooltipTrigger>
        <TooltipContent className="font-mono">{item.name}</TooltipContent>
      </Tooltip>
      {onDelete && <DeleteCardButton name={item.name} onDelete={onDelete} />}
    </div>
  );
}

/** Trash button on a card; deleting asks for confirmation first. */
function DeleteCardButton({ name, onDelete }: { name: string; onDelete: (name: string) => void }) {
  return (
    <ConfirmDelete
      title="Delete this model?"
      description={
        <>
          <span className="font-mono text-xs">{name}</span> goes to the trash with its thumbnail and animations. You
          can undo right after.
        </>
      }
      onConfirm={() => onDelete(name)}
      tooltip="Delete model"
      render={
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete ${name}`}
          className="absolute top-2.5 right-2.5 z-10 rounded-full bg-black/55 text-white/80 opacity-0 ring-1 ring-white/15 backdrop-blur transition-[opacity,translate,background-color,color] duration-300 group-hover:opacity-100 hover:bg-destructive hover:text-white focus-visible:opacity-100 motion-safe:group-hover:-translate-y-1.5 data-popup-open:opacity-100 dark:hover:bg-destructive"
        />
      }
    >
      <Trash2 className="size-3.5" />
    </ConfirmDelete>
  );
}

function SortableCard({ item, position }: { item: AssetItem; position: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.name });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      aria-label={`${item.name}, position ${position}`}
      data-dragging={isDragging || undefined}
      className="group/sort relative cursor-grab touch-none rounded-xl outline-none select-none active:cursor-grabbing data-dragging:z-10"
    >
      <div className="relative overflow-hidden rounded-xl ring-1 ring-white/15 transition-[scale,rotate,box-shadow] duration-200 ease-out group-hover/sort:ring-white/30 group-focus-visible/sort:ring-2 group-focus-visible/sort:ring-ring group-data-dragging/sort:shadow-[0_28px_55px_-15px_rgb(0_0_0/0.95)] group-data-dragging/sort:ring-2 group-data-dragging/sort:ring-primary motion-safe:group-data-dragging/sort:scale-[1.04] motion-safe:group-data-dragging/sort:rotate-1">
        <AssetThumb item={item} className="pointer-events-none aspect-[3/4]" />
      </div>
      <Badge className="absolute top-2 left-2 h-6 rounded-md bg-black/60 px-1.5 text-white tabular-nums backdrop-blur">
        <GripVertical className="text-white/60" />
        {position}
      </Badge>
    </div>
  );
}
