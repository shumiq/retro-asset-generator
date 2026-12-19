# retro-asset-mcp

MCP server and skill set for generating game assets: **PNG sprites** from palette grids or full-RGB pixel matrices and **WAV sound effects** from extended synth parameters. Node-only (`>= 18`), deterministic, zero external APIs or accounts.

## Intent

Create game assets — **images and audio** — purely with an LLM. There is no image-generation model, no audio model, and no external API: the LLM designs the asset (pixel grids, palettes, synth parameters) and the local generator renders it deterministically. The same spec always produces byte-identical PNG/WAV files, so the LLM can iterate by editing specs, not by re-rolling a model.

Three parts, one repo:

- **MCP server** (`src/mcp.ts` + `src/tools.ts`) — stdio MCP server registering eight tools: `generate_sprite`, `generate_sfx`, `generate_asset`, `validate_asset`, `list_conventions`, `image_to_spec`, `scale_asset`, and `get_guide`. `get_guide` serves the bundled `skills/*/SKILL.md` instructions (workflow, spec design, conversion, scaling) so MCP-only clients keep the skill guidance; every tool also accepts `help: true` to return its relevant guide(s) instead of running. Server-level `instructions` carry the short workflow.
- **Bundled guides** (`skills/`) — `create-game-asset`, `retro-asset-spec`, `retro-game-assets`, `image-to-spec`, `scale-asset`: end-to-end workflow, spec design, generator docs, PNG-to-spec conversion, and image/spec scaling. Served over MCP by `get_guide` / `help: true`; not installed as host skills.
- **Bundled scripts** (`skills/retro-game-assets/scripts/retro_asset.mjs`, `generate_assets.mjs`, `skills/image-to-spec/scripts/image_to_spec.mjs`, `skills/scale-asset/scripts/scale_asset.mjs`) — zero-dependency Node CLIs referenced by the guides. `retro_asset.mjs` exposes **all seven asset tool operations** with the same JSON input/output shapes; `generate_assets.mjs`, `image_to_spec.mjs` and `scale_asset.mjs` are convenience shortcuts for whole-spec generation, PNG conversion and scaling.

The MCP server and bundled scripts share the same compiled library (`src/lib/` copied into `skills/retro-game-assets/scripts/lib/` and `skills/scale-asset/scripts/lib/` by `npm run build`). Output is byte-identical to the source `generate_assets.mjs` (verified on 31 sample files).

## Install

### As an MCP server (stdio)

Published on npm as `retro-asset-mcp`. Add it to any MCP client:

```jsonc
{
  "mcpServers": {
    "retro-asset": {
      "command": "npx",
      "args": ["-y", "retro-asset-mcp"]
    }
  }
}
```

For local development, run `npm install` once (so `prepare` builds `dist/`) and point `command` at `node`, `args` at `["<repo>/dist/mcp.js"]`. Relative paths (`outputDir`, `imagePath`, `spec.output_dir`) resolve against the server process's current working directory (usually the workspace root) or `RETRO_ASSET_BASE_DIR` when set; `RETRO_ASSET_OUTPUT_DIR` overrides the default `assets` output dir.

Agents without skill support: call `get_guide` first (or pass `help: true` to any tool) to read the workflow and spec design instructions; call `list_conventions` for the reference tables. No skill installation is needed — the guides are served by the MCP server.

## Output & determinism

