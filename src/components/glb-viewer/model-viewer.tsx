"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import {
  Box,
  Camera,
  Focus,
  Grid3x3,
  ImageIcon,
  Lightbulb,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  Rotate3d,
  RotateCw,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelFrontAxis } from "@/lib/asset-paths";
import { formatBytes, formatDate } from "@/lib/format";
import { LIGHTING, LIGHTING_GROUPS, LIGHTING_IDS, type LightingId } from "./lighting";
import { setBackground, useBackground } from "./viewer-stores";
import { DEFAULT_SETTINGS, type ModelStats, type ViewerSettings } from "./types";
import { useViewerSettings } from "./use-viewer-settings";

const ModelScene = dynamic(() => import("./model-scene"), { ssr: false });

/** What the viewer shows: a library asset (public/assets) or a local file (blob URL). */
export type ViewerModel = {
  name: string;
  size: number;
  url: string;
  source: "local" | "asset";
  /** When it was added to the library, from data.json (assets only). */
  added?: string;
};

const LIGHTING_ITEMS = LIGHTING_IDS.map((id) => ({ value: id, label: LIGHTING[id].label }));

type ModelViewerProps = {
  model: ViewerModel;
  /** A .glb dropped onto the stage (images become the background instead). */
  onDropModel: (file: File) => void;
};

/**
 * Stage + settings panel for one model. Render it with `key={model.url}` so per-model state
 * (stats, animation, camera) starts fresh; viewer settings persist in localStorage and the
 * background image persists for the session.
 */
