/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare module 'soundtouchjs' {
  export class SoundTouch {
    tempo: number;
    pitch: number;
    pitchSemitones: number;
    rate: number;
  }
  export interface SoundTouchSource {
    extract(target: Float32Array, numFrames: number): number;
  }
  export class SimpleFilter {
    constructor(source: SoundTouchSource, pipe: SoundTouch);
    extract(target: Float32Array, numFrames: number): number;
  }
}
