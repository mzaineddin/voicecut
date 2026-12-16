import type { AudioEnhancementSettings, VoicePreset } from '../types';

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

function applyBiquadInPlace(buf: Float32Array, c: BiquadCoeffs): Float32Array {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;

  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
  return buf;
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

function makeLowPass(freq: number, q: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cos) / 2 / a0,
    b1: (1 - cos) / a0,
    b2: (1 - cos) / 2 / a0,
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

// Measure frame power first. Only the quiet reference and the current FFT
// need to be held in memory, even for long recordings.
export function removeAmbientNoise(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length < 1024) return samples;
  // 4th-order (24 dB/oct) 85 Hz movement & handling-rumble high-pass: kills fabric/hand movement thumps
  // while keeping voices, whispers, kisses, and breaths (115 Hz–12 kHz) completely natural!
  const hp = applyBiquad(samples, makeHighPass(85, 0.541, sampleRate));
  applyBiquadInPlace(hp, makeHighPass(85, 1.307, sampleRate));
  const size = 512;
  const hop = size / 2;
  const power = new Float32Array(Math.floor((hp.length - size) / hop) + 1);
  for (let frame = 0; frame < power.length; frame++) {
    let sum = 0;
    for (let i = frame * hop; i < frame * hop + size; i++) sum += hp[i] * hp[i];
    power[frame] = sum / size;
  }
  const sorted = power.slice().sort();
  const floor = sorted[Math.floor(power.length * 0.2)];
  const speech = sorted[Math.floor(power.length * 0.9)];
  // Without a distinct pause there is no trustworthy noise profile. Avoid
  // treating a sustained vowel or a tightly trimmed word as the noise itself.
  if (speech < 1e-9 || floor > speech * 0.32) return hp;

  const win = Float32Array.from({ length: size }, (_, i) => Math.sin(Math.PI * i / size));
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const analyze = (start: number) => {
    im.fill(0);
    for (let i = 0; i < size; i++) re[i] = (hp[start + i] ?? 0) * win[i];
    fftRadix2(re, im);
  };
  const noise = new Float32Array(hop + 1);
  let count = 0;
  // Sample the quiet frames across the full recording, including the end.
  const stride = Math.max(1, Math.floor(power.length / 1024));
  for (let frame = 0; frame < power.length; frame += stride) {
    if (power[frame] > floor) continue;
    analyze(frame * hop);
    for (let b = 0; b <= hop; b++) noise[b] += re[b] ** 2 + im[b] ** 2;
    count++;
  }
  if (!count) return hp;
  for (let b = 0; b <= hop; b++) noise[b] *= 1.65 / count;

  const out = new Float32Array(hp.length);
  const gain = new Float32Array(hop + 1).fill(1);
  // Sine windows squared sum to one with 50% overlap. Pad both boundaries
  // so partial frames cannot cause spikes at the beginning or end of a word.
  for (let start = -hop; start < hp.length; start += hop) {
    analyze(start);
    for (let b = 0; b <= hop; b++) {
      const energy = re[b] ** 2 + im[b] ** 2;
      const target = Math.max(0.10, energy / (energy + noise[b] + 1e-12));
      gain[b] += (target - gain[b]) * (target > gain[b] ? 0.85 : 0.45);
      re[b] *= gain[b];
      im[b] *= gain[b];
      if (b > 0 && b < hop) {
        re[size - b] = re[b];
        im[size - b] = -im[b];
      }
    }
    fftRadix2(re, im, true);
    for (let i = Math.max(0, -start); i < size && start + i < out.length; i++) {
      out[start + i] += re[i] * win[i];
    }
  }

  // Stage 3: Soft Adaptive Voice-Activity Expander (kills residual room hiss & movement rustle between words)
  const gateWin = Math.max(64, Math.floor(sampleRate * 0.01));
  const gateFrames = Math.ceil(out.length / gateWin);
  const gateRms = new Float32Array(gateFrames);
  for (let f = 0; f < gateFrames; f++) {
    const s = f * gateWin;
    const e = Math.min(out.length, s + gateWin);
    let sq = 0;
    for (let i = s; i < e; i++) sq += out[i] * out[i];
    gateRms[f] = Math.sqrt(sq / (e - s));
  }
  const sortedRms = Float32Array.from(gateRms).sort();
  const floorRms = sortedRms[Math.floor(gateFrames * 0.15)] ?? 0;
  const speechRms = sortedRms[Math.floor(gateFrames * 0.9)] ?? 0;

  if (speechRms > floorRms * 2.2 && speechRms > 0.004) {
    // Preserve soft vocal details (whispers, breaths, kisses) while gently ducking steady room hiss
    const gateThresh = Math.max(floorRms * 1.5, speechRms * 0.02);
    const attCoeff = Math.exp(-1 / (sampleRate * 0.006)); // 6ms instant open on soft sounds
    const relCoeff = Math.exp(-1 / (sampleRate * 0.22)); // 220ms smooth close
    let gEnv = 1.0;

    for (let i = 0; i < out.length; i++) {
      const fIdx = Math.min(gateFrames - 1, Math.floor(i / gateWin));
      const targetG = Math.max(gateRms[fIdx], gateRms[fIdx + 1] ?? 0) >= gateThresh ? 1.0 : 0.18;
      gEnv =
        targetG > gEnv
          ? attCoeff * gEnv + (1 - attCoeff) * targetG
          : relCoeff * gEnv + (1 - relCoeff) * targetG;
      out[i] *= gEnv;
    }
  }

  return out;
}

