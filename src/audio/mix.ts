import type { AudioEnhancementSettings, BackgroundMusic, ClipAudioEffects } from '../types';
import { mixVoiceWithMusicSamples, stitchSegmentsGapless } from './processor';

export interface MixInput {
  segments: Float32Array[];
  chosenRate: number;
  settings?: Partial<AudioEnhancementSettings>;
  gapsBeforeSec: number[];
  clipEffectsList: Array<ClipAudioEffects | undefined>;
  music?: Pick<BackgroundMusic, 'volume' | 'ducking' | 'fadeOut' | 'startOffset'> & {
    samples: Float32Array;
    sampleRate: number;
  };
}

export function mix(input: MixInput) {
  const { segments, chosenRate, settings, gapsBeforeSec, clipEffectsList, music } = input;
  const pcm = stitchSegmentsGapless(segments, chosenRate, settings, gapsBeforeSec, clipEffectsList);
  return music ? mixVoiceWithMusicSamples(pcm, music.samples, music.sampleRate, music) : pcm;
}
