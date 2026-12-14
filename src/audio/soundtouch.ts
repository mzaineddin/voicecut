import { SimpleFilter, SoundTouch } from 'soundtouchjs';

/**
 * Open-source SoundTouch (LGPL-2.1) pitch-preserving time-stretcher & independent semitone pitch-shifter.
 * Pure JS (works inside Web Workers on iOS Safari with zero AudioContext dependency).
 *
 * - `tempo`: 0.75 .. 1.35 (changes speaking speed WITHOUT chipmunk/monster pitch distortion!)
 * - `pitchSemitones`: -6 .. +6 (shifts voice pitch cleanly WITHOUT changing speaking speed!)
 */
export function applySoundTouch(
  samples: Float32Array,
  sampleRate: number,
  tempo = 1.0,
  pitchSemitones = 0,
): Float32Array {
  const cleanTempo = Math.max(0.75, Math.min(1.35, Number.isFinite(tempo) ? tempo : 1.0));
  const cleanPitch = Math.max(-6, Math.min(6, Number.isFinite(pitchSemitones) ? pitchSemitones : 0));

  if (
    samples.length < 512 ||
    (Math.abs(cleanTempo - 1.0) < 0.015 && Math.abs(cleanPitch) < 0.05)
  ) {
    return samples;
  }

  const st = new SoundTouch();
  st.tempo = cleanTempo;
  st.pitchSemitones = cleanPitch;

  // Pad 250ms of trailing silence so SoundTouch's internal WSOLA FIFO flushes the final ~85ms of speech!
  const padSamples = Math.round(sampleRate * 0.25);
  const padded = new Float32Array(samples.length + padSamples);
  padded.set(samples, 0);

  let readPos = 0;
  const source = {
    extract(target: Float32Array, numFrames: number): number {
      const avail = Math.min(numFrames, padded.length - readPos);
      for (let i = 0; i < avail; i++) {
        const v = padded[readPos + i];
        target[i * 2] = v;
        target[i * 2 + 1] = v;
      }
      readPos += avail;
      return avail;
    },
  };

  const filter = new SimpleFilter(source, st);
  const expectedLength = Math.max(1, Math.round(samples.length / cleanTempo));
  const out = new Float32Array(expectedLength);
  const chunkFrames = 4096;
  const interleaved = new Float32Array(chunkFrames * 2);

  let written = 0;
  let guard = 0;
  while (written < expectedLength && guard < 20000) {
    guard++;
    const extracted = filter.extract(interleaved, chunkFrames);
    if (extracted <= 0) break;
    const take = Math.min(extracted, expectedLength - written);
    for (let i = 0; i < take; i++) {
      const s = interleaved[i * 2];
      out[written + i] = Number.isFinite(s) ? Math.max(-0.98, Math.min(0.98, s)) : 0;
    }
    written += take;
  }

  return written > 0 ? out : samples;
}
