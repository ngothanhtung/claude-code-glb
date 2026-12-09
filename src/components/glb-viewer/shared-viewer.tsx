"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Box, Eye, Focus, Maximize, Minimize, RotateCw, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { modelFrontAxis } from "@/lib/asset-paths";
import { decodeView } from "@/lib/share-link";
import type { SharedModel } from "@/lib/shared-model";
import { cn } from "@/lib/utils";
import { isCameraView, type CameraControls } from "./free-orbit-controls";
import { useImageRatio } from "./image-ratio";
import { frameRatio, frameRect, lensBlurShare } from "./look";
import ModelScene from "./model-scene";
import { STAGE_BAR, StageButton } from "./stage-button";
import { DEFAULT_SETTINGS, type ModelStats } from "./types";
import { sanitizeSettings } from "./use-viewer-settings";

const STAGE_BACKDROP = "bg-[radial-gradient(ellipse_at_center,#4a4d53_0%,#2b2d31_55%,#18191b_100%)]";
const noop = () => {};

/**
 * A view-only share link (`/view/<id>`): the model as its editors set it up — saved look,
 * background, frame — and, with `?v=`, the camera angle it was shared from. Visitors can
 * orbit, fit, auto-rotate and go fullscreen; nothing else (no download, screenshot, editing).
 */
export default function SharedViewer({ model, view }: { model: SharedModel; view: string | null }) {
  const [settings, setSettings] = useState(() => {
    const saved = sanitizeSettings(model.look?.settings ?? {}, DEFAULT_SETTINGS);
    const shared = decodeView(view);
    // A shared angle brings its lens with it.
    return isCameraView(shared) ? { ...saved, fov: shared.fov } : saved;
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  const stageRef = useRef<HTMLElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const camera = useRef<CameraControls | null>(null);
  const onCameraReady = useCallback((controls: CameraControls) => {
    camera.current = controls;
  }, []);

  const onLoaded = useCallback(
    (stats: ModelStats) => {
      setLoading(false);
      setClip(stats.animations[0] ?? null);
      const shared = decodeView(view);
      // The link's own angle (glided to), else the camera the model was saved with (jumped to).
      const target = isCameraView(shared) ? shared : (model.look?.camera ?? null);
      if (!target) return;
      // Go there once the model has been framed.
      let tries = 0;
      const apply = () => {
        if (camera.current?.getView()) camera.current.setView(target, { instant: target !== shared });
        else if (tries++ < 120) requestAnimationFrame(apply);
      };
      requestAnimationFrame(apply);
    },
    [view, model.look],
  );
  const onError = useCallback((e: Error) => {
    setLoading(false);
    setError(e.message);
  }, []);

  const background = model.background;
  const backgroundRatio = useImageRatio(background?.url);
  const pictureRatio = frameRatio(settings.frame, backgroundRatio);
  const framed = pictureRatio !== null;
  const picture = frameRect(stageSize, pictureRatio);
  const blurPx = lensBlurShare(settings) * picture.height;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen();
  };

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Box className="size-3.5" />
          </span>
          Studio 3DR
        </Link>
        <span className="text-muted-foreground">/</span>
        <h1 className="min-w-0 truncate font-mono text-sm">{model.name}</h1>
        <Badge variant="secondary" className="ml-auto shrink-0 gap-1">
          <Eye className="size-3" />
          View only
        </Badge>
      </header>

      <section
        ref={stageRef}
        className={cn("relative min-h-0 flex-1 overflow-hidden", framed ? "bg-neutral-950" : STAGE_BACKDROP)}
      >
        <div
          className={cn("absolute overflow-hidden", framed && cn(STAGE_BACKDROP, "shadow-2xl ring-1 ring-white/15"))}
          style={picture}
        >
          {background && (
            <div
              aria-hidden
              className="pointer-events-none absolute bg-cover bg-center"
              style={{
                backgroundImage: `url("${background.url}")`,
                filter: blurPx > 0.5 ? `blur(${blurPx}px)` : undefined,
                inset: blurPx > 0.5 ? -2 * blurPx : 0,
              }}
            />
          )}
          <ModelScene
            url={model.url}
            front={modelFrontAxis(model.name)}
            hasBackground={background !== null}
            settings={settings}
            activeAnimation={clip}
            layers={[]}
            playing
            speed={1}
            loop="repeat"
            showSkeleton={false}
            library={null}
            resetSignal={resetSignal}
            moveMode={false}
            onCameraReady={onCameraReady}
            rigVersion={0}
            rigMarkers={null}
            onLoaded={onLoaded}
            onError={onError}
            onCaptureReady={noop}
            onPlaybackReady={noop}
            onAnimationFinished={noop}
            onSceneReady={noop}
          />
        </div>

        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="flex max-w-sm items-center gap-2 rounded-lg border bg-background/90 p-4 text-sm shadow-lg">
              <TriangleAlert className="size-4 shrink-0 text-destructive" />
              Couldn&apos;t load this model: {error}
            </div>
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

        {!loading && !error && (
          <div className={cn(STAGE_BAR, "absolute right-4 bottom-4")}>
            <StageButton label="Fit to view" onClick={() => setResetSignal((n) => n + 1)}>
              <Focus />
            </StageButton>
            <StageButton
              label={settings.autoRotate ? "Stop rotation" : "Auto rotate"}
              active={settings.autoRotate}
              onClick={() => setSettings((s) => ({ ...s, autoRotate: !s.autoRotate }))}
            >
              <RotateCw />
            </StageButton>
            <StageButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
              {fullscreen ? <Minimize /> : <Maximize />}
            </StageButton>
          </div>
        )}
      </section>
    </div>
  );
}