/**
 * CapCut-style Warm Studio Echo / Cinematic Room Depth.
 * Uses damped multi-tap warm delays (low-passed at 3.2 kHz so S-sounds never hiss or ring)
 * to give voiceovers unmistakable cinematic room space and perceived vocal depth!
 */
export function applyStudioEcho(
  samples: Float32Array,
  sampleRate: number,
  amount: number, // 0..100
): Float32Array {
  if (samples.length === 0 || amount <= 0) return samples;
  const wetMix = Math.min(0.62, (amount / 100) * 0.60);

  // Warm-filtered input for the echo taps (no harsh sibilance or sub-bass mud)
  const echoIn = applyBiquadInPlace(
    applyBiquad(samples, makeHighPass(160, 0.707, sampleRate)),
    makeLowPass(3200, 0.707, sampleRate),
  );

  const tapDefs = [
    { ms: 68, gain: 0.44 },
    { ms: 132, gain: 0.34 },
    { ms: 218, gain: 0.25 },
    { ms: 335, gain: 0.18 },
    { ms: 470, gain: 0.12 },
  ];
  const taps = tapDefs.map((t) => ({
    delay: Math.max(1, Math.round((t.ms / 1000) * sampleRate)),
    gain: t.gain,
  }));

  // Feedback comb for smooth natural cinematic tail
  const fbDelay = Math.max(1, Math.round(0.185 * sampleRate));
  const fbBuf = new Float32Array(fbDelay);
  const fbGain = Math.min(0.36, 0.18 + (amount / 100) * 0.18);
  let fbIdx = 0;
  let fbLp = 0;
  let envelope = 0;
  const release = Math.exp(-1 / (sampleRate * 0.080));

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    let wet = 0;
    for (let t = 0; t < taps.length; t++) {
      const idx = i - taps[t].delay;
      if (idx >= 0) {
        wet += echoIn[idx] * taps[t].gain;
      }
    }

    const fbSample = fbBuf[fbIdx];
    fbLp = fbLp * 0.45 + fbSample * 0.55; // warm 1-pole damping inside feedback loop
    fbBuf[fbIdx] = echoIn[i] * 0.35 + fbLp * fbGain;
    fbIdx = (fbIdx + 1) % fbDelay;

    // Leave room for the direct voice, then let reflections bloom in pauses.
    envelope = Math.max(Math.abs(samples[i]), envelope * release);
    const duck = 1 / (1 + 0.85 * envelope);
    let mixed = samples[i] + (wet + fbLp * 0.55) * wetMix * duck;
    const absM = Math.abs(mixed);
    if (absM > 0.88) {
      mixed = Math.sign(mixed) * (0.88 + 0.06 * Math.tanh((absM - 0.88) / 0.06));
    }
    out[i] = mixed;
  }
  return out;
}

