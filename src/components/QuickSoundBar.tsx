import React, { useState } from 'react';
import { Sparkles, Volume2, Wind, Scissors, SlidersHorizontal, RotateCcw, AudioLines } from 'lucide-react';
import {
  VOICE_PRESET_INFO,
  type AudioEnhancementSettings,
  type VoicePreset,
} from '../types';

interface QuickSoundBarProps {
  settings: AudioEnhancementSettings;
  disabled?: boolean;
  onSelectPreset: (preset: VoicePreset) => void;
  onToggleSetting: (key: 'noiseReduction' | 'aiNoiseReduction' | 'normalizeLoudness' | 'trimSilence') => void;
  onUpdateFineTune: (
    patch: Partial<
      Pick<AudioEnhancementSettings, 'warmth' | 'clarity' | 'voiceVolume' | 'echo' | 'pitch'>
    >,
  ) => void;
}

const PRESET_ORDER: VoicePreset[] = [
  'original',
  'studio',
  'deep',
  'ultrabass',
  'cinematic',
  'soft',
  'bright',
];

export const QuickSoundBar: React.FC<QuickSoundBarProps> = ({
  settings,
  disabled = false,
  onSelectPreset,
  onToggleSetting,
  onUpdateFineTune,
}) => {
  const [showSliders, setShowSliders] = useState(false);

  const activePreset = settings.voicePreset ?? 'original';
  const echoLevel = settings.echo ?? 0;
  const pitchVal = settings.pitch ?? 0;
  const hasCustomTune =
    Math.abs(settings.warmth ?? 0) >= 4 ||
    Math.abs(settings.clarity ?? 0) >= 4 ||
    Math.abs((settings.voiceVolume ?? 1) - 1) >= 0.02 ||
    echoLevel >= 4 ||
    Math.abs(pitchVal) >= 0.1;

  return (
    <section
      aria-label="Klang & Filter Schnellauswahl"
      data-testid="quick-sound-bar"
      className="w-full"
    >
      <div
        className="mb-1 flex items-center justify-between px-0.5 text-[10px] font-medium"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>Stimm-Klang & Filter</span>
        <span>← wischen →</span>
      </div>

      <div
        className="timeline-scroll flex items-center gap-1.5 overflow-x-auto pb-1"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {/* Natural Studio Voice Presets */}
        {PRESET_ORDER.map((preset) => {
          const info = VOICE_PRESET_INFO[preset];
          const isActive = activePreset === preset;
          return (
            <button
              key={preset}
              type="button"
              disabled={disabled}
              data-testid={`quick-preset-${preset}`}
              onClick={() => onSelectPreset(preset)}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
              style={{
                backgroundColor: isActive
                  ? preset === 'original'
                    ? 'var(--bg-elevated)'
                    : 'var(--accent-red)'
                  : 'var(--bg-card)',
                borderColor: isActive
                  ? preset === 'original'
                    ? 'var(--border-strong)'
                    : 'var(--accent-red)'
                  : 'var(--border-subtle)',
                color: isActive && preset !== 'original' ? '#ffffff' : 'var(--text-primary)',
              }}
            >
              {preset !== 'original' && <Sparkles size={11} className="opacity-85" />}
              <span>{info.shortLabel}</span>
            </button>
          );
        })}

        {/* Manual Fine-Tuning Sliders Toggle */}
        <button
          type="button"
          disabled={disabled}
          data-testid="quick-finetune-btn"
          aria-expanded={showSliders}
          onClick={() => setShowSliders((v) => !v)}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: showSliders || hasCustomTune ? 'var(--bg-elevated)' : 'var(--bg-card)',
            borderColor: showSliders || hasCustomTune ? 'var(--accent-red)' : 'var(--border-subtle)',
            color: showSliders || hasCustomTune ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <SlidersHorizontal size={12} />
          <span>Regler</span>
        </button>

        {/* Divider */}
        <span
          className="mx-0.5 h-5 w-[1px] shrink-0"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />

        {/* CapCut-Style Echo Quick Toggle */}
        <button
          type="button"
          disabled={disabled}
          data-testid="quick-toggle-echo"
          aria-pressed={echoLevel >= 4}
          onClick={() => onUpdateFineTune({ echo: echoLevel >= 4 ? 0 : 35 })}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: echoLevel >= 4 ? 'var(--accent-red)' : 'var(--bg-card)',
            borderColor: echoLevel >= 4 ? 'var(--accent-red)' : 'var(--border-subtle)',
            color: echoLevel >= 4 ? '#ffffff' : 'var(--text-secondary)',
          }}
        >
          <AudioLines size={12} />
          <span>{echoLevel >= 4 ? `Echo ${echoLevel}%` : 'Echo'}</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          data-testid="quick-toggle-ai"
          aria-pressed={settings.aiNoiseReduction}
          onClick={() => onToggleSetting('aiNoiseReduction')}
          title="KI-Rauschunterdrückung (RNNoise) für Sprache"
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: settings.aiNoiseReduction ? 'var(--clip-teal)' : 'var(--bg-card)',
            borderColor: settings.aiNoiseReduction
              ? 'var(--clip-teal-border)'
              : 'var(--border-subtle)',
            color: settings.aiNoiseReduction ? '#ffffff' : 'var(--text-secondary)',
          }}
        >
          <Sparkles size={12} />
          <span>KI-Filter</span>
        </button>

        {/* Ambient Noise Filter Toggle */}
        <button
          type="button"
          disabled={disabled}
          data-testid="quick-toggle-noise"
          aria-pressed={settings.noiseReduction}
          onClick={() => onToggleSetting('noiseReduction')}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: settings.noiseReduction ? 'var(--clip-teal)' : 'var(--bg-card)',
            borderColor: settings.noiseReduction
              ? 'var(--clip-teal-border)'
              : 'var(--border-subtle)',
            color: settings.noiseReduction ? '#ffffff' : 'var(--text-secondary)',
          }}
        >
          <Wind size={12} />
          <span>Rauschfilter</span>
        </button>

        {/* Loudness Normalize Toggle */}
        <button
          type="button"
          disabled={disabled}
          data-testid="quick-toggle-normalize"
          aria-pressed={settings.normalizeLoudness}
          onClick={() => onToggleSetting('normalizeLoudness')}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: settings.normalizeLoudness ? 'var(--clip-teal)' : 'var(--bg-card)',
            borderColor: settings.normalizeLoudness
              ? 'var(--clip-teal-border)'
              : 'var(--border-subtle)',
            color: settings.normalizeLoudness ? '#ffffff' : 'var(--text-secondary)',
          }}
        >
          <Volume2 size={12} />
          <span>Normalisieren</span>
        </button>

        {/* Auto Trim Silence Toggle */}
        <button
          type="button"
          disabled={disabled}
          data-testid="quick-toggle-silence"
          aria-pressed={settings.trimSilence}
          onClick={() => onToggleSetting('trimSilence')}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
          style={{
            backgroundColor: settings.trimSilence ? 'var(--clip-teal)' : 'var(--bg-card)',
            borderColor: settings.trimSilence ? 'var(--clip-teal-border)' : 'var(--border-subtle)',
            color: settings.trimSilence ? '#ffffff' : 'var(--text-secondary)',
          }}
        >
          <Scissors size={12} />
          <span>Stille weg</span>
        </button>
      </div>

      {/* Expandable 3-Slider Studio Fine-Tuning Drawer */}
      {showSliders && (
        <div
          data-testid="finetune-panel"
          className="animate-sheet-up mt-1.5 space-y-2 rounded-2xl border p-3 text-xs"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold">Stimme fein abstimmen</span>
            {hasCustomTune && (
              <button
                type="button"
                onClick={() =>
                  onUpdateFineTune({ warmth: 0, clarity: 0, voiceVolume: 1, echo: 0, pitch: 0 })
                }
                className="flex items-center gap-1 text-[11px] font-medium"
                style={{ color: 'var(--clip-teal-border)' }}
              >
                <RotateCcw size={11} /> Reset
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Tiefe / Wärme
            </span>
            <input
              type="range"
              min={-100}
              max={100}
              step={5}
              aria-label="Tiefe und Wärme"
              value={settings.warmth ?? 0}
              onChange={(e) => onUpdateFineTune({ warmth: Number(e.target.value) })}
              className="flex-1 accent-[#f0324b]"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {(settings.warmth ?? 0) > 0 ? `+${settings.warmth}` : settings.warmth ?? 0}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Weich ↔ Klar
            </span>
            <input
              type="range"
              min={-100}
              max={100}
              step={5}
              aria-label="Weichheit und Klarheit"
              value={settings.clarity ?? 0}
              onChange={(e) => onUpdateFineTune({ clarity: Number(e.target.value) })}
              className="flex-1 accent-[#f0324b]"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {(settings.clarity ?? 0) > 0 ? `+${settings.clarity}` : settings.clarity ?? 0}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Lautstärke
            </span>
            <input
              type="range"
              min={50}
              max={200}
              step={5}
              aria-label="Stimm-Lautstärke"
              value={Math.round((settings.voiceVolume ?? 1) * 100)}
              onChange={(e) => onUpdateFineTune({ voiceVolume: Number(e.target.value) / 100 })}
              className="flex-1 accent-[#2c9c90]"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {Math.round((settings.voiceVolume ?? 1) * 100)}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Echo / Raum
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              data-testid="echo-slider"
              aria-label="Echo und Raumtiefe"
              value={echoLevel}
              onChange={(e) => onUpdateFineTune({ echo: Number(e.target.value) })}
              className="flex-1 accent-[#f0324b]"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">{echoLevel}%</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Tonhöhe
            </span>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.5}
              data-testid="pitch-slider"
              aria-label="Tonhöhe in Halbtönen"
              value={pitchVal}
              onChange={(e) => onUpdateFineTune({ pitch: Number(e.target.value) })}
              className="flex-1 accent-[#f0324b]"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {pitchVal > 0 ? `+${pitchVal}` : pitchVal}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
