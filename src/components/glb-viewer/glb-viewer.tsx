"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import {
  Box,
  Camera,
  Focus,
  Grid3x3,
  Lightbulb,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  Rotate3d,
  RotateCw,
  Sun,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { GlbAsset } from "@/lib/glb-assets";
import { AssetLibrary } from "./asset-library";
import { DEFAULT_SETTINGS, type ModelStats, type ViewerSettings } from "./types";

const ModelScene = dynamic(() => import("./model-scene"), { ssr: false });

/** `local` = picked/dropped from disk (blob URL), `asset` = served from public/assets. */
type LoadedFile = { name: string; size: number; url: string; source: "local" | "asset" };

export function GlbViewer() {
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState<ViewerSettings>(DEFAULT_SETTINGS);
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<(() => string) | null>(null);
  const dragDepth = useRef(0);

  // Release the blob URL and the GLTF cache entry when a model is replaced/closed.
  useEffect(() => {
    if (!file) return;
    return () => {
      useGLTF.clear(file.url);
      if (file.source === "local") URL.revokeObjectURL(file.url);
    };
  }, [file]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const openFile = useCallback(async (f: File | undefined) => {
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".glb")) {
      toast.error("Unsupported file", { description: "Please select a .glb file." });
      return;
    }
    const magic = new TextDecoder().decode(await f.slice(0, 4).arrayBuffer());
    if (magic !== "glTF") {
      toast.error("Invalid GLB", { description: "The file header is not a valid binary glTF." });
      return;
    }
    setStats(null);
    setActiveAnimation(null);
    setPlaying(true);
    setLoading(true);
    setFile({ name: f.name, size: f.size, url: URL.createObjectURL(f), source: "local" });
  }, []);

  const openAsset = useCallback(
    (asset: GlbAsset) => {
      const url = `/assets/${encodeURIComponent(asset.name)}`;
      if (file?.url === url) return; // already open
      setStats(null);
      setActiveAnimation(null);
      setPlaying(true);
      setLoading(true);
      setFile({ name: asset.name, size: asset.size, url, source: "asset" });
    },
    [file],
  );

  const closeFile = () => {
    setFile(null);
    setStats(null);
    setActiveAnimation(null);
    setLoading(false);
  };

  const handleLoaded = useCallback((s: ModelStats) => {
    setStats(s);
    setLoading(false);
    setActiveAnimation((current) => current ?? (s.animations.length > 0 ? s.animations[0] : null));
  }, []);

  const handleError = useCallback((error: Error) => {
    setLoading(false);
    setFile(null);
    toast.error("Failed to load model", { description: error.message });
  }, []);

  const handleCaptureReady = useCallback((capture: () => string) => {
    captureRef.current = capture;
  }, []);

  const takeScreenshot = () => {
    const capture = captureRef.current;
    if (!capture || !file) return;
    const link = document.createElement("a");
    link.download = `${file.name.replace(/\.glb$/i, "")}.png`;
    link.href = capture();
    link.click();
    toast.success("Screenshot saved");
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stageRef.current?.requestFullscreen();
  };

  const updateSetting = <K extends keyof ViewerSettings>(key: K, value: ViewerSettings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  const onDragEnter = (e: DragEvent) => {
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
    openFile(e.dataTransfer.files[0]);
  };

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Box className="size-4" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">GLB Viewer</h1>
          {file && (
            <>
              <Separator orientation="vertical" className="h-5" />
              <span className="truncate font-mono text-xs text-muted-foreground">{file.name}</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {file && (
            <Button variant="ghost" size="sm" onClick={closeFile}>
              <X />
              Close
            </Button>
          )}
          <Button size="sm" onClick={() => inputRef.current?.click()}>
            <Upload />
            Open GLB
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".glb,model/gltf-binary"
            className="hidden"
            onChange={(e) => {
              openFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </header>

      <main className="flex min-h-0 flex-1">
        <AssetLibrary activeName={file?.source === "asset" ? file.name : null} onOpen={openAsset} />

        <section
          ref={stageRef}
          className="relative min-w-0 flex-1 bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]"
          onDragEnter={onDragEnter}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {file ? (
            <ModelScene
              url={file.url}
              settings={settings}
              activeAnimation={activeAnimation}
              playing={playing}
              resetSignal={resetSignal}
              onLoaded={handleLoaded}
              onError={handleError}
              onCaptureReady={handleCaptureReady}
            />
          ) : (
            <EmptyState onBrowse={() => inputRef.current?.click()} />
          )}

          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-sm">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading model…
              </div>
            </div>
          )}

          {dragging && (
            <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5">
              <div className="flex flex-col items-center gap-2 text-sm font-medium">
                <Upload className="size-6" />
                Drop .glb file to preview
              </div>
            </div>
          )}

          {file && !loading && (
            <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-xl border bg-background/80 p-1 shadow-lg backdrop-blur">
              <ToolbarButton label="Fit to view" onClick={() => setResetSignal((n) => n + 1)}>
                <Focus />
              </ToolbarButton>
              <ToolbarButton
                label={settings.autoRotate ? "Stop rotation" : "Auto rotate"}
                active={settings.autoRotate}
                onClick={() => updateSetting("autoRotate", !settings.autoRotate)}
              >
                <RotateCw />
              </ToolbarButton>
              <ToolbarButton
                label="Toggle grid"
                active={settings.showGrid}
                onClick={() => updateSetting("showGrid", !settings.showGrid)}
              >
                <Grid3x3 />
              </ToolbarButton>
              <Separator orientation="vertical" className="mx-1 h-5" />
              <ToolbarButton label="Screenshot" onClick={takeScreenshot}>
                <Camera />
              </ToolbarButton>
              <ToolbarButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
                {fullscreen ? <Minimize /> : <Maximize />}
              </ToolbarButton>
            </div>
          )}
        </section>

        {file && (
          <aside className="hidden w-80 shrink-0 space-y-4 overflow-y-auto border-l p-4 md:block">
            <Card size="sm">
              <CardHeader>
                <CardTitle>Model info</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <InfoRow label="File size" value={formatBytes(file.size)} />
                {stats ? (
                  <>
                    <InfoRow
                      label="Dimensions"
                      value={`${fmt(stats.size.x)} × ${fmt(stats.size.y)} × ${fmt(stats.size.z)}`}
                    />
                    <Separator />
                    <div className="grid grid-cols-2 gap-2">
                      <Stat label="Vertices" value={stats.vertices} />
                      <Stat label="Triangles" value={stats.triangles} />
                      <Stat label="Meshes" value={stats.meshes} />
                      <Stat label="Materials" value={stats.materials} />
                      <Stat label="Textures" value={stats.textures} />
                      <Stat label="Animations" value={stats.animations.length} />
                    </div>
                  </>
                ) : (
                  <div className="h-24 animate-pulse rounded-lg bg-muted" />
                )}
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardTitle>Display</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <SwitchRow
                  icon={<RotateCw className="size-4" />}
                  label="Auto rotate"
                  checked={settings.autoRotate}
                  onChange={(v) => updateSetting("autoRotate", v)}
                />
                <SwitchRow
                  icon={<Box className="size-4" />}
                  label="White model"
                  checked={settings.clay}
                  onChange={(v) => updateSetting("clay", v)}
                />
                <SwitchRow
                  icon={<Grid3x3 className="size-4" />}
                  label="Grid"
                  checked={settings.showGrid}
                  onChange={(v) => updateSetting("showGrid", v)}
                />
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  Lighting
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setSettings((s) => ({
                        ...s,
                        exposure: DEFAULT_SETTINGS.exposure,
                        envIntensity: DEFAULT_SETTINGS.envIntensity,
                        envRotation: DEFAULT_SETTINGS.envRotation,
                      }))
                    }
                  >
                    Reset
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <SliderRow
                  icon={<Lightbulb className="size-4" />}
                  label="Strength"
                  min={0}
                  max={3}
                  step={0.05}
                  value={settings.envIntensity}
                  display={settings.envIntensity.toFixed(2)}
                  onChange={(v) => updateSetting("envIntensity", v)}
                />
                <SliderRow
                  icon={<Rotate3d className="size-4" />}
                  label="Rotation"
                  min={0}
                  max={360}
                  step={1}
                  value={settings.envRotation}
                  display={`${settings.envRotation}°`}
                  onChange={(v) => updateSetting("envRotation", v)}
                />
                <SliderRow
                  icon={<Sun className="size-4" />}
                  label="Exposure"
                  min={0.2}
                  max={3}
                  step={0.05}
                  value={settings.exposure}
                  display={settings.exposure.toFixed(2)}
                  onChange={(v) => updateSetting("exposure", v)}
                />
              </CardContent>
            </Card>

            {stats && stats.animations.length > 0 && (
              <Card size="sm">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    Animations
                    <Button
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPlaying((p) => !p)}
                      aria-label={playing ? "Pause" : "Play"}
                    >
                      {playing ? <Pause /> : <Play />}
                    </Button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1">
                  {stats.animations.map((name, i) => {
                    const active = name === activeAnimation;
                    return (
                      <button
                        key={`${name}-${i}`}
                        onClick={() => {
                          setActiveAnimation(active ? null : name);
                          setPlaying(true);
                        }}
                        className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted data-[active=true]:bg-muted"
                        data-active={active}
                      >
                        <span className="truncate">{name || `Animation ${i + 1}`}</span>
                        {active && <Badge variant="secondary">{playing ? "Playing" : "Paused"}</Badge>}
                      </button>
                    );
                  })}
                </CardContent>
              </Card>
            )}
          </aside>
        )}
      </main>
    </div>
  );
}

function EmptyState({ onBrowse }: { onBrowse: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <button
        onClick={onBrowse}
        className="group flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-border px-8 py-14 text-center transition-colors hover:border-primary/50 hover:bg-muted/30"
      >
        <div className="flex size-14 items-center justify-center rounded-2xl bg-muted transition-transform group-hover:scale-105">
          <Upload className="size-6 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="font-medium">Drop a .glb file here</p>
          <p className="text-sm text-muted-foreground">or click to browse — files never leave your browser</p>
        </div>
      </button>
    </div>
  );
}

function ToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={active ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={onClick}
            aria-label={label}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SwitchRow({
  icon,
  label,
  checked,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between">
      <span className="flex items-center gap-2 text-muted-foreground">
        {icon}
        {label}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function SliderRow({
  icon,
  label,
  min,
  max,
  step,
  value,
  display,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  display: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-muted-foreground">
          {icon}
          {label}
        </span>
        <span className="font-mono text-xs">{display}</span>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={(v) => onChange(typeof v === "number" ? v : v[0])}
      />
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-xs">{value}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-mono text-sm font-medium">{value.toLocaleString()}</div>
    </div>
  );
}

function fmt(n: number) {
  return n >= 100 ? n.toFixed(0) : n.toFixed(2);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}
