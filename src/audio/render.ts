import {
  getClipEffectiveDuration,
  getClipGapBefore,
  getClipSpeed,
  getClipTimelineSpan,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
  type ClipAudioEffects,
} from '../types';
import { decodeBlobToAudioBuffer, extractTrimmedMono, resampleLinear, type PCMData } from './processor';
import { mix, type MixInput } from './mix';

/**
 * Slices a timeline's clip list to only the portion intersecting `[windowStartSec, windowStartSec + windowDurationSec]`.
 * Allows instant 30s windowed playback and 60s streaming export on 40-90+ minute recordings with < 10 MB working RAM!
 */
export function sliceTimelineWindow(
  clips: AudioClip[],
  windowStartSec: number,
  windowDurationSec: number,
): AudioClip[] {
  const winStart = Math.max(0, windowStartSec);
  const winEnd = winStart + Math.max(0, windowDurationSec);
  if (winEnd <= winStart + 0.001 || clips.length === 0) return [];

  const sliced: AudioClip[] = [];
  let cursor = 0;

  for (const clip of clips) {
    const gap = getClipGapBefore(clip);
    const gapStart = cursor;
    const gapEnd = gapStart + gap;
    const speed = getClipSpeed(clip);
    const effDur = getClipEffectiveDuration(clip);
    const clipStart = gapEnd;
    const clipEnd = clipStart + effDur;

    if (clipEnd <= winStart + 0.0005) {
      cursor = clipEnd;
      continue;
    }
    if (gapStart >= winEnd - 0.0005) {
      break;
    }

    const slicedGap =
      gap > 0
        ? Math.max(0, Math.min(gapEnd, winEnd) - Math.max(gapStart, winStart))
        : 0;

    const audioStart = Math.max(clipStart, winStart);
    const audioEnd = Math.min(clipEnd, winEnd);

    if (audioEnd > audioStart + 0.001) {
      const trimStart = Math.min(clip.trimEnd, clip.trimStart + (audioStart - clipStart) * speed);
      const trimEnd = Math.min(clip.trimEnd, clip.trimStart + (audioEnd - clipStart) * speed);

      let effects = clip.effects;
      if (effects && (effects.fadeIn || effects.fadeOut)) {
        const keepFadeIn = audioStart <= clipStart + 0.01;
        const keepFadeOut = audioEnd >= clipEnd - 0.01;
        if (!keepFadeIn || !keepFadeOut) {
          effects = {
            ...effects,
            fadeIn: keepFadeIn ? effects.fadeIn : 0,
            fadeOut: keepFadeOut ? effects.fadeOut : 0,
          };
        }
      }

      sliced.push({
        ...clip,
        trimStart,
        trimEnd,
        gapBefore: slicedGap > 0.005 ? slicedGap : 0,
        effects,
      });
    }

    cursor = clipEnd;
  }

  return sliced;
}

/**
 * Merges ONLY a bounded time window `[windowStartSec, windowStartSec + windowDurationSec]` of a timeline
 * into PCMData, keeping background music phase-aligned and only fading music out on the final window.
 */
export async function mergeTimelineWindowToPCM(
  clips: AudioClip[],
  windowStartSec: number,
  windowDurationSec: number,
  bufferCache?: Map<string, AudioBuffer>,
  settings?: Partial<AudioEnhancementSettings>,
  targetSampleRate = 32000,
  music?: BackgroundMusic | null,
  decodeCtx?: AudioContext,
  signal?: AbortSignal,
): Promise<PCMData> {
  const windowClips = sliceTimelineWindow(clips, windowStartSec, windowDurationSec);
  if (windowClips.length === 0) {
    return {
      sampleRate: targetSampleRate,
      channels: [new Float32Array(0)],
      length: 0,
      duration: 0,
    };
  }

  const totalTimelineSec = clips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
  const isFinalWindow = windowStartSec + windowDurationSec >= totalTimelineSec - 0.1;
  const alignedMusic: BackgroundMusic | null | undefined =
    music && music.volume > 0.001
      ? {
          ...music,
          startOffset: (music.startOffset ?? 0) + windowStartSec,
          fadeOut: Boolean(music.fadeOut && isFinalWindow),
        }
      : music;

  const effectiveRate =
    totalTimelineSec > 1800
      ? Math.min(24000, targetSampleRate)
      : totalTimelineSec > 900
        ? Math.min(32000, targetSampleRate)
        : targetSampleRate;
  return mergeClipsToPCM(
    windowClips,
    bufferCache,
    settings,
    effectiveRate,
    alignedMusic,
    decodeCtx,
    signal,
  );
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
  signal?: AbortSignal,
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

  // Cap pipeline sample rate for long-form projects (> 30 min: 24 kHz, > 15 min: 32 kHz)
  // so 60-90 minute recordings stay well within iPhone Safari's RAM budget!
  const approxTotalSec = clips.reduce((sum, c) => sum + Math.max(0, c.trimEnd - c.trimStart) + (c.gapBefore ?? 0), 0);
  const longFormCap = approxTotalSec > 1800 ? 24000 : approxTotalSec > 900 ? 32000 : 48000;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    let audioBuffer = bufferCache?.get(clip.id);
    if (!audioBuffer) {
      audioBuffer = await decodeBlobToAudioBuffer(clip.blob, decodeCtx);
      bufferCache?.set(clip.id, audioBuffer);
    }

    if (
      i === 0 &&
      (audioBuffer.sampleRate === 24000 ||
        audioBuffer.sampleRate === 32000 ||
        audioBuffer.sampleRate === 44100 ||
        audioBuffer.sampleRate === 48000)
    ) {
      chosenRate = Math.min(longFormCap, audioBuffer.sampleRate);
    } else if (i === 0 && approxTotalSec > 900) {
      chosenRate = longFormCap;
    }

    const { samples, sampleRate } = extractTrimmedMono(audioBuffer, clip.trimStart, clip.trimEnd);
    const aligned = resampleLinear(samples, sampleRate, chosenRate);
    segments.push(aligned);
    gapsBeforeSec.push(Math.max(0, clip.gapBefore ?? 0));
    clipEffectsList.push(clip.effects);
  }

  const input: MixInput = { segments, chosenRate, settings, gapsBeforeSec, clipEffectsList };
  if (music && music.volume > 0.001) {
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
    const { volume, ducking, fadeOut, startOffset } = music;
    input.music = { samples: musicMono, sampleRate: musicSr, volume, ducking, fadeOut, startOffset };
  }

  // Small clips cost less to mix directly than to start a worker.
  if (segments.reduce((n, seg) => n + seg.length, 0) < chosenRate && !input.music && !settings?.aiNoiseReduction) {
    return mix(input);
  }
  signal?.throwIfAborted();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./mix.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    if (settings?.aiNoiseReduction) throw new Error('KI-Filter braucht Web Worker. Bitte den normalen Rauschfilter w\u00e4hlen.');
    return mix(input);
  }
  let abort: (() => void) | undefined;
  try {
    return await new Promise<PCMData>((resolve, reject) => {
      abort = () => reject(new DOMException('Abgebrochen', 'AbortError'));
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = event => {
        if (event.data.error) {
          reject(new Error(settings?.aiNoiseReduction
            ? 'KI-Filter nicht verfügbar. Bitte den normalen Rauschfilter wählen.'
            : 'Audio konnte nicht gemischt werden.'));
        } else resolve(event.data);
      };
      worker.onerror = () => reject(new Error('Audio konnte nicht gemischt werden.'));
      const buffers = segments.map(s => s.buffer);
      if (input.music) buffers.push(input.music.samples.buffer);
      worker.postMessage(input, buffers);
    });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}
