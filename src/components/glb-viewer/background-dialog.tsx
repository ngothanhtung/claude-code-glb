"use client";

import { useRef, useState, type DragEvent, type ReactNode } from "react";
import NextImage from "next/image";
import Link from "next/link";
import { Ban, Check, ImagePlus, Images, Settings2, Upload, X } from "lucide-react";
import type { BackgroundPreset } from "@/lib/backgrounds";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { useModelBackgrounds } from "./background-presets";
import { BACKGROUNDS_ROUTE } from "./backgrounds-route";
import { ConfirmDelete } from "./confirm-delete";
import { presetBackground, type Background } from "./viewer-stores";

/** The stage's own backdrop, shown for "None". */
const NONE_BACKDROP = "bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]";

type Props = {
  background: Background | null;
  backgrounds: ReturnType<typeof useModelBackgrounds>;
  /** Asset id of a library model; null for a local file. */
  model: string | null;
  canEdit: boolean;
  /** Add an image: saved to the model (library model) or kept in the browser (local file). Editors only. */
  onUpload?: (file: File) => Promise<void> | void;
};

/** Where the current background comes from, in words. */
function sourceOf(background: Background | null, model: string | null) {
  if (!background) return "None";
  if (!background.preset) return "Your image · this session";
  return background.owner && background.owner === model ? "This model" : "Shared";
}

/**
 * The viewer's Background card: the current background, with the picker in a dialog (the
 * model's own backgrounds, the shared ones, uploads).
 */
export function BackgroundCard(props: Props) {
  const { background, backgrounds, model } = props;
  const [open, setOpen] = useState(false);
  const error = backgrounds.shared?.manifestError ?? backgrounds.own?.manifestError;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Background</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2.5 text-sm">
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger
            render={
              <button
                type="button"
                aria-label="Change background"
                className="group/current relative block aspect-video w-full overflow-hidden rounded-lg ring-1 ring-border outline-none hover:ring-foreground/40 focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            <Thumb background={background} sizes="320px" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-medium text-white opacity-0 transition-opacity group-hover/current:opacity-100 group-focus-visible/current:opacity-100">
              <Images className="mr-1.5 size-3.5" />
              Change…
            </span>
          </DialogTrigger>
          <BackgroundDialogContent {...props} onDone={() => setOpen(false)} />
        </Dialog>

        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Tooltip>
              <TooltipTrigger render={<p className="truncate font-medium" />}>{background?.name ?? "None"}</TooltipTrigger>
              <TooltipContent>{background?.name ?? "No background"}</TooltipContent>
            </Tooltip>
            <p className="truncate text-xs text-muted-foreground">{sourceOf(background, model)}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <Images />
            Change
          </Button>
          {background && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant="ghost" size="icon-sm" aria-label="No background" onClick={() => backgrounds.choose(null)} />
                }
              >
                <X />
              </TooltipTrigger>
              <TooltipContent>No background</TooltipContent>
            </Tooltip>
          )}
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}

/** A background's picture: the optimized image, a local blob, or the None backdrop. */
function Thumb({ background, sizes }: { background: Background | null; sizes: string }) {
  if (!background) {
    return (
      <span className={cn("absolute inset-0 flex items-center justify-center", NONE_BACKDROP)}>
        <Ban className="size-5 text-muted-foreground" />
      </span>
    );
  }
  if (background.source) {
    return <NextImage src={background.source} alt="" fill sizes={sizes} className="object-cover" draggable={false} />;
  }
  // A local blob URL picked by the user; next/image can't optimize it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={background.url} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />;
}

