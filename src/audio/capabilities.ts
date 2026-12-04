import type { BrowserCapabilities } from '../types';

const RECORDING_MIME_CANDIDATES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

/**
 * Dynamically detects the best supported recording MIME type via MediaRecorder.isTypeSupported.
 * Never assumes a codec without checking browser support first.
 */
export function detectBestRecordMimeType(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return '';
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const candidate of RECORDING_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore browser-specific errors on unsupported MIME queries
    }
  }
  return '';
}

export function detectCanShareFiles(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const testFile = new File(['test'], 'test.wav', { type: 'audio/wav' });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

export async function detectM4AExportSupport(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof AudioEncoder === 'undefined') {
    return false;
  }
  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: 44100,
      numberOfChannels: 1,
      bitrate: 128000,
    });
    return Boolean(support.supported);
  } catch {
    return false;
  }
}

export async function detectMP4VideoExportSupport(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined'
  ) {
    return false;
  }
  try {
    const [audioSup, videoSup] = await Promise.all([
      AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: 44100,
        numberOfChannels: 1,
        bitrate: 128000,
      }),
      VideoEncoder.isConfigSupported({
        codec: 'avc1.42001f',
        width: 720,
        height: 1280,
        bitrate: 250000,
        framerate: 2,
      }),
    ]);
    return Boolean(audioSup.supported && videoSup.supported);
  } catch {
    return false;
  }
}

export function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export async function detectBrowserCapabilities(): Promise<BrowserCapabilities> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua);

  const [supportsM4AExport, supportsMP4VideoExport] = await Promise.all([
    detectM4AExportSupport(),
    detectMP4VideoExportSupport(),
  ]);

  return {
    hasMediaDevices: Boolean(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia),
    hasMediaRecorder: typeof MediaRecorder !== 'undefined',
    hasWebAudio: Boolean(getAudioContextConstructor()),
    preferredRecordMimeType: detectBestRecordMimeType(),
    canShareFiles: detectCanShareFiles(),
    supportsM4AExport,
    supportsMP4VideoExport,
    isIOS,
    isSafari,
  };
}
