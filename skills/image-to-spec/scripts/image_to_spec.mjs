#!/usr/bin/env node
/**
 * Image to retro asset spec converter (sidecar script, baked into the image-to-spec skill).
 *
 * Reads a PNG image and writes an editable asset spec JSON object (name, category,
 * priority, status, grid, output_dir, sprites[0]) to stdout, or to --out <file>:
 *
 *   node scripts/image_to_spec.mjs tile_027.png
 *   node scripts/image_to_spec.mjs tile_027.png --grid 16x16 --scale 4 --palette project
 *   node scripts/image_to_spec.mjs tile_027.png --out specs/assets/world/tile_027.json
 *
 * Zero external dependencies; Node built-ins only. Non-interlaced PNG only.
 * Output matches the retro-asset plugin image_to_spec tool.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ---------------------------------------------------------------- constants

const PALETTE = {
  ".": "#00000000",
  K: "#1a1c2c",
  P: "#5d275d",
  R: "#b13e53",
  O: "#ef7d57",
  Y: "#ffcd75",
  L: "#a7f070",
  G: "#38b764",
  T: "#257179",
  B: "#3b5dc9",
  b: "#29366f",
  C: "#41a6f6",
  c: "#73eff7",
  W: "#f4f4f4",
  S: "#94b0c2",
  s: "#566c86",
  d: "#333c57",
};
const NAME_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const DEFAULT_SCALE = 4;
const MIN_SCALE = 1;
const MAX_SCALE = 32;
const MAX_PALETTE_KEYS = 256;
const MAX_GRID_SIZE = 512;
const MAX_OUTPUT_DIM = 4096;
const MAX_SOURCE_DIM = 8192;

const PREFIX_CATEGORY = {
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
const CATEGORY_OUTPUT_DIR = {
  world: "public/assets/world",
  characters: "public/assets/characters",
  items: "public/assets/items",
  ui: "public/assets/ui",
  hud: "public/assets/hud",
  effects: "public/assets/fx",
};
const SPRITE_CATEGORIES = Object.keys(CATEGORY_OUTPUT_DIR);

// ---------------------------------------------------------------- PNG decode

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function readSample(row, x, bitDepth) {
  if (bitDepth === 8) return row[x];
  const bitOffset = x * bitDepth;
  const byte = row[bitOffset >> 3];
  const shift = 8 - bitDepth - (bitOffset & 7);
  return (byte >> shift) & ((1 << bitDepth) - 1);
}

function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Input file is not a PNG.");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let sawIhdr = false;
  let plte;
  let trns;
  const idat = [];

  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    if (offset + 12 + length > buffer.length) throw new Error("Truncated PNG chunk.");
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      if (length !== 13) throw new Error("Invalid PNG IHDR chunk.");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) {
        throw new Error("Unsupported PNG compression or filter method.");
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

  if (!sawIhdr) throw new Error("Invalid PNG: missing IHDR chunk.");
  if (width === 0 || height === 0 || width > MAX_SOURCE_DIM || height > MAX_SOURCE_DIM) {
    throw new Error(`Unsupported PNG dimensions ${width}x${height} (max ${MAX_SOURCE_DIM}x${MAX_SOURCE_DIM}).`);
  }
  if (interlace !== 0) {
    throw new Error("Interlaced PNGs are not supported; re-save the image without interlacing.");
  }
  if (idat.length === 0) throw new Error("Invalid PNG: missing IDAT image data.");

  let channels;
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
      throw new Error(`Unsupported PNG color type ${colorType}.`);
  }
  if (bitDepth === 16) throw new Error("16-bit PNGs are not supported; convert the image to 8-bit.");
  const subByte = bitDepth === 1 || bitDepth === 2 || bitDepth === 4;
  if (bitDepth !== 8 && !(subByte && (colorType === 0 || colorType === 3))) {
    throw new Error(`Unsupported PNG bit depth ${bitDepth} for color type ${colorType}.`);
  }
  if (colorType === 3 && !plte) throw new Error("Invalid PNG: indexed image is missing a PLTE chunk.");

  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const filterBpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) throw new Error("Invalid PNG: truncated image data.");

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
      let value;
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
          throw new Error(`Unsupported PNG filter type ${filterType}.`);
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
        if (!plte) throw new Error("Invalid PNG: indexed image is missing a PLTE chunk.");
        const idx = readSample(row, x, bitDepth);
        if (idx * 3 + 2 >= plte.length) throw new Error(`Invalid PNG: palette index ${idx} out of range.`);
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

function parseHexRgba(hexColor) {
  const h = String(hexColor).replace(/^#/, "");
  if (h.length === 6) {
    return [
      Number.parseInt(h.slice(0, 2), 16),
      Number.parseInt(h.slice(2, 4), 16),
      Number.parseInt(h.slice(4, 6), 16),
      255,
    ];
  }
  if (h.length === 8) {
    return [
      Number.parseInt(h.slice(0, 2), 16),
      Number.parseInt(h.slice(2, 4), 16),
      Number.parseInt(h.slice(4, 6), 16),
      Number.parseInt(h.slice(6, 8), 16),
    ];
  }
  throw new Error(`Invalid hex color: ${hexColor}`);
}

const SWEETIE_COLORS = Object.entries(PALETTE)
  .filter(([key]) => key !== ".")
  .map(([key, hex]) => ({ key, hex, rgba: parseHexRgba(hex) }));
const SWEETIE_BY_KEY = new Map(SWEETIE_COLORS.map((c) => [c.key, c]));
const SWEETIE_ORDER = new Map(SWEETIE_COLORS.map((c, i) => [c.key, i]));
const SWEETIE_BY_HEX = new Map(SWEETIE_COLORS.map((c) => [c.hex.toLowerCase(), c.key]));
const SWEETIE_KEYS = new Set(SWEETIE_COLORS.map((c) => c.key));
const CANDIDATE_KEYS = (() => {
  const keys = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"].filter(
    (ch) => !SWEETIE_KEYS.has(ch),
  );
  const used = new Set(keys);
  const addRange = (from, to) => {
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

function pixelHex(rgba) {
  const hex = (n) => n.toString(16).padStart(2, "0");
  return `#${hex(rgba[0])}${hex(rgba[1])}${hex(rgba[2])}${rgba[3] === 255 ? "" : hex(rgba[3])}`;
}

function rgbDistance(a, b) {
  const rmean = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return (2 + rmean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rmean) / 256) * db * db;
}

function rgbaDistance(a, b) {
  return rgbDistance(a, b) + 2 * (a[3] - b[3]) ** 2;
}

// ---------------------------------------------------------------- scale / grid

function isUniformBlocks(image, block) {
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

function detectScale(image) {
  const max = Math.min(MAX_SCALE, image.width, image.height);
  for (let k = max; k >= 2; k--) {
    if (image.width % k !== 0 || image.height % k !== 0) continue;
    if (isUniformBlocks(image, k)) return k;
  }
  return 1;
}

function regionColor(image, x0, y0, x1, y1) {
  const counts = new Map();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 4;
      const rgba = [image.pixels[i], image.pixels[i + 1], image.pixels[i + 2], image.pixels[i + 3]];
      const hex = pixelHex(rgba);
      const existing = counts.get(hex);
      if (existing) existing.count++;
      else counts.set(hex, { rgba, count: 1 });
    }
  }
  let bestHex = "";
  let best;
  for (const [hex, entry] of counts) {
    if (!best || entry.count > best.count || (entry.count === best.count && hex < bestHex)) {
      best = entry;
      bestHex = hex;
    }
  }
  return best ? best.rgba : [0, 0, 0, 0];
}

function resampleImage(image, gridWidth, gridHeight) {
  const cells = [];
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

function convertProject(cells) {
  const counts = new Map();
  const cellKeys = [];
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
    .sort((a, b) => b[1] - a[1] || SWEETIE_ORDER.get(a[0]) - SWEETIE_ORDER.get(b[0]))
    .slice(0, MAX_PALETTE_KEYS - 1)
    .map(([key]) => key);
  const keptSet = new Set(kept);
  const remap = new Map();
  if (kept.length > 0) {
    for (const key of counts.keys()) {
      if (keptSet.has(key)) continue;
      const color = SWEETIE_BY_KEY.get(key);
      let bestKey = kept[0];
      let bestDist = rgbDistance(color.rgba, SWEETIE_BY_KEY.get(kept[0]).rgba);
      for (const k of kept.slice(1)) {
        const d = rgbDistance(color.rgba, SWEETIE_BY_KEY.get(k).rgba);
        if (d < bestDist) {
          bestDist = d;
          bestKey = k;
        }
      }
      remap.set(key, bestKey);
    }
  }

  const keys = cellKeys.map((k) => (k === "." ? "." : (remap.get(k) ?? k)));
  const palette = { ".": "#00000000" };
  for (const key of kept) palette[key] = PALETTE[key];
  return { palette, keys };
}

function convertFull(cells) {
  return cells.map((cell) => pixelHex(cell));
}

function convertExtract(cells) {
  const counts = new Map();
  const cellHex = [];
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
    .sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_PALETTE_KEYS - 1);
  const keptSet = new Set(kept);
  const keptRgba = kept.map((hex) => parseHexRgba(hex));
  const remap = new Map();
  if (kept.length > 0) {
    for (const hex of counts.keys()) {
      if (keptSet.has(hex)) continue;
      const rgba = parseHexRgba(hex);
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

  const palette = { ".": "#00000000" };
  const hexToKey = new Map();
  let candidateIndex = 0;
  for (const hex of kept) {
    const sweetieKey = SWEETIE_BY_HEX.get(hex);
    let key;
    if (sweetieKey) {
      key = sweetieKey;
    } else {
      key = CANDIDATE_KEYS[candidateIndex++];
      if (!key) throw new Error("Unable to allocate palette keys for extracted colors.");
    }
    hexToKey.set(hex, key);
    palette[key] = hex;
  }

  const keys = cellHex.map((hex) => (hex === "." ? "." : hexToKey.get(remap.get(hex) ?? hex)));
  return { palette, keys };
}

// ---------------------------------------------------------------- image -> spec

function parseGrid(value) {
  const match = typeof value === "string" ? value.trim().match(/^(\d+)\s*x\s*(\d+)$/i) : null;
  if (!match) throw new Error(`Invalid grid ${JSON.stringify(value)}: expected "WxH" (e.g. "16x16").`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 1 || height < 1) throw new Error("grid dimensions must be positive integers.");
  return { width, height };
}

function validateScale(scale) {
  if (!Number.isInteger(scale) || scale < MIN_SCALE || scale > MAX_SCALE) {
    throw new Error(`scale must be an integer between ${MIN_SCALE} and ${MAX_SCALE}.`);
  }
  return scale;
}

function imageToAssetSpec(options) {
  if (!options || typeof options !== "object") throw new Error("options must be an object.");
  if (typeof options.imagePath !== "string" || options.imagePath.trim() === "") {
    throw new Error("imagePath must be a non-empty path string.");
  }
  const imagePath = path.resolve(process.cwd(), options.imagePath);
  let buffer;
  try {
    buffer = fs.readFileSync(imagePath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to read image "${imagePath}": ${message}`);
  }
  const image = decodePng(buffer);

  const name = options.name !== undefined ? options.name : path.basename(imagePath, path.extname(imagePath));
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    throw new Error(
      `Invalid asset name ${JSON.stringify(name)}: expected lowercase snake_case ASCII (e.g. "tile_grass"); pass --name.`,
    );
  }

  let categoryId = options.category;
  if (categoryId === undefined) {
    categoryId = PREFIX_CATEGORY[name.split("_")[0]];
    if (!categoryId) {
      throw new Error(`Cannot infer category from name "${name}"; pass --category (${SPRITE_CATEGORIES.join(", ")}).`);
    }
  }
  if (!SPRITE_CATEGORIES.includes(categoryId)) {
    throw new Error(`Invalid category ${JSON.stringify(categoryId)}: expected one of ${SPRITE_CATEGORIES.join(", ")}.`);
  }

  const paletteMode = options.palette ?? "full";
  if (paletteMode !== "full" && paletteMode !== "extract" && paletteMode !== "project") {
    throw new Error('palette must be "full", "extract" or "project".');
  }

  let gridWidth;
  let gridHeight;
  let scale;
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
      throw new Error(`Image ${image.width}x${image.height} is not divisible by scale ${scale}; pass --grid to resample.`);
    }
    gridWidth = image.width / scale;
    gridHeight = image.height / scale;
  } else {
    scale = detectScale(image);
    gridWidth = image.width / scale;
    gridHeight = image.height / scale;
  }

  if (gridWidth > MAX_GRID_SIZE || gridHeight > MAX_GRID_SIZE) {
    throw new Error(
      `Grid ${gridWidth}x${gridHeight} exceeds the ${MAX_GRID_SIZE}x${MAX_GRID_SIZE} limit; pass --grid to downsample.`,
    );
  }
  if (gridWidth * scale > MAX_OUTPUT_DIM || gridHeight * scale > MAX_OUTPUT_DIM) {
    throw new Error(
      `Output size ${gridWidth * scale}x${gridHeight * scale} exceeds the ${MAX_OUTPUT_DIM}px limit; reduce --grid or --scale.`,
    );
  }

  const cells = resampleImage(image, gridWidth, gridHeight);
  let sprite;
  if (paletteMode === "full") {
    const hexes = convertFull(cells);
    const rows = [];
    for (let y = 0; y < gridHeight; y++) {
      rows.push(hexes.slice(y * gridWidth, (y + 1) * gridWidth));
    }
    sprite = { name, scale, pixels: rows };
  } else {
    const converted = paletteMode === "project" ? convertProject(cells) : convertExtract(cells);
    const rows = [];
    for (let y = 0; y < gridHeight; y++) {
      rows.push(converted.keys.slice(y * gridWidth, (y + 1) * gridWidth).join(""));
    }
    sprite = { name, scale, palette: converted.palette, grid: rows };
  }

  return {
    name,
    category: categoryId,
    priority: "mvp",
    status: "spec",
    grid: `${gridWidth}x${gridHeight}`,
    output_dir: CATEGORY_OUTPUT_DIR[categoryId],
    sprites: [sprite],
  };
}

// ---------------------------------------------------------------- CLI

function usage() {
  return [
    "Usage: node image_to_spec.mjs <image.png> [options]",
    "",
    "Converts a PNG image into a retro asset spec JSON object (prints to stdout).",
    "",
    "Options:",
    "  --name <name>        asset/sprite name (default: image file base name)",
    "  --category <id>      world|characters|items|ui|hud|effects (default: inferred from name prefix)",
    "  --grid <WxH>         target logical grid (default: image size / detected scale)",
    "  --scale <n>          output upscale factor 1-32 (default: detected scale)",
    "  --palette <mode>     full (default), extract or project",
    "  --out <file>         write spec JSON to a file instead of stdout",
    "  -h, --help           show this help",
  ].join("\n");
}

function parseArgs(argv) {
  const options = {};
  let imagePath;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      console.log(usage());
      process.exit(0);
    }
    if (arg === "--name" || arg === "--category" || arg === "--grid" || arg === "--palette" || arg === "--out") {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}.`);
      options[arg.slice(2)] = value;
    } else if (arg === "--scale") {
      const value = argv[++i];
      if (value === undefined) throw new Error("Missing value for --scale.");
      options.scale = Number(value);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (imagePath === undefined) {
      imagePath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!imagePath) throw new Error(`Missing image path.\n\n${usage()}`);
  return { imagePath, options };
}

function main() {
  const { imagePath, options } = parseArgs(process.argv.slice(2));
  const { out, ...specOptions } = options;
  const spec = imageToAssetSpec({ imagePath, ...specOptions });
  const jsonText = `${JSON.stringify(spec, null, 2)}\n`;
  if (out) {
    const outPath = path.resolve(process.cwd(), out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, jsonText);
    console.error(`Wrote spec: ${outPath}`);
  } else {
    process.stdout.write(jsonText);
  }
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
