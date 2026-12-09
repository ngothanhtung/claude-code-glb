"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeftRight, ArrowRightToLine, Pause, Play, Repeat, StepBack, StepForward } from "lucide-react";
import { cn } from "cn";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FRAME, LOOP_MODES, SPEEDS, type LoopMode, type PlaybackHandle, type PlaybackState } from "./playback";
import { STAGE_BAR, StageButton } from "./stage-button";

const LOOP_ICONS = { repeat: Repeat, once: ArrowRightToLine, pingpong: ArrowLeftRight } satisfies Record<LoopMode, unknown>;
const SPEED_ITEMS = SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }));

const seconds = (t: number) => t.toFixed(2);

/**
 * Transport for the active animation, over the stage: play / pause, frame steps, a scrubber,
 * time and frame readout, speed and loop mode. The time is polled from the scene every frame
 * (only this bar re-renders). Keys: Space play / pause, ← → one frame.
 */
export function AnimationTimeline({
  name,
  playback,
  playing,
  onPlayingChange,
  speed,
  onSpeedChange,
  loop,
  onLoopChange,
}: {
  name: string;
  playback: RefObject<PlaybackHandle | null>;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  loop: LoopMode;
  onLoopChange: (loop: LoopMode) => void;
}) {
  const [state, setState] = useState<PlaybackState | null>(null);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const next = playback.current?.state() ?? null;
      setState((prev) =>
        prev && next && Math.abs(prev.time - next.time) < 1e-3 && prev.duration === next.duration && prev.finished === next.finished
          ? prev
          : next,
      );
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playback]);

  // Scrubbing pauses playback and resumes it on release.
  const resumeAfterScrub = useRef(false);
  const scrub = (time: number) => {
    if (playing) {
      resumeAfterScrub.current = true;
      onPlayingChange(false);
    }
    playback.current?.seek(time);
  };

  const step = (frames: number) => {
    const current = playback.current?.state();
    if (!current) return;
    onPlayingChange(false);
    playback.current?.seek(current.time + frames * FRAME);
  };

  // Keyboard, while nothing editable (or a button, which Space would click) has focus.
  const keys = useRef({ step, toggle: () => onPlayingChange(!playing) });
  useEffect(() => {
    keys.current = { step, toggle: () => onPlayingChange(!playing) };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (e.metaKey || e.ctrlKey || e.altKey || target?.closest("input, textarea, select, button, [contenteditable], [role=slider], [role=combobox]")) return;
      if (e.key === " ") keys.current.toggle();
      else if (e.key === "ArrowLeft") keys.current.step(-1);
      else if (e.key === "ArrowRight") keys.current.step(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const duration = state?.duration ?? 0;
  const time = state?.time ?? 0;
  const loopIndex = LOOP_MODES.findIndex((m) => m.id === loop);
  const nextLoop = LOOP_MODES[(loopIndex + 1) % LOOP_MODES.length];
  const LoopIcon = LOOP_ICONS[loop];

  return (
    <div className={cn(STAGE_BAR, "min-w-0 flex-1 basis-96")}>
      <StageButton label="Previous frame" shortcut="←" onClick={() => step(-1)} disabled={!state}>
        <StepBack />
      </StageButton>
      <StageButton
        label={playing ? "Pause" : state?.finished ? "Play again" : "Play"}
        shortcut="Space"
        onClick={() => onPlayingChange(!playing)}
        disabled={!state}
      >
        {playing ? <Pause /> : <Play />}
      </StageButton>
      <StageButton label="Next frame" shortcut="→" onClick={() => step(1)} disabled={!state}>
        <StepForward />
      </StageButton>
      <Separator orientation="vertical" className="mx-1 h-5" />

      <Tooltip>
        <TooltipTrigger render={<span className="max-w-28 shrink-0 truncate px-1 text-xs font-medium" />}>
          {name}
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <Slider
        aria-label="Animation time"
        className="mx-2 min-w-16 flex-1"
        min={0}
        max={duration || 1}
        step={0.001}
        value={time}
        disabled={!state}
        onValueChange={(v) => scrub(typeof v === "number" ? v : v[0])}
        onValueCommitted={() => {
          if (resumeAfterScrub.current) onPlayingChange(true);
          resumeAfterScrub.current = false;
        }}
      />
      <Tooltip>
        <TooltipTrigger render={<span className="shrink-0 pr-1 font-mono text-xs text-muted-foreground tabular-nums" />}>
          {seconds(time)} / {seconds(duration)} s · {Math.round(time / FRAME)}/{Math.round(duration / FRAME)}
        </TooltipTrigger>
        <TooltipContent>
          Time / length · frame {Math.round(time / FRAME)} of {Math.round(duration / FRAME)} (30 fps)
        </TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" className="mx-1 h-5" />

      <Select items={SPEED_ITEMS} value={String(speed)} onValueChange={(v) => v && onSpeedChange(Number(v))}>
        <SelectTrigger size="sm" className="w-17 border-none bg-transparent font-mono text-xs dark:bg-transparent" aria-label="Speed">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SPEED_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value} className="font-mono text-xs">
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <StageButton
        label={`${LOOP_MODES[loopIndex].label} — click for ${nextLoop.label.toLowerCase()}`}
        onClick={() => onLoopChange(nextLoop.id)}
        active={loop !== "repeat"}
      >
        <LoopIcon />
      </StageButton>
    </div>
  );
}
