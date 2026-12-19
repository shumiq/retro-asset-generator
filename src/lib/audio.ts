import {
  DEFAULT_WAVE,
  SAMPLE_BITS,
  SAMPLE_CHANNELS,
  SAMPLE_RATE,
  type WaveType,
} from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { validateSfxEntry } from "./validate.js";

export interface SfxSpec {
  name: string;
  wave?: WaveType;
  freq_start: number;
  freq_end?: number;
  duration: number;
  volume: number;
}

export interface EncodedSfx {
  buffer: Buffer;
  wave: WaveType;
  sampleRate: number;
  channels: number;
  bitDepth: number;
  samples: number;
  duration: number;
}

function createSeededRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Validate and synthesize one retro SFX as a 22050 Hz mono 16-bit PCM WAV.
 * Algorithm matches the game-maker generate_assets.mjs byte for byte.
 */
export function encodeSfx(spec: SfxSpec, sampleRate = SAMPLE_RATE): EncodedSfx {
  const validation = validateSfxEntry(spec);
  if (validation.errors.length > 0) {
    const label =
      spec && typeof spec.name === "string" && spec.name ? ` "${spec.name}"` : "";
    throw new RetroAssetError(`Invalid SFX${label}: ${validation.errors.join(" ")}`);
  }

  const duration = spec.duration;
  const fStart = spec.freq_start;
  const fEnd = spec.freq_end ?? fStart;
  const volume = spec.volume;
  const waveType: WaveType = spec.wave ?? DEFAULT_WAVE;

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
    let sample: number;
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
  header.writeUInt16LE(SAMPLE_CHANNELS, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(SAMPLE_BITS, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return {
    buffer: Buffer.concat([header, pcm]),
    wave: waveType,
    sampleRate,
    channels: SAMPLE_CHANNELS,
    bitDepth: SAMPLE_BITS,
    samples: nSamples,
    duration,
  };
}
