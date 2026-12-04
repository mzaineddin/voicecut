import type { VoicePreset } from '../types';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function applyBiquad(samples: Float32Array, c: BiquadCoeffs): Float32Array {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

function makeHighPass(freq: number, q: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeBandPass(freq: number, q: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makePeaking(freq: number, q: number, gainDb: number, sampleRate: number): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cos) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function makeLowShelf(freq: number, gainDb: number, sampleRate: number): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const sqrtA2 = 2 * Math.sqrt(A);
  const alpha = (sin / 2) * Math.sqrt((A + 1 / A) * (1 / 0.7 - 1) + 2);
  const a0 = A + 1 + (A - 1) * cos + sqrtA2 * alpha;
  return {
    b0: (A * (A + 1 - (A - 1) * cos + sqrtA2 * alpha)) / a0,
    b1: (2 * A * (A - 1 - (A + 1) * cos)) / a0,
    b2: (A * (A + 1 - (A - 1) * cos - sqrtA2 * alpha)) / a0,
    a1: (-2 * (A - 1 + (A + 1) * cos)) / a0,
    a2: (A + 1 + (A - 1) * cos - sqrtA2 * alpha) / a0,
  };
}

function makeHighShelf(freq: number, gainDb: number, sampleRate: number): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const sqrtA2 = 2 * Math.sqrt(A);
  const alpha = (sin / 2) * Math.sqrt((A + 1 / A) * (1 / 0.7 - 1) + 2);
  const a0 = A + 1 - (A - 1) * cos + sqrtA2 * alpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + sqrtA2 * alpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - sqrtA2 * alpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - sqrtA2 * alpha) / a0,
  };
}

/**
 * In-place radix-2 Cooley-Tukey FFT (power-of-two N).
 */
function fftRadix2(re: Float32Array, im: Float32Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * High-quality Catmull-Rom cubic interpolation resampling to target length.
 */
function resampleCubic(samples: Float32Array, targetLength: number): Float32Array {
  const out = new Float32Array(targetLength);
  const srcLen = samples.length;
  if (srcLen === 0 || targetLength === 0) return out;
  const ratio = (srcLen - 1) / Math.max(1, targetLength - 1);

  for (let i = 0; i < targetLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const t = pos - idx;

    const p0 = samples[Math.max(0, idx - 1)];
    const p1 = samples[Math.min(srcLen - 1, idx)];
    const p2 = samples[Math.min(srcLen - 1, idx + 1)];
    const p3 = samples[Math.min(srcLen - 1, idx + 2)];

    const t2 = t * t;
    const t3 = t2 * t;
    out[i] =
      0.5 *
      (2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }
  return out;
}

/**
 * Phase-aligned WSOLA (Waveform Similarity Overlap-Add) pitch shifter.
 * Preserves exact duration and speaking speed while smoothly shifting pitch
 * by aligning overlapping frames via cross-correlation (eliminates metallic/robotic phasing).
 */
export function pitchShiftWSOLA(
  samples: Float32Array,
  sampleRate: number,
  semitones: number,
): Float32Array {
  if (samples.length < 2048 || Math.abs(semitones) < 0.05) return samples;

  const pitchFactor = Math.pow(2, semitones / 12);
  // Step 1: Time-stretch by `pitchFactor` using WSOLA
  const winLen = Math.max(512, Math.round(sampleRate * 0.028)); // 28ms frame
  const synHop = Math.floor(winLen / 2); // 50% overlap (14ms)
  // Keep anaHop floating-point to eliminate cumulative drift on long 30-60s recordings
  const anaHop = Math.max(32, synHop / pitchFactor);
  const searchRadius = Math.max(64, Math.round(sampleRate * 0.008)); // +/- 8ms phase search

  const stretchedLen = Math.max(winLen, Math.round(samples.length * pitchFactor));
  const stretched = new Float32Array(stretchedLen);
  const norm = new Float32Array(stretchedLen);

  // Hann window (perfect COLA at 50% overlap)
  const win = new Float32Array(winLen);
  for (let i = 0; i < winLen; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winLen));
  }

  // Copy first frame directly
  for (let i = 0; i < winLen && i < samples.length && i < stretchedLen; i++) {
    stretched[i] += samples[i] * win[i];
    norm[i] += win[i];
  }

  let prevBestAnaPos = 0;
  let outPos = synHop;
  let frameIndex = 1;

  while (outPos + winLen <= stretchedLen) {
    const targetAnaPos = Math.round(frameIndex * anaHop);
    if (targetAnaPos >= samples.length - winLen) break;

    // Ideal natural continuation from the previous frame's actual chosen position
    const refPos = prevBestAnaPos + synHop;
    let bestOffset = 0;

    if (refPos + synHop < samples.length) {
      let bestCorr = -Infinity;
      const minDelta = Math.max(-searchRadius, -targetAnaPos);
      const maxDelta = Math.min(searchRadius, samples.length - winLen - targetAnaPos);

      // Coarse-to-fine cross-correlation (stride 4 then refine +/- 3) for fast iPhone performance
      for (let delta = minDelta; delta <= maxDelta; delta += 4) {
        const candPos = targetAnaPos + delta;
        let corr = 0;
        for (let k = 0; k < synHop; k += 4) {
          corr += samples[refPos + k] * samples[candPos + k];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestOffset = delta;
        }
      }

      const refineStart = Math.max(minDelta, bestOffset - 3);
      const refineEnd = Math.min(maxDelta, bestOffset + 3);
      for (let delta = refineStart; delta <= refineEnd; delta++) {
        const candPos = targetAnaPos + delta;
        let corr = 0;
        for (let k = 0; k < synHop; k += 2) {
          corr += samples[refPos + k] * samples[candPos + k];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestOffset = delta;
        }
      }
    }

    const chosenPos = Math.max(0, Math.min(samples.length - winLen, targetAnaPos + bestOffset));
    prevBestAnaPos = chosenPos;

    for (let i = 0; i < winLen; i++) {
      stretched[outPos + i] += samples[chosenPos + i] * win[i];
      norm[outPos + i] += win[i];
    }

    outPos += synHop;
    frameIndex++;
  }

  for (let i = 0; i < stretchedLen; i++) {
    if (norm[i] > 1e-4) {
      stretched[i] /= norm[i];
    }
  }

  // Step 2: Cubic resample back to exact original length -> shifts pitch by `pitchFactor`!
  return resampleCubic(stretched, samples.length);
}

