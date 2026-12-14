import { mix, type MixInput } from './mix';

self.onmessage = async (event: MessageEvent<MixInput>) => {
  try {
    const input = event.data;
    if (input.settings?.aiNoiseReduction) {
      const { cleanSpeech } = await import('./denoise');
      input.segments = await cleanSpeech(input.segments, input.chosenRate);
    }
    const result = mix(input);
    self.postMessage(result, { transfer: result.channels.map(c => c.buffer) });
  } catch {
    self.postMessage({ error: true });
  }
};
