/**
 * Screen Wake Lock helper (supported in iOS Safari 16.4+ and modern Chromium).
 * Keeps the iPhone screen awake while recording or reading the teleprompter.
 */
interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export class ScreenWakeLock {
  private sentinel: WakeLockSentinelLike | null = null;

  public async acquire(): Promise<void> {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as unknown as NavigatorWithWakeLock;
    if (!nav.wakeLock?.request) return;
    if (this.sentinel && !this.sentinel.released) return;

    try {
      this.sentinel = await nav.wakeLock.request('screen');
    } catch {
      // Silently ignore when battery saver / permissions block Wake Lock
    }
  }

  public async release(): Promise<void> {
    if (!this.sentinel) return;
    const current = this.sentinel;
    this.sentinel = null;
    try {
      if (!current.released) {
        await current.release();
      }
    } catch {
      // ignore
    }
  }
}

export function triggerHaptic(pattern: number | number[] = 12): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore on iOS / unsupported browsers
  }
}

interface NavigatorWithAudioSession {
  audioSession?: {
    type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
  };
}

/**
 * Sets iOS 17+ Safari Audio Session type:
 * - 'playback' routes sound to the LOUD bottom iPhone speaker and ignores the side Silent Switch!
 * - 'play-and-record' enables microphone capture during recording.
 */
export function setIOSAudioSession(mode: 'auto' | 'playback' | 'play-and-record'): void {
  try {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as unknown as NavigatorWithAudioSession;
    if (nav.audioSession) {
      nav.audioSession.type = mode;
    }
  } catch {
    // Unsupported browser / older iOS
  }
}

// Tiny 1-sample silent WAV data URI used to unlock iOS loudspeaker media routing on tap
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let iosUnlockAudioEl: HTMLAudioElement | null = null;

/**
 * Unlocks iOS media playback route (bypasses side Silent Switch & earpiece mode on iOS Safari < 17).
 * Must be called synchronously inside a user tap handler!
 */
export function unlockIOSMediaPlayback(): void {
  setIOSAudioSession('playback');
  try {
    if (typeof Audio === 'undefined') return;
    if (!iosUnlockAudioEl) {
      iosUnlockAudioEl = new Audio(SILENT_WAV_DATA_URI);
      iosUnlockAudioEl.setAttribute('playsinline', 'true');
      iosUnlockAudioEl.volume = 0.01;
    }
    const p = iosUnlockAudioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // ignore
  }
}
