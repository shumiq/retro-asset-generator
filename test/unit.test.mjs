import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";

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
  assert.equal(conventions.defaultScale, DEFAULT_SCALE);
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
    () => encodeSprite({ ...SPRITE, palette: { ".": "#00000000", K: "#1a1c2c", Y: "#ffcd75" } }),
    /palette must have 4-12 keys/,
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
  assert.match(noK.warnings.join(" "), /no outline key K/);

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

test("validateSfxEntry enforces ranges and wave values", () => {
  assert.deepEqual(validateSfxEntry(SFX).errors, []);

  const bad = validateSfxEntry({
    name: "Bad-Name",
    wave: "pulse",
    freq_start: 0,
    freq_end: -5,
    duration: 2.5,
    volume: 0.9,
  });
  const msg = bad.errors.join(" ");
  assert.match(msg, /Invalid SFX name/);
  assert.match(msg, /wave must be one of/);
  assert.match(msg, /freq_start must be a positive number/);
  assert.match(msg, /freq_end must be a positive number/);
  assert.match(msg, /duration must be between 0.02 and 2/);
  assert.match(msg, /volume must be between 0.1 and 0.6/);

  const tooShort = validateSfxEntry({ ...SFX, duration: 0.001, volume: 0.01 });
  assert.match(tooShort.errors.join(" "), /duration must be between/);
  assert.match(tooShort.errors.join(" "), /volume must be between/);

  const alias = validateSfxEntry({ ...SFX, freq_start: 20000 });
  assert.deepEqual(alias.errors, []);
  assert.match(alias.warnings.join(" "), /above Nyquist/);

  assert.throws(() => encodeSfx({ ...SFX, duration: 3 }), /Invalid SFX "sfx_coin_pickup".*duration/);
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
  assert.match(result.warnings.join(" "), /no outline key K/);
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
    makeSfxSpec({ sfx: [{ ...structuredClone(SFX), wave: "pulse", duration: 9, volume: 0.99, freq_start: -1 }] }),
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
        { sprites: [structuredClone(SPRITE)], sfx: [{ ...structuredClone(SFX), duration: 5 }] },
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
