---
name: retro-asset-spec
description: Designs cohesive JSON asset spec files (palette or full-RGB pixel grids, animation frame sets, and extended SFX synth parameters) for the asset generator. Use when planning or specifying a 2D game asset (tile, prop, character, enemy, icon, UI, VFX, sound effect) before running scripts/generate_assets.mjs, scripts/retro_asset.mjs, or the generate_asset tool. One asset = one file at specs/assets/<category>/<name>.json following specs/conventions.json.
---

# Retro Asset Spec Designer

Turn a requested asset into a clean, deterministic JSON spec file for the
retro asset generator (`scripts/generate_assets.mjs`, run with Node, zero
external dependencies). **One asset = one file.** If the asset already exists as
a PNG, convert it first with `image_to_spec` (see `skills/image-to-spec/SKILL.md`
or `scripts/retro_asset.mjs image_to_spec` in `retro-game-assets`) and then
refine the resulting spec.

## Where specs live

- `specs/manifest.json` - category registry under `categories[]` (id,
  `assets_dir`, `pipeline`, `output_dir`, `naming`, `default_grid`, `notes`,
  `asset_count`).
- `specs/conventions.json` - **source of truth** for palette keys/roles, grid
  sizes, naming prefixes, scale, animation layout, priorities, statuses.
- `specs/assets/<category>/<name>.json` - **one asset per file**; the file's
  base name must equal the asset `name`.

Editing rules:

- If `specs/assets/<category>/<name>.json` already exists (e.g. a `planned`
  backlog asset), update that file in place.
- If it is a new asset, create a new `<name>.json` and bump the category's
  `asset_count` in `specs/manifest.json`.
- Never add a second asset to an existing file, and never touch unrelated spec
  files.
- Without an existing conventions file (standalone use), pick your own palette
  and grids from the guidance below and put the asset file anywhere sensible
  with `output_dir` pointing at `public/assets/{category}`.

## Asset file shape

Every file carries metadata; generator-backed files also carry their payload.
The generator reads only `output_dir`, `sprites[]`, `sfx[]` and ignores all
other keys, so an asset file can be passed straight to the generator.

```json
{
  "name": "item_coin",
  "category": "items",
  "priority": "mvp",
  "status": "spec",
  "grid": "8x8",
  "output_dir": "public/assets/items",
  "notes": "Optional note.",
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

- **Common metadata:** `name`, `category`, `priority` (`mvp|core|polish`),
  `status` (`planned|spec|wip|done`), optional `grid`, `frames`, `role`, `notes`.
- **Generator-backed assets** (category pipeline `retro-generator`): include
  `output_dir` = the category's `output_dir` (`public/assets/{category}`;
  `audio-sfx` -> `public/assets/sfx`, `effects` -> `public/assets/fx`), plus
  the payload: `sprites[]` for sprite assets, `sfx[]` for `audio-sfx` assets.
  Set `status: "spec"` only when the payload is complete.
- **Multi-frame sets** (walk cycles, animated tiles, VFX, enemy states): still
  ONE file. Document naming in `frames` (`pattern` + `count` + optional
  `dirs`, or `patterns`), and put one payload entry per frame in `sprites[]`
  named per that pattern (`<base>_<dir>_<frame>` or `<base>_<frame>`).
- **Custom/external assets** (`audio-bgm`, `data`, or `pipeline` override
  `custom`/`external` such as `bg_*`, fonts, title logo, engine transitions):
  NO `output_dir` and NO payload. Add `target` (final file path, or `"engine"`)
  and, when overriding a generator category, `"pipeline": "custom"`. These
  cannot be produced by the generator.

## Workflow

1. **Pick the category and lock the shared foundation first:**
   - Get the category entry from `specs/manifest.json`: `output_dir`,
     `default_grid`, `naming`, `pipeline`.
   - Pick **one** grid size from `specs/conventions.json` grid table (32x32
     tiles/items/icons, 32x48 humanoids, 64x64 large props/portraits/bosses,
     96x64 panels, 16x16 cursors/pips/particles).
   - Pick any palette per sprite (1-256 keys) with arbitrary hex colors, or use
     `pixels` (rows of `#RRGGBB`/`#RRGGBBAA` strings) for full RGB/RGBA with no
     palette limit. Sweetie 16 (`.` transparent, `K` outline, `W` highlight) is
     an optional preset, not a requirement.
   - Use a canonical `name` with the right prefix (`tile_`, `prop_`, `chr_`,
     `npc_`, `enemy_`, `boss_`, `item_`, `icon_`, `ui_`, `marker_`, `vfx_`,
     `particle_`, `sfx_`, ...).
