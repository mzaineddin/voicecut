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
} from 'lucide-react';
import type { AudioClip, BrowserCapabilities, ExportFormat, Project } from '../types';
import { mergeClipsToPCM, type PCMData } from '../audio/processor';
import {
  downloadAudioFile,
  encodeWavBlob,
  exportPCMToFormat,
  shareAudioFile,
  type ExportResult,
} from '../audio/exporter';
import { formatTimeCentis } from '../utils/format';

interface ExportSheetProps {
  project: Project;
  clips: AudioClip[];
  totalDuration: number;
  bufferCache: Map<string, AudioBuffer>;
  capabilities: BrowserCapabilities;
  onClose: () => void;
}

export const ExportSheet: React.FC<ExportSheetProps> = ({
  project,
  clips,
  totalDuration,
  bufferCache,
  capabilities,
  onClose,
}) => {
  const [format, setFormat] = useState<ExportFormat>('wav');
  const [isExporting, setIsExporting] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const cachedPcmRef = useRef<PCMData | null>(null);
  const lastResultRef = useRef<ExportResult | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const activeEnhancements: string[] = [];
  if (project.audioSettings.noiseReduction) activeEnhancements.push('Rauschunterdrückung');
  if (project.audioSettings.normalizeLoudness) activeEnhancements.push('Normalisierung');
  if (project.audioSettings.trimSilence) activeEnhancements.push('Stille entfernen');

  const getMergedPCM = async (): Promise<PCMData> => {
    if (cachedPcmRef.current) return cachedPcmRef.current;
    const pcm = await mergeClipsToPCM(clips, bufferCache, project.audioSettings);
    cachedPcmRef.current = pcm;
    setPreviewDuration(pcm.duration);
    return pcm;
  };

  const stopPreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
    }
    setIsPreviewPlaying(false);
  };

  const handleTogglePreview = async () => {
    if (isPreviewPlaying) {
      stopPreview();
      return;
    }
    setError(null);
    setIsPreviewLoading(true);
    try {
      if (!previewUrlRef.current) {
        const pcm = await getMergedPCM();
        const wavBlob = encodeWavBlob(pcm);
        previewUrlRef.current = URL.createObjectURL(wavBlob);
      }
      if (!previewAudioRef.current) {
        const audio = new Audio(previewUrlRef.current);
        audio.onended = () => setIsPreviewPlaying(false);
        audio.onerror = () => {
          setIsPreviewPlaying(false);
          setError('Vorschau konnte nicht abgespielt werden.');
        };
        previewAudioRef.current = audio;
      }
      previewAudioRef.current.currentTime = 0;
      await previewAudioRef.current.play();
      setIsPreviewPlaying(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vorschau fehlgeschlagen.');
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const buildExport = async (): Promise<ExportResult> => {
    if (lastResultRef.current && lastResultRef.current.format === format) {
      return lastResultRef.current;
    }
    const pcm = await getMergedPCM();
    const res = await exportPCMToFormat(pcm, project.name, format);
    lastResultRef.current = res;
    return res;
  };

  const handleShare = async () => {
    stopPreview();
    setError(null);
    setStatusMessage(null);
    setIsExporting(true);
    try {
      const result = await buildExport();
      const outcome = await shareAudioFile(result);
      if (outcome === 'shared') {
        setStatusMessage(`„${result.filename}“ erfolgreich geteilt.`);
      } else if (outcome === 'unsupported') {
        downloadAudioFile(result);
        setStatusMessage(`Teilen nicht unterstützt – „${result.filename}“ wurde direkt heruntergeladen.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export fehlgeschlagen.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownload = async () => {
    stopPreview();
    setError(null);
    setStatusMessage(null);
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

  const formatOptions: Array<{
    id: ExportFormat;
    label: string;
    subtitle: string;
    supported: boolean;
    badge?: string;
  }> = [
    {
      id: 'wav',
      label: 'WAV',
      subtitle: 'Verlustfreie Studioqualität · funktioniert auf jedem iPhone & in jeder Schnitt-App',
      supported: true,
      badge: 'Empfohlen',
    },
    {
      id: 'mp3',
      label: 'MP3',
      subtitle: 'Kompakte Dateigröße (192 kbps) · ideal zum schnellen Teilen',
      supported: true,
    },
    {
      id: 'm4a',
      label: 'M4A (AAC)',
      subtitle: capabilities.supportsM4AExport
        ? 'Apple-Audioformat (AAC) · kleine Datei, gute Qualität'
        : 'Von diesem Browser nicht nativ unterstützt – bitte WAV oder MP3 nutzen',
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
        className="animate-sheet-up safe-bottom w-full max-w-md rounded-t-3xl border-t p-5 sm:rounded-3xl sm:border"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="m-0 text-lg font-bold">Audio exportieren</h2>
            <p className="m-0 mt-0.5 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {clips.length} {clips.length === 1 ? 'Abschnitt' : 'Abschnitte'} ·{' '}
              {formatTimeCentis(shownDuration)} · ohne Pausen zusammengefügt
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

        {/* Active enhancements summary + Final Mix Preview button */}
        <div
          className="mb-3 flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold">Fertigen Mix vorhören</div>
            <div className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {activeEnhancements.length > 0 ? (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--clip-teal-border)' }}>
                  <Sparkles size={11} /> {activeEnhancements.join(' · ')}
                </span>
              ) : (
                'Exakt so klingt deine exportierte Audiodatei'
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
                disabled={!opt.supported || isExporting}
                onClick={() => {
                  setFormat(opt.id);
                  setError(null);
                  setStatusMessage(null);
                }}
                className="flex w-full items-start justify-between rounded-2xl border p-3 text-left transition-all disabled:opacity-45"
                style={{
                  backgroundColor: selected ? 'var(--bg-elevated)' : 'transparent',
                  borderColor: selected ? 'var(--accent-red)' : 'var(--border-subtle)',
                }}
              >
                <div className="pr-2">
                  <div className="flex items-center gap-2">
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
                backgroundColor: 'var(--cta-bg)',
                color: 'var(--cta-text)',
              }}
            >
              {isExporting ? <Loader2 size={18} className="animate-spin" /> : <Share2 size={18} />}
              <span>Teilen / In Dateien sichern</span>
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
            <span>Als {format.toUpperCase()}-Datei herunterladen</span>
          </button>
        </div>
      </div>
    </div>
  );
};
