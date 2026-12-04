import React from 'react';
import { Sparkles, Volume2, Wind, Scissors } from 'lucide-react';
import {
  VOICE_PRESET_INFO,
  type AudioEnhancementSettings,
  type VoicePreset,
} from '../types';

interface QuickSoundBarProps {
  settings: AudioEnhancementSettings;
  disabled?: boolean;
  onSelectPreset: (preset: VoicePreset) => void;
  onToggleSetting: (key: 'noiseReduction' | 'normalizeLoudness' | 'trimSilence') => void;
}

const PRESET_ORDER: VoicePreset[] = ['original', 'studio', 'deep', 'soft', 'male', 'female'];

export const QuickSoundBar: React.FC<QuickSoundBarProps> = ({
  settings,
  disabled = false,
  onSelectPreset,
  onToggleSetting,
}) => {
  const activePreset = settings.voicePreset ?? 'original';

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
        {/* Voice Presets */}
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

        {/* Divider */}
        <span
          className="mx-0.5 h-5 w-[1px] shrink-0"
          style={{ backgroundColor: 'var(--border-strong)' }}
        />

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
    </section>
  );
};
