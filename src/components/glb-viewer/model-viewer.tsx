"use client";

import dynamic from "next/dynamic";
import NextImage from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import {
  ArrowBigUpDash,
  Ban,
  Bone,
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronsDown,
  Focus,
  Footprints,
  Grid3x3,
  Hand,
  Lightbulb,
  Maximize,
  Minimize,
  Pause,
  PersonStanding,
  Play,
  Rotate3d,
  RotateCw,
  Sun,
  Trash2,
  TriangleAlert,
  type LucideIcon,
  Upload,
  Wind,
} from "lucide-react";
import { toast } from "sonner";
import { useCanEdit } from "@/components/auth/use-guest";
import { AnimationImportForm } from "./animation-import-form";
import { useGalleryHref } from "./gallery-location";
import { useDeleteAsset } from "./use-delete-asset";
import { useRemoveMotion } from "./use-remove-motion";
import { ConfirmDelete } from "./confirm-delete";
import { isLayer, libraryKey, useMotionLibrary } from "./motion-library";
import { AnimationTimeline } from "./animation-timeline";
import { STAGE_BAR, StageButton } from "./stage-button";
import type { LoopMode, PlaybackHandle } from "./playback";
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "cn";
import { assetId, modelFolderLabel, modelFrontAxis } from "@/lib/asset-paths";
import { formatBytes, formatDate } from "@/lib/format";
import { LIGHTING, LIGHTING_GROUPS, LIGHTING_IDS, type LightingId } from "./lighting";
import { presetBackground, setBackground, useBackground, type Background } from "./viewer-stores";
import { useBackgroundPresets } from "./background-presets";
import { AutoRigCard, useAutoRig, type SceneHandle } from "./auto-rig/auto-rig-card";
import { BoneChainsCard, useBoneChains } from "./bone-chains/bone-chains-card";
import { ChainEditor } from "./bone-chains/chain-editor";
import { RecordMotionCard, TakePlayer, useMotionRecorder } from "./bone-chains/motion-recorder";
import { PoseHandles } from "./bone-chains/pose-handles";
import { DEFAULT_SETTINGS, type ModelStats, type ViewerSettings } from "./types";
import { useViewerSettings } from "./use-viewer-settings";

const ModelScene = dynamic(() => import("./model-scene"), { ssr: false });

/**
 * Rig-making tools (Auto rig, Bone chains, Record chain motion) — paused for now; set to true
 * to bring them back.
 * Recorded layers already in the library still play.
 */
const RIGGING_TOOLS: boolean = false;