/**
 * Adaptive STFT Wiener-style ambient noise reduction.
 * Automatically estimates steady ambient background noise (fans, room hum, street noise)
 * from the quietest frames and attenuates it cleanly without robotic/underwater artifacts.
 */
export function removeAmbientNoise(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length < 1024) return samples;

  // 1. Clean 85 Hz high-pass removes wind, rumble, and microphone handling thumps
  const hp = applyBiquad(samples, makeHighPass(85, 0.707, sampleRate));

  const fftSize = 512;
  const hopSize = fftSize / 2;
  const numBins = fftSize / 2 + 1;

  // Hann analysis/synthesis window (COLA at 50% overlap)
  const win = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
  }

  const numFrames = Math.max(1, Math.floor((hp.length - fftSize) / hopSize) + 1);
  const frameEnergies = new Float32Array(numFrames);
  const frameMags: Float32Array[] = new Array(numFrames);
  const frameRe: Float32Array[] = new Array(numFrames);
  const frameIm: Float32Array[] = new Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    const re = new Float32Array(fftSize);
    const im = new Float32Array(fftSize);
    let energy = 0;

    for (let i = 0; i < fftSize; i++) {
      const s = start + i < hp.length ? hp[start + i] : 0;
      const w = s * win[i];
      re[i] = w;
      energy += w * w;
    }

    fftRadix2(re, im, false);
    const mag = new Float32Array(numBins);
    for (let b = 0; b < numBins; b++) {
      mag[b] = Math.hypot(re[b], im[b]);
    }

    frameEnergies[f] = energy / fftSize;
    frameMags[f] = mag;
    frameRe[f] = re;
    frameIm[f] = im;
  }

  // Estimate noise profile from the quietest 18% of frames (minimum 2 frames)
  const sortedIndices = Array.from({ length: numFrames }, (_, i) => i).sort(
    (a, b) => frameEnergies[a] - frameEnergies[b],
  );
  const medianEnergy = frameEnergies[sortedIndices[Math.floor(numFrames * 0.5)]] || 1e-8;
  const quietCount = Math.max(2, Math.min(numFrames, Math.ceil(numFrames * 0.18)));

  const noiseProfile = new Float32Array(numBins);
  let usedQuiet = 0;
  for (let k = 0; k < quietCount; k++) {
    const idx = sortedIndices[k];
    if (frameEnergies[idx] <= medianEnergy * 0.65 || usedQuiet < 2) {
      const m = frameMags[idx];
      for (let b = 0; b < numBins; b++) {
        noiseProfile[b] += m[b];
      }
      usedQuiet++;
    }
  }

  if (usedQuiet === 0) return hp;
  for (let b = 0; b < numBins; b++) {
    noiseProfile[b] = (noiseProfile[b] / usedQuiet) * 1.4;
  }

  // Smooth Wiener attenuation with gentle gain floor (0.16) to avoid robotic musical noise
  const out = new Float32Array(hp.length);
  const norm = new Float32Array(hp.length);
  const prevGain = new Float32Array(numBins).fill(1);
  const gainFloor = 0.16;

  for (let f = 0; f < numFrames; f++) {
    const re = frameRe[f];
    const im = frameIm[f];
    const mag = frameMags[f];

    for (let b = 0; b < numBins; b++) {
      const m2 = mag[b] * mag[b];
      const n2 = noiseProfile[b] * noiseProfile[b];
      const rawGain = m2 > 1e-12 ? Math.max(gainFloor, (m2 - n2) / m2) : gainFloor;
      const smoothGain = prevGain[b] * 0.35 + rawGain * 0.65;
      prevGain[b] = smoothGain;

      re[b] *= smoothGain;
      im[b] *= smoothGain;
      if (b > 0 && b < numBins - 1) {
        const mirror = fftSize - b;
        re[mirror] *= smoothGain;
        im[mirror] *= smoothGain;
      }
    }

    fftRadix2(re, im, true);
    const start = f * hopSize;
    for (let i = 0; i < fftSize && start + i < out.length; i++) {
      out[start + i] += re[i] * win[i];
      norm[start + i] += win[i] * win[i];
    }
  }

  for (let i = 0; i < out.length; i++) {
    out[i] = norm[i] > 1e-5 ? out[i] / norm[i] : hp[i];
  }

  return out;
}

