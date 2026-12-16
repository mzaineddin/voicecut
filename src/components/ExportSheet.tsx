import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Share2,
  X,
  CheckCircle2,
  Loader2,
  Sparkles,
  AlertCircle,
  Play,
  Square,
  Music,
  Film,
  Mic,
} from 'lucide-react';
import {
  VOICE_PRESET_INFO,
  type AudioClip,
  type BackgroundMusic,
  type BrowserCapabilities,
  type ExportFormat,
  type Project,
} from '../types';
import { mergeClipsToPCM, mergeTimelineWindowToPCM } from '../audio/render';
import type { PCMData } from '../audio/processor';
import {
  downloadAudioFile,
  encodeWavBlob,
  exportLongTimelineStreaming,
  exportPCMToFormat,
  shareAudioFile,
  type ExportResult,
} from '../audio/exporter';
import { setIOSAudioSession } from '../utils/device';
import { deriveTitleFromScript, formatTimeCentis, sanitizeFilename } from '../utils/format';

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface ExportSheetProps {
  project: Project;
  clips: AudioClip[];
  music: BackgroundMusic | null;
  totalDuration: number;
  bufferCache: Map<string, AudioBuffer>;
  capabilities: BrowserCapabilities;
  defaultFormat?: ExportFormat;
  onRenameProject: (newName: string) => void;
  onClose: () => void;
}

