import React, { useState } from 'react';
import { Download, Share2, X, CheckCircle2, Loader2, Sparkles, AlertCircle } from 'lucide-react';
import type { AudioClip, BrowserCapabilities, ExportFormat, Project } from '../types';
import { mergeClipsToPCM } from '../audio/processor';
import {
  downloadAudioFile,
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
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ExportResult | null>(null);

  const activeEnhancements: string[] = [];
  if (project.audioSettings.noiseReduction) activeEnhancements.push('Rauschunterdrückung');
  if (project.audioSettings.normalizeLoudness) activeEnhancements.push('Normalisierung');
  if (project.audioSettings.trimSilence) activeEnhancements.push('Stille entfernen');

  const buildExport = async (): Promise<ExportResult> => {
    if (lastResult && lastResult.format === format) {
      return lastResult;
    }
    const pcm = await mergeClipsToPCM(clips, bufferCache, project.audioSettings);
    const res = await exportPCMToFormat(pcm, project.name, format);
    setLastResult(res);
    return res;
  };

  const handleShare = async () => {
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
              {formatTimeCentis(totalDuration)} · ohne Pausen zusammengefügt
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

        {/* Active enhancements summary */}
        {activeEnhancements.length > 0 && (
          <div
            className="mb-3 flex items-center gap-2 rounded-xl px-3 py-2 text-xs"
            style={{
              backgroundColor: 'rgba(31, 122, 112, 0.16)',
              color: 'var(--clip-teal-border)',
            }}
          >
            <Sparkles size={14} className="shrink-0" />
            <span>Aktiv: {activeEnhancements.join(' · ')}</span>
          </div>
        )}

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
