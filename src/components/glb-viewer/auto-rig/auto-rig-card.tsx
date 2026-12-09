"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Bone, RotateCcw, Save, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import type * as THREE from "three";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { modelFolderLabel, modelHref, type FrontAxis } from "@/lib/asset-paths";
import { notifyAssetsChanged } from "../viewer-stores";
import {
  applyRig,
  collectGeometry,
  computeWeightsInWorker,
  rigSaveData,
  type AppliedRig,
  type GltfAssociations,
  type ModelGeometry,
} from "./apply-rig";
import type { RigMarkersProps } from "./rig-markers";
import { bodyAxes, boneSpecs, guessMarkers, mirrorOf, mirrorPoint, type MarkerId, type Markers } from "./rig-template";

export type SceneHandle = { scene: THREE.Object3D; parser: GltfAssociations };

type Phase = "idle" | "markers" | "building" | "preview" | "saving";
type Character = { model: string; names: string[] };

const shortId = (model: string) =>
  model.replace(/^tripo_(?:rigging_|pbr_model_|model_)?/, "").replace(/_meshopt$/, "").slice(0, 8) || model;

/**
 * The auto-rig session for one model: place joint markers → build the skeleton and skin
 * weights (previewed live on the model, with another character's animations) → save as a new
 * library model `<id>_autorig.glb`. The original file is never touched.
 */
