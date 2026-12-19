import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { encodeSfx } from "../dist/lib/audio.js";
import {
  COLOR_RE,
  DEFAULT_SCALE,
  NAME_RE,
  PALETTE,
  SAMPLE_RATE,
  WAVE_TYPES,
  conventionsReference,
} from "../dist/lib/constants.js";
import {
  generateAsset,
  generateSfx,
  generateSprite,
  resolveOutputDir,
} from "../dist/lib/generator.js";
import { decodePng as decodeImagePng, imageToAssetSpec } from "../dist/lib/image.js";
import { scaleAsset, scaleAssetSpec, scaleSpriteEntry } from "../dist/lib/scale.js";
import { loadBundledSkills } from "../dist/lib/skills.js";
import { encodeSprite, parseHexRgba } from "../dist/lib/sprites.js";
import {
  validateAssetSpec,
  validateSfxEntry,
  validateSpriteEntry,
} from "../dist/lib/validate.js";

// ---------------------------------------------------------------- fixtures

const SPRITE = {
  name: "item_coin",
  scale: 2,
  palette: {
    ".": "#00000000",
    K: "#1a1c2c",
    Y: "#ffcd75",
    W: "#f4f4f4",
  },
  grid: [".KK.", "KYYK", "KYWK", ".KK."],
};

const SFX = {
  name: "sfx_coin_pickup",
  wave: "square",
  freq_start: 880,
  freq_end: 1320,
  duration: 0.14,
  volume: 0.35,
};

function makeSpec(overrides = {}) {
  return {
    name: "item_coin",
    category: "items",
    priority: "mvp",
    status: "spec",
    grid: "4x4",
    output_dir: "public/assets/items",
    sprites: [structuredClone(SPRITE)],
    ...overrides,
  };
}

function makeSfxSpec(overrides = {}) {
  return {
    name: "sfx_coin_pickup",
    category: "audio-sfx",
    priority: "mvp",
    status: "spec",
    role: "pickup / reward",
    output_dir: "public/assets/sfx",
    sfx: [structuredClone(SFX)],
    ...overrides,
  };
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retro-asset-mcp-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// minimal PNG reader for tests: checks signature, IHDR, CRC-less chunk walk,
// inflates IDAT and returns raw RGBA rows (filter 0 only).
function decodePng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  const chunks = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    chunks.push(type);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idat.push(data);
    }
    offset += 12 + len;
  }
  assert.equal(chunks[0], "IHDR");
  assert.equal(chunks[chunks.length - 1], "IEND");
  assert.equal(bitDepth, 8);
  assert.equal(colorType, 6); // RGBA
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height);
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (stride + 1)], 0, "filter type should be 0");
    raw.copy(pixels, y * stride, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
  }
  return { width, height, pixels };
}

function pixelAt(png, x, y) {
  const idx = (y * png.width + x) * 4;
  return [...png.pixels.subarray(idx, idx + 4)];
}

function decodeWav(buf) {
  assert.equal(buf.toString("ascii", 0, 4), "RIFF");
  assert.equal(buf.readUInt32LE(4), buf.length - 8);
  assert.equal(buf.toString("ascii", 8, 12), "WAVE");
  assert.equal(buf.toString("ascii", 12, 16), "fmt ");
  assert.equal(buf.readUInt32LE(16), 16);
  assert.equal(buf.readUInt16LE(20), 1); // PCM
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const byteRate = buf.readUInt32LE(28);
  const blockAlign = buf.readUInt16LE(32);
  const bits = buf.readUInt16LE(34);
  assert.equal(buf.toString("ascii", 36, 40), "data");
  const dataSize = buf.readUInt32LE(40);
  assert.equal(dataSize, buf.length - 44);
  assert.equal(byteRate, sampleRate * channels * (bits / 8));
  assert.equal(blockAlign, channels * (bits / 8));
  const pcm = buf.subarray(44);
  const samples = [];
  for (let i = 0; i < pcm.length; i += 2) samples.push(pcm.readInt16LE(i));
  return { channels, sampleRate, bits, dataSize, samples };
}

// ---------------------------------------------------------------- constants

test("constants expose the Sweetie 16 palette and categories", () => {
  const conventions = conventionsReference();
  assert.equal(conventions.palette.length, 17);
  assert.equal(PALETTE["."], "#00000000");
  assert.equal(PALETTE.K, "#1a1c2c");
  for (const entry of conventions.palette) {
    assert.match(entry.key, /^.$/);
    assert.match(entry.hex, COLOR_RE);
    assert.ok(entry.role.length > 0);
  }
  assert.equal(conventions.categories.length, 9);
  const byId = Object.fromEntries(conventions.categories.map((c) => [c.id, c]));
  assert.equal(byId["audio-sfx"].outputDir, "public/assets/sfx");
  assert.equal(byId["audio-bgm"].pipeline, "external");
  assert.equal(byId.data.pipeline, "custom");
  assert.equal(conventions.sfxRules.sampleRate, SAMPLE_RATE);
  assert.deepEqual(conventions.sfxRules.waves, [...WAVE_TYPES]);
  assert.ok(WAVE_TYPES.includes("pulse"));
  assert.equal(conventions.defaultScale, DEFAULT_SCALE);
  assert.equal(conventions.logicalTileSize, 32);
  assert.equal(conventions.grids.tile, "32x32");
  assert.equal(conventions.grids.character, "32x48");
  assert.equal(conventions.grids.ui_panel, "96x64");
  assert.equal(conventions.presetPalettes.length, 3);
  assert.equal(conventions.sfxRolePresets.length, 6);
});

test("naming rules accept snake_case and reject unsafe names", () => {
  for (const ok of ["item_coin", "chr_hero_walk_down_0", "sfx_ui_move", "tile_grass_1"]) {
    assert.match(ok, NAME_RE);
  }
  for (const bad of ["Item_Coin", "item-coin", "item coin", "1item", "_item", "item_", "item__coin", "../escape", ""]) {
    assert.doesNotMatch(bad, NAME_RE);
  }
});

// ---------------------------------------------------------------- sprites

test("parseHexRgba handles 6- and 8-digit hex colors", () => {
  assert.deepEqual(parseHexRgba("#1a1c2c"), [26, 28, 44, 255]);
  assert.deepEqual(parseHexRgba("#00000000"), [0, 0, 0, 0]);
  assert.deepEqual(parseHexRgba("ffcd7580"), [255, 205, 117, 128]);
  assert.throws(() => parseHexRgba("#abc"), /Invalid hex color/);
});

