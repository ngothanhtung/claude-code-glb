"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { modelFrontAxis } from "@/lib/asset-paths";
import type { DownloadLogEntry as LogEntry, ThumbStatus } from "@/lib/download-log";
import { formatBytes } from "@/lib/format";
import type { GlbInfo } from "@/lib/glb-assets";
import { renderThumbnail } from "./thumbnail-renderer";
import { notifyAssetsChanged } from "./viewer-stores";

/** The batch download page (editors only; see src/lib/guest.ts). */
export const DOWNLOAD_ROUTE = "/download";

/** Downloads running at once: each one streams a whole model through the server. */
const CONCURRENCY = 2;

export type RowStatus = "idle" | "queued" | "downloading" | "saved" | "exists" | "failed";

/** The gallery thumbnail of a saved model is rendered here right after the download. */
export type { ThumbStatus };

export type DownloadRow = {
  id: number;
  url: string;
  status: RowStatus;
  /** Saved (or already existing) file name. */
  fileName?: string;
  /** Size · generator when saved, the reason when it failed. */
  detail?: string;
  thumb?: ThumbStatus;
};

type DownloadResponse =
  | {
      fileName: string;
      skipped: boolean;
      reason: "exists" | "in-progress" | null;
      info: GlbInfo | null;
      url: string | null;
      /** Its download log entry (null if the log couldn't be written). */
      logId: string | null;
    }
  | { error: string };

/* The batch lives outside React so it keeps running when you leave the page (until a reload). */
let nextId = 1;
const blankRow = (url = ""): DownloadRow => ({ id: nextId++, url, status: "idle" });

let rows: DownloadRow[] = [blankRow()];
const listeners = new Set<() => void>();

function setRows(next: DownloadRow[]) {
  rows = next;
  listeners.forEach((listener) => listener());
}

const patch = (id: number, change: Partial<DownloadRow>) =>
  setRows(rows.map((row) => (row.id === id ? { ...row, ...change } : row)));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useDownloadRows = () => useSyncExternalStore(subscribe, () => rows, () => rows);

/* ---------- log: Firestore "logs" via /api/logs, written by the server on each download ---------- */

export type { DownloadLogEntry as LogEntry } from "@/lib/download-log";

export type LogState = { entries: LogEntry[] | null; error: string | null };

const INITIAL_LOG: LogState = { entries: null, error: null };
let logState = INITIAL_LOG;
let logRequest = 0;
const logListeners = new Set<() => void>();

function setLogState(next: LogState) {
  logState = next;
  logListeners.forEach((listener) => listener());
}

/** Reload the log (the newest request wins). */
export async function refreshLog(): Promise<void> {
  const request = ++logRequest;
  try {
    const res = await fetch("/api/logs", { cache: "no-store" });
    const data = (await res.json()) as { entries: LogEntry[] } | { error: string };
    if (request !== logRequest) return;
    if ("error" in data) setLogState({ ...logState, error: data.error });
    else setLogState({ entries: data.entries, error: null });
  } catch (error) {
    if (request === logRequest) setLogState({ ...logState, error: (error as Error).message });
  }
}

const subscribeLog = (listener: () => void) => {
  logListeners.add(listener);
  if (logListeners.size === 1) void refreshLog(); // fresh each time the log comes on screen
  return () => {
    logListeners.delete(listener);
  };
};

export const useDownloadLog = () => useSyncExternalStore(subscribeLog, () => logState, () => INITIAL_LOG);

/** Delete every log entry → how many. */
export async function clearDownloadLog(): Promise<number> {
  const res = await fetch("/api/logs", { method: "DELETE" });
  const data = (await res.json()) as { cleared: number } | { error: string };
  await refreshLog();
  if ("error" in data) throw new Error(data.error);
  return data.cleared;
}

/** Rows that are waiting or running. */
export const isBusy = (row: DownloadRow) =>
  row.status === "queued" || row.status === "downloading" || row.thumb === "rendering";

/** Why a URL can't be downloaded, or null when it looks fine. */
export function urlProblem(url: string): string | null {
  try {
    const { protocol } = new URL(url.trim());
    return protocol === "https:" || protocol === "http:" ? null : "Use an http(s) link";
  } catch {
    return "Not a valid URL";
  }
}

export const downloadBatch = {
  add() {
    setRows([...rows, blankRow()]);
  },
  remove(id: number) {
    const next = rows.filter((row) => row.id !== id || isBusy(row));
    setRows(next.length > 0 ? next : [blankRow()]);
  },
  /** Typing in a finished row starts it over. */
  setUrl(id: number, url: string) {
    patch(id, { url, status: "idle", fileName: undefined, detail: undefined, thumb: undefined });
  },
  /** Several links pasted into one field (one per line or space-separated) become one row each. */
  paste(id: number, text: string): boolean {
    const links = text.split(/\s+/).filter(Boolean);
    if (links.length < 2) return false;
    const index = rows.findIndex((row) => row.id === id);
    const replaced = rows[index]?.url.trim() ? [rows[index]] : [];
    setRows([...rows.slice(0, index), ...replaced, ...links.map((link) => blankRow(link)), ...rows.slice(index + 1)]);
    return true;
  },
  /** Queue every row with a valid URL that hasn't been downloaded yet, then work through the queue. */
  start() {
    const seen = new Set<string>();
    setRows(
      rows.map((row) => {
        const url = row.url.trim();
        if (!url || isBusy(row) || row.status === "saved" || row.status === "exists" || urlProblem(url)) return row;
        // The same link twice in one batch: download it once.
        if (seen.has(url)) return { ...row, status: "failed", detail: "Same URL as a row above" };
        seen.add(url);
        return { ...row, url, status: "queued", fileName: undefined, detail: undefined, thumb: undefined };
      }),
    );
    for (let i = workers; i < CONCURRENCY; i++) void work();
  },
};