/**
 * Gentle broadcast de-esser that smoothly tames harsh "S" / "Sch" sibilance (5.5–8.5 kHz).
 */
function applyDeEsser(
  samples: Float32Array,
  sampleRate: number,
  strength = 0.45,
): Float32Array {
  if (samples.length === 0 || strength <= 0) return samples;
  const sibilance = applyBiquad(samples, makeBandPass(6800, 1.8, sampleRate));
  const out = new Float32Array(samples.length);

  let env = 0;
  const attack = Math.exp(-1 / (sampleRate * 0.003));
  const release = Math.exp(-1 / (sampleRate * 0.035));
  const threshold = 0.04;

  for (let i = 0; i < samples.length; i++) {
    const absSib = Math.abs(sibilance[i]);
    env = absSib > env ? attack * env + (1 - attack) * absSib : release * env + (1 - release) * absSib;

    let reduction = 0;
    if (env > threshold) {
      const over = Math.min(1, (env - threshold) / (threshold * 2.5));
      reduction = over * strength;
    }
    out[i] = samples[i] - sibilance[i] * reduction;
  }
  return out;
}

/**
 * Smooth studio voice compressor with warm analog polish and brickwall safety ceiling.
 */
function applyStudioCompressor(
  samples: Float32Array,
  sampleRate: number,
  options: { thresholdDb: number; ratio: number; makeupGainDb: number; warmDrive?: number },
): Float32Array {
  if (samples.length === 0) return samples;
  const out = new Float32Array(samples.length);
  const attackCoeff = Math.exp(-1 / (sampleRate * 0.008));
  const releaseCoeff = Math.exp(-1 / (sampleRate * 0.11));
  const makeup = Math.pow(10, options.makeupGainDb / 20);
  const drive = options.warmDrive ?? 0;

  let env = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const absX = Math.abs(x);
    env = absX > env ? attackCoeff * env + (1 - attackCoeff) * absX : releaseCoeff * env + (1 - releaseCoeff) * absX;

    const envDb = 20 * Math.log10(Math.max(env, 1e-6));
    let gainDb = 0;
    if (envDb > options.thresholdDb) {
      gainDb = (options.thresholdDb - envDb) * (1 - 1 / options.ratio);
    }

    let y = x * Math.pow(10, gainDb / 20) * makeup;

    if (drive > 0) {
      y = Math.tanh(y * (1 + drive)) / Math.tanh(1 + drive);
    }

    // Soft ceiling at -0.8 dBFS (0.91)
    const absY = Math.abs(y);
    if (absY > 0.85) {
      const sign = y >= 0 ? 1 : -1;
      y = sign * (0.85 + 0.06 * Math.tanh((absY - 0.85) / 0.06));
    }
    out[i] = y;
  }
  return out;
}

