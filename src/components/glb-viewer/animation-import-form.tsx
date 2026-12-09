"use client";

import { useId, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { modelFolderLabel } from "@/lib/asset-paths";
import { Spinner } from "@/components/ui/spinner";
import { Label } from "@/components/ui/label";

type AddResponse = { name: string; replaced: boolean; clips: number } | { error: string; exists?: boolean };

/** Names Tripo offers, suggested in the name field. */
const SUGGESTED_NAMES = ["idle", "walk", "run", "jump", "bow", "wave", "fold_arms", "dance", "attack"];

/**
 * Add an animation to one character: paste the URL of a Tripo "retarget" export (the rig
 * with an animation applied) and give it a name. Saved to assets/models/<model id>/animations/<name>.glb in Storage;
 * a name the character already has asks before replacing.
 */
export function AnimationImportForm({
  modelId,
  onAdded,
}: {
  modelId: string;
  /** Called with the saved (normalized) name once the file is on disk. */
  onAdded: (name: string) => void;
}) {
  const id = useId();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (replace: boolean) => {
    setSaving(true);
    const toastId = toast.loading(replace ? `Replacing "${name.trim()}"…` : "Downloading animation…");
    try {
      const res = await fetch("/api/animations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), name, model: modelId, replace }),
      });
      const data: AddResponse = await res.json();
      if ("error" in data) {
        if (data.exists) {
          toast.warning("Name already used", {
            id: toastId,
            description: data.error,
            action: { label: "Replace", onClick: () => void save(true) },
          });
        } else {
          toast.error("Could not add animation", { id: toastId, description: data.error });
        }
        return;
      }
      toast.success(data.replaced ? `Replaced "${data.name}"` : `Added "${data.name}"`, {
        id: toastId,
        description: `${modelFolderLabel(modelId)}/animations/${data.name}.glb`,
      });
      setUrl("");
      setName("");
      onAdded(data.name);
    } catch (error) {
      toast.error("Could not add animation", { id: toastId, description: (error as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim() && name.trim()) void save(false);
  };

  return (
    <form onSubmit={onSubmit} className="space-y-2 rounded-lg border border-dashed p-2.5">
      <p className="text-xs font-medium">Add animation to this character</p>
      <Label htmlFor={`${id}-url`} className="sr-only">
        Animation GLB URL
      </Label>
      <Input
        id={`${id}-url`}
        type="url"
        placeholder="Tripo animation .glb URL"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        disabled={saving}
        className="h-8 font-mono text-xs"
      />
      <div className="flex gap-2">
        <Label htmlFor={`${id}-name`} className="sr-only">
          Animation name
        </Label>
        <Input
          id={`${id}-name`}
          placeholder="Name, e.g. walk"
          list={`${id}-names`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={saving}
          maxLength={40}
          autoComplete="off"
          className="h-8 text-xs"
        />
        <datalist id={`${id}-names`}>
          {SUGGESTED_NAMES.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <Button type="submit" size="sm" className="h-8" disabled={saving || !url.trim() || !name.trim()}>
          {saving ? <Spinner /> : <Plus />}
          Add
        </Button>
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">
        On Tripo, apply an animation to this rigged model and copy its download link. Each name
        becomes a button above; adding a name again replaces it.
      </p>
    </form>
  );
}
