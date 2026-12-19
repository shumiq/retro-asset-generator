---
name: scale-asset
description: Scales an existing PNG image or asset spec up/down (nearest-neighbor, optional canvas resize/fit) into a new editable asset spec JSON so the scaled asset regenerates deterministically with generate_asset. Use when an existing asset needs to be resized to match another tile/sprite canvas (e.g. 32x32) while keeping the canvas fixed by default.
---

# Scale Asset

Scale an existing PNG or asset spec and return a new asset spec JSON ready to
edit, validate, and regenerate with `generate_asset` / `generate_assets.mjs`.

Two approaches are supported through the same tool:

- **Image -> scaled spec:** pass `imagePath` (PNG). The image is converted with
  `image_to_spec` (full RGB by default), then scaled.
- **Spec -> scaled spec:** pass `spec` (asset spec object or single sprite
  entry). Every payload sprite is scaled; metadata, palette, frames and file
  names are preserved.

**The canvas size is fixed by default:** a 32x32 sprite scaled by 1.3333 stays
32x32; content scales around the center with nearest-neighbor sampling and any
overflow is clipped to transparent. Pass `canvas: "scaled"` if you also want
the canvas dimensions scaled.

## Tool input

```json
{
  "imagePath": "block_01_01.png",
  "scale": 1.3333333333333333
}
```

- `imagePath` or `spec` (one required)
- `scale`: positive factor (`>1` enlarges, `<1` shrinks)
- `fit: true`: instead of `scale`, auto-scale the visible (non-transparent)
  content bounding box to fit the fixed canvas
- `canvas`: `"fixed"` (default) or `"scaled"`
- `name`, `category`, `palette` (`full` / `extract` / `project`): optional
  overrides when `imagePath` is used

The tool writes nothing; it returns the scaled asset spec JSON.

## CLI

```sh
node <skill-base>/scripts/scale_asset.mjs <image.png|spec.json> [options]
```

- `--scale <n>`: positive scale factor
- `--fit`: fit visible content to the canvas (alternative to `--scale`)
- `--canvas <fixed|scaled>`: default `fixed`
- `--name <name>`, `--category <id>`, `--palette <full|extract|project>`
- `--out <file>`: write spec JSON to a file instead of stdout
- `-h`, `--help`: usage

The same operation is available as the `scale_asset` MCP tool and as
`retro_asset.mjs scale_asset` in the `retro-game-assets` skill.

## Workflow

1. Scale the asset to a spec file:

   ```sh
   node <skill-base>/scripts/scale_asset.mjs block_01_01.png --fit \
     --out specs/assets/world/block_01_01.json
   ```

2. Review the generated spec (same shape as `image_to_spec`: metadata +
   `output_dir` + `sprites[]` with `pixels[]` or palette + `grid`).

3. Generate the PNG:

   ```sh
   node ../retro-game-assets/scripts/generate_assets.mjs \
     specs/assets/world/block_01_01.json
   ```

For example, `block_01_01.png` has 24x24 visible content inside a 32x32
canvas; `--fit` computes a 4/3 factor and scales it to fill the same 32x32
canvas so it aligns with a 32x32 `tile_03_08.png`.

## Limits

- Nearest-neighbor sampling only (crisp pixel art); no smoothing or
  interpolation.
- Scaling larger than the fixed canvas clips overflow to transparent; use
  `canvas: "scaled"` to enlarge the canvas instead.
- Output grids are capped at 512x512 logical pixels; output PNG size cap
  (4096 px, grid x scale) still applies when regenerating.
