"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Check, Link2, Plus, Save, Trash2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import * as THREE from "three";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { modelFolderLabel, modelHref, type FrontAxis } from "@/lib/asset-paths";
import { ConfirmDelete } from "../confirm-delete";
import { notifyAssetsChanged } from "../viewer-stores";
import type { SceneHandle } from "../auto-rig/auto-rig-card";
import { bodyAxes } from "../auto-rig/rig-template";
import type { ChainEditorProps } from "./chain-editor";
import { applyChains, boneNear, chainsSaveData, CHAIN_BONE, modelBones, nextChainName, type AppliedChains, type Chain } from "./chains";
import type { PoseHandlesProps, Recorder } from "./pose-handles";

type Phase = "idle" | "editing" | "saving";

/** Default chain radius and its range, as shares of body height. */
const RADIUS = { default: 0.05, min: 0.01, max: 0.3 };

/**
 * The bone-chain session for one model: draw chains on it (click points), see and test them
 * live (influence colours, drag the joints), then save the model with them as
 * `<id>_bones.glb` — its animations come along. Motion for the chains is recorded afterwards,
 * on the saved model (see useMotionRecorder).
 */
export function useBoneChains({
  sceneRef,
  front,
  modelId,
  onRigChanged,
  onStart,
}: {
  sceneRef: RefObject<SceneHandle | null>;
  front: FrontAxis;
  modelId: string | null;
  onRigChanged: () => void;
  /** Editing starts: stop animations (chains bind to the rest pose). */
  onStart: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [chains, setChains] = useState<Chain[]>([]);
  const [draft, setDraft] = useState<THREE.Vector3[] | null>(null);
  const [influence, setInfluenceState] = useState(false);
  const [height, setHeight] = useState(1);
  const [bodyBones, setBodyBones] = useState<string[]>([]);
  const [applied, setApplied] = useState<AppliedChains | null>(null);
  const appliedRef = useRef<AppliedChains | null>(null);
  const recorder = useRef<Recorder>({ recording: false, frames: [], start: 0 });
  const axes = useMemo(() => bodyAxes(front), [front]);

  const takeOff = useCallback(() => {
    const current = appliedRef.current;
    if (!current) return false;
    current.undo();
    appliedRef.current = null;
    return true;
  }, []);
  useEffect(() => () => void takeOff(), [takeOff]);

  // Chains change → rebuild them on the model.
  useEffect(() => {
    const scene = sceneRef.current?.scene;
    if (phase !== "editing" || !scene) return;
    const hadRig = takeOff();
    let next: AppliedChains | null = null;
    if (chains.length > 0) {
      try {
        next = applyChains(scene, chains, axes);
        next.showInfluence(influence);
      } catch (error) {
        toast.error("Could not build the chains", { description: (error as Error).message });
      }
    }
    appliedRef.current = next;
    setApplied(next);
    if (hadRig || next) onRigChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- influence is applied by setInfluence
  }, [chains, phase, axes, sceneRef, takeOff]);

  const setInfluence = (on: boolean) => {
    appliedRef.current?.showInfluence(on);
    setInfluenceState(on);
  };

  const start = () => {
    const scene = sceneRef.current?.scene;
    if (!scene) return;
    onStart();
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const scale = scene.matrixWorld.getMaxScaleOnAxis() || 1;
    setHeight((box.max.y - box.min.y) / scale || 1);
    setBodyBones([...modelBones(scene).keys()].filter((n) => !CHAIN_BONE.test(n)));
    setChains([]);
    setDraft([]);
    setPhase("editing");
  };

  const addPoint = useCallback((p: THREE.Vector3) => setDraft((d) => (d ? [...d, p] : d)), []);

  const finishChain = () => {
    const scene = sceneRef.current?.scene;
    if (!scene || !draft || draft.length < 2) return;
    // Hang it from the body bone under its first point (before this session's chains are counted).
    const parent = bodyBones.length > 0 ? boneNear(scene, draft[0]) : null;
    setChains((list) => [...list, { name: nextChainName(scene, list), points: draft, radius: RADIUS.default * height, parent }]);
    setDraft(null);
  };

  const updateChain = (index: number, patch: Partial<Chain>) =>
    setChains((list) => list.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  const removeChain = (index: number) => setChains((list) => list.filter((_, i) => i !== index));

  const cancel = () => {
    setPhase("idle");
    setChains([]);
    setDraft(null);
    setInfluenceState(false);
    if (takeOff()) onRigChanged();
    setApplied(null);
  };

  const save = async (replace = false) => {
    const handle = sceneRef.current;
    const current = appliedRef.current;
    if (!handle || !current || !modelId) return;
    setPhase("saving");
    const toastId = toast.loading("Saving model with bone chains…");
    try {
      current.showInfluence(false);
      const { meta, blobs } = chainsSaveData(handle.scene, current, handle.parser);
      current.showInfluence(influence);
      const form = new FormData();
      form.set("meta", JSON.stringify({ ...meta, kind: "bones", model: modelId, replace, animationsFrom: modelId }));
      blobs.forEach((b, i) => {
        form.set(`joints${i}`, b.joints);
        form.set(`weights${i}`, b.weights);
      });
      const res = await fetch("/api/assets/rig", { method: "POST", body: form });
      const data: { id: string; name: string } | { error: string; exists?: boolean } = await res.json();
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
        setPhase("editing");
        return;
      }
      toast.success("Saved with bone chains", { id: toastId, description: `${modelFolderLabel(data.id)} — now record their motion` });
      notifyAssetsChanged();
      // Same file rewritten: the parsed model is cached by URL, so load the page afresh.
      if (data.id === modelId) window.location.reload();
      else window.location.assign(modelHref(data.name));
    } catch (error) {
      toast.error("Could not save", { id: toastId, description: (error as Error).message });
      setPhase("editing");
    }
  };

  const editing = phase === "editing";
  const tryChains = useMemo(() => (applied ? chainBonesOf(applied.bones) : []), [applied]);
  // Finished chains are drawn by their handles; while drawing a new one they show for reference.
  const editor: ChainEditorProps | null = phase !== "idle" ? { chains: draft ? chains : [], draft, height, onAddPoint: addPoint } : null;
  const handles: Omit<PoseHandlesProps, "model"> | null =
    editing && draft === null && tryChains.length > 0 ? { chains: tryChains, spring: true, stiffness: 60, recorder } : null;

  return {
    phase,
    chains,
    draft,
    height,
    bodyBones,
    influence,
    setInfluence,
    editor,
    handles,
    start,
    newChain: () => setDraft([]),
    undoPoint: () => setDraft((d) => (d ? d.slice(0, -1) : d)),
    finishChain,
    cancelDraft: () => setDraft(null),
    updateChain,
    removeChain,
    cancel,
    save,
  };
}

export type BoneChains = ReturnType<typeof useBoneChains>;

/** Bones grouped by chain (`Chain1_0`, `Chain1_1`, …), in order. */
export function chainBonesOf(bones: Iterable<THREE.Bone>): THREE.Bone[][] {
  const chains = new Map<string, THREE.Bone[]>();
  for (const bone of bones) {
    const match = CHAIN_BONE.exec(bone.name);
    if (!match) continue;
    const list = chains.get(match[1]) ?? [];
    list[Number(match[2])] = bone;
    chains.set(match[1], list);
  }
  return [...chains.values()].map((list) => list.filter(Boolean)).filter((list) => list.length > 1);
}

export function BoneChainsCard({ tool }: { tool: BoneChains }) {
  const drawing = tool.draft !== null;
  const boneItems = tool.bodyBones.map((name) => ({ value: name, label: name }));

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Link2 className="size-4" />
          Bone chains
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {tool.phase === "idle" && (
          <>
            <p className="text-xs text-muted-foreground">
              Add bones of your own to a part that should move — a skirt flap, a sash, hair — then record their
              motion by dragging them. On a rigged character they follow the body.
            </p>
            <Button size="sm" className="w-full" onClick={tool.start}>
              <Plus />
              Add bone chains
            </Button>
          </>
        )}

        {tool.phase !== "idle" && drawing && (
          <>
            <p className="text-xs text-muted-foreground">
              Click along the part, from where it is attached to its tip ({tool.draft!.length} point
              {tool.draft!.length === 1 ? "" : "s"}). Drag to turn the view.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Button variant="outline" size="sm" onClick={tool.undoPoint} disabled={tool.draft!.length === 0}>
                <Undo2 />
                Undo
              </Button>
              <Button variant="outline" size="sm" onClick={tool.cancelDraft}>
                <X />
                Cancel
              </Button>
              <Button size="sm" onClick={tool.finishChain} disabled={tool.draft!.length < 2}>
                <Check />
                Done
              </Button>
            </div>
          </>
        )}

        {tool.phase !== "idle" && !drawing && (
          <>
            {tool.chains.length === 0 ? (
              <p className="text-xs text-muted-foreground">No chains yet.</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Drag a yellow joint on the model to try a chain. Widen its reach until the whole part moves (and
                nothing else).
              </p>
            )}
            {tool.chains.map((chain, i) => (
              <div key={chain.name} className="space-y-2 rounded-md bg-muted/40 p-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">
                    {chain.name} · {chain.points.length} bones
                  </span>
                  <ConfirmDelete
                    title={`Remove ${chain.name}?`}
                    description="Its bones come off the model (nothing is saved until you save the model)."
                    confirmLabel="Remove"
                    onConfirm={() => tool.removeChain(i)}
                    render={<Button variant="ghost" size="icon-sm" aria-label={`Remove ${chain.name}`} />}
                  >
                    <Trash2 />
                  </ConfirmDelete>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">Reach</p>
                  <Slider
                    min={RADIUS.min}
                    max={RADIUS.max}
                    step={0.005}
                    defaultValue={chain.radius / tool.height}
                    onValueCommitted={(v) => tool.updateChain(i, { radius: (v as number) * tool.height })}
                    aria-label={`${chain.name} reach`}
                  />
                </div>
                {boneItems.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] text-muted-foreground">Follows</p>
                    <Select items={boneItems} value={chain.parent} onValueChange={(v) => tool.updateChain(i, { parent: v })}>
                      <SelectTrigger size="sm" className="h-7 w-full text-xs" aria-label={`${chain.name} parent bone`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {boneItems.map((item) => (
                          <SelectItem key={item.value} value={item.value} className="text-xs">
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            ))}
            {tool.chains.length > 0 && (
              <Label className="justify-between text-xs font-normal">
                Show reach on the model
                <Switch checked={tool.influence} onCheckedChange={tool.setInfluence} size="sm" />
              </Label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={tool.newChain} disabled={tool.phase === "saving"}>
                <Plus />
                New chain
              </Button>
              <Button variant="outline" size="sm" onClick={tool.cancel} disabled={tool.phase === "saving"}>
                <X />
                Discard
              </Button>
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={() => void tool.save()}
              disabled={tool.chains.length === 0 || tool.phase === "saving"}
            >
              {tool.phase === "saving" ? <Spinner /> : <Save />}
              Save as new model
            </Button>
            <p className="text-[11px] text-muted-foreground">
              Saved as <span className="font-mono">…_bones.glb</span> with the animations of this one. Record the
              chains&apos; motion there.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
