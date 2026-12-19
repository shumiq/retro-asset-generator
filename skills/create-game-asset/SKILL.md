---
name: create-game-asset
description: "End-to-end workflow for creating one or more 2D RPG game assets (sprites, tiles, props, icons, UI, VFX, sound effects). Use when asked to create/add/make any game asset (e.g. \"I want a new ...\"): plan its category, create one new JSON spec file per asset under specs/assets/{category}/ with retro-asset-spec, then generate the actual PNG/WAV into public/assets/{category}/ with the retro-asset MCP tools (generate_asset) or the equivalent CLI scripts/retro_asset.mjs / scripts/generate_assets.mjs."
---

# Create Game Asset

When the user asks for a new asset ("I want a ..."), this skill:

1. plans what will be created and in which category,
2. creates **one new JSON spec file per asset** at `specs/assets/{category}/<name>.json`,
3. generates the actual asset into `public/assets/{category}/...` (MCP tools
   or `node ../retro-game-assets/scripts/generate_assets.mjs`),
4. verifies the files and marks that asset's spec `done`.

Shared rules: `specs/conventions.json`. Category registry: `specs/manifest.json`
(`categories[]`). Helper skills in `skills/`: `retro-asset-spec` (spec design),
`retro-game-assets` (generator), `image-to-spec` (convert an existing PNG
into an editable spec), and `scale-asset` (scale an image or spec up/down,
fixed canvas by default).

## Workflow

### 1. Plan first - what, which category, where it goes

Do this **before** writing any spec or running the generator.

Read `specs/manifest.json` `categories[]` and `specs/conventions.json`.

| Category | New asset spec file | Output dir | Generator? |
| --- | --- | --- | --- |
| `world` | `specs/assets/world/<name>.json` | `public/assets/world` | yes (`sprites`) |
| `characters` | `specs/assets/characters/<name>.json` | `public/assets/characters` | yes (`sprites`) |
| `items` | `specs/assets/items/<name>.json` | `public/assets/items` | yes (`sprites`) |
| `ui` | `specs/assets/ui/<name>.json` | `public/assets/ui` | yes (`sprites`) |
| `hud` | `specs/assets/hud/<name>.json` | `public/assets/hud` | yes (`sprites`) |
| `effects` | `specs/assets/effects/<name>.json` | `public/assets/fx` | yes (`sprites`) |
| `audio-sfx` | `specs/assets/audio-sfx/<name>.json` | `public/assets/sfx` | yes (`sfx`) |
| `audio-bgm` | `specs/assets/audio-bgm/<name>.json` | `public/assets/bgm` | no - external |
| `data` | `specs/assets/data/<name>.json` | `public/data` | no - custom |

For each requested asset decide:

- **Category** (pick by asset type):
  - tile, prop, overlay -> `world`; parallax layer `bg_*` -> `world` (custom pipeline)
  - player, NPC, enemy, boss, portrait, emote -> `characters`
  - item icon (potion, weapon, armor, key, currency, quest item) -> `items`
  - skill/status icon, UI panel/button/cursor/slot, dialogue box, title logo, world marker, font -> `ui`
  - health pip, HP/MP/XP bar, gameplay HUD widget -> `hud`
  - VFX, particle -> `effects`; screen transition -> `effects` (custom/engine)
  - sound effect -> `audio-sfx`
  - music or ambience -> `audio-bgm` (external)
  - map, stat table, dialogue, config -> `data` (custom)
- **Canonical name**: a prefix from `specs/conventions.json` (`tile_`, `prop_`,
  `chr_`, `npc_`, `enemy_`, `boss_`, `item_`, `icon_`, `ui_`, `marker_`, `vfx_`,
  `particle_`, `sfx_`, ...) + a descriptive `snake_case` subject. An animated
  set is one asset (one file) whose frames are named `<base>_<dir>_<frame>` or
  `<base>_<frame>`.
- **Whether the file exists**: check
  `specs/assets/<category>/<name>.json`. If it exists (e.g. a `planned`
  backlog asset), this is an update of that asset - edit it in place. If not,
  it is a new asset - create a new file and bump the category's `asset_count`
  in `specs/manifest.json`.
- **Grid, scale, palette keys** from `specs/conventions.json` (base tile is
  32x32 logical pixels; default `scale: 4`, or `1` for native-resolution output;
  any palette colors or full-RGB `pixels` allowed).
- **Pipeline**: `retro-generator`, or `custom` / `external`.

Check the pipeline: if the asset belongs to an `external` / `custom` category
(`audio-bgm`, `data`) or is a `custom` item (fonts, parallax `bg_*`, title
logo, engine transitions), do **not** fake it with the pixel generator. Create
only its spec file with metadata + `target` (no payload), and tell the user it
needs external/custom production.

Present a short plan (asset -> category -> spec file -> output path), then
proceed. Only ask a question if the category or asset scope is genuinely
ambiguous.

### 2. Create one spec file per asset with `retro-asset-spec`

Follow `skills/retro-asset-spec/SKILL.md` (read it with `get_guide` or
`help: true`); `specs/conventions.json` is the source of truth for palette, grids,
naming, scale, and animation layout.

Already have a PNG (pixel-art tile, sprite, icon, prop) instead of hand-drawing
a grid? Convert it first with the `image_to_spec` MCP tool (see
`skills/image-to-spec/SKILL.md`; CLI equivalent
`node ../retro-game-assets/scripts/retro_asset.mjs image_to_spec` or
`skills/image-to-spec/scripts/image_to_spec.mjs`) to get an editable spec with
extracted palette and pixel grid, then refine it here before generating.
Need to rescale it (e.g. a 24x24 sprite to fill a 32x32 canvas)? Use
`scale_asset` (`skills/scale-asset/SKILL.md` or
`skills/scale-asset/scripts/scale_asset.mjs`), which keeps the canvas size
fixed by default.

