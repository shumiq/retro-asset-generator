#!/usr/bin/env node
// Copies the compiled zero-dependency lib into the skill so `npx skills add`
// ships the same runtime as the plugin without an npm install. Run by build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "dist", "lib");
const destDirs = [
  path.join(root, "skills", "retro-game-assets", "scripts", "lib"),
  path.join(root, "skills", "scale-asset", "scripts", "lib"),
];

if (!fs.existsSync(srcDir)) {
  console.error(`Missing ${srcDir}; run tsc before syncing the skill runtime.`);
  process.exit(1);
}

for (const destDir of destDirs) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir)) {
    if (!entry.endsWith(".js")) continue;
    fs.copyFileSync(path.join(srcDir, entry), path.join(destDir, entry));
  }
}
