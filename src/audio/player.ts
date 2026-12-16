import {
  getClipEffectiveDuration,
  getClipTimelineSpan,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
} from '../types';
import { getAudioContextConstructor } from './capabilities';
import { decodeBlobToAudioBuffer, toMixTime, toTimelineTime, type SilenceCut } from './processor';
import { mergeClipsToPCM, mergeTimelineWindowToPCM } from './render';
import { encodeWavBlob, encodeWavBlobAsync } from './exporter';
import { setIOSAudioSession } from '../utils/device';

export interface PlayerCallbacks {
  /** Called at 60fps via rAF — wire directly to DOM refs for buttery-smooth mobile performance! */
  onTimeUpdate?: (timeSeconds: number) => void;
  onStateChange?: (isPlaying: boolean) => void;
  onEnded?: () => void;
}

const STREAM_THRESHOLD_SEC = 120;
const STREAM_WINDOW_SEC = 90;

interface StreamChunk {
  start: number;
  end: number;
  url: string;
  cuts: SilenceCut[];
}

/**
 * Native iOS-AVPlayer (<audio playsinline>) + Web Audio Decoder Timeline Player.
 *
 * CRITICAL iOS SAFARI GUARANTEES:
 * 1. Background `prewarmMix()` builds & caches the merged WAV Blob URL ahead of time so tapping
 *    "Anhören" calls `audioEl.play()` SYNCHRONOUSLY within the user tap gesture (0ms lag,
 *    zero "Lädt..." spinner, 100% immune to iOS NotAllowedError!).
 * 2. Uses native <audio playsinline> (iOS AVPlayer) -> loud bottom speaker, ignores Silent Switch,
 *    never stuck in quiet phone-call/earpiece routing!
 * 3. NEVER awaits `load()`/`loadedmetadata` before calling `play()`.
 * 4. Long timelines (> 120s, e.g. 40-90 min imports) stream in 90-second windows using a
 *    dual-<audio> ping-pong prebuffer so chunk handoffs are seamless without audible pauses!
 */
export class TimelinePlayer {
  private decodeContext: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private audioEl: HTMLAudioElement | null = null;
  private audioElSpare: HTMLAudioElement | null = null;
  private activeAudioEl: HTMLAudioElement | null = null;
  private cachedCuts: SilenceCut[] = [];
  private playingCuts: SilenceCut[] = [];
  private cachedMixKey = '';
  private cachedMixUrl: string | null = null;
  private activeCleanup: (() => void) | null = null;
  private isPlayingFlag = false;
  private isLoadingPlayback = false;
  private playStartOffset = 0;
  private totalPlayDuration = 0;
  private rafId: number | null = null;
  private callbacks: PlayerCallbacks = {};
  private playSessionId = 0;
  private prewarmToken = 0;
  private backgroundMix?: AbortController;
  private streamAbort?: AbortController;
  private streamHasNextChunk = false;
  private audioUnlocked = false;
  private spareUnlocked = false;

  constructor(callbacks?: PlayerCallbacks) {
    if (callbacks) this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: PlayerCallbacks): void {
    this.callbacks = callbacks;
  }

  public get isPlaying(): boolean {
    return this.isPlayingFlag;
  }

