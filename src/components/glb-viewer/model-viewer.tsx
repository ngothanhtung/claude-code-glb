"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { useGLTF } from "@react-three/drei";
import {
  Aperture,
  ArrowBigUpDash,
  Blend,
  Bone,
  Cloud,
  Compass,
  Box,
  Camera,
  ChevronDown,
  ChevronsDown,
  CircleDot,
  Download,
  Droplet,
  Eclipse,
  Focus,
  Eye,
  Footprints,
  Frame,
  Gauge,
  Grid3x3,
  Hand,
  Lightbulb,
  Maximize,
  Minimize,
  Move,
  Pause,
  PersonStanding,
  Play,
  Rotate3d,
  RotateCw,
  Ruler,
  Save,
  Share2,
  Sun,
  Thermometer,
  Trash2,
  TriangleAlert,
  type LucideIcon,
  SunDim,
  SunMedium,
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
import { ShareDialog } from "./share-dialog";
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
import { Kbd } from "@/components/ui/kbd";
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
import { setBackground, useBackground } from "./viewer-stores";
import { BackgroundCard } from "./background-dialog";
import { choiceOf, useModelBackgrounds } from "./background-presets";
import { useImageRatio } from "./image-ratio";
import { useModelLook, type SaveStatus } from "./model-look";
import { lightSideLabel } from "./ground-shadows";
import { AutoRigCard, useAutoRig, type SceneHandle } from "./auto-rig/auto-rig-card";
import { BoneChainsCard, useBoneChains } from "./bone-chains/bone-chains-card";
import { ChainEditor } from "./bone-chains/chain-editor";
import { RecordMotionCard, TakePlayer, useMotionRecorder } from "./bone-chains/motion-recorder";
import { PoseHandles } from "./bone-chains/pose-handles";
import { CAMERA_PRESETS, type CameraControls, type CameraPreset } from "./free-orbit-controls";
import {
  F_STOPS,
  focalLength,
  lensBlurShare,
  FRAMES,
  frameRatio,
  frameRect,
  NEUTRAL_KELVIN,
  screenshotScale,
} from "./look";
import { DEFAULT_SETTINGS, type ModelStats, type ViewerSettings } from "./types";
import { lookSettings, sanitizeSettings, useViewerSettings } from "./use-viewer-settings";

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

/** The Shadow card's settings (its Reset puts them back to the defaults). */
const SHADOW_KEYS = [
  "shadow",
  "shadowOpacity",
  "shadowSoftness",
  "shadowContact",
  "castShadow",
  "castDirection",
  "castElevation",
  "castOpacity",
  "castSoftness",
] as const satisfies readonly (keyof ViewerSettings)[];

/** The stage's backdrop behind a transparent render (also the picture's, when it is framed). */
const STAGE_BACKDROP = "bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]";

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

  // The model's saved look: applied once it loads; editors' changes are saved back to it.
  const look = useModelLook(characterId, canEdit);
  const { markSaved, saveSettings } = look;
  const [lookApplied, setLookApplied] = useState<string | null>(null);
  if (characterId && look.look !== undefined && lookApplied !== characterId) {
    // Adjusting state while rendering (not in an effect): the saved look shows on the first frame.
    setLookApplied(characterId);
    if (look.look && Object.keys(look.look.settings).length > 0) setSettings(sanitizeSettings(look.look.settings, settings));
  }
  const lookSnapshot = JSON.stringify(lookSettings(settings));
  const lookReady = characterId !== null && lookApplied === characterId;
  const firstSnapshot = useRef<string | null>(null);
  useEffect(() => {
    if (!lookReady) return;
    if (firstSnapshot.current === null) {
      // What is on screen right after loading is what the model has: nothing to save yet.
      firstSnapshot.current = lookSnapshot;
      markSaved(JSON.parse(lookSnapshot));
      return;
    }
    saveSettings(JSON.parse(lookSnapshot));
  }, [lookReady, lookSnapshot, markSaved, saveSettings]);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const tripoRig = stats?.tripoRig ?? false;
  const [resetSignal, setResetSignal] = useState(0);
  /** Drag moves the character in the frame (to compose a screenshot) instead of rotating it. */
  const [moveMode, setMoveMode] = useState(false);
  // M toggles move mode, Esc leaves it (while nothing editable has focus).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (e.metaKey || e.ctrlKey || e.altKey || target?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (e.key === "m" || e.key === "M") setMoveMode((on) => !on);
      else if (e.key === "Escape") setMoveMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  const stageRef = useRef<HTMLDivElement>(null);
  /** Stage size, to place the picture frame (and blur the background in pixels). */
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(([entry]) =>
      setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const captureRef = useRef<(() => string) | null>(null);
  const dragDepth = useRef(0);

  // Free the parsed model when leaving it (blob URLs are owned by the local-file store).
  useEffect(() => () => useGLTF.clear(model.url), [model.url]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const backgrounds = useModelBackgrounds(
    characterId,
    look.look === undefined ? undefined : (look.look?.background ?? null),
    canEdit ? look.saveBackground : undefined,
  );
  const { upload: uploadModelBackground } = backgrounds;
  /** An image picked or dropped: saved to a library model, kept in the browser for a local file. */
  const addBackgroundImage = useCallback(
    async (f: File) => {
      if (!f.type.startsWith("image/")) {
        toast.error("Unsupported background", { description: "Please select an image (JPG, PNG, WebP…)." });
        return;
      }
      if (characterId) await uploadModelBackground(f);
      else setBackground({ name: f.name, url: URL.createObjectURL(f) });
    },
    [characterId, uploadModelBackground],
  );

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

  /** The camera API (presets, custom view), set once the canvas is up. */
  const cameraRef = useRef<CameraControls | null>(null);
  const handleCameraReady = useCallback((controls: CameraControls) => {
    cameraRef.current = controls;
  }, []);

  // The saved camera: once the model is framed and its look loaded, jump there (once per model).
  const savedCamera = look.look === undefined ? undefined : (look.look?.camera ?? null);
  const cameraRestored = useRef(false);
  useEffect(() => {
    if (loading || error || savedCamera === undefined || cameraRestored.current) return;
    cameraRestored.current = true;
    if (!savedCamera) return;
    let tries = 0;
    let frame = 0;
    const apply = () => {
      if (cameraRef.current?.getView()) cameraRef.current.setView(savedCamera, { instant: true });
      else if (tries++ < 120) frame = requestAnimationFrame(apply);
    };
    frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [loading, error, savedCamera]);

  /** Save button: everything on screen — panel settings, background and camera — with the model. */
  const saveLookNow = async () => {
    try {
      await look.saveNow(lookSettings(settings), choiceOf(background), cameraRef.current?.getView() ?? null);
      toast.success("Saved", { description: "The model reopens exactly like this — camera, zoom and settings." });
    } catch (e) {
      toast.error("Couldn't save", { description: (e as Error).message });
    }
  };

  /** The Share dialog (library models: a view-only link). */
  const [shareOpen, setShareOpen] = useState(false);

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
        href = await composeOverBackground(href, background.url, blurShare);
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
  /**
   * The picture: a frame of the chosen shape centred on the stage. Free takes the background
   * image's own shape (so it is shown, and shot, uncropped), or the whole stage without one.
   */
  const backgroundRatio = useImageRatio(background?.url);
  const pictureRatio = frameRatio(settings.frame, backgroundRatio);
  const framed = pictureRatio !== null;
  const picture = frameRect(stageSize, pictureRatio);
  /** Background blur from the lens (share of the picture height), and in pixels on screen. */
  const blurShare = lensBlurShare(settings);
  const blurPx = blurShare * picture.height;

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
    if (dropped.type.startsWith("image/")) void addBackgroundImage(dropped);
    else onDropModel(dropped);
  };

  return (
    <>
        <main className="flex min-h-0 flex-1">

          <section
            ref={stageRef}
            className={cn(
              "relative min-w-0 flex-1 overflow-hidden",
              framed ? "bg-neutral-950" : STAGE_BACKDROP,
            )}
            {...(canEdit && { onDragEnter, onDragOver: (e: DragEvent) => e.preventDefault(), onDragLeave, onDrop })}
          >
            {/* The picture: what a screenshot contains (a frame of the chosen shape, or the whole stage). */}
            <div
              className={cn(
                "absolute overflow-hidden",
                framed && cn(STAGE_BACKDROP, "shadow-2xl ring-1 ring-white/15"),
              )}
              style={picture}
            >
            {/* The background image on its own layer, blurred like a lens focused on the character. */}
            {background && (
              <div
                aria-hidden
                className="pointer-events-none absolute bg-cover bg-center"
                style={{
                  backgroundImage: `url("${background.url}")`,
                  filter: blurPx > 0.5 ? `blur(${blurPx}px)` : undefined,
                  // Overscan, so the blur doesn't fade the edges in.
                  inset: blurPx > 0.5 ? -2 * blurPx : 0,
                }}
              />
            )}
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
              moveMode={moveMode}
              onCameraReady={handleCameraReady}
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
            </div>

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

            {moveMode && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                <div className="flex items-center gap-2 rounded-full border bg-background/85 px-3 py-1.5 text-xs shadow-lg backdrop-blur">
                  <Move className="size-3.5 text-primary" />
                  Drag to place the character · wheel to zoom · <Kbd>Esc</Kbd> done · Fit to view re-centres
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
                    label={moveMode ? "Done moving" : "Move character (place it for a screenshot)"}
                    shortcut="M"
                    active={moveMode}
                    onClick={() => setMoveMode((on) => !on)}
                  >
                    <Move />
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
                  {characterId && (
                    <StageButton label="Share (view-only link)" onClick={() => setShareOpen(true)}>
                      <Share2 />
                    </StageButton>
                  )}
                  <StageButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
                    {fullscreen ? <Minimize /> : <Maximize />}
                  </StageButton>
                </div>
              </div>
            )}
            {characterId && (
              <ShareDialog
                open={shareOpen}
                onOpenChange={setShareOpen}
                modelId={characterId}
                camera={cameraRef}
                // Editors: the link shows exactly what is on screen (saved first). Others: the saved look.
                prepare={canEdit ? () => look.saveNow(lookSettings(settings), choiceOf(background)) : undefined}
                localBackground={background !== null && !background.preset}
              />
            )}
          </section>

          {(
            <aside className="hidden w-80 shrink-0 space-y-4 overflow-y-auto border-l p-4 md:block">
              {characterId && (
                <div className="flex items-center justify-between gap-2">
                  <LookStatus status={look.status} canEdit={canEdit} />
                  {canEdit && (
                    <Button size="sm" onClick={saveLookNow} disabled={look.status === "saving" || loading || !!error}>
                      {look.status === "saving" ? <Spinner /> : <Save />}
                      Save
                    </Button>
                  )}
                </div>
              )}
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
                  {settings.autoRotate && (
                    <SliderRow
                      icon={<Gauge className="size-4" />}
                      label="Speed"
                      min={0.5}
                      max={12}
                      step={0.5}
                      value={settings.autoRotateSpeed}
                      display={`${settings.autoRotateSpeed} rpm`}
                      onChange={(v) => updateSetting("autoRotateSpeed", v)}
                    />
                  )}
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
                          temperature: DEFAULT_SETTINGS.temperature,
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
                  <SliderRow
                    icon={<Thermometer className="size-4" />}
                    label="Temperature"
                    min={3500}
                    max={10000}
                    step={100}
                    value={settings.temperature}
                    display={`${settings.temperature} K${settings.temperature === NEUTRAL_KELVIN ? "" : settings.temperature > NEUTRAL_KELVIN ? " · warm" : " · cool"}`}
                    onChange={(v) => updateSetting("temperature", v)}
                    // A cool → warm scale instead of a filled range: the middle (6500 K) is neutral.
                    trackClassName="**:data-[slot=slider-range]:bg-transparent **:data-[slot=slider-track]:bg-linear-to-r **:data-[slot=slider-track]:from-sky-500/70 **:data-[slot=slider-track]:via-muted **:data-[slot=slider-track]:to-amber-500/70"
                  />
                </CardContent>
              </Card>

              <CameraCard
                camera={cameraRef}
                settings={settings}
                updateSetting={updateSetting}
                picture={picture}
                backgroundRatio={hasBackground ? backgroundRatio : null}
              />

              <Card size="sm">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    Shadow
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          ...Object.fromEntries(SHADOW_KEYS.map((key) => [key, DEFAULT_SETTINGS[key]])),
                        }))
                      }
                    >
                      Reset
                    </Button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <SwitchRow
                    icon={<Eclipse className="size-4" />}
                    label="Contact shadow"
                    checked={settings.shadow}
                    onChange={(v) => updateSetting("shadow", v)}
                  />
                  {settings.shadow && (
                    <>
                      <SliderRow
                        icon={<Blend className="size-4" />}
                        label="Opacity"
                        min={0.05}
                        max={1}
                        step={0.05}
                        value={settings.shadowOpacity}
                        display={`${Math.round(settings.shadowOpacity * 100)}%`}
                        onChange={(v) => updateSetting("shadowOpacity", v)}
                      />
                      <SliderRow
                        icon={<Droplet className="size-4" />}
                        label="Softness"
                        min={0}
                        max={6}
                        step={0.2}
                        value={settings.shadowSoftness}
                        display={settings.shadowSoftness.toFixed(1)}
                        onChange={(v) => updateSetting("shadowSoftness", v)}
                      />
                      <SliderRow
                        icon={<Footprints className="size-4" />}
                        label="Contact"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.shadowContact}
                        display={settings.shadowContact > 0 ? `${Math.round(settings.shadowContact * 100)}%` : "off"}
                        onChange={(v) => updateSetting("shadowContact", v)}
                      />
                    </>
                  )}

                  <Separator />

                  <SwitchRow
                    icon={<SunMedium className="size-4" />}
                    label="Cast shadow"
                    checked={settings.castShadow}
                    onChange={(v) => updateSetting("castShadow", v)}
                  />
                  {settings.castShadow && (
                    <>
                      <SliderRow
                        icon={<Compass className="size-4" />}
                        label="Light from"
                        min={0}
                        max={359}
                        step={5}
                        value={settings.castDirection}
                        display={`${settings.castDirection}° · ${lightSideLabel(settings.castDirection)}`}
                        onChange={(v) => updateSetting("castDirection", v)}
                      />
                      <SliderRow
                        icon={<SunDim className="size-4" />}
                        label="Light height"
                        min={10}
                        max={85}
                        step={1}
                        value={settings.castElevation}
                        display={`${settings.castElevation}°`}
                        onChange={(v) => updateSetting("castElevation", v)}
                      />
                      <SliderRow
                        icon={<Blend className="size-4" />}
                        label="Opacity"
                        min={0.05}
                        max={1}
                        step={0.05}
                        value={settings.castOpacity}
                        display={`${Math.round(settings.castOpacity * 100)}%`}
                        onChange={(v) => updateSetting("castOpacity", v)}
                      />
                      <SliderRow
                        icon={<Droplet className="size-4" />}
                        label="Softness"
                        min={0}
                        max={12}
                        step={0.5}
                        value={settings.castSoftness}
                        display={settings.castSoftness.toFixed(1)}
                        onChange={(v) => updateSetting("castSoftness", v)}
                      />
                    </>
                  )}
                </CardContent>
              </Card>

              <BackgroundCard
                background={background}
                backgrounds={backgrounds}
                model={characterId}
                canEdit={canEdit}
                onUpload={canEdit ? addBackgroundImage : undefined}
              />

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
                                {/* The Storage path: not for guests. */}
                                {canEdit && (
                                  <TooltipContent>
                                    <span className="font-mono">{`${modelFolderLabel(characterId!)}/animations/${motion.file}.glb`}</span>
                                  </TooltipContent>
                                )}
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
                    {/* Editors can take the file (guests get the "contact the owner" dialog instead). */}
                    {model.source === "asset" && canEdit && <DownloadModelButton model={model} />}

                    <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0">
                      <div className="space-y-3 pt-3">
                        <Separator />
                        {/* Where the files live in Storage: not for guests. */}
                        {canEdit && (
                          <InfoRow
                            label="Source"
                            value={model.source === "asset" ? modelFolderLabel(assetId(model.name)) : "Local file (not uploaded)"}
                          />
                        )}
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
            </aside>
          )}
        </main>
    </>
  );
}

