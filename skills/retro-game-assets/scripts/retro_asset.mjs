#!/usr/bin/env node
/**
 * Retro asset CLI (sidecar script baked into the retro-game-assets skill).
 *
 * Exposes the same seven operations as the retro-asset OpenCode plugin tools,
 * with the same JSON input/output shapes, so skill-only installs have full
 * parity with plugin installs:
 *
 *   node scripts/retro_asset.mjs generate_sprite [input.json]
 *   node scripts/retro_asset.mjs generate_sfx [input.json]
 *   node scripts/retro_asset.mjs generate_asset [input.json]
 *   node scripts/retro_asset.mjs validate_asset [input.json]
 *   node scripts/retro_asset.mjs list_conventions
 *   node scripts/retro_asset.mjs image_to_spec [input.json]
 *   node scripts/retro_asset.mjs scale_asset [input.json]
 *
 * Input JSON comes from [input.json] (or inline JSON, or stdin when omitted);
 * relative paths resolve against the current working directory. Zero external
 * dependencies: imports the compiled runtime copied into ./lib by npm run build.
 */
import fs from "node:fs";
import path from "node:path";
import { toolInputToSfxSpec } from "./lib/audio.js";
import { conventionsReference } from "./lib/constants.js";
import { generateAsset, generateSfx, generateSprite } from "./lib/generator.js";
import { imageToAssetSpec } from "./lib/image.js";
import { scaleAsset } from "./lib/scale.js";
import { validateAssetSpec } from "./lib/validate.js";

function usage() {
  return [
    "Usage: node retro_asset.mjs <command> [input.json]",
    "",
    "Commands (same input/output JSON as the retro-asset plugin tools):",
    "  generate_sprite   { name, scale?, palette?, grid?, pixels?, outputDir? }",
    "  generate_sfx      { name, wave?, freqStart?, freqEnd?, freqCurve?, duty?, duration, volume, sampleRate?, channels?, pan?, seed?, envelope?, vibrato?, tremolo?, layers?, outputDir? }",
    "  generate_asset    { spec, outputDir? }",
    "  validate_asset    { spec }",
    "  list_conventions  (no input)",
    "  image_to_spec     { imagePath, name?, category?, grid?, scale?, palette? }",
    "  scale_asset       { imagePath? | spec?, scale? | fit?, canvas?, name?, category?, palette? }",
    "",
    "Input JSON is read from [input.json], inline JSON, or stdin. Relative",
    "paths resolve against the current working directory.",
  ].join("\n");
}

function readInput(arg) {
  if (arg === undefined || arg === "-") {
    const text = fs.readFileSync(0, "utf8");
    return text.trim() === "" ? {} : JSON.parse(text);
  }
  if (arg.trim().startsWith("{")) return JSON.parse(arg);
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), arg), "utf8"));
}

function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command || command === "-h" || command === "--help") {
    console.log(usage());
    return;
  }

  const baseDir = process.cwd();
  const handlers = {
    generate_sprite(input) {
      return generateSprite(
        {
          name: input.name,
          scale: input.scale,
          palette: input.palette,
          grid: input.grid,
          pixels: input.pixels,
        },
        { outputDir: input.outputDir, baseDir },
      ).record;
    },
    generate_sfx(input) {
      return generateSfx(toolInputToSfxSpec(input), { outputDir: input.outputDir, baseDir }).record;
    },
    generate_asset(input) {
      const result = generateAsset(input.spec, { outputDir: input.outputDir, baseDir });
      return {
        outputDir: result.outputDir,
        counts: {
          sprites: result.records.filter((r) => r.type === "sprite").length,
          sfx: result.records.filter((r) => r.type === "sfx").length,
        },
        generated: result.records,
      };
    },
    validate_asset(input) {
      return validateAssetSpec(input.spec);
    },
    list_conventions() {
      return conventionsReference();
    },
    image_to_spec(input) {
      return imageToAssetSpec({
        imagePath: input.imagePath,
        name: input.name,
        category: input.category,
        grid: input.grid,
        scale: input.scale,
        palette: input.palette,
        baseDir,
      });
    },
    scale_asset(input) {
      return scaleAsset({
        imagePath: input.imagePath,
        spec: input.spec,
        scale: input.scale,
        fit: input.fit,
        canvas: input.canvas,
        name: input.name,
        category: input.category,
        palette: input.palette,
        baseDir,
      });
    },
  };

  const handler = handlers[command];
  if (!handler) {
    console.error(`Unknown command "${command}".\n\n${usage()}`);
    process.exit(1);
  }

  const input = command === "list_conventions" ? {} : readInput(argv[1]);
  const result = handler(input);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
