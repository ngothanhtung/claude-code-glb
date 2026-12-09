"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import NextImage from "next/image";
import Link from "next/link";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ExternalLink, GripVertical, ImagePlus, Images, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { modelHref, assetNameFromId } from "@/lib/asset-paths";
import type { BackgroundList, BackgroundPreset } from "@/lib/backgrounds";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { deleteBackground, fetchBackgrounds, uploadBackground } from "./background-presets";
import { ConfirmDelete } from "./confirm-delete";

type ModelBackgrounds = { model: string; items: BackgroundPreset[] };

async function send(method: "PATCH" | "PUT", body: unknown): Promise<void> {
  const res = await fetch("/api/backgrounds", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { error?: string };
  if (data.error) throw new Error(data.error);
}

/**
 * `/backgrounds` — the background library (editors only): the shared backgrounds every model
 * offers (upload, rename, drag to reorder, delete), and an overview of the models that have
 * backgrounds of their own (managed in that model's Background card).
 */
export function BackgroundsPage() {
  const [shared, setShared] = useState<BackgroundList | null>(null);
  const [models, setModels] = useState<ModelBackgrounds[] | null>(null);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    setShared(await fetchBackgrounds());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchBackgrounds().then((list) => !cancelled && setShared(list));
    void fetch("/api/backgrounds?all", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ models?: ModelBackgrounds[] }>)
      .then((data) => !cancelled && setModels(data.models ?? []))
      .catch(() => !cancelled && setModels([]));
    return () => {
      cancelled = true;
    };
  }, []);

  /** Upload one after another; each lands first in the list. */
  const upload = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length < files.length) toast.error("Only images can be backgrounds", { description: "JPG, PNG, WebP or AVIF" });
    setUploading((n) => n + images.length);
    let saved = 0;
    for (const file of images) {
      try {
        const item = await uploadBackground(file);
        saved++;
        setShared((list) => ({ items: [item, ...(list?.items ?? [])], manifestError: list?.manifestError ?? null }));
      } catch (error) {
        toast.error(`Could not upload ${file.name}`, { description: (error as Error).message });
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (saved > 0) toast.success(saved === 1 ? "Background uploaded" : `${saved} backgrounds uploaded`);
  };

  const rename = async (preset: BackgroundPreset, name: string) => {
    const label = name.trim();
    if (!label || label === preset.name) return;
    setShared((list) => list && { ...list, items: list.items.map((p) => (p.file === preset.file ? { ...p, name: label } : p)) });
    try {
      await send("PATCH", { file: preset.file, name: label });
    } catch (error) {
      toast.error("Could not rename", { description: (error as Error).message });
      void reload();
    }
  };

  const reorder = async (order: string[]) => {
    setShared((list) => list && { ...list, items: order.map((file) => list.items.find((p) => p.file === file)!) });
    try {
      await send("PUT", { order });
    } catch (error) {
      toast.error("Could not save the order", { description: (error as Error).message });
      void reload();
    }
  };

  const remove = async (preset: BackgroundPreset, model?: string) => {
    try {
      await deleteBackground(preset.file, model);
      if (model) {
        setModels((list) =>
          (list ?? [])
            .map((m) => (m.model === model ? { ...m, items: m.items.filter((p) => p.file !== preset.file) } : m))
            .filter((m) => m.items.length > 0),
        );
      } else {
        setShared((list) => list && { ...list, items: list.items.filter((p) => p.file !== preset.file) });
      }
      toast.success("Background deleted", { description: preset.name });
    } catch (error) {
      toast.error("Could not delete the background", { description: (error as Error).message });
    }
  };

  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    void upload([...e.dataTransfer.files]);
  };

  return (
    <main
      className="relative flex w-full flex-1 flex-col gap-6 p-6"
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple
        className="hidden"
        onChange={(e) => {
          void upload([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Backgrounds</h1>
          <p className="text-sm text-muted-foreground">
            Shared backgrounds are offered with every model. A model can also have its own — upload them in its Background
            card; it opens with the first one.
          </p>
        </div>
        <Button onClick={() => inputRef.current?.click()}>
          <Upload />
          Upload images
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Shared
            {shared && <span className="text-sm font-normal text-muted-foreground">{shared.items.length}</span>}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Drag the handle to change the order the viewer shows them in · click a name to rename · drop images anywhere on
            this page to upload (JPG, PNG, WebP or AVIF, up to 9 MB).
          </p>
        </CardHeader>
        <CardContent>
          {shared?.manifestError && <p className="mb-3 text-sm text-destructive">{shared.manifestError}</p>}
          {shared === null ? (
            <div className={GRID}>
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="aspect-video rounded-lg" />
              ))}
            </div>
          ) : shared.items.length === 0 && uploading === 0 ? (
            <Empty className="border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ImagePlus />
                </EmptyMedia>
                <EmptyTitle>No shared backgrounds yet</EmptyTitle>
                <EmptyDescription>Upload images, or drop them here.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <SharedGrid items={shared.items} uploading={uploading} onReorder={reorder} onRename={rename} onDelete={remove} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Per model</CardTitle>
          <p className="text-sm text-muted-foreground">
            Models with backgrounds of their own (stored with the model). Open a model to upload or reorder its own.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {models === null ? (
            <Skeleton className="h-24 rounded-lg" />
          ) : models.length === 0 ? (
            <p className="text-sm text-muted-foreground">No model has a background of its own yet.</p>
          ) : (
            models.map(({ model, items }) => (
              <div key={model} className="space-y-2">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <Link
                    href={modelHref(assetNameFromId(model))}
                    className="flex min-w-0 items-center gap-1.5 font-mono text-xs hover:underline"
                  >
                    <span className="truncate">{model}</span>
                    <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                  </Link>
                  <span className="shrink-0 text-xs text-muted-foreground">{items.length}</span>
                </div>
                <div className={GRID}>
                  {items.map((preset, i) => (
                    <BackgroundCard
                      key={preset.file}
                      preset={preset}
                      badge={i === 0 ? "Opens with" : undefined}
                      onDelete={() => void remove(preset, model)}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/70 backdrop-blur-sm">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Images className="size-4" />
            Drop images to add shared backgrounds
          </div>
        </div>
      )}
    </main>
  );
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3";

function SharedGrid({
  items,
  uploading,
  onReorder,
  onRename,
  onDelete,
}: {
  items: BackgroundPreset[];
  uploading: number;
  onReorder: (order: string[]) => void;
  onRename: (preset: BackgroundPreset, name: string) => void;
  onDelete: (preset: BackgroundPreset) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const files = items.map((p) => p.file);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(arrayMove(files, files.indexOf(String(active.id)), files.indexOf(String(over.id))));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={files} strategy={rectSortingStrategy}>
        <div className={GRID}>
          {Array.from({ length: uploading }, (_, i) => (
            <div key={`up-${i}`} className="flex aspect-video items-center justify-center rounded-lg bg-muted/50">
              <Spinner className="size-4 text-muted-foreground" />
            </div>
          ))}
          {items.map((preset, i) => (
            <SortableBackground
              key={preset.file}
              preset={preset}
              position={i + 1}
              onRename={(name) => onRename(preset, name)}
              onDelete={() => onDelete(preset)}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableBackground({
  preset,
  position,
  onRename,
  onDelete,
}: {
  preset: BackgroundPreset;
  position: number;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: preset.file,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-dragging={isDragging || undefined}
      className="relative data-dragging:z-10"
    >
      <BackgroundCard
        preset={preset}
        dragging={isDragging}
        handle={
          <Badge
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Move ${preset.name}, position ${position}`}
            className="absolute top-2 left-2 h-6 cursor-grab touch-none rounded-md bg-black/60 px-1.5 text-white tabular-nums backdrop-blur active:cursor-grabbing"
          >
            <GripVertical className="text-white/60" />
            {position}
          </Badge>
        }
        onRename={onRename}
        onDelete={onDelete}
      />
    </div>
  );
}

function BackgroundCard({
  preset,
  badge,
  handle,
  dragging,
  onRename,
  onDelete,
}: {
  preset: BackgroundPreset;
  badge?: string;
  handle?: ReactNode;
  dragging?: boolean;
  onRename?: (name: string) => void;
  onDelete: () => void;
}) {
  const commit = (input: HTMLInputElement) => {
    const name = input.value.trim();
    if (!name) input.value = preset.name;
    else onRename?.(name);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
    if (e.key === "Escape") {
      e.currentTarget.value = preset.name;
      e.currentTarget.blur();
    }
  };

  return (
    <div
      className={cn(
        "group/bg overflow-hidden rounded-lg bg-card ring-1 ring-border transition-shadow",
        dragging && "shadow-2xl ring-2 ring-primary",
      )}
    >
      <div className="relative aspect-video bg-muted">
        <NextImage src={preset.url} alt="" fill sizes="320px" className="object-cover" draggable={false} />
        {handle}
        {badge && (
          <Badge variant="secondary" className="absolute top-2 left-2 bg-black/60 text-white backdrop-blur">
            {badge}
          </Badge>
        )}
        <ConfirmDelete
          render={
            <Button
              variant="secondary"
              size="icon-sm"
              className="absolute top-2 right-2 opacity-0 shadow-sm transition-opacity group-hover/bg:opacity-100 focus-visible:opacity-100"
              aria-label={`Delete ${preset.name}`}
            />
          }
          tooltip="Delete"
          title="Delete this background?"
          description={
            <>
              <span className="font-medium text-foreground">{preset.name}</span> and its image in Storage will be deleted.
              This can&apos;t be undone.
            </>
          }
          onConfirm={onDelete}
        >
          <Trash2 />
        </ConfirmDelete>
      </div>
      <div className="p-2">
        {onRename ? (
          <Input
            key={preset.name}
            defaultValue={preset.name}
            aria-label="Name"
            maxLength={80}
            onBlur={(e) => commit(e.currentTarget)}
            onKeyDown={onKeyDown}
            className="h-7 border-transparent bg-transparent px-1.5 shadow-none hover:border-input focus-visible:border-ring dark:bg-transparent"
          />
        ) : (
          <p className="truncate px-1.5 text-sm">{preset.name}</p>
        )}
        <p className="truncate px-1.5 font-mono text-[11px] text-muted-foreground">{preset.file}</p>
      </div>
    </div>
  );
}