test("encodeSprite writes a valid scaled RGBA PNG with exact pixels", () => {
  const encoded = encodeSprite(SPRITE);
  assert.equal(encoded.gridWidth, 4);
  assert.equal(encoded.gridHeight, 4);
  assert.equal(encoded.scale, 2);
  assert.equal(encoded.width, 8);
  assert.equal(encoded.height, 8);
  const png = decodePng(encoded.buffer);
  assert.equal(png.width, 8);
  assert.equal(png.height, 8);
  // grid row 0 ".KK." scaled x2 -> transparent, K, K, transparent (each 2px wide)
  assert.deepEqual(pixelAt(png, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixelAt(png, 2, 0), [26, 28, 44, 255]);
  assert.deepEqual(pixelAt(png, 5, 0), [26, 28, 44, 255]);
  assert.deepEqual(pixelAt(png, 6, 0), [0, 0, 0, 0]);
  // grid row 2 "KYWK" at y=2..3 -> pixel (x=2,y=5) is Y (#ffcd75)
  assert.deepEqual(pixelAt(png, 2, 5), [255, 205, 117, 255]);
  // deterministic
  assert.deepEqual(encodeSprite(SPRITE).buffer, encoded.buffer);
});

test("encodeSprite defaults scale to 4 and validates structure", () => {
  const { scale, ...noScale } = SPRITE;
  const encoded = encodeSprite(noScale);
  assert.equal(encoded.scale, DEFAULT_SCALE);
  assert.equal(encoded.width, 4 * DEFAULT_SCALE);
  assert.equal(encoded.height, 4 * DEFAULT_SCALE);

  assert.throws(
    () => encodeSprite({ ...SPRITE, grid: [".KK.", "KYY"] }),
    /Invalid sprite "item_coin".*row 1 has length 3, expected 4/,
  );
  assert.throws(
    () => encodeSprite({ ...SPRITE, palette: {}, grid: [".KK.", "KYYK", "KYWK", ".KK."] }),
    /palette must have 1-256 keys/,
  );
  assert.throws(
    () => encodeSprite({ ...SPRITE, grid: [".KK.", "K?YK", "KYWK", ".KK."] }),
    /missing from palette: \?/,
  );
  assert.throws(
    () => encodeSprite({ ...SPRITE, palette: { ...SPRITE.palette, Y: "yellow" } }),
    /palette color for "Y" is invalid/,
  );
  assert.throws(() => encodeSprite({ ...SPRITE, name: "../evil" }), /Invalid sprite name/);
});

test("validateSpriteEntry reports errors and warnings", () => {
  const ok = validateSpriteEntry(SPRITE);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);

  const noK = validateSpriteEntry({
    ...SPRITE,
    palette: { ".": "#00000000", R: "#b13e53", O: "#ef7d57", Y: "#ffcd75", W: "#f4f4f4" },
    grid: [".RR.", "RYYR", "RYWR", ".RR."],
  });
  assert.deepEqual(noK.errors, []);
  assert.deepEqual(noK.warnings, []);

  // Full-RGB pixels mode: arbitrary RGBA colors and no palette required
  const fullRgb = {
    name: "item_rgb",
    scale: 1,
    pixels: [
      ["#ff0000", "#00ff0080", "#00000000"],
      ["#12345678", "#abcdef", "#0000ff"],
    ],
  };
  assert.deepEqual(validateSpriteEntry(fullRgb).errors, []);
  const encodedRgb = encodeSprite(fullRgb);
  const pngRgb = decodePng(encodedRgb.buffer);
  assert.deepEqual([pngRgb.width, pngRgb.height], [3, 2]);
  assert.deepEqual(pixelAt(pngRgb, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(pixelAt(pngRgb, 1, 0), [0, 255, 0, 128]);
  assert.deepEqual(pixelAt(pngRgb, 0, 1), [0x12, 0x34, 0x56, 0x78]);
  assert.deepEqual(pixelAt(pngRgb, 2, 1), [0, 0, 255, 255]);
  assert.match(
    validateSpriteEntry({ ...fullRgb, grid: ["."], palette: { ".": "#00000000" } }).errors.join(" "),
    /either pixels\[\] .* or palette \+ grid/,
  );
  assert.match(
    validateSpriteEntry({ ...fullRgb, pixels: [["#ff0000"], ["oops"]] }).errors.join(" "),
    /pixels\[1\]\[0\] is invalid/,
  );

  const bad = validateSpriteEntry({ ...SPRITE, scale: 0, grid: [] });
  assert.match(bad.errors.join(" "), /scale must be an integer/);
  assert.match(bad.errors.join(" "), /grid must be a non-empty array/);
});

// ---------------------------------------------------------------- sfx

test("encodeSfx writes a deterministic 22050 Hz mono 16-bit PCM WAV", () => {
  const encoded = encodeSfx(SFX);
  assert.equal(encoded.wave, "square");
  assert.equal(encoded.sampleRate, SAMPLE_RATE);
  assert.equal(encoded.samples, Math.floor(SAMPLE_RATE * 0.14));
  assert.equal(encoded.buffer.length, 44 + encoded.samples * 2);

  const wav = decodeWav(encoded.buffer);
  assert.equal(wav.channels, 1);
  assert.equal(wav.sampleRate, 22050);
  assert.equal(wav.bits, 16);
  assert.equal(wav.samples.length, encoded.samples);
  assert.ok(wav.samples.some((s) => s !== 0), "samples should not be silent");
  assert.ok(wav.samples.every((s) => s >= -32767 && s <= 32767));
  // linear decay: last sample is (near) zero
  assert.ok(Math.abs(wav.samples[wav.samples.length - 1]) < 50);
  assert.deepEqual(encodeSfx(SFX).buffer, encoded.buffer);
});

test("encodeSfx supports every wave and deterministic noise", () => {
  for (const wave of WAVE_TYPES) {
    const a = encodeSfx({ ...SFX, wave, duration: 0.1, volume: 0.4 });
    const b = encodeSfx({ ...SFX, wave, duration: 0.1, volume: 0.4 });
    assert.deepEqual(a.buffer, b.buffer);
    assert.equal(a.wave, wave);
    const wav = decodeWav(a.buffer);
    assert.ok(wav.samples.some((s) => s !== 0), `${wave} should produce audio`);
  }
  const sine = encodeSfx({ ...SFX, wave: "sine", duration: 0.1 });
  const saw = encodeSfx({ ...SFX, wave: "saw", duration: 0.1 });
  assert.notDeepEqual(sine.buffer, saw.buffer);
  // freq_end omitted -> steady tone (no crash, defaults to freq_start)
  const steady = encodeSfx({ name: "sfx_blip", freq_start: 440, duration: 0.05, volume: 0.2 });
  assert.equal(decodeWav(steady.buffer).sampleRate, 22050);
});

test("encodeSfx supports extended synthesis: pulse, ADSR, stereo, sample rates and layers", () => {
  const base = {
    name: "sfx_ext",
    freq_start: 220,
    freq_end: 440,
    duration: 0.2,
    volume: 0.5,
  };

  const pulse = encodeSfx({ ...base, wave: "pulse", duty: 0.25 });
  const square = encodeSfx({ ...base, wave: "square" });
  assert.notDeepEqual(pulse.buffer, square.buffer);
  assert.equal(pulse.wave, "pulse");

  const env = encodeSfx({
    ...base,
    wave: "sine",
    envelope: { attack: 0.02, decay: 0.05, sustain: 0.6, release: 0.05 },
  });
  assert.ok(decodeWav(env.buffer).samples.some((s) => s !== 0));

  const stereo = encodeSfx({
    ...base,
    channels: 2,
    pan: -1,
    sample_rate: 44100,
    freq_curve: "exponential",
    vibrato: { rate: 5, depth: 8 },
    tremolo: { rate: 3, depth: 0.2 },
  });
  const wav = decodeWav(stereo.buffer);
  assert.equal(wav.channels, 2);
  assert.equal(wav.sampleRate, 44100);
  assert.equal(wav.samples.length, Math.floor(44100 * 0.2) * 2);
  // hard left pan: right channel silent
  assert.ok(wav.samples.some((s, i) => i % 2 === 0 && s !== 0));
  assert.ok(wav.samples.every((s, i) => i % 2 === 1 ? s === 0 : true));

  const long = encodeSfx({ ...base, duration: 3, volume: 0.9 });
  assert.equal(decodeWav(long.buffer).samples.length, Math.floor(SAMPLE_RATE * 3));

  const layered = encodeSfx({
    name: "sfx_chord",
    duration: 0.4,
    volume: 0.4,
    layers: [
      { freq_start: 261.63, wave: "triangle" },
      { freq_start: 329.63, wave: "sine", offset: 0.05, volume: 0.6 },
      { wave: "noise", freq_start: 100, offset: 0.2, volume: 0.3, seed: 9 },
    ],
  });
  assert.equal(layered.layers, 3);
  assert.deepEqual(encodeSfx({
    name: "sfx_chord",
    duration: 0.4,
    volume: 0.4,
    layers: [
      { freq_start: 261.63, wave: "triangle" },
      { freq_start: 329.63, wave: "sine", offset: 0.05, volume: 0.6 },
      { wave: "noise", freq_start: 100, offset: 0.2, volume: 0.3, seed: 9 },
    ],
  }).buffer, layered.buffer);
  const layeredWav = decodeWav(layered.buffer);
  assert.ok(layeredWav.samples.some((s) => s !== 0));
  assert.ok(layeredWav.samples.every((s) => s >= -32767 && s <= 32767));
});

test("validateSfxEntry enforces ranges and wave values", () => {
  assert.deepEqual(validateSfxEntry(SFX).errors, []);

  const bad = validateSfxEntry({
    name: "Bad-Name",
    wave: "warp",
    freq_start: 0,
    freq_end: -5,
    duration: 61,
    volume: 1.5,
  });
  const msg = bad.errors.join(" ");
  assert.match(msg, /Invalid SFX name/);
  assert.match(msg, /wave must be one of/);
  assert.match(msg, /freq_start must be a positive number/);
  assert.match(msg, /freq_end must be a positive number/);
  assert.match(msg, /duration must be between 0.02 and 60/);
  assert.match(msg, /volume must be between 0 and 1/);

  const tooShort = validateSfxEntry({ ...SFX, duration: 0.001, volume: -0.1 });
  assert.match(tooShort.errors.join(" "), /duration must be between/);
  assert.match(tooShort.errors.join(" "), /volume must be between/);

  const alias = validateSfxEntry({ ...SFX, freq_start: 20000 });
  assert.deepEqual(alias.errors, []);
  assert.match(alias.warnings.join(" "), /above Nyquist/);

  assert.throws(() => encodeSfx({ ...SFX, duration: 61 }), /Invalid SFX "sfx_coin_pickup".*duration/);

  // extended capabilities: longer duration, volume up to 1, stereo, pulse, layers, envelope, modulation
  const extended = validateSfxEntry({
    ...SFX,
    wave: "pulse",
    duty: 0.25,
    freq_curve: "exponential",
    duration: 5,
    volume: 0.9,
    sample_rate: 44100,
    channels: 2,
    pan: -0.5,
    seed: 7,
    envelope: { attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.2 },
    vibrato: { rate: 6, depth: 10 },
    tremolo: { rate: 4, depth: 0.3 },
  });
  assert.deepEqual(extended.errors, []);

  const layers = validateSfxEntry({
    name: "sfx_chord",
    duration: 1,
    volume: 0.8,
    channels: 2,
    layers: [
      { freq_start: 440, wave: "triangle", envelope: { attack: 0.01, release: 0.1 } },
      { freq_start: 660, wave: "sine", offset: 0.1, volume: 0.5, pan: 0.4 },
    ],
  });
  assert.deepEqual(layers.errors, []);
  assert.deepEqual(validateSfxEntry({ name: "sfx_bad", duration: 1, volume: 0.5 }).errors.length > 0, true);
});

// ---------------------------------------------------------------- spec validation

test("validateAssetSpec accepts a complete single-sprite spec", () => {
  const result = validateAssetSpec(makeSpec());
  assert.equal(result.valid, true, result.errors.join("; "));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.summary.name, "item_coin");
  assert.equal(result.summary.category, "items");
  assert.equal(result.summary.pipeline, "retro-generator");
  assert.equal(result.summary.spriteCount, 1);
  assert.deepEqual(result.summary.files, ["item_coin.png"]);
  assert.deepEqual(result.summary.gridSizes, ["4x4"]);
});

test("validateAssetSpec accepts a complete audio-sfx spec and animated spec", () => {
  const sfx = validateAssetSpec(makeSfxSpec());
  assert.equal(sfx.valid, true, sfx.errors.join("; "));
  assert.deepEqual(sfx.summary.files, ["sfx_coin_pickup.wav"]);
  assert.equal(sfx.summary.sfxCount, 1);

  const frames = {
    pattern: "vfx_slash_<frame>",
    count: 2,
  };
  const effectPalette = { ".": "#00000000", Y: "#ffcd75", c: "#73eff7", W: "#f4f4f4" };
  const effectGrid = [".YY.", "YccY", "YcWY", ".YY."];
  const animated = makeSpec({
    name: "vfx_slash",
    category: "effects",
    grid: "4x4",
    output_dir: "public/assets/fx",
    frames,
    sprites: [
      { name: "vfx_slash_0", scale: 2, palette: effectPalette, grid: effectGrid },
      { name: "vfx_slash_1", scale: 2, palette: effectPalette, grid: effectGrid },
    ],
  });
  const result = validateAssetSpec(animated);
  assert.equal(result.valid, true, result.errors.join("; "));
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.summary.files, ["vfx_slash_0.png", "vfx_slash_1.png"]);

  const dirFrames = {
    pattern: "chr_hero_walk_<dir>_<frame>",
    dirs: ["down", "left"],
    count: 2,
  };
  const directional = makeSpec({
    name: "chr_hero_walk",
    category: "characters",
    grid: "4x4",
    output_dir: "public/assets/characters",
    frames: dirFrames,
    sprites: ["down", "left"].flatMap((dir) =>
      [0, 1].map((i) => ({ ...structuredClone(SPRITE), name: `chr_hero_walk_${dir}_${i}` })),
    ),
  });
  const dirResult = validateAssetSpec(directional);
  assert.equal(dirResult.valid, true, dirResult.errors.join("; "));
  assert.equal(dirResult.summary.spriteCount, 4);

  const patternList = {
    patterns: ["enemy_slime_idle_<frame> (2)", "enemy_slime_hurt_<frame> (1)"],
  };
  const enemy = makeSpec({
    name: "enemy_slime",
    category: "characters",
    grid: "4x4",
    output_dir: "public/assets/characters",
    frames: patternList,
    sprites: ["enemy_slime_idle_0", "enemy_slime_idle_1", "enemy_slime_hurt_0"].map((name) => ({
      ...structuredClone(SPRITE),
      name,
    })),
  });
  const enemyResult = validateAssetSpec(enemy);
  assert.equal(enemyResult.valid, true, enemyResult.errors.join("; "));
});

