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
  Sparkles,
  Copy,
  BookmarkPlus,
} from 'lucide-react';
import {
  getClipEffectiveDuration,
  getClipGapBefore,
  getClipSpeed,
  hasCustomClipEffects,
  VOICE_PRESET_INFO,
  type AudioClip,
  type ClipAudioEffects,
  type VoicePreset,
} from '../types';
import { formatDurationGerman } from '../utils/format';
import { TrimWheel } from './TrimWheel';

interface ClipActionBarProps {
  clip: AudioClip;
  clipIndex: number;
  totalClips: number;
  isPlaying: boolean;
  isReplacingArmed: boolean;
  projectEcho: number;
  projectPreset: VoicePreset;
  onResetTrim: () => void;
  onPlaySolo: () => void;
  onStopPlay: () => void;
  onToggleReplace: () => void;
  onDuplicate: () => void;
  onSaveClipAsPart?: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onUpdateTrim: (trimStart: number, trimEnd: number) => void;
  onUpdateGapBefore: (gapSeconds: number) => void;
  onUpdateEffects: (effects: ClipAudioEffects | undefined) => void;
  onDelete: () => void;
  onClose: () => void;
}

const CLIP_PRESETS: VoicePreset[] = [
  'original',
  'studio',
  'deep',
  'ultrabass',
  'cinematic',
  'soft',
  'bright',
];

