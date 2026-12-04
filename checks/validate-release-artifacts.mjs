// Run after npm run build. Production assets must not contain authoring or experiment files.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, resolve } from "node:path";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const forbiddenFolders = new Set(["poc", "__pycache__", "art-sources", ".git", ".sdd", ".vercel", "node_modules"]);
const failures = [];
let checked = 0;
function walk(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    const rel = relative(root, path).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (forbiddenFolders.has(entry.name) || rel === "avatars/sprites/models") failures.push(rel);
      walk(path);
    } else {
      checked++;
      if (/\.(?:py|pyc|pyo|tsbuildinfo|log)$/.test(entry.name) ||
          /^avatars\/sprites-hd\/hair(?:-back)?\/[^/]+\.png$/.test(rel)) failures.push(rel);
    }
  }
}
assert(resolve(root).endsWith("dist"), "Expected the app's dist directory");
walk(root);
assert.deepEqual(failures, [], "Development or superseded assets leaked into the production build");
console.log(JSON.stringify({ verdict: "PASS", filesChecked: checked, experimentalLeaks: failures.length }));