test("validateAssetSpec catches sprite, frame and payload problems", () => {
  // row width mismatch
  let r = validateAssetSpec(makeSpec({ sprites: [{ ...structuredClone(SPRITE), grid: [".KK.", "KYY"] }] }));
  assert.equal(r.valid, false);
  assert.match(r.errors.join(" "), /same length/);

  // missing palette char
  r = validateAssetSpec(makeSpec({ sprites: [{ ...structuredClone(SPRITE), grid: [".KK.", "K?YK", "KYWK", ".KK."] }] }));
  assert.match(r.errors.join(" "), /missing from palette/);

  // payload name mismatch
  r = validateAssetSpec(makeSpec({ sprites: [{ ...structuredClone(SPRITE), name: "item_other" }] }));
  assert.match(r.errors.join(" "), /must match asset name "item_coin"/);

  // declared grid mismatch (vfx_slash-style bug)
  r = validateAssetSpec(makeSpec({ grid: "16x16" }));
  assert.match(r.errors.join(" "), /asset declares grid "16x16"/);

  // missing frames when animated
  r = validateAssetSpec(
    makeSpec({ sprites: [structuredClone(SPRITE), { ...structuredClone(SPRITE), name: "item_coin_1" }] }),
  );
  assert.match(r.errors.join(" "), /require frames metadata/);

  // frames count mismatch
  r = validateAssetSpec(makeSpec({ frames: { pattern: "item_coin_<frame>", count: 2 } }));
  assert.match(r.errors.join(" "), /frames declares missing sprite frame\(s\): item_coin_0, item_coin_1/);

  // partial animated set is allowed (with a warning) when status is wip
  r = validateAssetSpec(
    makeSpec({
      status: "wip",
      frames: { pattern: "item_coin_<frame>", count: 2 },
      sprites: [{ ...structuredClone(SPRITE), name: "item_coin_0" }],
    }),
  );
  assert.equal(r.valid, true, r.errors.join("; "));
  assert.match(r.warnings.join(" "), /not-yet-generated sprite frame\(s\): item_coin_1/);

  // extra undeclared frame
  r = validateAssetSpec(
    makeSpec({
      frames: { pattern: "item_coin_<frame>", count: 1 },
      sprites: [structuredClone(SPRITE)],
    }),
  );
  assert.match(r.errors.join(" "), /not declared by frames/);

  // wrong output dir
  r = validateAssetSpec(makeSpec({ output_dir: "public/assets/wrong" }));
  assert.match(r.errors.join(" "), /expects "public\/assets\/items"/);

  // missing output dir
  const noOut = makeSpec();
  delete noOut.output_dir;
  r = validateAssetSpec(noOut);
  assert.match(r.errors.join(" "), /require "output_dir"/);

  // status spec with empty payload
  r = validateAssetSpec(makeSpec({ sprites: [] }));
  assert.match(r.errors.join(" "), /status "spec" requires a non-empty "sprites" payload/);

  // planned without payload is fine
  r = validateAssetSpec(makeSpec({ status: "planned", sprites: [] }));
  assert.equal(r.valid, true, r.errors.join("; "));

  // bad metadata
  r = validateAssetSpec(makeSpec({ name: "Bad-Name", category: "nope", priority: "high", status: "ready", pipeline: "magic" }));
  assert.match(r.errors.join(" "), /Invalid or missing "name"/);
  assert.match(r.errors.join(" "), /Invalid or missing "category"/);
  assert.match(r.errors.join(" "), /Invalid "priority"/);
  assert.match(r.errors.join(" "), /Invalid "status"/);
  assert.match(r.errors.join(" "), /Invalid "pipeline"/);

  // non-object
  r = validateAssetSpec("not a spec");
  assert.equal(r.valid, false);
});

