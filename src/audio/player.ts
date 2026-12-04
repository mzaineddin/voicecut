import {
  getClipEffectiveDuration,
  type AudioClip,
  type AudioEnhancementSettings,
} from '../types';
import { getAudioContextConstructor } from './capabilities';
import {
  applyNoiseReduction,
  decodeBlobToAudioBuffer,
  extractTrimmedMono,
  normalizeLoudness,
} from './processor';
import { applyVoicePreset } from './voiceStudio';

export interface PlayerCallbacks {
  onTimeUpdate?: (timeSeconds: number) => void;
  onStateChange?: (isPlaying: boolean) => void;
  onEnded?: () => void;
}

/**
 * Sample-accurate gapless Web Audio timeline player.
 * Schedules consecutive AudioBufferSourceNodes back-to-back on AudioContext.currentTime
 * so there are zero artificial pauses between recorded clips (including on iOS Safari).
 */
export class TimelinePlayer {
  private audioContext: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private processedCache = new Map<string, AudioBuffer>();
  private activeSources: AudioBufferSourceNode[] = [];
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

  public cacheBuffer(clipId: string, buffer: AudioBuffer): void {
    this.bufferCache.set(clipId, buffer);
  }

  public evictBuffer(clipId: string): void {
    this.bufferCache.delete(clipId);
    for (const key of Array.from(this.processedCache.keys())) {
      if (key.startsWith(`${clipId}::`)) {
        this.processedCache.delete(key);
      }
    }
  }

  public clearCache(): void {
    this.bufferCache.clear();
    this.processedCache.clear();
  }

  public async ensureContext(): Promise<AudioContext> {
    if (!this.audioContext || this.audioContext.state === 'closed') {
      const Ctx = getAudioContextConstructor();
      if (!Ctx) {
        throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
      }
      this.audioContext = new Ctx();
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
    return this.audioContext;
  }

  public async decodeAndCache(clip: AudioClip): Promise<AudioBuffer> {
    const existing = this.bufferCache.get(clip.id);
    if (existing) return existing;
    const ctx = await this.ensureContext();
    const decoded = await decodeBlobToAudioBuffer(clip.blob, ctx);
    this.bufferCache.set(clip.id, decoded);
    return decoded;
  }

  private async getPlaybackBuffer(
    clip: AudioClip,
    ctx: AudioContext,
    settings?: Partial<AudioEnhancementSettings>,
  ): Promise<AudioBuffer> {
    const raw = await this.decodeAndCache(clip);
    const preset = settings?.voicePreset ?? 'original';
    const nr = Boolean(settings?.noiseReduction);
    const norm = Boolean(settings?.normalizeLoudness);
    if (!nr && !norm && preset === 'original') {
      return raw;
    }

    const cacheKey = `${clip.id}::${preset}::nr${nr ? 1 : 0}::norm${norm ? 1 : 0}`;
    const cached = this.processedCache.get(cacheKey);
    if (cached) return cached;

    const { samples, sampleRate } = extractTrimmedMono(raw, 0, raw.duration);
    let processed = samples;
    if (nr) {
      processed = applyNoiseReduction(processed, sampleRate);
    }
    if (preset !== 'original') {
      processed = applyVoicePreset(processed, sampleRate, preset);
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
   * Plays all clips gaplessly starting at `fromSeconds` in timeline coordinates.
   * Non-destructively applies active Voice Preset & Ambient Noise Reduction when enabled.
   */
  public async playTimeline(
    clips: AudioClip[],
    fromSeconds = 0,
    settings?: Partial<AudioEnhancementSettings>,
  ): Promise<void> {
    this.stop();
    if (clips.length === 0) return;

    const ctx = await this.ensureContext();
    const totalDuration = clips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    if (totalDuration <= 0.005) return;

    const clampedStart = fromSeconds >= totalDuration - 0.03 ? 0 : Math.max(0, fromSeconds);

    // Pre-decode (and optionally studio-enhance) all clips to schedule seamlessly
    const decodedList = await Promise.all(
      clips.map((c) => this.getPlaybackBuffer(c, ctx, settings)),
    );

    const now = ctx.currentTime + 0.015; // tiny 15ms scheduling lookahead for sample-exact start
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

          // Subtle 2ms gain ramp prevents click at splice boundaries without adding pause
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
   * Plays a single selected clip (respecting its trim bounds) and moves the playhead across its timeline slot.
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
    this.callbacks.onStateChange?.(false);
    if (endedNaturally) {
      this.callbacks.onTimeUpdate?.(this.totalPlayDuration);
      this.callbacks.onEnded?.();
    }
  }

  public stop(): void {
    if (!this.isPlayingFlag && this.activeSources.length === 0) return;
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
