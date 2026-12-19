# retro-asset-mcp — agent notes

MCP server with bundled guides and scripts for generating retro pixel-art PNG sprites and chiptune-style WAV sound effects from JSON specs. Package `retro-asset-mcp`, ESM TypeScript (strict, NodeNext) for the server/lib, plain Node `.mjs` for the bundled scripts. Node >= 18. Dependencies: `@modelcontextprotocol/sdk` only.

## Commands

```sh
npm install
npm run build        # tsc -> dist/ + sync compiled lib into skill runtime (`prepare` runs it)
npm run typecheck    # tsc --noEmit
npm test             # build + `node --test test/unit.test.mjs` (offline)
npm publish          # prepare builds dist/ first; requires npm login
```

- Tests import from `dist/lib/*.js`, not `src/`: rebuild before running a single test, or you test stale code. Single test: `npm run build && node --test --test-name-pattern="name" test/unit.test.mjs`.
- No dev server/watch mode, no CI workflows in this repo.
- Run the MCP server locally with `node dist/mcp.js` (stdio); `node --test --test-name-pattern="MCP server" test/unit.test.mjs` exercises it through the SDK client.

## Layout (read in this order)

- `src/mcp.ts` — stdio MCP server entry (`#!/usr/bin/env node`, `bin` `retro-asset-mcp`): `Server` from `@modelcontextprotocol/sdk` with `capabilities: { tools: {} }` and workflow `instructions`; reads name/version from `package.json`; handlers for `tools/list` (maps `assetTools()` to `{ name, description, inputSchema }`) and `tools/call` (returns `{ content: [{ type: "text", text: JSON.stringify(result) }] }`; thrown errors and unknown tools return `isError: true` with the message text); exits when stdin ends/closes.
- `src/tools.ts` — `assetTools(skillsDir)`: the seven asset tools (`generate_sprite`, `generate_sfx`, `generate_asset`, `validate_asset`, `list_conventions`, `image_to_spec`, `scale_asset`) plus `get_guide` as JSON-Schema tool definitions `{ name, description, input, execute }`. The final `tools.map` wrapper injects an optional `help: true` property into every tool schema/description; when `help: true`, the tool returns `{ tool, description, guides: [{ name, description, content }] }` from the mapped bundled skill(s) instead of running (`get_guide` returns the guide index; `helpGuides` maps each tool to skill names, so a new tool must be added there). `get_guide` lists the bundled skills or returns one `{ name, description, content }`. Relative paths resolve against the server process cwd (or `RETRO_ASSET_BASE_DIR`), so tool calls omit `baseDir`.
- `src/lib/skills.ts` — reads `skills/*/SKILL.md` frontmatter + body into skill objects (`loadBundledSkills`) for `get_guide` and `help: true`.
- `src/lib/constants.ts` — static reference tables (Sweetie 16 palette + roles, preset palettes, grids, naming prefixes, animation layout, categories/pipelines/output dirs, SFX rules/role presets, spec format) and rules constants (regexes, limits). Source of truth over README.
- `src/lib/validate.ts` — pure validators: `validateSpriteEntry`, `validateSfxEntry`, `validateAssetSpec` (metadata, category/pipeline, output_dir, payload rules, frame naming expansion, custom/external `target` rules). Returns `{ errors, warnings }` / `{ valid, summary, errors, warnings }`; never throws.
- `src/lib/sprites.ts` — `encodeSprite` (validates then encodes pixel grid to 8-bit RGBA PNG buffer with zlib level 9, filter 0, local CRC32 table). No fs.
- `src/lib/audio.ts` — `encodeSfx` (validates then synthesizes 22050 Hz mono 16-bit PCM WAV: linear sweep, ~5 ms attack, linear decay, seeded RNG 42 for noise). No fs.
- `src/lib/generator.ts` — filesystem orchestration: `resolveOutputDir`, `generateSprite`, `generateSfx`, `generateAsset` (spec-level: sprites[] -> PNGs, sfx[] -> WAVs). Returns records (paths, dimensions, format params, bytes) + buffers.
- `src/lib/image.ts` — PNG decoder (8-bit RGBA/RGB/grayscale/gray-alpha/indexed + 1/2/4-bit grayscale/indexed, filters 0-4, PLTE/tRNS, non-interlaced) and `imageToAssetSpec` (inverse of `generate_sprite`: detects uniform block scale, resamples by majority color, palette extract/project or full-RGB pixels, returns a validated single-sprite asset spec object).
- `src/lib/scale.ts` — scaling for PNG images or asset specs: `scaleSpriteEntry`, `scaleAssetSpec`, `scaleAsset`. Default fixed canvas (same logical WxH, nearest-neighbor centered, clips overflow); `canvas: "scaled"` scales canvas; `scale` factor or `fit: true` content bbox.
- `src/lib/errors.ts` — `RetroAssetError`.
- `scripts/sync-skill-runtime.mjs` — build step (`npm run build`) that copies compiled `dist/lib/*.js` into `skills/retro-game-assets/scripts/lib/` and `skills/scale-asset/scripts/lib/` so the bundled CLI scripts run the exact same runtime as the MCP server.
- `skills/retro-game-assets/scripts/retro_asset.mjs` — zero-dependency unified CLI exposing all seven asset tools as subcommands (same JSON input/output shapes); `generate_assets.mjs` is a whole-spec shortcut. Input arg is the tool input object (inline JSON, file, or stdin). Not an installed bin; run with `node`. (`get_guide` / `help` are MCP-only; the CLI prints usage with `--help`.)
- `skills/retro-game-assets/scripts/lib/` and `skills/scale-asset/scripts/lib/` — generated copies of `dist/lib/*.js` (committed so the bundled guides' CLI paths work; never edit by hand).
- `skills/image-to-spec/scripts/image_to_spec.mjs` — zero-dependency sidecar CLI baked into the `image-to-spec` skill: converts a PNG image into an asset spec JSON (stdout or `--out <file>`). Mirrors `src/lib/image.ts` logic; keep both in sync (unit test checks parity).
- `skills/scale-asset/scripts/scale_asset.mjs` — sidecar CLI baked into the `scale-asset` skill: scales a PNG or spec JSON into a scaled spec JSON (stdout or `--out <file>`), importing the synced runtime.
- `skills/` — bundled guides (`create-game-asset`, `retro-asset-spec`, `retro-game-assets`, `image-to-spec`, `scale-asset`) with their scripts: served over MCP by `get_guide` / `help: true`. Not installable as host skills (no `npx skills add`, no `opencode.json`).
- `specs/conventions.json` + `specs/manifest.json` — reference data for the guides (palette, grids, naming, categories).
- `test/unit.test.mjs` — node:test unit tests (PNG decode, WAV header/samples, validation rules, generator temp-dir writes, env/path resolution, MCP stdio server tools/help/guide/generation/error paths).

## Invariants & quirks (don't break blindly)

- Relative imports need `.js` extensions (NodeNext), even for `.ts` files.
- Output algorithms are direct ports of the source pipeline's `generate_assets.mjs`; at port time generated files were byte-identical on 31 sample files across 11 specs. Don't change synthesis/PNG encoding without re-checking parity. CRC32 is implemented locally (not `zlib.crc32`) so Node 18 still works.
- Default `scale` is 4 (`DEFAULT_SCALE`) in the MCP server/lib and in the bundled sidecar runtime (`generate_assets.mjs`, `retro_asset.mjs`); the standalone `image_to_spec.mjs` script matches the image lib (parity test).
- Generation is stricter than the original script: name regex (`^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$`) blocks path traversal; sprite uses either palette (1-256 single-char keys, valid hex) + grid or full-RGB pixels rows; every non-`.` grid char must exist in the palette; rows must be equal length; grid <= 512 and output <= 4096 px; scale 1-32; SFX duration 0.02-60, volume 0-1, positive frequencies, extended waves/envelope/modulation/sample rate/stereo/layers. Missing outline `K` is not required.
- `validateAssetSpec`: `spec`/`done` require non-empty payload; `planned` may omit payload; `wip` may omit declared frames (missing frame names become a warning); single sprite name must equal asset name; animated sets without `frames` are errors; `frames` supports `{pattern, dirs?, count}` and `{patterns: ["... (N)"]}`; declared `grid` like `"32x32"` must match every sprite's logical size; all frames must share dimensions; generator categories require `output_dir` equal to the category's `output_dir`; custom/external assets require `target` and forbid `output_dir`/payload/`status: "spec"`.
- `generateAsset` ignores metadata keys (like the original generator), validates all entries plus duplicate names before writing any file, then writes flat into `outputDir ?? spec.output_dir ?? RETRO_ASSET_OUTPUT_DIR ?? "assets"`. Empty payload is an error. Existing files with the same name are overwritten.
- Output dir resolution: `resolveOutputDir` resolves relative paths against `baseDir` argument -> `RETRO_ASSET_BASE_DIR` -> `process.cwd()`. Env vars are read at call time.
- MCP tools omit `baseDir` so the lib uses `RETRO_ASSET_BASE_DIR` or the server process cwd; the stdio server exits on stdin end/close so clients shutting down don't leave a child process.
- Every MCP tool accepts optional `help: true` (injected in `assetTools`) and returns its mapped guide(s) instead of executing; `get_guide` lists/reads all bundled skills. Keep `helpGuides` and tool descriptions in sync when adding/renaming tools.
- Scope constraint: no BGM/ambience, fonts, parallax backgrounds, title logo, engine transitions, maps or data generation — those are custom/external pipeline assets (metadata + `target` only).
- Version `0.1.0` is in `package.json` only; `src/mcp.ts` reads it from `package.json` at runtime.
- Unit test enforces: compiled runtime copies match `dist/lib/*.js` byte-for-byte, all `skills/*/SKILL.md` parse via `loadBundledSkills`, `retro_asset.mjs` subcommands match all seven asset tools' JSON/results/files, and the MCP server lists all eight tools, serves `get_guide`/`help: true` for every tool, generates a sprite, and returns `isError` on invalid input. Never hand-edit `skills/retro-game-assets/scripts/lib/` or `skills/scale-asset/scripts/lib/`; rerun `npm run build`.
- Keep README tool table, skills, and the MCP tool descriptions in sync with tool schemas and constants when changing the API.
