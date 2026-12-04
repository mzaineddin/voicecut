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

/**
 * Native iOS-AVPlayer (<audio playsinline>) + Web Audio Decoder Timeline Player.
 *
 * CRITICAL iOS SAFARI RULES RESPECTED HERE:
 * 1. Uses native <audio playsinline> (iOS AVPlayer) -> loud bottom speaker, ignores Silent Switch,
 *    never stuck in quiet phone-call/earpiece routing!
 * 2. NEVER awaits `loadedmetadata`/`canplay` after `load()` before calling `play()` — on iOS Safari,
 *    `load()` does not preload until `play()` is called, so awaiting `loadedmetadata` hangs forever!
 * 3. Calls `audioEl.play()` directly, then applies `currentTime` cleanly once seekable.
 */
export class TimelinePlayer {
  private decodeContext: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private audioEl: HTMLAudioElement | null = null;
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
    this.invalidateMixCache();
  }

  private getAudioElement(): HTMLAudioElement {
    setIOSAudioSession('playback');
    if (!this.audioEl) {
      const el = new Audio();
      el.setAttribute('playsinline', 'true');
      el.preload = 'auto';
      this.audioEl = el;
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
    const audioEl = this.getAudioElement();

    const totalDuration = clips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    if (totalDuration <= 0.005) return;

    const clampedStart = fromSeconds >= totalDuration - 0.08 ? 0 : Math.max(0, fromSeconds);

    const timelineSettings: Partial<AudioEnhancementSettings> = {
      ...settings,
      trimSilence: false,
    };
    const sig = this.buildMixSignature(clips, timelineSettings, music);
    let url = this.cachedMixUrl;

    if (!url || this.cachedMixKey !== sig) {
      await Promise.all(clips.map((c) => this.decodeAndCache(c.id, c.blob)));
      if (music && music.volume > 0.001) {
        await this.decodeAndCache(music.id, music.blob).catch(() => null);
      }
      if (sessionId !== this.playSessionId) return;

      const pcm = await mergeClipsToPCM(clips, this.bufferCache, timelineSettings, 44100, music);
      if (sessionId !== this.playSessionId || pcm.length === 0) return;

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
    const audioEl = this.getAudioElement();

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

    const needsNewSrc = audioEl.src !== srcUrl;
    if (needsNewSrc) {
      audioEl.src = srcUrl;
    }

    audioEl.volume = 1.0;
    audioEl.muted = false;

    const applySeek = () => {
      if (sessionId !== this.playSessionId) return;
      try {
        if (Math.abs((audioEl.currentTime || 0) - seekInsideAudio) > 0.04) {
          audioEl.currentTime = Math.max(0, seekInsideAudio);
        }
      } catch {
        // Seek will apply once metadata arrives
      }
    };

    if (!needsNewSrc && audioEl.readyState >= 1) {
      applySeek();
    } else if (seekInsideAudio > 0.02) {
      audioEl.addEventListener('loadedmetadata', applySeek, { once: true });
    }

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

    // Call play() DIRECTLY without awaiting load() — mandatory for iOS Safari!
    await audioEl.play();

    if (sessionId !== this.playSessionId) {
      audioEl.pause();
      onCleanup?.();
      return;
    }

    if (seekInsideAudio > 0.02 && audioEl.readyState >= 1) {
      applySeek();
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
      if (this.audioEl.ended) {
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