export const ExportSheet: React.FC<ExportSheetProps> = ({
  project,
  clips,
  music,
  totalDuration,
  bufferCache,
  capabilities,
  defaultFormat = 'mp3',
  onRenameProject,
  onClose,
}) => {
  const initialFormat: ExportFormat =
    defaultFormat === 'mp4' && !capabilities.supportsMP4VideoExport
      ? 'mp3'
      : defaultFormat === 'm4a' && !capabilities.supportsM4AExport
        ? 'mp3'
        : defaultFormat;
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [exportTitle, setExportTitle] = useState(project.name);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [readyToShareRetry, setReadyToShareRetry] = useState(false);
  const [isDictatingTitle, setIsDictatingTitle] = useState(false);
  const [dictateLang, setDictateLang] = useState<'ar-SA' | 'de-DE'>(() =>
    /[\u0600-\u06FF]/.test(project.script || project.name) ? 'ar-SA' : 'de-DE',
  );
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const canDictateTitle = Boolean(getSpeechRecognitionCtor());

  const cachedPcmRef = useRef<PCMData | null>(null);
  const lastResultRef = useRef<ExportResult | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const stopPreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.onended = null;
      previewAudioRef.current.onerror = null;
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setIsPreviewPlaying(false);
  };

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      stopPreview();
      if (previewAudioRef.current) {
        previewAudioRef.current.src = '';
        previewAudioRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const activeEnhancements: string[] = [];
  if (project.audioSettings.voicePreset && project.audioSettings.voicePreset !== 'original') {
    activeEnhancements.push(VOICE_PRESET_INFO[project.audioSettings.voicePreset].shortLabel);
  }
  if (project.audioSettings.aiNoiseReduction) activeEnhancements.push('KI-Filter');
  if (project.audioSettings.noiseReduction) activeEnhancements.push('Rauschfilter');
  if ((project.audioSettings.echo ?? 0) >= 4) {
    activeEnhancements.push(`Echo ${Math.round(project.audioSettings.echo)}%`);
  }
  if (Math.abs(project.audioSettings.pitch ?? 0) >= 0.1) {
    const p = project.audioSettings.pitch ?? 0;
    activeEnhancements.push(`Tonhöhe ${p > 0 ? `+${p}` : p}`);
  }
  if (project.audioSettings.normalizeLoudness) activeEnhancements.push('Normalisierung');
  if (project.audioSettings.trimSilence) activeEnhancements.push('Stille weg');
  if (music && music.volume > 0.001) {
    activeEnhancements.push(`Musik ${Math.round(music.volume * 100)}%`);
  }

  const getMergedPCM = async (): Promise<PCMData> => {
    if (cachedPcmRef.current) return cachedPcmRef.current;
    const pcm = await mergeClipsToPCM(clips, bufferCache, project.audioSettings, 44100, music);
    cachedPcmRef.current = pcm;
    setPreviewDuration(pcm.duration);
    return pcm;
  };

  const handleTogglePreview = async () => {
    if (isPreviewPlaying) {
      stopPreview();
      return;
    }
    setError(null);
    setIsPreviewLoading(true);

    try {
      setIOSAudioSession('playback');
      if (!previewAudioRef.current) {
        const el = new Audio();
        el.setAttribute('playsinline', 'true');
        previewAudioRef.current = el;
        // Bless element synchronously within user tap before async PCM merge on iOS Safari
        if (!previewUrlRef.current) {
          try {
            el.src =
              'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
            el.volume = 0.01;
            const p = el.play();
            if (p && typeof p.then === 'function') {
              p.then(() => {
                if (el.src.startsWith('data:')) el.pause();
              }).catch(() => {});
            }
          } catch {
            // ignore
          }
        }
      }

      const pcm =
        totalDuration > 75
          ? await mergeTimelineWindowToPCM(clips, 0, 30, bufferCache, project.audioSettings, 32000, music)
          : await getMergedPCM();
      if (pcm.length === 0) throw new Error('Keine Audiodaten vorhanden.');

      if (!previewUrlRef.current) {
        const wavBlob = encodeWavBlob(pcm);
        previewUrlRef.current = URL.createObjectURL(wavBlob);
      }

      const audio = previewAudioRef.current;
      audio.src = previewUrlRef.current;
      audio.volume = 1.0;
      audio.muted = false;
      audio.onended = () => setIsPreviewPlaying(false);
      audio.onerror = () => {
        setIsPreviewPlaying(false);
        setError('Vorschau konnte nicht abgespielt werden.');
      };
      await audio.play();
      setIsPreviewPlaying(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vorschau fehlgeschlagen.');
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const effectiveName = exportTitle.trim() || project.name;
  const targetFilename = sanitizeFilename(effectiveName, format);

  const buildExport = async (): Promise<ExportResult> => {
    if (
      lastResultRef.current &&
      lastResultRef.current.format === format &&
      lastResultRef.current.filename === targetFilename
    ) {
      return lastResultRef.current;
    }
    if (effectiveName !== project.name) {
      onRenameProject(effectiveName);
    }
    setExportProgress(null);
    let res: ExportResult;
    if (totalDuration > 180 && (format === 'mp3' || format === 'wav')) {
      res = await exportLongTimelineStreaming(
        clips,
        bufferCache,
        project.audioSettings,
        music,
        effectiveName,
        format,
        (pct) => setExportProgress(pct),
      );
    } else {
      const pcm = await getMergedPCM();
      res = await exportPCMToFormat(pcm, effectiveName, format, (pct) => {
        setExportProgress(pct);
      });
      if (pcm.duration > 600) {
        cachedPcmRef.current = null;
      }
    }
    lastResultRef.current = res;
    return res;
  };

  const handleShare = async () => {
    stopPreview();
    setError(null);
    setStatusMessage(null);
    setReadyToShareRetry(false);
    setIsExporting(true);
    try {
      const result = await buildExport();
      const outcome = await shareAudioFile(result);
      if (outcome === 'shared') {
        setStatusMessage(`„${result.filename}“ erfolgreich geteilt.`);
      } else if (outcome === 'unsupported') {
        downloadAudioFile(result);
        setStatusMessage(
          `Teilen nicht unterstützt – „${result.filename}“ wurde direkt heruntergeladen.`,
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError' && lastResultRef.current) {
        setReadyToShareRetry(true);
        setStatusMessage(
          'Datei ist fertig kodiert – tippe jetzt noch einmal auf „Teilen / In Dateien sichern“.',
        );
      } else {
        setError(err instanceof Error ? err.message : 'Export fehlgeschlagen.');
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownload = async () => {
    stopPreview();
    setError(null);
    setStatusMessage(null);
    setReadyToShareRetry(false);
    setIsExporting(true);
    try {
      const result = await buildExport();
      downloadAudioFile(result);
      setStatusMessage(`„${result.filename}“ wurde gespeichert.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export fehlgeschlagen.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleToggleDictateTitle = () => {
    if (isDictatingTitle) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsDictatingTitle(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    stopPreview();
    setError(null);
    try {
      const rec = new Ctor();
      rec.lang = dictateLang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
        const derived = deriveTitleFromScript(transcript, 5, 42);
        if (derived) {
          setExportTitle(derived);
          setReadyToShareRetry(false);
        }
      };
      rec.onerror = () => setIsDictatingTitle(false);
      rec.onend = () => setIsDictatingTitle(false);
      recognitionRef.current = rec;
      setIsDictatingTitle(true);
      rec.start();
    } catch {
      setIsDictatingTitle(false);
    }
  };

  const formatOptions: Array<{
    id: ExportFormat;
    label: string;
    subtitle: string;
    supported: boolean;
    badge?: string;
    isVideo?: boolean;
  }> = [
    {
      id: 'mp3',
      label: 'MP3 Audio',
      subtitle: 'Studio-Qualität (256 kbps) inkl. Stimm-Klang & Musik · ideal für CapCut, Reels & Teilen',
      supported: true,
      badge: 'Standard',
    },
    {
      id: 'wav',
      label: 'WAV Audio',
      subtitle: 'Verlustfreie Studioqualität · funktioniert auf jedem Gerät & in jedem Schnittprogramm',
      supported: true,
    },
    {
      id: 'mp4',
      label: 'MP4 Video (Schwarzes Bild)',
      subtitle: capabilities.supportsMP4VideoExport
        ? '9:16 Hochformat mit schwarzem Hintergrund + dein fertiges Audio · direkt für TikTok/Fotos'
        : 'Von diesem Browser nicht nativ unterstützt (WebCodecs fehlt) – bitte MP3 oder WAV nutzen',
      supported: capabilities.supportsMP4VideoExport,
      isVideo: true,
    },
    {
      id: 'm4a',
      label: 'M4A Audio (AAC)',
      subtitle: capabilities.supportsM4AExport
        ? 'Apple-Audioformat (AAC) · sehr kleine Datei, gute Qualität'
        : 'Von diesem Browser nicht nativ unterstützt – bitte MP3 oder WAV nutzen',
      supported: capabilities.supportsM4AExport,
    },
  ];

  const shownDuration = previewDuration ?? totalDuration;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Audio exportieren"
        className="animate-sheet-up safe-bottom max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t p-5 sm:rounded-3xl sm:border"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="m-0 text-lg font-bold">Exportieren</h2>
            <p className="m-0 mt-0.5 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {clips.length} {clips.length === 1 ? 'Abschnitt' : 'Abschnitte'} ·{' '}
              {formatTimeCentis(shownDuration)}
              {music ? ' · inkl. Musik' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Export schließen"
            className="flex h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Editable Filename + Optional AR/DE Voice-Title Dictation */}
        <div className="mb-3">
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="export-filename-input"
              className="block text-[11px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Dateiname
            </label>
            {canDictateTitle && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isExporting || isDictatingTitle}
                  onClick={() => setDictateLang((l) => (l === 'ar-SA' ? 'de-DE' : 'ar-SA'))}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                  title="Sprache für Titel-Diktat wechseln (Arabisch / Deutsch)"
                >
                  {dictateLang === 'ar-SA' ? 'AR' : 'DE'}
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleToggleDictateTitle}
                  aria-label="Titel kurz einsprechen"
                  className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: isDictatingTitle ? 'var(--accent-red)' : 'var(--bg-elevated)',
                    color: isDictatingTitle ? '#ffffff' : 'var(--text-primary)',
                  }}
                >
                  <Mic size={11} />
                  <span>{isDictatingTitle ? 'Hört zu …' : 'Einsprechen'}</span>
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              id="export-filename-input"
              type="text"
              dir="auto"
              value={exportTitle}
              disabled={isExporting}
              onChange={(e) => {
                setExportTitle(e.target.value);
                setReadyToShareRetry(false);
              }}
              placeholder="VoiceCut-Aufnahme"
              className="h-10 flex-1 rounded-xl border px-3 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <span
              className="rounded-xl px-2.5 py-2 text-xs font-semibold uppercase"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
              }}
            >
              .{format}
            </span>
          </div>
        </div>

        {/* Final Mix Preview */}
        <div
          className="mb-3 flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold">
              {totalDuration > 75 ? 'Hörprobe vorhören (erste 30 Sek.)' : 'Fertigen Mix vorhören'}
            </div>
            <div className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {activeEnhancements.length > 0 ? (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--clip-teal-border)' }}>
                  {music ? <Music size={11} /> : <Sparkles size={11} />}
                  {activeEnhancements.join(' · ')}
                </span>
              ) : (
                'Exakt so klingt deine exportierte Datei'
              )}
            </div>
          </div>

          <button
            type="button"
            data-testid="export-preview-btn"
            disabled={isPreviewLoading || isExporting || clips.length === 0}
            onClick={() => void handleTogglePreview()}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white transition-opacity disabled:opacity-50"
            style={{
              backgroundColor: isPreviewPlaying ? 'var(--accent-red)' : 'var(--clip-teal)',
            }}
          >
            {isPreviewLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : isPreviewPlaying ? (
              <Square size={13} fill="currentColor" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>{isPreviewPlaying ? 'Stopp' : 'Anhören'}</span>
          </button>
        </div>

        {/* Format Picker */}
        <div className="mb-4 space-y-2">
          {formatOptions.map((opt) => {
            const selected = format === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`export-format-${opt.id}`}
                disabled={!opt.supported || isExporting}
                onClick={() => {
                  setFormat(opt.id);
                  setError(null);
                  setStatusMessage(null);
                  setReadyToShareRetry(false);
                }}
                className="flex w-full items-start justify-between rounded-2xl border p-3 text-left transition-all disabled:opacity-45"
                style={{
                  backgroundColor: selected ? 'var(--bg-elevated)' : 'transparent',
                  borderColor: selected ? 'var(--accent-red)' : 'var(--border-subtle)',
                }}
              >
                <div className="pr-2">
                  <div className="flex items-center gap-1.5">
                    {opt.isVideo && <Film size={14} style={{ color: 'var(--accent-red)' }} />}
                    <span className="text-sm font-semibold">{opt.label}</span>
                    {opt.badge && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'rgba(31, 122, 112, 0.22)',
                          color: 'var(--clip-teal-border)',
                        }}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  <p className="m-0 mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {opt.subtitle}
                  </p>
                </div>
                <span
                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
                  style={{
                    borderColor: selected ? 'var(--accent-red)' : 'var(--border-strong)',
                  }}
                >
                  {selected && (
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: 'var(--accent-red)' }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Feedback banners */}
        {error && (
          <div
            className="mb-3 flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs"
            style={{ backgroundColor: 'rgba(240, 50, 75, 0.14)', color: 'var(--accent-red)' }}
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {statusMessage && (
          <div
            data-testid="export-success"
            className="mb-3 flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs"
            style={{ backgroundColor: 'rgba(31, 122, 112, 0.18)', color: 'var(--clip-teal-border)' }}
          >
            <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="space-y-2.5">
          {capabilities.canShareFiles && (
            <button
              type="button"
              disabled={isExporting || clips.length === 0}
              onClick={() => void handleShare()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-opacity disabled:opacity-50"
              style={{
                backgroundColor: readyToShareRetry ? 'var(--accent-red)' : 'var(--cta-bg)',
                color: readyToShareRetry ? '#ffffff' : 'var(--cta-text)',
              }}
            >
              {isExporting ? <Loader2 size={18} className="animate-spin" /> : <Share2 size={18} />}
              <span>
                {isExporting && exportProgress !== null
                  ? `Wird kodiert … ${exportProgress} %`
                  : readyToShareRetry
                    ? 'Jetzt teilen (Datei bereit)'
                    : 'Teilen / In Dateien sichern'}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="export-download-btn"
            disabled={isExporting || clips.length === 0}
            onClick={() => void handleDownload()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-sm font-semibold transition-opacity disabled:opacity-50"
            style={{
              backgroundColor: capabilities.canShareFiles ? 'var(--bg-elevated)' : 'var(--cta-bg)',
              color: capabilities.canShareFiles ? 'var(--text-primary)' : 'var(--cta-text)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {isExporting ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />}
            <span>
              {isExporting && exportProgress !== null
                ? `${format.toUpperCase()} wird kodiert … ${exportProgress} %`
                : `Als ${format.toUpperCase()}-Datei herunterladen`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
