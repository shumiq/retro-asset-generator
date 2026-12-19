import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  CATEGORY_BY_ID,
  DEFAULT_SCALE,
  MAX_PALETTE_KEYS,
  MAX_SCALE,
  MIN_SCALE,
  NAME_RE,
  PALETTE,
} from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { parseHexRgba, type SpriteSpec } from "./sprites.js";
import { validateAssetSpec } from "./validate.js";

// ---------------------------------------------------------------- PNG decode

export interface DecodedImage {
  width: number;
  height: number;
  /** Row-major RGBA pixels, 4 bytes per pixel. */
  pixels: Buffer;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_SOURCE_DIM = 8192;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function readSample(row: Buffer, x: number, bitDepth: number): number {
  if (bitDepth === 8) return row[x];
  const bitOffset = x * bitDepth;
  const byte = row[bitOffset >> 3];
  const shift = 8 - bitDepth - (bitOffset & 7);
  return (byte >> shift) & ((1 << bitDepth) - 1);
}

/**
 * Decode a non-interlaced PNG into 8-bit RGBA pixels.
 * Supports 8-bit grayscale/RGB/indexed/gray+alpha/RGBA plus 1/2/4-bit
 * grayscale and indexed images, filters 0-4, PLTE and tRNS.
 */
export function decodePng(buffer: Buffer): DecodedImage {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new RetroAssetError("Input file is not a PNG.");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let sawIhdr = false;
  let plte: Buffer | undefined;
  let trns: Buffer | undefined;
  const idat: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    if (offset + 12 + length > buffer.length) {
      throw new RetroAssetError("Truncated PNG chunk.");
    }
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      if (length !== 13) throw new RetroAssetError("Invalid PNG IHDR chunk.");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) {
        throw new RetroAssetError("Unsupported PNG compression or filter method.");
      }
      interlace = data[12];
      sawIhdr = true;
    } else if (type === "PLTE") {
      plte = Buffer.from(data);
    } else if (type === "tRNS") {
      trns = Buffer.from(data);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  if (!sawIhdr) throw new RetroAssetError("Invalid PNG: missing IHDR chunk.");
  if (width === 0 || height === 0 || width > MAX_SOURCE_DIM || height > MAX_SOURCE_DIM) {
    throw new RetroAssetError(
      `Unsupported PNG dimensions ${width}x${height} (max ${MAX_SOURCE_DIM}x${MAX_SOURCE_DIM}).`,
    );
  }
  if (interlace !== 0) {
    throw new RetroAssetError("Interlaced PNGs are not supported; re-save the image without interlacing.");
  }
  if (idat.length === 0) throw new RetroAssetError("Invalid PNG: missing IDAT image data.");

  let channels: number;
  switch (colorType) {
    case 0:
      channels = 1;
      break;
    case 2:
      channels = 3;
      break;
    case 3:
      channels = 1;
      break;
    case 4:
      channels = 2;
      break;
    case 6:
      channels = 4;
      break;
    default:
      throw new RetroAssetError(`Unsupported PNG color type ${colorType}.`);
  }
  if (bitDepth === 16) {
    throw new RetroAssetError("16-bit PNGs are not supported; convert the image to 8-bit.");
  }
  const subByte = bitDepth === 1 || bitDepth === 2 || bitDepth === 4;
  if (bitDepth !== 8 && !(subByte && (colorType === 0 || colorType === 3))) {
    throw new RetroAssetError(`Unsupported PNG bit depth ${bitDepth} for color type ${colorType}.`);
  }
  if (colorType === 3 && !plte) {
    throw new RetroAssetError("Invalid PNG: indexed image is missing a PLTE chunk.");
  }

  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const filterBpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) {
    throw new RetroAssetError("Invalid PNG: truncated image data.");
  }

  const pixels = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart];
    const scan = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const row = Buffer.alloc(stride);

    for (let i = 0; i < stride; i++) {
      const a = i >= filterBpp ? row[i - filterBpp] : 0;
      const b = prev[i];
      const c = i >= filterBpp ? prev[i - filterBpp] : 0;
      const v = scan[i];
      let value: number;
      switch (filterType) {
        case 0:
          value = v;
          break;
        case 1:
          value = (v + a) & 0xff;
          break;
        case 2:
          value = (v + b) & 0xff;
          break;
        case 3:
          value = (v + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          value = (v + paeth(a, b, c)) & 0xff;
          break;
        default:
          throw new RetroAssetError(`Unsupported PNG filter type ${filterType}.`);
      }
      row[i] = value;
    }
    prev = row;

    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      if (colorType === 6) {
        const p = x * 4;
        pixels[out] = row[p];
        pixels[out + 1] = row[p + 1];
        pixels[out + 2] = row[p + 2];
        pixels[out + 3] = row[p + 3];
      } else if (colorType === 2) {
        const p = x * 3;
        const r = row[p];
        const g = row[p + 1];
        const b = row[p + 2];
        let alpha = 255;
        if (
          trns &&
          trns.length >= 6 &&
          trns.readUInt16BE(0) === r &&
          trns.readUInt16BE(2) === g &&
          trns.readUInt16BE(4) === b
        ) {
          alpha = 0;
        }
        pixels[out] = r;
        pixels[out + 1] = g;
        pixels[out + 2] = b;
        pixels[out + 3] = alpha;
      } else if (colorType === 4) {
        const p = x * 2;
        const v = row[p];
        pixels[out] = v;
        pixels[out + 1] = v;
        pixels[out + 2] = v;
        pixels[out + 3] = row[p + 1];
      } else if (colorType === 0) {
        const sample = readSample(row, x, bitDepth);
        const v = bitDepth === 8 ? sample : Math.round((sample * 255) / ((1 << bitDepth) - 1));
        const alpha = trns && trns.length >= 2 && trns.readUInt16BE(0) === sample ? 0 : 255;
        pixels[out] = v;
        pixels[out + 1] = v;
        pixels[out + 2] = v;
        pixels[out + 3] = alpha;
      } else {
        if (!plte) throw new RetroAssetError("Invalid PNG: indexed image is missing a PLTE chunk.");
        const idx = readSample(row, x, bitDepth);
        if (idx * 3 + 2 >= plte.length) {
          throw new RetroAssetError(`Invalid PNG: palette index ${idx} out of range.`);
        }
        pixels[out] = plte[idx * 3];
        pixels[out + 1] = plte[idx * 3 + 1];
        pixels[out + 2] = plte[idx * 3 + 2];
        pixels[out + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }

  return { width, height, pixels };
}

// ---------------------------------------------------------------- color helpers

type RGBA = [number, number, number, number];

const SWEETIE_COLORS = Object.entries(PALETTE)
  .filter(([key]) => key !== ".")
  .map(([key, hex]) => ({ key, hex, rgba: parseHexRgba(hex) as RGBA }));
const SWEETIE_BY_KEY = new Map(SWEETIE_COLORS.map((c) => [c.key, c]));
const SWEETIE_ORDER = new Map(SWEETIE_COLORS.map((c, i) => [c.key, i]));
const SWEETIE_BY_HEX = new Map(SWEETIE_COLORS.map((c) => [c.hex.toLowerCase(), c.key]));
const SWEETIE_KEYS = new Set(SWEETIE_COLORS.map((c) => c.key));
const CANDIDATE_KEYS: string[] = (() => {
  const keys = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"].filter(
    (ch) => !SWEETIE_KEYS.has(ch),
  );
  const used = new Set(keys);
  const addRange = (from: number, to: number) => {
    for (let cp = from; cp <= to && keys.length < MAX_PALETTE_KEYS; cp++) {
      const ch = String.fromCharCode(cp);
      if (ch === "." || SWEETIE_KEYS.has(ch) || used.has(ch) || /\s/.test(ch)) continue;
      used.add(ch);
      keys.push(ch);
    }
  };
  addRange(33, 0x24f);
  addRange(0x370, 0x3ff);
  return keys;
})();