export const ClipActionBar: React.FC<ClipActionBarProps> = ({
  clip,
  clipIndex,
  totalClips,
  isPlaying,
  isReplacingArmed,
  projectEcho,
  projectPreset,
  onResetTrim,
  onPlaySolo,
  onStopPlay,
  onToggleReplace,
  onDuplicate,
  onSaveClipAsPart,
  onMoveLeft,
  onMoveRight,
  onUpdateTrim,
  onUpdateGapBefore,
  onUpdateEffects,
  onDelete,
  onClose,
}) => {
  const [openPanel, setOpenPanel] = useState<'none' | 'fx' | 'trim'>('none');

  const panel = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (openPanel !== 'none') panel.current?.scrollIntoView({ block: 'nearest' });
  }, [openPanel]);

  const effectiveDuration = getClipEffectiveDuration(clip);
  const gapBefore = getClipGapBefore(clip);
  const minLength = Math.min(0.15, clip.duration);

  const fx = clip.effects ?? {};
  const hasFx = hasCustomClipEffects(clip);
  const clipVolumePct = Math.round((fx.volume ?? 1.0) * 100);
  const clipEchoVal = fx.echo ?? projectEcho;
  const clipSpeed = getClipSpeed(clip);
  const clipFadeIn = fx.fadeIn ?? 0;
  const clipFadeOut = fx.fadeOut ?? 0;

  const patchEffects = (patch: Partial<ClipAudioEffects>) => {
    const next: ClipAudioEffects = { ...fx, ...patch };
    // Clean default values so unmodified clips stay lightweight
    if (next.volume !== undefined && Math.abs(next.volume - 1) < 0.02) delete next.volume;
    if (next.speed !== undefined && Math.abs(next.speed - 1) < 0.02) delete next.speed;
    if (next.fadeIn !== undefined && next.fadeIn < 0.04) delete next.fadeIn;
    if (next.fadeOut !== undefined && next.fadeOut < 0.04) delete next.fadeOut;
    const isEmpty = Object.values(next).every((v) => v === undefined);
    onUpdateEffects(isEmpty ? undefined : next);
  };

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
      ref={panel}
      data-testid="clip-action-bar"
      className="animate-sheet-up rounded-2xl border p-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: isReplacingArmed ? 'var(--accent-red)' : 'var(--border-subtle)',
      }}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <span
            className="shrink-0 rounded-md px-2 py-0.5 font-semibold text-white"
            style={{ backgroundColor: 'var(--clip-red)' }}
          >
            Abschnitt {clipIndex + 1}
          </span>
          <span className="truncate tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {formatDurationGerman(effectiveDuration)}
            {isTrimmed ? ` (von ${formatDurationGerman(clip.duration)})` : ''}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onMoveLeft}
            disabled={clipIndex === 0}
            aria-label="Nach links verschieben"
            title="Nach links"
            className="flex h-7 w-7 items-center justify-center rounded-lg disabled:opacity-30"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            onClick={onMoveRight}
            disabled={clipIndex === totalClips - 1}
            aria-label="Nach rechts verschieben"
            title="Nach rechts"
            className="flex h-7 w-7 items-center justify-center rounded-lg disabled:opacity-30"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
          >
            <ArrowRight size={14} />
          </button>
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
      </div>

      {isReplacingArmed && (
        <div
          className="mb-2.5 rounded-xl px-3 py-2 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(240, 50, 75, 0.14)',
            color: 'var(--accent-red)',
          }}
        >
          Ersetzen aktiv: Tippe unten auf <strong>Aufnehmen</strong>, um Abschnitt {clipIndex + 1}{' '}
          neu einzusprechen.
        </div>
      )}

      {/* CapCut-Style Per-Clip Action Row */}
      <div className="grid grid-cols-3 gap-1.5 min-[430px]:grid-cols-6">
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
          data-testid="clip-fx-btn"
          onClick={() => setOpenPanel((p) => (p === 'fx' ? 'none' : 'fx'))}
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor:
              openPanel === 'fx' || hasFx ? 'var(--accent-red)' : 'var(--bg-elevated)',
            color: openPanel === 'fx' || hasFx ? '#ffffff' : 'var(--text-primary)',
          }}
        >
          <Sparkles size={15} />
          <span>FX · Echo</span>
        </button>

        <button
          type="button"
          data-testid="clip-trim-btn"
          onClick={() => setOpenPanel((p) => (p === 'trim' ? 'none' : 'trim'))}
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: openPanel === 'trim' ? 'var(--clip-teal)' : 'var(--bg-elevated)',
            color: openPanel === 'trim' ? '#ffffff' : 'var(--text-primary)',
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
          data-testid="clip-duplicate-btn"
          onClick={onDuplicate}
          aria-label="Abschnitt duplizieren"
          className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
          }}
        >
          <Copy size={15} />
          <span>Kopieren</span>
        </button>

        {onSaveClipAsPart && (
          <button
            type="button"
            data-testid="clip-save-part-btn"
            onClick={onSaveClipAsPart}
            aria-label="Nur diesen Abschnitt als eigene Aufnahme speichern"
            className="flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: 'rgba(245, 184, 46, 0.16)',
              color: '#f5b82e',
            }}
          >
            <BookmarkPlus size={15} />
            <span>Als Teil</span>
          </button>
        )}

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

      {/* Per-Clip FX Editor (Volume, Echo, Voice Preset, Speed/Depth, Fade In/Out) */}
      {openPanel === 'fx' && (
        <div
          data-testid="clip-fx-panel"
          className="mt-3 space-y-2.5 border-t pt-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold">Effekte nur für Abschnitt {clipIndex + 1}</span>
            {hasFx && (
              <button
                type="button"
                onClick={() => onUpdateEffects(undefined)}
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--clip-teal-border)' }}
              >
                <RotateCcw size={12} /> Reset
              </button>
            )}
          </div>

          {/* Per-Clip Echo (0%..100%) */}
          <div className="flex items-center gap-2.5">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Echo / Hall
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              data-testid="clip-echo-slider"
              aria-label="Abschnitt-Echo"
              value={clipEchoVal}
              onChange={(e) => patchEffects({ echo: Number(e.target.value) })}
              className="min-w-0 flex-1 accent-[#f0324b]"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {clipEchoVal}%
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[11px]">
            {([undefined, 0, 25, 50, 80] as const).map(value => (
              <button key={value ?? 'project'} type="button"
                data-testid={`clip-echo-${value ?? 'project'}`}
                aria-pressed={fx.echo === value}
                onClick={() => patchEffects({ echo: value })}
                className="h-8 flex-1 whitespace-nowrap rounded-lg bg-[var(--bg-elevated)] px-1.5 aria-pressed:bg-[var(--clip-teal)] aria-pressed:text-white">
                {value === undefined ? `Projekt ${projectEcho}%` : value === 0 ? 'Aus' : `${value}%`}
              </button>
            ))}
          </div>

          {/* Per-Clip Voice Preset Override */}
          <div className="timeline-scroll flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => patchEffects({ voicePreset: undefined })}
              className="h-7 shrink-0 rounded-full border px-2.5 text-[11px] font-medium"
              style={{
                backgroundColor:
                  fx.voicePreset === undefined ? 'var(--bg-elevated)' : 'transparent',
                borderColor:
                  fx.voicePreset === undefined ? 'var(--border-strong)' : 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              Projekt · {VOICE_PRESET_INFO[projectPreset].shortLabel}
            </button>
            {CLIP_PRESETS.map((p) => {
              const active = fx.voicePreset === p;
              return (
                <button
                  key={p}
                  type="button"
                  data-testid={`clip-fx-preset-${p}`}
                  onClick={() => patchEffects({
                    voicePreset: p,
                    ...(p === 'cinematic' && fx.echo === undefined && !projectEcho ? { echo: 40 } : {}),
                  })}
                  className="h-7 shrink-0 rounded-full border px-2.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: active ? 'var(--accent-red)' : 'transparent',
                    borderColor: active ? 'var(--accent-red)' : 'var(--border-subtle)',
                    color: active ? '#ffffff' : 'var(--text-secondary)',
                  }}
                >
                  {VOICE_PRESET_INFO[p].shortLabel}
                </button>
              );
            })}
          </div>

          {/* Per-Clip Volume (20%..250%) */}
          <div className="flex items-center gap-2.5">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Lautstärke
            </span>
            <input
              type="range"
              min={20}
              max={250}
              step={5}
              data-testid="clip-volume-slider"
              aria-label="Abschnitt-Lautstärke"
              value={clipVolumePct}
              onChange={(e) => patchEffects({ volume: Number(e.target.value) / 100 })}
              className="min-w-0 flex-1 accent-[#2c9c90]"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">{clipVolumePct}%</span>
          </div>

          {/* Per-Clip Pitch-Preserving Tempo (0.75x..1.35x via SoundTouch) */}
          <div className="flex items-center gap-2.5">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Tempo
            </span>
            <input
              type="range"
              min={75}
              max={135}
              step={5}
              data-testid="clip-speed-slider"
              aria-label="Abschnitt-Tempo"
              value={Math.round(clipSpeed * 100)}
              onChange={(e) => patchEffects({ speed: Number(e.target.value) / 100 })}
              className="min-w-0 flex-1 accent-[#f0324b]"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {clipSpeed.toFixed(2).replace('.', ',')}×
            </span>
          </div>

          {/* Per-Clip Independent Pitch Shift (-6..+6 Semitones via SoundTouch) */}
          <div className="flex items-center gap-2.5">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Tonhöhe
            </span>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.5}
              data-testid="clip-pitch-slider"
              aria-label="Abschnitt-Tonhöhe in Halbtönen"
              value={fx.pitch ?? 0}
              onChange={(e) => {
                const v = Number(e.target.value);
                patchEffects({ pitch: Math.abs(v) < 0.05 ? undefined : v });
              }}
              className="min-w-0 flex-1 accent-[#f0324b]"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {fx.pitch !== undefined ? (fx.pitch > 0 ? `+${fx.pitch}` : `${fx.pitch}`) : 'Auto'}
            </span>
          </div>

          {/* Per-Clip Fade-In & Fade-Out */}
          <div className="grid grid-cols-2 gap-3 pt-0.5">
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                Fade In
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                aria-label="Fade-In Sekunden"
                value={clipFadeIn}
                onChange={(e) => patchEffects({ fadeIn: Number(e.target.value) })}
                className="min-w-0 flex-1 accent-[#2c9c90]"
              />
              <span className="w-7 text-right tabular-nums text-[10px]">
                {clipFadeIn.toFixed(1)}s
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                Fade Out
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                aria-label="Fade-Out Sekunden"
                value={clipFadeOut}
                onChange={(e) => patchEffects({ fadeOut: Number(e.target.value) })}
                className="min-w-0 flex-1 accent-[#2c9c90]"
              />
              <span className="w-7 text-right tabular-nums text-[10px]">
                {clipFadeOut.toFixed(1)}s
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Trim & Pause Precision Jog-Wheels + Live Waveform Cut Preview */}
      {openPanel === 'trim' && (
        <div
          data-testid="clip-trim-panel"
          className="mt-3 space-y-3 border-t pt-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Fein-Schnitt (Rad langsam drehen)
            </span>
            {(isTrimmed || gapBefore > 0.05) && (
              <button
                type="button"
                onClick={onResetTrim}
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--clip-teal-border)' }}
              >
                <RotateCcw size={12} /> Zurücksetzen
              </button>
            )}
          </div>

          {/* Mini Live Waveform Preview showing kept region vs trimmed-off start/end */}
          {clip.duration > 0 && (
            <div
              className="relative flex h-11 w-full items-center overflow-hidden rounded-xl border px-1.5"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {/* Waveform bars */}
              <div className="flex h-full w-full items-center justify-between gap-[2px]">
                {(clip.peaks.length > 0 ? clip.peaks : [0.2, 0.5, 0.7, 0.4, 0.3])
                  .filter((_, idx, arr) => {
                    const step = Math.max(1, Math.floor(arr.length / 48));
                    return idx % step === 0;
                  })
                  .slice(0, 48)
                  .map((p, idx, arr) => {
                    const posFrac = idx / Math.max(1, arr.length - 1);
                    const startFrac = clip.trimStart / clip.duration;
                    const endFrac = clip.trimEnd / clip.duration;
                    const kept = posFrac >= startFrac && posFrac <= endFrac;
                    return (
                      <span
                        key={idx}
                        className="flex-1 rounded-full transition-colors duration-75"
                        style={{
                          height: `${Math.max(14, Math.round(p * 86))}%`,
                          backgroundColor: kept ? 'var(--clip-teal-border)' : 'var(--text-muted)',
                          opacity: kept ? 0.95 : 0.25,
                        }}
                      />
                    );
                  })}
              </div>

              {/* Left & Right dimmed cut overlays + crisp cut lines */}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 border-r-2 bg-black/45"
                style={{
                  width: `${Math.max(0, Math.min(100, (clip.trimStart / clip.duration) * 100))}%`,
                  borderRightColor: 'var(--clip-teal-border)',
                }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 border-l-2 bg-black/45"
                style={{
                  width: `${Math.max(0, Math.min(100, ((clip.duration - clip.trimEnd) / clip.duration) * 100))}%`,
                  borderLeftColor: 'var(--accent-red)',
                }}
              />
            </div>
          )}

          {/* Precision Gear Wheel: Anfang */}
          <TrimWheel
            label="Anfang abschneiden"
            value={clip.trimStart}
            min={0}
            max={Math.max(0, Number((clip.trimEnd - minLength).toFixed(2)))}
            accentColor="var(--clip-teal-border)"
            testId="trim-wheel-start"
            ariaLabel="Anfang kürzen (Präzisionsrad)"
            onChange={handleTrimStartChange}
          />

          {/* Precision Gear Wheel: Ende */}
          <TrimWheel
            label="Ende abschneiden"
            value={clip.trimEnd}
            min={Math.min(clip.duration, Number((clip.trimStart + minLength).toFixed(2)))}
            max={Number(clip.duration.toFixed(2))}
            accentColor="var(--accent-red)"
            testId="trim-wheel-end"
            ariaLabel="Ende kürzen (Präzisionsrad)"
            onChange={handleTrimEndChange}
          />

          <div
            className="flex items-center gap-3 border-t pt-2.5"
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
              className="min-w-0 flex-1 accent-[#f0324b]"
            />
            <span className="w-12 text-right tabular-nums">{gapBefore.toFixed(1)}s</span>
          </div>
        </div>
      )}
    </div>
  );
};
