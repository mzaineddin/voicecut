import {
  getClipEffectiveDuration,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
} from '../types';
import { getAudioContextConstructor } from './capabilities';
import { decodeBlobToAudioBuffer, mergeClipsToPCM } from './processor';
import { encodeWavBlob } from './exporter';
import { setIOSAudioSession } from '../utils/device';

export interface PlayerCallbacks {
  /** Called at 60fps via rAF — wire directly to DOM refs for buttery-smooth mobile performance! */
  onTimeUpdate?: (timeSeconds: number) => void;
  onStateChange?: (isPlaying: boolean) => void;
  onEnded?: () => void;
}

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

/**
 * Native iOS-AVPlayer (<audio playsinline>) + Web Audio Decoder Timeline Player.
 *
 * WHY HTML <audio> FOR PLAYBACK ON iPHONE:
 * On iOS Safari, playing via Web Audio AudioBufferSourceNode after getUserMedia frequently stays
 * trapped in quiet phone-call/earpiece routing or gets silenced by the iPhone side Silent Switch.
 * Playing a fast in-memory merged WAV Blob through a persistent <audio playsinline> element uses
 * native iOS AVPlayer — guaranteeing 100% loud bottom-speaker playback (identical to Apple Voice Memos
 * & TikTok), gapless transitions, exact mid-timeline seeking, and 100% faithful studio/music mixes!
 */
