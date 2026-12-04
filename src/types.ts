export type ThemeMode = 'dark' | 'light';

export type VoicePreset = 'original' | 'studio' | 'deep' | 'soft';

export const VOICE_PRESET_INFO: Record<
  VoicePreset,
  { label: string; shortLabel: string; description: string }
> = {
  original: {
    label: 'Original',
    shortLabel: 'Original',
    description: 'Unveränderte Naturstimme direkt vom Mikrofon.',
  },
  studio: {
    label: 'Studio / Podcast',
    shortLabel: 'Studio',
    description: 'Satt, klar und präsent – wie ein Profi-Mikrofon für TikTok & Reels.',
  },
  deep: {
    label: 'Tiefer & Warm',
    shortLabel: 'Tiefer & Warm',
    description: 'Mehr natürliche Brusttiefe und Wärme, weniger schrille Höhen – kein Roboter-Effekt.',
  },
  soft: {
    label: 'Weich & Sanft',
    shortLabel: 'Weich & Sanft',
    description: 'Samtweiche Höhen, sanfte S-Laute – ruhig und angenehm wie Entspannungs-Audio.',
  },
};

export interface AudioEnhancementSettings {
  noiseReduction: boolean;
  normalizeLoudness: boolean;
  trimSilence: boolean;
  showMicLevel: boolean;
  voicePreset: VoicePreset;
}

export const DEFAULT_AUDIO_SETTINGS: AudioEnhancementSettings = {
  noiseReduction: false,
  normalizeLoudness: false,
  trimSilence: false,
  showMicLevel: false,
  voicePreset: 'original',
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

export type ExportFormat = 'wav' | 'mp3' | 'm4a';

export interface BrowserCapabilities {
  hasMediaDevices: boolean;
  hasMediaRecorder: boolean;
  hasWebAudio: boolean;
  preferredRecordMimeType: string;
  canShareFiles: boolean;
  supportsM4AExport: boolean;
  isIOS: boolean;
  isSafari: boolean;
}

export function getClipEffectiveDuration(clip: Pick<AudioClip, 'duration' | 'trimStart' | 'trimEnd'>): number {
  const start = Math.max(0, Math.min(clip.trimStart, clip.duration));
  const end = Math.max(start, Math.min(clip.trimEnd, clip.duration));
  return Math.max(0, end - start);
}
