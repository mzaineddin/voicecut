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