export function useAutoRig({
  sceneRef,
  front,
  modelId,
  onRigChanged,
  onStart,
}: {
  sceneRef: RefObject<SceneHandle | null>;
  front: FrontAxis;
  modelId: string | null;
  /** The scene gained or lost its skeleton (re-read stats, rest pose, animations). */
  onRigChanged: () => void;
  /** Markers appear: frame the model head-on. */
  onStart: () => void;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [markers, setMarkers] = useState<Markers | null>(null);
  const [mirror, setMirror] = useState(false);
  const [snap, setSnap] = useState(true);
  const [regions, setRegionsState] = useState(false);
  const [progress, setProgress] = useState("");
  const [characters, setCharacters] = useState<Character[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [geometry, setGeometry] = useState<ModelGeometry | null>(null);
  const applied = useRef<AppliedRig | null>(null);
  const axes = useMemo(() => bodyAxes(front), [front]);
  const height = geometry ? geometry.bounds.max.y - geometry.bounds.min.y : 1;

  const setRegions = (on: boolean) => {
    applied.current?.showRegions(on);
    setRegionsState(on);
  };

  const takeOff = useCallback(() => {
    setRegionsState(false);
    if (!applied.current) return false;
    applied.current.undo();
    applied.current = null;
    return true;
  }, []);
  // Leaving the page mid-session: put the model back as it was.
  useEffect(() => () => void takeOff(), [takeOff]);

  const start = () => {
    const handle = sceneRef.current;
    if (!handle) return;
    const g = collectGeometry(handle.scene);
    setGeometry(g);
    setMarkers(guessMarkers(g.bounds, g.centroid, axes));
    setPhase("markers");
    onStart();
    fetch("/api/animations?all")
      .then((res) => res.json() as Promise<{ characters: Character[] }>)
      .then(({ characters: all }) => {
        setCharacters(all);
        setSource((current) => current ?? all.find((c) => c.names.includes("walk"))?.model ?? all[0]?.model ?? null);
      })
      .catch(() => setCharacters([]));
  };

  const moveMarker = useCallback(
    (id: MarkerId, position: THREE.Vector3) =>
      setMarkers((current) => {
        if (!current) return current;
        const next = { ...current, [id]: position.clone() };
        const partner = mirrorOf(id);
        if (mirror && partner) next[partner] = mirrorPoint(position, next, axes);
        return next;
      }),
    [mirror, axes],
  );

  const resetMarkers = () => {
    const g = geometry;
    if (g) setMarkers(guessMarkers(g.bounds, g.centroid, axes));
  };

  const cancel = () => {
    if (takeOff()) onRigChanged();
    setPhase("idle");
    setMarkers(null);
  };

  const build = async () => {
    const handle = sceneRef.current;
    const g = geometry;
    if (!handle || !g || !markers) return;
    setPhase("building");
    setProgress("Starting");
    try {
      const skin = await computeWeightsInWorker(g, boneSpecs(markers, axes, height), setProgress);
      applied.current = applyRig(handle.scene, g, markers, axes, skin);
      setPhase("preview");
      onRigChanged();
    } catch (error) {
      toast.error("Could not build the skeleton", { description: (error as Error).message });
      setPhase("markers");
    }
  };

  const back = () => {
    if (takeOff()) onRigChanged();
    setPhase("markers");
  };

  const save = async (replace = false) => {
    const handle = sceneRef.current;
    if (!handle || !applied.current || !modelId) return;
    setPhase("saving");
    const toastId = toast.loading("Saving rigged model…");
    try {
      const { meta, blobs } = rigSaveData(handle.scene, applied.current, handle.parser);
      const form = new FormData();
      form.set("meta", JSON.stringify({ ...meta, kind: "autorig", model: modelId, replace, animationsFrom: source }));
      blobs.forEach((b, i) => {
        form.set(`joints${i}`, b.joints);
        form.set(`weights${i}`, b.weights);
      });
      const res = await fetch("/api/assets/rig", { method: "POST", body: form });
      const data: { id: string; name: string; animations: string[] } | { error: string; exists?: boolean } = await res.json();
      if ("error" in data) {
        if (data.exists) {
          toast.warning("Already saved once", {
            id: toastId,
            description: data.error,
            action: { label: "Replace", onClick: () => void save(true) },
          });
        } else {
          toast.error("Could not save", { id: toastId, description: data.error });
        }
        setPhase("preview");
        return;
      }
      toast.success("Saved rigged model", {
        id: toastId,
        description: `${modelFolderLabel(data.id)}${data.animations.length ? ` · with ${data.animations.join(", ")}` : ""}`,
      });
      notifyAssetsChanged();
      router.push(modelHref(data.name));
    } catch (error) {
      toast.error("Could not save", { id: toastId, description: (error as Error).message });
      setPhase("preview");
    }
  };

  const sceneMarkers: Omit<RigMarkersProps, "model"> | null =
    phase === "markers" && markers ? { markers, axes, height, snap, onMove: moveMarker } : null;

  return {
    phase,
    progress,
    mirror,
    setMirror,
    snap,
    setSnap,
    regions,
    setRegions,
    characters,
    source,
    setSource,
    sceneMarkers,
    /** While previewing, play this character's animations on the new rig. */
    previewAnimationsFrom: phase === "preview" || phase === "saving" ? source : null,
    start,
    resetMarkers,
    cancel,
    build,
    back,
    save,
  };
}

export type AutoRig = ReturnType<typeof useAutoRig>;

export function AutoRigCard({ rig }: { rig: AutoRig }) {
  const items = rig.characters.map((c) => ({ value: c.model, label: `${shortId(c.model)} · ${c.names.join(", ")}` }));

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bone className="size-4" />
          Auto rig
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {rig.phase === "idle" && (
          <>
            <p className="text-xs text-muted-foreground">
              This model has no skeleton. Place the joints on it and Studio 3DR builds one with Tripo bone names, so
              Tripo animations can play on it. Works for human-shaped characters; the original file is kept.
            </p>
            <Button size="sm" className="w-full" onClick={rig.start}>
              <Bone />
              Create skeleton
            </Button>
          </>
        )}

        {rig.phase === "markers" && (
          <>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
              <li>Drag each point onto its joint (hover shows the name).</li>
              <li>
                Rotate the view between drags to check depth — a dropped point snaps to the middle of the part
                under it.
              </li>
              <li>Build, then try the animations below.</li>
            </ol>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <Legend color="#fbbf24">centre</Legend>
              <Legend color="#38bdf8">character&apos;s left</Legend>
              <Legend color="#f472b6">character&apos;s right</Legend>
            </div>
            <SwitchLine label="Mirror left ↔ right" checked={rig.mirror} onChange={rig.setMirror} />
            <SwitchLine label="Snap to body" checked={rig.snap} onChange={rig.setSnap} />
            {items.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Preview with the animations of</p>
                <Select items={items} value={rig.source} onValueChange={(v) => rig.setSource(v)}>
                  <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label="Animations to preview">
                    <SelectValue placeholder="No animations" />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value} className="text-xs">
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={rig.resetMarkers}>
                <RotateCcw />
                Reset points
              </Button>
              <Button variant="outline" size="sm" onClick={rig.cancel}>
                <X />
                Cancel
              </Button>
            </div>
            <Button size="sm" className="w-full" onClick={() => void rig.build()}>
              <Bone />
              Build skeleton
            </Button>
          </>
        )}

        {rig.phase === "building" && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-4" />
            {rig.progress}…
          </p>
        )}

        {(rig.phase === "preview" || rig.phase === "saving") && (
          <>
            <p className="text-xs text-muted-foreground">
              Skeleton built — play the animations below to check it. Turn on Skeleton to see the bones. Adjust the
              points and rebuild if a part bends wrong.
            </p>
            <SwitchLine label="Show bone regions" checked={rig.regions} onChange={rig.setRegions} />
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={rig.back} disabled={rig.phase === "saving"}>
                <Undo2 />
                Adjust points
              </Button>
              <Button variant="outline" size="sm" onClick={rig.cancel} disabled={rig.phase === "saving"}>
                <X />
                Discard
              </Button>
            </div>
            <Button size="sm" className="w-full" onClick={() => void rig.save()} disabled={rig.phase === "saving"}>
              {rig.phase === "saving" ? <Spinner /> : <Save />}
              Save as new model
            </Button>
            <p className="text-[11px] text-muted-foreground">
              Saved as <span className="font-mono">…_autorig.glb</span> next to the original, with the preview
              animations copied to it.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Legend({ color, children }: { color: string; children: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
      {children}
    </span>
  );
}

function SwitchLine({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Label className="justify-between text-xs font-normal">
      {label}
      <Switch checked={checked} onCheckedChange={onChange} size="sm" />
    </Label>
  );
}
