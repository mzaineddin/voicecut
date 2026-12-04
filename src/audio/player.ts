import {
  getClipEffectiveDuration,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
} from '../types';
import { getAudioContextConstructor } from './capabilities';
import {
  applyNoiseReduction,
  decodeBlobToAudioBuffer,
  extractTrimmedMono,
  normalizeLoudness,
} from './processor';
import { applyVoicePreset } from './voiceStudio';
import { unlockIOSMediaPlayback } from '../utils/device';

export interface PlayerCallbacks {
  /** Called at 60fps via rAF — wire directly to DOM refs for buttery-smooth mobile performance! */
  onTimeUpdate?: (timeSeconds: number) => void;
  onStateChange?: (isPlaying: boolean) => void;
  onEnded?: () => void;
}

/**
 * Sample-accurate gapless 2-Track Web Audio timeline player (Voice Clips + Background Music).
 * Supports real-time music volume adjustments while playing and non-destructive studio voice processing.
 */
export class TimelinePlayer {
  private audioContext: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private processedCache = new Map<string, AudioBuffer>();
  private activeSources: AudioBufferSourceNode[] = [];
  private activeMusicSource: AudioBufferSourceNode | null = null;
  private activeMusicGain: GainNode | null = null;
  private isPlayingFlag = false;
  private startCtxTime = 0;
  private startOffset = 0;
  private totalPlayDuration = 0;
  private rafId: number | null = null;
  private callbacks: PlayerCallbacks = {};

  constructor(callbacks?: PlayerCallbacks) {
    if (callbacks) this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: PlayerCallbacks): void {
    this.callbacks = callbacks;
  }

  public get isPlaying(): boolean {
    return this.isPlayingFlag;
  }

  public getCache(): Map<string, AudioBuffer> {
    return this.bufferCache;
  }

  public cacheBuffer(id: string, buffer: AudioBuffer): void {
    this.bufferCache.set(id, buffer);
  }

  public evictBuffer(id: string): void {
    this.bufferCache.delete(id);
    for (const key of Array.from(this.processedCache.keys())) {
      if (key.startsWith(`${id}::`)) {
        this.processedCache.delete(key);
      }
    }
  }

  public clearCache(): void {
    this.bufferCache.clear();
    this.processedCache.clear();
  }

  /**
   * Adjusts background music volume instantaneously while playback is running (0ms latency!).
   */
  public setLiveMusicVolume(volume: number): void {
    if (!this.activeMusicGain || !this.audioContext) return;
    const clamped = Math.max(0, Math.min(1, volume));
    this.activeMusicGain.gain.setTargetAtTime(clamped, this.audioContext.currentTime, 0.03);
  }

  public async ensureContext(): Promise<AudioContext> {
    // Unlock loud iPhone speaker & exit earpiece/silent-switch mode synchronously inside tap gesture
    unlockIOSMediaPlayback();

    const Ctx = getAudioContextConstructor();
    if (!Ctx) {
      throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
    }

    const currentState = this.audioContext?.state as string | undefined;
    if (!this.audioContext || currentState === 'closed' || currentState === 'interrupted') {
      if (this.audioContext && currentState !== 'closed') {
        void this.audioContext.close().catch(() => {});
      }
      this.audioContext = new Ctx();
    }

    if (this.audioContext.state !== 'running') {
      try {
        await this.audioContext.resume();
      } catch {
        // Recreate fresh AudioContext if iOS left the old one stuck after recording
        try {
          await this.audioContext.close();
        } catch {
          // ignore
        }
        this.audioContext = new Ctx();
        await this.audioContext.resume();
      }
    }
    return this.audioContext;
  }

  public async decodeAndCache(id: string, blob: Blob): Promise<AudioBuffer> {
    const existing = this.bufferCache.get(id);
    if (existing) return existing;
    const ctx = await this.ensureContext();
    const decoded = await decodeBlobToAudioBuffer(blob, ctx);
    this.bufferCache.set(id, decoded);
    return decoded;
  }

