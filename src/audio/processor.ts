import type { AudioClip, AudioEnhancementSettings } from '../types';
import { getAudioContextConstructor } from './capabilities';

export interface PCMData {
  sampleRate: number;
  channels: Float32Array[];
  length: number;
  duration: number;
}

let sharedDecodeCtx: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext {
  if (!sharedDecodeCtx || sharedDecodeCtx.state === 'closed') {
    const Ctx = getAudioContextConstructor();
    if (!Ctx) {
      throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
    }
    sharedDecodeCtx = new Ctx();
  }
  return sharedDecodeCtx;
}

/**
 * Reads a Blob into an ArrayBuffer with FileReader fallback for older Safari & jsdom.
 */
export async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Blob konnte nicht gelesen werden.'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Decodes an audio Blob into an AudioBuffer with Safari callback fallback support.
 */
export async function decodeBlobToAudioBuffer(
  blob: Blob,
  audioContext?: AudioContext,
): Promise<AudioBuffer> {
  const ctx = audioContext ?? getSharedAudioContext();
  const arrayBuffer = await blobToArrayBuffer(blob);
  // Copy buffer because decodeAudioData detaches the ArrayBuffer in some browsers
  const bufferCopy = arrayBuffer.slice(0);

  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const maybePromise = ctx.decodeAudioData(
        bufferCopy,
        (decoded) => resolve(decoded),
        (err) => reject(err ?? new Error('Audio konnte nicht dekodiert werden.')),
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve).catch(reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Computes normalized waveform peak bars (0.04..1.0) from an AudioBuffer or Float32Array.
 * Density scales with duration so short and long clips both look crisp on the timeline.
 */
export function extractWaveformPeaks(
  source: AudioBuffer | Float32Array,
  sampleRate?: number,
  peaksPerSecond = 20,
): number[] {
  const channelData = source instanceof Float32Array ? source : source.getChannelData(0);
  const sr = source instanceof Float32Array ? (sampleRate ?? 44100) : source.sampleRate;
  const duration = channelData.length / sr;
  const targetCount = Math.max(10, Math.min(300, Math.round(duration * peaksPerSecond)));
  const blockSize = Math.max(1, Math.floor(channelData.length / targetCount));
  const peaks: number[] = [];

  let maxPeak = 0.001;
  for (let i = 0; i < targetCount; i++) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(channelData[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  // Gentle dynamic normalization so normal speech looks full and clear
  const scale = maxPeak > 0.05 ? 1 / maxPeak : 1 / 0.15;
  return peaks.map((p) => {
    const scaled = Math.min(1, p * scale);
    // Slight perceptual curve for speech dynamics
    return Math.max(0.06, Math.min(1, Math.pow(scaled, 0.75)));
  });
}

/**
 * Mixes an AudioBuffer down to mono Float32Array and slices [trimStart, trimEnd].
 */
export function extractTrimmedMono(
  buffer: AudioBuffer,
  trimStart: number,
  trimEnd: number,
): { samples: Float32Array; sampleRate: number } {
  const sr = buffer.sampleRate;
  const startSample = Math.max(0, Math.min(buffer.length, Math.floor(trimStart * sr)));
  const endSample = Math.max(startSample, Math.min(buffer.length, Math.ceil(trimEnd * sr)));
  const length = endSample - startSample;
  const mono = new Float32Array(length);

  const numChannels = buffer.numberOfChannels;
  if (numChannels === 1) {
    mono.set(buffer.getChannelData(0).subarray(startSample, endSample));
  } else {
    for (let ch = 0; ch < numChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += data[startSample + i] / numChannels;
      }
    }
  }

  return { samples: mono, sampleRate: sr };
}

/**
 * Simple high-quality linear resampler so clips recorded at different sample rates
 * (e.g. Bluetooth vs built-in iPhone mic) merge cleanly without pitch shift.
 */
export function resampleLinear(
  samples: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  return out;
}

/**
 * First-order high-pass filter (~85 Hz) + gentle noise gate to reduce low-end rumble
 * and room hiss when "Rauschunterdrückung" is enabled.
 */
export function applyNoiseReduction(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0) return samples;
  const out = new Float32Array(samples.length);

  // 1. High-pass filter at 85 Hz (removes breath rumble, mic handling noise)
  const rc = 1 / (2 * Math.PI * 85);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < samples.length; i++) {
    const y = alpha * (prevOut + samples[i] - prevIn);
    prevIn = samples[i];
    prevOut = y;
    out[i] = y;
  }

  // 2. Soft downward expander / noise gate on quiet frames (-42 dB threshold)
  const frameSize = Math.max(64, Math.floor(sampleRate * 0.015)); // 15ms frames
  const threshold = 0.008; // ~ -42 dBFS
  let gain = 1;
  const attack = 0.35;
  const release = 0.08;

  for (let start = 0; start < out.length; start += frameSize) {
    const end = Math.min(out.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += out[i] * out[i];
    }
    const rms = Math.sqrt(sumSq / (end - start));
    const targetGain = rms < threshold ? Math.max(0.15, (rms / threshold) * 0.85) : 1.0;

    for (let i = start; i < end; i++) {
      const coeff = targetGain > gain ? attack : release;
      gain += (targetGain - gain) * coeff;
      out[i] *= gain;
    }
  }

  return out;
}

/**
 * Removes unnecessary leading/trailing silence and tightens long internal pauses (> 380ms -> 110ms)
 * without clipping speech consonants.
 */
export function trimSilenceFromSamples(
  samples: Float32Array,
  sampleRate: number,
  thresholdLinear = 0.014, // ~ -37 dBFS
): Float32Array {
  if (samples.length === 0) return samples;

  const windowSize = Math.max(64, Math.floor(sampleRate * 0.01)); // 10ms window
  const numFrames = Math.ceil(samples.length / windowSize);
  const active = new Uint8Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * windowSize;
    const end = Math.min(samples.length, start + windowSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / (end - start));
    if (rms >= thresholdLinear) {
      active[f] = 1;
    }
  }

  // Find first and last active frames
  let firstActive = -1;
  let lastActive = -1;
  for (let f = 0; f < numFrames; f++) {
    if (active[f]) {
      if (firstActive === -1) firstActive = f;
      lastActive = f;
    }
  }

  // If entire clip is quieter than threshold, keep original so we never wipe quiet speech
  if (firstActive === -1) return samples;

  // Pad edges by 30ms (3 frames) so plosives/breaths sound natural
  const edgePadFrames = 3;
  const trimStartFrame = Math.max(0, firstActive - edgePadFrames);
  const trimEndFrame = Math.min(numFrames - 1, lastActive + edgePadFrames);

  // Compress long internal pauses (> 38 frames = 380ms) down to 11 frames (110ms)
  const maxPauseFrames = 38;
  const keepPauseFrames = 11;
  const keepSegments: Array<[number, number]> = [];
  let silentRun = 0;

  for (let f = trimStartFrame; f <= trimEndFrame; f++) {
    if (active[f]) {
      silentRun = 0;
      keepSegments.push([f * windowSize, Math.min(samples.length, (f + 1) * windowSize)]);
    } else {
      silentRun++;
      if (silentRun <= keepPauseFrames) {
        keepSegments.push([f * windowSize, Math.min(samples.length, (f + 1) * windowSize)]);
      } else if (silentRun === maxPauseFrames) {
        // Keep dropping frames beyond threshold
      }
    }
  }

  // Merge adjacent segments
  const merged: Array<[number, number]> = [];
  for (const seg of keepSegments) {
    if (merged.length > 0 && merged[merged.length - 1][1] === seg[0]) {
      merged[merged.length - 1][1] = seg[1];
    } else {
      merged.push(seg);
    }
  }

  const totalLen = merged.reduce((sum, [a, b]) => sum + (b - a), 0);
  if (totalLen === 0) return samples;

  const out = new Float32Array(totalLen);
  let offset = 0;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.004), 176); // 4ms anti-click micro-fade

  for (const [start, end] of merged) {
    const len = end - start;
    out.set(samples.subarray(start, end), offset);
    if (offset > 0 && len > fadeSamples * 2) {
      for (let i = 0; i < fadeSamples; i++) {
        const t = i / fadeSamples;
        out[offset + i] *= t;
      }
    }
    offset += len;
  }

  return out;
}

