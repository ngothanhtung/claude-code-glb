"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, CircleAlert, Download, History, Info, Plus, Rotate3d, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelHref } from "@/lib/asset-paths";
import { formatDate } from "@/lib/format";
import {
  clearDownloadLog,
  downloadBatch,
  isBusy,
  urlProblem,
  useDownloadLog,
  useDownloadRows,
  type DownloadRow,
  type LogEntry,
  type RowStatus,
  type ThumbStatus,
} from "./download-batch";
import { ConfirmDelete } from "./confirm-delete";

const STATUS: Record<RowStatus, { label: string; variant: "secondary" | "outline" | "destructive" | "default" } | null> = {
  idle: null,
  queued: { label: "Queued", variant: "outline" },
  downloading: { label: "Downloading", variant: "secondary" },
  saved: { label: "Saved", variant: "default" },
  exists: { label: "Exists", variant: "secondary" },
  failed: { label: "Failed", variant: "destructive" },
};

/** Where the saved model's gallery thumbnail is at. */
function ThumbNote({ thumb }: { thumb?: ThumbStatus }) {
  if (!thumb) return null;
  return (
    <>
      {" · "}
      <span className={cn("inline-flex items-center gap-1", thumb === "failed" && "text-amber-500")}>
        {thumb === "rendering" && <Spinner className="size-3" />}
        {thumb === "rendering" ? "Rendering thumbnail…" : thumb === "ready" ? "Thumbnail ready" : "No thumbnail (the gallery retries)"}
      </span>
    </>
  );
}

/**
 * `/download` — download many .glb links into the library at once (editors only): one URL per
 * row, "Add URL" for another row (pasting several links fills several rows), then Download all.
 */
export function DownloadPage() {
  const rows = useDownloadRows();
  const running = rows.some(isBusy);
  const ready = rows.filter(
    (row) => row.url.trim() && !urlProblem(row.url) && (row.status === "idle" || row.status === "failed"),
  ).length;
  const left = rows.filter(isBusy).length;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    downloadBatch.start();
  };

  return (
    <main className="flex w-full flex-1 flex-col gap-6 p-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Download</h1>
        <p className="text-sm text-muted-foreground">
          Download .glb files from links into the library — two at a time — with their gallery thumbnails. You can leave
          this page while it runs.
        </p>
      </div>

      {/* Rows are checked one by one (invalid ones are skipped), not by the browser. */}
      <form onSubmit={submit} noValidate>
        <Card>
          <CardHeader>
            <CardTitle>Links</CardTitle>
            <CardDescription>
              One .glb URL per field. Paste several links at once to fill several fields. Finished links leave the list
              — see the log below.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {rows.map((row, index) => (
              <UrlRow key={row.id} row={row} index={index} autoFocus={index === rows.length - 1 && !row.url} />
            ))}
            <Button type="button" variant="outline" size="sm" onClick={downloadBatch.add} className="mt-1">
              <Plus />
              Add URL
            </Button>
          </CardContent>
          <CardFooter className="flex-wrap justify-between gap-2 border-t">
            <span className="text-xs text-muted-foreground tabular-nums">
              {running ? `Downloading… ${left} left` : `${rows.length} link${rows.length === 1 ? "" : "s"}`}
            </span>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={ready === 0}>
                {running ? <Spinner /> : <Download />}
                {ready > 0 ? `Download ${ready === 1 ? "1 link" : `all ${ready}`}` : "Download all"}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </form>

      <DownloadLog />
    </main>
  );
}

const TIME = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const DAY_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });
const LOG_ICON = { saved: Check, exists: Info, failed: CircleAlert } satisfies Record<LogEntry["status"], unknown>;
const LOG_TONE = { saved: "text-emerald-500", exists: "text-muted-foreground", failed: "text-destructive" };
/** A thumbnail still "rendering" after this long was cut short (tab closed): the gallery renders it. */
const STALE_RENDER_MS = 5 * 60_000;

/** When: the time for today, else date and time. */
function when(iso: string) {
  const date = new Date(iso);
  return (date.toDateString() === new Date().toDateString() ? TIME : DAY_TIME).format(date);
}

const took = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function thumbOf(entry: LogEntry): ThumbStatus | undefined {
  if (entry.thumb === "rendering" && Date.now() - new Date(entry.at).getTime() > STALE_RENDER_MS) return "failed";
  return entry.thumb ?? undefined;
}

