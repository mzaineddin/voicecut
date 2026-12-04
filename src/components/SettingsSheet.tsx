import React from 'react';
import { X, Moon, Sun, ShieldCheck, Sliders, FileText } from 'lucide-react';
import type { AudioEnhancementSettings, Project, ThemeMode } from '../types';

interface SettingsSheetProps {
  theme: ThemeMode;
  project: Project;
  onChangeTheme: (theme: ThemeMode) => void;
  onUpdateProject: (patch: Partial<Project>) => void;
  onClose: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  theme,
  project,
  onChangeTheme,
  onUpdateProject,
  onClose,
}) => {
  const toggleAudioSetting = (key: keyof AudioEnhancementSettings) => {
    onUpdateProject({
      audioSettings: {
        ...project.audioSettings,
        [key]: !project.audioSettings[key],
      },
    });
  };

  const audioOptions: Array<{
    key: keyof AudioEnhancementSettings;
    title: string;
    desc: string;
  }> = [
    {
      key: 'noiseReduction',
      title: 'Rauschunterdrückung',
      desc: 'Reduziert Hintergrundrauschen und tiefe Störgeräusche beim Aufnehmen & Export.',
    },
    {
      key: 'normalizeLoudness',
      title: 'Lautstärkenormalisierung',
      desc: 'Gleicht die Lautstärke aller Clips für TikTok & Reels beim Export an.',
    },
    {
      key: 'trimSilence',
      title: 'Stille automatisch entfernen',
      desc: 'Kürzt unnötige Stille am Anfang, Ende und bei langen Pausen beim Export.',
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
          <h2 className="m-0 text-lg font-bold">Einstellungen</h2>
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

        {/* Optional Audio Enhancements */}
        <div className="mb-5">
          <div
            className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            <Sliders size={13} /> Optionale Audioverbesserung
          </div>
          <div className="space-y-2">
            {audioOptions.map((item) => {
              const enabled = project.audioSettings[item.key];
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
                    <div className="mt-0.5 text-xs leading-snug" style={{ color: 'var(--text-secondary)' }}>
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

        {/* Privacy note */}
        <div
          className="flex items-start gap-2.5 rounded-2xl p-3 text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--clip-teal-border)' }} />
          <span>
            <strong>100 % lokal & privat:</strong> Alle Aufnahmen werden ausschließlich lokal auf deinem Gerät (IndexedDB) gespeichert und niemals an Server übertragen.
          </span>
        </div>
      </div>
    </div>
  );
};