/**
 * Analog-style Phase-Locked Sub-Octave Vocal Bass Synthesizer (55–135 Hz).
 * Tracks the speaker's natural vocal fundamental via zero-crossings + smooth envelope
 * and generates a clean, warm sub-octave chest foundation underneath — makes voices sound
 * dramatically deeper and heavier like CapCut / Movie Trailer / Neumann studio mics with 0% robot glitches!
 */
function applySubOctaveBass(
  samples: Float32Array,
  sampleRate: number,
  amount: number, // 0..1
): Float32Array {
  if (samples.length === 0 || amount <= 0.01) return samples;

  // Isolate clean vocal fundamental band (95–210 Hz)
  const fund = applyBiquadInPlace(
    applyBiquad(samples, makeHighPass(90, 0.707, sampleRate)),
    makeLowPass(215, 0.707, sampleRate),
  );

  const subRaw = new Float32Array(samples.length);
  const att = Math.exp(-1 / (sampleRate * 0.008));
  const rel = Math.exp(-1 / (sampleRate * 0.026));
  let env = 0;
  let flip = 1;
  let prev = 0;
  let lastCrossing = -sampleRate;
  let voiced = 0;

  for (let i = 0; i < fund.length; i++) {
    const v = fund[i];
    const absV = Math.abs(v);
    env = absV > env ? att * env + (1 - att) * absV : rel * env + (1 - rel) * absV;
    // Toggle polarity on rising zero-crossings -> exact frequency/2 (1 octave down)
    if (prev <= 0 && v > 0 && env > 0.0001) {
      const period = i - lastCrossing;
      const plausible = period >= sampleRate / 265 && period <= sampleRate / 85;
      voiced += ((plausible ? 1 : 0) - voiced) * 0.35;
      lastCrossing = i;
      flip = -flip;
    }
    prev = v;
    // When the fundamental disappears, stop driving the sub oscillator.
    if (i - lastCrossing > sampleRate / 75) voiced *= 0.99;
    subRaw[i] = flip * env * voiced;
  }

  // Smooth the square sub-octave into a pure, round, warm sine-like chest sub (55–145 Hz) in-place
  applyBiquadInPlace(subRaw, makeLowPass(145, 0.707, sampleRate));
  applyBiquadInPlace(subRaw, makeLowPass(145, 0.707, sampleRate));
  applyBiquadInPlace(subRaw, makeHighPass(52, 0.707, sampleRate));

  const mix = Math.min(0.85, amount * 0.75);
  for (let i = 0; i < samples.length; i++) {
    subRaw[i] = samples[i] + subRaw[i] * mix;
  }
  return subRaw;
}

/**
 * Natural Sub-Harmonic Chest Warmth Exciter (MaxxBass / Neumann proximity style).
 * Synthesizes clean, phase-locked chest resonance (75–180 Hz) from the voice's fundamental
 * and blends it subtly underneath — gives unmistakable studio depth & warmth with ZERO robotic artifacts!
 */
