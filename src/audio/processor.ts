import type { AudioEnhancementSettings, ClipAudioEffects } from '../types';
import { getAudioContextConstructor } from './capabilities';
import { applyVoicePreset, removeAmbientNoise } from './voiceStudio';
import { applySoundTouch } from './soundtouch';

export interface PCMData {
  sampleRate: number;
  channels: Float32Array[];
  length: number;
  duration: number;
  cuts?: SilenceCut[];
}

export interface SilenceCut {
  start: number;
  end: number;
}

export function toMixTime(time: number, cuts: SilenceCut[]): number {
  let skipped = 0;
  for (const { start, end } of cuts) {
    if (time <= start) break;
    skipped += Math.min(time, end) - start;
  }
  return time - skipped;
}

export function toTimelineTime(time: number, cuts: SilenceCut[]): number {
  for (const { start, end } of cuts) {
    if (time < start) break;
    time += end - start;
  }
  return time;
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
 * Compacts long AudioBuffers (> 60s stereo, > 5 min > 32 kHz, or > 30 min > 24 kHz)
 * down to a single 1-channel Mono buffer so massive native buffers are freed immediately —
 * keeps even 60-90 minute iPhone audio/video imports safely under Safari's RAM budget!
 */
function compactDecodedBuffer(decoded: AudioBuffer, fallbackCtx: BaseAudioContext): AudioBuffer {
  const targetMaxSr = decoded.duration > 1800 ? 24000 : decoded.duration > 300 ? 32000 : decoded.sampleRate;
  const needsMono = decoded.numberOfChannels > 1 && decoded.duration > 60;
  const needsDownsample = decoded.sampleRate > targetMaxSr;
  if (!needsMono && !needsDownsample) {
    return decoded;
  }
  try {
    const srcLen = decoded.length;
    const srcSr = decoded.sampleRate;
    const targetSr = needsDownsample ? targetMaxSr : srcSr;
    const numCh = decoded.numberOfChannels;
    const ratio = srcSr / targetSr;
    const targetLen = needsDownsample ? Math.max(1, Math.round(srcLen / ratio)) : srcLen;

    const monoBuf =
      typeof AudioBuffer === 'function'
        ? new AudioBuffer({ length: targetLen, numberOfChannels: 1, sampleRate: targetSr })
        : fallbackCtx.createBuffer(1, targetLen, targetSr);
    const out = monoBuf.getChannelData(0);
    const scale = 1 / numCh;

    if (!needsDownsample) {
      for (let ch = 0; ch < numCh; ch++) {
        const src = decoded.getChannelData(ch);
        for (let i = 0; i < targetLen; i++) {
          out[i] += src[i] * scale;
        }
      }
    } else {
      for (let ch = 0; ch < numCh; ch++) {
        const src = decoded.getChannelData(ch);
        for (let i = 0; i < targetLen; i++) {
          const pos = i * ratio;
          const i0 = Math.floor(pos);
          const i1 = Math.min(srcLen - 1, i0 + 1);
          const frac = pos - i0;
          out[i] += (src[i0] * (1 - frac) + src[i1] * frac) * scale;
        }
      }
    }
    return monoBuf;
  } catch {
    return decoded;
  }
}

/**
 * Decodes an audio/video Blob into an AudioBuffer with Safari callback fallback,
 * dynamic size-aware timeout (up to 4 minutes for 40-90 min files!), and automatic
 * 32 kHz Mono RAM compaction on large multi-minute files so iPhones never run out of memory!
 */
export async function decodeBlobToAudioBuffer(
  blob: Blob,
  audioContext?: AudioContext,
): Promise<AudioBuffer> {
  // For large files (> 20 MB: e.g. 45-90 min recordings or long videos), decode at 24 kHz Mono (12 kHz HD speech);
  // for medium-large files (4.5-20 MB: e.g. 10-40 min voice memos), decode at 32 kHz Mono!
  let decodeCtx: BaseAudioContext;
  if (blob.size > 4.5 * 1024 * 1024 && typeof OfflineAudioContext !== 'undefined') {
    const targetDecodeRate = blob.size > 20 * 1024 * 1024 ? 24000 : 32000;
    try {
      decodeCtx = new OfflineAudioContext(1, 1, targetDecodeRate);
    } catch {
      decodeCtx = audioContext ?? getSharedAudioContext();
    }
  } else {
    decodeCtx = audioContext ?? getSharedAudioContext();
  }

  const arrayBuffer = await blobToArrayBuffer(blob);
  const sizeMb = arrayBuffer.byteLength / (1024 * 1024);
  const timeoutMs = Math.max(25000, Math.min(360000, 25000 + Math.round(sizeMb * 3500)));

  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Zeitüberschreitung beim Dekodieren – die Datei ist möglicherweise beschädigt.'));
      }
    }, timeoutMs);

    const finishOk = (decoded: AudioBuffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(compactDecodedBuffer(decoded, decodeCtx));
    };

    const finishErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        err instanceof Error
          ? err
          : new Error('Audiodatei konnte von diesem Browser nicht dekodiert werden (bitte MP3, M4A, WAV oder MP4 verwenden).'),
      );
    };

    try {
      const maybePromise = decodeCtx.decodeAudioData(arrayBuffer, finishOk, finishErr);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finishOk).catch(finishErr);
      }
    } catch (err) {
      finishErr(err);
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
  const targetCount = Math.max(10, Math.min(2400, Math.round(duration * peaksPerSecond)));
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

  // Robust 98th-percentile normalization so a single loud mic bump in a 40-min clip
  // never flattens the rest of the timeline — loud vs. quiet passages stay clearly visible!
  const sortedPeaks = peaks.slice().sort((a, b) => a - b);
  const p98 = sortedPeaks[Math.min(sortedPeaks.length - 1, Math.floor(sortedPeaks.length * 0.98))] ?? maxPeak;
  const refPeak = p98 > 0.01 ? p98 : maxPeak;
  const scale = refPeak > 0.05 ? 1 / refPeak : 1 / 0.15;
  return peaks.map((p) => {
    const scaled = Math.min(1, p * scale);
    // Clear dynamic contrast curve so louder and quieter sections stand out visually
    return Math.max(0.06, Math.min(1, Math.pow(scaled, 0.85)));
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
 * Adaptive spectral ambient noise reduction + 70 Hz rumble filter
 * when "Umgebungsgeräusche filtern" is enabled.
 */
export function applyNoiseReduction(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0) return samples;
  return removeAmbientNoise(samples, sampleRate);
}

/**
 * Gently removes dead leading/trailing silence and tightens ONLY genuinely long internal pauses
 * (> 650ms -> 260ms) using an adaptive speech-relative threshold so quiet raw iPhone mic recordings
 * NEVER lose soft words, consonants, or syllables!
 */
export function trimSilenceFromSamples(
  samples: Float32Array,
  sampleRate: number,
  thresholdLinear?: number,
  onCut?: (start: number, end: number) => void,
): Float32Array {
  if (samples.length === 0) return samples;

  const windowSize = Math.max(64, Math.floor(sampleRate * 0.01)); // 10ms frame
  const numFrames = Math.ceil(samples.length / windowSize);
  const frameRms = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * windowSize;
    const end = Math.min(samples.length, start + windowSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += samples[i] * samples[i];
    }
    frameRms[f] = Math.sqrt(sumSq / (end - start));
  }

  let effectiveThreshold = thresholdLinear ?? 0;
  if (thresholdLinear === undefined) {
    const sorted = frameRms.slice().sort();
    const noiseFloor = sorted[Math.floor(numFrames * 0.1)];
    const speechRef = Math.max(sorted[Math.floor(numFrames * 0.92)], sorted[numFrames - 1] * 0.12);
    if (speechRef < 0.001 || noiseFloor > speechRef * 0.32) return samples;
    effectiveThreshold = Math.min(speechRef * 0.18,
      Math.max(noiseFloor * 1.65, Math.min(0.008, speechRef * 0.035)));
  }

  const rawActive = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    if (frameRms[f] >= effectiveThreshold) {
      rawActive[f] = 1;
    }
  }

  // Find first and last active frames
  let firstActive = -1;
  let lastActive = -1;
  for (let f = 0; f < numFrames; f++) {
    if (rawActive[f]) {
      if (firstActive === -1) firstActive = f;
      lastActive = f;
    }
  }

  // If entire clip is quieter than threshold, keep original so we never wipe quiet speech
  if (firstActive === -1) return samples;

  // Leave 80 ms before speech and 120 ms after it. Shorten only pauses over
  // 650 ms, keeping the ambience on both sides of each splice.
  const merged: Array<[number, number]> = [];
  let start = Math.max(0, firstActive - 8) * windowSize;
  let previous = firstActive;
  for (let f = firstActive + 1; f <= lastActive; f++) {
    if (!rawActive[f]) continue;
    if (f - previous - 1 > 65) {
      merged.push([start, (previous + 1 + 15) * windowSize]);
      start = (f - 11) * windowSize;
    }
    previous = f;
  }
  merged.push([start, Math.min(samples.length, (lastActive + 1 + 12) * windowSize)]);
  const totalLen = merged.reduce((sum, [a, b]) => sum + b - a, 0);
  if (totalLen === samples.length || totalLen === 0) return samples;
  let cursor = 0;
  for (const [a, b] of merged) {
    if (cursor < a) onCut?.(cursor, a);
    cursor = b;
  }
  if (cursor < samples.length) onCut?.(cursor, samples.length);

  const out = new Float32Array(totalLen);
  let offset = 0;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.008), 384); // 8ms smooth anti-click splice

  for (let segIdx = 0; segIdx < merged.length; segIdx++) {
    const [start, end] = merged[segIdx];
    const len = end - start;
    out.set(samples.subarray(start, end), offset);
    if (len > fadeSamples * 2) {
      if (start > 0) {
        for (let i = 0; i < fadeSamples; i++) {
          out[offset + i] *= i / fadeSamples;
        }
      }
      if (end < samples.length) {
        const tailStart = offset + len - fadeSamples;
        for (let i = 0; i < fadeSamples; i++) {
          out[tailStart + i] *= 1 - i / fadeSamples;
        }
      }
    }
    offset += len;
  }

  return out;
}