  private async getPlaybackBuffer(
    clip: AudioClip,
    ctx: AudioContext,
    settings?: Partial<AudioEnhancementSettings>,
  ): Promise<AudioBuffer> {
    const raw = await this.decodeAndCache(clip.id, clip.blob);
    const preset = settings?.voicePreset ?? 'original';
    const nr = Boolean(settings?.noiseReduction);
    const norm = Boolean(settings?.normalizeLoudness);
    const warmth = Math.round(settings?.warmth ?? 0);
    const clarity = Math.round(settings?.clarity ?? 0);
    const vol = Math.round((settings?.voiceVolume ?? 1) * 100);

    const needsVoiceChain =
      preset !== 'original' || Math.abs(warmth) >= 4 || Math.abs(clarity) >= 4 || Math.abs(vol - 100) >= 2;

    if (!nr && !norm && !needsVoiceChain) {
      return raw;
    }

    const cacheKey = `${clip.id}::${preset}::nr${nr ? 1 : 0}::norm${norm ? 1 : 0}::w${warmth}::c${clarity}::v${vol}`;
    const cached = this.processedCache.get(cacheKey);
    if (cached) return cached;

    const { samples, sampleRate } = extractTrimmedMono(raw, 0, raw.duration);
    let processed = samples;
    if (nr) {
      processed = applyNoiseReduction(processed, sampleRate);
    }
    if (needsVoiceChain) {
      processed = applyVoicePreset(processed, sampleRate, preset, {
        warmth,
        clarity,
        voiceVolume: vol / 100,
      });
    }
    if (norm) {
      processed = normalizeLoudness(processed);
    }

    const outBuf = ctx.createBuffer(1, processed.length, sampleRate);
    outBuf.getChannelData(0).set(processed);
    this.processedCache.set(cacheKey, outBuf);
    return outBuf;
  }

  /**
   * Plays all voice clips gaplessly + synchronized background music starting at `fromSeconds`.
   */
  public async playTimeline(
    clips: AudioClip[],
    fromSeconds = 0,
    settings?: Partial<AudioEnhancementSettings>,
    music?: BackgroundMusic | null,
  ): Promise<void> {
    this.stop();
    if (clips.length === 0) return;

    const ctx = await this.ensureContext();
    const totalDuration = clips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    if (totalDuration <= 0.005) return;

    const clampedStart = fromSeconds >= totalDuration - 0.03 ? 0 : Math.max(0, fromSeconds);

    // Pre-decode voice clips (and optional background music) in parallel
    const [decodedList, musicBuffer] = await Promise.all([
      Promise.all(clips.map((c) => this.getPlaybackBuffer(c, ctx, settings))),
      music && music.volume > 0.001
        ? this.decodeAndCache(music.id, music.blob).catch(() => null)
        : Promise.resolve(null),
    ]);

    const now = ctx.currentTime + 0.015;
    let timelineCursor = 0;
    let scheduleAt = now;
    const sources: AudioBufferSourceNode[] = [];

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const buffer = decodedList[i];
      const clipTrimStart = Math.max(0, Math.min(clip.trimStart, buffer.duration));
      const clipTrimEnd = Math.max(clipTrimStart, Math.min(clip.trimEnd, buffer.duration));
      const clipDur = Math.max(0, clipTrimEnd - clipTrimStart);
      if (clipDur <= 0.001) continue;

      const clipEndOnTimeline = timelineCursor + clipDur;

      if (clipEndOnTimeline > clampedStart) {
        const skipWithinClip = Math.max(0, clampedStart - timelineCursor);
        const playOffset = clipTrimStart + skipWithinClip;
        const playDur = Math.max(0, clipDur - skipWithinClip);

        if (playDur > 0.001) {
          const source = ctx.createBufferSource();
          source.buffer = buffer;

          const gain = ctx.createGain();
          const fade = Math.min(0.002, playDur / 4);
          gain.gain.setValueAtTime(0.0001, scheduleAt);
          gain.gain.linearRampToValueAtTime(1, scheduleAt + fade);
          gain.gain.setValueAtTime(1, scheduleAt + playDur - fade);
          gain.gain.linearRampToValueAtTime(0.0001, scheduleAt + playDur);

          source.connect(gain);
          gain.connect(ctx.destination);

          source.start(scheduleAt, playOffset, playDur);
          sources.push(source);
          scheduleAt += playDur;
        }
      }

      timelineCursor = clipEndOnTimeline;
    }

    if (sources.length === 0) return;