  public get isPlayingOrLoading(): boolean {
    return this.isPlayingFlag || this.isLoadingPlayback;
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

  /** Cancel any in-flight background prewarm immediately (e.g. when user starts next recording). */
  public cancelPrewarm(): void {
    this.backgroundMix?.abort();
    this.backgroundMix = undefined;
    this.prewarmToken++;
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

  private getSpareAudioElement(): HTMLAudioElement {
    setIOSAudioSession('playback');
    if (!this.audioElSpare) {
      const el = new Audio();
      el.setAttribute('playsinline', 'true');
      el.preload = 'auto';
      this.audioElSpare = el;
    }
    return this.audioElSpare;
  }

  /**
   * Synchronously blesses an `<audio>` element inside the user's tap gesture BEFORE any async decode/DSP
   * so iOS Safari never rejects `audioEl.play()` with NotAllowedError when mix cache misses or chunks swap!
   */
  private primeAudioElementSync(audioEl: HTMLAudioElement, isSpare = false): void {
    if (isSpare ? this.spareUnlocked : this.audioUnlocked) return;
    if (isSpare) this.spareUnlocked = true;
    else this.audioUnlocked = true;
    try {
      audioEl.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      audioEl.volume = 0.01;
      const p = audioEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!this.isPlayingFlag && audioEl.src.startsWith('data:')) {
            try {
              audioEl.pause();
            } catch {
              // ignore
            }
          }
        }).catch(() => {});
      }
    } catch {
      // ignore
    }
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
      .map((c) => {
        const fx = c.effects;
        const fxSig = fx
          ? `v${Math.round((fx.volume ?? 1) * 100)}e${fx.echo ?? 'p'}p${fx.voicePreset ?? 'p'}s${Math.round((fx.speed ?? 1) * 100)}t${Math.round((fx.pitch ?? 99) * 10)}f${Math.round((fx.fadeIn ?? 0) * 10)}-${Math.round((fx.fadeOut ?? 0) * 10)}`
          : '';
        return `${c.id}:${c.trimStart.toFixed(3)}-${c.trimEnd.toFixed(3)}@${(c.gapBefore ?? 0).toFixed(2)}#${fxSig}`;
      })
      .join('|');
    const setSig = [
      settings?.voicePreset ?? 'original',
      settings?.noiseReduction ? 1 : 0,
      settings?.aiNoiseReduction ? 1 : 0,
      settings?.trimSilence ? 1 : 0,
      settings?.normalizeLoudness ? 1 : 0,
      Math.round(settings?.warmth ?? 0),
      Math.round(settings?.clarity ?? 0),
      Math.round((settings?.voiceVolume ?? 1) * 100),
      Math.round(settings?.echo ?? 0),
      Math.round((settings?.pitch ?? 0) * 10),
    ].join(',');
    const musSig = music
      ? `${music.id}:${Math.round(music.volume * 100)}:${music.ducking ? 1 : 0}:${music.fadeOut ? 1 : 0}:${music.startOffset}`
      : 'none';
    return `${clipSig}##${setSig}##${musSig}`;
  }

  /**
   * Silently pre-decodes and caches the merged WAV Blob URL in the background so tapping
   * "Anhören" on iOS Safari calls `audio.play()` SYNCHRONOUSLY with 0ms wait!
   */
  public async prewarmMix(
    clips: AudioClip[],
    settings?: Partial<AudioEnhancementSettings>,
    music?: BackgroundMusic | null,
  ): Promise<void> {
    if (clips.length === 0) return;
    const sig = this.buildMixSignature(clips, settings, music);
    if (this.cachedMixUrl && this.cachedMixKey === sig) return;

    this.cancelPrewarm();
    const token = this.prewarmToken;
    const controller = new AbortController();
    this.backgroundMix = controller;
    try {
      const ctx = await this.ensureContext();
      await Promise.all(clips.map((c) => this.decodeAndCache(c.id, c.blob)));
      if (music && music.volume > 0.001) {
        await this.decodeAndCache(music.id, music.blob).catch(() => null);
      }
      if (token !== this.prewarmToken) return;

      const pcm = await mergeClipsToPCM(clips, this.bufferCache, settings, 44100, music, ctx, controller.signal);
      if (token !== this.prewarmToken || pcm.length === 0) return;

      const wavBlob = encodeWavBlob(pcm);
      const url = URL.createObjectURL(wavBlob);
      this.invalidateMixCache();
      this.cachedMixUrl = url;
      this.cachedMixKey = sig;
      this.cachedCuts = pcm.cuts ?? [];
    } catch {
      // Playback retries canceled or failed prewarming.
    } finally {
      if (this.backgroundMix === controller) this.backgroundMix = undefined;
    }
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
    this.isLoadingPlayback = true;
    const audioEl = this.getAudioElement();

    const totalDuration = clips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    if (totalDuration <= 0.005) {
      this.isLoadingPlayback = false;
      return;
    }

    const clampedStart = fromSeconds >= totalDuration - 0.08 ? 0 : Math.max(0, fromSeconds);

    try {
      // Long recordings (> 120s, e.g. 40-90 min imports): stream in 90-second dual-audio windows!
      if (totalDuration > STREAM_THRESHOLD_SEC) {
        await this.playWindowedTimeline(
          clips,
          clampedStart,
          0,
          totalDuration,
          settings,
          music,
          sessionId,
          audioEl,
        );
        return;
      }

      const sig = this.buildMixSignature(clips, settings, music);
      let url = this.cachedMixUrl;

      if (!url || this.cachedMixKey !== sig) {
        this.primeAudioElementSync(audioEl);
        const ctx = await this.ensureContext();
        await Promise.all(clips.map((c) => this.decodeAndCache(c.id, c.blob)));
        if (music && music.volume > 0.001) {
          await this.decodeAndCache(music.id, music.blob).catch(() => null);
        }
        if (sessionId !== this.playSessionId) return;

        const pcm = await mergeClipsToPCM(clips, this.bufferCache, settings, 44100, music, ctx);
        if (sessionId !== this.playSessionId || pcm.length === 0) return;

        const wavBlob = encodeWavBlob(pcm);
        this.invalidateMixCache();
        url = URL.createObjectURL(wavBlob);
        this.cachedMixUrl = url;
        this.cachedMixKey = sig;
        this.cachedCuts = pcm.cuts ?? [];
      }

      this.playingCuts = this.cachedCuts;
      await this.startAudioElement(audioEl, url, toMixTime(clampedStart, this.playingCuts), 0, totalDuration, sessionId);
    } finally {
      if (sessionId === this.playSessionId) {
        this.isLoadingPlayback = false;
      }
    }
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
    this.primeAudioElementSync(audioEl);

    const ctx = await this.ensureContext();
    await this.decodeAndCache(clip.id, clip.blob);
    if (sessionId !== this.playSessionId) return;

    const clipDur = getClipEffectiveDuration(clip);
    if (clipDur <= 0.005) return;

    if (clipDur > STREAM_THRESHOLD_SEC) {
      await this.playWindowedTimeline(
        [{ ...clip, gapBefore: 0 }],
        0,
        clipTimelineStart,
        clipDur,
        settings,
        null,
        sessionId,
        audioEl,
      );
      return;
    }

    const pcm = await mergeClipsToPCM(
      [{ ...clip, gapBefore: 0 }],
      this.bufferCache,
      settings,
      44100,
      null,
      ctx,
    );
    if (sessionId !== this.playSessionId || pcm.length === 0) return;

    const wavBlob = encodeWavBlob(pcm);
    const soloUrl = URL.createObjectURL(wavBlob);
    this.playingCuts = pcm.cuts ?? [];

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

  /**
   * Streams a long (> 120s) timeline in 90-second DSP windows using dual-<audio> ping-pong preloading
   * so the next 90s segment is already decoded and buffered in the standby <audio> element before the
   * current one finishes — eliminating audible pauses/stutters on iPhone Safari!
   */
  private async playWindowedTimeline(
    clips: AudioClip[],
    startInClips: number,
    displayBaseOffset: number,
    clipsDuration: number,
    settings: Partial<AudioEnhancementSettings> | undefined,
    music: BackgroundMusic | null | undefined,
    sessionId: number,
    primaryEl: HTMLAudioElement,
  ): Promise<void> {
    const spareEl = this.getSpareAudioElement();
    // Unlock BOTH elements synchronously inside the user's tap gesture for gapless iOS handoff!
    this.primeAudioElementSync(primaryEl, false);
    this.primeAudioElementSync(spareEl, true);

    this.streamAbort?.abort();
    const controller = new AbortController();
    this.streamAbort = controller;

    const ctx = await this.ensureContext();
    await Promise.all(clips.map((c) => this.decodeAndCache(c.id, c.blob)));
    if (music && music.volume > 0.001) {
      await this.decodeAndCache(music.id, music.blob).catch(() => null);
    }
    if (sessionId !== this.playSessionId) return;

    const renderChunk = async (chunkStart: number): Promise<StreamChunk | null> => {
      if (sessionId !== this.playSessionId || controller.signal.aborted) return null;
      const chunkEnd = Math.min(clipsDuration, chunkStart + STREAM_WINDOW_SEC);
      if (chunkEnd <= chunkStart + 0.01) return null;
      const pcm = await mergeTimelineWindowToPCM(
        clips,
        chunkStart,
        chunkEnd - chunkStart,
        this.bufferCache,
        settings,
        32000,
        music,
        ctx,
        controller.signal,
      );
      if (sessionId !== this.playSessionId || controller.signal.aborted || pcm.length === 0) {
        return null;
      }
      const wavBlob = await encodeWavBlobAsync(pcm);
      if (sessionId !== this.playSessionId || controller.signal.aborted) {
        return null;
      }
      return {
        start: chunkStart,
        end: chunkEnd,
        url: URL.createObjectURL(wavBlob),
        cuts: pcm.cuts ?? [],
      };
    };

    const firstChunk = await renderChunk(startInClips);
    if (!firstChunk || sessionId !== this.playSessionId) {
      if (firstChunk) URL.revokeObjectURL(firstChunk.url);
      return;
    }

    const playChunk = async (
      chunk: StreamChunk,
      activeEl: HTMLAudioElement,
      standbyEl: HTMLAudioElement,
    ) => {
      if (sessionId !== this.playSessionId || controller.signal.aborted) {
        URL.revokeObjectURL(chunk.url);
        return;
      }

      const hasMore = chunk.end < clipsDuration - 0.05;
      this.streamHasNextChunk = hasMore;
      let nextChunkPromise: Promise<StreamChunk | null> | null = null;
      let preloadedNext: StreamChunk | null = null;

      if (hasMore) {
        // Wait 600ms after playback starts before pre-rendering the next 90s chunk so the
        // initial audio start & UI frames are 100% silky-smooth on iPhone!
        nextChunkPromise = new Promise<void>((r) => setTimeout(r, 600))
          .then(() => renderChunk(chunk.end))
          .then((res) => {
            if (sessionId !== this.playSessionId || controller.signal.aborted) {
              if (res) URL.revokeObjectURL(res.url);
              return null;
            }
            preloadedNext = res;
            // Preload into standby <audio> element ahead of time so handoff is 0ms gapless!
            if (res) {
              try {
                standbyEl.src = res.url;
                standbyEl.currentTime = 0;
                standbyEl.load();
              } catch {
                // ignore
              }
            }
            return res;
          })
          .catch(() => null);
      }

      this.playingCuts = chunk.cuts;
      const cleanupChunk = () => {
        URL.revokeObjectURL(chunk.url);
        if (preloadedNext) {
          URL.revokeObjectURL(preloadedNext.url);
          preloadedNext = null;
        }
      };

      await this.startAudioElement(
        activeEl,
        chunk.url,
        0,
        displayBaseOffset + chunk.start,
        displayBaseOffset + clipsDuration,
        sessionId,
        cleanupChunk,
        hasMore
          ? () => {
              URL.revokeObjectURL(chunk.url);
              if (sessionId !== this.playSessionId || !this.isPlayingFlag) {
                if (preloadedNext) {
                  URL.revokeObjectURL(preloadedNext.url);
                  preloadedNext = null;
                }
                return;
              }
              void (async () => {
                const next = preloadedNext ?? (nextChunkPromise ? await nextChunkPromise : null);
                preloadedNext = null;
                if (!next || sessionId !== this.playSessionId) {
                  if (next) URL.revokeObjectURL(next.url);
                  this.streamHasNextChunk = false;
                  this.stopInternal(true);
                  return;
                }
                try {
                  // Swap to the already-preloaded standby element for gapless continuation!
                  await playChunk(next, standbyEl, activeEl);
                } catch {
                  if (sessionId === this.playSessionId) {
                    this.streamHasNextChunk = false;
                    this.stopInternal(false);
                  }
                }
              })();
            }
          : undefined,
      );
    };

    await playChunk(firstChunk, primaryEl, spareEl);
  }

  private runActiveCleanup(): void {
    if (this.activeCleanup) {
      const fn = this.activeCleanup;
      this.activeCleanup = null;
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  private async startAudioElement(
    audioEl: HTMLAudioElement,
    srcUrl: string,
    seekInsideAudio: number,
    timelineBaseOffset: number,
    timelineEndTime: number,
    sessionId: number,
    onCleanup?: () => void,
    onCustomEnded?: () => void,
  ): Promise<void> {
    if (sessionId !== this.playSessionId) {
      onCleanup?.();
      return;
    }

    this.runActiveCleanup();
    audioEl.onended = null;
    audioEl.onerror = null;

    this.activeAudioEl = audioEl;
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

    const cleanup = () => {
      audioEl.removeEventListener('loadedmetadata', applySeek);
      onCleanup?.();
    };
    this.activeCleanup = cleanup;

    if (!needsNewSrc && audioEl.readyState >= 1) {
      applySeek();
    } else if (seekInsideAudio > 0.02) {
      audioEl.addEventListener('loadedmetadata', applySeek, { once: true });
    }

    this.playStartOffset = timelineBaseOffset;
    this.totalPlayDuration = timelineEndTime;

    audioEl.onended = () => {
      if (onCustomEnded) {
        this.activeCleanup = null;
        onCustomEnded();
        return;
      }
      this.runActiveCleanup();
      if (sessionId !== this.playSessionId || !this.isPlayingFlag) return;
      this.stopInternal(true);
    };

    audioEl.onerror = () => {
      this.runActiveCleanup();
      if (sessionId !== this.playSessionId) return;
      this.stopInternal(false);
    };

    try {
      // Call play() DIRECTLY without awaiting load() — mandatory for iOS Safari!
      await audioEl.play();
    } catch (err) {
      if (sessionId !== this.playSessionId) return;
      this.stopInternal(false);
      throw err;
    }

    if (sessionId !== this.playSessionId) return;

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
      const el = this.activeAudioEl ?? this.audioEl;
      if (!this.isPlayingFlag || !el) return;
      const currentPos = Math.min(
        this.totalPlayDuration,
        this.playStartOffset + toTimelineTime(el.currentTime || 0, this.playingCuts),
      );
      this.callbacks.onTimeUpdate?.(currentPos);
      if (el.ended && !this.streamHasNextChunk) {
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
    this.isLoadingPlayback = false;
    this.streamHasNextChunk = false;
    this.streamAbort?.abort();
    this.streamAbort = undefined;
    this.runActiveCleanup();
    for (const el of [this.audioEl, this.audioElSpare]) {
      if (!el) continue;
      el.onended = null;
      el.onerror = null;
      try {
        el.pause();
      } catch {
        // ignore
      }
    }
    this.activeAudioEl = null;
    this.callbacks.onStateChange?.(false);
    if (endedNaturally) {
      this.callbacks.onTimeUpdate?.(this.totalPlayDuration);
      this.callbacks.onEnded?.();
    }
  }

  public stop(): void {
    this.cancelPrewarm();
    this.playSessionId++;
    if (!this.isPlayingFlag && !this.audioEl) return;
    this.stopInternal(false);
  }

  public dispose(): void {
    this.prewarmToken++;
    this.stop();
    this.clearCache();
    if (this.audioEl) {
      this.audioEl.src = '';
      this.audioEl = null;
    }
    if (this.audioElSpare) {
      this.audioElSpare.src = '';
      this.audioElSpare = null;
    }
    this.activeAudioEl = null;
    if (this.decodeContext && this.decodeContext.state !== 'closed') {
      void this.decodeContext.close().catch(() => {});
    }
    this.decodeContext = null;
  }
}
