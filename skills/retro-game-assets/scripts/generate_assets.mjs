#!/usr/bin/env node
/**
 * Retro asset generator (sidecar script, baked into the retro-game-assets skill).
 *
 * Reads an asset spec JSON (file argument, or stdin) and writes every
 * payload entry flat into the spec's output_dir:
 *   node scripts/generate_assets.mjs specs/assets/<category>/<name>.json
 *   node scripts/generate_assets.mjs < spec.json
 *
 * Same validation/output as the plugin generate_asset tool (uses the compiled
 * runtime copied into ./lib by npm run build). Zero external dependencies.
 */
import fs from "node:fs";
import { generateAsset } from "./lib/generator.js";

function readInputJson() {
  const argPath = process.argv[2];
  const text = argPath ? fs.readFileSync(argPath, "utf8") : fs.readFileSync(0, "utf8");
  return JSON.parse(text);
}

try {
  const spec = readInputJson();
  const result = generateAsset(spec, { baseDir: process.cwd() });
  for (const record of result.records) {
    if (record.type === "sprite") {
      console.log(`Generated sprite: ${record.file}`);
    } else {
      console.log(`Generated sfx:    ${record.file}`);
    }
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