| Tool | What it does |
| --- | --- |
| `get_guide` | Read the bundled skill instructions. No argument → list all guides; `skill: "<name>"` → return that guide (`create-game-asset`, `retro-asset-spec`, `retro-game-assets`, `image-to-spec`, `scale-asset`). Call first for the asset workflow and spec design rules. |
| `generate_sprite` | Generate one PNG from either `palette` + `grid` (any hex colors, 1-256 keys) or full-RGB `pixels` (rows of `#RRGGBB`/`#RRGGBBAA` strings), nearest-neighbor upscaled by `scale` (1-32, default 4). Writes `<outputDir>/<name>.png` and returns path, grid size, pixel size, scale and bytes. |
| `generate_sfx` | Synthesize a 16-bit PCM WAV: any sample rate 8-96 kHz, mono/stereo, waves `square`/`pulse`/`triangle`/`saw`/`sine`/`noise`, linear or exponential sweeps, optional ADSR envelope, vibrato, tremolo, pulse duty, seeded noise and layered voices. Legacy single-voice specs keep the original 22050 Hz mono algorithm byte-for-byte. Writes `<outputDir>/<name>.wav` and returns path, format parameters, sample count and bytes. |
| `generate_asset` | Generate a whole asset spec in one call: `spec.sprites[]` → one PNG per frame, `spec.sfx[]` → one WAV per entry, written flat into `outputDir` → `spec.output_dir` → `assets`. Spec keys match asset spec files (`output_dir`, `sprites[]`, `sfx[]`; metadata keys accepted and ignored). All entries are validated before any file is written. |
| `validate_asset` | Validate a spec object against the conventions without writing files: metadata, category/pipeline, `output_dir`, sprite grid/palette/pixels/frame-name/dimension rules, SFX ranges/options, payload presence for `status: "spec"`/`"done"`, and custom/external `target` rules. Returns `{ valid, summary, errors, warnings }`. |
| `list_conventions` | Reference tables: optional Sweetie 16 palette keys/hex/roles, preset palettes, sprite rules (including full-RGB pixels), grid sizes (2x dimensions: 32x32 base tiles), naming prefixes, animation layout, categories (pipeline, assets dir, output dir, naming, default grid), priorities/statuses/pipelines, extended SFX rules and SFX role presets, and the asset spec file format. |
| `image_to_spec` | Convert an existing PNG image into a complete asset spec object (the inverse of `generate_sprite`): decodes the PNG (non-interlaced, 8-bit or 1/2/4-bit grayscale/indexed), detects uniform block scale, and returns `{ name, category, priority, status, grid, output_dir, sprites: [{ name, scale, ... }] }` ready to edit, validate and generate. `palette: "full"` (default) preserves every RGBA pixel losslessly as `pixels[]`; `"extract"` builds an indexed palette (up to 256 colors); `"project"` snaps to the optional Sweetie 16 palette. Default grid is the image size divided by the detected scale; pass `grid: "WxH"` to resample by majority color. Writes nothing. Also available as the zero-dependency sidecar script `skills/image-to-spec/scripts/image_to_spec.mjs`. |
| `scale_asset` | Scale an image (PNG) or asset spec up/down into a new spec ready for `validate_asset`/`generate_asset`. Default **`canvas: "fixed"` keeps the original logical canvas size** (e.g. 32x32 stays 32x32); content scales nearest-neighbor around the center and clips overflow. `canvas: "scaled"` also scales the canvas. Provide `scale` (positive factor) or `fit: true` (fit visible content bounding box to the canvas). Input is `imagePath` (converted via full-RGB `image_to_spec`) or `spec` (asset spec or sprite entry). Palette+grid sprites stay palette+grid; `pixels[]` sprites stay `pixels[]`. Writes nothing. Also available as `skills/scale-asset/scripts/scale_asset.mjs`. |

**Help on every tool:** every tool's input schema accepts `help: true`; the call then returns `{ tool, description, guides: [{ name, description, content }] }` (the relevant bundled skill(s)) instead of running, so an agent can learn any tool without a skill mechanism. `get_guide` with `help: true` returns the guide index. Tool descriptions also state when to call each tool and the workflow order.

Relative `outputDir` / `imagePath` values resolve against the server process's current working directory (or `RETRO_ASSET_BASE_DIR`); the sidecar scripts resolve against their current working directory.

**Bundled CLI (optional):** `node skills/retro-game-assets/scripts/retro_asset.mjs <tool_name> [input.json]` runs any of the seven asset tools from shell using the same input object and returning the same JSON result (input from inline JSON, file, or stdin), on the runtime copied into `skills/retro-game-assets/scripts/lib/` by `npm run build`.

## Output & determinism

