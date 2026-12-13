import type { AudioClip, AudioEnhancementSettings, BackgroundMusic, ClipAudioEffects } from '../types';
import { getAudioContextConstructor } from './capabilities';
import { applyVoicePreset, removeAmbientNoise } from './voiceStudio';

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
 * Decodes an audio Blob into an AudioBuffer with Safari callback fallback + 10s safety timeout
 * so a corrupted or truncated audio blob can NEVER hang the app.
 */
export async function decodeBlobToAudioBuffer(
  blob: Blob,
  audioContext?: AudioContext,
): Promise<AudioBuffer> {
  const ctx = audioContext ?? getSharedAudioContext();
  const arrayBuffer = await blobToArrayBuffer(blob);
  const bufferCopy = arrayBuffer.slice(0);

  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Zeitüberschreitung beim Dekodieren der Audiodatei.'));
      }
    }, 10000);

    const finishOk = (decoded: AudioBuffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(decoded);
    };

    const finishErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Audio konnte nicht dekodiert werden.'));
    };

    try {
      const maybePromise = ctx.decodeAudioData(bufferCopy, finishOk, finishErr);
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
 * Adaptive spectral ambient noise reduction + 85 Hz rumble filter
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

  // Compute adaptive threshold relative to this clip's actual speech level & noise floor
  let effectiveThreshold = thresholdLinear ?? 0;
  if (thresholdLinear === undefined) {
    const sorted = Float32Array.from(frameRms).sort();
    const noiseFloor = sorted[Math.floor(numFrames * 0.1)] ?? 0;
    const speechRef = sorted[Math.floor(numFrames * 0.92)] ?? 0;
    if (speechRef < 0.002) {
      // Very quiet clip -> keep completely untouched
      return samples;
    }
    // Stay well below quiet speech syllables (-22 dB below speechRef) and above pure room floor
    effectiveThreshold = Math.max(
      0.0012,
      Math.min(0.014, Math.max(noiseFloor * 1.8, speechRef * 0.08)),
    );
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

  // Dilate active speech islands with natural lookahead (60ms) + hangover (100ms)
  // so stop consonants and soft word endings are NEVER cut!
  const active = new Uint8Array(numFrames);
  const lookaheadFrames = 6; // 60ms
  const hangoverFrames = 10; // 100ms
  for (let f = 0; f < numFrames; f++) {
    if (rawActive[f]) {
      const a = Math.max(0, f - lookaheadFrames);
      const b = Math.min(numFrames - 1, f + hangoverFrames);
      for (let k = a; k <= b; k++) active[k] = 1;
    }
  }

  // Pad outer clip edges cleanly (60ms start, 80ms end)
  const trimStartFrame = Math.max(0, firstActive - 6);
  const trimEndFrame = Math.min(numFrames - 1, lastActive + 8);

  // ONLY tighten genuinely long internal dead-air pauses (> 650ms) down to 260ms!
  // Short natural pauses (<= 650ms) are kept 100% intact.
  const maxPauseFrames = 65;
  const keepPauseFrames = 26;
  const keepSegments: Array<[number, number]> = [];

  let f = trimStartFrame;
  while (f <= trimEndFrame) {
    if (active[f]) {
      const runStart = f;
      while (f <= trimEndFrame && active[f]) f++;
      keepSegments.push([
        runStart * windowSize,
        Math.min(samples.length, f * windowSize),
      ]);
    } else {
      const runStart = f;
      while (f <= trimEndFrame && !active[f]) f++;
      const runLen = f - runStart;
      if (runLen <= maxPauseFrames) {
        // Natural pause -> keep completely untouched
        keepSegments.push([
          runStart * windowSize,
          Math.min(samples.length, f * windowSize),
        ]);
      } else {
        // Long dead pause -> keep half of keepPauseFrames at start + half at end
        const headKeep = Math.floor(keepPauseFrames / 2);
        const tailKeep = keepPauseFrames - headKeep;
        keepSegments.push([
          runStart * windowSize,
          Math.min(samples.length, (runStart + headKeep) * windowSize),
        ]);
        keepSegments.push([
          (f - tailKeep) * windowSize,
          Math.min(samples.length, f * windowSize),
        ]);
      }
    }
  }

  // Merge adjacent segments
  const merged: Array<[number, number]> = [];
  for (const seg of keepSegments) {
    if (seg[1] <= seg[0]) continue;
    if (merged.length > 0 && merged[merged.length - 1][1] >= seg[0]) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], seg[1]);
    } else {
      merged.push(seg);
    }
  }

  const totalLen = merged.reduce((sum, [a, b]) => sum + (b - a), 0);
  if (totalLen === 0) return samples;

  const out = new Float32Array(totalLen);
  let offset = 0;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.008), 384); // 8ms smooth anti-click splice

  for (let segIdx = 0; segIdx < merged.length; segIdx++) {
    const [start, end] = merged[segIdx];
    const len = end - start;
    out.set(samples.subarray(start, end), offset);
    if (len > fadeSamples * 2) {
      if (segIdx > 0) {
        for (let i = 0; i < fadeSamples; i++) {
          out[offset + i] *= i / fadeSamples;
        }
      }
      if (segIdx < merged.length - 1) {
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
    if (settings?.trimSilence) {
      seg = trimSilenceFromSamples(seg, sampleRate);
    }

    // Per-clip speed/pitch (e.g. 0.85x slower/deeper or 1.2x faster hook)
    const speed = fx?.speed !== undefined ? Math.max(0.75, Math.min(1.35, fx.speed)) : 1.0;
    if (Math.abs(speed - 1.0) >= 0.02 && seg.length > 0) {
      seg = resampleLinear(seg, sampleRate, Math.round(sampleRate / speed));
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

  const hasPerClipAudioFx = processedEntries.some(({ fx }) => {
    if (!fx) return false;
    return (
      (fx.volume !== undefined && Math.abs(fx.volume - 1) >= 0.02) ||
      fx.echo !== undefined ||
      fx.voicePreset !== undefined
    );
  });

  // Tiny 2ms edge fade prevents splice clicks without adding 1ms of pause
  const microFade = Math.min(Math.floor(sampleRate * 0.002), 96);
  let merged: Float32Array;

  if (!hasPerClipAudioFx) {
    merged = new Float32Array(totalLength);
    let offset = 0;
    for (let idx = 0; idx < processedEntries.length; idx++) {
      const { samples: seg, gapSamples } = processedEntries[idx];
      offset += gapSamples;
      merged.set(seg, offset);

      if (seg.length > microFade * 2) {
        if (idx > 0 || gapSamples > 0) {
          for (let i = 0; i < microFade; i++) {
            merged[offset + i] *= i / microFade;
          }
        }
        if (idx < processedEntries.length - 1) {
          const tailStart = offset + seg.length - microFade;
          for (let i = 0; i < microFade; i++) {
            merged[tailStart + i] *= 1 - i / microFade;
          }
        }
      }
      offset += seg.length;
    }

    // Clean transparent linear preamp lift for quiet raw iPhone recordings
    if (merged.length > 0 && !settings?.normalizeLoudness) {
      let peak = 0;
      for (let i = 0; i < merged.length; i++) {
        const abs = Math.abs(merged[i]);
        if (abs > peak) peak = abs;
      }
      if (peak > 0.008 && peak < 0.65) {
        const gain = Math.min(5.0, 0.78 / peak);
        const lifted = new Float32Array(merged.length);
        for (let i = 0; i < merged.length; i++) {
          lifted[i] = Math.max(-0.98, Math.min(0.98, merged[i] * gain));
        }
        merged = lifted;
      }
    }

    const needsVoiceProcessing =
      (settings?.voicePreset && settings.voicePreset !== 'original') ||
      Math.abs(settings?.warmth ?? 0) >= 4 ||
      Math.abs(settings?.clarity ?? 0) >= 4 ||
      Math.abs((settings?.voiceVolume ?? 1) - 1) >= 0.02 ||
      (settings?.echo ?? 0) >= 4;

    if (needsVoiceProcessing && merged.length > 0) {
      merged = applyVoicePreset(merged, sampleRate, settings?.voicePreset ?? 'original', {
        warmth: settings?.warmth ?? 0,
        clarity: settings?.clarity ?? 0,
        voiceVolume: settings?.voiceVolume ?? 1,
        echo: settings?.echo ?? 0,
      });
    }
  } else {
    // Per-Clip CapCut FX Engine: each clip gets its own Voice Preset, Volume & Echo (with smooth overlap-add tail!)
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

    merged = new Float32Array(totalLength);
    let offset = 0;

    for (let idx = 0; idx < processedEntries.length; idx++) {
      const { samples: rawSeg, gapSamples, fx } = processedEntries[idx];
      offset += gapSamples;

      // Apply transparent preamp lift + micro-fade to clean segment copy
      let seg = new Float32Array(rawSeg.length);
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
      const clipEcho = fx?.echo !== undefined ? fx.echo : (settings?.echo ?? 0);
      const clipVol = (settings?.voiceVolume ?? 1.0) * (fx?.volume ?? 1.0);
      const hasEchoTail = clipEcho >= 4 || clipPreset === 'cinematic';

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
        clipEcho >= 4;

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
    channels: [out],
    length: out.length,
    duration: out.length / sr,
  };
}

/**
 * Full high-level merge pipeline: decodes all clips (reusing cache if provided),
 * slices trim bounds, resamples to a uniform rate, stitches gaplessly,
 * and optionally mixes in the project's background music track.
 */
export async function mergeClipsToPCM(
  clips: AudioClip[],
  bufferCache?: Map<string, AudioBuffer>,
  settings?: Partial<AudioEnhancementSettings>,
  targetSampleRate = 44100,
  music?: BackgroundMusic | null,
  decodeCtx?: AudioContext,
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
  const gapsBeforeSec: number[] = [];
  const clipEffectsList: Array<ClipAudioEffects | undefined> = [];
  let chosenRate = targetSampleRate;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    let audioBuffer = bufferCache?.get(clip.id);
    if (!audioBuffer) {
      audioBuffer = await decodeBlobToAudioBuffer(clip.blob, decodeCtx);
      bufferCache?.set(clip.id, audioBuffer);
    }

    if (i === 0 && (audioBuffer.sampleRate === 44100 || audioBuffer.sampleRate === 48000)) {
      chosenRate = audioBuffer.sampleRate;
    }

    const { samples, sampleRate } = extractTrimmedMono(audioBuffer, clip.trimStart, clip.trimEnd);
    const aligned = resampleLinear(samples, sampleRate, chosenRate);
    segments.push(aligned);
    gapsBeforeSec.push(Math.max(0, clip.gapBefore ?? 0));
    clipEffectsList.push(clip.effects);
  }

  let result = stitchSegmentsGapless(segments, chosenRate, settings, gapsBeforeSec, clipEffectsList);

  if (music && music.volume > 0.001 && result.length > 0) {
    let musicBuf = bufferCache?.get(music.id);
    if (!musicBuf) {
      musicBuf = await decodeBlobToAudioBuffer(music.blob, decodeCtx);
      bufferCache?.set(music.id, musicBuf);
    }
    const { samples: musicMono, sampleRate: musicSr } = extractTrimmedMono(
      musicBuf,
      0,
      musicBuf.duration,
    );
    result = mixVoiceWithMusicSamples(result, musicMono, musicSr, {
      volume: music.volume,
      ducking: music.ducking,
      fadeOut: music.fadeOut,
      startOffset: music.startOffset,
    });
  }

  return result;
}