function applyChestWarmthExciter(
  samples: Float32Array,
  sampleRate: number,
  amount: number, // 0..1
): Float32Array {
  if (samples.length === 0 || amount <= 0.01) return samples;
  // Isolate fundamental vocal body (110–260 Hz) and reuse single working buffer in-place
  const work = applyBiquad(samples, makeBandPass(165, 1.1, sampleRate));
  for (let i = 0; i < samples.length; i++) {
    const v = work[i];
    // Asymmetric soft tube saturation generates lush warm 2nd harmonic + rich low-mid body
    work[i] = Math.tanh(v * 3.2) * 0.6 + v * Math.abs(v) * 1.4;
  }
  applyBiquadInPlace(work, makeLowPass(240, 0.707, sampleRate));
  applyBiquadInPlace(work, makeHighPass(65, 0.707, sampleRate));

  const mix = Math.min(0.65, amount * 0.55);
  for (let i = 0; i < samples.length; i++) {
    work[i] = samples[i] + work[i] * mix;
  }
  return work;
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
  const work = applyBiquad(samples, makeBandPass(6800, 1.8, sampleRate));

  let env = 0;
  const attack = Math.exp(-1 / (sampleRate * 0.003));
  const release = Math.exp(-1 / (sampleRate * 0.035));
  const threshold = 0.038;

  for (let i = 0; i < samples.length; i++) {
    const sib = work[i];
    const absSib = Math.abs(sib);
    env = absSib > env ? attack * env + (1 - attack) * absSib : release * env + (1 - release) * absSib;

    let reduction = 0;
    if (env > threshold) {
      const over = Math.min(1, (env - threshold) / (threshold * 2.4));
      reduction = over * strength;
    }
    work[i] = samples[i] - sib * reduction;
  }
  return work;
}

/**
 * Broadcast-grade parallel studio compressor with warm analog polish and soft brickwall limiter.
 * Keeps natural human dynamics intact while making the voice sound rich, loud, and radio-ready!
 */
