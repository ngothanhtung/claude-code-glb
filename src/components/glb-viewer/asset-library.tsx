"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Download, FileBox, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { GlbAsset, GlbInfo } from "@/lib/glb-assets";

type AssetLibraryProps = {
  activeName: string | null;
  onOpen: (asset: GlbAsset) => void;
};

type DownloadResponse =
  | { fileName: string; skipped: boolean; info: GlbInfo | null }
  | { error: string };

export function AssetLibrary({ activeName, onOpen }: AssetLibraryProps) {
  const [assets, setAssets] = useState<GlbAsset[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [url, setUrl] = useState("");
  const [downloading, setDownloading] = useState(false);

  const fetchAssets = useCallback(async (): Promise<GlbAsset[]> => {
    const list = await loadAssets();
    setAssets(list);
    setListLoading(false);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAssets()
      .then((list) => {
        if (cancelled) return;
        setAssets(list);
        setListLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setListLoading(false);
        toast.error("Could not load assets list");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const download = async (e: FormEvent) => {
    e.preventDefault();
    const link = url.trim();
    if (!link) return;

    setDownloading(true);
    const toastId = toast.loading("Downloading…");
    try {
      const res = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: link }),
      });
      const data: DownloadResponse = await res.json();
      if ("error" in data) {
        toast.error("Download failed", { id: toastId, description: data.error });
        return;
      }

      const list = await fetchAssets();
      const asset = list.find((a) => a.name === data.fileName);
      if (data.skipped) {
        toast.info("Already in assets", { id: toastId, description: data.fileName });
      } else {
        const info = data.info!;
        toast.success(`Saved ${data.fileName}`, {
          id: toastId,
          description: `${formatBytes(info.size)} · ${info.generator}`,
        });
      }
      setUrl("");
      if (asset) onOpen(asset);
    } catch (error) {
      toast.error("Download failed", { id: toastId, description: (error as Error).message });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <aside className="hidden w-72 shrink-0 flex-col border-r md:flex">
      <form onSubmit={download} className="space-y-2 border-b p-3">
        <label htmlFor="glb-url" className="text-xs font-medium text-muted-foreground">
          Download .glb from URL
        </label>
        <div className="flex gap-2">
          <Input
            id="glb-url"
            type="url"
            placeholder="https://…/model.glb"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={downloading}
            className="font-mono text-xs"
          />
          <Button type="submit" size="icon" disabled={downloading || !url.trim()} aria-label="Download">
            {downloading ? <Loader2 className="animate-spin" /> : <Download />}
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">Saved to public/assets/</p>
      </form>

      <div className="flex items-center justify-between px-3 pt-3 pb-1">
        <span className="text-xs font-medium text-muted-foreground">
          Assets{!listLoading && ` · ${assets.length}`}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Refresh assets"
          onClick={() => fetchAssets().catch(() => toast.error("Could not load assets list"))}
        >
          <RefreshCw />
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-0.5 p-2 pt-0">
          {listLoading &&
            Array.from({ length: 4 }, (_, i) => <div key={i} className="h-11 animate-pulse rounded-md bg-muted/50" />)}

          {!listLoading && assets.length === 0 && (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">No .glb files in public/assets yet.</p>
          )}

          {assets.map((asset) => {
            const active = asset.name === activeName;
            return (
              <button
                key={asset.name}
                onClick={() => onOpen(asset)}
                data-active={active}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted data-[active=true]:bg-muted"
              >
                <FileBox className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">{asset.name}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {formatBytes(asset.size)} · {formatDate(asset.modified)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </aside>
  );
}

async function loadAssets(): Promise<GlbAsset[]> {
  const res = await fetch("/api/assets", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: { assets: GlbAsset[] } = await res.json();
  return data.assets;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