test("validateAssetSpec enforces category payload types and SFX rules", () => {
  // audio-sfx with sprites
  let r = validateAssetSpec(makeSfxSpec({ sprites: [structuredClone(SPRITE)] }));
  assert.match(r.errors.join(" "), /use "sfx\[\]" payload, not "sprites\[\]"/);

  // sprite category with sfx
  r = validateAssetSpec(makeSpec({ sfx: [structuredClone(SFX)] }));
  assert.match(r.errors.join(" "), /uses "sprites\[\]" payload, not "sfx\[\]"/);

  // sfx payload name mismatch
  r = validateAssetSpec(
    makeSfxSpec({ sfx: [{ ...structuredClone(SFX), name: "sfx_other" }] }),
  );
  assert.match(r.errors.join(" "), /must match asset name "sfx_coin_pickup"/);

  // invalid sfx params
  r = validateAssetSpec(
    makeSfxSpec({ sfx: [{ ...structuredClone(SFX), wave: "warp", duration: 61, volume: 1.2, freq_start: -1 }] }),
  );
  assert.match(r.errors.join(" "), /wave must be one of/);
  assert.match(r.errors.join(" "), /duration must be between/);
  assert.match(r.errors.join(" "), /volume must be between/);

  // audio-sfx status spec with empty payload
  r = validateAssetSpec(makeSfxSpec({ sfx: [] }));
  assert.match(r.errors.join(" "), /requires a non-empty "sfx" payload/);
});

test("validateAssetSpec handles custom/external assets", () => {
  const custom = validateAssetSpec({
    name: "bg_sky",
    category: "world",
    priority: "polish",
    status: "planned",
    pipeline: "custom",
    target: "public/assets/world/bg_sky.png",
  });
  assert.equal(custom.valid, true, custom.errors.join("; "));
  assert.equal(custom.summary.pipeline, "custom");
  assert.deepEqual(custom.summary.files, ["public/assets/world/bg_sky.png"]);

  const bgm = validateAssetSpec({
    name: "bgm_field_day",
    category: "audio-bgm",
    priority: "mvp",
    status: "planned",
    target: "public/assets/bgm/bgm_field_day.ogg",
  });
  assert.equal(bgm.valid, true, bgm.errors.join("; "));
  assert.equal(bgm.summary.pipeline, "external");

  const missingTarget = validateAssetSpec({ name: "bgm_x", category: "audio-bgm", priority: "mvp", status: "planned" });
  assert.match(missingTarget.errors.join(" "), /require "target"/);

  const withPayload = validateAssetSpec({
    name: "bg_sky",
    category: "world",
    priority: "polish",
    status: "planned",
    pipeline: "custom",
    target: "public/assets/world/bg_sky.png",
    output_dir: "public/assets/world",
    sprites: [structuredClone(SPRITE)],
  });
  assert.match(withPayload.errors.join(" "), /must not have "output_dir"/);
  assert.match(withPayload.errors.join(" "), /must not include sprites\[\] or sfx\[\] payload/);

  const specStatus = validateAssetSpec({
    name: "bg_sky",
    category: "world",
    priority: "polish",
    status: "spec",
    pipeline: "custom",
    target: "public/assets/world/bg_sky.png",
  });
  assert.match(specStatus.errors.join(" "), /requires a generator payload/);
});

// ---------------------------------------------------------------- generator

test("generateSprite writes a PNG file and returns a record", (t) => {
  const dir = makeTempDir(t);
  const { record, buffer } = generateSprite(SPRITE, { outputDir: dir });
  assert.equal(record.type, "sprite");
  assert.equal(record.format, "png");
  assert.equal(record.name, "item_coin");
  assert.equal(record.outputDir, dir);
  assert.equal(record.file, path.join(dir, "item_coin.png"));
  assert.equal(record.width, 8);
  assert.equal(record.height, 8);
  assert.equal(record.gridWidth, 4);
  assert.equal(record.gridHeight, 4);
  assert.equal(record.scale, 2);
  assert.equal(record.bytes, buffer.length);
  assert.deepEqual(fs.readFileSync(record.file), buffer);
  assert.equal(decodePng(fs.readFileSync(record.file)).width, 8);

  // default scale 4
  const { scale, ...noScale } = SPRITE;
  const defaulted = generateSprite({ ...noScale, name: "item_coin2" }, { outputDir: dir });
  assert.equal(defaulted.record.scale, DEFAULT_SCALE);
  assert.equal(defaulted.record.width, 4 * DEFAULT_SCALE);
});

test("generateSfx writes a WAV file and returns a record", (t) => {
  const dir = makeTempDir(t);
  const { record, buffer } = generateSfx(SFX, { outputDir: dir });
  assert.equal(record.type, "sfx");
  assert.equal(record.format, "wav");
  assert.equal(record.name, "sfx_coin_pickup");
  assert.equal(record.file, path.join(dir, "sfx_coin_pickup.wav"));
  assert.equal(record.wave, "square");
  assert.equal(record.freqStart, 880);
  assert.equal(record.freqEnd, 1320);
  assert.equal(record.duration, 0.14);
  assert.equal(record.volume, 0.35);
  assert.equal(record.sampleRate, SAMPLE_RATE);
  assert.equal(record.channels, 1);
  assert.equal(record.bitDepth, 16);
  assert.equal(record.samples, Math.floor(SAMPLE_RATE * 0.14));
  assert.equal(record.bytes, buffer.length);
  assert.deepEqual(fs.readFileSync(record.file), buffer);
  assert.equal(decodeWav(fs.readFileSync(record.file)).sampleRate, SAMPLE_RATE);
});

test("generateAsset writes every sprite and sfx payload entry in one run", (t) => {
  const dir = makeTempDir(t);
  const spec = {
    name: "vfx_slash",
    category: "effects",
    output_dir: "public/assets/fx",
    frames: { pattern: "vfx_slash_<frame>", count: 2 },
    sprites: [
      { ...structuredClone(SPRITE), name: "vfx_slash_0" },
      { ...structuredClone(SPRITE), name: "vfx_slash_1" },
    ],
    sfx: [{ ...structuredClone(SFX), name: "sfx_vfx_slash" }],
  };
  const result = generateAsset(spec, { outputDir: dir });
  assert.equal(result.outputDir, dir);
  assert.equal(result.records.length, 3);
  assert.equal(result.items.length, 3);
  assert.deepEqual(result.records.map((r) => r.type), ["sprite", "sprite", "sfx"]);
  for (const rec of result.records) {
    assert.equal(rec.outputDir, dir);
    assert.ok(fs.existsSync(rec.file), `${rec.file} should exist`);
    assert.equal(rec.file.startsWith(dir), true);
  }
  assert.deepEqual(
    result.records.map((r) => path.basename(r.file)),
    ["vfx_slash_0.png", "vfx_slash_1.png", "sfx_vfx_slash.wav"],
  );
});

test("generateAsset validates all entries before writing anything", (t) => {
  const dir = makeTempDir(t);
  const outDir = path.join(dir, "out");
  const spec = makeSpec({
    sprites: [
      structuredClone(SPRITE),
      { ...structuredClone(SPRITE), name: "item_bad", grid: [".KK.", "KYY"] },
    ],
  });
  assert.throws(() => generateAsset(spec, { outputDir: outDir }), /Invalid asset spec/);
  assert.equal(fs.existsSync(outDir), false, "no files should be written on validation errors");

  assert.throws(() => generateAsset({}, { outputDir: outDir }), /no sprites\[\] or sfx\[\]/);
  assert.throws(() => generateAsset({ sprites: [], sfx: [] }, { outputDir: outDir }), /no sprites\[\] or sfx\[\]/);
  assert.throws(() => generateAsset("nope", { outputDir: outDir }), /must be a JSON object/);
  assert.throws(
    () =>
      generateAsset(
        { sprites: [{ ...structuredClone(SPRITE), name: "item_coin" }, { ...structuredClone(SPRITE), name: "item_coin" }] },
        { outputDir: outDir },
      ),
    /duplicate sprite name "item_coin"/,
  );
  // invalid sfx is reported even when sprites are valid
  assert.throws(
    () =>
      generateAsset(
        { sprites: [structuredClone(SPRITE)], sfx: [{ ...structuredClone(SFX), duration: 61 }] },
        { outputDir: outDir },
      ),
    /duration must be between/,
  );
  assert.equal(fs.existsSync(outDir), false);
});

test("generateSprite/generateSfx reject path traversal names", (t) => {
  const dir = makeTempDir(t);
  assert.throws(
    () => generateSprite({ ...SPRITE, name: "../escape" }, { outputDir: dir }),
    /Invalid sprite name/,
  );
  assert.throws(
    () => generateSfx({ ...SFX, name: "../escape" }, { outputDir: dir }),
    /Invalid SFX name/,
  );
  assert.equal(fs.existsSync(path.join(path.dirname(dir), "escape.png")), false);
  assert.equal(fs.existsSync(path.join(path.dirname(dir), "escape.wav")), false);
});

