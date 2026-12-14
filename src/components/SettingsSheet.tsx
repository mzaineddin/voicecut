import React from 'react';
import {
  X,
  Moon,
  Sun,
  ShieldCheck,
  Sliders,
  FileText,
  Sparkles,
  Play,
  Square,
  Mic,
  Download,
} from 'lucide-react';
import {
  VOICE_PRESET_INFO,
  type AudioEnhancementSettings,
  type ExportFormat,
  type Project,
  type ThemeMode,
  type VoicePreset,
} from '../types';

export const DEFAULT_EXPORT_FORMAT_KEY = 'voicecut_default_export_format';
export const START_FRESH_ON_LAUNCH_KEY = 'voicecut_start_fresh_on_launch';

export function loadDefaultExportFormat(): ExportFormat {
  try {
    const saved = localStorage.getItem(DEFAULT_EXPORT_FORMAT_KEY);
    if (saved === 'mp3' || saved === 'wav' || saved === 'mp4' || saved === 'm4a') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'mp3';
}

export function loadStartFreshOnLaunch(): boolean {
  try {
    const saved = localStorage.getItem(START_FRESH_ON_LAUNCH_KEY);
    if (saved === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

interface SettingsSheetProps {
  theme: ThemeMode;
  project: Project;
  hasClips: boolean;
  isPlaying: boolean;
  defaultExportFormat: ExportFormat;
  startFreshOnLaunch: boolean;
  onChangeDefaultExportFormat: (fmt: ExportFormat) => void;
  onChangeStartFreshOnLaunch: (enabled: boolean) => void;
  onToggleTestPlay: () => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onUpdateProject: (patch: Partial<Project>) => void;
  onClose: () => void;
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

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  theme,
  project,
  hasClips,
  isPlaying,
  defaultExportFormat,
  startFreshOnLaunch,
  onChangeDefaultExportFormat,
  onChangeStartFreshOnLaunch,
  onToggleTestPlay,
  onChangeTheme,
  onUpdateProject,
  onClose,
}) => {
  const toggleAudioSetting = (
    key: 'noiseReduction' | 'aiNoiseReduction' | 'normalizeLoudness' | 'trimSilence' | 'showMicLevel',
  ) => {
    onUpdateProject({
      audioSettings: {
        ...project.audioSettings,
        [key]: !project.audioSettings[key],
      },
    });
  };

  const selectVoicePreset = (preset: VoicePreset) => {
    onUpdateProject({
      audioSettings: {
        ...project.audioSettings,
        voicePreset: preset,
      },
    });
  };

  const patchAudioSettings = (patch: Partial<AudioEnhancementSettings>) => {
    onUpdateProject({
      audioSettings: {
        ...project.audioSettings,
        ...patch,
      },
    });
  };

  const activePreset = project.audioSettings.voicePreset ?? 'original';

  const audioOptions: Array<{
    key: 'noiseReduction' | 'aiNoiseReduction' | 'normalizeLoudness' | 'trimSilence' | 'showMicLevel';
    title: string;
    desc: string;
  }> = [
    {
      key: 'aiNoiseReduction',
      title: 'KI-Filter für Sprache',
      desc: 'RNNoise reduziert störende Geräusche in der Sprachspur. Läuft lokal und ersetzt den normalen Rauschfilter. Die Musik bleibt unverändert.',
    },
    {
      key: 'noiseReduction',
      title: 'Umgebungsgeräusche filtern',
      desc: 'Erkennt und filtert konstante Hintergrundgeräusche (Lüfter, Raumrauschen, Straße) beim Anhören und Export. Die Originalaufnahme bleibt erhalten.',
    },
    {
      key: 'normalizeLoudness',
      title: 'Lautstärkenormalisierung',
      desc: 'Gleicht den Sprachpegel beim Anhören und Export an.',
    },
    {
      key: 'trimSilence',
      title: 'Stille automatisch entfernen',
      desc: 'Kürzt lange Pausen beim Anhören und Export. Manuell gesetzte Pausen bleiben erhalten.',
    },
    {
      key: 'showMicLevel',
      title: 'Mikrofon-Pegelanzeige',
      desc: 'Zeigt während der Aufnahme eine dezente Live-Aussteuerungsanzeige.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Einstellungen"
        className="animate-sheet-up safe-bottom max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t p-5 sm:rounded-3xl sm:border"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="m-0 text-lg font-bold">Klang & Einstellungen</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Einstellungen schließen"
            className="flex h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Stimm-Klang (Natural Studio Presets, zero robot effects) */}
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between">
            <span
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              <Sparkles size={13} /> Stimm-Klang (natürlich)
            </span>
            {hasClips && (
              <button
                type="button"
                data-testid="settings-test-sound-btn"
                onClick={onToggleTestPlay}
                className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white transition-opacity active:scale-95"
                style={{
                  backgroundColor: isPlaying ? 'var(--accent-red)' : 'var(--clip-teal)',
                }}
              >
                {isPlaying ? <Square size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
                <span>{isPlaying ? 'Stopp' : 'Klang testen'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {PRESET_ORDER.map((presetId) => {
              const info = VOICE_PRESET_INFO[presetId];
              const selected = activePreset === presetId;
              return (
                <button
                  key={presetId}
                  type="button"
                  data-testid={`voice-preset-${presetId}`}
                  onClick={() => selectVoicePreset(presetId)}
                  className="flex flex-col items-start rounded-2xl border p-3 text-left transition-all"
                  style={{
                    backgroundColor: selected ? 'var(--bg-elevated)' : 'transparent',
                    borderColor: selected ? 'var(--accent-red)' : 'var(--border-subtle)',
                  }}
                >
                  <span className="text-sm font-semibold">{info.label}</span>
                  <span
                    className="mt-1 text-[11px] leading-snug"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {info.description}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Direct Studio Fine-Tuning Sliders inside Settings */}
          <div
            className="mt-3 space-y-2.5 rounded-2xl border p-3 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Tiefe / Bass
              </span>
              <input
                type="range"
                min={-100}
                max={100}
                step={5}
                value={project.audioSettings.warmth ?? 0}
                onChange={(e) => patchAudioSettings({ warmth: Number(e.target.value) })}
                className="flex-1 accent-[#f0324b]"
              />
              <span className="w-10 text-right tabular-nums text-[11px]">
                {(project.audioSettings.warmth ?? 0) > 0
                  ? `+${project.audioSettings.warmth}`
                  : (project.audioSettings.warmth ?? 0)}
                %
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Weich ↔ Klar
              </span>
              <input
                type="range"
                min={-100}
                max={100}
                step={5}
                value={project.audioSettings.clarity ?? 0}
                onChange={(e) => patchAudioSettings({ clarity: Number(e.target.value) })}
                className="flex-1 accent-[#f0324b]"
              />
              <span className="w-10 text-right tabular-nums text-[11px]">
                {(project.audioSettings.clarity ?? 0) > 0
                  ? `+${project.audioSettings.clarity}`
                  : (project.audioSettings.clarity ?? 0)}
                %
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Echo / Raum
              </span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={project.audioSettings.echo ?? 0}
                onChange={(e) => patchAudioSettings({ echo: Number(e.target.value) })}
                className="flex-1 accent-[#f0324b]"
              />
              <span className="w-10 text-right tabular-nums text-[11px]">
                {project.audioSettings.echo ?? 0}%
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Tonhöhe
              </span>
              <input
                type="range"
                min={-6}
                max={6}
                step={0.5}
                value={project.audioSettings.pitch ?? 0}
                onChange={(e) => patchAudioSettings({ pitch: Number(e.target.value) })}
                className="flex-1 accent-[#f0324b]"
              />
              <span className="w-10 text-right tabular-nums text-[11px]">
                {(project.audioSettings.pitch ?? 0) > 0
                  ? `+${project.audioSettings.pitch}`
                  : (project.audioSettings.pitch ?? 0)}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="w-20 shrink-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Lautstärke
              </span>
              <input
                type="range"
                min={50}
                max={200}
                step={5}
                value={Math.round((project.audioSettings.voiceVolume ?? 1) * 100)}
                onChange={(e) =>
                  patchAudioSettings({ voiceVolume: Number(e.target.value) / 100 })
                }
                className="flex-1 accent-[#2c9c90]"
              />
              <span className="w-10 text-right tabular-nums text-[11px]">
                {Math.round((project.audioSettings.voiceVolume ?? 1) * 100)}%
              </span>
            </div>
          </div>
        </div>

        {/* Optional Audio Enhancements */}
        <div className="mb-5">
          <div
            className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            <Sliders size={13} /> Audioverbesserung & Geräuschfilter
          </div>
          <div className="space-y-2">
            {audioOptions.map((item) => {
              const enabled = Boolean(
                project.audioSettings[item.key as keyof AudioEnhancementSettings],
              );
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() => toggleAudioSetting(item.key)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div>
                    <div className="text-sm font-medium">{item.title}</div>
                    <div
                      className="mt-0.5 text-xs leading-snug"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {item.desc}
                    </div>
                  </div>
                  <span
                    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
                    style={{
                      backgroundColor: enabled ? 'var(--accent-red)' : 'var(--bg-subtle)',
                    }}
                  >
                    <span
                      className="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      style={{
                        transform: enabled ? 'translateX(22px)' : 'translateX(3px)',
                      }}
                    />
                  </span>
                </button>
              );
            })}
          </div>

        </div>

        {/* Teleprompter Toggle */}
        <div className="mb-5">
          <div
            className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            <FileText size={13} /> Teleprompter
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateProject({ teleprompterVisible: !project.teleprompterVisible })
            }
            className="flex w-full items-center justify-between rounded-2xl border p-3.5 text-left"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div>
              <div className="text-sm font-medium">Sprechertext anzeigen</div>
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Kann jederzeit ein- oder ausgeblendet werden
              </div>
            </div>
            <span
              className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
              style={{
                backgroundColor: project.teleprompterVisible
                  ? 'var(--clip-teal)'
                  : 'var(--bg-subtle)',
              }}
            >
              <span
                className="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                style={{
                  transform: project.teleprompterVisible
                    ? 'translateX(22px)'
                    : 'translateX(3px)',
                }}
              />
            </span>
          </button>
        </div>

        {/* Default Export Format */}
        <div className="mb-5">
          <div
            className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            <Download size={13} /> Standard-Exportformat
          </div>
          <div
            className="grid grid-cols-4 gap-1.5 rounded-2xl p-1"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            {(['mp3', 'wav', 'mp4', 'm4a'] as ExportFormat[]).map((fmt) => {
              const active = defaultExportFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => onChangeDefaultExportFormat(fmt)}
                  className="rounded-xl py-2 text-xs font-semibold uppercase transition-all"
                  style={{
                    backgroundColor: active ? 'var(--bg-card)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {fmt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Startup Behavior Toggle */}
        <div className="mb-5">
          <div
            className="mb-2 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            App-Start
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={startFreshOnLaunch}
            onClick={() => onChangeStartFreshOnLaunch(!startFreshOnLaunch)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div>
              <div className="text-sm font-medium">Neu starten beim Öffnen</div>
              <div className="mt-0.5 text-xs leading-snug" style={{ color: 'var(--text-secondary)' }}>
                Startet immer mit einer leeren Aufnahme. Alle bisherigen Aufnahmen bleiben unter „&lt; VoiceCut“ gespeichert.
              </div>
            </div>
            <span
              className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
              style={{
                backgroundColor: startFreshOnLaunch ? 'var(--clip-teal)' : 'var(--bg-subtle)',
              }}
            >
              <span
                className="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                style={{
                  transform: startFreshOnLaunch ? 'translateX(22px)' : 'translateX(3px)',
                }}
              />
            </span>
          </button>
        </div>

        {/* Appearance */}
        <div className="mb-5">
          <div
            className="mb-2 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            Darstellung
          </div>
          <div
            className="grid grid-cols-2 gap-1.5 rounded-2xl p-1"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className="flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition-all"
              style={{
                backgroundColor: theme === 'dark' ? 'var(--bg-card)' : 'transparent',
                color: theme === 'dark' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <Moon size={15} /> Dark Mode
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className="flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition-all"
              style={{
                backgroundColor: theme === 'light' ? 'var(--bg-card)' : 'transparent',
                color: theme === 'light' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <Sun size={15} /> Light Mode
            </button>
          </div>
        </div>

        {/* iPhone Mic Permission Tip */}
        <div
          className="mb-3 flex items-start gap-2.5 rounded-2xl border p-3 text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <Mic
            size={16}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--accent-red)' }}
          />
          <span>
            <strong>iPhone-Tipp (kein „Erlauben“-Popup mehr):</strong> Öffne VoiceCut in Safari, tippe links in der Adressleiste auf <strong>aA / Website-Einstellungen</strong> → <strong>Mikrofon</strong> → <strong>Erlauben</strong> (oder iPhone-Einstellungen → Apps → Safari → Mikrofon → Erlauben).
          </span>
        </div>

        {/* Privacy note */}
        <div
          className="flex items-start gap-2.5 rounded-2xl p-3 text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck
            size={16}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--clip-teal-border)' }}
          />
          <span>
            <strong>100 % lokal & privat:</strong> Alle Klangfilter und Aufnahmen laufen direkt auf deinem Gerät – keine Cloud, keine Gebühren, kein Qualitätsverlust.
          </span>
        </div>
      </div>
    </div>
  );
};