/** What the viewer shows: a library asset (Storage) or a local file (blob URL). */
export type ViewerModel = {
  name: string;
  size: number;
  url: string;
  source: "local" | "asset";
  /** When it was added to the library, from the stored library list (assets only). */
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
  /** Guests only look: no screenshots, dropped files, uploads, edits or deletes. */
  const canEdit = useCanEdit();
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState<LoopMode>("repeat");
  const playbackRef = useRef<PlaybackHandle | null>(null);
  const handlePlaybackReady = useCallback((handle: PlaybackHandle) => {
    playbackRef.current = handle;
  }, []);
  const handleAnimationFinished = useCallback(() => setPlaying(false), []);
  const [showSkeleton, setShowSkeleton] = useState(false);
  // The character's own animations (library models with a Tripo rig only). None added → no list.
  const characterId = model.source === "asset" ? assetId(model.name) : null;
  const [libraryVersion, setLibraryVersion] = useState(0);
  const tripoRig = stats?.tripoRig ?? false;
  const [resetSignal, setResetSignal] = useState(0);

  // Auto-rig: build a skeleton for an unrigged library model, previewed on the loaded scene.
  const sceneRef = useRef<SceneHandle | null>(null);
  const [scene, setScene] = useState<SceneHandle["scene"] | null>(null);
  const handleSceneReady = useCallback((handle: SceneHandle) => {
    sceneRef.current = handle;
    setScene(handle.scene);
  }, []);
  const [rigVersion, setRigVersion] = useState(0);
  // Library layers (recorded bone-chain motions) playing on top of the active animation.
  const [layers, setLayers] = useState<string[]>([]);
  const onRigChanged = () => {
    setActiveAnimation(null);
    setLayers([]);
    setRigVersion((v) => v + 1);
  };
  const rig = useAutoRig({
    sceneRef,
    front: modelFrontAxis(model.name),
    modelId: characterId,
    onRigChanged,
    onStart: () => setResetSignal((v) => v + 1),
  });
  const rigging = rig.phase !== "idle";

  // Bone chains: extra bones for cloth / hair, and their motion recorded by hand.
  const chains = useBoneChains({
    sceneRef,
    front: modelFrontAxis(model.name),
    modelId: characterId,
    onRigChanged,
    onStart: () => {
      setActiveAnimation(null);
      setLayers([]);
    },
  });
  const editingChains = chains.phase !== "idle";
  const recorder = useMotionRecorder({
    scene,
    rigVersion,
    modelId: characterId,
    onStart: () => setLayers([]),
    onSaved: (name) => {
      setLibraryVersion((v) => v + 1);
      setLayers([libraryKey(name)]);
      setPlaying(true);
    },
  });
  const recording = recorder.phase !== "idle";

  // While previewing an auto-rig, its animations come from the character picked for it.
  const library = useMotionLibrary(
    rig.previewAnimationsFrom ?? (stats && stats.bones > 0 ? characterId : null),
    libraryVersion,
  );
  const motions = (library ?? []).filter((m) => !isLayer(m));
  const reloadLibrary = useCallback(() => setLibraryVersion((v) => v + 1), []);
  const removeMotion = useRemoveMotion(characterId, reloadLibrary);
  const layerMotions = (library ?? []).filter(isLayer);
  const activeLabel = activeAnimation
    ? (motions.find((m) => libraryKey(m.id) === activeAnimation)?.label ?? (activeAnimation || "Animation"))
    : null;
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
            {...(canEdit && { onDragEnter, onDragOver: (e: DragEvent) => e.preventDefault(), onDragLeave, onDrop })}
          >
            <ModelScene
              url={model.url}
              front={modelFrontAxis(model.name)}
              hasBackground={hasBackground}
              settings={settings}
              activeAnimation={activeAnimation}
              layers={layers}
              playing={playing}
              speed={speed}
              loop={loop}
              showSkeleton={showSkeleton}
              library={library}
              resetSignal={resetSignal}
              rigVersion={rigVersion}
              rigMarkers={rig.sceneMarkers}
              tools={(model) => (
                <>
                  {chains.editor && <ChainEditor {...chains.editor} model={model} />}
                  {chains.handles && <PoseHandles {...chains.handles} model={model} />}
                  {recorder.handles && <PoseHandles {...recorder.handles} model={model} />}
                  {recorder.playback && <TakePlayer clip={recorder.playback} model={model} />}
                </>
              )}
              onLoaded={handleLoaded}
              onError={handleError}
              onCaptureReady={handleCaptureReady}
              onPlaybackReady={handlePlaybackReady}
              onAnimationFinished={handleAnimationFinished}
              onSceneReady={handleSceneReady}
            />

            {error && (
              <div className="absolute inset-0 flex items-center justify-center p-6">
                <Empty className="max-w-sm flex-none border border-solid bg-background/90 shadow-lg backdrop-blur">
                  <EmptyHeader>
                    <EmptyMedia variant="icon" className="bg-destructive/10 text-destructive">
                      <TriangleAlert />
                    </EmptyMedia>
                    <EmptyTitle>Couldn&apos;t load this model</EmptyTitle>
                    <EmptyDescription className="break-words">{error}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            )}

            {loading && !error && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-sm">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner className="size-4" />
                  Loading model…
                </div>
              </div>
            )}

            {canEdit && dragging && (
              <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5">
                <div className="flex flex-col items-center gap-2 text-sm font-medium">
                  <Upload className="size-6" />
                  Drop a .glb to preview, or an image to use as background
                </div>
              </div>
            )}

            {!loading && !error && (
              <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-wrap items-center gap-2 *:pointer-events-auto">
                {activeLabel !== null && !editingChains && (
                  <AnimationTimeline
                    name={activeLabel}
                    playback={playbackRef}
                    playing={playing}
                    onPlayingChange={setPlaying}
                    speed={speed}
                    onSpeedChange={setSpeed}
                    loop={loop}
                    onLoopChange={setLoop}
                  />
                )}
                <div className={cn(STAGE_BAR, "ml-auto shrink-0")}>
                  <StageButton label="Fit to view" onClick={() => setResetSignal((n) => n + 1)}>
                    <Focus />
                  </StageButton>
                  <StageButton
                    label={settings.autoRotate ? "Stop rotation" : "Auto rotate"}
                    active={settings.autoRotate}
                    onClick={() => updateSetting("autoRotate", !settings.autoRotate)}
                  >
                    <RotateCw />
                  </StageButton>
                  <StageButton
                    label={hasBackground ? "Grid is hidden over a background image" : "Toggle grid"}
                    active={settings.showGrid && !hasBackground}
                    disabled={hasBackground}
                    onClick={() => updateSetting("showGrid", !settings.showGrid)}
                  >
                    <Grid3x3 />
                  </StageButton>
                  <Separator orientation="vertical" className="mx-1 h-5" />
                  {canEdit && (
                    <StageButton label="Screenshot" onClick={takeScreenshot}>
                      <Camera />
                    </StageButton>
                  )}
                  <StageButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
                    {fullscreen ? <Minimize /> : <Maximize />}
                  </StageButton>
                </div>
              </div>
            )}
          </section>

          {(
            <aside className="hidden w-80 shrink-0 space-y-4 overflow-y-auto border-l p-4 md:block">
              {/* Compact by default: name + one-line summary; the header expands the details. */}
              <Card size="sm">
                <Collapsible
                  open={settings.infoExpanded}
                  onOpenChange={(open) => updateSetting("infoExpanded", open)}
                  className="contents"
                >
                  <CardHeader>
                    <CollapsibleTrigger className="group/info -my-1 flex w-full items-center justify-between rounded-md py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <CardTitle>Model info</CardTitle>
                      <ChevronDown className="size-4 text-muted-foreground transition-transform duration-200 group-data-panel-open/info:rotate-180" />
                    </CollapsibleTrigger>
                  </CardHeader>
                  <CardContent className="text-sm">
                    {/* One line when collapsed; the full name when expanded. */}
                    <p
                      className={cn("font-mono text-xs", settings.infoExpanded ? "break-all" : "truncate")}
                    >
                      {model.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {[
                        formatBytes(model.size),
                        stats && `${compact(stats.triangles)} tris`,
                        stats && stats.bones > 0 && `${stats.bones} bones`,
                        stats && stats.animations.length > 0 && `${stats.animations.length} clips`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>

                    <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0">
                      <div className="space-y-3 pt-3">
                        <Separator />
                        <InfoRow
                          label="Source"
                          value={model.source === "asset" ? modelFolderLabel(assetId(model.name)) : "Local file (not uploaded)"}
                        />
                        {model.added && <InfoRow label="Added" value={formatDate(model.added)} />}
                        {stats ? (
                          <>
                            <InfoRow
                              label="Dimensions"
                              value={`${fmt(stats.size.x)} × ${fmt(stats.size.y)} × ${fmt(stats.size.z)}`}
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <Stat label="Vertices" value={stats.vertices} />
                              <Stat label="Triangles" value={stats.triangles} />
                              <Stat label="Meshes" value={stats.meshes} />
                              <Stat label="Materials" value={stats.materials} />
                              <Stat label="Textures" value={stats.textures} />
                              <Stat label="Animations" value={stats.animations.length} />
                              {stats.bones > 0 && <Stat label="Bones" value={stats.bones} />}
                            </div>
                          </>
                        ) : (
                          <Skeleton className="h-24 rounded-lg" />
                        )}
                        {/* Library models only (a local file isn't in the library). */}
                        {model.source === "asset" && canEdit && <DeleteModelButton name={model.name} />}
                      </div>
                    </CollapsibleContent>
                  </CardContent>
                </Collapsible>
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

              <BackgroundCard background={background} onUpload={canEdit ? () => bgInputRef.current?.click() : undefined} />

              {RIGGING_TOOLS && canEdit && characterId && stats && (stats.bones === 0 || rigging) && !editingChains && (
                <AutoRigCard rig={rig} />
              )}

              {RIGGING_TOOLS && canEdit && characterId && stats && !rigging && !recording && (
                <BoneChainsCard tool={chains} />
              )}

              {RIGGING_TOOLS && canEdit && characterId && recorder.available && !rigging && !editingChains && (
                <RecordMotionCard tool={recorder} />
              )}

              {stats && (stats.animations.length > 0 || stats.bones > 0) && (
                <Card size="sm">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between">
                      Animation
                      <Button
                        variant="outline"
                        size="icon-sm"
                        onClick={() => setPlaying((p) => !p)}
                        disabled={!activeAnimation && layers.length === 0}
                        aria-label={playing ? "Pause" : "Play"}
                      >
                        {playing ? <Pause /> : <Play />}
                      </Button>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    {stats.bones > 0 && (
                      <SwitchRow
                        icon={<Bone className="size-4" />}
                        label="Skeleton"
                        checked={showSkeleton}
                        onChange={setShowSkeleton}
                      />
                    )}

                    {editingChains && (
                      <p className="text-xs text-muted-foreground">
                        Animations are off while bone chains are edited (they are built on the rest pose).
                      </p>
                    )}

                    {!editingChains && motions.length > 0 && (
                      <div className="grid grid-cols-2 gap-2">
                        {motions.map((motion) => {
                          const id = libraryKey(motion.id);
                          const active = id === activeAnimation;
                          const Icon = MOTION_ICONS[motion.id] ?? PersonStanding;
                          return (
                            <div key={id} className="group/tile relative">
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Toggle
                                      variant="outline"
                                      pressed={active}
                                      onPressedChange={(pressed) => {
                                        setActiveAnimation(pressed ? id : null);
                                        setPlaying(true);
                                      }}
                                      className="aspect-[4/3] h-auto w-full flex-col gap-2 aria-pressed:border-primary/60 aria-pressed:bg-primary/15"
                                    />
                                  }
                                >
                                  <Icon className="size-6! text-muted-foreground transition-[color,scale] group-hover/toggle:scale-110 group-hover/toggle:text-foreground group-aria-pressed/toggle:text-primary" />
                                  <span className="text-xs">{motion.label}</span>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <span className="font-mono">{`${modelFolderLabel(characterId!)}/animations/${motion.file}.glb`}</span>
                                </TooltipContent>
                              </Tooltip>
                              {canEdit && (
                                <ConfirmDelete
                                  title={`Remove "${motion.label}"?`}
                                  description={
                                    <>
                                      It is removed from this character (<span className="font-mono text-xs">{motion.file}.glb</span>{" "}
                                      goes to the trash). You can undo right after.
                                    </>
                                  }
                                  confirmLabel="Remove"
                                  onConfirm={() => void removeMotion(motion).then((ok) => ok && active && setActiveAnimation(null))}
                                  render={
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      className="absolute top-1.5 right-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/tile:opacity-100 hover:text-destructive focus-visible:opacity-100 data-popup-open:opacity-100"
                                      aria-label={`Remove ${motion.label}`}
                                    />
                                  }
                                  tooltip={`Remove ${motion.label}`}
                                >
                                  <Trash2 />
                                </ConfirmDelete>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}


                    {!editingChains && layerMotions.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs text-muted-foreground">Layers — play on top</p>
                        {layerMotions.map((motion) => {
                          const id = libraryKey(motion.id);
                          return (
                            <SwitchRow
                              key={id}
                              icon={<Wind className="size-4" />}
                              label={motion.label}
                              checked={layers.includes(id)}
                              onChange={(on) => {
                                setLayers((list) => (on ? [...list, id] : list.filter((k) => k !== id)));
                                setPlaying(true);
                              }}
                            />
                          );
                        })}
                      </div>
                    )}

                    {!editingChains && stats.animations.length > 0 && (
                      <div className="space-y-1">
                        {motions.length > 0 && (
                          <p className="px-2 pt-1 text-xs text-muted-foreground">In this file</p>
                        )}
                        {stats.animations.map((name, i) => {
                          const active = name === activeAnimation;
                          return (
                            <Toggle
                              key={`${name}-${i}`}
                              pressed={active}
                              onPressedChange={(pressed) => {
                                setActiveAnimation(pressed ? name : null);
                                setPlaying(true);
                              }}
                              className="w-full justify-between font-normal"
                            >
                              <span className="truncate">{name || `Animation ${i + 1}`}</span>
                              {active && <Badge variant="secondary">{playing ? "Playing" : "Paused"}</Badge>}
                            </Toggle>
                          );
                        })}
                      </div>
                    )}

                    {stats.animations.length === 0 && library?.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        No animations for this character yet{characterId && canEdit ? " — add one below." : "."}
                      </p>
                    )}
                    {tripoRig && !characterId && stats.animations.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        Animations can be added to models in the library.
                      </p>
                    )}
                    {stats.bones > 0 && !tripoRig && stats.animations.length === 0 && layerMotions.length === 0 && !recorder.available && (
                      <p className="text-xs text-muted-foreground">
                        Rigged, but not with a Tripo skeleton — Tripo animations can&apos;t be mapped onto it.
                      </p>
                    )}

                    {tripoRig && characterId && canEdit && !rigging && !editingChains && (
                      <AnimationImportForm
                        modelId={characterId}
                        onAdded={(name) => {
                          setLibraryVersion((v) => v + 1);
                          setActiveAnimation(libraryKey(name));
                          setPlaying(true);
                        }}
                      />
                    )}
                  </CardContent>
                </Card>
              )}
            </aside>
          )}
        </main>
    </>
  );
}

/**
 * Delete this model (with its thumbnail and animations; Undo in the toast) after confirming,
 * then go back to the gallery page it was opened from.
 */
function DeleteModelButton({ name }: { name: string }) {
  const router = useRouter();
  const galleryHref = useGalleryHref();
  const deleteAsset = useDeleteAsset();
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    setDeleting(true);
    if (await deleteAsset(name)) router.push(galleryHref);
    else setDeleting(false);
  };

  return (
    <ConfirmDelete
      title="Delete this model?"
      description={
        <>
          <span className="font-mono text-xs">{name}</span> goes to the trash with its thumbnail and animations. You
          can undo right after.
        </>
      }
      onConfirm={() => void remove()}
      render={<Button variant="ghost" size="sm" className="w-full text-muted-foreground" disabled={deleting} />}
    >
      {deleting ? <Spinner /> : <Trash2 />}
      Delete model
    </ConfirmDelete>
  );
}

/** Icons for common animation names; anything else gets a standing figure. */
const MOTION_ICONS: Record<string, LucideIcon> = {
  idle: PersonStanding,
  walk: Footprints,
  run: Wind,
  jump: ArrowBigUpDash,
  wave: Hand,
  bow: ChevronsDown,
};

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
    <Label className="cursor-pointer justify-between font-normal has-disabled:cursor-not-allowed has-disabled:opacity-50">
      <span className="flex items-center gap-2 text-muted-foreground">
        {icon}
        {label}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </Label>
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

const compactNumber = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** 252816 → "252.8K" */
const compact = (n: number) => compactNumber.format(n);

function fmt(n: number) {
  return n >= 100 ? n.toFixed(0) : n.toFixed(2);
}

/**
 * Background picker: none, the presets from Storage assets/backgrounds (Firestore "backgrounds" sets
 * their order and names), or an image of the user's own (also by dropping it onto the stage).
 */
/** Presets, plus an image of your own when `onUpload` is given (not for guests). */
function BackgroundCard({ background, onUpload }: { background: Background | null; onUpload?: () => void }) {
  const presets = useBackgroundPresets();
  const upload = background && !background.preset ? background : null;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          Background
          <Tooltip>
            <TooltipTrigger render={<span className="truncate text-xs font-normal text-muted-foreground" />}>
              {background?.name ?? "None"}
            </TooltipTrigger>
            <TooltipContent>{background?.name ?? "No background"}</TooltipContent>
          </Tooltip>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2.5 text-sm">
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Background">
          <BackgroundTile label="None" selected={!background} onClick={() => setBackground(null)}>
            <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]" />
            <Ban className="relative size-4 text-muted-foreground" />
          </BackgroundTile>

          {presets === null
            ? Array.from({ length: 2 }, (_, i) => (
                <Skeleton key={i} className="aspect-video" />
              ))
            : presets.items.map((preset) => (
                <BackgroundTile
                  key={preset.file}
                  label={preset.name}
                  selected={background?.preset === preset.file}
                  onClick={() => setBackground(presetBackground(preset))}
                >
                  <NextImage src={preset.url} alt="" fill sizes="96px" className="object-cover" draggable={false} />
                </BackgroundTile>
              ))}

          {upload && (
            <BackgroundTile label={upload.name} selected onClick={() => {}}>
              {/* Local blob URL picked by the user; next/image can't optimize it. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={upload.url} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
            </BackgroundTile>
          )}

          {onUpload && (
            <Button
              variant="outline"
              onClick={onUpload}
              className="aspect-video h-auto flex-col gap-0.5 border-dashed text-[11px] font-normal text-muted-foreground"
            >
              <Upload className="size-3.5" />
              {upload ? "Replace" : "Upload"}
            </Button>
          )}
        </div>

        {presets?.manifestError ? (
          <p className="text-xs text-destructive">{presets.manifestError}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {onUpload && presets?.items.length === 0 && "Upload images to assets/backgrounds in Firebase Storage to get presets here. "}
            {onUpload && "Uploads and dropped images stay in your browser. Backgrounds are included in screenshots."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function BackgroundTile({
  label,
  selected,
  onClick,
  children,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            pressed={selected}
            onPressedChange={onClick}
            aria-label={label}
            className="relative aspect-video h-auto overflow-hidden rounded-md p-0 ring-1 ring-border hover:ring-foreground/40 aria-pressed:bg-transparent aria-pressed:ring-2 aria-pressed:ring-primary"
          />
        }
      >
        {children}
        {selected && (
          <span className="absolute top-1 right-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Check className="size-2.5" strokeWidth={3} />
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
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