/**
 * ITU-R BS.1770 K-Weighted Loudness Normalization (~ -14 LUFS, exact TikTok/Reels/YouTube standard)
 * with soft True-Peak limiting at -1 dBFS (0.891).
 * Uses K-weighting (head-shelf +4 dB @ 1.5 kHz + 60 Hz RLB high-pass) so heavy bass presets like
 * Ultra Bass match the exact perceived loudness of Original & Studio Pro!
 */
export function normalizeLoudness(samples: Float32Array, sampleRate = 44100): Float32Array {
  if (samples.length === 0) return samples;

  // Compute ITU-R BS.1770 K-weighted perceived loudness energy
  const wShelf = (2 * Math.PI * 1500) / sampleRate;
  const A = Math.pow(10, 4.0 / 40);
  const cosS = Math.cos(wShelf);
  const sinS = Math.sin(wShelf);
  const alphaS = (sinS / 2) * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
  const a0S = A + 1 - (A - 1) * cosS + 2 * Math.sqrt(A) * alphaS;
  const b0S = (A * (A + 1 + (A - 1) * cosS + 2 * Math.sqrt(A) * alphaS)) / a0S;
  const b1S = (-2 * A * (A - 1 + (A + 1) * cosS)) / a0S;
  const b2S = (A * (A + 1 + (A - 1) * cosS - 2 * Math.sqrt(A) * alphaS)) / a0S;
  const a1S = (2 * (A - 1 - (A + 1) * cosS)) / a0S;
  const a2S = (A + 1 - (A - 1) * cosS - 2 * Math.sqrt(A) * alphaS) / a0S;

  const wHp = (2 * Math.PI * 60) / sampleRate;
  const cosH = Math.cos(wHp);
  const alphaH = Math.sin(wHp) / (2 * 0.5);
  const a0H = 1 + alphaH;
  const b0H = (1 + cosH) / 2 / a0H;
  const b1H = -(1 + cosH) / a0H;
  const b2H = (1 + cosH) / 2 / a0H;
  const a1H = (-2 * cosH) / a0H;
  const a2H = (1 - alphaH) / a0H;

  let sx1 = 0, sx2 = 0, sy1 = 0, sy2 = 0;
  let hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
  let kSumSq = 0;
  let peak = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const abs = Math.abs(x0);
    if (abs > peak) peak = abs;

    const s0 = b0S * x0 + b1S * sx1 + b2S * sx2 - a1S * sy1 - a2S * sy2;
    sx2 = sx1; sx1 = x0; sy2 = sy1; sy1 = s0;

    const h0 = b0H * s0 + b1H * hx1 + b2H * hx2 - a1H * hy1 - a2H * hy2;
    hx2 = hx1; hx1 = s0; hy2 = hy1; hy1 = h0;

    kSumSq += h0 * h0;
  }

  const kRms = Math.sqrt(kSumSq / samples.length);
  if (kRms < 1e-5 || peak < 1e-5) return samples;

  // Target -14 LUFS (meanSquare ~ 10^((-14 + 0.691)/10) => kRms ~ 0.216)
  // with a gentle dynamic broadcast leveler so soft voices/details are lifted cleanly
  // while loud bursts stay smoothly controlled under -1 dBFS (0.891).
  const targetKRms = 0.216;
  const maxPeak = 0.891; // -1 dBFS True Peak ceiling
  const baseGain = Math.min(8.0, targetKRms / kRms);

  const out = new Float32Array(samples.length);
  const envAtt = Math.exp(-1 / (sampleRate * 0.035));
  const envRel = Math.exp(-1 / (sampleRate * 0.28));
  const noiseFloor = Math.max(0.0025, kRms * baseGain * 0.03);
  let localEnv = kRms * baseGain;

  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] * baseGain;
    const absX = Math.abs(x);
    localEnv =
      absX > localEnv
        ? envAtt * localEnv + (1 - envAtt) * absX
        : envRel * localEnv + (1 - envRel) * absX;

    // Smooth upward lift (up to +10 dB / 3.1x) for soft vocal details (whispers, kisses, sighs)
    // while keeping loud bursts smoothly controlled under -1 dBFS!
    let dynGain = 1.0;
    if (localEnv > noiseFloor && localEnv < 0.20) {
      const ratio = 0.20 / localEnv;
      dynGain = Math.min(3.1, Math.pow(ratio, 0.52));
    } else if (localEnv > 0.42) {
      dynGain = Math.max(0.62, Math.pow(0.42 / localEnv, 0.35));
    }

    const boosted = x * dynGain;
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
 * Merges ordered AudioClips into a single gapless mono PCM buffer with optional per-clip
 * CapCut-style FX (individual volume, echo with natural overlap-add tail, voice preset, speed, fades)
 * and intentional silent timeline gaps (`gapsBeforeSec`).
 */