function pixelHex(rgba: RGBA): string {
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(rgba[0])}${hex(rgba[1])}${hex(rgba[2])}${rgba[3] === 255 ? "" : hex(rgba[3])}`;
}

/** Redmean-weighted RGB distance (small, deterministic, better than plain RGB). */
function rgbDistance(a: RGBA, b: RGBA): number {
  const rmean = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return (
    (2 + rmean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rmean) / 256) * db * db
  );
}

function rgbaDistance(a: RGBA, b: RGBA): number {
  return rgbDistance(a, b) + 2 * (a[3] - b[3]) ** 2;
}

// ---------------------------------------------------------------- scale/grid

function isUniformBlocks(image: DecodedImage, block: number): boolean {
  const { width, height, pixels } = image;
  for (let y = 0; y < height; y++) {
    const by = y - (y % block);
    for (let x = 0; x < width; x++) {
      const bx = x - (x % block);
      const i = (y * width + x) * 4;
      const j = (by * width + bx) * 4;
      if (
        pixels[i] !== pixels[j] ||
        pixels[i + 1] !== pixels[j + 1] ||
        pixels[i + 2] !== pixels[j + 2] ||
        pixels[i + 3] !== pixels[j + 3]
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Largest k (1-32) dividing both dimensions where every k x k block is uniform. */
function detectScale(image: DecodedImage): number {
  const max = Math.min(MAX_SCALE, image.width, image.height);
  for (let k = max; k >= 2; k--) {
    if (image.width % k !== 0 || image.height % k !== 0) continue;
    if (isUniformBlocks(image, k)) return k;
  }
  return 1;
}

function regionColor(image: DecodedImage, x0: number, y0: number, x1: number, y1: number): RGBA {
  const counts = new Map<string, { rgba: RGBA; count: number }>();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const rgba: RGBA = [image.pixels[i], image.pixels[i + 1], image.pixels[i + 2], image.pixels[i + 3]];
      const hex = pixelHex(rgba);
      const existing = counts.get(hex);
      if (existing) existing.count++;
      else counts.set(hex, { rgba, count: 1 });
    }
  }
  let bestHex = "";
  let best: { rgba: RGBA; count: number } | undefined;
  for (const [hex, entry] of counts) {
    if (!best || entry.count > best.count || (entry.count === best.count && hex < bestHex)) {
      best = entry;
      bestHex = hex;
    }
  }
  return best ? best.rgba : [0, 0, 0, 0];
}

/** Resample to gridWidth x gridHeight using majority color per source region. */
function resampleImage(image: DecodedImage, gridWidth: number, gridHeight: number): RGBA[] {
  const cells: RGBA[] = [];
  for (let gy = 0; gy < gridHeight; gy++) {
    const y0 = Math.floor((gy * image.height) / gridHeight);
    const y1 = Math.min(image.height, Math.max(y0 + 1, Math.floor(((gy + 1) * image.height) / gridHeight)));
    for (let gx = 0; gx < gridWidth; gx++) {
      const x0 = Math.floor((gx * image.width) / gridWidth);
      const x1 = Math.min(image.width, Math.max(x0 + 1, Math.floor(((gx + 1) * image.width) / gridWidth)));
      cells.push(regionColor(image, x0, y0, x1, y1));
    }
  }
  return cells;
}

// ---------------------------------------------------------------- palette modes

function convertProject(cells: RGBA[]): { palette: Record<string, string>; keys: string[] } {
  const counts = new Map<string, number>();
  const cellKeys: string[] = [];
  for (const cell of cells) {
    if (cell[3] < 128) {
      cellKeys.push(".");
      continue;
    }
    let best = SWEETIE_COLORS[0];
    let bestDist = rgbDistance(cell, best.rgba);
    for (let i = 1; i < SWEETIE_COLORS.length; i++) {
      const d = rgbDistance(cell, SWEETIE_COLORS[i].rgba);
      if (d < bestDist) {
        best = SWEETIE_COLORS[i];
        bestDist = d;
      }
    }
    cellKeys.push(best.key);
    counts.set(best.key, (counts.get(best.key) ?? 0) + 1);
  }

  const kept = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || SWEETIE_ORDER.get(a[0])! - SWEETIE_ORDER.get(b[0])!)
    .slice(0, MAX_PALETTE_KEYS - 1)
    .map(([key]) => key);
  const keptSet = new Set(kept);
  const remap = new Map<string, string>();
  if (kept.length > 0) {
    for (const key of counts.keys()) {
      if (keptSet.has(key)) continue;
      const color = SWEETIE_BY_KEY.get(key)!;
      let bestKey = kept[0];
      let bestDist = rgbDistance(color.rgba, SWEETIE_BY_KEY.get(kept[0])!.rgba);
      for (const k of kept.slice(1)) {
        const d = rgbDistance(color.rgba, SWEETIE_BY_KEY.get(k)!.rgba);
        if (d < bestDist) {
          bestDist = d;
          bestKey = k;
        }
      }
      remap.set(key, bestKey);
    }
  }

  const keys = cellKeys.map((k) => (k === "." ? "." : (remap.get(k) ?? k)));
  const palette: Record<string, string> = { ".": "#00000000" };
  for (const key of kept) palette[key] = PALETTE[key];
  return { palette, keys };
}

function convertFull(cells: RGBA[]): string[] {
  return cells.map((cell) => pixelHex(cell));
}

function convertExtract(cells: RGBA[]): { palette: Record<string, string>; keys: string[] } {
  const counts = new Map<string, number>();
  const cellHex: string[] = [];
  for (const cell of cells) {
    if (cell[3] === 0) {
      cellHex.push(".");
      continue;
    }
    const hex = pixelHex(cell);
    cellHex.push(hex);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }

  const kept = [...counts.keys()]
    .sort((a, b) => counts.get(b)! - counts.get(a)! || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_PALETTE_KEYS - 1);
  const keptSet = new Set(kept);
  const keptRgba = kept.map((hex) => parseHexRgba(hex) as RGBA);
  const remap = new Map<string, string>();
  if (kept.length > 0) {
    for (const hex of counts.keys()) {
      if (keptSet.has(hex)) continue;
      const rgba = parseHexRgba(hex) as RGBA;
      let bestIdx = 0;
      let bestDist = rgbaDistance(rgba, keptRgba[0]);
      for (let i = 1; i < kept.length; i++) {
        const d = rgbaDistance(rgba, keptRgba[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      remap.set(hex, kept[bestIdx]);
    }
  }

  const palette: Record<string, string> = { ".": "#00000000" };
  const hexToKey = new Map<string, string>();
  let candidateIndex = 0;
  for (const hex of kept) {
    const sweetieKey = SWEETIE_BY_HEX.get(hex);
    let key: string;
    if (sweetieKey) {
      key = sweetieKey;
    } else {
      key = CANDIDATE_KEYS[candidateIndex++];
      if (!key) throw new RetroAssetError("Unable to allocate palette keys for extracted colors.");
    }
    hexToKey.set(hex, key);
    palette[key] = hex;
  }

  const keys = cellHex.map((hex) =>
    hex === "." ? "." : hexToKey.get(remap.get(hex) ?? hex)!,
  );
  return { palette, keys };
}

// ---------------------------------------------------------------- image -> spec

export type PaletteMode = "full" | "extract" | "project";

export interface ImageToSpecOptions {
  /** Source PNG path; relative paths resolve against baseDir. */
  imagePath: string;
  /** Asset/sprite name; defaults to the image file base name. */
  name?: string;
  /** Asset category; inferred from the name prefix when omitted. */
  category?: string;
  /** Target logical grid "WxH"; defaults to the image size divided by the scale. */
  grid?: string;
  /** Output upscale factor 1-32; defaults to the detected uniform block scale. */
  scale?: number;
  /** "full" (default) preserves every RGBA pixel; "extract" builds an indexed palette; "project" snaps to Sweetie 16. */
  palette?: PaletteMode;
  /** Base directory for resolving a relative imagePath. */
  baseDir?: string;
}

export interface ImageAssetSpec {
  name: string;
  category: string;
  priority: string;
  status: string;
  grid: string;
  output_dir: string;
  sprites: SpriteSpec[];
}

const PREFIX_CATEGORY: Record<string, string> = {
  tile: "world",
  prop: "world",
  overlay: "world",
  chr: "characters",
  npc: "characters",
  enemy: "characters",
  boss: "characters",
  portrait: "characters",
  emote: "characters",
  item: "items",
  icon: "ui",
  ui: "ui",
  marker: "ui",
  hud: "hud",
  vfx: "effects",
  particle: "effects",
  transition: "effects",
};
const SPRITE_CATEGORIES = ["world", "characters", "items", "ui", "hud", "effects"];

function parseGrid(value: string): { width: number; height: number } {
  const match = typeof value === "string" ? value.trim().match(/^(\d+)\s*x\s*(\d+)$/i) : null;
  if (!match) {
    throw new RetroAssetError(`Invalid grid ${JSON.stringify(value)}: expected "WxH" (e.g. "16x16").`);
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 1 || height < 1) {
    throw new RetroAssetError("grid dimensions must be positive integers.");
  }
  return { width, height };
}

function validateScale(scale: number): number {
  if (!Number.isInteger(scale) || scale < MIN_SCALE || scale > MAX_SCALE) {
    throw new RetroAssetError(`scale must be an integer between ${MIN_SCALE} and ${MAX_SCALE}.`);
  }
  return scale;
}

function resolveImagePath(imagePath: string, baseDir?: string): string {
  const envBase = process.env.RETRO_ASSET_BASE_DIR?.trim();
  const base = baseDir !== undefined ? path.resolve(baseDir) : envBase ? path.resolve(envBase) : process.cwd();
  return path.resolve(base, imagePath);
}

/**
 * Convert a PNG image into a complete generator-backed asset spec object
 * (single sprite). The returned spec can be edited and passed to
 * validate_asset / generate_asset.
 */
export function imageToAssetSpec(options: ImageToSpecOptions): ImageAssetSpec {
  if (!options || typeof options !== "object") {
    throw new RetroAssetError("options must be an object.");
  }
  if (typeof options.imagePath !== "string" || options.imagePath.trim() === "") {
    throw new RetroAssetError("imagePath must be a non-empty path string.");
  }
  const imagePath = resolveImagePath(options.imagePath, options.baseDir);
  let buffer: Buffer;
  try {
    buffer = fs.readFileSync(imagePath);
  } catch (err) {
    throw new RetroAssetError(
      `Unable to read image "${imagePath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const image = decodePng(buffer);

  const name =
    options.name !== undefined
      ? options.name
      : path.basename(imagePath, path.extname(imagePath));
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    throw new RetroAssetError(
      `Invalid asset name ${JSON.stringify(name)}: expected lowercase snake_case ASCII (e.g. "tile_grass"); pass "name".`,
    );
  }

  let categoryId = options.category;
  if (categoryId === undefined) {
    categoryId = PREFIX_CATEGORY[name.split("_")[0]];
    if (!categoryId) {
      throw new RetroAssetError(
        `Cannot infer category from name "${name}"; pass category (${SPRITE_CATEGORIES.join(", ")}).`,
      );
    }
  }
  if (!SPRITE_CATEGORIES.includes(categoryId)) {
    throw new RetroAssetError(
      `Invalid category ${JSON.stringify(categoryId)}: expected one of ${SPRITE_CATEGORIES.join(", ")}.`,
    );
  }
  const category = CATEGORY_BY_ID.get(categoryId)!;

  const paletteMode = options.palette ?? "full";
  if (paletteMode !== "full" && paletteMode !== "extract" && paletteMode !== "project") {
    throw new RetroAssetError('palette must be "full", "extract" or "project".');
  }

  let gridWidth: number;
  let gridHeight: number;
  let scale: number;
  if (options.grid !== undefined) {
    const target = parseGrid(options.grid);
    gridWidth = target.width;
    gridHeight = target.height;
    if (options.scale !== undefined) {
      scale = validateScale(options.scale);
    } else {
      const ratioW = image.width % gridWidth === 0 ? image.width / gridWidth : NaN;
      const ratioH = image.height % gridHeight === 0 ? image.height / gridHeight : NaN;
      scale =
        Number.isInteger(ratioW) &&
        ratioW === ratioH &&
        ratioW >= MIN_SCALE &&
        ratioW <= MAX_SCALE
          ? ratioW
          : DEFAULT_SCALE;
    }
  } else if (options.scale !== undefined) {
    scale = validateScale(options.scale);
    if (image.width % scale !== 0 || image.height % scale !== 0) {
      throw new RetroAssetError(
        `Image ${image.width}x${image.height} is not divisible by scale ${scale}; pass grid to resample.`,
      );
    }
    gridWidth = image.width / scale;
    gridHeight = image.height / scale;
  } else {
    scale = detectScale(image);
    gridWidth = image.width / scale;
    gridHeight = image.height / scale;
  }

  const cells = resampleImage(image, gridWidth, gridHeight);
  let sprite: SpriteSpec;
  if (paletteMode === "full") {
    const hexes = convertFull(cells);
    const rows: string[][] = [];
    for (let y = 0; y < gridHeight; y++) {
      rows.push(hexes.slice(y * gridWidth, (y + 1) * gridWidth));
    }
    sprite = { name, scale, pixels: rows };
  } else {
    const converted = paletteMode === "project" ? convertProject(cells) : convertExtract(cells);
    const rows: string[] = [];
    for (let y = 0; y < gridHeight; y++) {
      rows.push(converted.keys.slice(y * gridWidth, (y + 1) * gridWidth).join(""));
    }
    sprite = { name, scale, palette: converted.palette, grid: rows };
  }

  const spec: ImageAssetSpec = {
    name,
    category: category.id,
    priority: "mvp",
    status: "spec",
    grid: `${gridWidth}x${gridHeight}`,
    output_dir: category.outputDir,
    sprites: [sprite],
  };

  const validation = validateAssetSpec(spec);
  if (!validation.valid) {
    throw new RetroAssetError(`Converted image spec is invalid: ${validation.errors.join("; ")}`);
  }
  return spec;
}
