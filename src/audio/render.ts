import type { AudioClip, AudioEnhancementSettings, BackgroundMusic, ClipAudioEffects } from '../types';
import { decodeBlobToAudioBuffer, extractTrimmedMono, resampleLinear, type PCMData } from './processor';
import { mix, type MixInput } from './mix';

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

  // For ultra-long timelines (> 15 min = 900s), cap pipeline rate at 32 kHz (MPEG-1 standard, 16 kHz speech bandwidth)
  // so 40-60 min projects stay well within iPhone Safari's RAM budget!
  const approxTotalSec = clips.reduce((sum, c) => sum + Math.max(0, c.trimEnd - c.trimStart) + (c.gapBefore ?? 0), 0);
  const longFormCap = approxTotalSec > 900 ? 32000 : 48000;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    let audioBuffer = bufferCache?.get(clip.id);
    if (!audioBuffer) {
      audioBuffer = await decodeBlobToAudioBuffer(clip.blob, decodeCtx);
      bufferCache?.set(clip.id, audioBuffer);
    }

    if (
      i === 0 &&
      (audioBuffer.sampleRate === 32000 ||
        audioBuffer.sampleRate === 44100 ||
        audioBuffer.sampleRate === 48000)
    ) {
      chosenRate = Math.min(longFormCap, audioBuffer.sampleRate);
    } else if (i === 0 && approxTotalSec > 900) {
      chosenRate = 32000;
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