/** Every download made in the app (Firestore "logs", shared by all editors), newest first. */
function DownloadLog() {
  const { entries, error } = useDownloadLog();
  const [clearing, setClearing] = useState(false);
  const failed = entries?.filter((entry) => entry.status === "failed").length ?? 0;

  const clear = async () => {
    setClearing(true);
    try {
      const cleared = await clearDownloadLog();
      toast.success("Log cleared", { description: `${cleared} entr${cleared === 1 ? "y" : "ies"} deleted` });
    } catch (err) {
      toast.error("Could not clear the log", { description: (err as Error).message });
    } finally {
      setClearing(false);
    }
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <History className="size-4 text-muted-foreground" />
            Log
            {entries && entries.length > 0 && (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {entries.length} download{entries.length === 1 ? "" : "s"}
                {failed > 0 && ` · ${failed} failed`}
              </span>
            )}
          </span>
          {entries && entries.length > 0 && (
            <ConfirmDelete
              title="Clear the download log?"
              description="Every entry is deleted for all editors. The downloaded models stay in the library."
              confirmLabel="Clear log"
              onConfirm={() => void clear()}
              render={<Button variant="ghost" size="sm" disabled={clearing} />}
            >
              {clearing ? <Spinner /> : <Trash2 />}
              Clear log
            </ConfirmDelete>
          )}
        </CardTitle>
        <CardDescription>Stored in Firestore (logs) for every editor — the latest 200 shown.</CardDescription>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-2 text-xs text-destructive">Could not load the log: {error}</p>}
        {entries === null ? (
          <div className="divide-y rounded-lg border">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2">
                <Skeleton className="h-16 w-12 rounded-md" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No downloads yet.</p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {entries.map((entry) => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function LogRow({ entry }: { entry: LogEntry }) {
  const Icon = LOG_ICON[entry.status];
  const thumb = thumbOf(entry);
  return (
    <li className="flex items-start gap-3 px-3 py-2 text-xs">
      {entry.thumbnailUrl && entry.fileName ? (
        <ThumbnailLightbox src={entry.thumbnailUrl} name={entry.fileName} />
      ) : (
        <div className="flex h-16 w-12 shrink-0 items-center justify-center rounded-md bg-muted">
          {thumb === "rendering" ? (
            <Spinner className="size-3.5 text-muted-foreground" />
          ) : (
            <Icon className={cn("size-4", LOG_TONE[entry.status])} />
          )}
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon className={cn("size-3.5 shrink-0", LOG_TONE[entry.status])} />
          {entry.fileName ? (
            <Link
              href={modelHref(entry.fileName)}
              className="truncate font-mono text-foreground underline-offset-4 hover:underline"
            >
              {entry.fileName}
            </Link>
          ) : (
            <span className="truncate font-mono">{entry.url}</span>
          )}
        </div>
        <p className={cn("truncate", entry.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
          {entry.detail}
          <ThumbNote thumb={thumb} />
        </p>
        {entry.fileName && (
          <Tooltip>
            <TooltipTrigger render={<p className="truncate font-mono text-muted-foreground/70" />}>{entry.url}</TooltipTrigger>
            <TooltipContent className="max-w-md font-mono break-all">{entry.url}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <div className="shrink-0 text-right text-muted-foreground tabular-nums">
        <Tooltip>
          <TooltipTrigger render={<p />}>{when(entry.at)}</TooltipTrigger>
          <TooltipContent>{formatDate(entry.at)}</TooltipContent>
        </Tooltip>
        <p className="text-muted-foreground/70">{took(entry.ms)}</p>
        {entry.by && <p className="text-muted-foreground/70">{entry.by.split("@")[0]}</p>}
      </div>
    </li>
  );
}

/** The thumbnail, small in the row; click for the full image (lightbox). */
function ThumbnailLightbox({ src, name }: { src: string; name: string }) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            type="button"
            aria-label={`View the thumbnail of ${name}`}
            className="h-16 w-12 shrink-0 cursor-zoom-in overflow-hidden rounded-md bg-muted ring-1 ring-border transition hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        }
      >
        {/* A pre-sized render from Storage; image optimization adds nothing. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" className="size-full object-cover" />
      </DialogTrigger>
      {/* One column no wider than the dialog, so a long file name ends in "…" instead of widening it. */}
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:max-w-lg">
        <DialogHeader className="min-w-0 px-1 pt-1 pr-8">
          <Tooltip>
            <TooltipTrigger render={<DialogTitle className="truncate font-mono text-sm" />}>{name}</TooltipTrigger>
            <TooltipContent className="max-w-md font-mono break-all">{name}</TooltipContent>
          </Tooltip>
          <DialogDescription>Gallery thumbnail</DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-lg bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={`Thumbnail of ${name}`} className="mx-auto max-h-[75vh] w-auto object-contain" />
        </div>
        <DialogFooter className="-mx-3 -mb-3">
          <Link href={modelHref(name)} className={buttonVariants({ size: "sm" })}>
            <Rotate3d />
            Open model
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UrlRow({ row, index, autoFocus }: { row: DownloadRow; index: number; autoFocus: boolean }) {
  const busy = isBusy(row);
  const problem = row.url.trim() ? urlProblem(row.url) : null;
  const status = STATUS[row.status];
  const id = `glb-url-${row.id}`;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="w-5 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">{index + 1}</span>
        <Label htmlFor={id} className="sr-only">
          URL {index + 1}
        </Label>
        <Input
          id={id}
          type="url"
          placeholder="https://…/model.glb"
          value={row.url}
          autoFocus={autoFocus}
          disabled={busy}
          aria-invalid={problem || row.status === "failed" ? true : undefined}
          onChange={(e) => downloadBatch.setUrl(row.id, e.target.value)}
          onPaste={(e) => {
            if (downloadBatch.paste(row.id, e.clipboardData.getData("text"))) e.preventDefault();
          }}
          className="font-mono text-xs"
        />
        {status && (
          <Badge variant={status.variant} className="w-24 shrink-0">
            {row.status === "downloading" && <Spinner />}
            {row.status === "saved" && <Check />}
            {row.status === "exists" && <Info />}
            {row.status === "failed" && <CircleAlert />}
            {status.label}
          </Badge>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => downloadBatch.remove(row.id)}
                aria-label={`Remove URL ${index + 1}`}
              />
            }
          >
            <X />
          </TooltipTrigger>
          <TooltipContent>Remove</TooltipContent>
        </Tooltip>
      </div>
      {(problem || row.detail || row.fileName) && (
        <p className={cn("pl-7 text-xs", problem || row.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
          {problem ?? (
            <>
              {row.fileName && (
                <Link href={modelHref(row.fileName)} className="font-mono text-foreground underline-offset-4 hover:underline">
                  {row.fileName}
                </Link>
              )}
              {row.fileName && row.detail && " · "}
              {row.detail}
              <ThumbNote thumb={row.thumb} />
            </>
          )}
        </p>
      )}
    </div>
  );
}
