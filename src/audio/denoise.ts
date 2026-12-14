import { Rnnoise } from '@shiguredo/rnnoise-wasm';
import { resampleLinear } from './processor';

let model: Promise<Rnnoise> | undefined;

export async function cleanSpeech(segments: Float32Array[], rate: number) {
  const engine = await (model ??= Rnnoise.load());
  const size = engine.frameSize;
  // This RNNoise build delays the signal by two 10 ms frames. Drain the
  // lookahead even on a partial final frame, then align with the raw take.
  const delay = 2 * size;
  return segments.map(raw => {
    if (!raw.length) return raw;
    const source = resampleLinear(raw, rate, 48000);
    const frame = new Float32Array(size);
    const clean = new Float32Array(source.length);
    const state = engine.createDenoiseState();
    try {
      for (let pos = 0; pos < source.length + delay; pos += size) {
        frame.fill(0);
        const count = Math.min(size, source.length - pos);
        for (let i = 0; i < count; i++) frame[i] = source[pos + i] * 32768;
        state.processFrame(frame);
        if (pos < delay) continue;
        const start = pos - delay;
        const length = Math.min(size, clean.length - start);
        for (let i = 0; i < length; i++) clean[start + i] = frame[i] / 32768;
      }
    } finally {
      state.destroy();
    }
    const wet = resampleLinear(clean, 48000, rate);
    // Fast pre-allocated loop: retain a little dry air (18%) to preserve natural consonant snap & breaths.
    const out = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const w = i < wet.length ? wet[i] : raw[i];
      out[i] = 0.18 * raw[i] + 0.82 * w;
    }
    return out;
  });
}
