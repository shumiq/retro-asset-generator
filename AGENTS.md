# opencode-retro-asset — agent notes

OpenCode plugin + skill set + sidecar script for generating retro pixel-art PNG sprites and chiptune-style WAV sound effects from JSON specs. Package `opencode-retro-asset`, ESM TypeScript (strict, NodeNext) for the plugin/lib, plain Node `.mjs` for the sidecar. Node >= 18. Dependencies: `@opencode/plugin` only.

## Commands

```sh
npm install
npm run build        # tsc -> dist/ (plugin entry + lib; `prepare` runs it)
npm run typecheck    # tsc --noEmit
npm test             # build + `node --test test/unit.test.mjs` (offline)
npm publish          # prepare builds dist/ first; requires npm login
```

- Tests import from `dist/lib/*.js`, not `src/`: rebuild before running a single test, or you test stale code. Single test: `npm run build && node --test --test-name-pattern="name" test/unit.test.mjs`.
- `.opencode/plugins/retro-asset.ts` auto-loads the plugin from `dist/plugin.js`; rebuild after editing `src/plugin.ts` or `src/lib/`.
- No dev server/watch mode, no CI workflows in this repo.

## Layout (read in this order)

- `src/plugin.ts` — OpenCode V2 server plugin (`Plugin.define`, id `retro-asset`): registers tools `generate_sprite`, `generate_sfx`, `generate_asset`, `validate_asset`, `list_conventions` via `ctx.tool.transform`. Tool inputs are JSON Schema; `execute` returns `{ content: JSON.stringify(...) }`. Relative `outputDir` resolves against `ctx.location.directory` (passed as `baseDir` to the lib).
- `src/lib/constants.ts` — static reference tables (Sweetie 16 palette + roles, preset palettes, grids, naming prefixes, animation layout, categories/pipelines/output dirs, SFX rules/role presets, spec format) and rules constants (regexes, limits). Source of truth over README.
- `src/lib/validate.ts` — pure validators: `validateSpriteEntry`, `validateSfxEntry`, `validateAssetSpec` (metadata, category/pipeline, output_dir, payload rules, frame naming expansion, custom/external `target` rules). Returns `{ errors, warnings }` / `{ valid, summary, errors, warnings }`; never throws.
- `src/lib/sprites.ts` — `encodeSprite` (validates then encodes pixel grid to 8-bit RGBA PNG buffer with zlib level 9, filter 0, local CRC32 table). No fs.
- `src/lib/audio.ts` — `encodeSfx` (validates then synthesizes 22050 Hz mono 16-bit PCM WAV: linear sweep, ~5 ms attack, linear decay, seeded RNG 42 for noise). No fs.
- `src/lib/generator.ts` — filesystem orchestration: `resolveOutputDir`, `generateSprite`, `generateSfx`, `generateAsset` (spec-level: sprites[] -> PNGs, sfx[] -> WAVs). Returns records (paths, dimensions, format params, bytes) + buffers.
- `src/lib/errors.ts` — `RetroAssetError`.
- `skills/retro-game-assets/scripts/generate_assets.mjs` — sidecar CLI baked into the `retro-game-assets` skill: reads an asset spec JSON (file argument or stdin) and writes every payload entry flat into `output_dir`, resolving against `process.cwd()`. Zero external dependencies. `bin` is `retro-asset`.
- `skills/` — OpenCode skills (`create-game-asset`, `retro-asset-spec`, `retro-game-assets`), discovered via `skills: ["./skills"]` in `opencode.json` and by `npx skills add`.
- `specs/conventions.json` + `specs/manifest.json` — reference data for the skills (palette, grids, naming, categories).
- `test/unit.test.mjs` — node:test unit tests (PNG decode, WAV header/samples, validation rules, generator temp-dir writes, env/path resolution).

## Invariants & quirks (don't break blindly)

- Relative imports need `.js` extensions (NodeNext), even for `.ts` files.
- Output algorithms are direct ports of the source pipeline's `generate_assets.mjs`; at port time generated files were byte-identical on 31 sample files across 11 specs. Don't change synthesis/PNG encoding without re-checking parity. CRC32 is implemented locally (not `zlib.crc32`) so Node 18 still works.
- Default `scale` is 4 (`DEFAULT_SCALE`) in the plugin/lib; the sidecar script keeps the original script's implicit default of 1 when `scale` is omitted from a sprite entry.
- Generation is stricter than the original script: name regex (`^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$`) blocks path traversal; palette must have 4-12 single-char keys with valid hex; every non-`.` grid char must exist in the palette; rows must be equal length; grid <= 512 and output <= 4096 px; scale 1-32; SFX duration 0.02-2.0, volume 0.1-0.6, positive frequencies, wave in the enum. Missing outline `K` is only a warning.
- `validateAssetSpec`: `spec`/`done` require non-empty payload; `planned` may omit payload; `wip` may omit declared frames (missing frame names become a warning); single sprite name must equal asset name; animated sets without `frames` are errors; `frames` supports `{pattern, dirs?, count}` and `{patterns: ["... (N)"]}`; declared `grid` like `"16x16"` must match every sprite's logical size; all frames must share dimensions; generator categories require `output_dir` equal to the category's `output_dir`; custom/external assets require `target` and forbid `output_dir`/payload/`status: "spec"`.
- `generateAsset` ignores metadata keys (like the original generator), validates all entries plus duplicate names before writing any file, then writes flat into `outputDir ?? spec.output_dir ?? RETRO_ASSET_OUTPUT_DIR ?? "assets"`. Empty payload is an error. Existing files with the same name are overwritten.
- Output dir resolution: `resolveOutputDir` resolves relative paths against `baseDir` argument -> `RETRO_ASSET_BASE_DIR` -> `process.cwd()`. Env vars are read at call time.
- Scope constraint: no BGM/ambience, fonts, parallax backgrounds, title logo, engine transitions, maps or data generation — those are custom/external pipeline assets (metadata + `target` only).
- Version `0.1.0` is in `package.json` only — bump it together with any plugin id change in `src/plugin.ts` (`retro-asset`).
- Keep README tool table, skills, and the plugin tool descriptions in sync with tool schemas and constants when changing the API.
