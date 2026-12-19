import {
  DEFAULT_WAVE,
  SAMPLE_BITS,
  SAMPLE_RATE,
  type FreqCurve,
  type WaveType,
} from "./constants.js";
import { RetroAssetError } from "./errors.js";
import { validateSfxEntry } from "./validate.js";

export interface EnvelopeSpec {
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
}

export interface ModulationSpec {
  rate: number;
  depth: number;
}

export interface SfxVoice {
  wave?: WaveType;
  freq_start?: number;
  freq_end?: number;
  freq_curve?: FreqCurve;
  duration?: number;
  volume?: number;
  offset?: number;
  pan?: number;
  duty?: number;
  envelope?: EnvelopeSpec;
  vibrato?: ModulationSpec;
  tremolo?: ModulationSpec;
  seed?: number;
}

export interface SfxSpec extends SfxVoice {
  name: string;
  duration: number;
  volume: number;
  sample_rate?: number;
  channels?: number;
  layers?: SfxVoice[];
}

export interface EncodedSfx {
  buffer: Buffer;
  wave: WaveType;
  sampleRate: number;
  channels: number;
  bitDepth: number;
  samples: number;
  duration: number;
  layers: number;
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

function oscSample(wave: WaveType, phase: number, duty: number, rng: () => number): number {
  const p = phase % 1;
  switch (wave) {
    case "square":
      return p < 0.5 ? 1 : -1;
    case "pulse":
      return p < duty ? 1 : -1;
    case "triangle":
      return 4 * Math.abs(p - 0.5) - 1;
    case "saw":
      return 2 * p - 1;
    case "sine":
      return Math.sin(2 * Math.PI * p);
    case "noise":
      return rng() * 2 - 1;
    default:
      return Math.sin(2 * Math.PI * p);
  }
}

function adsrLevel(tl: number, voiceDur: number, env: EnvelopeSpec): number {
  const attack = Math.max(0, env.attack ?? 0.005);
  const decay = Math.max(0, env.decay ?? 0.05);
  const sustain = Math.min(1, Math.max(0, env.sustain ?? 0.7));
  const release = Math.max(0, env.release ?? 0.05);

  const levelAt = (t: number): number => {
    if (attack > 0 && t < attack) return t / attack;
    if (decay > 0 && t < attack + decay) return 1 - (1 - sustain) * ((t - attack) / decay);
    return sustain;
  };

  const releaseStart = voiceDur - release;
  if (release > 0 && tl >= releaseStart) {
    const base = levelAt(Math.max(0, releaseStart));
    const relT = Math.min(1, (tl - releaseStart) / release);
    return Math.max(0, base * (1 - relT));
  }
  return Math.max(0, levelAt(tl));
}

/**
 * Validate and synthesize one SFX as PCM 16-bit WAV.
 * Legacy single-voice specs (no envelope/modulation/layers/pulse/stereo) follow
 * the original algorithm byte for byte. Extended specs support pulse duty,
 * exponential sweeps, ADSR, vibrato, tremolo, pan/stereo, seeded noise and
 * layered voices.
 */
export function encodeSfx(spec: SfxSpec, sampleRateOverride?: number): EncodedSfx {
  const validation = validateSfxEntry(spec);
  if (validation.errors.length > 0) {
    const label =
      spec && typeof spec.name === "string" && spec.name ? ` "${spec.name}"` : "";
    throw new RetroAssetError(`Invalid SFX${label}: ${validation.errors.join(" ")}`);
  }

  const sampleRate = sampleRateOverride ?? spec.sample_rate ?? SAMPLE_RATE;
  const duration = spec.duration;
  const volume = spec.volume;
  const channels = spec.channels ?? 1;
  const waveType: WaveType = spec.wave ?? DEFAULT_WAVE;
  const layers = spec.layers && spec.layers.length > 0 ? spec.layers : undefined;

  const isLegacy =
    !layers &&
    spec.envelope === undefined &&
    spec.vibrato === undefined &&
    spec.tremolo === undefined &&
    (spec.freq_curve === undefined || spec.freq_curve === "linear") &&
    spec.duty === undefined &&
    waveType !== "pulse" &&
    spec.seed === undefined &&
    (spec.pan === undefined || spec.pan === 0) &&
    channels === 1;

  const nSamples = Math.max(1, Math.floor(sampleRate * duration));

  if (isLegacy) {
    const fStart = spec.freq_start ?? 0;
    const fEnd = spec.freq_end ?? fStart;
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

      const sample = oscSample(waveType, phase, 0.5, rng);
      const value = Math.max(-32767, Math.min(32767, Math.round(sample * env * volume * 32767)));
      pcm.writeInt16LE(value, i * 2);
    }

    return finishWav(pcm, waveType, sampleRate, 1, nSamples, duration, 1);
  }

  const voices: SfxVoice[] = layers ?? [spec];
  const mono = new Float64Array(nSamples);
  const left = channels === 2 ? new Float64Array(nSamples) : undefined;
  const right = channels === 2 ? new Float64Array(nSamples) : undefined;
  const topPan = spec.pan ?? 0;
  const seedBase = spec.seed ?? 42;

