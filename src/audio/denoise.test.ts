import { expect, it } from 'vitest';
import { cleanSpeech } from './denoise';

it.each([44100, 48000])('attenuates steady noise and preserves clip length at %i Hz', async rate => {
  let seed = 456;
  const raw = Float32Array.from({ length: rate + 73 }, () => {
    seed = seed * 16807 % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.2;
  });
  const original = raw.slice();
  const [clean, silence] = await cleanSpeech([raw, new Float32Array(97)], rate);
  expect(raw).toEqual(original);
  expect(clean.length).toBe(raw.length);
  expect(silence).toEqual(new Float32Array(97));
  const energy = (x: Float32Array) => x.reduce((sum, v) => sum + v * v, 0);
  expect(energy(clean) / energy(raw)).toBeLessThan(0.25);
});

it('aligns a transient in the last partial frame', async () => {
  const raw = new Float32Array(4900);
  raw[4877] = 0.8;
  const [clean] = await cleanSpeech([raw], 48000);
  expect(clean.indexOf(Math.max(...clean))).toBe(4877);
  expect(clean[4877]).toBeGreaterThan(0.18 * raw[4877]);
});