/**
 * Normalizes audio to punchy social-media voiceover loudness (~ -14 dB RMS)
 * with soft peak limiting at -1 dBFS (0.89) to prevent clipping.
 */
export function normalizeLoudness(samples: Float32Array): Float32Array {
  if (samples.length === 0) return samples;

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms < 1e-5 || peak < 1e-5) return samples;

  const targetRms = 0.2; // ~ -14 dBFS RMS
  const maxPeak = 0.891; // -1 dBFS
  // Clamp max boost to +18 dB so background hiss isn't amplified excessively
  const rawGain = Math.min(8.0, targetRms / rms);

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const boosted = samples[i] * rawGain;
    // Soft-knee limiter above 0.80 so peaks never hard-clip
    const abs = Math.abs(boosted);
    if (abs > 0.8) {
      const sign = boosted >= 0 ? 1 : -1;
      const excess = abs - 0.8;
      const limited = 0.8 + (maxPeak - 0.8) * Math.tanh(excess / (maxPeak - 0.8));
      out[i] = sign * limited;
    } else {
      out[i] = boosted;
    }
  }
  return out;
}

/**
 * Merges ordered AudioClips into a single gapless mono PCM buffer with zero artificial pauses.
 * Applies a 2ms boundary micro-fade to eliminate digital clicks without inserting any silence.
 */
