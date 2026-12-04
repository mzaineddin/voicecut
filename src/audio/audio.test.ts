import { describe, it, expect } from 'vitest';
import {
  applyNoiseReduction,
  blobToArrayBuffer,
  extractWaveformPeaks,
  normalizeLoudness,
  resampleLinear,
  stitchSegmentsGapless,
  trimSilenceFromSamples,
} from './processor';
import { encodeMp3Blob, encodeWavBlob } from './exporter';
import {
  estimateSpeakingDuration,
  formatTimeCentis,
  formatTimeShort,
  sanitizeFilename,
} from '../utils/format';

function makeSine(freq: number, seconds: number, sampleRate = 44100, amp = 0.5): Float32Array {
  const len = Math.round(seconds * sampleRate);
  const arr = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    arr[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return arr;
}

describe('VoiceCut Audio Processor & Exporter', () => {
  it('stitches multiple segments gaplessly with zero added pauses', () => {
    const sr = 44100;
    const seg1 = makeSine(440, 0.5, sr);
    const seg2 = makeSine(660, 0.75, sr);
    const seg3 = makeSine(880, 0.25, sr);

    const pcm = stitchSegmentsGapless([seg1, seg2, seg3], sr);

    expect(pcm.sampleRate).toBe(sr);
    expect(pcm.length).toBe(seg1.length + seg2.length + seg3.length);
    expect(pcm.duration).toBeCloseTo(1.5, 4);
  });

  it('encodes a valid 16-bit PCM WAV file with exact RIFF/WAVE header', async () => {
    const sr = 44100;
    const seg = makeSine(440, 0.25, sr);
    const pcm = stitchSegmentsGapless([seg], sr);
    const blob = encodeWavBlob(pcm);

    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + pcm.length * 2);

    const buf = await blobToArrayBuffer(blob);
    const view = new DataView(buf);
    const riff = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3),
    );
    const wave = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11),
    );
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(sr);
    expect(view.getUint32(40, true)).toBe(pcm.length * 2);
  });

  it('encodes a valid non-empty MP3 file client-side via lamejs', async () => {
    const sr = 44100;
    const seg = makeSine(440, 0.5, sr, 0.4);
    const pcm = stitchSegmentsGapless([seg], sr);
    const blob = await encodeMp3Blob(pcm, 192);

    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBeGreaterThan(2000);

    const bytes = new Uint8Array(await blobToArrayBuffer(blob));
    // MP3 frame sync starts with 0xFF and top 3 bits of next byte are 111 (0xE0)
    expect(bytes[0]).toBe(0xff);
    expect((bytes[1] & 0xe0) === 0xe0).toBe(true);
  });

  it('trims leading and trailing silence while preserving speech', () => {
    const sr = 16000;
    const leadingSilence = new Float32Array(sr * 0.5); // 0.5s silence
    const speech = makeSine(300, 0.4, sr, 0.3);
    const trailingSilence = new Float32Array(sr * 0.5); // 0.5s silence

    const combined = new Float32Array(leadingSilence.length + speech.length + trailingSilence.length);
    combined.set(speech, leadingSilence.length);

    const trimmed = trimSilenceFromSamples(combined, sr);
    // Should be close to 0.4s + ~0.06s safety edge padding, significantly shorter than 1.4s
    expect(trimmed.length).toBeLessThan(sr * 0.6);
    expect(trimmed.length).toBeGreaterThan(sr * 0.35);
  });

  it('normalizes quiet audio without clipping past 0.90', () => {
    const quiet = makeSine(440, 0.3, 44100, 0.05);
    const normalized = normalizeLoudness(quiet);

    let maxBefore = 0;
    let maxAfter = 0;
    for (let i = 0; i < quiet.length; i++) {
      maxBefore = Math.max(maxBefore, Math.abs(quiet[i]));
      maxAfter = Math.max(maxAfter, Math.abs(normalized[i]));
    }
    expect(maxAfter).toBeGreaterThan(maxBefore * 2);
    expect(maxAfter).toBeLessThanOrEqual(0.9);
  });

  it('applies noise reduction high-pass filter to attenuate low rumble', () => {
    const sr = 44100;
    const rumble = makeSine(20, 0.2, sr, 0.5); // 20 Hz sub-rumble
    const filtered = applyNoiseReduction(rumble, sr);

    const rms = (arr: Float32Array) =>
      Math.sqrt(arr.reduce((sum, v) => sum + v * v, 0) / arr.length);

    expect(rms(filtered)).toBeLessThan(rms(rumble) * 0.45);
  });

  it('extracts normalized waveform peaks and resamples cleanly', () => {
    const seg = makeSine(440, 1.0, 44100, 0.6);
    const peaks = extractWaveformPeaks(seg, 44100, 20);
    expect(peaks.length).toBe(20);
    expect(peaks.every((p) => p >= 0.06 && p <= 1)).toBe(true);

    const resampled = resampleLinear(seg, 44100, 22050);
    expect(resampled.length).toBe(22050);
  });

  it('formats durations, speaking estimates, and filenames accurately', () => {
    expect(formatTimeCentis(24.089)).toBe('00:24.08');
    expect(formatTimeShort(30)).toBe('00:30');
    expect(estimateSpeakingDuration('Heute zeige ich euch ein tolles neues Produkt')).toEqual({
      words: 8,
      seconds: 3,
    });
    expect(sanitizeFilename('Mein Übungs-Text 1!', 'wav')).toBe('Mein-Uebungs-Text-1.wav');
  });
});
