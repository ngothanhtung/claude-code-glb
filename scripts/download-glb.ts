/**
 * Download one or more .glb files, verify they are valid binary glTF and add them to the library
 * (Firebase Storage assets/models/<id>/<id>.glb + Firestore "models").
 *
 * Usage:
 *   npm run glb:download -- "<url>" ["<url>" ...] [--name my_model] [--force]
 *
 * Signs in as STUDIO3DR_EMAIL / STUDIO3DR_PASSWORD from .env.local.
 *
 * Always wrap URLs in quotes: signed URLs contain `&` and `~`, which the shell would otherwise split.
 * Same logic as the "Download" box in the viewer UI (src/lib/glb-assets.ts).
 */

import { signInFromEnv } from "../src/lib/firebase-auth-rest.ts";
import { downloadGlb } from "../src/lib/glb-assets.ts";
import { modelsStore } from "../src/lib/manifest-store.ts";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const args = process.argv.slice(2);
const urls: string[] = [];
let name: string | null = null;
let force = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--force") force = true;
  else if (args[i] === "--name") name = args[++i];
  else urls.push(args[i]);
}

if (urls.length === 0) {
  console.log('Usage: npm run glb:download -- "<url>" ["<url>" ...] [--name my_model] [--force]');
  process.exit(1);
}
if (name && urls.length > 1) {
  console.error("--name can only be used with a single URL");
  process.exit(1);
}

let session;
try {
  session = await signInFromEnv();
} catch (error) {
  console.error(`✗ ${(error as Error).message}`);
  process.exit(1);
}
const store = modelsStore(session.idToken);

let failed = 0;
for (const url of urls) {
  try {
    let lastLog = 0;
    const result = await downloadGlb(url, {
      name,
      force,
      idToken: session.idToken,
      store,
      onProgress: (received, total) => {
        if (!process.stdout.isTTY || Date.now() - lastLog < 200) return;
        lastLog = Date.now();
        const pct = total ? ` (${Math.floor((received / total) * 100)}%)` : "";
        process.stdout.write(`\r↓ ${mb(received)}${pct}   `);
      },
    });
    if (process.stdout.isTTY) process.stdout.write("\r\x1b[K");

    const shown = result.path;
    if (result.skipped) {
      const why = result.reason === "in-progress" ? "is already being downloaded" : "already exists";
      console.log(`• ${shown} ${why} — skipped (use --force to overwrite)`);
      continue;
    }
    const info = result.info!;
    console.log(`✓ ${shown}  ${mb(info.size)}`);
    console.log(`  generator: ${info.generator}  meshes: ${info.meshes}  animations: ${info.animations}`);
    if (info.extensions.length) console.log(`  extensions: ${info.extensions.join(", ")}`);
  } catch (error) {
    failed++;
    if (process.stdout.isTTY) process.stdout.write("\r\x1b[K");
    console.error(`✗ ${(error as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
