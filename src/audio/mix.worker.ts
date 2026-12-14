import { mix, type MixInput } from './mix';

self.onmessage = (event: MessageEvent<MixInput>) => {
  const result = mix(event.data);
  self.postMessage(result, { transfer: result.channels.map(c => c.buffer) });
};
