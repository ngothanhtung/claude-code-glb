/**
 * One-off: move the animation index from the top-level collection "animations"
 * (animations/<model id>~<name>) to each model's subcollection (models/<model id>/animations/<name>).
 * The files in Storage don't move (they already are under assets/models/<id>/animations/).
 *
 * Usage:
 *   node --env-file-if-exists=.env.local scripts/migrate-animations.ts [--dry-run]
 *
 * Signs in as STUDIO3DR_EMAIL / STUDIO3DR_PASSWORD. Safe to run again: a record already in
 * place is kept (and the old one dropped); old records are only deleted once their copy is
 * written.
 *
 * Ran on 2026-12-09 (7 records moved). The rule for the old collection has since been removed
 * from firestore.rules; put `match /animations/{id}` back (read + write for editors) to run it again.
 */

import { modelAnimationsCollection } from "../src/lib/asset-paths.ts";
import { signInFromEnv } from "../src/lib/firebase-auth-rest.ts";
import { commit, getDocument, listDocuments, type Write } from "../src/lib/firestore-rest.ts";

const OLD = "animations";
const dryRun = process.argv.includes("--dry-run");

const { idToken, email } = await signInFromEnv();
console.log(`Signed in as ${email}${dryRun ? " (dry run)" : ""}`);

const docs = await listDocuments(OLD, idToken);
console.log(`${docs.length} record(s) in "${OLD}"`);

const copies: Write[] = [];
const removals: Write[] = [];
for (const { id, data } of docs) {
  const model = typeof data.model === "string" ? data.model : id.slice(0, id.lastIndexOf("~"));
  const name = typeof data.name === "string" ? data.name : id.slice(id.lastIndexOf("~") + 1);
  if (!model || !name) {
    console.warn(`  ? ${id}: no model / name, left alone`);
    continue;
  }
  const collection = modelAnimationsCollection(model);
  const existing = await getDocument(collection, name, idToken);
  console.log(`  ${existing ? "=" : "+"} ${id} → ${collection}/${name}`);
  if (!existing) copies.push({ set: { collection, id: name, data: { ...data, model, name } } });
  removals.push({ delete: { collection: OLD, id } });
}

if (dryRun) {
  console.log(`Would copy ${copies.length}, remove ${removals.length}.`);
  process.exit(0);
}

await commit(copies, idToken);
// Check every copy before dropping the originals.
for (const { set } of copies as { set: { collection: string; id: string } }[]) {
  if (!(await getDocument(set.collection, set.id, idToken))) throw new Error(`Copy missing: ${set.collection}/${set.id}`);
}
await commit(removals, idToken);
console.log(`Copied ${copies.length}, removed ${removals.length} old record(s).`);