export class TimelinePlayer {
  private decodeContext: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private audioEl: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  private cachedMixKey = '';
  private cachedMixUrl: string | null = null;
  private isPlayingFlag = false;
  private playStartOffset = 0;
  private totalPlayDuration = 0;
  private rafId: number | null = null;
  private callbacks: PlayerCallbacks = {};
  private playSessionId = 0;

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
    this.invalidateMixCache();
  }

  public evictBuffer(id: string): void {
    this.bufferCache.delete(id);
    this.invalidateMixCache();
  }

  public clearCache(): void {
    this.bufferCache.clear();
    this.invalidateMixCache();
  }

  private invalidateMixCache(): void {
    this.cachedMixKey = '';
    if (this.cachedMixUrl) {
      URL.revokeObjectURL(this.cachedMixUrl);
      this.cachedMixUrl = null;
    }
  }

  public setLiveMusicVolume(_volume: number): void {
    // Music volume changes invalidate the cached WAV mix; App.tsx smoothly refreshes playback
    this.invalidateMixCache();
  }

  /**
   * Ensures a persistent <audio playsinline> element and unlocks it synchronously on user tap
   * so iOS Safari AVPlayer routes straight to the loud bottom speaker.
   */
  private ensureAudioElementSync(): HTMLAudioElement {
    setIOSAudioSession('playback');
    if (!this.audioEl) {
      const el = new Audio();
      el.setAttribute('playsinline', 'true');
      el.preload = 'auto';
      this.audioEl = el;
    }
    if (!this.audioUnlocked) {
      this.audioUnlocked = true;
      try {
        this.audioEl.src = SILENT_WAV_DATA_URI;
        const p = this.audioEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // ignore
      }
    }
    return this.audioEl;
  }

  public async ensureContext(): Promise<AudioContext> {
    const Ctx = getAudioContextConstructor();
    if (!Ctx) {
      throw new Error('Web Audio API wird von diesem Browser nicht unterstützt.');
    }
    const currentState = this.decodeContext?.state as string | undefined;
    if (!this.decodeContext || currentState === 'closed' || currentState === 'interrupted') {
      if (this.decodeContext && currentState !== 'closed') {
        void this.decodeContext.close().catch(() => {});
      }
      this.decodeContext = new Ctx();
    }
    return this.decodeContext;
  }

  public async decodeAndCache(id: string, blob: Blob): Promise<AudioBuffer> {
    const existing = this.bufferCache.get(id);
    if (existing) return existing;
    const ctx = await this.ensureContext();
    const decoded = await decodeBlobToAudioBuffer(blob, ctx);
    this.bufferCache.set(id, decoded);
    return decoded;
  }

  private buildMixSignature(
    clips: AudioClip[],
    settings?: Partial<AudioEnhancementSettings>,
    music?: BackgroundMusic | null,
  ): string {
    const clipSig = clips
      .map((c) => `${c.id}:${c.trimStart.toFixed(3)}-${c.trimEnd.toFixed(3)}`)
      .join('|');
    const setSig = [
      settings?.voicePreset ?? 'original',
      settings?.noiseReduction ? 1 : 0,
      settings?.normalizeLoudness ? 1 : 0,
      Math.round(settings?.warmth ?? 0),
      Math.round(settings?.clarity ?? 0),
      Math.round((settings?.voiceVolume ?? 1) * 100),
    ].join(',');
    const musSig = music
      ? `${music.id}:${Math.round(music.volume * 100)}:${music.ducking ? 1 : 0}:${music.fadeOut ? 1 : 0}:${Math.round(music.startOffset)}`
      : 'none';
    return `${clipSig}##${setSig}##${musSig}`;
  }

  /**
   * Plays all voice clips gaplessly + synchronized background music starting at `fromSeconds`
   * via native HTML <audio playsinline> (iOS AVPlayer = full loud bottom-speaker volume!).
   */
  public async playTimeline(
    clips: AudioClip[],
    fromSeconds = 0,
    settings?: Partial<AudioEnhancementSettings>,
    music?: BackgroundMusic | null,
  ): Promise<void> {
    this.stop();
    if (clips.length === 0) return;

    const sessionId = ++this.playSessionId;
    // Unlock native <audio> synchronously inside the user's tap gesture!
    const audioEl = this.ensureAudioElementSync();

    const totalDuration = clips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    if (totalDuration <= 0.005) return;

    const clampedStart = fromSeconds >= totalDuration - 0.08 ? 0 : Math.max(0, fromSeconds);

    // Pre-decode all clips into cache using our decode context
    await Promise.all(clips.map((c) => this.decodeAndCache(c.id, c.blob)));
    if (music && music.volume > 0.001) {
      await this.decodeAndCache(music.id, music.blob).catch(() => null);
    }
    if (sessionId !== this.playSessionId) return;

    // Build (or reuse cached) gapless WAV mix — note: omit trimSilence during timeline playback
    // so playback timestamps match visual clip positions 1:1!
    const timelineSettings: Partial<AudioEnhancementSettings> = {
      ...settings,
      trimSilence: false,
    };
    const sig = this.buildMixSignature(clips, timelineSettings, music);
    let url = this.cachedMixUrl;
    if (!url || this.cachedMixKey !== sig) {
      const pcm = await mergeClipsToPCM(clips, this.bufferCache, timelineSettings, 44100, music);
      if (sessionId !== this.playSessionId) return;
      if (pcm.length === 0) return;
      const wavBlob = encodeWavBlob(pcm);
      this.invalidateMixCache();
      url = URL.createObjectURL(wavBlob);
      this.cachedMixUrl = url;
      this.cachedMixKey = sig;
    }

    await this.startAudioElement(audioEl, url, clampedStart, 0, totalDuration, sessionId);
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
    const sessionId = ++this.playSessionId;
    const audioEl = this.ensureAudioElementSync();

    await this.decodeAndCache(clip.id, clip.blob);
    if (sessionId !== this.playSessionId) return;

    const clipDur = getClipEffectiveDuration(clip);
    if (clipDur <= 0.005) return;

    const timelineSettings: Partial<AudioEnhancementSettings> = {
      ...settings,
      trimSilence: false,
    };
    const pcm = await mergeClipsToPCM([clip], this.bufferCache, timelineSettings, 44100, null);
    if (sessionId !== this.playSessionId || pcm.length === 0) return;

    const wavBlob = encodeWavBlob(pcm);
    const soloUrl = URL.createObjectURL(wavBlob);

    await this.startAudioElement(
      audioEl,
      soloUrl,
      0,
      clipTimelineStart,
      clipTimelineStart + clipDur,
      sessionId,
      () => URL.revokeObjectURL(soloUrl),
    );
  }

  private async startAudioElement(
    audioEl: HTMLAudioElement,
    srcUrl: string,
    seekInsideAudio: number,
    timelineBaseOffset: number,
    timelineEndTime: number,
    sessionId: number,
    onCleanup?: () => void,
  ): Promise<void> {
    if (sessionId !== this.playSessionId) {
      onCleanup?.();
      return;
    }

    audioEl.onended = null;
    audioEl.onerror = null;

    if (audioEl.src !== srcUrl) {
      audioEl.src = srcUrl;
      await new Promise<void>((resolve) => {
        if (audioEl.readyState >= 1) {
          resolve();
          return;
        }
        const done = () => {
          audioEl.removeEventListener('loadedmetadata', done);
          audioEl.removeEventListener('canplay', done);
          audioEl.removeEventListener('error', done);
          resolve();
        };
        audioEl.addEventListener('loadedmetadata', done, { once: true });
        audioEl.addEventListener('canplay', done, { once: true });
        audioEl.addEventListener('error', done, { once: true });
        audioEl.load();
      });
    }

    if (sessionId !== this.playSessionId) {
      onCleanup?.();
      return;
    }

    try {
      audioEl.currentTime = Math.max(0, seekInsideAudio);
    } catch {
      // ignore if browser hasn't initialized seekable range yet
    }

    audioEl.volume = 1.0;
    audioEl.muted = false;

    this.playStartOffset = timelineBaseOffset;
    this.totalPlayDuration = timelineEndTime;

    audioEl.onended = () => {
      onCleanup?.();
      if (sessionId !== this.playSessionId || !this.isPlayingFlag) return;
      this.stopInternal(true);
    };

    audioEl.onerror = () => {
      onCleanup?.();
      if (sessionId !== this.playSessionId) return;
      this.stopInternal(false);
    };

    await audioEl.play();
    if (sessionId !== this.playSessionId) {
      audioEl.pause();
      onCleanup?.();
      return;
    }

    this.isPlayingFlag = true;
    this.callbacks.onStateChange?.(true);
    this.startProgressLoop();
  }

  private startProgressLoop(): void {
    this.stopProgressLoop();
    const tick = () => {
      if (!this.isPlayingFlag || !this.audioEl) return;
      const currentPos = Math.min(
        this.totalPlayDuration,
        this.playStartOffset + (this.audioEl.currentTime || 0),
      );
      this.callbacks.onTimeUpdate?.(currentPos);
      if (this.audioEl.ended || currentPos >= this.totalPlayDuration - 0.005) {
        if (this.audioEl.ended) {
          this.stopInternal(true);
          return;
        }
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
    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      try {
        this.audioEl.pause();
      } catch {
        // ignore
      }
    }
    this.callbacks.onStateChange?.(false);
    if (endedNaturally) {
      this.callbacks.onTimeUpdate?.(this.totalPlayDuration);
      this.callbacks.onEnded?.();
    }
  }

  public stop(): void {
    this.playSessionId++;
    if (!this.isPlayingFlag && !this.audioEl) return;
    this.stopInternal(false);
  }

  public dispose(): void {
    this.stop();
    this.clearCache();
    if (this.audioEl) {
      this.audioEl.src = '';
      this.audioEl = null;
    }
    if (this.decodeContext && this.decodeContext.state !== 'closed') {
      void this.decodeContext.close().catch(() => {});
    }
    this.decodeContext = null;
  }
}
