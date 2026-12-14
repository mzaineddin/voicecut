/**
 * Formats seconds as MM:SS.CC (e.g. 00:24.08) for the main display timer.
 */
export function formatTimeCentis(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe % 1) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/**
 * Formats seconds as MM:SS (e.g. 00:30) for targets & project lists.
 */
export function formatTimeShort(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.round(safe % 60);
  if (secs === 60) {
    return `${String(mins + 1).padStart(2, '0')}:00`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formats seconds compactly (e.g. "4,2 s" or "1:05 min").
 */
export function formatDurationGerman(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60) {
    return `${safe.toFixed(1).replace('.', ',')} s`;
  }
  return `${formatTimeShort(safe)} min`;
}

/**
 * Counts words and estimates speaking duration at ~145 words/min (~2.42 wps),
 * typical brisk TikTok/Reels voiceover pace.
 */
export function estimateSpeakingDuration(text: string, wordsPerMinute = 145): {
  words: number;
  seconds: number;
} {
  const trimmed = text.trim();
  if (!trimmed) return { words: 0, seconds: 0 };
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const seconds = Math.round((words / wordsPerMinute) * 60);
  return { words, seconds };
}

/**
 * Formats a timestamp in German locale (e.g. "04.12.2026, 09:30").
 */
export function formatDateGerman(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

/**
 * Generates a filesystem-safe export filename.
 */
export function sanitizeFilename(name: string, ext: string): string {
  const cleaned = name
    .trim()
    .replace(/ä/g, 'ae')
    .replace(/Ä/g, 'Ae')
    .replace(/ö/g, 'oe')
    .replace(/Ö/g, 'Oe')
    .replace(/ü/g, 'ue')
    .replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${cleaned || 'VoiceCut-Aufnahme'}.${ext}`;
}

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