function BackgroundDialogContent({ background, backgrounds, model, canEdit, onUpload, onDone }: Props & { onDone: () => void }) {
  const { shared, own, choose, remove, uploading } = backgrounds;
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const showOwn = model !== null && (canEdit || (own?.items.length ?? 0) > 0);
  const local = background && !background.preset ? background : null;

  const pick = (next: Background | null) => {
    choose(next);
    onDone();
  };

  const addFiles = async (files: File[]) => {
    if (!onUpload) return;
    // A local file keeps one image at a time; a library model takes them all.
    for (const file of model ? files : files.slice(0, 1)) await onUpload(file);
  };

  const dropProps = onUpload && {
    onDragEnter: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDragLeave: (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      void addFiles([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")));
    },
  };

  const uploadTile = onUpload && (
    <button
      type="button"
      onClick={() => inputRef.current?.click()}
      disabled={uploading}
      className="flex aspect-video flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:pointer-events-none disabled:opacity-60"
    >
      {uploading ? <Spinner className="size-4" /> : <Upload className="size-4" />}
      {uploading ? "Uploading…" : model ? "Upload images" : local ? "Replace image" : "Use an image"}
      {!uploading && <span className="text-[11px] text-muted-foreground/80">or drop them here</span>}
    </button>
  );

  return (
    <DialogContent className="grid max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-3xl" {...dropProps}>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple={model !== null}
        className="hidden"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />

      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Background</DialogTitle>
        <DialogDescription>
          The image behind the model — blurred by the lens, and included in screenshots.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-6 overflow-y-auto p-4">
        {showOwn && (
          <Section
            title="This model"
            description={
              canEdit
                ? "Saved with this model — it opens with the first one. Only this model offers them."
                : "Chosen for this model — it opens with the first one."
            }
          >
            {own === null ? (
              <Skeleton className="aspect-video rounded-lg" />
            ) : (
              own.items.map((preset, i) => (
                <Option
                  key={preset.file}
                  label={preset.name}
                  badge={i === 0 ? "Opens with" : undefined}
                  selected={background?.owner === model && background.preset === preset.file}
                  onSelect={() => pick(presetBackground(preset, model!))}
                  action={canEdit && <DeleteOwn preset={preset} onDelete={() => void remove(preset)} />}
                >
                  <NextImage src={preset.url} alt="" fill sizes="240px" className="object-cover" draggable={false} />
                </Option>
              ))
            )}
            {uploadTile}
          </Section>
        )}

        <Section
          title="Shared"
          description="Offered with every model."
          aside={
            canEdit && (
              <Link href={BACKGROUNDS_ROUTE} onClick={onDone} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                <Settings2 />
                Manage
              </Link>
            )
          }
        >
          <Option label="None" selected={!background} onSelect={() => pick(null)}>
            <span className={cn("absolute inset-0 flex items-center justify-center", NONE_BACKDROP)}>
              <Ban className="size-5 text-muted-foreground" />
            </span>
          </Option>
          {shared === null
            ? Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="aspect-video rounded-lg" />)
            : shared.items.map((preset) => (
                <Option
                  key={preset.file}
                  label={preset.name}
                  selected={!background?.owner && background?.preset === preset.file}
                  onSelect={() => pick(presetBackground(preset))}
                >
                  <NextImage src={preset.url} alt="" fill sizes="240px" className="object-cover" draggable={false} />
                </Option>
              ))}
          {local && (
            <Option label={local.name} badge="Your image" selected onSelect={onDone}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={local.url} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
            </Option>
          )}
          {!showOwn && uploadTile}
        </Section>
      </div>

      <div className="border-t px-4 py-3 text-xs text-muted-foreground">
        {onUpload
          ? model
            ? "JPG, PNG, WebP or AVIF, up to 9 MB · uploads go to this model."
            : "A local file's image stays in your browser for this session."
          : "Backgrounds are included in screenshots."}
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80 backdrop-blur-sm">
          <span className="flex items-center gap-2 text-sm font-medium">
            <ImagePlus className="size-4" />
            {model ? "Drop images to add them to this model" : "Drop an image to use it"}
          </span>
        </div>
      )}
    </DialogContent>
  );
}

function Section({
  title,
  description,
  aside,
  children,
}: {
  title: string;
  description: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {aside}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{children}</div>
    </section>
  );
}

/** One background to pick: the picture, its name, and an optional action (delete) on hover. */
function Option({
  label,
  badge,
  selected,
  onSelect,
  action,
  children,
}: {
  label: string;
  badge?: string;
  selected: boolean;
  onSelect: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="group/option relative min-w-0">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={label}
        className="block w-full space-y-1.5 rounded-lg text-left outline-none"
      >
        <span
          className={cn(
            "relative block aspect-video overflow-hidden rounded-lg ring-1 ring-border transition-shadow group-hover/option:ring-foreground/40",
            "group-focus-visible/option:ring-2 group-focus-visible/option:ring-ring",
            selected && "ring-2 ring-primary group-hover/option:ring-primary",
          )}
        >
          {children}
          {badge && (
            <Badge className="absolute bottom-1.5 left-1.5 h-5 bg-black/65 px-1.5 text-[10px] text-white backdrop-blur">{badge}</Badge>
          )}
          {selected && (
            <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
              <Check className="size-3" strokeWidth={3} />
            </span>
          )}
        </span>
        <span className="block truncate px-0.5 text-xs">{label}</span>
      </button>
      {action}
    </div>
  );
}

function DeleteOwn({ preset, onDelete }: { preset: BackgroundPreset; onDelete: () => void }) {
  return (
    <ConfirmDelete
      render={
        <Button
          variant="secondary"
          size="icon-xs"
          className="absolute top-1.5 left-1.5 opacity-0 shadow-sm transition-opacity group-hover/option:opacity-100 focus-visible:opacity-100"
          aria-label={`Delete ${preset.name}`}
        />
      }
      tooltip="Delete"
      title="Delete this background?"
      description={
        <>
          <span className="font-medium text-foreground">{preset.name}</span> will be deleted from this model, with its image
          in Storage. This can&apos;t be undone.
        </>
      }
      onConfirm={onDelete}
    >
      <X />
    </ConfirmDelete>
  );
}
