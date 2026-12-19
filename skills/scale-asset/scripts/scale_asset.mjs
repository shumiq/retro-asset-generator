#!/usr/bin/env node
/**
 * Scale asset sidecar script (baked into the scale-asset skill).
 *
 * Reads a PNG image or JSON asset spec and writes a scaled asset spec JSON
 * object to stdout, or to --out <file>:
 *
 *   node scripts/scale_asset.mjs block_01_01.png --fit
 *   node scripts/scale_asset.mjs block_01_01.png --scale 1.3333 --out block_01_01.json
 *   node scripts/scale_asset.mjs specs/assets/world/block_01_01.json --scale 2 --canvas scaled
 *
 * Zero external dependencies; Node built-ins only. Same output as the
 * scale_asset plugin tool and `retro_asset.mjs scale_asset`.
 */
import fs from "node:fs";
import path from "node:path";
import { scaleAsset } from "./lib/scale.js";

function usage() {
  return [
    "Usage: node scale_asset.mjs <image.png|spec.json> [options]",
    "",
    "Scales a PNG or asset spec into a scaled asset spec JSON (prints to stdout).",
    "The canvas size stays fixed by default; content scales around the center.",
    "",
    "Options:",
    "  --scale <n>          positive scale factor (>1 larger, <1 smaller)",
    "  --fit                fit visible content to the canvas (alternative to --scale)",
    "  --canvas <mode>      fixed (default) or scaled",
    "  --name <name>        asset/sprite name override (image input)",
    "  --category <id>      world|characters|items|ui|hud|effects (image input)",
    "  --palette <mode>     full (default), extract or project (image input)",
    "  --out <file>         write spec JSON to a file instead of stdout",
    "  -h, --help           show this help",
  ].join("\n");
}

function parseArgs(argv) {
  const options = {};
  let inputPath;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      console.log(usage());
      process.exit(0);
    }
    if (arg === "--fit") {
      options.fit = true;
    } else if (
      arg === "--name" ||
      arg === "--category" ||
      arg === "--palette" ||
      arg === "--out" ||
      arg === "--canvas"
    ) {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}.`);
      options[arg.slice(2)] = value;
    } else if (arg === "--scale") {
      const value = argv[++i];
      if (value === undefined) throw new Error("Missing value for --scale.");
      options.scale = Number(value);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (inputPath === undefined) {
      inputPath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!inputPath) throw new Error(`Missing input image or spec path.\n\n${usage()}`);
  return { inputPath, options };
}

function main() {
  const { inputPath, options } = parseArgs(process.argv.slice(2));
  const { out, ...specOptions } = options;
  const resolved = path.resolve(process.cwd(), inputPath);
  const isJson = path.extname(resolved).toLowerCase() === ".json";
  const input = isJson
    ? { spec: JSON.parse(fs.readFileSync(resolved, "utf8")) }
    : { imagePath: resolved };
  const spec = scaleAsset({ ...input, ...specOptions, baseDir: process.cwd() });
  const jsonText = `${JSON.stringify(spec, null, 2)}\n`;
  if (out) {
    const outPath = path.resolve(process.cwd(), out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, jsonText);
    console.error(`Wrote spec: ${outPath}`);
  } else {
    process.stdout.write(jsonText);
  }
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
