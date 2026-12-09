"use client";

import { useCallback, useEffect, useState } from "react";
import { Box, Film, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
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
          {emptying ? <Spinner /> : <Trash2 />}
          {emptying ? "Emptying…" : "Empty trash"}
        </ConfirmDelete>
      </div>

      {items === null ? (
        <ItemGroup className="gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Item key={i} variant="outline">
              <ItemMedia>
                <Skeleton className="size-14 rounded-lg" />
              </ItemMedia>
              <ItemContent className="gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/4" />
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      ) : items.length === 0 ? (
        <Empty className="flex-none border py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Trash2 />
            </EmptyMedia>
            <EmptyTitle>The trash is empty</EmptyTitle>
            <EmptyDescription>Models and animations you delete show up here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {items.map((item) => (
            <TrashRow
              key={item.id}
              item={item}
              busy={busy.has(item.id) || emptying}
              onRestore={() => void restore(item)}
              onPurge={() => void purge(item)}
            />
          ))}
        </ItemGroup>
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
    <Item variant="outline" role="listitem" className="data-busy:opacity-60" data-busy={busy || undefined}>
      <ItemMedia className="size-14 overflow-hidden rounded-lg bg-muted">
        {item.thumbnailUrl ? (
          // A pre-sized render from Storage; image optimization adds nothing.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.thumbnailUrl} alt="" loading="lazy" className="size-full object-contain" />
        ) : item.kind === "model" ? (
          <Box className="size-6 text-muted-foreground" />
        ) : (
          <Film className="size-6 text-muted-foreground" />
        )}
      </ItemMedia>

      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0">
          <span className={cn("truncate", item.kind === "model" && "font-mono text-xs")}>{item.name}</span>
          <Badge variant={item.kind === "model" ? "secondary" : "outline"}>{what}</Badge>
        </ItemTitle>
        <ItemDescription className="truncate text-xs">
          {item.model && (
            <>
              <span className="font-mono">{item.model}</span> ·{" "}
            </>
          )}
          {item.size !== null && `${formatBytes(item.size)} · `}
          <Tooltip>
            <TooltipTrigger render={<span />}>Deleted {deletedAgo(item.deletedAt)}</TooltipTrigger>
            {item.deletedAt && <TooltipContent>{formatDate(item.deletedAt)}</TooltipContent>}
          </Tooltip>
        </ItemDescription>
      </ItemContent>

      <ItemActions>
        <Tooltip>
          <TooltipTrigger
            render={
              // A disabled button gets no pointer events: the tooltip lives on a wrapper.
              <span tabIndex={item.conflict ? 0 : -1} />
            }
          >
            <Button variant="outline" size="sm" disabled={busy || item.conflict} onClick={onRestore}>
              {busy ? <Spinner /> : <RotateCcw />}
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
          tooltip="Delete forever"
        >
          <Trash2 />
        </ConfirmDelete>
      </ItemActions>
    </Item>
  );
}
