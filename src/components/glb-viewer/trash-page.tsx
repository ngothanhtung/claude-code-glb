"use client";

import { useCallback, useEffect, useState } from "react";
import { Box, Film, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TrashItem } from "@/lib/asset-trash";
import { formatBytes, formatDate } from "@/lib/format";
import { ConfirmDelete } from "./confirm-delete";
import { notifyAssetsChanged } from "./viewer-stores";

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

function deletedAgo(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(ms)) return "";
  if (Math.abs(ms) < 60_000) return "just now";
  for (const [unit, size] of UNITS) {
    if (Math.abs(ms) >= size || unit === "minute") return RELATIVE.format(Math.round(ms / size), unit);
  }
  return "";
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as T | { error: string };
  if (!res.ok || (data && typeof data === "object" && "error" in data)) {
    throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return data as T;
}

/**
 * `/trash` — models and animations deleted from the library. Restore puts them back where
 * they were; Delete forever also removes their files from Storage.
 */
export function TrashPage() {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [emptying, setEmptying] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await call<{ items: TrashItem[] }>("/api/trash")).items);
    } catch (error) {
      setItems([]);
      toast.error("Could not load the trash", { description: (error as Error).message });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    call<{ items: TrashItem[] }>("/api/trash")
      .then((data) => !cancelled && setItems(data.items))
      .catch((error: Error) => {
        if (cancelled) return;
        setItems([]);
        toast.error("Could not load the trash", { description: error.message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const withBusy = async (id: string, work: () => Promise<void>) => {
    setBusy((prev) => new Set(prev).add(id));
    try {
      await work();
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const restore = (item: TrashItem) =>
    withBusy(item.id, async () => {
      try {
        await call(item.kind === "model" ? "/api/assets/restore" : "/api/animations/restore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trashId: item.id }),
        });
        setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
        if (item.kind === "model") notifyAssetsChanged();
        toast.success(`Restored ${item.name}`, {
          description: item.kind === "model" ? "Back in the gallery where it was" : `Back on ${item.model}`,
        });
      } catch (error) {
        toast.error(`Could not restore ${item.name}`, { description: (error as Error).message });
      }
    });

  const purge = (item: TrashItem) =>
    withBusy(item.id, async () => {
      try {
        await call(`/api/trash?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
        toast.success(`Deleted ${item.name} forever`);
      } catch (error) {
        toast.error(`Could not delete ${item.name}`, { description: (error as Error).message });
      }
      // A model takes its trashed animations with it: reload rather than guess.
      await load();
    });

  const emptyTrash = async () => {
    setEmptying(true);
    try {
      const { purged } = await call<{ purged: number }>("/api/trash?all=1", { method: "DELETE" });
      toast.success(`Emptied the trash`, { description: `${purged} item${purged === 1 ? "" : "s"} deleted forever` });
    } catch (error) {
      toast.error("Could not empty the trash", { description: (error as Error).message });
    }
    await load();
    setEmptying(false);
  };

  const count = items?.length ?? 0;

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Trash</h1>
          <p className="text-sm text-muted-foreground">
            Deleted models and animations. Restore puts them back; delete forever also removes their files from Storage.
          </p>
        </div>
        <ConfirmDelete
          render={<Button variant="destructive" size="sm" disabled={!count || emptying} />}
          title="Empty the trash?"
          description={`${count} item${count === 1 ? "" : "s"} and their files will be deleted forever. This can't be undone.`}
          confirmLabel="Empty trash"
          onConfirm={() => void emptyTrash()}
        >
          <Trash2 />
          {emptying ? "Emptying…" : "Empty trash"}
        </ConfirmDelete>
      </div>

      {items === null ? (
        <div className="divide-y rounded-xl border">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-4 p-3">
              <Skeleton className="size-14 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed px-8 py-16 text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-muted">
            <Trash2 className="size-6 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <p className="font-medium">The trash is empty</p>
            <p className="text-sm text-muted-foreground">Models and animations you delete show up here.</p>
          </div>
        </div>
      ) : (
        <ul className="divide-y rounded-xl border">
          {items.map((item) => (
            <TrashRow
              key={item.id}
              item={item}
              busy={busy.has(item.id) || emptying}
              onRestore={() => void restore(item)}
              onPurge={() => void purge(item)}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

function TrashRow({
  item,
  busy,
  onRestore,
  onPurge,
}: {
  item: TrashItem;
  busy: boolean;
  onRestore: () => void;
  onPurge: () => void;
}) {
  const what = item.kind === "model" ? "model" : "animation";
  return (
    <li className="flex items-center gap-4 p-3 data-busy:opacity-60" data-busy={busy || undefined}>
      <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
        {item.thumbnailUrl ? (
          // A pre-sized render from Storage; image optimization adds nothing.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.thumbnailUrl} alt="" loading="lazy" className="size-full object-contain" />
        ) : item.kind === "model" ? (
          <Box className="size-6 text-muted-foreground" />
        ) : (
          <Film className="size-6 text-muted-foreground" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`truncate text-sm font-medium ${item.kind === "model" ? "font-mono text-xs" : ""}`}>
            {item.name}
          </span>
          <Badge variant={item.kind === "model" ? "secondary" : "outline"}>{what}</Badge>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {item.model && (
            <>
              <span className="font-mono">{item.model}</span> ·{" "}
            </>
          )}
          {item.size !== null && `${formatBytes(item.size)} · `}
          <span title={item.deletedAt ? formatDate(item.deletedAt) : undefined}>Deleted {deletedAgo(item.deletedAt)}</span>
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              // A disabled button gets no pointer events: the tooltip lives on a wrapper.
              <span tabIndex={item.conflict ? 0 : -1} />
            }
          >
            <Button variant="outline" size="sm" disabled={busy || item.conflict} onClick={onRestore}>
              <RotateCcw />
              Restore
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {item.conflict
              ? `A ${what} named ${item.name} is in the library again — delete or rename it first`
              : `Put the ${what} back`}
          </TooltipContent>
        </Tooltip>
        <ConfirmDelete
          render={<Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Delete ${item.name} forever`} />}
          title="Delete forever?"
          description={
            item.kind === "model" ? (
              <>
                <span className="font-mono">{item.name}</span>, its thumbnail and its animations will be deleted from
                Storage. This can&apos;t be undone.
              </>
            ) : (
              <>
                The animation <span className="font-medium">{item.name}</span> of{" "}
                <span className="font-mono">{item.model}</span> will be deleted from Storage. This can&apos;t be undone.
              </>
            )
          }
          confirmLabel="Delete forever"
          onConfirm={onPurge}
        >
          <Trash2 />
        </ConfirmDelete>
      </div>
    </li>
  );
}