Rules:

- **One asset = one file.** Never bundle two assets into one file and never add
  asset B's payload to asset A's file. Multiple requested assets = multiple
  files (possibly across categories).
- Do not drop or rewrite unrelated spec files. Update an existing asset file in
  place when the name already exists.
- Sprite asset file template:

  ```json
  {
    "name": "item_heart",
    "category": "items",
    "priority": "mvp",
    "status": "spec",
    "grid": "32x32",
    "output_dir": "public/assets/items",
    "notes": "Optional note.",
    "sprites": [
      {
        "name": "item_heart",
        "scale": 4,
        "palette": { ".": "#00000000", "K": "#1a1c2c", "R": "#b13e53", "W": "#f4f4f4" },
        "grid": ["..."]
      }
    ]
  }
  ```

- SFX asset file (`audio-sfx`): same metadata shape, `"role"` instead of
  `"grid"`, `"output_dir": "public/assets/sfx"`, and
  `"sfx": [{ "name": "sfx_...", "wave": "square", "freq_start": 880, "freq_end": 1320, "duration": 0.14, "volume": 0.35 }]`.
- Multi-frame sets (walk cycles, animated tiles, VFX, enemy states): still one
  file. Add `"frames"` documenting the naming (`pattern` + `count` + optional
  `dirs`, or `patterns`), and put one entry per frame in `sprites[]` named per
  that pattern.
- Custom/external asset files: metadata + `"pipeline"` override when the
  category is generator-backed + `"target"` (final path, or `"engine"`); no
  `output_dir`, no payload.
- `name` must equal the filename base and the payload `name`(s) must match it
  or its `frames` pattern; `output_dir` must equal the category's `output_dir`
  from `specs/manifest.json`.
- Set `"status": "spec"` only when the payload is complete. Validate before
  generating: equal-length grid rows (or pixels rows), every non-`.` char in
  the sprite palette, 1-256 palette keys or full-RGB `pixels`; SFX `wave` in
  `square|pulse|triangle|saw|sine|noise`, `duration` 0.02-60, `volume` 0-1,
  positive frequencies, optional envelope/modulation/layers/sample_rate;
  file is valid JSON. With the `retro-asset-mcp` MCP server available, run
  `validate_asset` on the spec object; without the MCP server use
  `node ../retro-game-assets/scripts/retro_asset.mjs validate_asset`.

### 3. Generate the actual asset

Follow `skills/retro-game-assets/SKILL.md`. With the `retro-asset-mcp` MCP
server, use `generate_asset` with the spec file's contents as `spec` (or
`generate_sprite` / `generate_sfx` for a single entry). Without the MCP server use
the identical CLI baked into the `retro-game-assets` skill; either run the
whole-spec shortcut once per new/updated asset spec file (one asset = one file
= one run):

```bash
node ../retro-game-assets/scripts/generate_assets.mjs specs/assets/<category>/<name>.json
# same operation, MCP tool input shape:
node ../retro-game-assets/scripts/retro_asset.mjs generate_asset <tool-input.json>
```

- Sprites are written as `public/assets/{category}/<payload name>.png` (one PNG
  per `sprites[]` entry).
- SFX are written as `public/assets/{category}/<payload name>.wav` (one WAV per
  `sfx[]` entry).
- Example: `specs/assets/effects/vfx_slash.json` ->
  `public/assets/fx/vfx_slash_0.png`, `vfx_slash_1.png`, `vfx_slash_2.png`.
- Never write generated assets into the `public/assets/` root. `audio-bgm`,
  `data`, and `custom`/`external` assets have nothing to run.

### 4. Verify and update status

- Confirm every expected file exists in `public/assets/{category}/` (one PNG per
  sprite entry, pixel size = grid columns x scale by grid rows x scale; one WAV
  per sfx entry).
- Set `"status": "done"` in that asset's own spec file (or `"wip"` with a note
  if only part of a multi-frame set was produced).
- For brand-new files, confirm the category's `asset_count` in
  `specs/manifest.json` was bumped. If a brand-new category was introduced,
  register it in `specs/manifest.json` (`categories[]`), `specs/conventions.json`
  (prefixes), and the skills above.
- Report concisely: asset(s), category, spec file(s), generated file paths,
  statuses updated, and anything needing external/custom work.

## Example

Request: *"I want a red slime enemy and a quest-complete jingle."*

1. **Plan:** red slime -> `characters` -> new
   `specs/assets/characters/enemy_red_slime.json`; jingle -> `audio-sfx` ->
   new `specs/assets/audio-sfx/sfx_jingle_quest.json`.
2. **Spec:** `enemy_red_slime.json` gets 32x32 frames
   (`enemy_red_slime_idle_0..`, `enemy_red_slime_hurt_0`, ...) in `sprites[]`;
   `sfx_jingle_quest.json` gets one `sfx[]` entry (triangle, 523 -> 1568 Hz,
   0.35 s, volume 0.35). Bump `asset_count` for `characters` (31 -> 32) and
   `audio-sfx` (33 -> 34).
3. **Generate:** `generate_asset` on each spec (or `node ../retro-game-assets/scripts/generate_assets.mjs` on each file).
4. **Verify:** `public/assets/characters/enemy_red_slime_*.png` and
   `public/assets/sfx/sfx_jingle_quest.wav` exist; set both files' `status` to
   `done` and summarize.
