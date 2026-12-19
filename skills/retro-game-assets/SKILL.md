---
name: retro-game-assets
description: Generates free pixel art sprites, tiles, icons, animation frames, and retro sound effects as PNG and WAV files from a JSON asset spec using Node built-ins. Use after retro-asset-spec when creating 2D game sprites, icons, tilesets, animations, or 8-bit/16-bit SFX without external AI APIs. Prefer the retro-asset OpenCode plugin tools (generate_asset / generate_sprite / generate_sfx) when installed; otherwise run the sidecar script scripts/generate_assets.mjs with Node.
---

# Retro Game Assets (Node)

Generate crisp pixel-art `.png` files and retro `.wav` sound effects locally from
an asset spec JSON using the script baked into this skill
(`scripts/generate_assets.mjs`, relative to this skill's base directory; zero
external dependencies, Node built-ins only).

Script path: `scripts/generate_assets.mjs` (inside this skill directory).

## Workflow

1. **Have one spec file per asset** (designed with `retro-asset-spec`). In this
   repo that is `specs/assets/<category>/<name>.json`; its top-level generator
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

   Or use the `retro-asset` OpenCode plugin tools instead: `generate_asset`
   with the same spec object (or `generate_sprite` / `generate_sfx` for a
   single entry). Relative `output_dir` values resolve against the plugin's
   location directory.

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
- `scale` (optional, default `4` in the plugin/lib; the sidecar script defaults
  to `1` when `scale` is omitted): integer nearest-neighbor upscale factor;
  PNG is `grid width * scale` x `grid height * scale`.
- `palette` (required): map of single-character keys to `#RRGGBB` or
  `#RRGGBBAA` colors. `"."` is normally `#00000000` (transparent). Characters
  not present in `palette` render transparent.
- `grid` (required): array of strings, one per pixel row. Every row must have
  the same length (width). Characters are palette keys. The script throws on
  inconsistent row widths.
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
- `wave`: `square`, `triangle`, `saw`, `sine`, or `noise` (default `square`).
- `freq_start` / `freq_end`: Hz, positive; linear sweep; `freq_end` defaults
  to `freq_start`. (`noise` ignores frequency for its timbre but still
  requires positive values.)
- `duration`: seconds, `0.02-2.0`.
- `volume`: `0.1-0.6`.
- Synthesis: linear frequency sweep, ~5 ms linear attack, linear decay to zero,
  22050 Hz mono 16-bit PCM WAV. Noise uses a fixed seed (deterministic).
- Output: `<name>.wav`. One WAV per entry; there is no looping or layering in
  this generator.

## Limits

- No BGM, ambience tracks, fonts, parallax images, maps, or data files - those
  use `external` or `custom` pipelines.
- Large pixel grids (e.g. wide parallax strips or title logos) are impractical
  to hand-author here; generate those with a custom script or source them.

## Full example

Asset file `specs/assets/items/item_coin.json` (outputs
`public/assets/items/item_coin.png`, 32x32):

```json
{
  "name": "item_coin",
  "category": "items",
  "priority": "mvp",
  "status": "spec",
  "grid": "16x16",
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