export function stitchSegmentsGapless(
  segments: Float32Array[],
  sampleRate: number,
  settings?: Partial<AudioEnhancementSettings>,
  gapsBeforeSec?: number[],
  clipEffectsList?: Array<ClipAudioEffects | undefined>,
): PCMData {
  const cuts: SilenceCut[] = [];
  let timeline = 0;
  const processedEntries: Array<{
    samples: Float32Array;
    gapSamples: number;
    fx?: ClipAudioEffects;
  }> = [];

  for (let idx = 0; idx < segments.length; idx++) {
    let seg = segments[idx];
    if (seg.length === 0) continue;
    const gapSec = Math.max(0, gapsBeforeSec?.[idx] ?? 0);
    const gapSamples = gapSec > 0.005 ? Math.round(gapSec * sampleRate) : 0;
    const fx = clipEffectsList?.[idx];

    if (settings?.noiseReduction) {
      seg = applyNoiseReduction(seg, sampleRate);
    }
    const speed = Math.max(0.75, Math.min(1.35, fx?.speed ?? 1));
    timeline += gapSec;
    const sourceDuration = seg.length / (sampleRate * speed);
    if (settings?.trimSilence) {
      seg = trimSilenceFromSamples(seg, sampleRate, undefined, (start, end) => {
        cuts.push({ start: timeline + start / (sampleRate * speed), end: timeline + end / (sampleRate * speed) });
      });
    }
    timeline += sourceDuration;
    const clipPitch = fx?.pitch !== undefined ? fx.pitch : (settings?.pitch ?? 0);
    if (Math.abs(speed - 1) >= 0.015 || Math.abs(clipPitch) >= 0.05) {
      seg = applySoundTouch(seg, sampleRate, speed, clipPitch);
    }

    // Per-clip smooth fade-in / fade-out
    const fadeInSamples = fx?.fadeIn && fx.fadeIn >= 0.04 ? Math.min(seg.length, Math.round(fx.fadeIn * sampleRate)) : 0;
    const fadeOutSamples = fx?.fadeOut && fx.fadeOut >= 0.04 ? Math.min(seg.length, Math.round(fx.fadeOut * sampleRate)) : 0;
    if ((fadeInSamples > 0 || fadeOutSamples > 0) && seg.length > 0) {
      const faded = new Float32Array(seg);
      for (let i = 0; i < fadeInSamples; i++) {
        faded[i] *= i / fadeInSamples;
      }
      for (let i = 0; i < fadeOutSamples; i++) {
        faded[faded.length - 1 - i] *= i / fadeOutSamples;
      }
      seg = faded;
    }

    if (seg.length > 0) {
      processedEntries.push({ samples: seg, gapSamples, fx });
    }
  }

  const totalLength = processedEntries.reduce((sum, e) => sum + e.gapSamples + e.samples.length, 0);
  if (totalLength === 0) {
    return {
      sampleRate,
      channels: [new Float32Array(0)],
      length: 0,
      duration: 0,
    };
  }

  // Tiny 2ms edge fade prevents splice clicks without adding 1ms of pause
  const microFade = Math.min(Math.floor(sampleRate * 0.002), 96);
  let globalPeak = 0;
  for (const { samples } of processedEntries) {
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > globalPeak) globalPeak = a;
    }
  }
  const preampGain =
    !settings?.normalizeLoudness && globalPeak > 0.008 && globalPeak < 0.65
      ? Math.min(5.0, 0.78 / globalPeak)
      : 1.0;

  let merged: Float32Array = new Float32Array(totalLength);
  let offset = 0;

  for (let idx = 0; idx < processedEntries.length; idx++) {
    const { samples: rawSeg, gapSamples, fx } = processedEntries[idx];
    offset += gapSamples;

    // Apply transparent preamp lift + micro-fade to clean segment copy
    const seg: Float32Array = new Float32Array(rawSeg.length);
    for (let i = 0; i < rawSeg.length; i++) {
      seg[i] = Math.max(-0.98, Math.min(0.98, rawSeg[i] * preampGain));
    }
    if (seg.length > microFade * 2) {
      if (idx > 0 || gapSamples > 0) {
        for (let i = 0; i < microFade; i++) seg[i] *= i / microFade;
      }
      if (idx < processedEntries.length - 1) {
        const tailStart = seg.length - microFade;
        for (let i = 0; i < microFade; i++) seg[tailStart + i] *= 1 - i / microFade;
      }
    }

    const clipPreset = fx?.voicePreset ?? settings?.voicePreset ?? 'original';
    const clipEcho = fx?.echo ?? settings?.echo ?? (clipPreset === 'cinematic' ? 40 : 0);
    const clipVol = fx?.volume ?? 1;
    const hasEchoTail = clipEcho > 0;

    // Pad 0.65s zero tail before Echo DSP so a split clip's echo rings smoothly across the next pause/clip!
    const tailPad = hasEchoTail ? Math.min(Math.round(sampleRate * 0.65), Math.max(0, totalLength - offset - seg.length)) : 0;
    let inputForDsp = seg;
    if (tailPad > 0) {
      inputForDsp = new Float32Array(seg.length + tailPad);
      inputForDsp.set(seg, 0);
    }

    const needsClipDsp =
      clipPreset !== 'original' ||
      Math.abs(settings?.warmth ?? 0) >= 4 ||
      Math.abs(settings?.clarity ?? 0) >= 4 ||
      Math.abs(clipVol - 1) >= 0.02 ||
      clipEcho > 0;

    const processed = needsClipDsp
      ? applyVoicePreset(inputForDsp, sampleRate, clipPreset, {
          warmth: settings?.warmth ?? 0,
          clarity: settings?.clarity ?? 0,
          voiceVolume: clipVol,
          echo: clipEcho,
        })
      : inputForDsp;

    // Overlap-add into final timeline buffer with soft ceiling protection
    const writeLen = Math.min(processed.length, totalLength - offset);
    for (let i = 0; i < writeLen; i++) {
      let sum = merged[offset + i] + processed[i];
      const absS = Math.abs(sum);
      if (absS > 0.88) {
        sum = Math.sign(sum) * (0.88 + 0.06 * Math.tanh((absS - 0.88) / 0.06));
      }
      merged[offset + i] = sum;
    }

    offset += seg.length;
  }

  if (settings?.normalizeLoudness && merged.length > 0) {
    merged = normalizeLoudness(merged, sampleRate);
  }

  // The master fader must also work with loudness normalization enabled.
  const volume = settings?.voiceVolume ?? 1;
  if (volume !== 1) {
    for (let i = 0; i < merged.length; i++) {
      const v = merged[i] * volume;
      merged[i] = Math.abs(v) > 0.88
        ? Math.sign(v) * (0.88 + 0.06 * Math.tanh((Math.abs(v) - 0.88) / 0.06)) : v;
    }
  }
  return {
    sampleRate, cuts,
    channels: [merged],
    length: merged.length,
    duration: merged.length / sampleRate,
  };
}

