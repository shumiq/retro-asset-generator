---
name: image-to-spec
description: Converts an existing PNG image (pixel-art sprite, tile, icon, prop) into an editable retro asset JSON spec (palette + pixel grid + metadata) programmatically so an agent can modify the asset pixels and regenerate it deterministically. Use when asked to import, convert, reverse-engineer, edit or tweak an existing PNG asset with the retro asset generator (image_to_spec plugin tool or the sidecar script scripts/image_to_spec.mjs).
---

# Image to Spec Converter

Turn an existing PNG sprite/tile/icon into a retro asset spec JSON file, then
edit the spec (pixels, palette, scale, animation frames) and regenerate the PNG
with `generate_asset` / `scripts/generate_assets.mjs`. It is the inverse of
`generate_sprite`.

Script path: `scripts/image_to_spec.mjs` (inside this skill directory; zero
external dependencies, Node built-ins only, Node >= 18).

## Workflow

1. **Convert the image** with the `retro-asset` plugin tool `image_to_spec`,
   or without the plugin run the sidecar script baked into this skill (prints
   the spec JSON to stdout; `--out <file>` writes it to a file). The same
   conversion is also available as `scripts/retro_asset.mjs image_to_spec` in
   the `retro-game-assets` skill (same input JSON as the plugin tool):

   ```sh
   node <skill-base>/scripts/image_to_spec.mjs tile_027.png \
     --name tile_027 --category world --grid 16x16 --scale 4 --palette extract \
     --out specs/assets/world/tile_027.json
   ```

   With the plugin tool, pass the same fields as an object:

   ```json
   {
     "imagePath": "tile_027.png",
     "name": "tile_027",
     "category": "world",
     "grid": "16x16",
     "scale": 4,
     "palette": "extract"
   }
   ```

   Only `imagePath` / the image argument is required:
   - `name` defaults to the image file base name (must be lowercase
     `snake_case`; pass `name` if the filename is not).
   - `category` is inferred from the name prefix (`tile_`/`prop_`/`overlay_` ->
     `world`, `chr_`/`npc_`/`enemy_`/`boss_`/`portrait_`/`emote_` ->
     `characters`, `item_` -> `items`, `icon_`/`ui_`/`marker_` -> `ui`, `hud_`
     -> `hud`, `vfx_`/`particle_`/`transition_` -> `effects`); pass `category`
     when the prefix is unknown.
   - `grid` defaults to the image size divided by the auto-detected uniform
     block scale (a 64x64 sprite made of 4x4 blocks -> `16x16` grid, `scale: 4`,
     so the regenerated PNG has the same dimensions as the source). Pass
     `grid: "WxH"` to resample to a different logical resolution (majority
     color per source region), or `scale` alone to divide the image into a
     fixed block size.
   - `palette`: `"extract"` (default) keeps exact source colors, up to 12 keys
     (transparent `.` + 11 most-used opaque colors, extras remapped to nearest
     kept color). `"project"` snaps every opaque pixel to the nearest Sweetie
     16 color so the result follows the project palette (use this before
     hand-editing when you want consistent retro colors).
   - The tool/script writes nothing except the optional `--out` spec file. It
     returns a complete asset spec object (`name`, `category`,
     `priority: "mvp"`, `status: "spec"`, `grid`, `output_dir`,
     `sprites: [{ name, scale, palette, grid }]`). Relative image/`--out`
     paths resolve against the current working directory for the script and
     the plugin's location directory for the tool.

2. **Save the spec** to the project layout: one asset = one file at
   `specs/assets/<category>/<name>.json` (the script's `--out` can write it
   directly). Update an existing file in place; for a brand-new asset also bump
   the category's `asset_count` in `specs/manifest.json`. (Custom/external
   assets such as `bg_*`, fonts, BGM, data are not supported by this
   converter.)

3. **Modify the spec** as needed:
   - Edit grid rows directly (same length on every row, every non-`.` char must
     exist in the sprite `palette`).
   - Recolor by changing palette hex values, or swap characters in the grid.
   - Keep 4-12 palette keys (including `.` transparent `#00000000`). Exact
     Sweetie 16 matches reuse their canonical keys (`K`, `G`, `Y`, ...); custom
     colors get leftover single-character keys.
   - Change `scale` to control the output PNG size (grid * scale).
   - For multi-frame animation, convert each frame separately and merge the
     sprite entries into one asset file under a `frames` declaration (one
     `sprites[]` entry per frame, identical dimensions).

4. **Validate and regenerate**:
   - Call `validate_asset` on the edited spec, or without the plugin run
     `node ../retro-game-assets/scripts/retro_asset.mjs validate_asset`
     (or check the rules above).
   - Call `generate_asset` with the spec object to write
     `<output_dir>/<name>.png` (or run
     `node ../retro-game-assets/scripts/generate_assets.mjs <spec-file>`, or
     `retro_asset.mjs generate_asset`).
   - Verify the PNG and update the spec `status` to `done`.

## Script CLI

```sh
node <skill-base>/scripts/image_to_spec.mjs <image.png> [options]
```

- `--name <name>`: asset/sprite name (default: image file base name).
- `--category <id>`: `world`, `characters`, `items`, `ui`, `hud`, `effects`
  (default: inferred from name prefix).
- `--grid <WxH>`: target logical grid (e.g. `16x16`); default is the image
  size divided by the detected uniform scale.
- `--scale <n>`: output upscale factor 1-32 (default: detected scale / uniform
  grid ratio).
- `--palette <mode>`: `extract` (default) or `project`.
- `--out <file>`: write the spec JSON to a file (parent dirs created) instead of
  printing it to stdout.
- `-h`, `--help`: usage.

The script uses the same algorithm as the plugin tool (`src/lib/image.ts`) and
produces identical spec JSON for the same options.

## Limits

- PNG only, non-interlaced. Supports 8-bit grayscale/RGB/indexed/gray-alpha/
  RGBA plus 1/2/4-bit grayscale and indexed; 16-bit PNGs are rejected (convert
  to 8-bit first).
- One sprite per call (single frame). Split sprite sheets yourself (e.g. with a
  separate crop or multiple files), then merge frames into one spec.
- Images larger than 512 logical pixels on a side need an explicit `grid` to
  downsample; output is capped at 4096 px (grid * scale).
- No SFX conversion, no custom/external pipeline assets.

## Example

Converting `tile_027.png` (32x32, 6 colors) with only `imagePath` (or
`node <skill-base>/scripts/image_to_spec.mjs tile_027.png`) returns a `world` /
`tile_027` spec with a `32x32` grid, `scale: 1` and a 6-color palette so
generating it reproduces the 32x32 image; passing `grid: "16x16", scale: 4`
gives a 16x16 logical tile that renders at 64x64. After editing any grid
characters or palette entries, run `generate_asset` to rewrite
`public/assets/world/tile_027.png`.
