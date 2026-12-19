# opencode-retro-asset

OpenCode plugin and skill set for generating retro game assets: **pixel-art PNG sprites** from palette grids and **chiptune-style WAV sound effects** from synth parameters. Node-only (`>= 18`), deterministic, zero external APIs or accounts.

## Intent

Create game assets — **images and audio** — purely with an LLM. There is no image-generation model, no audio model, and no external API: the LLM designs the asset (pixel grids, palettes, synth parameters) and the local generator renders it deterministically. The same spec always produces byte-identical PNG/WAV files, so the LLM can iterate by editing specs, not by re-rolling a model.

Three parts, one repo:

- **Plugin** (`src/plugin.ts`) — registers five OpenCode tools: `generate_sprite`, `generate_sfx`, `generate_asset`, `validate_asset`, `list_conventions`.
- **Skills** (`skills/`) — `create-game-asset`, `retro-asset-spec`, `retro-game-assets`: end-to-end workflow, spec design, and generator docs.
- **Sidecar script** (`skills/retro-game-assets/scripts/generate_assets.mjs`) — zero-dependency Node CLI baked into the `retro-game-assets` skill, so `npx skills add` installs it with the skill. It generates from a spec file or stdin.

The plugin and sidecar share the same generation library (`src/lib/`). Output is byte-identical to the source `generate_assets.mjs` (verified on 31 sample files).

## Install

### As an OpenCode plugin

Published on npm as `opencode-retro-asset`. Add it to your global OpenCode config (`~/.config/opencode/opencode.json`) — no local folder needed:

```jsonc
{
  "plugins": ["opencode-retro-asset"]
}
```

OpenCode fetches the package itself; restart or reload OpenCode and the five tools appear. For local development, the repo's `.opencode/plugins/retro-asset.ts` auto-loads the plugin from `dist/plugin.js` (run `npm install` first so `prepare` builds it).

### As skills

```sh
npx skills add shumiq/retro-asset-generator
```

Installs `create-game-asset`, `retro-asset-spec`, and `retro-game-assets` into `.agents/skills/`, where OpenCode discovers them automatically. (Or `SKILL_BASE_URL=https://github.com/shumiq/retro-asset-generator/tree/main npx skill skills/<name>` for the singular `skill` CLI.)

### Sidecar script only

```sh
npx -y opencode-retro-asset specs/assets/items/item_coin.json
node skills/retro-game-assets/scripts/generate_assets.mjs specs/assets/<category>/<name>.json
node skills/retro-game-assets/scripts/generate_assets.mjs < spec.json
```

## Tools

| Tool | What it does |
| --- | --- |
| `generate_sprite` | Generate one pixel-art PNG from `name`, `scale`, `palette` and `grid` (nearest-neighbor upscale). Writes `<outputDir>/<name>.png` and returns path, grid size, pixel size, scale and bytes. |
| `generate_sfx` | Synthesize one retro WAV from `name`, `wave` (`square`/`triangle`/`saw`/`sine`/`noise`), `freqStart`/`freqEnd`, `duration` (0.02-2.0 s) and `volume` (0.1-0.6). Writes `<outputDir>/<name>.wav` and returns path, format parameters, sample count and bytes. |
| `generate_asset` | Generate a whole asset spec in one call: `spec.sprites[]` → one PNG per frame, `spec.sfx[]` → one WAV per entry, written flat into `outputDir` → `spec.output_dir` → `assets`. Spec keys match asset spec files (`output_dir`, `sprites[]`, `sfx[]`; metadata keys accepted and ignored). All entries are validated before any file is written. |
| `validate_asset` | Validate a spec object against the conventions without writing files: metadata, category/pipeline, `output_dir`, sprite grid/palette/frame-name/dimension rules, SFX ranges, payload presence for `status: "spec"`/`"done"`, and custom/external `target` rules. Returns `{ valid, summary, errors, warnings }`. |
| `list_conventions` | Reference tables: Sweetie 16 palette keys/hex/roles, preset alternative palettes, grid sizes, naming prefixes, animation layout, categories (pipeline, assets dir, output dir, naming, default grid), priorities/statuses/pipelines, sprite rules, SFX rules and SFX role presets, and the asset spec file format. |

Relative `outputDir` values resolve against the plugin's location directory; the sidecar script resolves against the current working directory.

## Output & determinism

- **Sprites:** 8-bit RGBA PNG (zlib deflate level 9, filter 0, own CRC32 so Node >= 18 works). Default `scale` is **4** (PNG size = grid × scale) in the plugin/lib; the sidecar script defaults to `1` when `scale` is omitted from a sprite entry.
- **SFX:** 22050 Hz mono 16-bit PCM WAV: linear frequency sweep, ~5 ms linear attack, linear decay to zero, deterministic noise seed 42.
- Same input spec produces **byte-identical** PNG/WAV output. Files are written flat into the output directory; existing files with the same name are overwritten.
- Names must be lowercase snake_case ASCII and become file names (`<name>.png` / `<name>.wav`); names like `../evil` are rejected.

## Conventions at a glance

- **Palette:** Sweetie 16 + transparent `.` (see `specs/conventions.json`).
- **Sprite rules:** rectangular grid (all rows same length), 4-12 single-character palette keys with `#RRGGBB`/`#RRGGBBAA`, every non-`.` grid char must exist in the palette; outline `K` is recommended (ground tiles/VFX may omit it).
- **Grids:** 16x16 tiles/items/icons/small props, 16x24 characters (feet anchored bottom-center), 32x32 large props/portraits/bosses/panels/VFX, 48x32 UI panels, 8x8 cursors/pips/particles/emotes, 16x8 HUD bars.
- **Animation:** one spec, one `sprites[]` entry per frame. `frames` is either `{ pattern, count, dirs? }` or `{ patterns: ["<base>_idle_<frame> (2)", ...] }`. Directions: `down, left, right, up`; 3 walk frames per direction (0 neutral, 1 left step, 2 right step).
- **Categories (spec layout):** `world` → `public/assets/world`, `characters` → `public/assets/characters`, `items` → `public/assets/items`, `ui` → `public/assets/ui`, `hud` → `public/assets/hud`, `effects` → `public/assets/fx` (sprites); `audio-sfx` → `public/assets/sfx` (sfx); `audio-bgm` → `public/assets/bgm` (external); `data` → `public/data` (custom).
- **Not generated:** BGM/ambience tracks, bitmap fonts, parallax `bg_*`, title logos, engine transitions, maps and data tables. In specs these are custom/external assets with `target` and no payload.

## Development

```sh
npm install
npm run build      # tsc -> dist/ (plugin entry + lib)
npm run typecheck  # tsc --noEmit
npm test           # build + unit tests (offline)
```

## Publishing

```sh
npm publish        # prepare builds dist/ first; requires npm login
```

Bump `version` in `package.json` before publishing a new release.

## Notes & attribution

- Sprite PNG encoder and SFX synthesizer are direct ports of a companion retro asset pipeline's `generate_assets.mjs`; conventions/categories come from the source `specs/conventions.json` and `specs/manifest.json`, and the skills condense its `create-game-asset`, `retro-asset-spec` and `retro-game-assets` skills.
- Compared to the original script, the plugin/lib validate names/palette rules/SFX ranges before writing (the script silently renders missing palette chars as transparent and does not range-check SFX params), and the plugin/lib default `scale` is 4 per the pipeline convention.
- Node >= 18, ESM TypeScript (strict, NodeNext). Dependencies: `@opencode/plugin` (plugin SDK).

## License

MIT — see [LICENSE](LICENSE).
