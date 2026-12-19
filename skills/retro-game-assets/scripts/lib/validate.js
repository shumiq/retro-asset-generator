import { CATEGORY_BY_ID, COLOR_RE, DEFAULT_SCALE, DEFAULT_WAVE, FREQ_CURVES, MAX_CHANNELS, MAX_GRID_SIZE, MAX_OUTPUT_DIM, MAX_PALETTE_KEYS, MAX_SAMPLE_RATE, MAX_SCALE, MAX_SFX_LAYERS, MIN_PALETTE_KEYS, MIN_SAMPLE_RATE, MIN_SCALE, NAME_RE, PIPELINES, PRIORITIES, SAMPLE_RATE, SFX_DURATION_MAX, SFX_DURATION_MIN, SFX_VOLUME_MAX, SFX_VOLUME_MIN, STATUSES, WAVE_TYPES, } from "./constants.js";
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}
function formatList(items, max = 8) {
    if (items.length <= max)
        return items.join(", ");
    return `${items.slice(0, max).join(", ")} (+${items.length - max} more)`;
}
// ---------------------------------------------------------------- sprite
export function validateSpriteEntry(input) {
    const errors = [];
    const warnings = [];
    if (!isPlainObject(input)) {
        errors.push("Sprite entry must be an object.");
        return { errors, warnings };
    }
    const name = input.name;
    if (typeof name !== "string" || !NAME_RE.test(name)) {
        errors.push(`Invalid sprite name ${JSON.stringify(name)}: expected lowercase snake_case ASCII without extension (e.g. "item_coin").`);
    }
    const scale = input.scale;
    if (scale !== undefined &&
        (!isFiniteNumber(scale) || !Number.isInteger(scale) || scale < MIN_SCALE || scale > MAX_SCALE)) {
        errors.push(`scale must be an integer between ${MIN_SCALE} and ${MAX_SCALE} (default ${DEFAULT_SCALE}).`);
    }
    const hasPixels = input.pixels !== undefined;
    const hasGrid = input.grid !== undefined;
    const hasPalette = input.palette !== undefined;
    if (hasPixels) {
        if (hasGrid || hasPalette) {
            errors.push("Sprite entries must use either pixels[] (full RGB/RGBA) or palette + grid, not both.");
            return { errors, warnings };
        }
        const pixels = input.pixels;
        if (!Array.isArray(pixels) || pixels.length === 0) {
            errors.push("pixels must be a non-empty array of rows (each row an array of #RRGGBB/#RRGGBBAA strings).");
            return { errors, warnings };
        }
        let width;
        for (let i = 0; i < pixels.length; i++) {
            const row = pixels[i];
            if (!Array.isArray(row) || row.length === 0) {
                errors.push(`pixels row ${i} must be a non-empty array of color strings.`);
                continue;
            }
            if (width === undefined) {
                width = row.length;
            }
            else if (row.length !== width) {
                errors.push(`pixels row ${i} has length ${row.length}, expected ${width} (all rows must be the same length).`);
            }
            for (let x = 0; x < row.length; x++) {
                const value = row[x];
                if (typeof value !== "string" || !COLOR_RE.test(value)) {
                    errors.push(`pixels[${i}][${x}] is invalid (${JSON.stringify(value)}); expected #RRGGBB or #RRGGBBAA.`);
                }
            }
        }
        const height = pixels.length;
        if (width !== undefined && width > 0) {
            if (width > MAX_GRID_SIZE || height > MAX_GRID_SIZE) {
                errors.push(`grid dimensions ${width}x${height} exceed the ${MAX_GRID_SIZE}x${MAX_GRID_SIZE} limit.`);
            }
            if (isFiniteNumber(scale) &&
                Number.isInteger(scale) &&
                scale >= MIN_SCALE &&
                scale <= MAX_SCALE &&
                (width * scale > MAX_OUTPUT_DIM || height * scale > MAX_OUTPUT_DIM)) {
                errors.push(`output size ${width * scale}x${height * scale} exceeds the ${MAX_OUTPUT_DIM}px limit (reduce grid or scale).`);
            }
        }
        return { errors, warnings };
    }
    const palette = input.palette;
    let paletteKeys = [];
    if (!isPlainObject(palette)) {
        errors.push("palette must be an object mapping single-character keys to #RRGGBB or #RRGGBBAA colors (or use pixels[] for full RGB).");
    }
    else {
        paletteKeys = Object.keys(palette);
        if (paletteKeys.length < MIN_PALETTE_KEYS || paletteKeys.length > MAX_PALETTE_KEYS) {
            errors.push(`palette must have ${MIN_PALETTE_KEYS}-${MAX_PALETTE_KEYS} keys (got ${paletteKeys.length}).`);
        }
        for (const [key, value] of Object.entries(palette)) {
            if (key.length !== 1) {
                errors.push(`palette key ${JSON.stringify(key)} must be a single character.`);
            }
            if (typeof value !== "string" || !COLOR_RE.test(value)) {
                errors.push(`palette color for ${JSON.stringify(key)} is invalid (${JSON.stringify(value)}); expected #RRGGBB or #RRGGBBAA.`);
            }
        }
        if ("." in palette && typeof palette["."] === "string" && palette["."].toLowerCase() !== "#00000000") {
            warnings.push(`palette '.' is usually transparent #00000000 (got ${palette["."]}).`);
        }
    }
    const grid = input.grid;
    if (!Array.isArray(grid) || grid.length === 0) {
        errors.push("grid must be a non-empty array of strings (one per pixel row), or use pixels[] for full RGB.");
        return { errors, warnings };
    }
    let width;
    for (let i = 0; i < grid.length; i++) {
        const row = grid[i];
        if (typeof row !== "string") {
            errors.push(`grid row ${i} is not a string.`);
            continue;
        }
        if (width === undefined) {
            width = row.length;
        }
        else if (row.length !== width) {
            errors.push(`grid row ${i} has length ${row.length}, expected ${width} (all rows must be the same length).`);
        }
    }
    const height = grid.length;
    if (width === 0) {
        errors.push("grid rows must not be empty (width 0).");
    }
    if (width !== undefined && width > 0) {
        if (width > MAX_GRID_SIZE || height > MAX_GRID_SIZE) {
            errors.push(`grid dimensions ${width}x${height} exceed the ${MAX_GRID_SIZE}x${MAX_GRID_SIZE} limit.`);
        }
        if (isFiniteNumber(scale) &&
            Number.isInteger(scale) &&
            scale >= MIN_SCALE &&
            scale <= MAX_SCALE &&
            (width * scale > MAX_OUTPUT_DIM || height * scale > MAX_OUTPUT_DIM)) {
            errors.push(`output size ${width * scale}x${height * scale} exceeds the ${MAX_OUTPUT_DIM}px limit (reduce grid or scale).`);
        }
    }
    const paletteSet = new Set(paletteKeys);
    const missing = new Set();
    for (const row of grid) {
        if (typeof row !== "string")
            continue;
        for (const ch of row) {
            if (ch !== "." && !paletteSet.has(ch))
                missing.add(ch);
        }
    }
    if (missing.size > 0) {
        errors.push(`grid uses characters missing from palette: ${[...missing].sort().join(", ")}.`);
    }
    return { errors, warnings };
}
// ---------------------------------------------------------------- sfx
function validateEnvelope(value, errors, label) {
    if (!isPlainObject(value)) {
        errors.push(`${label}envelope must be an object { attack, decay, sustain, release }.`);
        return;
    }
    for (const key of ["attack", "decay", "release"]) {
        const v = value[key];
        if (v !== undefined && (!isFiniteNumber(v) || v < 0)) {
            errors.push(`${label}envelope.${key} must be a non-negative number of seconds (got ${JSON.stringify(v)}).`);
        }
    }
    const sustain = value.sustain;
    if (sustain !== undefined && (!isFiniteNumber(sustain) || sustain < 0 || sustain > 1)) {
        errors.push(`${label}envelope.sustain must be between 0 and 1 (got ${JSON.stringify(sustain)}).`);
    }
}
function validateModulation(value, key, errors, label) {
    if (!isPlainObject(value)) {
        errors.push(`${label}${key} must be an object { rate, depth }.`);
        return;
    }
    const rate = value.rate;
    if (!isFiniteNumber(rate) || rate <= 0) {
        errors.push(`${label}${key}.rate must be a positive number in Hz (got ${JSON.stringify(rate)}).`);
    }
    const depth = value.depth;
    if (!isFiniteNumber(depth) || depth < 0 || (key === "tremolo" && depth > 1)) {
        errors.push(`${label}${key}.depth must be ${key === "tremolo" ? "between 0 and 1" : "a non-negative number"} (got ${JSON.stringify(depth)}).`);
    }
}
function validateVoiceFields(input, errors, warnings, label, options) {
    const wave = input.wave;
    if (wave !== undefined && (typeof wave !== "string" || !WAVE_TYPES.includes(wave))) {
        errors.push(`${label}wave must be one of ${WAVE_TYPES.join(", ")} (default ${DEFAULT_WAVE}); got ${JSON.stringify(wave)}.`);
    }
    const freqStart = input.freq_start;
    if (freqStart === undefined) {
        if (options.requireFreq) {
            errors.push(`${label}freq_start is required and must be a positive number in Hz.`);
        }
    }
    else if (!isFiniteNumber(freqStart) || freqStart <= 0) {
        errors.push(`${label}freq_start must be a positive number in Hz (got ${JSON.stringify(freqStart)}).`);
    }
    else if (freqStart > options.nyquist) {
        warnings.push(`${label}freq_start ${freqStart} Hz is above Nyquist (${options.nyquist} Hz) and will alias.`);
    }
    const freqEnd = input.freq_end;
    if (freqEnd !== undefined) {
        if (!isFiniteNumber(freqEnd) || freqEnd <= 0) {
            errors.push(`${label}freq_end must be a positive number in Hz (got ${JSON.stringify(freqEnd)}).`);
        }
        else if (freqEnd > options.nyquist) {
            warnings.push(`${label}freq_end ${freqEnd} Hz is above Nyquist (${options.nyquist} Hz) and will alias.`);
        }
    }
    const curve = input.freq_curve;
    if (curve !== undefined && (typeof curve !== "string" || !FREQ_CURVES.includes(curve))) {
        errors.push(`${label}freq_curve must be one of ${FREQ_CURVES.join(", ")} (got ${JSON.stringify(curve)}).`);
    }
    const duty = input.duty;
    if (duty !== undefined && (!isFiniteNumber(duty) || duty <= 0 || duty >= 1)) {
        errors.push(`${label}duty must be strictly between 0 and 1 (got ${JSON.stringify(duty)}).`);
    }
    const duration = input.duration;
    if (duration === undefined) {
        if (options.requireDuration) {
            errors.push(`${label}duration is required and must be between ${SFX_DURATION_MIN} and ${SFX_DURATION_MAX} seconds.`);
        }
    }
    else if (!isFiniteNumber(duration) || duration < SFX_DURATION_MIN || duration > SFX_DURATION_MAX) {
        errors.push(`${label}duration must be between ${SFX_DURATION_MIN} and ${SFX_DURATION_MAX} seconds (got ${JSON.stringify(duration)}).`);
    }
    const volume = input.volume;
    if (volume === undefined) {
        if (options.requireVolume) {
            errors.push(`${label}volume is required and must be between ${SFX_VOLUME_MIN} and ${SFX_VOLUME_MAX}.`);
        }
    }
    else if (!isFiniteNumber(volume) || volume < SFX_VOLUME_MIN || volume > SFX_VOLUME_MAX) {
        errors.push(`${label}volume must be between ${SFX_VOLUME_MIN} and ${SFX_VOLUME_MAX} (got ${JSON.stringify(volume)}).`);
    }
    if (input.envelope !== undefined)
        validateEnvelope(input.envelope, errors, label);
    if (input.vibrato !== undefined)
        validateModulation(input.vibrato, "vibrato", errors, label);
    if (input.tremolo !== undefined)
        validateModulation(input.tremolo, "tremolo", errors, label);
    const pan = input.pan;
    if (pan !== undefined && (!isFiniteNumber(pan) || pan < -1 || pan > 1)) {
        errors.push(`${label}pan must be between -1 and 1 (got ${JSON.stringify(pan)}).`);
    }
    const seed = input.seed;
    if (seed !== undefined && (!isFiniteNumber(seed) || !Number.isInteger(seed) || seed < 0)) {
        errors.push(`${label}seed must be a non-negative integer (got ${JSON.stringify(seed)}).`);
    }
    if (options.allowOffset) {
        const offset = input.offset;
        if (offset !== undefined && (!isFiniteNumber(offset) || offset < 0)) {
            errors.push(`${label}offset must be a non-negative number of seconds (got ${JSON.stringify(offset)}).`);
        }
    }
}
export function validateSfxEntry(input) {
    const errors = [];
    const warnings = [];
    if (!isPlainObject(input)) {
        errors.push("SFX entry must be an object.");
        return { errors, warnings };
    }
    const name = input.name;
    if (typeof name !== "string" || !NAME_RE.test(name)) {
        errors.push(`Invalid SFX name ${JSON.stringify(name)}: expected lowercase snake_case ASCII without extension (e.g. "sfx_coin_pickup").`);
    }
    const sampleRate = input.sample_rate;
    let effectiveRate = SAMPLE_RATE;
    if (sampleRate !== undefined &&
        (!isFiniteNumber(sampleRate) ||
            !Number.isInteger(sampleRate) ||
            sampleRate < MIN_SAMPLE_RATE ||
            sampleRate > MAX_SAMPLE_RATE)) {
        errors.push(`sample_rate must be an integer between ${MIN_SAMPLE_RATE} and ${MAX_SAMPLE_RATE} Hz (got ${JSON.stringify(sampleRate)}).`);
    }
    else if (sampleRate !== undefined) {
        effectiveRate = sampleRate;
    }
    const channels = input.channels;
    if (channels !== undefined && (!isFiniteNumber(channels) || !Number.isInteger(channels) || channels < 1 || channels > MAX_CHANNELS)) {
        errors.push(`channels must be 1 (mono) or ${MAX_CHANNELS} (stereo) (got ${JSON.stringify(channels)}).`);
    }
    const layers = input.layers;
    let hasLayers = false;
    if (layers !== undefined) {
        if (!Array.isArray(layers) || layers.length === 0) {
            errors.push("layers must be a non-empty array of voice objects when provided.");
        }
        else if (layers.length > MAX_SFX_LAYERS) {
            errors.push(`layers must have at most ${MAX_SFX_LAYERS} entries (got ${layers.length}).`);
        }
        else {
            hasLayers = true;
            layers.forEach((layer, i) => {
                const label = `layers[${i}]: `;
                if (!isPlainObject(layer)) {
                    errors.push(`${label}layer must be an object.`);
                    return;
                }
                if (layer.layers !== undefined) {
                    errors.push(`${label}nested layers are not supported.`);
                }
                validateVoiceFields(layer, errors, warnings, label, {
                    requireFreq: true,
                    requireDuration: false,
                    requireVolume: false,
                    nyquist: effectiveRate / 2,
                    allowOffset: true,
                });
            });
        }
    }
    validateVoiceFields(input, errors, warnings, "", {
        requireFreq: !hasLayers,
        requireDuration: true,
        requireVolume: true,
        nyquist: effectiveRate / 2,
        allowOffset: false,
    });
    return { errors, warnings };
}
// ---------------------------------------------------------------- frames
function expectedFrameNames(assetName, frames) {
    const errors = [];
    if (typeof frames.pattern === "string") {
        const count = frames.count;
        if (!isFiniteNumber(count) || !Number.isInteger(count) || count < 1) {
            errors.push('frames.count must be a positive integer when frames.pattern is used.');
            return { names: undefined, errors };
        }
        const dirs = frames.dirs === undefined
            ? [null]
            : Array.isArray(frames.dirs) && frames.dirs.length > 0
                ? frames.dirs.map((d) => String(d))
                : null;
        if (dirs === null) {
            errors.push("frames.dirs must be a non-empty array of direction strings when provided.");
            return { names: undefined, errors };
        }
        const names = [];
        for (const dir of dirs) {
            for (let i = 0; i < count; i++) {
                let name = frames.pattern
                    .replaceAll("<base>", assetName ?? "")
                    .replaceAll("<frame>", String(i));
                if (dir !== null)
                    name = name.replaceAll("<dir>", dir);
                names.push(name);
            }
        }
        if (names.some((n) => /<[^>]+>/.test(n))) {
            errors.push("frames.pattern contains a placeholder that cannot be expanded (use <base>, <dir>, <frame>).");
            return { names: undefined, errors };
        }
        return { names, errors };
    }
    if (Array.isArray(frames.patterns)) {
        const names = [];
        for (const entry of frames.patterns) {
            if (typeof entry !== "string") {
                errors.push("frames.patterns entries must be strings.");
                continue;
            }
            const match = entry.match(/^(.*?)\s*\((\d+)\)\s*$/);
            const pattern = (match ? match[1] : entry).trim();
            const count = match ? Number(match[2]) : 1;
            if (!match && pattern.includes("<frame>")) {
                errors.push(`frames pattern "${entry}" needs a count suffix like "(3)".`);
                continue;
            }
            for (let i = 0; i < count; i++) {
                names.push(pattern
                    .replaceAll("<base>", assetName ?? "")
                    .replaceAll("<dir>", "")
                    .replaceAll("<frame>", String(i)));
            }
        }
        if (names.some((n) => /<[^>]+>/.test(n))) {
            errors.push("frames.patterns contains a placeholder that cannot be expanded (use <base>, <frame>).");
            return { names: undefined, errors };
        }
        return { names, errors };
    }
    errors.push('frames must define either "pattern" (+ count, optional dirs) or "patterns".');
    return { names: undefined, errors };
}
// ---------------------------------------------------------------- asset spec
export function validateAssetSpec(input) {
    const errors = [];
    const warnings = [];
    const summary = {
        spriteCount: 0,
        sfxCount: 0,
        files: [],
        gridSizes: [],
    };
    if (!isPlainObject(input)) {
        errors.push("Asset spec must be a JSON object.");
        return { valid: false, summary, errors, warnings };
    }
    // ---- metadata
    const assetName = typeof input.name === "string" ? input.name : undefined;
    if (!assetName || !NAME_RE.test(assetName)) {
        errors.push(`Invalid or missing "name" (${JSON.stringify(input.name)}): expected lowercase snake_case like "item_coin"; it must equal the spec file base name.`);
    }
    else {
        summary.name = assetName;
    }
    const categoryId = input.category;
    const category = typeof categoryId === "string" ? CATEGORY_BY_ID.get(categoryId) : undefined;
    if (!category) {
        errors.push(`Invalid or missing "category" (${JSON.stringify(categoryId)}): expected one of ${[...CATEGORY_BY_ID.keys()].join(", ")}.`);
    }
    else {
        summary.category = category.id;
    }
    const priority = input.priority;
    if (priority === undefined) {
        warnings.push('Missing "priority" (mvp|core|polish).');
    }
    else if (typeof priority !== "string" || !(priority in PRIORITIES)) {
        errors.push(`Invalid "priority" ${JSON.stringify(priority)}: expected one of ${Object.keys(PRIORITIES).join(", ")}.`);
    }
    else {
        summary.priority = priority;
    }
    const status = input.status;
    if (status === undefined) {
        warnings.push('Missing "status" (planned|spec|wip|done).');
    }
    else if (typeof status !== "string" || !(status in STATUSES)) {
        errors.push(`Invalid "status" ${JSON.stringify(status)}: expected one of ${Object.keys(STATUSES).join(", ")}.`);
    }
    else {
        summary.status = status;
    }
    let pipelineOverride;
    if (input.pipeline !== undefined) {
        if (typeof input.pipeline !== "string" || !(input.pipeline in PIPELINES)) {
            errors.push(`Invalid "pipeline" ${JSON.stringify(input.pipeline)}: expected one of ${Object.keys(PIPELINES).join(", ")}.`);
        }
        else {
            pipelineOverride = input.pipeline;
        }
    }
    const spritesRaw = input.sprites;
    const sfxRaw = input.sfx;
    const sprites = Array.isArray(spritesRaw) ? spritesRaw : [];
    const sfx = Array.isArray(sfxRaw) ? sfxRaw : [];
    if (spritesRaw !== undefined && !Array.isArray(spritesRaw)) {
        errors.push('"sprites" must be an array.');
    }
    if (sfxRaw !== undefined && !Array.isArray(sfxRaw)) {
        errors.push('"sfx" must be an array.');
    }
    const resolvedPipeline = pipelineOverride ?? category?.pipeline;
    if (resolvedPipeline)
        summary.pipeline = resolvedPipeline;
    // ---- custom / external assets
    if (resolvedPipeline === "custom" || resolvedPipeline === "external") {
        if (typeof input.target !== "string" || input.target.trim() === "") {
            errors.push('Custom/external assets require "target" (final output path or "engine").');
        }
        else {
            summary.files.push(input.target);
        }
        if (input.output_dir !== undefined) {
            errors.push('Custom/external assets must not have "output_dir".');
        }
        if (sprites.length > 0 || sfx.length > 0) {
            errors.push("Custom/external assets must not include sprites[] or sfx[] payload.");
        }
        if (status === "spec") {
            errors.push('status "spec" requires a generator payload; custom/external assets stay "planned" until sourced.');
        }
        summary.spriteCount = sprites.length;
        summary.sfxCount = sfx.length;
        return { valid: errors.length === 0, summary, errors, warnings };
    }
    // ---- no category: still validate payload entries generically
    if (!category) {
        sprites.forEach((entry, i) => {
            const result = validateSpriteEntry(entry);
            const label = `sprites[${i}]`;
            errors.push(...result.errors.map((e) => `${label}: ${e}`));
            warnings.push(...result.warnings.map((w) => `${label}: ${w}`));
        });
        sfx.forEach((entry, i) => {
            const result = validateSfxEntry(entry);
            const label = `sfx[${i}]`;
            errors.push(...result.errors.map((e) => `${label}: ${e}`));
            warnings.push(...result.warnings.map((w) => `${label}: ${w}`));
        });
        summary.spriteCount = sprites.length;
        summary.sfxCount = sfx.length;
        return { valid: false, summary, errors, warnings };
    }
    // ---- generator-backed assets
    const outputDir = input.output_dir;
    if (typeof outputDir !== "string" || outputDir.trim() === "") {
        errors.push(`Generator-backed assets require "output_dir" (expected "${category.outputDir}").`);
    }
    else if (outputDir.replace(/\\/g, "/").replace(/\/+$/, "") !== category.outputDir) {
        errors.push(`"output_dir" is ${JSON.stringify(outputDir)} but category "${category.id}" expects "${category.outputDir}".`);
    }
    const isAudioCategory = category.id === "audio-sfx";
    if (isAudioCategory) {
        if (sprites.length > 0) {
            errors.push('audio-sfx assets use "sfx[]" payload, not "sprites[]".');
        }
        const names = new Set();
        sfx.forEach((entry, i) => {
            const result = validateSfxEntry(entry);
            const entryName = isPlainObject(entry) && typeof entry.name === "string" ? entry.name : undefined;
            const label = `sfx[${i}]${entryName ? ` (${entryName})` : ""}`;
            errors.push(...result.errors.map((e) => `${label}: ${e}`));
            warnings.push(...result.warnings.map((w) => `${label}: ${w}`));
            if (entryName && NAME_RE.test(entryName)) {
                if (names.has(entryName))
                    errors.push(`${label}: duplicate SFX name "${entryName}".`);
                names.add(entryName);
                summary.files.push(`${entryName}.wav`);
                if (assetName && NAME_RE.test(assetName)) {
                    if (sfx.length === 1 && entryName !== assetName) {
                        errors.push(`${label}: payload name "${entryName}" must match asset name "${assetName}".`);
                    }
                    else if (sfx.length > 1 && entryName !== assetName && !entryName.startsWith(`${assetName}_`)) {
                        errors.push(`${label}: payload name "${entryName}" must equal asset name "${assetName}" or start with "${assetName}_".`);
                    }
                }
            }
        });
        summary.sfxCount = sfx.length;
    }
    else {
        if (sfx.length > 0) {
            errors.push(`Category "${category.id}" uses "sprites[]" payload, not "sfx[]".`);
        }
        const assetGridMatch = typeof input.grid === "string" ? input.grid.match(/^(\d+)\s*x\s*(\d+)$/i) : null;
        const declaredGrid = assetGridMatch
            ? { width: Number(assetGridMatch[1]), height: Number(assetGridMatch[2]) }
            : undefined;
        const sizeSet = new Set();
        const names = new Set();
        const actualNames = [];
        sprites.forEach((entry, i) => {
            const result = validateSpriteEntry(entry);
            const entryName = isPlainObject(entry) && typeof entry.name === "string" ? entry.name : undefined;
            const label = `sprites[${i}]${entryName ? ` (${entryName})` : ""}`;
            errors.push(...result.errors.map((e) => `${label}: ${e}`));
            warnings.push(...result.warnings.map((w) => `${label}: ${w}`));
            if (!isPlainObject(entry))
                return;
            if (entryName && NAME_RE.test(entryName)) {
                if (names.has(entryName))
                    errors.push(`${label}: duplicate sprite name "${entryName}".`);
                names.add(entryName);
                actualNames.push(entryName);
                summary.files.push(`${entryName}.png`);
            }
            const grid = entry.grid;
            if (Array.isArray(grid) && grid.length > 0 && typeof grid[0] === "string") {
                const width = grid[0].length;
                const height = grid.length;
                if (width > 0 && height > 0) {
                    sizeSet.add(`${width}x${height}`);
                    if (declaredGrid && (width !== declaredGrid.width || height !== declaredGrid.height)) {
                        errors.push(`${label}: grid is ${width}x${height} but asset declares grid "${String(input.grid)}" (${declaredGrid.width}x${declaredGrid.height}).`);
                    }
                }
            }
        });
        if (sizeSet.size > 1) {
            errors.push(`All frames must share identical dimensions; found ${[...sizeSet].join(", ")}.`);
        }
        summary.gridSizes = [...sizeSet];
        if (sprites.length > 0) {
            if (input.frames !== undefined) {
                if (!isPlainObject(input.frames)) {
                    errors.push('"frames" must be an object.');
                }
                else {
                    const expected = expectedFrameNames(assetName, input.frames);
                    errors.push(...expected.errors);
                    if (expected.names) {
                        const expectedSet = new Set(expected.names);
                        const actualSet = new Set(actualNames);
                        const missing = expected.names.filter((n) => !actualSet.has(n));
                        const extra = actualNames.filter((n) => !expectedSet.has(n));
                        if (missing.length > 0) {
                            if (status === "wip") {
                                warnings.push(`frames declares not-yet-generated sprite frame(s): ${formatList(missing)} (allowed for status "wip").`);
                            }
                            else {
                                errors.push(`frames declares missing sprite frame(s): ${formatList(missing)}.`);
                            }
                        }
                        if (extra.length > 0) {
                            errors.push(`Payload has sprite frame(s) not declared by frames: ${formatList(extra)}.`);
                        }
                    }
                }
            }
            else if (sprites.length === 1) {
                const onlyName = isPlainObject(sprites[0]) && typeof sprites[0].name === "string" ? sprites[0].name : undefined;
                if (assetName && NAME_RE.test(assetName) && onlyName && onlyName !== assetName) {
                    errors.push(`Payload name "${onlyName}" must match asset name "${assetName}".`);
                }
            }
            else {
                errors.push("Animated sets with multiple sprites require frames metadata documenting the frame naming.");
            }
        }
        summary.spriteCount = sprites.length;
    }
    // ---- payload required for spec/done
    const hasPayload = isAudioCategory ? sfx.length > 0 : sprites.length > 0;
    if ((status === "spec" || status === "done") && !hasPayload) {
        errors.push(`status "${status}" requires a non-empty "${isAudioCategory ? "sfx" : "sprites"}" payload.`);
    }
    // de-duplicate files in summary
    summary.files = [...new Set(summary.files)];
    return { valid: errors.length === 0, summary, errors, warnings };
}
//# sourceMappingURL=validate.js.map