/**
 * Applies rich, clearly audible Studio Voice Presets (tuned so they sound unmistakably great
 * even on iPhone speakers, without robotic/metallic artifacts).
 */
export function applyVoicePreset(
  samples: Float32Array,
  sampleRate: number,
  preset: VoicePreset,
): Float32Array {
  if (samples.length === 0 || preset === 'original') return samples;

  if (preset === 'studio') {
    // Punchy, crystal-clear Shure-style podcast/TikTok voiceover sound
    let x = applyBiquad(samples, makeHighPass(85, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(175, 4.2, sampleRate));
    x = applyBiquad(x, makePeaking(350, 1.3, -3.5, sampleRate));
    x = applyBiquad(x, makePeaking(3200, 1.0, 3.8, sampleRate));
    x = applyBiquad(x, makeHighShelf(9000, 2.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.5);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -16,
      ratio: 3.5,
      makeupGainDb: 3.8,
      warmDrive: 0.18,
    });
    return x;
  }

  if (preset === 'deep') {
    // Clearly deeper (-1.6 semitones WSOLA) + lush warm chest resonance audible on phone speakers
    let x = pitchShiftWSOLA(samples, sampleRate, -1.6);
    x = applyBiquad(x, makeHighPass(68, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(185, 6.2, sampleRate));
    x = applyBiquad(x, makePeaking(260, 1.0, 2.8, sampleRate));
    x = applyBiquad(x, makePeaking(2400, 1.1, -2.5, sampleRate));
    x = applyBiquad(x, makeHighShelf(5500, -4.0, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.55);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -16,
      ratio: 3.2,
      makeupGainDb: 3.2,
      warmDrive: 0.35,
    });
    return x;
  }

  if (preset === 'soft') {
    // Ultra-velvety, cozy, soothing intimate tone (silky high roll-off + warm body + heavy de-ess)
    let x = applyBiquad(samples, makeHighPass(85, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(200, 4.8, sampleRate));
    x = applyBiquad(x, makePeaking(1700, 0.9, -3.0, sampleRate));
    x = applyBiquad(x, makeHighShelf(4200, -6.2, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.8);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -20,
      ratio: 2.5,
      makeupGainDb: 3.0,
      warmDrive: 0.2,
    });
    return x;
  }

  if (preset === 'male') {
    // Strong baritone narrator voice (-3.2 semitones WSOLA + rich chest warmth & crisp articulation)
    let x = pitchShiftWSOLA(samples, sampleRate, -3.2);
    x = applyBiquad(x, makeHighPass(65, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(165, 6.8, sampleRate));
    x = applyBiquad(x, makePeaking(380, 1.3, -2.5, sampleRate));
    x = applyBiquad(x, makePeaking(2700, 1.1, 2.0, sampleRate));
    x = applyBiquad(x, makeHighShelf(6500, -2.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.5);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -16,
      ratio: 3.4,
      makeupGainDb: 3.5,
      warmDrive: 0.32,
    });
    return x;
  }

  if (preset === 'female') {
    // Brighter, lighter feminine-leaning voice (+3.8 semitones WSOLA + lighter low-end + airy clarity)
    let x = pitchShiftWSOLA(samples, sampleRate, 3.8);
    x = applyBiquad(x, makeHighPass(145, 0.707, sampleRate));
    x = applyBiquad(x, makePeaking(210, 1.0, -3.5, sampleRate));
    x = applyBiquad(x, makePeaking(2900, 1.1, 3.2, sampleRate));
    x = applyBiquad(x, makeHighShelf(7500, 3.2, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.65);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -18,
      ratio: 2.8,
      makeupGainDb: 3.2,
      warmDrive: 0.1,
    });
    return x;
  }

  return samples;
}