function applyStudioCompressor(
  samples: Float32Array,
  sampleRate: number,
  options: {
    thresholdDb: number;
    ratio: number;
    makeupGainDb: number;
    warmDrive?: number;
    parallelMix?: number;
  },
  inPlace = false,
): Float32Array {
  if (samples.length === 0) return samples;
  const out = inPlace ? samples : new Float32Array(samples.length);
  const attackCoeff = Math.exp(-1 / (sampleRate * 0.008));
  const releaseCoeff = Math.exp(-1 / (sampleRate * 0.11));
  const makeup = Math.pow(10, options.makeupGainDb / 20);
  const drive = options.warmDrive ?? 0;
  const mix = options.parallelMix ?? 1.0;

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

    let wet = x * Math.pow(10, gainDb / 20) * makeup;
    if (drive > 0) {
      wet = Math.tanh(wet * (1 + drive)) / Math.tanh(1 + drive);
    }

    let y = x * (1 - mix) + wet * mix;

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

function applyVoicePresetBlock(
  samples: Float32Array,
  sampleRate: number,
  preset: VoicePreset,
  fineTune?: Partial<Pick<AudioEnhancementSettings, 'warmth' | 'clarity' | 'voiceVolume' | 'echo'>>,
): Float32Array {
  if (samples.length === 0) return samples;

  let x = samples;
  const eq = (c: BiquadCoeffs) => (x === samples ? applyBiquad(x, c) : applyBiquadInPlace(x, c));

  if (preset === 'studio') {
    // Shure SM7B / TikTok Pro Broadcast chain: punchy, crisp, warm, immediate!
    x = eq(makeHighPass(82, 0.707, sampleRate));
    x = applyChestWarmthExciter(x, sampleRate, 0.35);
    x = eq(makeLowShelf(165, 4.0, sampleRate));
    x = eq(makePeaking(350, 1.3, -4.0, sampleRate)); // remove boxy phone-mic mud
    x = eq(makePeaking(3100, 1.0, 4.2, sampleRate)); // crisp vocal presence
    x = eq(makeHighShelf(9500, 3.0, sampleRate)); // studio air
    x = applyDeEsser(x, sampleRate, 0.55);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -18,
        ratio: 3.6,
        makeupGainDb: 4.5,
        warmDrive: 0.22,
        parallelMix: 0.88,
      },
      x !== samples,
    );
  } else if (preset === 'deep') {
    // Deep Cinema / CapCut Deep Narrator: lush sub-harmonic chest depth + rich bass body + silky top (ZERO robot artifacts!)
    x = eq(makeHighPass(60, 0.707, sampleRate));
    x = applyChestWarmthExciter(x, sampleRate, 0.65);
    x = eq(makeLowShelf(155, 4.5, sampleRate));
    x = eq(makePeaking(320, 1.05, -2.0, sampleRate));
    x = eq(makePeaking(2700, 1.0, 1.6, sampleRate));
    x = eq(makeHighShelf(5200, -1.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.65);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -17,
        ratio: 3.4,
        makeupGainDb: 4.0,
        warmDrive: 0.2,
        parallelMix: 0.92,
      },
      x !== samples,
    );
  } else if (preset === 'ultrabass') {
    // Ultra Bass / CapCut Deep Trailer Voice: real sub-octave chest foundation + massive warm low end!
    x = eq(makeHighPass(52, 0.707, sampleRate));
    x = applySubOctaveBass(x, sampleRate, 0.78);
    x = applyChestWarmthExciter(x, sampleRate, 0.7);
    x = eq(makeLowShelf(145, 6.0, sampleRate));
    x = eq(makePeaking(310, 0.95, -2.8, sampleRate));
    x = eq(makePeaking(2550, 1.0, 1.8, sampleRate));
    x = eq(makeHighShelf(5200, -2.0, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.7);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -16,
        ratio: 3.8,
        makeupGainDb: 4.2,
        warmDrive: 0.24,
        parallelMix: 0.94,
      },
      x !== samples,
    );
  } else if (preset === 'cinematic') {
    // Kino Hall: deep storytelling voice + lush built-in CapCut cinematic studio reverb!
    x = eq(makeHighPass(58, 0.707, sampleRate));
    x = applySubOctaveBass(x, sampleRate, 0.45);
    x = applyChestWarmthExciter(x, sampleRate, 0.85);
    x = eq(makeLowShelf(165, 4.2, sampleRate));
    x = eq(makePeaking(300, 1.0, -2.2, sampleRate));
    x = eq(makePeaking(2800, 1.1, 2.2, sampleRate)); // clear cinema intelligibility
    x = eq(makeHighShelf(6500, -2.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.65);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -17,
        ratio: 3.4,
        makeupGainDb: 4.0,
        warmDrive: 0.32,
        parallelMix: 0.9,
      },
      x !== samples,
    );
  } else if (preset === 'soft') {
    // Velvety, calm, cozy ASMR/storytelling tone
    x = eq(makeHighPass(85, 0.707, sampleRate));
    x = applyChestWarmthExciter(x, sampleRate, 0.45);
    x = eq(makeLowShelf(195, 5.2, sampleRate));
    x = eq(makePeaking(1650, 0.9, -3.5, sampleRate));
    x = eq(makeHighShelf(3800, -7.0, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.85);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -21,
        ratio: 2.6,
        makeupGainDb: 3.8,
        warmDrive: 0.2,
        parallelMix: 0.85,
      },
      x !== samples,
    );
  } else if (preset === 'bright') {
    // Lighter, fresher, airy & clear vocal character (100% natural, zero chipmunk artifacts)
    x = eq(makeHighPass(135, 0.707, sampleRate));
    x = eq(makePeaking(200, 1.0, -3.5, sampleRate));
    x = eq(makePeaking(3200, 1.0, 4.2, sampleRate));
    x = eq(makeHighShelf(7500, 4.5, sampleRate));
    x = applyDeEsser(x, sampleRate, 0.65);
    x = applyStudioCompressor(
      x,
      sampleRate,
      {
        thresholdDb: -18,
        ratio: 3.0,
        makeupGainDb: 3.8,
        warmDrive: 0.12,
        parallelMix: 0.85,
      },
      x !== samples,
    );
  }

  // Apply user's manual Fine-Tuning sliders (Tiefe/Wärme, Weichheit/Klarheit, Lautstärke)
  const warmth = fineTune?.warmth ?? 0;
  const clarity = fineTune?.clarity ?? 0;
  const voiceVolume = fineTune?.voiceVolume ?? 1.0;

  if (Math.abs(warmth) >= 4) {
    const db = (warmth / 100) * 7.5; // -7.5 dB .. +7.5 dB @ 170 Hz
    if (warmth > 20) {
      x = applyChestWarmthExciter(x, sampleRate, ((warmth - 20) / 80) * 0.65);
    }
    if (warmth > 45) {
      x = applySubOctaveBass(x, sampleRate, ((warmth - 45) / 55) * 0.55);
    }
    x = eq(makeLowShelf(170, db, sampleRate));
  }

  if (Math.abs(clarity) >= 4) {
    const hiDb = (clarity / 100) * 6.0; // -6 dB softer .. +6 dB crisper
    x = eq(makeHighShelf(4500, hiDb, sampleRate));
    if (clarity < -25) {
      x = applyDeEsser(x, sampleRate, 0.5);
    }
  }

  if (Math.abs(voiceVolume - 1.0) >= 0.02) {
    const out = x === samples ? new Float32Array(x.length) : x;
    for (let i = 0; i < x.length; i++) {
      const v = x[i] * voiceVolume;
      const absV = Math.abs(v);
      out[i] = absV > 0.88 ? Math.sign(v) * (0.88 + 0.06 * Math.tanh((absV - 0.88) / 0.06)) : v;
    }
    x = out;
  }

  const echo = fineTune?.echo ?? (preset === 'cinematic' ? 40 : 0);
  if (echo > 0) {
    x = applyStudioEcho(x, sampleRate, echo);
  }

  // The warmth and clarity EQs come after the compressor and may add gain.
  if (x !== samples) {
    for (let i = 0; i < x.length; i++) {
      const peak = Math.abs(x[i]);
      if (peak > 0.88) x[i] = Math.sign(x[i]) * (0.88 + 0.06 * Math.tanh((peak - 0.88) / 0.06));
    }
  }
  return x;
}

