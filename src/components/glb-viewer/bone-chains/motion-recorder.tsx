"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Circle, Repeat, Save, Square, Undo2, Video, X } from "lucide-react";
import { toast } from "sonner";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { Button } from "@/components/ui/button";
import { modelFolderLabel } from "@/lib/asset-paths";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { chainBonesOf } from "./bone-chains-card";
import { modelBones } from "./chains";
import type { PoseHandlesProps, Recorder } from "./pose-handles";

type Phase = "idle" | "posing" | "recording" | "review" | "saving";

/** Takes are resampled to this rate. */
const FPS = 30;
/** Recording stops by itself after this long. */
const MAX_SECONDS = 30;

/**
 * Record a motion for a model's bone chains by dragging them (with spring-back, so a flick
 * makes them swing), play the take back, and save it to the model's animation library as a
 * layer — it plays on top of the body animations. The body can keep moving while recording.
 */
export function useMotionRecorder({
  scene,
  rigVersion,
  modelId,
  onStart,
  onSaved,
}: {
  scene: THREE.Object3D | null;
  /** Bumped when bones were added / removed (re-find the chains). */
  rigVersion: number;
  modelId: string | null;
  /** Recording starts: stop chain layers (they would drive the same bones). */
  onStart: () => void;
  onSaved: (name: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [spring, setSpring] = useState(true);
  const [stiffness, setStiffness] = useState(60);
  const [seamless, setSeamless] = useState(true);
  const [take, setTake] = useState<THREE.AnimationClip | null>(null);
  const [name, setName] = useState("flutter");
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<Recorder>({ recording: false, frames: [], start: 0 });

  const chains = useMemo(
    () => (scene ? chainBonesOf(modelBones(scene).values()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rigVersion: bones added in place
    [scene, rigVersion],
  );
  const bones = useMemo(() => chains.flat(), [chains]);

  const stop = () => {
    const r = recorder.current;
    if (!r.recording) return;
    r.recording = false;
    const clip = buildClip(bones, r.frames, seamless, name);
    if (!clip) {
      toast.error("Too short — record at least a second");
      setPhase("posing");
      return;
    }
    setTake(clip);
    setPhase("review");
  };

  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  // Recording clock (and the time limit).
  useEffect(() => {
    if (phase !== "recording") return;
    const id = window.setInterval(() => {
      const seconds = (performance.now() - recorder.current.start) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_SECONDS) stopRef.current();
    }, 100);
    return () => window.clearInterval(id);
  }, [phase]);

  const start = () => {
    onStart();
    setPhase("posing");
  };
  const record = () => {
    recorder.current = { recording: true, frames: [], start: performance.now() };
    setElapsed(0);
    setPhase("recording");
  };
  const close = () => {
    recorder.current.recording = false;
    setTake(null);
    setPhase("idle");
  };

  const save = async (replace = false) => {
    if (!take || !modelId) return;
    setPhase("saving");
    const toastId = toast.loading("Saving animation…");
    try {
      const clip = take.clone();
      clip.name = name;
      const file = await exportClip(chains, clip);
      const form = new FormData();
      form.set("model", modelId);
      form.set("name", name);
      form.set("file", new Blob([file], { type: "model/gltf-binary" }));
      if (replace) form.set("replace", "1");
      const res = await fetch("/api/animations/upload", { method: "POST", body: form });
      const data: { name: string } | { error: string; exists?: boolean } = await res.json();
      if ("error" in data) {
        if (data.exists) {
          toast.warning(`"${name}" exists`, { id: toastId, description: data.error, action: { label: "Replace", onClick: () => void save(true) } });
        } else {
          toast.error("Could not save", { id: toastId, description: data.error });
        }
        setPhase("review");
        return;
      }
      toast.success(`Saved "${data.name}"`, { id: toastId, description: `${modelFolderLabel(modelId)}/animations/${data.name}.glb` });
      setTake(null);
      setPhase("idle");
      onSaved(data.name);
    } catch (error) {
      toast.error("Could not save", { id: toastId, description: (error as Error).message });
      setPhase("review");
    }
  };

  const active = phase === "posing" || phase === "recording" || phase === "review" || phase === "saving";
  const handles: Omit<PoseHandlesProps, "model"> | null = active
    ? { chains, spring, stiffness, recorder, disabled: phase === "review" || phase === "saving" }
    : null;

  return {
    phase,
    available: chains.length > 0,
    chainCount: chains.length,
    spring,
    setSpring,
    stiffness,
    setStiffness,
    seamless,
    setSeamless,
    name,
    setName,
    elapsed,
    take,
    handles,
    /** The take being reviewed, played back in the scene. */
    playback: phase === "review" || phase === "saving" ? take : null,
    start,
    record,
    stop,
    retake: () => {
      setTake(null);
      setPhase("posing");
    },
    close,
    save,
  };
}

export type MotionRecorder = ReturnType<typeof useMotionRecorder>;

/** Resample the recorded frames to FPS; optionally ease the end back into the start. */
function buildClip(bones: THREE.Bone[], frames: Recorder["frames"], seamless: boolean, name: string): THREE.AnimationClip | null {
  if (frames.length < 2) return null;
  const t0 = frames[0].t;
  const duration = frames[frames.length - 1].t - t0;
  if (duration < 0.5) return null;

  const count = Math.floor(duration * FPS) + 1;
  const times = Array.from({ length: count }, (_, i) => i / FPS);
  const values = bones.map(() => new Float32Array(count * 4));
  const a = new THREE.Quaternion();
  const b = new THREE.Quaternion();
  const first = new THREE.Quaternion();
  const tail = Math.min(0.4, duration / 3);
  let j = 0;
  times.forEach((t, i) => {
    while (j < frames.length - 2 && frames[j + 1].t - t0 <= t) j++;
    const f0 = frames[j];
    const f1 = frames[j + 1];
    const u = THREE.MathUtils.clamp((t - (f0.t - t0)) / (f1.t - f0.t || 1), 0, 1);
    const blend = seamless ? THREE.MathUtils.smoothstep(t, times[count - 1] - tail, times[count - 1]) : 0;
    bones.forEach((_, k) => {
      a.fromArray(f0.q, k * 4).slerp(b.fromArray(f1.q, k * 4), u);
      if (blend > 0) a.slerp(first.fromArray(values[k], 0), blend);
      a.toArray(values[k], i * 4);
    });
  });
  const tracks = bones.map((bone, k) => new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, Array.from(values[k])));
  return new THREE.AnimationClip(name, times[count - 1], tracks);
}

/** A .glb with just the chain bones (as plain nodes, same names and hierarchy) and the clip. */
async function exportClip(chains: THREE.Bone[][], clip: THREE.AnimationClip): Promise<ArrayBuffer> {
  const root = new THREE.Object3D();
  root.name = "BoneChains";
  for (const chain of chains) {
    let parent = root;
    for (const bone of chain) {
      const node = new THREE.Object3D();
      node.name = bone.name;
      node.position.copy(bone.position);
      node.quaternion.copy(bone.quaternion);
      parent.add(node);
      parent = node;
    }
  }
  const result = await new GLTFExporter().parseAsync(root, { binary: true, animations: [clip] });
  if (!(result instanceof ArrayBuffer)) throw new Error("Exporter returned JSON instead of a .glb");
  return result;
}

/** Plays a recorded take on the model, looping, until unmounted (then the bones go back to rest). */
export function TakePlayer({ clip, model }: { clip: THREE.AnimationClip; model: THREE.Object3D }) {
  const mixer = useMemo(() => new THREE.AnimationMixer(model), [model]);
  useEffect(() => {
    const action = mixer.clipAction(clip).play();
    return () => {
      action.stop();
      mixer.uncacheClip(clip);
    };
  }, [mixer, clip]);
  useFrame((_, delta) => mixer.update(delta));
  return null;
}

export function RecordMotionCard({ tool }: { tool: MotionRecorder }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Video className="size-4" />
          Record chain motion
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {tool.phase === "idle" && (
          <>
            <p className="text-xs text-muted-foreground">
              This model has {tool.chainCount} bone chain{tool.chainCount === 1 ? "" : "s"}. Drag them by hand while
              recording; the take is saved as an animation layer that plays on top of the others.
            </p>
            <Button size="sm" className="w-full" onClick={tool.start}>
              <Video />
              Start
            </Button>
          </>
        )}

        {(tool.phase === "posing" || tool.phase === "recording") && (
          <>
            <p className="text-xs text-muted-foreground">
              Drag the yellow joints on the model. Let go and they swing back; flick them for a flutter. A body
              animation can play meanwhile.
            </p>
            <Label className="justify-between text-xs font-normal">
              Swing back when released
              <Switch checked={tool.spring} onCheckedChange={tool.setSpring} size="sm" />
            </Label>
            {tool.spring && (
              <div className="space-y-1">
                <p className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Loose</span>
                  <span>Stiff</span>
                </p>
                <Slider
                  min={15}
                  max={250}
                  step={5}
                  value={tool.stiffness}
                  onValueChange={(v) => tool.setStiffness(v as number)}
                  aria-label="Stiffness"
                />
              </div>
            )}
            <Label className="justify-between text-xs font-normal">
              <span className="flex items-center gap-1.5">
                <Repeat className="size-3.5" />
                Seamless loop
              </span>
              <Switch checked={tool.seamless} onCheckedChange={tool.setSeamless} size="sm" />
            </Label>
            {tool.phase === "posing" ? (
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <Button size="sm" onClick={tool.record}>
                  <Circle className="fill-red-500 text-red-500" />
                  Record
                </Button>
                <Button variant="outline" size="sm" onClick={tool.close}>
                  <X />
                  Close
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="destructive" className="w-full" onClick={tool.stop}>
                <Square className="fill-current" />
                Stop · {tool.elapsed.toFixed(1)} s
              </Button>
            )}
          </>
        )}

        {(tool.phase === "review" || tool.phase === "saving") && tool.take && (
          <>
            <p className="text-xs text-muted-foreground">Take: {tool.take.duration.toFixed(1)} s, playing in a loop.</p>
            <div className="space-y-1">
              <p className="text-[11px] text-muted-foreground">Name</p>
              <Input value={tool.name} onChange={(e) => tool.setName(e.target.value)} className="h-8 text-xs" aria-label="Animation name" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={tool.retake} disabled={tool.phase === "saving"}>
                <Undo2 />
                Retake
              </Button>
              <Button variant="outline" size="sm" onClick={tool.close} disabled={tool.phase === "saving"}>
                <X />
                Discard
              </Button>
            </div>
            <Button size="sm" className="w-full" onClick={() => void tool.save()} disabled={tool.phase === "saving" || !tool.name.trim()}>
              {tool.phase === "saving" ? <Spinner /> : <Save />}
              Save animation
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
