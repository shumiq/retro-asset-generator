import path from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { conventionsReference } from "./lib/constants.js";
import { generateAsset, generateSfx, generateSprite } from "./lib/generator.js";
import { imageToAssetSpec } from "./lib/image.js";
import { loadBundledSkills } from "./lib/skills.js";
import { validateAssetSpec } from "./lib/validate.js";

const json = (value: unknown) => ({ content: JSON.stringify(value) });

/**
 * OpenCode server plugin: registers the retro asset tools
 * (generate_sprite, generate_sfx, generate_asset, validate_asset,
 * list_conventions, image_to_spec). Generation runs in-process against the same lib used
 * by the sidecar script (scripts/generate_assets.mjs).
 */
export default Plugin.define({
  id: "retro-asset",
  async setup(ctx) {
    const base = ctx.location.directory;

    // Same skills as `npx skills add`, for plugin-only installs.
    const skillsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills");
    const bundledSkills = loadBundledSkills(skillsDir);
    if (bundledSkills.length > 0) {
      await ctx.skill.transform((editor) => {
        const existingIds = new Set<string>(editor.list().map((skill) => skill.id as string));
        const existingNames = new Set<string>(editor.list().map((skill) => skill.name as string));
        for (const skill of bundledSkills) {
          if (existingIds.has(skill.id) || existingNames.has(skill.name)) continue;
          editor.add(skill as Parameters<typeof editor.add>[0]);
        }
      });
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "generate_sprite",
        description:
          "Generate one retro pixel-art PNG sprite from a palette grid (nearest-neighbor upscaled). " +
          "Writes <outputDir>/<name>.png and returns its path, pixel size and byte count. Deterministic; overwrites existing files. " +
          "Rules: name is lowercase snake_case; grid is a non-empty rectangular array of strings; palette has 4-12 single-character keys with #RRGGBB/#RRGGBBAA colors; " +
          "every non-'.' grid character must exist in the palette; scale is 1-32 (default 4). Output is 8-bit RGBA PNG.",
        input: {
          type: "object",
          properties: {
            name: { type: "string", description: 'Output file base name without extension, lowercase snake_case ASCII, e.g. "item_coin".' },
            scale: { type: "integer", minimum: 1, maximum: 32, description: "Integer nearest-neighbor upscale factor (default 4)." },
            palette: { type: "object", additionalProperties: { type: "string" }, description: "Single-character keys to #RRGGBB or #RRGGBBAA colors." },
            grid: { type: "array", items: { type: "string" }, description: "Pixel rows, one string per row, all the same length." },
            outputDir: { type: "string", description: "Directory to write into. Relative paths resolve against the plugin's location directory; defaults to 'assets'." },
          },
          required: ["name", "palette", "grid"],
          additionalProperties: false,
        },
        execute: async (input: any) =>
          json(
            generateSprite(
              { name: input.name, scale: input.scale, palette: input.palette, grid: input.grid },
              { outputDir: input.outputDir, baseDir: base },
            ).record,
          ),
      });

      editor.add({
        name: "generate_sfx",
        description:
          "Synthesize one retro/chiptune-style sound effect as a WAV file: linear frequency sweep, ~5 ms linear attack, linear decay to silence, deterministic noise (fixed seed). " +
          "Writes <outputDir>/<name>.wav and returns its path, format parameters, sample count and byte count; overwrites existing files. " +
          "Output is 22050 Hz mono 16-bit PCM WAV. wave is one of square/triangle/saw/sine/noise (default square); freqStart/freqEnd are positive Hz (freqEnd defaults to freqStart); duration 0.02-2.0 s; volume 0.1-0.6.",
        input: {
          type: "object",
          properties: {
            name: { type: "string", description: 'Output file base name without extension, lowercase snake_case ASCII, e.g. "sfx_coin_pickup".' },
            wave: { type: "string", enum: ["square", "triangle", "saw", "sine", "noise"], description: 'Waveform (default "square").' },
            freqStart: { type: "number", exclusiveMinimum: 0, description: "Start frequency in Hz (linear sweep)." },
            freqEnd: { type: "number", exclusiveMinimum: 0, description: "End frequency in Hz; defaults to freqStart." },
            duration: { type: "number", minimum: 0.02, maximum: 2.0, description: "Duration in seconds (0.02-2.0)." },
            volume: { type: "number", minimum: 0.1, maximum: 0.6, description: "Output volume (0.1-0.6)." },
            outputDir: { type: "string", description: "Directory to write into. Relative paths resolve against the plugin's location directory; defaults to 'assets'." },
          },
          required: ["name", "freqStart", "duration", "volume"],
          additionalProperties: false,
        },
        execute: async (input: any) =>
          json(
            generateSfx(
              {
                name: input.name,
                wave: input.wave,
                freq_start: input.freqStart,
                freq_end: input.freqEnd,
                duration: input.duration,
                volume: input.volume,
              },
              { outputDir: input.outputDir, baseDir: base },
            ).record,
          ),
      });

      editor.add({
        name: "generate_asset",
        description:
          "Generate every payload entry in a retro asset spec in one call: spec.sprites[] produces one PNG per frame, spec.sfx[] produces one WAV per entry, " +
          "all written flat into the output directory (outputDir -> spec.output_dir -> 'assets'). Spec shape matches asset spec files (output_dir, sprites[], sfx[]; metadata keys are accepted and ignored). " +
          "All entries are validated before any file is written. Existing files are overwritten.",
        input: {
          type: "object",
          properties: {
            spec: {
              type: "object",
              description: "Asset spec payload (output_dir, sprites[], sfx[]; extra metadata keys are accepted and ignored).",
              additionalProperties: true,
            },
            outputDir: { type: "string", description: "Output directory override. Relative paths resolve against the plugin's location directory." },
          },
          required: ["spec"],
          additionalProperties: false,
        },
        execute: async (input: any) => {
          const result = generateAsset(input.spec, { outputDir: input.outputDir, baseDir: base });
          return json({
            outputDir: result.outputDir,
            counts: {
              sprites: result.records.filter((r) => r.type === "sprite").length,
              sfx: result.records.filter((r) => r.type === "sfx").length,
            },
            generated: result.records,
          });
        },
      });

      editor.add({
        name: "validate_asset",
        description:
          "Validate a retro asset spec object (same shape as specs/assets/<category>/<name>.json) against the conventions without writing files: metadata, category/pipeline, output_dir, sprite grid/palette/frame-name/dimension rules, SFX ranges, payload presence for status spec/done, and custom/external target rules. Returns { valid, summary, errors, warnings }.",
        input: {
          type: "object",
          properties: {
            spec: { type: "object", description: "Asset spec JSON object to validate.", additionalProperties: true },
          },
          required: ["spec"],
          additionalProperties: false,
        },
        execute: async (input: any) => json(validateAssetSpec(input.spec)),
      });

      editor.add({
        name: "list_conventions",
        description:
          "Reference tables for designing specs: Sweetie 16 palette keys/hex/roles, preset alternative palettes, grid sizes, naming prefixes, animation layout, categories (pipeline, assets dir, output dir, naming, default grid), priorities/statuses/pipelines, sprite rules, SFX rules and SFX role presets, and the asset spec file format.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        execute: async () => json(conventionsReference()),
      });

      editor.add({
        name: "image_to_spec",
        description:
          "Convert an existing PNG image into a retro asset spec object (inverse of generate_sprite): decodes the PNG, detects uniform pixel-block scale, maps colors to a 4-12 key palette, and returns a spec file object (metadata + output_dir + sprites[0]) that can be edited and passed to validate_asset / generate_asset. " +
          "Default palette mode 'extract' preserves up to 12 exact source colors; 'project' snaps to the Sweetie 16 palette. Default grid is the image size divided by the detected scale; pass grid \"WxH\" to resample by majority color. " +
          "Name defaults to the image file base name; category defaults from the name prefix (tile_/prop_/item_/chr_/icon_/hud_/vfx_/...). Source PNG must be non-interlaced, 8-bit (or 1/2/4-bit grayscale/indexed).",
        input: {
          type: "object",
          properties: {
            imagePath: { type: "string", description: "Path to source PNG. Relative paths resolve against the plugin's location directory." },
            name: { type: "string", description: 'Asset/sprite name (lowercase snake_case); defaults to the image file base name, e.g. "tile_027".' },
            category: { type: "string", enum: ["world", "characters", "items", "ui", "hud", "effects"], description: "Asset category; inferred from the name prefix when omitted (e.g. tile_ -> world, item_ -> items)." },
            grid: { type: "string", description: 'Target logical grid "WxH" (e.g. "16x16"). Defaults to the image size divided by the detected uniform scale (or scale option).' },
            scale: { type: "integer", minimum: 1, maximum: 32, description: "Output upscale factor; defaults to the detected uniform block scale (or a uniform grid ratio), so the regenerated PNG matches the source dimensions." },
            palette: { type: "string", enum: ["extract", "project"], description: '"extract" (default) keeps up to 12 exact colors; "project" snaps to the Sweetie 16 palette.' },
          },
          required: ["imagePath"],
          additionalProperties: false,
        },
        execute: async (input: any) =>
          json(
            imageToAssetSpec({
              imagePath: input.imagePath,
              name: input.name,
              category: input.category,
              grid: input.grid,
              scale: input.scale,
              palette: input.palette,
              baseDir: base,
            }),
          ),
      });
    });
  },
});