2. **Design sprites as readable silhouettes:**
   - Draw clear shapes and edges; a dark outline is optional.
   - `scale`: `4` by default in this repo (PNG = grid x 4); use `1` for
     native-resolution art (e.g. a 32x32 tile matching an existing 32x32 PNG)
     or higher for chunky previews.
   - Keep identical dimensions and anchor points across every frame of an
     animation (humanoid anchor = feet, bottom-center). Directional sets use
     directions `down, left, right, up` and 3 walk frames per direction
     (0 = neutral/idle, 1 = left step, 2 = right step).
   - Sugar: the asset `name` is a single sprite when not animated; animated
     sets keep the set `name` in metadata and frame names in payload entries.
3. **Design SFX by gameplay role:**
   - **Pickup / reward:** ascending pitch (`square` or `triangle`, `0.08-0.18s`).
   - **Jump / dash:** fast upward sweep (`square` or `triangle`, `0.10-0.20s`).
   - **Shot / laser:** rapid downward sweep (`saw` or `square`, `0.08-0.15s`).
   - **Hit / damage:** low-mid crunch (`noise` or `saw`, `0.12-0.22s`).
   - **Explosion:** wide downward `noise` sweep (`0.30-0.60s`).
   - **UI click / confirm:** short steady or two-step tone (`0.03-0.08s`).
4. **Write the payload into the asset file** and validate before emitting:
   - File must be valid JSON (no comments, no trailing commas).
   - `name` equals the file base name; `category` matches the folder and a
     manifest category id; `output_dir` matches that category's `output_dir`.
   - Every row in `grid` has the exact same character length.
   - Every non-`.` character in `grid` exists in the sprite's `palette`.
   - Palette (when used) has 1-256 keys; hex values are `#RRGGBB` or
     `#RRGGBBAA`. Alternatively `pixels` rows contain valid color strings.
     A sprite uses either `palette` + `grid` or `pixels`, not both.
   - Payload `name`s match the asset `name` / `frames` pattern (payload `name`
     becomes the output file name).
   - SFX `wave` is one of `square`, `pulse`, `triangle`, `saw`, `sine`, `noise`;
     frequencies are positive; `duration` is `0.02-60`; `volume` is `0-1`;
     optional `sample_rate` 8000-96000, `channels` 1|2, `envelope`, `vibrato`,
     `tremolo`, `duty`, `seed` and `layers` (max 16) must match the documented
     ranges.
   - A file with no payload must be `custom`/`external` and have `target`.
   - With the `retro-asset-mcp` MCP server available, run `validate_asset`
     on the spec object before generating; without the MCP server run
     `node ../retro-game-assets/scripts/retro_asset.mjs validate_asset`.

## Preset palettes

Optional project default (Sweetie 16, full keys/roles in
`specs/conventions.json`):
outline `K #1a1c2c`, dark gray `d #333c57`, gray `s #566c86`, light gray `S #94b0c2`,
white `W #f4f4f4`, red `R #b13e53`, orange `O #ef7d57`, yellow `Y #ffcd75`,
lime `L #a7f070`, green `G #38b764`, teal `T #257179`, dark blue `b #29366f`,
blue `B #3b5dc9`, light blue `C #41a6f6`, cyan `c #73eff7`, purple `P #5d275d`.
Any arbitrary colors (including full RGB `pixels`) are equally supported.

Standalone alternatives:

- **PICO-8-ish Arcade:** outline `#1d2b53`, shadow `#7e2553`, mid `#ab5236`, warm `#ff77a8`, gold `#ffec27`, highlight `#fff1e8`
- **Game Boy Pocket:** darkest `#0f380f`, dark `#306230`, light `#8bac0f`, brightest `#9bbc0f`
- **Sci-Fi / Neon:** outline `#141026`, hull `#3b4d7a`, trim `#67d5f6`, core `#ff5e7e`, glow `#f7ff9e`

## Example files

`specs/assets/audio-sfx/sfx_heal.json` (SFX asset, output dir `public/assets/sfx`):

```json
{
  "name": "sfx_heal",
  "category": "audio-sfx",
  "priority": "mvp",
  "status": "spec",
  "role": "heal / restore",
  "output_dir": "public/assets/sfx",
  "sfx": [
    {
      "name": "sfx_heal",
      "wave": "triangle",
      "freq_start": 523,
      "freq_end": 1046,
      "duration": 0.18,
      "volume": 0.35
    }
  ]
}
```

`specs/assets/world/bg_sky.json` (custom asset, no payload):

```json
{
  "name": "bg_sky",
  "category": "world",
  "priority": "polish",
  "status": "planned",
  "grid": "custom (wide strip, e.g. 320x96)",
  "pipeline": "custom",
  "target": "public/assets/world/bg_sky.png",
  "notes": "Parallax layer 1; procedural gradient or external art."
}
```