    // Schedule synchronized background music track!
    const remainingDuration = Math.max(0, totalDuration - clampedStart);
    if (music && musicBuffer && remainingDuration > 0.02) {
      const musicSrc = ctx.createBufferSource();
      musicSrc.buffer = musicBuffer;
      musicSrc.loop = true;

      const musicGain = ctx.createGain();
      const baseVol = music.ducking ? music.volume * 0.65 : music.volume;
      musicGain.gain.setValueAtTime(baseVol, now);

      if (music.fadeOut && remainingDuration > 0.3) {
        const fadeLen = Math.min(1.5, remainingDuration * 0.45);
        const fadeStart = now + remainingDuration - fadeLen;
        musicGain.gain.setValueAtTime(baseVol, fadeStart);
        musicGain.gain.linearRampToValueAtTime(0.0001, now + remainingDuration);
      }

      musicSrc.connect(musicGain);
      musicGain.connect(ctx.destination);

      const musicPos = (music.startOffset + clampedStart) % Math.max(0.1, musicBuffer.duration);
      musicSrc.start(now, musicPos, remainingDuration);

      this.activeMusicSource = musicSrc;
      this.activeMusicGain = musicGain;
    }

    this.activeSources = sources;
    this.isPlayingFlag = true;
    this.startCtxTime = now;
    this.startOffset = clampedStart;
    this.totalPlayDuration = totalDuration;
    this.callbacks.onStateChange?.(true);

    const lastSource = sources[sources.length - 1];
    lastSource.onended = () => {
      if (!this.isPlayingFlag) return;
      this.stopInternal(true);
    };

    this.startProgressLoop();
  }

  /**
   * Plays a single selected clip (respecting its trim bounds & active voice sound).
   */
  public async playSingleClip(
    clip: AudioClip,
    clipTimelineStart = 0,
    settings?: Partial<AudioEnhancementSettings>,
  ): Promise<void> {
    this.stop();
    const ctx = await this.ensureContext();
    const buffer = await this.getPlaybackBuffer(clip, ctx, settings);

    const clipTrimStart = Math.max(0, Math.min(clip.trimStart, buffer.duration));
    const clipTrimEnd = Math.max(clipTrimStart, Math.min(clip.trimEnd, buffer.duration));
    const clipDur = Math.max(0, clipTrimEnd - clipTrimStart);
    if (clipDur <= 0.005) return;

    const now = ctx.currentTime + 0.01;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(now, clipTrimStart, clipDur);

    this.activeSources = [source];
    this.isPlayingFlag = true;
    this.startCtxTime = now;
    this.startOffset = clipTimelineStart;
    this.totalPlayDuration = clipTimelineStart + clipDur;
    this.callbacks.onStateChange?.(true);

    source.onended = () => {
      if (!this.isPlayingFlag) return;
      this.stopInternal(true);
    };

    this.startProgressLoop();
  }

  private startProgressLoop(): void {
    this.stopProgressLoop();
    const tick = () => {
      if (!this.isPlayingFlag || !this.audioContext) return;
      const elapsed = Math.max(0, this.audioContext.currentTime - this.startCtxTime);
      const currentPos = Math.min(this.totalPlayDuration, this.startOffset + elapsed);
      this.callbacks.onTimeUpdate?.(currentPos);
      if (currentPos >= this.totalPlayDuration) {
        this.stopInternal(true);
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopProgressLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private stopInternal(endedNaturally: boolean): void {
    this.stopProgressLoop();
    this.isPlayingFlag = false;
    for (const src of this.activeSources) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources = [];

    if (this.activeMusicSource) {
      try {
        this.activeMusicSource.stop();
      } catch {
        // ignore
      }
      try {
        this.activeMusicSource.disconnect();
      } catch {
        // ignore
      }
      this.activeMusicSource = null;
    }
    if (this.activeMusicGain) {
      try {
        this.activeMusicGain.disconnect();
      } catch {
        // ignore
      }
      this.activeMusicGain = null;
    }

    this.callbacks.onStateChange?.(false);
    if (endedNaturally) {
      this.callbacks.onTimeUpdate?.(this.totalPlayDuration);
      this.callbacks.onEnded?.();
    }
  }

  public stop(): void {
    if (!this.isPlayingFlag && this.activeSources.length === 0 && !this.activeMusicSource) return;
    this.stopInternal(false);
  }

  public dispose(): void {
    this.stop();
    this.clearCache();
    if (this.audioContext && this.audioContext.state !== 'closed') {
      void this.audioContext.close().catch(() => {});
    }
    this.audioContext = null;
  }
}
