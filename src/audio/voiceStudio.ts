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

  // Estimate noise profile from the quietest 18% of frames (minimum 3 frames)
  const sortedIndices = Array.from({ length: numFrames }, (_, i) => i).sort(
    (a, b) => frameEnergies[a] - frameEnergies[b],
  );
  const medianEnergy = frameEnergies[sortedIndices[Math.floor(numFrames * 0.5)]] || 1e-8;
  const quietCount = Math.max(2, Math.min(numFrames, Math.ceil(numFrames * 0.18)));

  const noiseProfile = new Float32Array(numBins);
  let usedQuiet = 0;
  for (let k = 0; k < quietCount; k++) {
    const idx = sortedIndices[k];
    // Never mistake loud continuous speech for background noise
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
    noiseProfile[b] = (noiseProfile[b] / usedQuiet) * 1.35;
  }

  // Smooth Wiener attenuation with gentle gain floor (0.18) to avoid robotic musical noise
  const out = new Float32Array(hp.length);
  const norm = new Float32Array(hp.length);
  const prevGain = new Float32Array(numBins).fill(1);
  const gainFloor = 0.18;

  for (let f = 0; f < numFrames; f++) {
    const re = frameRe[f];
    const im = frameIm[f];
    const mag = frameMags[f];

    for (let b = 0; b < numBins; b++) {
      const m2 = mag[b] * mag[b];
      const n2 = noiseProfile[b] * noiseProfile[b];
      const rawGain = m2 > 1e-12 ? Math.max(gainFloor, (m2 - n2) / m2) : gainFloor;
      // Temporal smoothing eliminates "bubbly" artifacts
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
 * Gentle broadcast de-esser that smoothly tames harsh "S" / "Sch" sibilance (5.5–8.5 kHz)
 * without dulling natural voice clarity.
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
  const threshold = 0.045;

  for (let i = 0; i < samples.length; i++) {
    const absSib = Math.abs(sibilance[i]);
    env = absSib > env ? attack * env + (1 - attack) * absSib : release * env + (1 - release) * absSib;

    let reduction = 0;
    if (env > threshold) {
      const over = Math.min(1, (env - threshold) / (threshold * 3));
      reduction = over * strength;
    }
    // Subtract only a controlled portion of the harsh sibilant band
    out[i] = samples[i] - sibilance[i] * reduction;
  }
  return out;
}

/**
 * Smooth studio voice compressor with soft-knee limiting for consistent, polished vocal levels.
 */
function applyStudioCompressor(
  samples: Float32Array,
  sampleRate: number,
  options: { thresholdDb: number; ratio: number; makeupGainDb: number; warmDrive?: number },
): Float32Array {
  if (samples.length === 0) return samples;
  const out = new Float32Array(samples.length);
  const attackCoeff = Math.exp(-1 / (sampleRate * 0.01));
  const releaseCoeff = Math.exp(-1 / (sampleRate * 0.12));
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

    // Subtle analog-style warmth (even harmonic polish, never harsh distortion)
    if (drive > 0) {
      y = Math.tanh(y * (1 + drive)) / Math.tanh(1 + drive);
    }

    // Soft brickwall ceiling at -0.8 dBFS (0.91)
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
 * Applies a natural, non-robotic Studio Voice Preset to mono PCM audio.
 */
export function applyVoicePreset(
  samples: Float32Array,
  sampleRate: number,
  preset: VoicePreset,
): Float32Array {
  if (samples.length === 0 || preset === 'original') return samples;

  if (preset === 'studio') {
    // Crisp, warm broadcast/podcast tone (TikTok & Reels voiceover standard)
    let x = applyBiquad(samples, makeHighPass(85, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(140, 2.5, sampleRate));
    x = applyBiquad(x, makePeaking(320, 1.2, -2.5, sampleRate));
    x = applyBiquad(x, makePeaking(3000, 1.0, 2.6, sampleRate));
    x = applyBiquad(x, makeHighShelf(9500, 1.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.4);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -18,
      ratio: 3.0,
      makeupGainDb: 2.5,
      warmDrive: 0.12,
    });
    return x;
  }

  if (preset === 'deep') {
    // Deeper, resonant chest warmth & cinematic radio character (zero robotic pitch artifacts)
    let x = applyBiquad(samples, makeHighPass(70, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(125, 5.2, sampleRate));
    x = applyBiquad(x, makePeaking(230, 1.0, 2.2, sampleRate));
    x = applyBiquad(x, makePeaking(2200, 1.1, -2.0, sampleRate));
    x = applyBiquad(x, makeHighShelf(6000, -2.8, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.45);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -17,
      ratio: 2.8,
      makeupGainDb: 2.0,
      warmDrive: 0.25,
    });
    return x;
  }

  if (preset === 'soft') {
    // Velvety, calm, smooth tone (ideal for relaxed storytelling, wellness & soft narration)
    let x = applyBiquad(samples, makeHighPass(90, 0.707, sampleRate));
    x = applyBiquad(x, makeLowShelf(170, 2.6, sampleRate));
    x = applyBiquad(x, makePeaking(1900, 1.0, -1.8, sampleRate));
    x = applyBiquad(x, makeHighShelf(5200, -3.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.65);
    x = applyStudioCompressor(x, sampleRate, {
      thresholdDb: -20,
      ratio: 2.2,
      makeupGainDb: 2.0,
      warmDrive: 0.1,
    });
    return x;
  }

  return samples;
}
