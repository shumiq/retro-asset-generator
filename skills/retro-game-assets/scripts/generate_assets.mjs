#!/usr/bin/env node
/**
 * Retro asset generator (sidecar script, baked into the retro-game-assets skill).
 *
 * Reads an asset spec JSON (file argument, or stdin) and writes every
 * payload entry flat into the spec's output_dir:
 *   node scripts/generate_assets.mjs specs/assets/<category>/<name>.json
 *   node scripts/generate_assets.mjs < spec.json
 *
 * Zero external dependencies; Node built-ins only. Sprite PNGs are 8-bit
 * RGBA; SFX are 22050 Hz mono 16-bit PCM WAV. Output is deterministic.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function parseHexRgba(hexColor) {
  const h = hexColor.replace(/^#/, "");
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

// Local CRC32 implementation so the script works on any Node >= 18
// (zlib.crc32 only exists on newer Node versions).
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function writePngRgba(filePath, width, height, pixels) {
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

  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  fs.writeFileSync(filePath, png);
}

function generateSprite(spec, outDir) {
  const grid = spec.grid ?? [];
  const scale = Number(spec.scale ?? 1);
  const height = grid.length;
  const width = height > 0 ? grid[0].length : 0;

  const palette = new Map();
  for (const [key, hex] of Object.entries(spec.palette ?? {})) {
    palette.set(key, parseHexRgba(hex));
  }

  const outW = width * scale;
  const outH = height * scale;
  const pixels = Buffer.alloc(outW * outH * 4);

  for (let y = 0; y < height; y++) {
    const row = grid[y];
    if (row.length !== width) {
      throw new Error(`Sprite '${spec.name}' has inconsistent row width.`);
    }
    for (let x = 0; x < width; x++) {
      const rgba = palette.get(row[x]) ?? [0, 0, 0, 0];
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

  const outPath = path.join(outDir, `${spec.name}.png`);
  writePngRgba(outPath, outW, outH, pixels);
  return outPath;
}

function createSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateSfx(spec, outDir, sampleRate = 22050) {
  const duration = Number(spec.duration ?? 0.2);
  const fStart = Number(spec.freq_start ?? 440);
  const fEnd = Number(spec.freq_end ?? fStart);
  const volume = Number(spec.volume ?? 0.4);
  const waveType = spec.wave ?? "square";

  const nSamples = Math.max(1, Math.floor(sampleRate * duration));
  const pcm = Buffer.alloc(nSamples * 2);
  const rng = createSeededRng(42);
  let phase = 0;

  for (let i = 0; i < nSamples; i++) {
    const t = nSamples > 1 ? i / (nSamples - 1) : 0;
    const freq = fStart + (fEnd - fStart) * t;
    phase += freq / sampleRate;

    const attack = Math.min(1, i / Math.max(1, Math.floor(sampleRate * 0.005)));
    const decay = 1 - t;
    const env = attack * decay;

    const p = phase % 1;
    let sample;
    switch (waveType) {
      case "square":
        sample = p < 0.5 ? 1 : -1;
        break;
      case "triangle":
        sample = 4 * Math.abs(p - 0.5) - 1;
        break;
      case "saw":
        sample = 2 * p - 1;
        break;
      case "sine":
        sample = Math.sin(2 * Math.PI * p);
        break;
      case "noise":
        sample = rng() * 2 - 1;
        break;
      default:
        sample = Math.sin(2 * Math.PI * p);
    }

    const value = Math.max(-32767, Math.min(32767, Math.round(sample * env * volume * 32767)));
    pcm.writeInt16LE(value, i * 2);
  }

  const header = Buffer.alloc(44);
  const dataSize = pcm.length;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  const outPath = path.join(outDir, `${spec.name}.wav`);
  fs.writeFileSync(outPath, Buffer.concat([header, pcm]));
  return outPath;
}

function readInputJson() {
  const argPath = process.argv[2];
  if (argPath) {
    return JSON.parse(fs.readFileSync(argPath, "utf8"));
  }
  const stdin = fs.readFileSync(0, "utf8");
  return JSON.parse(stdin);
}

function main() {
  const spec = readInputJson();
  const outDir = spec.output_dir ?? "assets";
  fs.mkdirSync(outDir, { recursive: true });

  for (const sprite of spec.sprites ?? []) {
    console.log(`Generated sprite: ${generateSprite(sprite, outDir)}`);
  }
  for (const sfx of spec.sfx ?? []) {
    console.log(`Generated sfx:    ${generateSfx(sfx, outDir)}`);
  }
}

main();