test("resolveOutputDir resolves explicit, env and default paths against baseDir", (t) => {
  const dir = makeTempDir(t);
  const saved = {
    base: process.env.RETRO_ASSET_BASE_DIR,
    out: process.env.RETRO_ASSET_OUTPUT_DIR,
  };
  t.after(() => {
    if (saved.base === undefined) delete process.env.RETRO_ASSET_BASE_DIR;
    else process.env.RETRO_ASSET_BASE_DIR = saved.base;
    if (saved.out === undefined) delete process.env.RETRO_ASSET_OUTPUT_DIR;
    else process.env.RETRO_ASSET_OUTPUT_DIR = saved.out;
  });

  delete process.env.RETRO_ASSET_BASE_DIR;
  delete process.env.RETRO_ASSET_OUTPUT_DIR;

  assert.equal(resolveOutputDir("out", dir), path.resolve(dir, "out"));
  assert.equal(resolveOutputDir(path.join(dir, "abs")), path.resolve(dir, "abs"));
  assert.equal(resolveOutputDir(undefined, dir), path.resolve(dir, "assets"));

  process.env.RETRO_ASSET_OUTPUT_DIR = "custom_out";
  assert.equal(resolveOutputDir(undefined, dir), path.resolve(dir, "custom_out"));
  assert.equal(resolveOutputDir("explicit", dir), path.resolve(dir, "explicit"));

  process.env.RETRO_ASSET_BASE_DIR = dir;
  assert.equal(resolveOutputDir("rel"), path.resolve(dir, "rel"));

  assert.throws(() => resolveOutputDir("   ", dir), /outputDir must be a non-empty path string/);
});

test("generateAsset uses spec.output_dir relative to baseDir and outputDir override wins", (t) => {
  const dir = makeTempDir(t);
  const spec = makeSpec({ output_dir: "public/assets/items" });
  const relative = generateAsset(spec, { baseDir: dir });
  assert.equal(relative.outputDir, path.join(dir, "public", "assets", "items"));
  assert.ok(fs.existsSync(path.join(dir, "public", "assets", "items", "item_coin.png")));

  const override = path.join(dir, "override");
  const overridden = generateAsset(spec, { baseDir: dir, outputDir: override });
  assert.equal(overridden.outputDir, override);
  assert.ok(fs.existsSync(path.join(override, "item_coin.png")));
});

// ---------------------------------------------------------------- image -> spec

const TEST_CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  TEST_CRC_TABLE[n] = c >>> 0;
}

function testCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TEST_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(testCrc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

// builds a minimal PNG from raw (unfiltered) scanlines with a chosen filter.
function buildPng({ width, height, bitDepth = 8, colorType = 6, rawRows, plte, trns, filter = 0, interlace = 0 }) {
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  const filtered = [];
  let prev = Buffer.alloc(rawRows[0].length);
  for (const raw of rawRows) {
    const out = Buffer.alloc(raw.length + 1);
    out[0] = filter;
    for (let i = 0; i < raw.length; i++) {
      const a = i >= bpp ? raw[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[i + 1] = (raw[i] - pred) & 0xff;
    }
    filtered.push(out);
    prev = raw;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;
  const chunks = [pngChunk("IHDR", ihdr)];
  if (plte) chunks.push(pngChunk("PLTE", plte));
  if (trns) chunks.push(pngChunk("tRNS", trns));
  chunks.push(pngChunk("IDAT", zlib.deflateSync(Buffer.concat(filtered))));
  chunks.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks]);
}

test("decodePng reads RGBA filters, indexed/grayscale types and rejects unsupported PNGs", () => {
  const rawRows = [
    Buffer.from([10, 20, 30, 255, 40, 50, 60, 128]),
    Buffer.from([70, 80, 90, 255, 100, 110, 120, 0]),
  ];
  for (const filter of [0, 1, 2, 3, 4]) {
    const img = decodeImagePng(buildPng({ width: 2, height: 2, colorType: 6, rawRows, filter }));
    assert.equal(img.width, 2);
    assert.equal(img.height, 2);
    assert.deepEqual([...img.pixels], [...Buffer.concat(rawRows)]);
  }

  const rgb = decodeImagePng(
    buildPng({
      width: 2,
      height: 1,
      colorType: 2,
      filter: 1,
      rawRows: [Buffer.from([1, 2, 3, 4, 5, 6])],
      trns: Buffer.from([0, 1, 0, 2, 0, 3]),
    }),
  );
  assert.deepEqual([...rgb.pixels], [1, 2, 3, 0, 4, 5, 6, 255]);

  const indexed = decodeImagePng(
    buildPng({
      width: 2,
      height: 2,
      colorType: 3,
      bitDepth: 4,
      filter: 1,
      rawRows: [Buffer.from([0x01]), Buffer.from([0x23])],
      plte: Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]),
      trns: Buffer.from([255, 128]),
    }),
  );
  assert.deepEqual(
    [...indexed.pixels],
    [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 255, 255, 255],
  );

  const gray = decodeImagePng(
    buildPng({ width: 2, height: 1, colorType: 0, bitDepth: 1, rawRows: [Buffer.from([0b10000000])] }),
  );
  assert.deepEqual([...gray.pixels], [255, 255, 255, 255, 0, 0, 0, 255]);

  const grayAlpha = decodeImagePng(
    buildPng({ width: 1, height: 1, colorType: 4, rawRows: [Buffer.from([77, 200])] }),
  );
  assert.deepEqual([...grayAlpha.pixels], [77, 77, 77, 200]);

  assert.throws(() => decodeImagePng(Buffer.from("not a png")), /not a PNG/);
  assert.throws(
    () =>
      decodeImagePng(
        buildPng({ width: 1, height: 1, rawRows: [Buffer.from([1, 2, 3, 4])], interlace: 1 }),
      ),
    /Interlaced PNGs/,
  );
  assert.throws(
    () =>
      decodeImagePng(
        buildPng({ width: 1, height: 1, colorType: 0, bitDepth: 16, rawRows: [Buffer.alloc(2)] }),
      ),
    /16-bit PNGs/,
  );
});

test("imageToAssetSpec round-trips a generated sprite back to an identical PNG (full RGB default)", (t) => {
  const dir = makeTempDir(t);
  const png = encodeSprite(SPRITE).buffer;
  const file = path.join(dir, "item_coin.png");
  fs.writeFileSync(file, png);
  const spec = imageToAssetSpec({ imagePath: file, baseDir: dir });
  assert.equal(spec.name, "item_coin");
  assert.equal(spec.category, "items");
  assert.equal(spec.grid, "4x4");
  assert.equal(spec.output_dir, "public/assets/items");
  assert.equal(spec.sprites.length, 1);
  assert.equal(spec.sprites[0].name, "item_coin");
  assert.equal(spec.sprites[0].scale, 2);
  assert.equal(spec.sprites[0].palette, undefined);
  assert.equal(spec.sprites[0].pixels.length, 4);
  assert.deepEqual(spec.sprites[0].pixels[0], ["#00000000", "#1a1c2c", "#1a1c2c", "#00000000"]);
  assert.equal(validateAssetSpec(spec).valid, true);
  assert.deepEqual(generateSprite(spec.sprites[0], { outputDir: path.join(dir, "out") }).buffer, png);

  // extract mode still returns an indexed palette (no fixed retro palette)
  const extracted = imageToAssetSpec({ imagePath: file, baseDir: dir, palette: "extract" });
  assert.equal(extracted.sprites[0].scale, 2);
  assert.deepEqual(extracted.sprites[0].palette, SPRITE.palette);
  assert.deepEqual(extracted.sprites[0].grid, SPRITE.grid);
  assert.equal(validateAssetSpec(extracted).valid, true);
});

