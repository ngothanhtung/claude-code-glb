"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Copy, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { modelFolderLabel } from "@/lib/asset-paths";

type AddResponse = { name: string; replaced: boolean; clips: number } | { error: string; exists?: boolean };

/** Names Tripo offers, suggested in the name field. */
const SUGGESTED_NAMES = ["idle", "walk", "run", "jump", "bow", "wave", "fold_arms", "dance", "attack"];

/**
 * Add an animation to one character: paste the URL of a Tripo "retarget" export (the rig
 * with an animation applied) and give it a name. Saved to public/assets/models/<model id>/animations/<name>.glb;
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
      <label htmlFor={`${id}-url`} className="sr-only">
        Animation GLB URL
      </label>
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
        <label htmlFor={`${id}-name`} className="sr-only">
          Animation name
        </label>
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
          {saving ? <Loader2 className="animate-spin" /> : <Plus />}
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

type Character = { model: string; names: string[] };

/** "tripo_rigging_bcf8b537-…_meshopt" → "bcf8b537" — enough to tell characters apart. */
const shortId = (model: string) =>
  model.replace(/^tripo_(?:rigging_|pbr_model_|model_)?/, "").replace(/_meshopt$/, "").slice(0, 8) || model;

/**
 * Copy every animation of another character onto this one (the clips are mapped by bone
 * name, so any Tripo-named rig can play them). Names this character already has are kept.
 */
export function AnimationCopyForm({ modelId, onCopied }: { modelId: string; onCopied: (names: string[]) => void }) {
  const [characters, setCharacters] = useState<Character[] | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/animations?all")
      .then((res) => res.json() as Promise<{ characters: Character[] }>)
      .then(({ characters: all }) => live && setCharacters(all.filter((c) => c.model !== modelId)))
      .catch(() => live && setCharacters([]));
    return () => {
      live = false;
    };
  }, [modelId]);

  if (!characters || characters.length === 0) return null;
  const items = characters.map((c) => ({
    value: c.model,
    label: `${shortId(c.model)} · ${c.names.join(", ")}`,
  }));

  const copy = async () => {
    if (!from) return;
    setCopying(true);
    try {
      const res = await fetch("/api/animations/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: modelId }),
      });
      const data: { copied: string[]; skipped: string[] } | { error: string } = await res.json();
      if ("error" in data) throw new Error(data.error);
      if (data.copied.length === 0) {
        toast.info("Nothing to copy", { description: `This character already has ${data.skipped.join(", ")}.` });
        return;
      }
      toast.success(`Copied ${data.copied.join(", ")}`, {
        description: data.skipped.length ? `Kept this character's own ${data.skipped.join(", ")}.` : undefined,
      });
      onCopied(data.copied);
    } catch (error) {
      toast.error("Could not copy animations", { description: (error as Error).message });
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-2.5">
      <p className="text-xs font-medium">Copy animations from another character</p>
      <div className="flex gap-2">
        <Select items={items} value={from} onValueChange={(v) => setFrom(v)}>
          <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 text-xs" aria-label="Character to copy from">
            <SelectValue placeholder="Choose a character" />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value} className="text-xs">
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" size="sm" className="h-8" disabled={!from || copying} onClick={() => void copy()}>
          {copying ? <Loader2 className="animate-spin" /> : <Copy />}
          Copy
        </Button>
      </div>
    </div>
  );
}
