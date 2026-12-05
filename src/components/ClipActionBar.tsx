import React, { useState } from 'react';
import {
  Play,
  Square,
  Scissors,
  Mic,
  ArrowLeft,
  ArrowRight,
  Trash2,
  X,
  RotateCcw,
} from 'lucide-react';
import { getClipEffectiveDuration, getClipGapBefore, type AudioClip } from '../types';
import { formatDurationGerman } from '../utils/format';

interface ClipActionBarProps {
  clip: AudioClip;
  clipIndex: number;
  totalClips: number;
  isPlaying: boolean;
  isReplacingArmed: boolean;
  onPlaySolo: () => void;
  onStopPlay: () => void;
  onToggleReplace: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onUpdateTrim: (trimStart: number, trimEnd: number) => void;
  onUpdateGapBefore: (gapSeconds: number) => void;
  onDelete: () => void;
  onClose: () => void;
}

export const ClipActionBar: React.FC<ClipActionBarProps> = ({
  clip,
  clipIndex,
  totalClips,
  isPlaying,
  isReplacingArmed,
  onPlaySolo,
  onStopPlay,
  onToggleReplace,
  onMoveLeft,
  onMoveRight,
  onUpdateTrim,
  onUpdateGapBefore,
  onDelete,
  onClose,
}) => {
  const [showTrim, setShowTrim] = useState(false);

  const effectiveDuration = getClipEffectiveDuration(clip);
  const gapBefore = getClipGapBefore(clip);
  const minLength = Math.min(0.15, clip.duration);

  const handleTrimStartChange = (val: number) => {
    const nextStart = Math.max(0, Math.min(val, clip.trimEnd - minLength));
    onUpdateTrim(Number(nextStart.toFixed(2)), clip.trimEnd);
  };

  const handleTrimEndChange = (val: number) => {
    const nextEnd = Math.min(clip.duration, Math.max(val, clip.trimStart + minLength));
    onUpdateTrim(clip.trimStart, Number(nextEnd.toFixed(2)));
  };

  const isTrimmed = clip.trimStart > 0.01 || clip.trimEnd < clip.duration - 0.01;

  return (
    <div
      data-testid="clip-action-bar"
      className="animate-sheet-up rounded-2xl border p-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: isReplacingArmed ? 'var(--accent-red)' : 'var(--border-subtle)',
      }}
    >
      <div className="mb-2.5 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs">
          <span
            className="rounded-md px-2 py-0.5 font-semibold text-white"
            style={{ backgroundColor: 'var(--clip-red)' }}
          >
            Abschnitt {clipIndex + 1}
          </span>
          <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {formatDurationGerman(effectiveDuration)}
            {isTrimmed ? ` (von ${formatDurationGerman(clip.duration)})` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Auswahl schließen"
          className="flex h-7 w-7 items-center justify-center rounded-lg"
          style={{ color: 'var(--text-muted)' }}
        >
          <X size={16} />
        </button>
      </div>

      {isReplacingArmed && (
        <div
          className="mb-2.5 rounded-xl px-3 py-2 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(240, 50, 75, 0.14)',
            color: 'var(--accent-red)',
          }}
        >
          Ersetzen aktiv: Tippe unten auf <strong>Aufnehmen</strong>, um Abschnitt {clipIndex + 1} neu einzusprechen.
        </div>
      )}

      {/* Action Buttons Row */}
      <div className="grid grid-cols-6 gap-1.5">
        <button
          type="button"
          onClick={isPlaying ? onStopPlay : onPlaySolo}
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          {isPlaying ? <Square size={15} /> : <Play size={15} />}
          <span>{isPlaying ? 'Stopp' : 'Anhören'}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowTrim((v) => !v)}
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: showTrim ? 'var(--clip-teal)' : 'var(--bg-elevated)',
            color: showTrim ? '#ffffff' : 'var(--text-primary)',
          }}
        >
          <Scissors size={15} />
          <span>Kürzen</span>
        </button>

        <button
          type="button"
          onClick={onToggleReplace}
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: isReplacingArmed ? 'var(--accent-red)' : 'var(--bg-elevated)',
            color: isReplacingArmed ? '#ffffff' : 'var(--text-primary)',
          }}
        >
          <Mic size={15} />
          <span>Ersetzen</span>
        </button>

        <button
          type="button"
          onClick={onMoveLeft}
          disabled={clipIndex === 0}
          aria-label="Nach links verschieben"
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-opacity disabled:opacity-35"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          <ArrowLeft size={15} />
          <span>Links</span>
        </button>

        <button
          type="button"
          onClick={onMoveRight}
          disabled={clipIndex === totalClips - 1}
          aria-label="Nach rechts verschieben"
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-opacity disabled:opacity-35"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          <ArrowRight size={15} />
          <span>Rechts</span>
        </button>

        <button
          type="button"
          onClick={onDelete}
          aria-label="Abschnitt löschen"
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: 'rgba(240, 50, 75, 0.14)',
            color: 'var(--accent-red)',
          }}
        >
          <Trash2 size={15} />
          <span>Löschen</span>
        </button>
      </div>

      {/* Trim Sliders */}
      {showTrim && (
        <div
          className="mt-3 space-y-2.5 border-t pt-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <span style={{ color: 'var(--text-secondary)' }}>Abschnitt kürzen</span>
            {isTrimmed && (
              <button
                type="button"
                onClick={() => onUpdateTrim(0, clip.duration)}
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--clip-teal-border)' }}
              >
                <RotateCcw size={12} /> Zurücksetzen
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="w-12" style={{ color: 'var(--text-muted)' }}>
              Anfang
            </span>
            <input
              type="range"
              min={0}
              max={clip.duration}
              step={0.05}
              aria-label="Anfang kürzen"
              value={clip.trimStart}
              onChange={(e) => handleTrimStartChange(Number(e.target.value))}
              className="flex-1 accent-[#2c9c90]"
            />
            <span className="w-12 text-right tabular-nums">{clip.trimStart.toFixed(2)}s</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="w-12" style={{ color: 'var(--text-muted)' }}>
              Ende
            </span>
            <input
              type="range"
              min={0}
              max={clip.duration}
              step={0.05}
              aria-label="Ende kürzen"
              value={clip.trimEnd}
              onChange={(e) => handleTrimEndChange(Number(e.target.value))}
              className="flex-1 accent-[#2c9c90]"
            />
            <span className="w-12 text-right tabular-nums">{clip.trimEnd.toFixed(2)}s</span>
          </div>

          <div
            className="flex items-center gap-3 border-t pt-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="w-12" style={{ color: 'var(--text-muted)' }}>
              Pause
            </span>
            <input
              type="range"
              min={0}
              max={5}
              step={0.1}
              data-testid="clip-gap-slider"
              aria-label="Stille Pause vor diesem Abschnitt"
              value={gapBefore}
              onChange={(e) => onUpdateGapBefore(Number(e.target.value))}
              className="flex-1 accent-[#f0324b]"
            />
            <span className="w-12 text-right tabular-nums">{gapBefore.toFixed(1)}s</span>
          </div>
        </div>
      )}
    </div>
  );
};