  voices.forEach((voice, index) => {
    const voiceDur = voice.duration ?? duration;
    const voiceSamples = Math.max(1, Math.floor(sampleRate * voiceDur));
    const offset = Math.max(0, voice.offset ?? 0);
    const start = Math.floor(offset * sampleRate);
    if (start >= nSamples) return;

    const wave = voice.wave ?? (layers ? DEFAULT_WAVE : waveType);
    const fStart = voice.freq_start ?? spec.freq_start ?? 440;
    const fEnd = voice.freq_end ?? fStart;
    const curve = voice.freq_curve ?? "linear";
    const duty = voice.duty ?? 0.5;
    const voiceVolume = layers ? (voice.volume ?? 1) : 1;
    const pan = voice.pan ?? topPan;
    const seed =
      voice.seed !== undefined
        ? voice.seed
        : layers
          ? (seedBase + Math.imul(index, 0x9e3779b9)) >>> 0
          : seedBase;
    const rng = createSeededRng(seed);
    const envelope = voice.envelope;
    const vibrato = voice.vibrato;
    const tremolo = voice.tremolo;
    const lg = Math.cos(((pan + 1) * Math.PI) / 4);
    const rg = Math.sin(((pan + 1) * Math.PI) / 4);

    let phase = 0;
    const tail = Math.min(voiceSamples, nSamples - start);
    for (let j = 0; j < tail; j++) {
      const t = voiceSamples > 1 ? j / (voiceSamples - 1) : 0;
      const tl = j / sampleRate;

      let freq =
        curve === "exponential"
          ? fStart * Math.pow(fEnd / fStart, t)
          : fStart + (fEnd - fStart) * t;
      if (vibrato) {
        freq += vibrato.depth * Math.sin(2 * Math.PI * vibrato.rate * tl);
        if (freq < 0.0001) freq = 0.0001;
      }
      phase += freq / sampleRate;

      const sample = oscSample(wave, phase, duty, rng);
      let env: number;
      if (envelope) {
        env = adsrLevel(tl, voiceDur, envelope);
      } else {
        const attack = Math.min(1, j / Math.max(1, Math.floor(sampleRate * 0.005)));
        env = attack * (1 - t);
      }
      if (tremolo) {
        env *= 1 - tremolo.depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * tremolo.rate * tl));
      }

      const amp = sample * env * voiceVolume;
      const at = start + j;
      if (channels === 2) {
        left![at] += amp * lg;
        right![at] += amp * rg;
      } else {
        mono[at] += amp;
      }
    }
  });

  const pcm = Buffer.alloc(nSamples * channels * 2);
  const toPcm = (value: number): number =>
    Math.max(-32767, Math.min(32767, Math.round(value * volume * 32767)));

  if (channels === 2) {
    for (let i = 0; i < nSamples; i++) {
      pcm.writeInt16LE(toPcm(left![i]), i * 4);
      pcm.writeInt16LE(toPcm(right![i]), i * 4 + 2);
    }
  } else {
    for (let i = 0; i < nSamples; i++) {
      pcm.writeInt16LE(toPcm(mono[i]), i * 2);
    }
  }

  return finishWav(pcm, waveType, sampleRate, channels, nSamples, duration, voices.length);
}

function camelVoice(v: Record<string, unknown>): SfxVoice {
  return {
    wave: v.wave as WaveType | undefined,
    freq_start: (v.freq_start ?? v.freqStart) as number | undefined,
    freq_end: (v.freq_end ?? v.freqEnd) as number | undefined,
    freq_curve: (v.freq_curve ?? v.freqCurve) as FreqCurve | undefined,
    duration: v.duration as number | undefined,
    volume: v.volume as number | undefined,
    offset: v.offset as number | undefined,
    pan: v.pan as number | undefined,
    duty: v.duty as number | undefined,
    envelope: v.envelope as EnvelopeSpec | undefined,
    vibrato: v.vibrato as ModulationSpec | undefined,
    tremolo: v.tremolo as ModulationSpec | undefined,
    seed: v.seed as number | undefined,
  };
}

/** Normalize a plugin/CLI tool input (camelCase) into the snake_case SFX spec. */
export function toolInputToSfxSpec(input: Record<string, unknown>): SfxSpec {
  return {
    name: input.name as string,
    ...camelVoice(input),
    duration: input.duration as number,
    volume: input.volume as number,
    sample_rate: (input.sample_rate ?? input.sampleRate) as number | undefined,
    channels: input.channels as number | undefined,
    layers: Array.isArray(input.layers)
      ? input.layers.map((layer) => camelVoice((layer ?? {}) as Record<string, unknown>))
      : undefined,
  };
}

function finishWav(
  pcm: Buffer,
  wave: WaveType,
  sampleRate: number,
  channels: number,
  samples: number,
  duration: number,
  layers: number,
): EncodedSfx {
  const header = Buffer.alloc(44);
  const dataSize = pcm.length;
  const blockAlign = channels * (SAMPLE_BITS / 8);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28); // byte rate
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(SAMPLE_BITS, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return {
    buffer: Buffer.concat([header, pcm]),
    wave,
    sampleRate,
    channels,
    bitDepth: SAMPLE_BITS,
    samples,
    duration,
    layers,
  };
}
