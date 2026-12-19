---
name: retro-game-assets
description: Generates game art sprites, tiles, icons, animation frames (palette grids or full RGB pixels) and synthesized sound effects as PNG and WAV files from a JSON asset spec using Node built-ins. Use after retro-asset-spec when creating 2D game sprites, icons, tilesets, animations, or SFX without external AI APIs. Works with the retro-asset MCP tools (generate_asset / generate_sprite / generate_sfx) or the equivalent bundled CLI scripts/retro_asset.mjs / scripts/generate_assets.mjs with Node.
---

# Retro Game Assets (Node)

Generate crisp pixel-art `.png` files and retro `.wav` sound effects locally from
an asset spec JSON using the scripts baked into this skill (zero external
dependencies, Node built-ins only; same compiled runtime as the MCP server):

- `scripts/retro_asset.mjs` — all seven MCP tool operations as CLI
  subcommands (same JSON input/output as the MCP tools).
- `scripts/generate_assets.mjs` — shortcut that generates a whole asset spec
  file or stdin payload (equivalent to `generate_asset`).

The `retro-asset-mcp` MCP server serves these instructions via `get_guide` /
`help: true`; there is no separate skill installation.

## MCP tools and CLI parity

Every MCP tool has an identical CLI subcommand. With the MCP server, pass
`help: true` to any tool to return its instructions (the relevant guide
content) instead of running it, or call `get_guide` to list/read the guides:

```bash
node <skill-base>/scripts/retro_asset.mjs <tool_name> [input.json]
```

Commands: `generate_sprite`, `generate_sfx`, `generate_asset`,
`validate_asset`, `list_conventions`, `image_to_spec`, `scale_asset`. The input is the same
JSON object the MCP tool accepts, read from an inline JSON argument, a JSON
file path, or stdin; stdout is the same JSON result. Relative paths (`imagePath`,
`outputDir`, `spec.output_dir`, `--out`) resolve against the current working
directory for the CLI (same current working directory or RETRO_ASSET_BASE_DIR for the MCP server).
The CLI runs the same validation (names, palette/pixels rules, equal row widths,
grid chars in palette, SFX ranges/options) before writing anything.

Example: `node <skill-base>/scripts/retro_asset.mjs validate_asset tool-input.json`
with `tool-input.json` containing `{"spec": <asset spec object>}`.

## Workflow

1. **Have one spec file per asset** (designed with `retro-asset-spec`, or
   converted from an existing PNG with `image_to_spec` — see
   `skills/image-to-spec/SKILL.md`). In this repo that is
   `specs/assets/<category>/<name>.json`; its top-level generator
   keys are:

   ```json
   {
     "output_dir": "public/assets/items",
     "sprites": [],
     "sfx": []
   }
   ```

   `sprites[]` holds sprite objects and `sfx[]` holds SFX objects. The file
   also has metadata keys (`name`, `category`, `priority`, `status`, `grid`,
   `frames`, `notes`, ...) which the generator safely ignores, so asset files
   can be passed straight in.