export function stitchSegmentsGapless(
  segments: Float32Array[],
  sampleRate: number,
  settings?: Partial<AudioEnhancementSettings>,
): PCMData {
  const processedSegments: Float32Array[] = [];

  for (let seg of segments) {
    if (seg.length === 0) continue;
    if (settings?.noiseReduction) {
      seg = applyNoiseReduction(seg, sampleRate);
    }
    if (settings?.trimSilence) {
      seg = trimSilenceFromSamples(seg, sampleRate);
    }
    if (seg.length > 0) {
      processedSegments.push(seg);
    }
  }

  const totalLength = processedSegments.reduce((sum, s) => sum + s.length, 0);
  let merged: Float32Array = new Float32Array(totalLength);

  // Tiny 2ms edge fade prevents splice clicks without adding 1ms of pause
  const microFade = Math.min(Math.floor(sampleRate * 0.002), 96);
  let offset = 0;

  for (let idx = 0; idx < processedSegments.length; idx++) {
    const seg = processedSegments[idx];
    merged.set(seg, offset);

    if (seg.length > microFade * 2) {
      if (idx > 0) {
        for (let i = 0; i < microFade; i++) {
          merged[offset + i] *= i / microFade;
        }
      }
      if (idx < processedSegments.length - 1) {
        const tailStart = offset + seg.length - microFade;
        for (let i = 0; i < microFade; i++) {
          merged[tailStart + i] *= 1 - i / microFade;
        }
      }
    }
    offset += seg.length;
  }

  if (settings?.normalizeLoudness && merged.length > 0) {
    merged = normalizeLoudness(merged);
  }

  return {
    sampleRate,
    channels: [merged],
    length: merged.length,
    duration: merged.length / sampleRate,
  };
}

/**
 * Full high-level merge pipeline: decodes all clips (reusing cache if provided),
 * slices trim bounds, resamples to a uniform rate, and stitches gaplessly.
 */
export async function mergeClipsToPCM(
  clips: AudioClip[],
  bufferCache?: Map<string, AudioBuffer>,
  settings?: Partial<AudioEnhancementSettings>,
  targetSampleRate = 44100,
): Promise<PCMData> {
  if (clips.length === 0) {
    return {
      sampleRate: targetSampleRate,
      channels: [new Float32Array(0)],
      length: 0,
      duration: 0,
    };
  }

  const segments: Float32Array[] = [];
  let chosenRate = targetSampleRate;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    let audioBuffer = bufferCache?.get(clip.id);
    if (!audioBuffer) {
      audioBuffer = await decodeBlobToAudioBuffer(clip.blob);
      bufferCache?.set(clip.id, audioBuffer);
    }

    if (i === 0 && audioBuffer.sampleRate >= 22050 && audioBuffer.sampleRate <= 48000) {
      chosenRate = audioBuffer.sampleRate;
    }

    const { samples, sampleRate } = extractTrimmedMono(audioBuffer, clip.trimStart, clip.trimEnd);
    const aligned = resampleLinear(samples, sampleRate, chosenRate);
    segments.push(aligned);
  }

  return stitchSegmentsGapless(segments, chosenRate, settings);
}
