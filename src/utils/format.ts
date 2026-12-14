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

/**
 * Checks whether a project still has an untouched default auto-generated name.
 */
export function isDefaultProjectName(name: string): boolean {
  const trimmed = name.trim();
  return (
    !trimmed ||
    trimmed === 'Mein erstes Voiceover' ||
    trimmed === 'Neues Voiceover' ||
    /^Voiceover\s+\d+$/i.test(trimmed)
  );
}

/**
 * Derives a clean, short project/audio title from the first 4-5 words of a script
 * or spoken transcript (supports Arabic, German, English & mixed Unicode scripts).
 */
export function deriveTitleFromScript(text: string, maxWords = 5, maxChars = 42): string | null {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  const words = firstLine
    .replace(/[^\p{L}\p{N}\s'-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;

  let result = '';
  for (let i = 0; i < Math.min(maxWords, words.length); i++) {
    const candidate = result ? `${result} ${words[i]}` : words[i];
    if (candidate.length > maxChars && result.length > 0) break;
    result = candidate;
  }
  const finalTitle = result.slice(0, maxChars).trim();
  return finalTitle.length > 0 ? finalTitle : null;
}
