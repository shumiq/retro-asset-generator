import zlib from "node:zlib";
import { DEFAULT_SCALE } from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { validateSpriteEntry } from "./validate.js";

export interface SpriteSpec {
  name: string;
  scale?: number;
  palette?: Record<string, string>;
  grid?: string[];
  /** Full-RGB/RGBA pixels: rows of #RRGGBB or #RRGGBBAA strings. Alternative to palette + grid. */
  pixels?: string[][];
}

export interface EncodedSprite {
  buffer: Buffer;
  gridWidth: number;
  gridHeight: number;
  scale: number;
  width: number;
  height: number;
  paletteSize: number;
}

export function parseHexRgba(hexColor: string): [number, number, number, number] {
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
  throw new RetroAssetError(`Invalid hex color: ${hexColor}`);
}

// Local CRC32 implementation so the server works on any Node >= 18
// (zlib.crc32 only exists on newer Node versions).
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width: number, height: number, pixels: Buffer): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    pixels.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Validate and encode one pixel-grid sprite as an 8-bit RGBA PNG buffer. */
export function encodeSprite(spec: SpriteSpec): EncodedSprite {
  const validation = validateSpriteEntry(spec);
  if (validation.errors.length > 0) {
    const label =
      spec && typeof spec.name === "string" && spec.name ? ` "${spec.name}"` : "";
    throw new RetroAssetError(`Invalid sprite${label}: ${validation.errors.join(" ")}`);
  }

  const scale = spec.scale ?? DEFAULT_SCALE;
  const pixelsSpec = spec.pixels;
  const height = pixelsSpec ? pixelsSpec.length : spec.grid!.length;
  const width = pixelsSpec ? pixelsSpec[0].length : spec.grid![0].length;

  const outW = width * scale;
  const outH = height * scale;
  const pixels = Buffer.alloc(outW * outH * 4);
  const colorCache = new Map<string, [number, number, number, number]>();

  // Resolve every logical cell once, then nearest-neighbor expand.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let rgba: [number, number, number, number];
      if (pixelsSpec) {
        const hex = pixelsSpec[y][x];
        const cached = colorCache.get(hex);
        if (cached) {
          rgba = cached;
        } else {
          rgba = parseHexRgba(hex);
          colorCache.set(hex, rgba);
        }
      } else {
        const key = spec.grid![y][x];
        const cached = colorCache.get(key);
        if (cached) {
          rgba = cached;
        } else {
          const hexForKey = spec.palette![key];
          rgba = hexForKey === undefined ? [0, 0, 0, 0] : parseHexRgba(hexForKey);
          colorCache.set(key, rgba);
        }
      }
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const px = x * scale + sx;
          const py = y * scale + sy;
          const idx = (py * outW + px) * 4;
          pixels[idx] = rgba[0];
          pixels[idx + 1] = rgba[1];
          pixels[idx + 2] = rgba[2];
          pixels[idx + 3] = rgba[3];
        }
      }
    }
  }

  return {
    buffer: encodePngRgba(outW, outH, pixels),
    gridWidth: width,
    gridHeight: height,
    scale,
    width: outW,
    height: outH,
    paletteSize: pixelsSpec ? colorCache.size : Object.keys(spec.palette!).length,
  };
}