test("imageToAssetSpec preserves custom colors, resamples grids and snaps project palette", (t) => {
  const dir = makeTempDir(t);
  const custom = {
    name: "item_gem",
    scale: 1,
    palette: { ".": "#00000000", A: "#aa0000", B: "#00aa00", C: "#0000aa", D: "#aaaa00" },
    grid: [".AAA", "ABAA", "CCCC", "CDCC"],
  };
  const src = encodeSprite(custom);
  const file = path.join(dir, "item_gem.png");
  fs.writeFileSync(file, src.buffer);

  const spec = imageToAssetSpec({ imagePath: "item_gem.png", baseDir: dir, palette: "extract" });
  assert.equal(spec.category, "items");
  assert.equal(spec.grid, "4x4");
  assert.equal(spec.sprites[0].scale, 1);
  assert.equal(Object.keys(spec.sprites[0].palette).length, 5);
  assert.deepEqual(
    new Set(Object.values(spec.sprites[0].palette)),
    new Set(["#00000000", "#aa0000", "#00aa00", "#0000aa", "#aaaa00"]),
  );
  assert.deepEqual(decodeImagePng(encodeSprite(spec.sprites[0]).buffer).pixels, decodeImagePng(src.buffer).pixels);

  // resample 4x4 -> 2x2 by majority color (regions are dominated by A and C)
  const resampled = imageToAssetSpec({ imagePath: file, grid: "2x2", palette: "extract" });
  const sprite = resampled.sprites[0];
  assert.equal(resampled.grid, "2x2");
  assert.equal(sprite.scale, 2);
  assert.equal(sprite.palette[sprite.grid[0][0]], "#aa0000");
  assert.equal(sprite.palette[sprite.grid[0][1]], "#aa0000");
  assert.equal(sprite.palette[sprite.grid[1][0]], "#0000aa");
  assert.equal(sprite.palette[sprite.grid[1][1]], "#0000aa");
  assert.equal(validateAssetSpec(resampled).valid, true);

  // full mode preserves all source colors losslessly in pixels[]
  const full = imageToAssetSpec({ imagePath: file });
  assert.equal(full.sprites[0].pixels.length, 4);
  assert.equal(full.sprites[0].pixels[0][1], "#aa0000");
  assert.equal(full.sprites[0].pixels[0][0], "#00000000");
  assert.deepEqual(decodeImagePng(encodeSprite(full.sprites[0]).buffer).pixels, decodeImagePng(src.buffer).pixels);

  // project mode snaps colors to Sweetie 16 keys
  const projected = imageToAssetSpec({ imagePath: file, palette: "project" });
  const sweetieKeys = new Set([".", ...Object.keys(PALETTE).filter((k) => k !== ".")]);
  assert.ok(Object.keys(projected.sprites[0].palette).every((k) => sweetieKeys.has(k)));
  const count = Object.keys(projected.sprites[0].palette).length;
  assert.ok(count >= 1 && count <= 17);
  assert.equal(validateAssetSpec(projected).valid, true);
});

test("imageToAssetSpec extracts large palettes, preserves full RGB and infers names", (t) => {
  const dir = makeTempDir(t);
  const colors = Array.from({ length: 20 }, (_, i) => [i * 12 + 1, 100, 200, 255]);
  const row = Buffer.concat([...colors.map((c) => Buffer.from(c)), Buffer.from([0, 0, 0, 0])]);
  const file = path.join(dir, "item_many.png");
  fs.writeFileSync(file, buildPng({ width: 21, height: 1, colorType: 6, rawRows: [row], filter: 2 }));

  // full mode: every pixel preserved, no palette cap
  const full = imageToAssetSpec({ imagePath: file });
  const fullSprite = full.sprites[0];
  assert.equal(full.name, "item_many");
  assert.equal(full.category, "items");
  assert.equal(full.grid, "21x1");
  assert.equal(fullSprite.pixels[0].length, 21);
  assert.equal(fullSprite.pixels[0][19], "#e564c8");
  assert.equal(fullSprite.pixels[0][20], "#00000000");
  assert.equal(validateAssetSpec(full).valid, true);
  assert.deepEqual(decodeImagePng(encodeSprite(fullSprite).buffer).pixels, decodeImagePng(buildPng({ width: 21, height: 1, colorType: 6, rawRows: [row], filter: 2 })).pixels);

  // extract mode is no longer capped at 12 keys
  const spec = imageToAssetSpec({ imagePath: file, palette: "extract" });
  const sprite = spec.sprites[0];
  assert.equal(Object.keys(sprite.palette).length, 21);
  assert.equal(sprite.palette["."], "#00000000");
  assert.equal(sprite.grid[0].length, 21);
  assert.ok(sprite.grid[0].includes("."));
  assert.equal(validateAssetSpec(spec).valid, true);

  // all-transparent image detects scale=2; palette stays minimal (no forced padding)
  const blank = encodeSprite({
    name: "item_blank",
    palette: { ".": "#00000000", K: "#1a1c2c", Y: "#ffcd75", W: "#f4f4f4" },
    grid: ["..", ".."],
    scale: 1,
  }).buffer;
  fs.writeFileSync(file, blank);
  const padded = imageToAssetSpec({ imagePath: file, name: "item_blank", palette: "extract" });
  assert.equal(padded.grid, "1x1");
  assert.equal(padded.sprites[0].scale, 2);
  assert.equal(Object.keys(padded.sprites[0].palette).length, 1);
  assert.deepEqual(padded.sprites[0].grid, ["."]);
  assert.equal(validateAssetSpec(padded).valid, true);
});

test("imageToAssetSpec converts the 32x32 sample tile losslessly with full RGB", (t) => {
  const sample = path.resolve("tile_03_08.png");
  if (!fs.existsSync(sample)) return;
  const spec = imageToAssetSpec({ imagePath: sample, name: "tile_03_08", category: "world" });
  assert.equal(spec.grid, "32x32");
  assert.equal(spec.sprites[0].scale, 1);
  assert.equal(spec.sprites[0].pixels[0].length, 32);
  assert.equal(spec.sprites[0].pixels.length, 32);
  assert.equal(validateAssetSpec(spec).valid, true);
  const out = path.join(makeTempDir(t), "tile_03_08.png");
  const generated = generateSprite(spec.sprites[0], { outputDir: path.dirname(out) });
  assert.deepEqual(
    decodeImagePng(generated.buffer).pixels,
    decodeImagePng(fs.readFileSync(sample)).pixels,
  );
});

test("imageToAssetSpec reports invalid inputs and infers grid scale from ratio", (t) => {
  const dir = makeTempDir(t);
  const png = encodeSprite(SPRITE).buffer;
  const file = path.join(dir, "item_coin.png");
  fs.writeFileSync(file, png);
  fs.writeFileSync(path.join(dir, "not_image.png"), "hello");
  fs.writeFileSync(path.join(dir, "sprite.png"), png);

  assert.throws(() => imageToAssetSpec({ imagePath: path.join(dir, "missing.png") }), /Unable to read image/);
  assert.throws(() => imageToAssetSpec({ imagePath: "not_image.png", baseDir: dir }), /not a PNG/);
  assert.throws(() => imageToAssetSpec({ imagePath: file, grid: "nope" }), /Invalid grid/);
  assert.throws(() => imageToAssetSpec({ imagePath: file, scale: 3 }), /not divisible by scale 3/);
  assert.throws(() => imageToAssetSpec({ imagePath: file, category: "audio-sfx" }), /Invalid category/);
  assert.throws(() => imageToAssetSpec({ imagePath: file, name: "Bad-Name" }), /Invalid asset name/);
  assert.throws(() => imageToAssetSpec({ imagePath: "sprite.png", baseDir: dir }), /Cannot infer category/);

  const explicit = imageToAssetSpec({ imagePath: "sprite.png", baseDir: dir, name: "prop_test", category: "ui" });
  assert.equal(explicit.category, "ui");
  assert.equal(explicit.output_dir, "public/assets/ui");
  assert.equal(explicit.name, "prop_test");

  // 8x8 image (4x4 grid at scale 2) with explicit grid 4x4 keeps scale 2
  const explicitGrid = imageToAssetSpec({ imagePath: file, grid: "4x4" });
  assert.equal(explicitGrid.sprites[0].scale, 2);
});

test("image_to_spec sidecar script matches the lib output and writes --out", (t) => {
  const dir = makeTempDir(t);
  const png = encodeSprite(SPRITE).buffer;
  const file = path.join(dir, "item_coin.png");
  fs.writeFileSync(file, png);
  const script = path.resolve("skills/image-to-spec/scripts/image_to_spec.mjs");
  const expected = imageToAssetSpec({ imagePath: file });

  const stdout = execFileSync(process.execPath, [script, file], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), expected);

  const optionsStdout = execFileSync(
    process.execPath,
    [script, file, "--grid", "2x2", "--palette", "project", "--name", "item_coin"],
    { encoding: "utf8" },
  );
  assert.deepEqual(
    JSON.parse(optionsStdout),
    imageToAssetSpec({ imagePath: file, grid: "2x2", palette: "project", name: "item_coin" }),
  );

  const outPath = path.join(dir, "nested", "spec.json");
  execFileSync(process.execPath, [script, file, "--out", outPath], { encoding: "utf8", stdio: "pipe" });
  assert.deepEqual(JSON.parse(fs.readFileSync(outPath, "utf8")), expected);

  assert.throws(
    () => execFileSync(process.execPath, [script, path.join(dir, "missing.png")], { encoding: "utf8", stdio: "pipe" }),
    /Unable to read image|Command failed/,
  );
});

