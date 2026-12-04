import React from 'react';
import { Music, Volume2, Trash2, X, RefreshCw, Clock } from 'lucide-react';
import type { BackgroundMusic } from '../types';
import { formatTimeShort } from '../utils/format';

interface MusicControlsBarProps {
  music: BackgroundMusic;
  onUpdateMusic: (patch: Partial<BackgroundMusic>) => void;
  onReplaceMusic: () => void;
  onRemoveMusic: () => void;
  onClose: () => void;
}

export const MusicControlsBar: React.FC<MusicControlsBarProps> = ({
  music,
  onUpdateMusic,
  onReplaceMusic,
  onRemoveMusic,
  onClose,
}) => {
  const volumePercent = Math.round(music.volume * 100);

  return (
    <div
      data-testid="music-controls-bar"
      className="animate-sheet-up rounded-2xl border p-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: '#6366f1',
      }}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-semibold text-white"
            style={{ backgroundColor: '#4f46e5' }}
          >
            <Music size={11} /> Musik
          </span>
          <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
            {music.name}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Musik-Regler schließen"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          style={{ color: 'var(--text-muted)' }}
        >
          <X size={16} />
        </button>
      </div>

      {/* Live Volume Slider (0% - 100%) */}
      <div className="mb-2.5 flex items-center gap-2.5 text-xs">
        <Volume2 size={15} style={{ color: '#818cf8' }} className="shrink-0" />
        <span className="w-16 shrink-0" style={{ color: 'var(--text-secondary)' }}>
          Lautstärke
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          aria-label="Musik-Lautstärke"
          data-testid="music-volume-slider"
          value={volumePercent}
          onChange={(e) => onUpdateMusic({ volume: Number(e.target.value) / 100 })}
          className="flex-1 accent-[#6366f1]"
        />
        <span className="w-10 text-right font-semibold tabular-nums">{volumePercent}%</span>
      </div>

      {/* Music Start Offset Slider (jump straight to beat drop / chorus!) */}
      {music.duration > 2 && (
        <div className="mb-3 flex items-center gap-2.5 text-xs">
          <Clock size={14} style={{ color: '#818cf8' }} className="shrink-0" />
          <span className="w-16 shrink-0" style={{ color: 'var(--text-secondary)' }}>
            Startpunkt
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, Math.floor(music.duration - 1))}
            step={1}
            aria-label="Musik-Startpunkt"
            data-testid="music-offset-slider"
            value={Math.round(music.startOffset)}
            onChange={(e) => onUpdateMusic({ startOffset: Number(e.target.value) })}
            className="flex-1 accent-[#6366f1]"
          />
          <span className="w-10 text-right font-semibold tabular-nums">
            {formatTimeShort(music.startOffset)}
          </span>
        </div>
      )}

      {/* Toggles + Replace/Delete */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={music.ducking}
          onClick={() => onUpdateMusic({ ducking: !music.ducking })}
          className="rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: music.ducking ? 'rgba(99, 102, 241, 0.22)' : 'var(--bg-elevated)',
            borderColor: music.ducking ? '#6366f1' : 'var(--border-subtle)',
            color: music.ducking ? '#a5b4fc' : 'var(--text-secondary)',
          }}
        >
          Auto-Ducking {music.ducking ? 'An' : 'Aus'}
        </button>

        <button
          type="button"
          aria-pressed={music.fadeOut}
          onClick={() => onUpdateMusic({ fadeOut: !music.fadeOut })}
          className="rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: music.fadeOut ? 'rgba(99, 102, 241, 0.22)' : 'var(--bg-elevated)',
            borderColor: music.fadeOut ? '#6366f1' : 'var(--border-subtle)',
            color: music.fadeOut ? '#a5b4fc' : 'var(--text-secondary)',
          }}
        >
          Fade-Out {music.fadeOut ? 'An' : 'Aus'}
        </button>

        <button
          type="button"
          onClick={onReplaceMusic}
          className="ml-auto flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
          style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
        >
          <RefreshCw size={12} /> Ändern
        </button>

        <button
          type="button"
          data-testid="remove-music-btn"
          onClick={onRemoveMusic}
          aria-label="Musik entfernen"
          className="flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
          style={{ backgroundColor: 'rgba(240, 50, 75, 0.14)', color: 'var(--accent-red)' }}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
};
