export type ThemeMode = 'dark' | 'light';

export type VoicePreset = 'original' | 'studio' | 'deep' | 'soft' | 'bright';

export const VOICE_PRESET_INFO: Record<
  VoicePreset,
  { label: string; shortLabel: string; description: string }
> = {
  original: {
    label: 'Original',
    shortLabel: 'Original',
    description: '100 % unveränderte Naturstimme direkt vom Mikrofon.',
  },
  studio: {
    label: 'Studio Pro',
    shortLabel: 'Studio Pro',
    description: 'Druckvoll, warm & glasklar – wie ein Profi-Podcast-Mikrofon.',
  },
  deep: {
    label: 'Tiefer & Kino',
    shortLabel: 'Tiefer & Kino',
    description: 'Echte tiefe Brustwärme per Sub-Bass-Exciter – natürlich, 0 % künstlich.',
  },
  soft: {
    label: 'Weich & Samt',
    shortLabel: 'Weich & Samt',
    description: 'Samtweiche Höhen, sanfte S-Laute – warm, ruhig & entspannend.',
  },
  bright: {
    label: 'Klar & Hell',
    shortLabel: 'Klar & Hell',
    description: 'Leichtere, frischere & strahlendere Stimmfarbe – ganz ohne Roboter-Effekt.',
  },
};

export interface AudioEnhancementSettings {
  noiseReduction: boolean;
  normalizeLoudness: boolean;
  trimSilence: boolean;
  showMicLevel: boolean;
  voicePreset: VoicePreset;
  /** Manual warmth/depth boost (-100 lighter .. 0 neutral .. +100 deeper/warmer) */
  warmth: number;
  /** Manual softness/clarity (-100 softer/velvet .. 0 neutral .. +100 crisper/brighter) */
  clarity: number;
  /** Voice volume multiplier (0.5 .. 2.0, default 1.0) */
  voiceVolume: number;
  /** CapCut-style warm studio echo / room depth (0 .. 100, default 0) */
  echo: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioEnhancementSettings = {
  noiseReduction: false,
  normalizeLoudness: false,
  trimSilence: false,
  showMicLevel: false,
  voicePreset: 'original',
  warmth: 0,
  clarity: 0,
  voiceVolume: 1.0,
  echo: 0,
};

export interface AudioClip {
  id: string;
  projectId: string;
  blob: Blob;
  mimeType: string;
  /** Full raw decoded duration in seconds */
  duration: number;
  /** Trim start in seconds (>= 0) */
  trimStart: number;
  /** Trim end in seconds (<= duration) */
  trimEnd: number;
  /** Normalized amplitude peaks (0..1) across the full raw clip */
  peaks: number[];
  createdAt: number;
  /** Optional label (e.g. imported filename) */
  label?: string;
  /** Optional intentional silent pause in seconds BEFORE this clip on the timeline (CapCut-style gap) */
  gapBefore?: number;
}

export interface BackgroundMusic {
  id: string;
  projectId: string;
  name: string;
  blob: Blob;
  mimeType: string;
  duration: number;
  /** Volume 0..1 (default 0.22 so voice stays clear on top) */
  volume: number;
  /** Automatically lowers music gently while speaking */
  ducking: boolean;
  /** Smooth 1.5s fade-out at end of voiceover */
  fadeOut: boolean;
  /** Start offset inside the music track in seconds */
  startOffset: number;
  peaks: number[];
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Ordered list of clip IDs */
  clipIds: string[];
  /** Cached effective total duration in seconds */
  totalDuration: number;
  script: string;
  /** Target duration in seconds (e.g. 15, 20, 30, 45, 60) or null */
  targetDuration: number | null;
  teleprompterVisible: boolean;
  teleprompterFontSize: number;
  teleprompterAutoScroll: boolean;
  teleprompterSpeed: number; // px per second
  audioSettings: AudioEnhancementSettings;
}

export type ExportFormat = 'mp3' | 'wav' | 'mp4' | 'm4a';

export interface BrowserCapabilities {
  hasMediaDevices: boolean;
  hasMediaRecorder: boolean;
  hasWebAudio: boolean;
  preferredRecordMimeType: string;
  canShareFiles: boolean;
  supportsM4AExport: boolean;
  supportsMP4VideoExport: boolean;
  isIOS: boolean;
  isSafari: boolean;
}

export function getClipEffectiveDuration(
  clip: Pick<AudioClip, 'duration' | 'trimStart' | 'trimEnd'>,
): number {
  const start = Math.max(0, Math.min(clip.trimStart, clip.duration));
  const end = Math.max(start, Math.min(clip.trimEnd, clip.duration));
  return Math.max(0, end - start);
}

export function getClipGapBefore(clip: Pick<AudioClip, 'gapBefore'>): number {
  const raw = clip.gapBefore ?? 0;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function getClipTimelineSpan(
  clip: Pick<AudioClip, 'duration' | 'trimStart' | 'trimEnd' | 'gapBefore'>,
): number {
  return getClipGapBefore(clip) + getClipEffectiveDuration(clip);
}

export function normalizeVoicePreset(raw: unknown): VoicePreset {
  if (raw === 'studio' || raw === 'deep' || raw === 'soft' || raw === 'bright' || raw === 'original') {
    return raw;
  }
  // Backward compatibility for older saved projects
  if (raw === 'male') return 'deep';
  if (raw === 'female') return 'bright';
  return 'original';
}