test("scaleSpriteEntry scales pixels/grid with a fixed canvas by default and can scale the canvas", () => {
  // 4x4 full-RGB sprite with a 2x2 opaque block; scale x2 keeps the 4x4 canvas
  const sprite = {
    name: "item_px",
    scale: 1,
    pixels: [
      ["#00000000", "#00000000", "#00000000", "#00000000"],
      ["#00000000", "#ff0000", "#00ff00", "#00000000"],
      ["#00000000", "#0000ff", "#ffff00", "#00000000"],
      ["#00000000", "#00000000", "#00000000", "#00000000"],
    ],
  };
  const fixed = scaleSpriteEntry(sprite, 2);
  assert.equal(fixed.pixels.length, 4);
  assert.equal(fixed.pixels[0].length, 4);
  assert.deepEqual(fixed.pixels[0], ["#ff0000", "#ff0000", "#00ff00", "#00ff00"]);
  assert.deepEqual(fixed.pixels[1], ["#ff0000", "#ff0000", "#00ff00", "#00ff00"]);
  assert.deepEqual(fixed.pixels[2], ["#0000ff", "#0000ff", "#ffff00", "#ffff00"]);
  assert.equal(validateSpriteEntry(fixed).errors.length, 0);

  const scaledCanvas = scaleSpriteEntry(sprite, 2, "scaled");
  assert.equal(scaledCanvas.pixels.length, 8);
  assert.equal(scaledCanvas.pixels[0].length, 8);
  assert.equal(validateSpriteEntry(scaledCanvas).errors.length, 0);

  // palette + grid stays palette + grid; out-of-canvas cells become transparent '.'
  const gridSprite = {
    name: "item_grid",
    scale: 1,
    palette: { A: "#aa0000", B: "#00aa00" },
    grid: [".A.", "ABA", ".A."],
  };
  const scaledGrid = scaleSpriteEntry(gridSprite, 1.5);
  assert.equal(scaledGrid.grid.length, 3);
  assert.equal(scaledGrid.grid[0].length, 3);
  assert.deepEqual(scaledGrid.palette, gridSprite.palette);
  assert.ok(scaledGrid.grid.some((row) => row.includes(".")));
  assert.equal(validateSpriteEntry(scaledGrid).errors.length, 0);
  assert.throws(() => scaleSpriteEntry(sprite, 0), /scale must be a positive number/);
});

test("scaleAssetSpec preserves metadata and supports fit/canvas options", () => {
  const spec = {
    name: "item_px",
    category: "items",
    priority: "mvp",
    status: "spec",
    grid: "4x4",
    output_dir: "public/assets/items",
    frames: { pattern: "item_px_<frame>", count: 2 },
    sprites: [
      {
        name: "item_px_0",
        scale: 2,
        pixels: [
          ["#00000000", "#00000000", "#00000000", "#00000000"],
          ["#00000000", "#ff0000", "#ff0000", "#00000000"],
          ["#00000000", "#ff0000", "#ff0000", "#00000000"],
          ["#00000000", "#00000000", "#00000000", "#00000000"],
        ],
      },
      {
        name: "item_px_1",
        scale: 2,
        pixels: [
          ["#00000000", "#00000000", "#00000000", "#00000000"],
          ["#00000000", "#00ff00", "#00ff00", "#00000000"],
          ["#00000000", "#00ff00", "#00ff00", "#00000000"],
          ["#00000000", "#00000000", "#00000000", "#00000000"],
        ],
      },
    ],
  };
  const scaled = scaleAssetSpec(spec, { scale: 2 });
  assert.equal(scaled.name, "item_px");
  assert.equal(scaled.grid, "4x4");
  assert.deepEqual(scaled.frames, spec.frames);
  assert.equal(scaled.sprites.length, 2);
  assert.equal(scaled.sprites[0].pixels.length, 4);
  assert.equal(validateAssetSpec(scaled).valid, true);

  const canvasScaled = scaleAssetSpec(spec, { scale: 2, canvas: "scaled" });
  assert.equal(canvasScaled.grid, "8x8");
  assert.equal(validateAssetSpec(canvasScaled).valid, true);

  // fit scales the 2x2 content of a 4x4 canvas to fill it (factor 2)
  const fit = scaleAssetSpec(spec, { fit: true });
  assert.equal(fit.sprites[0].pixels[0][0], "#ff0000");
  assert.equal(fit.sprites[0].pixels[3][3], "#ff0000");
  assert.equal(fit.sprites[1].pixels[0][0], "#00ff00");

  assert.throws(() => scaleAssetSpec(spec, {}), /scale .* or fit: true is required/);
  assert.throws(() => scaleAssetSpec(spec, { scale: 2, fit: true }), /either scale or fit/);
  assert.throws(() => scaleAssetSpec(spec, { scale: -1 }), /scale must be a positive number/);
  assert.throws(() => scaleAssetSpec(spec, { scale: 2, canvas: "huge" }), /canvas must be/);
  assert.throws(() => scaleAsset({ spec }), /scale .* or fit: true is required/);
  assert.throws(() => scaleAsset({}), /requires imagePath .* or spec/);
});