let saved = 0;
let noThumbnail = 0;
let workers = 0;

/** A row that is done (saved with its thumbnail, or already there) leaves the list: the log keeps it. */
function finish(rowId: number) {
  const next = rows.filter((row) => row.id !== rowId);
  setRows(next.length > 0 ? next : [blankRow()]);
}

/**
 * Thumbnails render one at a time in this tab (each loads the whole model into WebGL), in a
 * chain of their own so the next downloads don't wait for them. Same renderer and endpoint as
 * the gallery's queue (use-assets.ts), so the card shows it right away.
 */
let thumbnails: Promise<void> = Promise.resolve();

/** Render and upload one thumbnail in the shared chain → how it went. */
function chainThumbnail(logId: string | null, fileName: string, modelUrl: string): Promise<ThumbStatus> {
  const done = thumbnails.then(async (): Promise<ThumbStatus> => {
    let thumb: ThumbStatus = "failed";
    try {
      const blob = await renderThumbnail(modelUrl, modelFrontAxis(fileName));
      // With the log id, the server also puts the thumbnail on the log entry.
      const params = new URLSearchParams({ name: fileName, ...(logId && { log: logId }) });
      const res = await fetch(`/api/assets/thumbnail?${params}`, {
        method: "POST",
        headers: { "Content-Type": blob.type },
        body: blob,
      });
      if (res.ok) {
        thumb = "ready";
        notifyAssetsChanged();
      }
    } catch (error) {
      console.warn(`Thumbnail for ${fileName} failed:`, error);
    }
    if (thumb === "failed" && logId) {
      await fetch(`/api/logs?id=${encodeURIComponent(logId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thumb: "failed" }),
      }).catch(() => null);
    }
    void refreshLog();
    return thumb;
  });
  thumbnails = done.then(() => undefined);
  return done;
}

function queueThumbnail(rowId: number, logId: string | null, fileName: string, modelUrl: string) {
  patch(rowId, { thumb: "rendering" });
  void chainThumbnail(logId, fileName, modelUrl).then((thumb) => {
    if (thumb === "failed") noThumbnail++;
    finish(rowId);
    summarize();
  });
}

/** POST /api/assets → the server's answer (an HTTP error without JSON becomes { error }). */
async function requestDownload(url: string): Promise<DownloadResponse> {
  const res = await fetch("/api/assets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  return (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as DownloadResponse;
}

export type QuickDownloadResult = { status: "saved" | "exists"; fileName: string; detail?: string };

/**
 * One link from the top bar: saved into the library like a batch row (logged, thumbnail
 * rendered in the background) but outside the batch list. Throws with the reason on failure.
 */
export async function downloadOne(url: string): Promise<QuickDownloadResult> {
  try {
    const data = await requestDownload(url.trim());
    if ("error" in data) throw new Error(data.error);
    if (data.skipped) {
      return {
        status: "exists",
        fileName: data.fileName,
        detail: data.reason === "in-progress" ? "Already being downloaded" : "Already in the library",
      };
    }
    notifyAssetsChanged(); // the gallery (if mounted) reloads its list
    if (data.url) void chainThumbnail(data.logId, data.fileName, data.url);
    return {
      status: "saved",
      fileName: data.fileName,
      detail: data.info ? `${formatBytes(data.info.size)} · ${data.info.generator}` : undefined,
    };
  } finally {
    void refreshLog(); // the server wrote the entry
  }
}

/** One worker: take the next queued row until none is left. */
async function work() {
  workers++;
  for (;;) {
    const row = rows.find((r) => r.status === "queued");
    if (!row) break;
    patch(row.id, { status: "downloading" });
    try {
      const data = await requestDownload(row.url);
      let result: Pick<DownloadRow, "status" | "fileName" | "detail">;
      if ("error" in data) {
        result = { status: "failed", detail: data.error };
      } else if (data.skipped) {
        result = {
          status: "exists",
          fileName: data.fileName,
          detail: data.reason === "in-progress" ? "Already being downloaded" : "Already in the library",
        };
      } else {
        saved++;
        result = {
          status: "saved",
          fileName: data.fileName,
          detail: data.info ? `${formatBytes(data.info.size)} · ${data.info.generator}` : undefined,
        };
        notifyAssetsChanged(); // the gallery (if mounted) reloads its list
      }
      patch(row.id, result);
      if (result.status === "saved" && !("error" in data) && data.url) {
        queueThumbnail(row.id, data.logId, data.fileName, data.url); // the row goes once it's rendered
      } else if (result.status !== "failed") {
        finish(row.id); // failed rows stay, to read why and retry
      }
    } catch (error) {
      patch(row.id, { status: "failed", detail: (error as Error).message });
    }
    void refreshLog(); // the server wrote the entry
  }
  workers--;
  summarize();
}

/** Once nothing is downloading or rendering, sum up (useful when the page was left meanwhile). */
function summarize() {
  if (workers > 0 || rows.some(isBusy)) return;
  const failed = rows.filter((r) => r.status === "failed").length;
  if (saved > 0 || failed > 0) {
    const summary = [
      `${saved} saved`,
      failed > 0 && `${failed} failed`,
      noThumbnail > 0 && `${noThumbnail} without thumbnail (the gallery retries)`,
    ]
      .filter(Boolean)
      .join(" · ");
    if (failed || noThumbnail) toast.warning("Batch download finished", { description: summary });
    else toast.success("Batch download finished", { description: summary });
  }
  saved = 0;
  noThumbnail = 0;
}
