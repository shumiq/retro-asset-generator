import fs from "node:fs";
import path from "node:path";
import { conventionsReference } from "./lib/constants.js";
import { toolInputToSfxSpec } from "./lib/audio.js";
import { generateAsset, generateSfx, generateSprite } from "./lib/generator.js";
import { imageToAssetSpec } from "./lib/image.js";
import { scaleAsset } from "./lib/scale.js";
import { loadBundledSkills } from "./lib/skills.js";
import { validateAssetSpec } from "./lib/validate.js";

export interface ToolInputSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: false;
}

export interface AssetTool {
  name: string;
  description: string;
  input: ToolInputSchema;
  execute: (input: any) => unknown;
}

/**
 * Tool definitions shared by the MCP server: the seven asset operations
 * (generate_sprite, generate_sfx, generate_asset, validate_asset,
 * list_conventions, image_to_spec, scale_asset) plus get_guide, which returns
 * the bundled skills/*\/SKILL.md instructions so MCP-only clients keep the
 * workflow and spec-design guidance.
 */
export function assetTools(skillsDir: string): AssetTool[] {
  const skills = loadBundledSkills(skillsDir);
  const guideNames = skills.map((skill) => skill.name);
  const guideNamesJson = JSON.stringify(guideNames);
  const guideByName = new Map(skills.map((skill) => [skill.name, skill]));
  const guideIndex = () => ({
    skills: skills.map((skill) => ({ name: skill.name, description: skill.description })),
    usage: "Call get_guide with skill=<name> to read a guide before designing specs or generating assets.",
  });
  const helpGuides: Record<string, string[]> = {
    generate_sprite: ["retro-game-assets"],
    generate_sfx: ["retro-game-assets"],
    generate_asset: ["create-game-asset", "retro-game-assets"],
    validate_asset: ["retro-asset-spec"],
    list_conventions: ["retro-asset-spec"],
    image_to_spec: ["image-to-spec"],
    scale_asset: ["scale-asset"],
  };
  const WORKFLOW = "Workflow: call get_guide first, create one spec file per asset at specs/assets/<category>/<name>.json, validate_asset, then generate_asset; mark the spec status done.";

  const tools: AssetTool[] = [
    {
      name: "get_guide",
      description:
        "Read the bundled asset instructions (skills): end-to-end asset workflow, spec design/conventions, generator usage, PNG-to-spec conversion and scaling. " +
        "Call this FIRST whenever asked to create, import, convert, edit or scale a game asset. Call with no argument to list available guides, or skill=<name> to read one in full. " +
        WORKFLOW,
      input: {
        type: "object",
        properties: {
          skill: {
            type: "string",
            enum: guideNames,
            description: "Guide to read; omit to list all guides.",
          },
        },
        additionalProperties: false,
      },
      execute: (input: any) => {
        if (input.skill === undefined) return guideIndex();
        const skill = skills.find((entry) => entry.name === input.skill);
        if (!skill) throw new Error(`Unknown guide "${input.skill}". Available: ${guideNamesJson}`);
        return { name: skill.name, description: skill.description, content: skill.content };
      },
    },
    {
      name: "generate_sprite",
      description:
        "Quick single-image call (see get_guide for full asset specs). Generate one PNG image from a pixel grid (nearest-neighbor upscaled). Supports arbitrary colors: either palette + grid " +
        "(1-256 single-character palette keys with any #RRGGBB/#RRGGBBAA colors, no fixed retro palette) or full-RGB pixels[] " +
        "(rows of #RRGGBB/#RRGGBBAA strings). Writes <outputDir>/<name>.png and returns its path, pixel size and byte count. " +
        "Deterministic; overwrites existing files. Rules: name is lowercase snake_case; grid is a non-empty rectangular array of strings; " +
        "scale is 1-32 (default 4). Output is 8-bit RGBA PNG.",
      input: {
        type: "object",
        properties: {
          name: { type: "string", description: 'Output file base name without extension, lowercase snake_case ASCII, e.g. "item_coin".' },
          scale: { type: "integer", minimum: 1, maximum: 32, description: "Integer nearest-neighbor upscale factor (default 4)." },
          palette: { type: "object", additionalProperties: { type: "string" }, description: "Single-character keys to any #RRGGBB or #RRGGBBAA colors (optional when pixels is used)." },
          grid: { type: "array", items: { type: "string" }, description: "Pixel rows, one string per row, all the same length (optional when pixels is used)." },
          pixels: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Full-RGB/RGBA pixel rows: array of rows of #RRGGBB/#RRGGBBAA strings. Alternative to palette + grid." },
          outputDir: { type: "string", description: "Directory to write into. Relative paths resolve against the current working directory (or RETRO_ASSET_BASE_DIR); defaults to 'assets'." },
        },
        required: ["name"],
        additionalProperties: false,
      },
      execute: (input: any) =>
        generateSprite(
          {
            name: input.name,
            scale: input.scale,
            palette: input.palette,
            grid: input.grid,
            pixels: input.pixels,
          },
          { outputDir: input.outputDir },
        ).record,
    },
    {
      name: "generate_sfx",
      description:
        "Quick single-sound call (see get_guide for full asset specs). Synthesize a sound effect as a 16-bit PCM WAV: any sample rate 8-96 kHz, mono or stereo (pan), deterministic noise with optional seed, " +
        "waves square/pulse/triangle/saw/sine/noise, linear or exponential frequency sweeps, optional ADSR envelope { attack, decay, sustain, release }, " +
        "vibrato/tremolo, pulse duty, and layered voices (layers[] with offset/duration/volume/pan) mixed and clamped. " +
        "Legacy single-voice specs keep the original 22050 Hz mono algorithm byte-for-byte (linear sweep, ~5 ms attack, linear decay). " +
        "Writes <outputDir>/<name>.wav and returns its path, format parameters, sample count and byte count; overwrites existing files. " +
        "duration 0.02-60 s; volume 0-1.",
      input: {
        type: "object",
        properties: {
          name: { type: "string", description: 'Output file base name without extension, lowercase snake_case ASCII, e.g. "sfx_coin_pickup".' },
          wave: { type: "string", enum: ["square", "pulse", "triangle", "saw", "sine", "noise"], description: 'Waveform (default "square").' },
          freqStart: { type: "number", exclusiveMinimum: 0, description: "Start frequency in Hz (required unless layers are used)." },
          freqEnd: { type: "number", exclusiveMinimum: 0, description: "End frequency in Hz; defaults to freqStart." },
          freqCurve: { type: "string", enum: ["linear", "exponential"], description: 'Sweep curve (default "linear").' },
          duty: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1, description: 'Pulse duty cycle (0-1, default 0.5) for wave "pulse".' },
          duration: { type: "number", minimum: 0.02, maximum: 60, description: "Duration in seconds (0.02-60)." },
          volume: { type: "number", minimum: 0, maximum: 1, description: "Output volume (0-1)." },
          sampleRate: { type: "integer", minimum: 8000, maximum: 96000, description: "Sample rate in Hz (8000-96000, default 22050)." },
          channels: { type: "integer", enum: [1, 2], description: "1 mono (default) or 2 stereo." },
          pan: { type: "number", minimum: -1, maximum: 1, description: "Stereo pan -1 (left) .. 1 (right), default 0." },
          seed: { type: "integer", minimum: 0, description: "Deterministic noise seed (default 42)." },
          envelope: {
            type: "object",
            properties: {
              attack: { type: "number", minimum: 0 },
              decay: { type: "number", minimum: 0 },
              sustain: { type: "number", minimum: 0, maximum: 1 },
              release: { type: "number", minimum: 0 },
            },
            additionalProperties: false,
            description: "ADSR envelope in seconds / sustain level 0-1.",
          },
          vibrato: {
            type: "object",
            properties: { rate: { type: "number", exclusiveMinimum: 0 }, depth: { type: "number", minimum: 0 } },
            required: ["rate", "depth"],
            additionalProperties: false,
            description: "Pitch vibrato: rate Hz, depth in Hz deviation.",
          },
          tremolo: {
            type: "object",
            properties: { rate: { type: "number", exclusiveMinimum: 0 }, depth: { type: "number", minimum: 0, maximum: 1 } },
            required: ["rate", "depth"],
            additionalProperties: false,
            description: "Amplitude tremolo: rate Hz, depth 0-1.",
          },
          layers: {
            type: "array",
            items: { type: "object", additionalProperties: true },
            description: "Layered voices (max 16), each with offset?, duration?, volume?, pan?, wave?, freqStart/freq_end?, freqCurve?, duty?, envelope?, vibrato?, tremolo?, seed?.",
          },
          outputDir: { type: "string", description: "Directory to write into. Relative paths resolve against the current working directory (or RETRO_ASSET_BASE_DIR); defaults to 'assets'." },
        },
        required: ["name", "duration", "volume"],
        additionalProperties: false,
      },
      execute: (input: any) =>
        generateSfx(toolInputToSfxSpec(input), { outputDir: input.outputDir }).record,
    },
    {
      name: "generate_asset",
      description:
        "Main generation step of the asset workflow (call get_guide first, save the spec at specs/assets/<category>/<name>.json, validate_asset, then this). " +
        "Generate every payload entry in an asset spec in one call: spec.sprites[] (palette+grid or full-RGB pixels) produces one PNG per frame, spec.sfx[] produces one WAV per entry, " +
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
          outputDir: { type: "string", description: "Output directory override. Relative paths resolve against the current working directory (or RETRO_ASSET_BASE_DIR)." },
        },
        required: ["spec"],
        additionalProperties: false,
      },
      execute: (input: any) => {
        const result = generateAsset(input.spec, { outputDir: input.outputDir });
        return {
          outputDir: result.outputDir,
          counts: {
            sprites: result.records.filter((r) => r.type === "sprite").length,
            sfx: result.records.filter((r) => r.type === "sfx").length,
          },
          generated: result.records,
        };
      },
    },
    {
      name: "validate_asset",
      description:
        "Run on the spec before generate_asset. Validate an asset spec object (same shape as specs/assets/<category>/<name>.json) against the conventions without writing files: metadata, category/pipeline, output_dir, sprite grid/palette/pixels/frame-name/dimension rules, SFX ranges/options, payload presence for status spec/done, and custom/external target rules. Returns { valid, summary, errors, warnings }.",
      input: {
        type: "object",
        properties: {
          spec: { type: "object", description: "Asset spec JSON object to validate.", additionalProperties: true },
        },
        required: ["spec"],
        additionalProperties: false,
      },
      execute: (input: any) => validateAssetSpec(input.spec),
    },
    {
      name: "list_conventions",
      description:
        "Reference tables for designing specs (pair with get_guide for workflow and spec-design instructions): optional Sweetie 16 palette keys/hex/roles and preset palettes, full-RGB pixels mode note, 2x grid sizes (32x32 base tiles), naming prefixes, animation layout, categories (pipeline, assets dir, output dir, naming, default grid), priorities/statuses/pipelines, sprite rules, extended SFX rules and SFX role presets, and the asset spec file format.",
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => conventionsReference(),
    },
    {
      name: "image_to_spec",
      description:
        "Use when importing or editing an existing PNG (see get_guide skill=image-to-spec). Convert an existing PNG image into an asset spec object (inverse of generate_sprite): decodes the PNG, detects uniform pixel-block scale, and returns a spec file object (metadata + output_dir + sprites[0]) that can be edited and passed to validate_asset / generate_asset. " +
        "Default palette mode 'full' preserves every RGBA pixel losslessly in pixels[] (full RGB, no palette limit); 'extract' builds an indexed palette (up to 256 colors); 'project' snaps to the optional Sweetie 16 palette. " +
        "Default grid is the image size divided by the detected scale; pass grid \"WxH\" to resample by majority color. " +
        "Name defaults to the image file base name; category defaults from the name prefix (tile_/prop_/item_/chr_/icon_/hud_/vfx_/...). Source PNG must be non-interlaced, 8-bit (or 1/2/4-bit grayscale/indexed).",
      input: {
        type: "object",
        properties: {
          imagePath: { type: "string", description: "Path to source PNG. Relative paths resolve against the current working directory (or RETRO_ASSET_BASE_DIR)." },
          name: { type: "string", description: 'Asset/sprite name (lowercase snake_case); defaults to the image file base name, e.g. "tile_027".' },
          category: { type: "string", enum: ["world", "characters", "items", "ui", "hud", "effects"], description: "Asset category; inferred from the name prefix when omitted (e.g. tile_ -> world, item_ -> items)." },
          grid: { type: "string", description: 'Target logical grid "WxH" (e.g. "32x32"). Defaults to the image size divided by the detected uniform scale (or scale option).' },
          scale: { type: "integer", minimum: 1, maximum: 32, description: "Output upscale factor; defaults to the detected uniform block scale (or a uniform grid ratio), so the regenerated PNG matches the source dimensions." },
          palette: { type: "string", enum: ["full", "extract", "project"], description: '"full" (default) keeps every exact RGBA pixel (pixels[]); "extract" builds an indexed palette (up to 256 colors); "project" snaps to Sweetie 16.' },
        },
        required: ["imagePath"],
        additionalProperties: false,
      },
      execute: (input: any) =>
        imageToAssetSpec({
          imagePath: input.imagePath,
          name: input.name,
          category: input.category,
          grid: input.grid,
          scale: input.scale,
          palette: input.palette,
        }),
    },
    {
      name: "scale_asset",
      description:
        "Use when resizing an existing PNG or spec (see get_guide skill=scale-asset). Scale an image (PNG) or asset spec up/down and return a new asset spec ready for validate_asset / generate_asset. " +
        "Default canvas is fixed: the logical canvas size (e.g. 32x32) stays unchanged, content scales around the center with nearest-neighbor sampling, and overflow is clipped to transparent. " +
        "Use canvas: \"scaled\" to also scale the canvas dimensions. Provide scale (positive factor, e.g. 1.3333) or fit: true (scales the visible content bounding box to fit the canvas). " +
        "Input is either imagePath (converted via image_to_spec, default full RGB) or spec (asset spec object or single sprite entry). Palette sprites keep palette+grid; full-RGB sprites keep pixels[]; writes nothing.",
      input: {
        type: "object",
        properties: {
          imagePath: { type: "string", description: "Path to source PNG (alternative to spec). Relative paths resolve against the current working directory (or RETRO_ASSET_BASE_DIR)." },
          spec: { type: "object", description: "Asset spec object or single sprite entry to scale (alternative to imagePath).", additionalProperties: true },
          scale: { type: "number", exclusiveMinimum: 0, description: "Positive scale factor (>1 larger, <1 smaller), e.g. 1.3333. Mutually exclusive with fit." },
          fit: { type: "boolean", description: "Auto-scale visible content to fit the canvas (mutually exclusive with scale)." },
          canvas: { type: "string", enum: ["fixed", "scaled"], description: 'Default "fixed" keeps original canvas dimensions; "scaled" also scales the canvas.' },
          name: { type: "string", description: "Asset/sprite name override when imagePath is used." },
          category: { type: "string", enum: ["world", "characters", "items", "ui", "hud", "effects"], description: "Asset category when imagePath is used; inferred from name prefix when omitted." },
          palette: { type: "string", enum: ["full", "extract", "project"], description: 'Palette mode when imagePath is used (default "full", lossless pixels[]).' },
        },
        additionalProperties: false,
      },
      execute: (input: any) =>
        scaleAsset({
          imagePath: input.imagePath,
          spec: input.spec,
          scale: input.scale,
          fit: input.fit,
          canvas: input.canvas,
          name: input.name,
          category: input.category,
          palette: input.palette,
        }),
    },
  ];

  // Every tool accepts help: true, returning its bundled instructions instead of running.
  return tools.map((tool) => ({
    ...tool,
    description: `${tool.description} Pass help: true to get instructions for this tool.`,
    input: {
      ...tool.input,
      properties: {
        ...tool.input.properties,
        help: {
          type: "boolean",
          description: "If true, return this tool's instructions (relevant get_guide content) instead of running the tool.",
        },
      },
    },
    execute: (input: any) => {
      if (input?.help !== true) return tool.execute(input ?? {});
      if (tool.name === "get_guide") return guideIndex();
      return {
        tool: tool.name,
        description: tool.description,
        guides: (helpGuides[tool.name] ?? []).map((name) => {
          const skill = guideByName.get(name);
          if (!skill) throw new Error(`Missing bundled guide "${name}"`);
          return { name: skill.name, description: skill.description, content: skill.content };
        }),
      };
    },
  }));
}
