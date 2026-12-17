export type ThemeMode = 'dark' | 'light';

export type VoicePreset =
  | 'original'
  | 'studio'
  | 'deep'
  | 'ultrabass'
  | 'cinematic'
  | 'soft'
  | 'bright';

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
    description: 'Satt, warm & tief – perfekte Erzählerstimme ohne Roboter-Effekt.',
  },
  ultrabass: {
    label: 'Ultra Bass',
    shortLabel: 'Ultra Bass',
    description: 'Krass tiefe CapCut-/Trailer-Stimme mit echtem Sub-Oktav-Bass.',
  },
  cinematic: {
    label: 'Kino Hall',
    shortLabel: 'Kino Hall',
    description: 'Tiefe Stimme + epischer Raumhall direkt integriert – ideal für Edits & Hooks.',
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
  aiNoiseReduction: boolean;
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
  /** Independent SoundTouch voice pitch shift in semitones (-6 .. +6, default 0) */
  pitch?: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioEnhancementSettings = {
  noiseReduction: false,
  aiNoiseReduction: false,
  normalizeLoudness: false,
  trimSilence: false,
  showMicLevel: false,
  voicePreset: 'original',
  warmth: 0,
  clarity: 0,
  voiceVolume: 1.0,
  echo: 0,
  pitch: 0,
};

export interface ClipAudioEffects {
  /** Per-clip volume multiplier (0.2 .. 2.5, default 1.0) */
  volume?: number;
  /** Per-clip echo/reverb override (0 .. 100, undefined = inherit project echo) */
  echo?: number;
  /** Per-clip voice preset override (undefined = inherit project voicePreset) */
  voicePreset?: VoicePreset;
  /** Per-clip pitch-preserving tempo multiplier (0.75 .. 1.35, default 1.0 via SoundTouch) */
  speed?: number;
  /** Per-clip independent pitch shift in semitones (-6 .. +6, undefined = inherit project pitch) */
  pitch?: number;
  /** Smooth fade-in duration in seconds (0 .. 1.5, default 0) */
  fadeIn?: number;
  /** Smooth fade-out duration in seconds (0 .. 1.5, default 0) */
  fadeOut?: number;
}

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
  /** Optional per-clip CapCut-style audio overrides (volume, echo, preset, speed, fades) */
  effects?: ClipAudioEffects;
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

export interface Folder {
  id: string;
  name: string;
  createdAt: number;
}

export interface TimelineBookmark {
  id: string;
  /** Timeline position in seconds */
  time: number;
  label?: string;
  createdAt: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Optional folder ID (null/undefined = Ohne Ordner) */
  folderId?: string | null;
  /** Starred favorite moments / points on the timeline */
  bookmarks?: TimelineBookmark[];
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

export function getClipSpeed(clip: Pick<AudioClip, 'effects'>): number {
  const s = clip.effects?.speed ?? 1.0;
  return Number.isFinite(s) ? Math.max(0.75, Math.min(1.35, s)) : 1.0;
}

export function hasCustomClipEffects(clip: Pick<AudioClip, 'effects'>): boolean {
  const fx = clip.effects;
  if (!fx) return false;
  return (
    (fx.volume !== undefined && Math.abs(fx.volume - 1) >= 0.02) ||
    fx.echo !== undefined ||
    fx.voicePreset !== undefined ||
    (fx.speed !== undefined && Math.abs(fx.speed - 1) >= 0.02) ||
    (fx.pitch !== undefined && Math.abs(fx.pitch) >= 0.1) ||
    (fx.fadeIn !== undefined && fx.fadeIn >= 0.05) ||
    (fx.fadeOut !== undefined && fx.fadeOut >= 0.05)
  );
}

export function getClipEffectiveDuration(
  clip: Pick<AudioClip, 'duration' | 'trimStart' | 'trimEnd' | 'effects'>,
): number {
  const start = Math.max(0, Math.min(clip.trimStart, clip.duration));
  const end = Math.max(start, Math.min(clip.trimEnd, clip.duration));
  const rawDur = Math.max(0, end - start);
  return rawDur / getClipSpeed(clip);
}

export function getClipGapBefore(clip: Pick<AudioClip, 'gapBefore'>): number {
  const raw = clip.gapBefore ?? 0;
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function getClipTimelineSpan(
  clip: Pick<AudioClip, 'duration' | 'trimStart' | 'trimEnd' | 'gapBefore' | 'effects'>,
): number {
  return getClipGapBefore(clip) + getClipEffectiveDuration(clip);
}

export function normalizeVoicePreset(raw: unknown): VoicePreset {
  if (
    raw === 'studio' ||
    raw === 'deep' ||
    raw === 'ultrabass' ||
    raw === 'cinematic' ||
    raw === 'soft' ||
    raw === 'bright' ||
    raw === 'original'
  ) {
    return raw;
  }
  // Backward compatibility for older saved projects
  if (raw === 'male') return 'deep';
  if (raw === 'female') return 'bright';
  return 'original';
}
