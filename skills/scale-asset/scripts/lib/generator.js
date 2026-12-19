import fs from "node:fs";
import path from "node:path";
import { encodeSfx } from "./audio.js";
import { NAME_RE } from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { encodeSprite } from "./sprites.js";
import { validateSfxEntry, validateSpriteEntry } from "./validate.js";
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function defaultBaseDir() {
    const envBase = process.env.RETRO_ASSET_BASE_DIR?.trim();
    return envBase ? path.resolve(envBase) : process.cwd();
}
/**
 * Resolve the output directory:
 * explicit argument -> env RETRO_ASSET_OUTPUT_DIR -> "assets", resolved
 * against baseDir (explicit baseDir -> env RETRO_ASSET_BASE_DIR -> cwd).
 */
export function resolveOutputDir(outputDir, baseDir) {
    if (outputDir !== undefined && (typeof outputDir !== "string" || outputDir.trim() === "")) {
        throw new RetroAssetError("outputDir must be a non-empty path string.");
    }
    const base = baseDir !== undefined ? path.resolve(baseDir) : defaultBaseDir();
    const envDefault = process.env.RETRO_ASSET_OUTPUT_DIR?.trim();
    const target = outputDir ?? (envDefault ? envDefault : "assets");
    return path.resolve(base, target);
}
function writeSpriteRecord(spec, encoded, outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, `${spec.name}.png`);
    fs.writeFileSync(file, encoded.buffer);
    return {
        type: "sprite",
        name: spec.name,
        format: "png",
        file,
        outputDir: outDir,
        gridWidth: encoded.gridWidth,
        gridHeight: encoded.gridHeight,
        width: encoded.width,
        height: encoded.height,
        scale: encoded.scale,
        bytes: encoded.buffer.length,
    };
}
function writeSfxRecord(spec, encoded, outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, `${spec.name}.wav`);
    fs.writeFileSync(file, encoded.buffer);
    const primary = spec.freq_start ?? spec.layers?.[0]?.freq_start ?? 0;
    return {
        type: "sfx",
        name: spec.name,
        format: "wav",
        file,
        outputDir: outDir,
        wave: encoded.wave,
        freqStart: primary,
        freqEnd: spec.freq_end ?? spec.layers?.[0]?.freq_end ?? primary,
        duration: encoded.duration,
        volume: spec.volume,
        sampleRate: encoded.sampleRate,
        channels: encoded.channels,
        bitDepth: encoded.bitDepth,
        samples: encoded.samples,
        layers: encoded.layers,
        bytes: encoded.buffer.length,
    };
}
/** Generate one sprite PNG into outputDir. Overwrites an existing file with the same name. */
export function generateSprite(spec, options) {
    const outDir = resolveOutputDir(options?.outputDir, options?.baseDir);
    const encoded = encodeSprite(spec);
    const record = writeSpriteRecord(spec, encoded, outDir);
    return { record, buffer: encoded.buffer };
}
/** Generate one SFX WAV into outputDir. Overwrites an existing file with the same name. */
export function generateSfx(spec, options) {
    const outDir = resolveOutputDir(options?.outputDir, options?.baseDir);
    const encoded = encodeSfx(spec);
    const record = writeSfxRecord(spec, encoded, outDir);
    return { record, buffer: encoded.buffer };
}
/**
 * Generate every payload entry in an asset spec in one run (sprites[] -> PNGs,
 * sfx[] -> WAVs), written flat into the output directory. Mirrors the
 * game-maker generator: metadata keys are ignored, only output_dir / sprites[] /
 * sfx[] are read. All entries are validated before any file is written.
 */
export function generateAsset(spec, options) {
    if (!isPlainObject(spec)) {
        throw new RetroAssetError("Asset spec must be a JSON object.");
    }
    const errors = [];
    const spritesRaw = spec.sprites;
    const sfxRaw = spec.sfx;
    const sprites = Array.isArray(spritesRaw) ? spritesRaw : [];
    const sfx = Array.isArray(sfxRaw) ? sfxRaw : [];
    if (spritesRaw !== undefined && !Array.isArray(spritesRaw)) {
        errors.push('"sprites" must be an array.');
    }
    if (sfxRaw !== undefined && !Array.isArray(sfxRaw)) {
        errors.push('"sfx" must be an array.');
    }
    // validate sprites
    const spriteNames = new Set();
    sprites.forEach((entry, i) => {
        const name = isPlainObject(entry) && typeof entry.name === "string" ? entry.name : "";
        const label = `sprites[${i}]${name ? ` (${name})` : ""}`;
        const result = validateSpriteEntry(entry);
        errors.push(...result.errors.map((e) => `${label}: ${e}`));
        if (NAME_RE.test(name)) {
            if (spriteNames.has(name))
                errors.push(`${label}: duplicate sprite name "${name}".`);
            spriteNames.add(name);
        }
    });
    // validate sfx
    const sfxNames = new Set();
    sfx.forEach((entry, i) => {
        const name = isPlainObject(entry) && typeof entry.name === "string" ? entry.name : "";
        const label = `sfx[${i}]${name ? ` (${name})` : ""}`;
        const result = validateSfxEntry(entry);
        errors.push(...result.errors.map((e) => `${label}: ${e}`));
        if (NAME_RE.test(name)) {
            if (sfxNames.has(name))
                errors.push(`${label}: duplicate SFX name "${name}".`);
            sfxNames.add(name);
        }
    });
    if (spritesRaw === undefined && sfxRaw === undefined) {
        errors.push("Asset spec has no sprites[] or sfx[] payload entries to generate.");
    }
    else if (sprites.length === 0 && sfx.length === 0 && errors.length === 0) {
        errors.push("Asset spec has no sprites[] or sfx[] payload entries to generate.");
    }
    let specOutputDir;
    if (spec.output_dir !== undefined) {
        if (typeof spec.output_dir !== "string" || spec.output_dir.trim() === "") {
            errors.push('"output_dir" must be a non-empty path string.');
        }
        else {
            specOutputDir = spec.output_dir;
        }
    }
    if (errors.length > 0) {
        throw new RetroAssetError(`Invalid asset spec:\n- ${errors.join("\n- ")}`);
    }
    const outDir = resolveOutputDir(options?.outputDir ?? specOutputDir, options?.baseDir);
    const items = [];
    for (const entry of sprites) {
        const sprite = entry;
        const encoded = encodeSprite(sprite);
        const record = writeSpriteRecord(sprite, encoded, outDir);
        items.push({ record, buffer: encoded.buffer });
    }
    for (const entry of sfx) {
        const sound = entry;
        const encoded = encodeSfx(sound);
        const record = writeSfxRecord(sound, encoded, outDir);
        items.push({ record, buffer: encoded.buffer });
    }
    return { outputDir: outDir, records: items.map((i) => i.record), items };
}
//# sourceMappingURL=generator.js.map