export default function ModelViewer({ model, onDropModel }: ModelViewerProps) {
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useViewerSettings();
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const background = useBackground();

  const bgInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<(() => string) | null>(null);
  const dragDepth = useRef(0);

  // Free the parsed model when leaving it (blob URLs are owned by the local-file store).
  useEffect(() => () => useGLTF.clear(model.url), [model.url]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const openBackground = useCallback((f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) {
      toast.error("Unsupported background", { description: "Please select an image (JPG, PNG, WebP…)." });
      return;
    }
    setBackground({ name: f.name, url: URL.createObjectURL(f) });
  }, []);

  const handleLoaded = useCallback((s: ModelStats) => {
    setStats(s);
    setLoading(false);
    setActiveAnimation((current) => current ?? (s.animations.length > 0 ? s.animations[0] : null));
  }, []);

  const handleError = useCallback((e: Error) => {
    setLoading(false);
    setError(e.message);
    toast.error("Failed to load model", { description: e.message });
  }, []);

  const handleCaptureReady = useCallback((capture: () => string) => {
    captureRef.current = capture;
  }, []);

  const takeScreenshot = async () => {
    const capture = captureRef.current;
    if (!capture) return;
    let href = capture();
    // The canvas is transparent; bake the background image in behind the render.
    if (background) {
      try {
        href = await composeOverBackground(href, background.url);
      } catch {
        toast.error("Could not compose the background into the screenshot");
      }
    }
    const link = document.createElement("a");
    link.download = `${model.name.replace(/\.glb$/i, "")}.png`;
    link.href = href;
    link.click();
    toast.success("Screenshot saved");
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stageRef.current?.requestFullscreen();
  };

  const hasBackground = background !== null;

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
    const dropped = e.dataTransfer.files[0];
    if (!dropped) return;
    if (dropped.type.startsWith("image/")) openBackground(dropped);
    else onDropModel(dropped);
  };

  return (
    <>
      <input
        ref={bgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          openBackground(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
        <main className="flex min-h-0 flex-1">

          <section
            ref={stageRef}
            className="relative min-w-0 flex-1 bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)] bg-cover bg-center"
            style={background ? { backgroundImage: `url("${background.url}")` } : undefined}
            onDragEnter={onDragEnter}
            onDragOver={(e) => e.preventDefault()}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            <ModelScene
              url={model.url}
              front={modelFrontAxis(model.name)}
              hasBackground={hasBackground}
              settings={settings}
              activeAnimation={activeAnimation}
              playing={playing}
              resetSignal={resetSignal}
              onLoaded={handleLoaded}
              onError={handleError}
              onCaptureReady={handleCaptureReady}
            />

            {error && (
              <div className="absolute inset-0 flex items-center justify-center p-6">
                <div className="max-w-sm space-y-2 rounded-xl border bg-background/90 p-5 text-center text-sm shadow-lg backdrop-blur">
                  <p className="font-medium">Couldn&apos;t load this model</p>
                  <p className="text-muted-foreground">{error}</p>
                </div>
              </div>
            )}

            {loading && !error && (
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
                  Drop a .glb to preview, or an image to use as background
                </div>
              </div>
            )}

            {!loading && !error && (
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
                  label={hasBackground ? "Grid is hidden over a background image" : "Toggle grid"}
                  active={settings.showGrid && !hasBackground}
                  disabled={hasBackground}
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

          {(
            <aside className="hidden w-80 shrink-0 space-y-4 overflow-y-auto border-l p-4 md:block">
              <Card size="sm">
                <CardHeader>
                  <CardTitle>Model info</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p className="font-mono text-xs break-all">{model.name}</p>
                  <InfoRow label="File size" value={formatBytes(model.size)} />
                  <InfoRow
                    label="Source"
                    value={model.source === "asset" ? "public/assets" : "Local file (not uploaded)"}
                  />
                  {model.added && <InfoRow label="Added" value={formatDate(model.added)} />}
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
                    checked={settings.showGrid && !hasBackground}
                    disabled={hasBackground}
                    onChange={(v) => updateSetting("showGrid", v)}
                  />
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    Environment
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          exposure: DEFAULT_SETTINGS.exposure,
                          envIntensity: DEFAULT_SETTINGS.envIntensity,
                          envRotation: DEFAULT_SETTINGS.envRotation,
                          lighting: DEFAULT_SETTINGS.lighting,
                        }))
                      }
                    >
                      Reset
                    </Button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Sun className="size-4" />
                      Lighting
                    </span>
                    <Select
                      items={LIGHTING_ITEMS}
                      value={settings.lighting}
                      onValueChange={(v) => v && updateSetting("lighting", v as LightingId)}
                    >
                      <SelectTrigger size="sm" className="w-32" aria-label="Lighting">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LIGHTING_GROUPS.map((group, i) => (
                          <SelectGroup key={group.id}>
                            {i > 0 && <SelectSeparator />}
                            <SelectLabel>{group.label}</SelectLabel>
                            {LIGHTING_ITEMS.filter((item) => LIGHTING[item.value].group === group.id).map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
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

              <Card size="sm">
                <CardHeader>
                  <CardTitle>Background</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {background ? (
                    <>
                      {/* Local blob URL picked by the user; next/image can't optimize it. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={background.url}
                        alt=""
                        draggable={false}
                        className="aspect-video w-full rounded-md object-cover ring-1 ring-border"
                      />
                      <p className="truncate font-mono text-xs text-muted-foreground" title={background.name}>
                        {background.name}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="outline" size="sm" onClick={() => bgInputRef.current?.click()}>
                          <ImageIcon />
                          Replace
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setBackground(null)}>
                          <Trash2 />
                          Remove
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <Button variant="outline" size="sm" className="w-full" onClick={() => bgInputRef.current?.click()}>
                        <ImageIcon />
                        Choose image…
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        Or drop an image onto the viewer. It stays in your browser and is included in screenshots.
                      </p>
                    </>
                  )}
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
    </>
  );
}

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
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
            disabled={disabled}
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
  disabled,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      data-disabled={disabled || undefined}
      className="flex cursor-pointer items-center justify-between data-disabled:cursor-not-allowed data-disabled:opacity-50"
    >
      <span className="flex items-center gap-2 text-muted-foreground">
        {icon}
        {label}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

/** Draw `bgUrl` with CSS `cover` + centre semantics, then the transparent render on top. */
async function composeOverBackground(renderUrl: string, bgUrl: string): Promise<string> {
  const [render, bg] = await Promise.all([loadImage(renderUrl), loadImage(bgUrl)]);
  const canvas = document.createElement("canvas");
  canvas.width = render.naturalWidth;
  canvas.height = render.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const scale = Math.max(canvas.width / bg.naturalWidth, canvas.height / bg.naturalHeight);
  const w = bg.naturalWidth * scale;
  const h = bg.naturalHeight * scale;
  ctx.drawImage(bg, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  ctx.drawImage(render, 0, 0);
  return canvas.toDataURL("image/png");
}