2. **Run the generator on the asset file** (from the project root, using the
   script inside this skill's base directory):

   ```bash
   node <skill-base>/scripts/generate_assets.mjs specs/assets/<category>/<name>.json
   ```

   One asset = one file = one run; it emits every payload entry in that file.
   Or pipe JSON via stdin (no file argument):

   ```bash
   node <skill-base>/scripts/generate_assets.mjs < spec.json
   ```

   Or use the `retro-asset-mcp` MCP tools instead (`generate_asset`
   with the same spec object, or `generate_sprite` / `generate_sfx` for a
   single entry), or the equivalent CLI:
   `node <skill-base>/scripts/retro_asset.mjs generate_asset <tool-input.json>`
   with `{"spec": <asset spec object>}`. Relative `output_dir` values resolve
   against the current working directory (or RETRO_ASSET_BASE_DIR) (or the current working directory
   for the CLI).

3. **Outputs:** one file per payload entry, written flat into `output_dir`
   (created if missing; defaults to `assets` when `output_dir` is absent):
   - sprite: `<output_dir>/<name>.png`
   - sfx: `<output_dir>/<name>.wav`

   In this repo `output_dir` is always `public/assets/{category}`
   (`world`, `characters`, `items`, `ui`, `hud`, `fx`, `sfx`). Never target the
   `public/assets` root. Custom/external assets (`audio-bgm`, `data`, fonts,
   parallax `bg_*`) have no payload and nothing to run.

4. **Verify** the files exist and match the expected names/dimensions, then
   update `status` in that asset's spec file (see `create-game-asset`).

## Sprite schema

```json
{
  "name": "item_coin",
  "scale": 4,
  "palette": {
    ".": "#00000000",
    "K": "#1a1c2c",
    "Y": "#ffcd75",
    "O": "#ef7d57",
    "W": "#f4f4f4"
  },
  "grid": [
    "..KKKK..",
    ".KYYYYK.",
    "KYWYYOYK",
    "KYWYYOYK",
    "KYYYYOYK",
    "KYYOOOYK",
    ".KOOOO..",
    "..KKKK.."
  ]
}
```

- `name` (required): output file base name, no extension. Use the project's
  snake_case prefix conventions (`item_`, `tile_`, `chr_`, `sfx_`, ...).
- `scale` (optional, default `4` in the MCP server/lib and bundled CLI): integer
  nearest-neighbor upscale factor; PNG is `grid width * scale` x
  `grid height * scale`. Base tiles are 32x32 logical pixels.
- `palette` + `grid`: map of single-character keys to any `#RRGGBB` or
  `#RRGGBBAA` colors (1-256 keys, no fixed retro palette); `"."` is usually
  `#00000000` only by convention. Characters not present in `palette` render
  transparent. `grid` is an array of strings, one per pixel row; every row must
  have the same length.
- `pixels` (alternative to `palette` + `grid`): array of rows of
  `#RRGGBB`/`#RRGGBBAA` color strings for lossless full-RGB/RGBA art (no palette
  limit).
- Output: 8-bit RGBA PNG. One PNG per entry - for an animation, put one sprite
  entry per frame (e.g. `vfx_slash_0`, `vfx_slash_1`, ...) in the asset's
  `sprites[]`, all with identical dimensions and anchor.

## SFX schema

```json
{
  "name": "sfx_heal",
  "wave": "triangle",
  "freq_start": 523,
  "freq_end": 1046,
  "duration": 0.18,
  "volume": 0.35
}
```

- `name` (required): output file base name, no extension (`sfx_` prefix).
- `wave`: `square`, `pulse`, `triangle`, `saw`, `sine`, or `noise` (default `square`).
- `freq_start` / `freq_end`: Hz, positive (`freq_start` required unless `layers`
  is used; `freq_end` defaults to `freq_start`); `freq_curve`: `linear`
  (default) or `exponential`.
- `duration`: seconds, `0.02-60`.
- `volume`: `0-1`.
- `sample_rate` (optional): integer `8000-96000` Hz; default `22050`.
- `channels` (optional): `1` mono (default) or `2` stereo, with `pan` `-1..1`.
- `duty`: pulse duty `0-1` for `wave: "pulse"`; `seed`: integer noise seed (default 42).
- `envelope`: optional ADSR `{ attack, decay, sustain, release }` (seconds,
  sustain level `0-1`); default is the legacy ~5 ms attack + linear decay.
- `vibrato`: `{ rate, depth }` (Hz rate, Hz deviation); `tremolo`: `{ rate, depth }` (depth `0-1`).
- `layers`: optional array (max 16) of voices, each with `wave`, `freq_start`,
  `freq_end`, `freq_curve`, `duration`, `volume`, `offset` (seconds), `pan`,
  `duty`, `envelope`, `vibrato`, `tremolo`, `seed`; mixed and clamped to `[-1, 1]`.
- Synthesis: legacy single-voice specs are byte-identical to the original
  (22050 Hz mono 16-bit PCM WAV, linear sweep, ~5 ms attack, linear decay,
  seed 42). Extended options add pulse, ADSR, modulation, stereo, higher sample
  rates/longer durations and layered mixing.
- Output: `<name>.wav`. One WAV per entry.

## Limits

- Image grids are capped at 512x512 logical pixels and 4096 px output per side;
  SFX duration is capped at 60 seconds and 16 layers per entry.
- BGM/ambience track categories, fonts, parallax images, maps, and data files
  still use `external` or `custom` pipelines in the project manifest.
- Very large pixel grids (e.g. multi-screen landscapes) are impractical to
  hand-author as JSON and are better generated with a custom script.

## Full example

Asset file `specs/assets/items/item_coin.json` (outputs
`public/assets/items/item_coin.png` at grid size x scale):

```json
{
  "name": "item_coin",
  "category": "items",
  "priority": "mvp",
  "status": "spec",
  "grid": "8x8",
  "output_dir": "public/assets/items",
  "sprites": [
    {
      "name": "item_coin",
      "scale": 4,
      "palette": {
        ".": "#00000000",
        "K": "#1a1c2c",
        "Y": "#ffcd75",
        "O": "#ef7d57",
        "W": "#f4f4f4"
      },
      "grid": [
        "..KKKK..",
        ".KYYYYK.",
        "KYWYYOYK",
        "KYWYYOYK",
        "KYYYYOYK",
        "KYYOOOYK",
        ".KOOOO..",
        "..KKKK.."
      ]
    }
  ]
}
```

Asset file `specs/assets/audio-sfx/sfx_coin_pickup.json` (outputs
`public/assets/sfx/sfx_coin_pickup.wav`):

```json
{
  "name": "sfx_coin_pickup",
  "category": "audio-sfx",
  "priority": "mvp",
  "status": "spec",
  "role": "pickup / reward",
  "output_dir": "public/assets/sfx",
  "sfx": [
    {
      "name": "sfx_coin_pickup",
      "wave": "square",
      "freq_start": 880,
      "freq_end": 1320,
      "duration": 0.14,
      "volume": 0.35
    }
  ]
}
```