test("scaleAsset scales the 32x32 sample block to align with the 32x32 tile", (t) => {
  const block = path.resolve("block_01_01.png");
  const tile = path.resolve("tile_03_08.png");
  if (!fs.existsSync(block) || !fs.existsSync(tile)) return;
  const fitSpec = scaleAsset({
    imagePath: block,
    name: "block_01_01",
    category: "world",
    fit: true,
  });
  assert.equal(fitSpec.grid, "32x32");
  assert.equal(fitSpec.sprites[0].scale, 1);
  assert.equal(fitSpec.sprites[0].pixels.length, 32);
  assert.equal(fitSpec.sprites[0].pixels[0].length, 32);
  const out = generateSprite(fitSpec.sprites[0], { outputDir: makeTempDir(t) });
  assert.equal(out.record.width, 32);
  assert.equal(out.record.height, 32);
  const png = decodeImagePng(out.buffer);
  // visible content now fills the full 32x32 canvas (no 4px transparent margin)
  let minX = 32, minY = 32, maxX = -1, maxY = -1;
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      if (png.pixels[(y * 32 + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  assert.deepEqual([minX, minY, maxX, maxY], [0, 0, 31, 31]);

  // explicit 4/3 factor matches fit for the centered 24x24 content
  const factorSpec = scaleAsset({ imagePath: block, name: "block_01_01", category: "world", scale: 4 / 3 });
  assert.deepEqual(factorSpec.sprites[0].pixels, fitSpec.sprites[0].pixels);
});

test("scale_asset sidecar script matches the lib output and writes --out", (t) => {
  const dir = makeTempDir(t);
  const png = encodeSprite(SPRITE).buffer;
  const imageFile = path.join(dir, "item_coin.png");
  fs.writeFileSync(imageFile, png);
  const script = path.resolve("skills/scale-asset/scripts/scale_asset.mjs");

  const expected = scaleAsset({ imagePath: imageFile, scale: 2, baseDir: dir });
  const stdout = execFileSync(process.execPath, [script, imageFile, "--scale", "2"], {
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(stdout), expected);

  const specFile = path.join(dir, "spec.json");
  fs.writeFileSync(specFile, JSON.stringify(makeSpec()));
  const specOut = JSON.parse(
    execFileSync(process.execPath, [script, specFile, "--fit"], { encoding: "utf8" }),
  );
  assert.deepEqual(specOut, scaleAsset({ spec: makeSpec(), fit: true }));

  const outPath = path.join(dir, "nested", "scaled.json");
  execFileSync(process.execPath, [script, imageFile, "--fit", "--out", outPath], {
    encoding: "utf8",
    stdio: "pipe",
  });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(outPath, "utf8")),
    scaleAsset({ imagePath: imageFile, fit: true, baseDir: dir }),
  );

  assert.throws(
    () =>
      execFileSync(process.execPath, [script, imageFile], { encoding: "utf8", stdio: "pipe" }),
    /Command failed/,
  );
});

test("bundled skill runtime matches dist/lib and all skills are discoverable", () => {
  const runtimeDirs = [
    path.resolve("skills/retro-game-assets/scripts/lib"),
    path.resolve("skills/scale-asset/scripts/lib"),
  ];
  const distDir = path.resolve("dist/lib");
  const expected = fs
    .readdirSync(distDir)
    .filter((entry) => entry.endsWith(".js"))
    .sort();
  for (const runtimeDir of runtimeDirs) {
    assert.deepEqual(fs.readdirSync(runtimeDir).sort(), expected);
    for (const file of expected) {
      assert.deepEqual(
        fs.readFileSync(path.join(runtimeDir, file)),
        fs.readFileSync(path.join(distDir, file)),
        `${file} is stale; run npm run build`,
      );
    }
  }

  const skills = loadBundledSkills(path.resolve("skills"));
  assert.deepEqual(
    skills.map((skill) => skill.name),
    ["create-game-asset", "image-to-spec", "retro-asset-spec", "retro-game-assets", "scale-asset"],
  );
  for (const skill of skills) {
    assert.equal(skill.id, skill.name);
    assert.ok(skill.description.length > 20);
    assert.ok(fs.existsSync(skill.path));
    assert.ok(!skill.content.startsWith("---"));
    assert.match(skill.content, /^# /);
  }
});

test("retro_asset.mjs subcommands mirror all seven asset tools", (t) => {
  const dir = makeTempDir(t);
  const script = path.resolve("skills/retro-game-assets/scripts/retro_asset.mjs");
  const run = (args, input) =>
    JSON.parse(
      execFileSync(process.execPath, [script, ...args], {
        cwd: dir,
        input: input === undefined ? "" : JSON.stringify(input),
        encoding: "utf8",
      }),
    );

  assert.deepEqual(run(["list_conventions"]), conventionsReference());

  const spriteInput = {
    name: SPRITE.name,
    scale: SPRITE.scale,
    palette: SPRITE.palette,
    grid: SPRITE.grid,
    outputDir: "out/sprite",
  };
  const spriteResult = run(["generate_sprite"], spriteInput);
  assert.deepEqual(
    spriteResult,
    generateSprite(
      { name: SPRITE.name, scale: SPRITE.scale, palette: SPRITE.palette, grid: SPRITE.grid },
      { outputDir: "out/sprite", baseDir: dir },
    ).record,
  );
  assert.deepEqual(fs.readFileSync(spriteResult.file), encodeSprite(SPRITE).buffer);

  const sfxInput = {
    name: SFX.name,
    wave: SFX.wave,
    freqStart: SFX.freq_start,
    freqEnd: SFX.freq_end,
    duration: SFX.duration,
    volume: SFX.volume,
    outputDir: "out/sfx",
  };
  const sfxResult = run(["generate_sfx"], sfxInput);
  assert.deepEqual(sfxResult, generateSfx(SFX, { outputDir: "out/sfx", baseDir: dir }).record);
  assert.deepEqual(fs.readFileSync(sfxResult.file), encodeSfx(SFX).buffer);

  const assetPayload = {
    output_dir: "out/asset",
    sprites: [
      { ...SPRITE, name: "item_a" },
      { ...SPRITE, name: "item_b" },
    ],
    sfx: [{ ...SFX, name: "sfx_b" }],
  };
  const assetFile = path.join(dir, "asset-input.json");
  fs.writeFileSync(assetFile, JSON.stringify({ spec: assetPayload }));
  const assetResult = run(["generate_asset", assetFile]);
  const expectedAsset = generateAsset(assetPayload, { baseDir: dir });
  assert.deepEqual(assetResult, {
    outputDir: expectedAsset.outputDir,
    counts: { sprites: 2, sfx: 1 },
    generated: expectedAsset.records,
  });
  for (const item of expectedAsset.items) {
    assert.deepEqual(fs.readFileSync(item.record.file), item.buffer);
  }

  const spec = {
    name: "item_coin",
    category: "items",
    priority: "mvp",
    status: "spec",
    grid: "4x4",
    output_dir: "public/assets/items",
    sprites: [{ ...SPRITE, name: "item_coin" }],
  };
  assert.deepEqual(run(["validate_asset"], { spec }), validateAssetSpec(spec));
  assert.deepEqual(run(["validate_asset", JSON.stringify({ spec })]), validateAssetSpec(spec));

  const imageFile = path.join(dir, "item_coin.png");
  fs.writeFileSync(imageFile, encodeSprite(SPRITE).buffer);
  assert.deepEqual(
    run(["image_to_spec"], { imagePath: "item_coin.png" }),
    imageToAssetSpec({ imagePath: "item_coin.png", baseDir: dir }),
  );
  assert.deepEqual(
    run(["scale_asset"], { imagePath: "item_coin.png", scale: 2 }),
    scaleAsset({ imagePath: "item_coin.png", scale: 2, baseDir: dir }),
  );
  assert.deepEqual(
    run(["scale_asset"], { spec, fit: true }),
    scaleAsset({ spec, fit: true }),
  );

  assert.throws(
    () =>
      execFileSync(process.execPath, [script, "unknown_command"], {
        cwd: dir,
        input: "",
        encoding: "utf8",
        stdio: "pipe",
      }),
    /Command failed/,
  );
});

test("generate_assets.mjs shares the runtime validation and default scale", (t) => {
  const dir = makeTempDir(t);
  const script = path.resolve("skills/retro-game-assets/scripts/generate_assets.mjs");
  const spec = {
    output_dir: "out",
    sprites: [{ name: "item_coin", palette: SPRITE.palette, grid: SPRITE.grid }],
  };
  const stdout = execFileSync(process.execPath, [script], {
    cwd: dir,
    input: JSON.stringify(spec),
    encoding: "utf8",
  });
  assert.match(stdout, /Generated sprite:/);
  const expected = generateAsset(spec, { baseDir: dir });
  assert.deepEqual(fs.readFileSync(expected.records[0].file), encodeSprite(spec.sprites[0]).buffer);

  const bad = {
    output_dir: "bad",
    sprites: [{ name: "../evil", palette: SPRITE.palette, grid: SPRITE.grid }],
  };
  assert.throws(
    () =>
      execFileSync(process.execPath, [script], {
        cwd: dir,
        input: JSON.stringify(bad),
        encoding: "utf8",
        stdio: "pipe",
      }),
    /Command failed/,
  );
  assert.equal(fs.existsSync(path.join(dir, "bad")), false);
});

test("MCP server lists tools, serves guides and generates assets over stdio", async (t) => {
  const dir = makeTempDir(t);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve("dist/mcp.js")],
    cwd: process.cwd(),
    env: { ...process.env, RETRO_ASSET_BASE_DIR: dir },
    stderr: "pipe",
  });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  t.after(() => client.close());
  await client.connect(transport);

  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    [
      "generate_asset",
      "generate_sfx",
      "generate_sprite",
      "get_guide",
      "image_to_spec",
      "list_conventions",
      "scale_asset",
      "validate_asset",
    ],
  );
  for (const tool of tools) {
    assert.ok(tool.description.length > 20, `${tool.name} needs a description`);
    assert.equal(tool.inputSchema.type, "object");
  }

  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(Array.isArray(result.content) && result.content[0].type === "text");
    return { ...result, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
  };

  const guideIndex = await call("get_guide");
  assert.match(guideIndex.content[0].text, /create-game-asset/);
  for (const name of ["create-game-asset", "image-to-spec", "retro-asset-spec", "retro-game-assets", "scale-asset"]) {
    const guide = await call("get_guide", { skill: name });
    assert.equal(guide.value.name, name);
    assert.ok(guide.value.content.startsWith("# "));
  }
  const missingGuide = await call("get_guide", { skill: "nope" });
  assert.equal(missingGuide.isError, true);

  for (const tool of tools) {
    const help = await call(tool.name, { help: true });
    assert.notEqual(help.isError, true, `${tool.name} help failed`);
    if (tool.name === "get_guide") assert.ok(help.value.skills.length >= 5);
    else assert.ok(help.value.guides.length >= 1 && help.value.guides[0].content.startsWith("# "));
  }

  assert.deepEqual((await call("list_conventions")).value, conventionsReference());

  const sprite = await call("generate_sprite", {
    name: SPRITE.name,
    scale: SPRITE.scale,
    palette: SPRITE.palette,
    grid: SPRITE.grid,
    outputDir: "out/mcp",
  });
  assert.equal(sprite.value.file, path.join(dir, "out", "mcp", "item_coin.png"));
  assert.deepEqual(fs.readFileSync(sprite.value.file), encodeSprite(SPRITE).buffer);

  const bad = await call("generate_sprite", { name: "../evil", palette: SPRITE.palette, grid: SPRITE.grid });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /Invalid sprite name/);
});
