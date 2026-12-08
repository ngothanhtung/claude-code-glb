import * as THREE from "three";

/** How the active animation repeats. */
export type LoopMode = "repeat" | "once" | "pingpong";

export const LOOP_MODES: { id: LoopMode; label: string }[] = [
  { id: "repeat", label: "Loop" },
  { id: "once", label: "Play once" },
  { id: "pingpong", label: "Ping-pong" },
];

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

/** Frame step for ←/→ and the step buttons (Tripo exports are 30 fps). */
export const FRAME = 1 / 30;

/** Seconds two animations overlap when switching. */
export const CROSSFADE = 0.3;

/** Where the active animation is: read every frame by the timeline. */
export type PlaybackState = { time: number; duration: number; finished: boolean };

/** Imperative access to the active animation, handed from the scene to the timeline. */
export type PlaybackHandle = {
  state(): PlaybackState | null;
  seek(time: number): void;
};

const THREE_LOOP: Record<LoopMode, THREE.AnimationActionLoopStyles> = {
  repeat: THREE.LoopRepeat,
  once: THREE.LoopOnce,
  pingpong: THREE.LoopPingPong,
};

/*
 * three.js animation objects are mutable by design; these helpers keep the mutation out of
 * React components and hooks.
 */

export function applyLoop(action: THREE.AnimationAction, mode: LoopMode) {
  action.setLoop(THREE_LOOP[mode], Infinity);
  action.clampWhenFinished = mode === "once"; // hold the last frame instead of snapping back
  if (mode !== "once") action.paused = false; // a finished one-shot plays on as a loop
}

/**
 * three.js keeps `action.time` running forward in ping-pong and mirrors it on the way back
 * (odd loop count, a private field). True while the pose is playing backwards.
 */
const playingBackwards = (action: THREE.AnimationAction) =>
  action.loop === THREE.LoopPingPong && ((action as unknown as { _loopCount: number })._loopCount & 1) === 1;

/** Where the pose is in the clip (ping-pong's backward passes counted down). */
export function displayTime(action: THREE.AnimationAction) {
  const duration = action.getClip().duration;
  return playingBackwards(action) ? duration - action.time : action.time;
}

/** Move an action to `time` and pose the model there right away (also while paused). */
export function seekAction(action: THREE.AnimationAction, mixer: THREE.AnimationMixer, time: number) {
  const duration = action.getClip().duration;
  const clamped = THREE.MathUtils.clamp(time, 0, duration);
  action.paused = false;
  action.time = playingBackwards(action) ? duration - clamped : clamped;
  mixer.update(0);
}

/** A one-shot that reached its end (held on the last frame). */
export const isFinished = (action: THREE.AnimationAction) =>
  action.loop === THREE.LoopOnce && action.paused && action.time >= action.getClip().duration - 1e-4;

export function setMixerSpeed(mixer: THREE.AnimationMixer, speed: number) {
  mixer.timeScale = speed;
}

/** Fade the active animation / layers to what is wanted now; returns the new wanted set. */
export function blendActions(
  actions: Record<string, THREE.AnimationAction | null>,
  wanted: Set<string>,
  previous: Set<string>,
) {
  for (const [name, action] of Object.entries(actions)) {
    if (!action) continue;
    if (!wanted.has(name)) {
      if (action.isRunning() && previous.has(name)) action.fadeOut(CROSSFADE); // disables itself at weight 0
      else if (!previous.has(name)) action.stop();
    } else if (!previous.has(name) || !action.isRunning()) {
      action.reset().fadeIn(CROSSFADE).play();
    }
  }
}