/**
 * Mixes a mono voice PCM track with a background music track (with volume, optional auto-ducking
 * while speaking, smooth 1.5s fade-out at the end, and soft clipping protection).
 */
export function mixVoiceWithMusicSamples(
  voicePcm: PCMData,
  musicSamples: Float32Array,
  musicSampleRate: number,
  options: { volume: number; ducking: boolean; fadeOut: boolean; startOffset: number },
): PCMData {
  if (voicePcm.length === 0 || musicSamples.length === 0 || options.volume <= 0.001) {
    return voicePcm;
  }

  const sr = voicePcm.sampleRate;
  const alignedMusic = resampleLinear(musicSamples, musicSampleRate, sr);
  if (alignedMusic.length === 0) return voicePcm;

  const voice = voicePcm.channels[0];
  const out = new Float32Array(voice.length);
  const offsetSamples = Math.max(0, Math.floor(options.startOffset * sr)) % alignedMusic.length;
  const fadeSamples = options.fadeOut ? Math.min(Math.floor(sr * 1.5), Math.floor(voice.length * 0.4)) : 0;
  const fadeStart = voice.length - fadeSamples;

  // Envelope follower on voice for smooth Auto-Ducking
  let voiceEnv = 0;
  const attack = Math.exp(-1 / (sr * 0.015));
  const release = Math.exp(-1 / (sr * 0.22));
  let duckGain = 1.0;

  for (let i = 0; i < voice.length; i++) {
    const v = voice[i];
    const absV = Math.abs(v);
    voiceEnv = absV > voiceEnv ? attack * voiceEnv + (1 - attack) * absV : release * voiceEnv + (1 - release) * absV;

    let musicGain = options.volume;
    if (options.ducking) {
      // Gently ducks music down to ~45% while speaking, smoothly rises in pauses
      const targetDuck = voiceEnv > 0.03 ? 0.45 : 1.0;
      duckGain += (targetDuck - duckGain) * 0.002;
      musicGain *= duckGain;
    }

    if (fadeSamples > 0 && i >= fadeStart) {
      const remain = (voice.length - i) / fadeSamples;
      musicGain *= Math.max(0, remain * remain);
    }

    const m = alignedMusic[(offsetSamples + i) % alignedMusic.length];
    let mixed = v + m * musicGain;

    // Soft brickwall ceiling at 0.94 so Voice + Music never hard-clips
    const absMix = Math.abs(mixed);
    if (absMix > 0.88) {
      mixed = Math.sign(mixed) * (0.88 + 0.06 * Math.tanh((absMix - 0.88) / 0.06));
    }
    out[i] = mixed;
  }

  return {
    sampleRate: sr,
    cuts: voicePcm.cuts,
    channels: [out],
    length: out.length,
    duration: out.length / sr,
  };
}