- **Sprites:** 8-bit RGBA PNG (zlib deflate level 9, filter 0, own CRC32 so Node >= 18 works). Default `scale` is **4** (PNG size = grid × scale) in the server/lib and in the bundled sidecar runtime. Any colors are allowed: palette sprites accept 1-256 `#RRGGBB`/`#RRGGBBAA` colors and `pixels` sprites take full-RGB/RGBA color strings per pixel.
- **SFX:** WAV PCM 16-bit, default 22050 Hz mono; configurable sample rate (8-96 kHz), stereo/pan, ADSR envelopes, vibrato/tremolo, pulse duty, linear/exponential sweeps, seeded noise and layered voices (max 16). Legacy specs (no new options) stay byte-identical: linear frequency sweep, ~5 ms linear attack, linear decay to zero, noise seed 42. Duration 0.02-60 s, volume 0-1.
- Same input spec produces **byte-identical** PNG/WAV output. Files are written flat into the output directory; existing files with the same name are overwritten.
- Names must be lowercase snake_case ASCII and become file names (`<name>.png` / `<name>.wav`); names like `../evil` are rejected.

## Conventions at a glance

- **Palette:** optional. Sweetie 16 + transparent `.` is available as a preset (see `specs/conventions.json`), but any colors or full RGB pixels are supported.
- **Sprite rules:** rectangular grid (all rows same length) with 1-256 single-character palette keys and `#RRGGBB`/`#RRGGBBAA` colors, every non-`.` grid char must exist in the palette; or `pixels` rows of `#RRGGBB`/`#RRGGBBAA` strings for lossless full RGB/RGBA. Outline `K` is optional.
- **Grids:** 32x32 base tiles/items/icons/small props, 32x48 characters (feet anchored bottom-center), 64x64 large props/portraits/bosses/VFX, 96x64 UI panels, 16x16 cursors/pips/particles/emotes, 32x16 HUD bars.
- **Animation:** one spec, one `sprites[]` entry per frame. `frames` is either `{ pattern, count, dirs? }` or `{ patterns: ["<base>_idle_<frame> (2)", ...] }`. Directions: `down, left, right, up`; 3 walk frames per direction (0 neutral, 1 left step, 2 right step).
- **Categories (spec layout):** `world` → `public/assets/world`, `characters` → `public/assets/characters`, `items` → `public/assets/items`, `ui` → `public/assets/ui`, `hud` → `public/assets/hud`, `effects` → `public/assets/fx` (sprites); `audio-sfx` → `public/assets/sfx` (sfx); `audio-bgm` → `public/assets/bgm` (external); `data` → `public/data` (custom).
- **Not generated:** BGM/ambience tracks, bitmap fonts, parallax `bg_*`, title logos, engine transitions, maps and data tables. In specs these are custom/external assets with `target` and no payload.

## Development

```sh
npm install
npm run build      # tsc -> dist/ (MCP entry + lib)
npm run typecheck  # tsc --noEmit
npm test           # build + unit tests (offline, includes stdio MCP client test)
```

## Publishing

```sh
npm publish        # prepare builds dist/ first; requires npm login
```

Bump `version` in `package.json` before publishing a new release.

## Notes & attribution

- Sprite PNG encoder and SFX synthesizer are direct ports of a companion retro asset pipeline's `generate_assets.mjs`; conventions/categories come from the source `specs/conventions.json` and `specs/manifest.json`, and the skills condense its `create-game-asset`, `retro-asset-spec` and `retro-game-assets` skills.
- Compared to the original script, the MCP server/lib and bundled sidecar runtime validate names/palette rules/SFX ranges before writing, and default `scale` is 4 per the pipeline convention.
- `skills/retro-game-assets/scripts/lib/` and `skills/scale-asset/scripts/lib/` are compiled copies of `dist/lib/` generated by `scripts/sync-skill-runtime.mjs` during `npm run build`; don't edit them by hand (unit test verifies they match `dist/lib`). `skills/image-to-spec/scripts/image_to_spec.mjs` is a standalone port of `src/lib/image.ts` (unit test checks parity with the MCP tool).
- Node >= 18, ESM TypeScript (strict, NodeNext). Dependencies: `@modelcontextprotocol/sdk` (MCP SDK).

## License

MIT — see [LICENSE](LICENSE).