/** Save the library model's .glb under its own name (the Storage link alone would name it after its path). */
function DownloadModelButton({ model }: { model: ViewerModel }) {
  const [progress, setProgress] = useState<number | null>(null);

  const download = async () => {
    setProgress(0);
    try {
      const res = await fetch(model.url);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("content-length")) || model.size;
      const reader = res.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        if (total) setProgress(Math.min(99, Math.round((received / total) * 100)));
      }
      const href = URL.createObjectURL(new Blob(chunks, { type: "model/gltf-binary" }));
      const link = document.createElement("a");
      link.href = href;
      link.download = model.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch (error) {
      toast.error("Download failed", { description: (error as Error).message });
    } finally {
      setProgress(null);
    }
  };

  return (
    <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => void download()} disabled={progress !== null}>
      {progress !== null ? <Spinner /> : <Download />}
      {progress !== null ? `Downloading… ${progress}%` : `Download .glb · ${formatBytes(model.size)}`}
    </Button>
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
  trackClassName,
}: {
  icon: ReactNode;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  display: string;
  onChange: (v: number) => void;
  /** Extra classes for the slider (e.g. a colour scale on its track). */
  trackClassName?: string;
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
        aria-label={label}
        className={trackClassName}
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

/** A ratio as "16:9" when it is near a small one, else "1.62:1". */
function ratioLabel(ratio: number) {
  for (let h = 1; h <= 10; h++) {
    const w = Math.round(ratio * h);
    if (w > 0 && Math.abs(w / h - ratio) / ratio < 0.01) return `${w}:${h}`;
  }
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

/**
 * Camera set-ups for screenshots: the picture frame, preset angles (keeping the zoom and
 * framing), the focal length and the background blur — saved with the model like the rest.
 */
function CameraCard({
  camera,
  settings,
  updateSetting,
  picture,
  backgroundRatio,
}: {
  camera: RefObject<CameraControls | null>;
  settings: ViewerSettings;
  updateSetting: <K extends keyof ViewerSettings>(key: K, value: ViewerSettings[K]) => void;
  /** The picture on screen (CSS px), for the screenshot size. */
  picture: { width: number; height: number };
  /** The background image's shape, which Free follows (null: no background, Free fills the stage). */
  backgroundRatio: number | null;
}) {
  const scale = screenshotScale(picture.width, picture.height, typeof window === "undefined" ? 1 : window.devicePixelRatio);
  const output = `${Math.round(picture.width * scale)} × ${Math.round(picture.height * scale)} px`;

  /** Only the angle changes: zoom, pan and the character's place in the frame are kept (Fit to view resets those). */
  const goTo = (preset: CameraPreset) => {
    const { yaw, pitch } = CAMERA_PRESETS[preset];
    camera.current?.setView({ yaw, pitch });
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Camera</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-1.5">
          <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Frame className="size-3.5" />
              Frame
            </span>
            {picture.width > 0 && <span className="font-mono tabular-nums">{output}</span>}
          </p>
          <div className="grid grid-cols-5 gap-1" role="group" aria-label="Frame">
            {FRAMES.map((frame) => (
              <Toggle
                key={frame.id}
                size="sm"
                variant="outline"
                pressed={settings.frame === frame.id}
                onPressedChange={() => updateSetting("frame", frame.id)}
                aria-label={frame.ratio ? `Frame ${frame.label}` : backgroundRatio ? "Free frame (background's shape)" : "Free frame (whole stage)"}
                className="h-7 min-w-0 px-0 font-mono text-[11px] aria-pressed:border-primary aria-pressed:bg-primary/15"
              >
                {frame.label}
              </Toggle>
            ))}
          </div>
          {settings.frame === "free" && (
            <p className="text-[11px] text-muted-foreground">
              {backgroundRatio
                ? `Free: the background's own shape (${ratioLabel(backgroundRatio)}), uncropped.`
                : "Free: the whole stage (no background)."}
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Camera presets">
          {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((preset) => (
            <Button key={preset} variant="outline" size="sm" onClick={() => goTo(preset)}>
              {CAMERA_PRESETS[preset].label}
            </Button>
          ))}
        </div>

        {/* Focus: the focal length (perspective). Off: a standard view. */}
        <SwitchRow
          icon={<Aperture className="size-4" />}
          label="Focus"
          checked={settings.lens}
          onChange={(v) => updateSetting("lens", v)}
        />
        {settings.lens && (
          <div className="border-l-2 border-border pl-3">
            <SliderRow
              icon={<Ruler className="size-4" />}
              label="Focal length"
              min={15}
              max={75}
              step={1}
              value={settings.fov}
              display={`${settings.fov}° · ${focalLength(settings.fov)} mm`}
              onChange={(v) => updateSetting("fov", v)}
            />
          </div>
        )}

        {/* Blur: the background's depth of field. Off: the background stays sharp. */}
        <SwitchRow
          icon={<Focus className="size-4" />}
          label="Blur"
          checked={settings.lensBlur}
          onChange={(v) => updateSetting("lensBlur", v)}
        />
        {settings.lensBlur && (
          <div className="border-l-2 border-border pl-3">
            {/* Index into the full stops, so the slider moves a stop at a time. */}
            <SliderRow
              icon={<CircleDot className="size-4" />}
              label="Aperture"
              min={0}
              max={F_STOPS.length - 1}
              step={1}
              value={Math.max(0, F_STOPS.findIndex((f) => f >= settings.aperture))}
              display={`f/${settings.aperture}`}
              onChange={(i) => updateSetting("aperture", F_STOPS[i])}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Whether the right panel's settings are saved with the model (editors) or only tried out (guests). */
function LookStatus({ status, canEdit }: { status: SaveStatus; canEdit: boolean }) {
  const [icon, text] = !canEdit
    ? [<Eye key="i" className="size-3.5" />, "View only — changes here aren't saved"]
    : status === "saving"
      ? [<Spinner key="i" className="size-3.5" />, "Saving…"]
      : status === "error"
        ? [<TriangleAlert key="i" className="size-3.5" />, "Couldn't save — change a setting to retry"]
        : [<Cloud key="i" className="size-3.5" />, status === "saved" ? "Saved with this model" : "Settings are saved with this model"];
  return (
    <p
      role="status"
      className={cn("flex items-center gap-1.5 px-1 text-xs text-muted-foreground", status === "error" && canEdit && "text-destructive")}
    >
      {icon}
      {text}
    </p>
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

/**
 * The transparent render over `bgUrl` (CSS `cover` + centre), the background blurred by
 * `blurShare` of the picture height like the lens does on screen.
 */
async function composeOverBackground(renderUrl: string, bgUrl: string, blurShare: number): Promise<string> {
  const [render, bg] = await Promise.all([loadImage(renderUrl), loadImage(bgUrl)]);
  const canvas = document.createElement("canvas");
  canvas.width = render.naturalWidth;
  canvas.height = render.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  // Cover the picture plus an overscan margin, so the blur doesn't fade the edges in.
  const blur = blurShare * canvas.height;
  const margin = blur > 0.5 ? 2 * blur : 0;
  const scale = Math.max((canvas.width + 2 * margin) / bg.naturalWidth, (canvas.height + 2 * margin) / bg.naturalHeight);
  const w = bg.naturalWidth * scale;
  const h = bg.naturalHeight * scale;
  if (margin) ctx.filter = `blur(${blur}px)`;
  ctx.drawImage(bg, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  ctx.filter = "none";
  ctx.drawImage(render, 0, 0);
  return canvas.toDataURL("image/png");
}