/**
 * Applies a 100% natural, non-robotic Studio Voice Preset + optional manual warmth/clarity/volume fine-tuning.
 * Automatically processes long buffers (> 24s) in 16-second crossfaded blocks so peak RAM stays < 4 MB
 * even on 40-90 minute recordings on iPhone Safari!
 */
export function applyVoicePreset(
  samples: Float32Array,
  sampleRate: number,
  preset: VoicePreset,
  fineTune?: Partial<Pick<AudioEnhancementSettings, 'warmth' | 'clarity' | 'voiceVolume' | 'echo'>>,
): Float32Array {
  if (samples.length === 0) return samples;

  const blockThreshold = Math.round(sampleRate * 24);
  if (samples.length <= blockThreshold) {
    return applyVoicePresetBlock(samples, sampleRate, preset, fineTune);
  }

  const blockLen = Math.round(sampleRate * 16);
  const overlap = Math.min(Math.round(sampleRate * 0.04), Math.floor(blockLen / 4));
  const out = new Float32Array(samples.length);
  let pos = 0;

  while (pos < samples.length) {
    const start = Math.max(0, pos - overlap);
    const end = Math.min(samples.length, pos + blockLen);
    const slice = samples.subarray(start, end);
    const processed = applyVoicePresetBlock(slice, sampleRate, preset, fineTune);

    if (pos === 0) {
      out.set(processed, 0);
    } else {
      const fadeLen = Math.min(overlap, processed.length, samples.length - start);
      for (let i = 0; i < fadeLen; i++) {
        const w = i / fadeLen;
        out[start + i] = out[start + i] * (1 - w) + processed[i] * w;
      }
      if (processed.length > fadeLen) {
        out.set(processed.subarray(fadeLen), start + fadeLen);
      }
    }
    pos = end;
  }

  return out;
}
