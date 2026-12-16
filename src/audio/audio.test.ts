import { describe, it, expect } from 'vitest';
import {
  applyNoiseReduction,
  blobToArrayBuffer,
  extractWaveformPeaks,
  mixVoiceWithMusicSamples,
  normalizeLoudness,
  resampleLinear,
  stitchSegmentsGapless,
  trimSilenceFromSamples,
  toMixTime,
  toTimelineTime,
} from './processor';
import { applyStudioEcho, applyVoicePreset } from './voiceStudio';
import { applySoundTouch } from './soundtouch';
import { encodeMp3Blob, encodeWavBlob, exportLongTimelineStreaming } from './exporter';
import { mergeTimelineWindowToPCM, sliceTimelineWindow } from './render';
import type { AudioClip } from '../types';
import {
  deriveTitleFromScript,
  estimateSpeakingDuration,
  formatTimeCentis,
  formatTimeShort,
  isDefaultProjectName,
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
    // Should be close to 0.4s + ~0.14s safety edge padding, significantly shorter than 1.4s
    expect(trimmed.length).toBeLessThan(sr * 0.65);
    expect(trimmed.length).toBeGreaterThan(sr * 0.35);
  });

  it('preserves quiet raw iPhone speech and normal pauses in a 48s recording without mangling to 12s', () => {
    const sr = 16000;
    const totalSec = 48;
    const signal = new Float32Array(sr * totalSec);
    // Simulate quiet raw iPhone MEMS mic speech (soft syllables amp 0.012, normal amp 0.035)
    // with natural 250ms word pauses every 1.2s + one 2.0s dead pause in the middle
    for (let s = 0; s < totalSec; s++) {
      if (s === 23 || s === 24) continue; // 2.0s long dead pause
      const base = s * sr;
      for (let i = 0; i < Math.round(sr * 0.78); i++) {
        // Alternate softer (0.012) and louder (0.04) syllables
        const amp = s % 2 === 0 ? 0.012 : 0.04;
        signal[base + i] = amp * Math.sin((2 * Math.PI * 240 * i) / sr);
      }
    }

    const pcm = stitchSegmentsGapless([signal], sr, { trimSilence: true });
    // Must preserve all 46s of speech + natural 220ms pauses, only tightening the 2.0s dead pause!
    expect(pcm.duration).toBeGreaterThan(44);
    expect(pcm.duration).toBeLessThan(47.2);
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

  it('applies spectral ambient noise reduction to attenuate steady background noise and rumble', () => {
    const sr = 44100;
    // Create 0.4s of steady low-level broadband room noise + 0.4s speech tone on top of noise
    const totalLen = Math.round(sr * 0.8);
    const signal = new Float32Array(totalLen);
    let seed = 12345;
    for (let i = 0; i < totalLen; i++) {
      // Deterministic pseudo-random ambient hiss + 30Hz hum
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      const noise = white * 0.03 + 0.04 * Math.sin((2 * Math.PI * 30 * i) / sr);
      const speech = i >= totalLen / 2 ? 0.35 * Math.sin((2 * Math.PI * 320 * i) / sr) : 0;
      signal[i] = noise + speech;
    }

    const filtered = applyNoiseReduction(signal, sr);
    const rmsSlice = (arr: Float32Array, start: number, end: number) => {
      let sum = 0;
      for (let i = start; i < end; i++) sum += arr[i] * arr[i];
      return Math.sqrt(sum / (end - start));
    };

    const noiseBefore = rmsSlice(signal, 1024, totalLen / 2 - 1024);
    const noiseAfter = rmsSlice(filtered, 1024, totalLen / 2 - 1024);
    const speechAfter = rmsSlice(filtered, totalLen / 2 + 1024, totalLen - 1024);

    // Ambient noise floor drops substantially while speech stays clear
    expect(noiseAfter).toBeLessThan(noiseBefore * 0.55);
    expect(speechAfter).toBeGreaterThan(0.15);
  });

  it('applies natural studio voice presets (studio, deep, ultrabass, cinematic, soft, bright) + fine-tuning without clipping', () => {
    const sr = 44100;
    const voice = makeSine(180, 0.35, sr, 0.35);

    for (const preset of ['studio', 'deep', 'ultrabass', 'cinematic', 'soft', 'bright'] as const) {
      const out = applyVoicePreset(voice, sr, preset, {
        warmth: 40,
        clarity: -20,
        voiceVolume: 1.1,
      });
      expect(out.length).toBe(voice.length);
      let maxAbs = 0;
      for (let i = 0; i < out.length; i++) {
        expect(Number.isFinite(out[i])).toBe(true);
        maxAbs = Math.max(maxAbs, Math.abs(out[i]));
      }
      expect(maxAbs).toBeGreaterThan(0.1);
      expect(maxAbs).toBeLessThanOrEqual(0.95);
    }
  });

  it('applies per-clip CapCut FX (volume, echo tail carry-over, preset, speed, fades) independently per clip', () => {
    const sr = 44100;
    const seg1 = makeSine(220, 0.4, sr, 0.25);
    const seg2 = makeSine(330, 0.4, sr, 0.25);

    const pcm = stitchSegmentsGapless(
      [seg1, seg2],
      sr,
      { voicePreset: 'original', echo: 0 },
      [0, 0.5],
      [
        { volume: 1.5, echo: 75, voicePreset: 'ultrabass', fadeIn: 0.05 },
        { volume: 0.6, speed: 0.8, fadeOut: 0.05 },
      ],
    );

    // seg1 (0.4s) + gap (0.5s) + seg2 slowed to 0.8x (0.5s) = ~1.4s total!
    expect(pcm.duration).toBeCloseTo(1.4, 1);

    // Check echo tail from Clip 1 rings naturally into the 0.5s silent gap!
    let gapTailPeak = 0;
    let maxPeak = 0;
    const gapStart = Math.round(sr * 0.45);
    const gapEnd = Math.round(sr * 0.82);
    for (let i = 0; i < pcm.length; i++) {
      const a = Math.abs(pcm.channels[0][i]);
      if (a > maxPeak) maxPeak = a;
      if (i >= gapStart && i <= gapEnd && a > gapTailPeak) gapTailPeak = a;
    }
    expect(gapTailPeak).toBeGreaterThan(0.02);
    expect(maxPeak).toBeLessThanOrEqual(0.96);
  });

  it('applies SoundTouch pitch-preserving tempo and independent semitone pitch shift accurately', () => {
    const sr = 44100;
    const voice = makeSine(220, 1.0, sr, 0.35);

    // 1.25x tempo -> exact 0.8s duration without clipping
    const faster = applySoundTouch(voice, sr, 1.25, 0);
    expect(faster.length).toBeCloseTo(Math.round(sr / 1.25), -1);

    // -2.5 semitones pitch shift -> keeps exact 1.0s duration!
    const deeper = applySoundTouch(voice, sr, 1.0, -2.5);
    expect(deeper.length).toBe(voice.length);

    let maxAbs = 0;
    for (let i = 0; i < deeper.length; i++) {
      expect(Number.isFinite(deeper[i])).toBe(true);
      maxAbs = Math.max(maxAbs, Math.abs(deeper[i]));
    }
    expect(maxAbs).toBeGreaterThan(0.15);
    expect(maxAbs).toBeLessThanOrEqual(0.98);
  });

  it('applies CapCut-style warm studio echo tail without clipping and preserves intentional clip gaps', () => {
    const sr = 44100;
    const burst = new Float32Array(sr);
    const speech = makeSine(220, 0.25, sr, 0.4);
    burst.set(speech, 0);

    const echoed = applyStudioEcho(burst, sr, 50);
    expect(echoed.length).toBe(burst.length);
    // Tail after 0.30s should now contain warm echo energy (original was pure 0.0!)
    let tailPeak = 0;
    let overallPeak = 0;
    for (let i = 0; i < echoed.length; i++) {
      const a = Math.abs(echoed[i]);
      if (a > overallPeak) overallPeak = a;
      if (i > Math.round(sr * 0.3) && i < Math.round(sr * 0.65) && a > tailPeak) {
        tailPeak = a;
      }
    }
    expect(tailPeak).toBeGreaterThan(0.03);
    expect(overallPeak).toBeLessThanOrEqual(0.95);

    // Intentional 1.5s gap before clip 2 must be preserved even when trimSilence is enabled!
    const seg1 = makeSine(300, 0.5, sr, 0.3);
    const seg2 = makeSine(360, 0.5, sr, 0.3);
    const stitched = stitchSegmentsGapless([seg1, seg2], sr, { trimSilence: true }, [0, 1.5]);
    expect(stitched.duration).toBeCloseTo(2.5, 1);
  });

  it('honors dry Kino Hall overrides and echoes only the section inheriting project echo', () => {
    const sr = 16000;
    const phrase = new Float32Array(sr);
    phrase.set(makeSine(210, 0.18, sr, 0.24));
    const pcm = stitchSegmentsGapless([phrase, phrase, phrase], sr,
      { voicePreset: 'cinematic', echo: 65 }, [], [{ echo: 0 }, undefined, { echo: 0 }]);
    const tail = (i: number) => pcm.channels[0].subarray(i * sr + sr / 3, i * sr + sr / 2)
      .reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(tail(0)).toBeLessThan(0.001);
    expect(tail(1)).toBeGreaterThan(0.01);
    expect(tail(2)).toBeLessThan(0.001);
  });

  it('keeps low sustained vowels and protects the output under extreme bass EQ', () => {
    const sr = 48000;
    const vowel = makeSine(115, 0.38, sr, 0.28);
    const filtered = applyNoiseReduction(vowel, sr);
    const rms = Math.sqrt(filtered.reduce((sum, v) => sum + v * v, 0) / filtered.length);
    expect(rms).toBeGreaterThan(0.13);
    for (const preset of ['deep', 'ultrabass', 'cinematic'] as const) {
      const out = applyVoicePreset(vowel, sr, preset, { warmth: 100, clarity: 100, echo: 0 });
      expect(out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(0.95);
    }
  });

  it('maps playback and seeks across removed pauses with speed and a manual gap', () => {
    const sr = 16000;
    const phrase = new Float32Array(3 * sr);
    phrase.set(makeSine(220, 0.4, sr), sr / 2);
    phrase.set(makeSine(220, 0.4, sr), sr * 2);
    const pcm = stitchSegmentsGapless([phrase, phrase], sr, { trimSilence: true },
      [0, 0.5], [{ speed: 1.25 }, undefined]);
    const cuts = pcm.cuts!;
    expect(cuts.length).toBe(6);
    expect(toMixTime(5.9, cuts)).toBeCloseTo(pcm.duration, 4);
    expect(toMixTime(2.9, cuts) - toMixTime(2.4, cuts)).toBeCloseTo(0.5, 4);
    for (const pos of [0.6, 1.8, 2.7, 3.5, 5.1]) {
      expect(toTimelineTime(toMixTime(pos, cuts), cuts)).toBeCloseTo(pos, 4);
    }
  });

  it('mixes voice with background music including auto-ducking and end fade-out', () => {
    const sr = 44100;
    const voiceSeg = makeSine(220, 1.0, sr, 0.35);
    const voicePcm = stitchSegmentsGapless([voiceSeg], sr);
    const musicSeg = makeSine(110, 0.5, sr, 0.5);

    const mixed = mixVoiceWithMusicSamples(voicePcm, musicSeg, sr, {
      volume: 0.3,
      ducking: true,
      fadeOut: true,
      startOffset: 0,
    });

    expect(mixed.length).toBe(voicePcm.length);
    let maxAbs = 0;
    for (let i = 0; i < mixed.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(mixed.channels[0][i]));
    }
    expect(maxAbs).toBeGreaterThan(0.35);
    expect(maxAbs).toBeLessThanOrEqual(0.95);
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
    expect(sanitizeFilename('فيديو تيك توك 1!', 'mp3')).toBe('فيديو-تيك-توك-1.mp3');
    expect(estimateSpeakingDuration('مرحبا بكم في هذا الفيديو الجديد')).toEqual({
      words: 6,
      seconds: 2,
    });
    expect(deriveTitleFromScript('مرحبا بكم في هذا الفيديو الجديد اليوم!')).toBe(
      'مرحبا بكم في هذا الفيديو',
    );
    expect(deriveTitleFromScript('Heute zeige ich euch mein Lieblingsprodukt!')).toBe(
      'Heute zeige ich euch mein',
    );
    expect(isDefaultProjectName('Mein erstes Voiceover')).toBe(true);
    expect(isDefaultProjectName('Voiceover 3')).toBe(true);
    expect(isDefaultProjectName('مرحبا بكم')).toBe(false);
  });

  it('handles a full 40-minute (2400s @ 32 kHz) long-form recording peak extraction and chunked WAV export cleanly', async () => {
    const sr = 32000;
    const durationSec = 2400; // 40 minutes!
    const samples = new Float32Array(sr * durationSec);
    for (let i = 0; i < samples.length; i += 256) {
      samples[i] = 0.35;
    }

    const peaks = extractWaveformPeaks(samples, sr, 20);
    expect(peaks.length).toBe(2400);

    const wavBlob = encodeWavBlob({
      sampleRate: sr,
      channels: [samples],
      length: samples.length,
      duration: durationSec,
    });
    expect(wavBlob.size).toBe(44 + samples.length * 2);
  });

  it('processes >24s buffers in crossfaded blocks with Studio Pro without clipping or NaNs', () => {
    const sr = 16000;
    const voice = makeSine(185, 30, sr, 0.3);
    const out = applyVoicePreset(voice, sr, 'studio', { warmth: 35, clarity: 15, echo: 0 });
    expect(out.length).toBe(voice.length);
    let maxAbs = 0;
    let allFinite = true;
    for (let i = 0; i < out.length; i++) {
      if (!Number.isFinite(out[i])) allFinite = false;
      const a = Math.abs(out[i]);
      if (a > maxAbs) maxAbs = a;
    }
    expect(allFinite).toBe(true);
    expect(maxAbs).toBeGreaterThan(0.15);
    expect(maxAbs).toBeLessThanOrEqual(0.95);
  });

  it('slices 40-minute timelines into 30s playback windows with Rauschfilter + Studio Pro and streams multi-minute exports', async () => {
    const sr = 16000;
    const makeFakeAudioBuffer = (data: Float32Array, rate: number) =>
      ({
        sampleRate: rate,
        length: data.length,
        duration: data.length / rate,
        numberOfChannels: 1,
        getChannelData: () => data,
      }) as unknown as AudioBuffer;

    // Simulate a 40-minute clip in cache (2400s @ 16 kHz for fast unit test) with noise + speech
    const longSamples = new Float32Array(sr * 2400);
    for (let i = 0; i < sr * 35; i++) {
      const noise = ((i * 1103515245) % 1000) / 100000;
      const speech = i >= sr * 5 ? 0.28 * Math.sin((2 * Math.PI * 220 * i) / sr) : 0;
      longSamples[sr * 600 + i] = noise + speech; // minute 10:00..10:35
    }
    const longClip: AudioClip = {
      id: 'clip-40m',
      projectId: 'proj-1',
      blob: new Blob([], { type: 'audio/mp4' }),
      mimeType: 'audio/mp4',
      duration: 2400,
      trimStart: 0,
      trimEnd: 2400,
      peaks: [0.5],
      createdAt: 1,
    };
    const cache = new Map<string, AudioBuffer>([
      [longClip.id, makeFakeAudioBuffer(longSamples, sr)],
    ]);

    // Verify exact slicing at minute 10:00..10:30
    const sliced = sliceTimelineWindow([longClip], 600, 30);
    expect(sliced).toHaveLength(1);
    expect(sliced[0].trimStart).toBeCloseTo(600, 3);
    expect(sliced[0].trimEnd).toBeCloseTo(630, 3);

    // Exact user crash scenario: 40-minute clip + Rauschfilter + Studio Pro in 30s playback window
    const winPcm = await mergeTimelineWindowToPCM(
      [longClip],
      600,
      30,
      cache,
      { noiseReduction: true, voicePreset: 'studio' },
      32000,
    );
    expect(winPcm.duration).toBeCloseTo(30, 1);
    let peak = 0;
    let allFinite = true;
    for (let i = 0; i < winPcm.length; i++) {
      if (!Number.isFinite(winPcm.channels[0][i])) allFinite = false;
      const a = Math.abs(winPcm.channels[0][i]);
      if (a > peak) peak = a;
    }
    expect(allFinite).toBe(true);
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThanOrEqual(0.95);

    // Verify 60s streaming WAV + MP3 export on a 130-second clip (3 streaming windows!)
    const shortClip: AudioClip = { ...longClip, id: 'clip-130s', duration: 130, trimEnd: 130 };
    const samples130 = makeSine(240, 130, sr, 0.3);
    const cache130 = new Map<string, AudioBuffer>([
      [shortClip.id, makeFakeAudioBuffer(samples130, sr)],
    ]);

    const wavRes = await exportLongTimelineStreaming(
      [shortClip],
      cache130,
      { voicePreset: 'studio' },
      null,
      'Test40Min',
      'wav',
    );
    expect(wavRes.blob.type).toBe('audio/wav');
    expect(wavRes.blob.size).toBeGreaterThan(44 + 130 * 32000 * 1.9);

    const mp3Res = await exportLongTimelineStreaming(
      [shortClip],
      cache130,
      { voicePreset: 'studio' },
      null,
      'Test40Min',
      'mp3',
    );
    expect(mp3Res.blob.type).toBe('audio/mpeg');
    expect(mp3Res.blob.size).toBeGreaterThan(100_000);

    // Verify 24 kHz (60-minute long-form sample rate) encodes cleanly to MPEG-2 MP3 (<= 160 kbps) without lamejs error
    const seg24k = makeSine(260, 1.0, 24000, 0.35);
    const mp3_24k = await encodeMp3Blob({
      sampleRate: 24000,
      channels: [seg24k],
      length: seg24k.length,
      duration: 1.0,
    });
    expect(mp3_24k.type).toBe('audio/mpeg');
    expect(mp3_24k.size).toBeGreaterThan(4000);
  }, 20000);
});
