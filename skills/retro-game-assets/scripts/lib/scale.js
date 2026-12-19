import { MAX_GRID_SIZE } from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { imageToAssetSpec } from "./image.js";
import { parseHexRgba } from "./sprites.js";
import { validateSpriteEntry } from "./validate.js";
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function resolveFactor(options) {
    const canvas = options.canvas ?? "fixed";
    if (canvas !== "fixed" && canvas !== "scaled") {
        throw new RetroAssetError('canvas must be "fixed" or "scaled".');
    }
    if (options.fit && options.scale !== undefined) {
        throw new RetroAssetError("Provide either scale or fit, not both.");
    }
    if (options.fit)
        return NaN; // resolved from the content bounding box
    if (options.scale === undefined) {
        throw new RetroAssetError("scale (positive factor) or fit: true is required.");
    }
    if (typeof options.scale !== "number" || !Number.isFinite(options.scale) || options.scale <= 0) {
        throw new RetroAssetError(`scale must be a positive number (got ${JSON.stringify(options.scale)}).`);
    }
    return options.scale;
}
function spriteOpaque(sprite) {
    if (Array.isArray(sprite.pixels)) {
        const cache = new Map();
        return (x, y) => {
            const hex = sprite.pixels[y][x];
            let opaque = cache.get(hex);
            if (opaque === undefined) {
                opaque = parseHexRgba(hex)[3] > 0;
                cache.set(hex, opaque);
            }
            return opaque;
        };
    }
    const palette = sprite.palette ?? {};
    const alphaByKey = new Map();
    const alphaForKey = (key) => {
        let opaque = alphaByKey.get(key);
        if (opaque === undefined) {
            const hex = palette[key];
            opaque = hex !== undefined && parseHexRgba(hex)[3] > 0;
            alphaByKey.set(key, opaque);
        }
        return opaque;
    };
    return (x, y) => alphaForKey(sprite.grid[y][x]);
}
function opaqueBBox(sprites) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -1;
    let maxY = -1;
    for (const sprite of sprites) {
        const width = Array.isArray(sprite.pixels) ? sprite.pixels[0].length : sprite.grid[0].length;
        const height = Array.isArray(sprite.pixels) ? sprite.pixels.length : sprite.grid.length;
        const opaque = spriteOpaque(sprite);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (!opaque(x, y))
                    continue;
                if (x < minX)
                    minX = x;
                if (x > maxX)
                    maxX = x;
                if (y < minY)
                    minY = y;
                if (y > maxY)
                    maxY = y;
            }
        }
    }
    if (maxX < 0)
        return null;
    return { minX, minY, maxX, maxY };
}
function fitFactor(sprites) {
    const box = opaqueBBox(sprites);
    if (!box)
        throw new RetroAssetError("Cannot fit: the sprite has no visible (non-transparent) pixels.");
    const first = sprites[0];
    const width = Array.isArray(first.pixels) ? first.pixels[0].length : first.grid[0].length;
    const height = Array.isArray(first.pixels) ? first.pixels.length : first.grid.length;
    const boxW = box.maxX - box.minX + 1;
    const boxH = box.maxY - box.minY + 1;
    return Math.min(width / boxW, height / boxH);
}
function scaleCells(rows, factor, canvas, empty) {
    const srcH = rows.length;
    const srcW = rows[0].length;
    const dstW = canvas === "fixed" ? srcW : Math.max(1, Math.round(srcW * factor));
    const dstH = canvas === "fixed" ? srcH : Math.max(1, Math.round(srcH * factor));
    if (dstW > MAX_GRID_SIZE || dstH > MAX_GRID_SIZE) {
        throw new RetroAssetError(`Scaled grid ${dstW}x${dstH} exceeds the ${MAX_GRID_SIZE}x${MAX_GRID_SIZE} limit.`);
    }
    const out = [];
    for (let y = 0; y < dstH; y++) {
        const sy = canvas === "fixed"
            ? Math.floor((y + 0.5 - dstH / 2) / factor + srcH / 2)
            : Math.floor((y + 0.5) / factor);
        const row = [];
        for (let x = 0; x < dstW; x++) {
            const sx = canvas === "fixed"
                ? Math.floor((x + 0.5 - dstW / 2) / factor + srcW / 2)
                : Math.floor((x + 0.5) / factor);
            if (sx < 0 || sx >= srcW || sy < 0 || sy >= srcH) {
                row.push(empty);
            }
            else {
                row.push(rows[sy][sx]);
            }
        }
        out.push(row);
    }
    return out;
}
/** Scale one sprite entry, preserving its format (pixels[] stays pixels[], palette+grid stays palette+grid). */
export function scaleSpriteEntry(sprite, factor, canvas = "fixed") {
    if (!isPlainObject(sprite))
        throw new RetroAssetError("Sprite entry must be an object.");
    if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0) {
        throw new RetroAssetError(`scale must be a positive number (got ${JSON.stringify(factor)}).`);
    }
    if (canvas !== "fixed" && canvas !== "scaled") {
        throw new RetroAssetError('canvas must be "fixed" or "scaled".');
    }
    const validation = validateSpriteEntry(sprite);
    if (validation.errors.length > 0) {
        throw new RetroAssetError(`Cannot scale invalid sprite: ${validation.errors.join(" ")}`);
    }
    const typed = sprite;
    if (Array.isArray(typed.pixels)) {
        const pixels = scaleCells(typed.pixels, factor, canvas, "#00000000");
        return { ...typed, pixels };
    }
    const gridRows = typed.grid.map((row) => [...row]);
    const scaledRows = scaleCells(gridRows, factor, canvas, ".").map((row) => row.join(""));
    return { ...typed, grid: scaledRows };
}
function resolveScaleFactor(sprites, options) {
    const requested = resolveFactor(options);
    if (options.fit)
        return fitFactor(sprites);
    return requested;
}
/** Scale an asset spec (sprites[]) or a single sprite entry. Returns a new object; metadata is preserved. */
export function scaleAssetSpec(spec, options) {
    if (!isPlainObject(spec))
        throw new RetroAssetError("Asset spec must be a JSON object.");
    const canvas = options.canvas ?? "fixed";
    resolveFactor(options); // validate option combinations before inspecting payload
    if (Array.isArray(spec.sprites)) {
        if (spec.sprites.length === 0) {
            throw new RetroAssetError("Asset spec has no sprites[] payload entries to scale.");
        }
        const source = spec.sprites;
        const factor = resolveScaleFactor(source, options);
        const sprites = source.map((sprite) => scaleSpriteEntry(sprite, factor, canvas));
        const result = { ...spec, sprites };
        if (canvas === "scaled" && typeof spec.grid === "string" && /^\d+\s*x\s*\d+$/i.test(spec.grid)) {
            const first = sprites[0];
            const width = Array.isArray(first.pixels) ? first.pixels[0].length : first.grid[0].length;
            const height = Array.isArray(first.pixels) ? first.pixels.length : first.grid.length;
            result.grid = `${width}x${height}`;
        }
        return result;
    }
    if (spec.grid !== undefined || spec.pixels !== undefined) {
        const factor = resolveScaleFactor([spec], options);
        return scaleSpriteEntry(spec, factor, canvas);
    }
    throw new RetroAssetError("Spec must contain sprites[] or be a single sprite entry with grid/pixels.");
}
/**
 * Scale either a PNG image (converted to a full-color spec first) or an asset spec.
 * By default the logical canvas size stays fixed and content scales around the center.
 */
export function scaleAsset(options) {
    if (!options || typeof options !== "object") {
        throw new RetroAssetError("options must be an object.");
    }
    const hasImage = options.imagePath !== undefined;
    const hasSpec = options.spec !== undefined;
    if (hasImage && hasSpec) {
        throw new RetroAssetError("Provide either imagePath or spec, not both.");
    }
    if (!hasImage && !hasSpec) {
        throw new RetroAssetError("scale_asset requires imagePath (PNG) or spec.");
    }
    if (hasImage) {
        if (typeof options.imagePath !== "string" || options.imagePath.trim() === "") {
            throw new RetroAssetError("imagePath must be a non-empty path string.");
        }
        const baseSpec = imageToAssetSpec({
            imagePath: options.imagePath,
            name: options.name,
            category: options.category,
            palette: options.palette,
            baseDir: options.baseDir,
        });
        return scaleAssetSpec(baseSpec, {
            scale: options.scale,
            fit: options.fit,
            canvas: options.canvas,
        });
    }
    return scaleAssetSpec(options.spec, {
        scale: options.scale,
        fit: options.fit,
        canvas: options.canvas,
    });
}
//# sourceMappingURL=scale.js.map