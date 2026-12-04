import React, { useEffect, useRef, useState } from 'react';
import {
  Edit3,
  EyeOff,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  Check,
  Type,
  Gauge,
  ArrowUpToLine,
} from 'lucide-react';
import type { Project } from '../types';
import { estimateSpeakingDuration, formatTimeShort } from '../utils/format';

interface TeleprompterCardProps {
  project: Project;
  isRecording: boolean;
  onUpdateProject: (patch: Partial<Project>) => void;
}

const TARGET_PRESETS = [15, 20, 30, 45, 60];

export const TeleprompterCard: React.FC<TeleprompterCardProps> = ({
  project,
  isRecording,
  onUpdateProject,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [manualScrollActive, setManualScrollActive] = useState(false);
  const [customTarget, setCustomTarget] = useState(
    project.targetDuration ? String(project.targetDuration) : '',
  );

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastFrameRef = useRef<number | null>(null);

  const { words, seconds: estimatedSeconds } = estimateSpeakingDuration(project.script);

  useEffect(() => {
    setCustomTarget(project.targetDuration ? String(project.targetDuration) : '');
  }, [project.targetDuration]);

  // Auto-scroll loop when auto-scroll is active (during recording or manual play)
  const shouldAutoScroll =
    !isEditing &&
    project.script.trim().length > 0 &&
    ((project.teleprompterAutoScroll && isRecording) || manualScrollActive);

  useEffect(() => {
    if (!shouldAutoScroll) {
      lastFrameRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (ts: number) => {
      const container = scrollContainerRef.current;
      if (container) {
        if (lastFrameRef.current !== null) {
          const dt = (ts - lastFrameRef.current) / 1000;
          const maxScroll = container.scrollHeight - container.clientHeight;
          if (maxScroll > 0 && container.scrollTop < maxScroll) {
            container.scrollTop = Math.min(maxScroll, container.scrollTop + project.teleprompterSpeed * dt);
          } else if (manualScrollActive) {
            setManualScrollActive(false);
          }
        }
        lastFrameRef.current = ts;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [shouldAutoScroll, project.teleprompterSpeed, manualScrollActive]);

  if (!project.teleprompterVisible) {
    return null;
  }

  const handleApplyCustomTarget = (val: string) => {
    setCustomTarget(val);
    const parsed = parseInt(val, 10);
    if (!val.trim()) {
      onUpdateProject({ targetDuration: null });
    } else if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 600) {
      onUpdateProject({ targetDuration: parsed });
    }
  };

  return (
    <section
      aria-label="Teleprompter"
      className="rounded-2xl border transition-all duration-200"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1.5">
        <div className="flex items-center gap-2">
          <span
            className="text-xs font-medium tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
            Sprechertext
          </span>
          {words > 0 && (
            <span
              className="rounded-full px-2 py-0.5 text-[11px] tabular-nums"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              {words} {words === 1 ? 'Wort' : 'Wörter'} · ~{formatTimeShort(estimatedSeconds)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!isEditing && project.script.trim().length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (scrollContainerRef.current) {
                    scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                aria-label="Text an den Anfang scrollen"
                title="An den Anfang"
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ArrowUpToLine size={15} />
              </button>
              <button
                type="button"
                onClick={() => setManualScrollActive((v) => !v)}
                aria-label={manualScrollActive ? 'Auto-Scroll pausieren' : 'Auto-Scroll testen'}
                title={manualScrollActive ? 'Auto-Scroll pausieren' : 'Auto-Scroll starten'}
                className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
                style={{
                  color: manualScrollActive ? 'var(--accent-red)' : 'var(--text-secondary)',
                  backgroundColor: manualScrollActive ? 'var(--bg-elevated)' : 'transparent',
                }}
              >
                {manualScrollActive ? <Pause size={15} /> : <Play size={15} />}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setIsEditing((v) => !v);
              setManualScrollActive(false);
            }}
            aria-label={isEditing ? 'Text fertig bearbeiten' : 'Sprechertext bearbeiten'}
            title={isEditing ? 'Fertig' : 'Text bearbeiten'}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            style={{
              color: isEditing ? 'var(--accent-red)' : 'var(--text-secondary)',
              backgroundColor: isEditing ? 'var(--bg-elevated)' : 'transparent',
            }}
          >
            {isEditing ? <Check size={16} /> : <Edit3 size={15} />}
          </button>
          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            aria-label="Teleprompter-Optionen"
            title="Schriftgröße, Tempo & Zielzeit"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            style={{
              color: showControls ? 'var(--text-primary)' : 'var(--text-secondary)',
              backgroundColor: showControls ? 'var(--bg-elevated)' : 'transparent',
            }}
          >
            <Type size={15} />
          </button>
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            aria-label={isExpanded ? 'Teleprompter verkleinern' : 'Teleprompter vergrößern'}
            title={isExpanded ? 'Verkleinern' : 'Vergrößern'}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            {isExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            type="button"
            onClick={() => onUpdateProject({ teleprompterVisible: false })}
            aria-label="Teleprompter ausblenden"
            title="Teleprompter ausblenden"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
            style={{ color: 'var(--text-muted)' }}
          >
            <EyeOff size={15} />
          </button>
        </div>
      </div>

      {/* Body: Edit or Readable Scroll Area */}
      <div className="px-3.5 pb-2">
        {isEditing ? (
          <textarea
            value={project.script}
            onChange={(e) => onUpdateProject({ script: e.target.value })}
            placeholder="Füge hier deinen Sprechertext für TikTok oder Reels ein …"
            rows={isExpanded ? 7 : 4}
            autoFocus
            className="w-full resize-none rounded-xl border p-2.5 text-sm leading-relaxed outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
              fontSize: `${Math.min(20, project.teleprompterFontSize)}px`,
            }}
          />
        ) : (
          <div
            ref={scrollContainerRef}
            onClick={() => {
              if (!project.script.trim()) setIsEditing(true);
            }}
            className="overflow-y-auto pr-1 leading-snug transition-all"
            style={{
              maxHeight: isExpanded ? '210px' : '82px',
              minHeight: '46px',
              fontSize: `${project.teleprompterFontSize}px`,
              color: project.script.trim() ? 'var(--text-primary)' : 'var(--text-muted)',
              cursor: project.script.trim() ? 'default' : 'pointer',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            {project.script.trim() ? (
              <p className="m-0 whitespace-pre-wrap font-medium">{project.script}</p>
            ) : (
              <p className="m-0 text-sm">
                Tippe hier, um deinen Sprechertext einzufügen (optional) …
              </p>
            )}
          </div>
        )}
      </div>

      {/* Expandable Teleprompter Controls */}
      {showControls && (
        <div
          className="space-y-2.5 border-t px-3.5 py-2.5 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Font size */}
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <Type size={13} /> Schriftgröße
            </span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={14}
                max={30}
                step={1}
                aria-label="Schriftgröße"
                value={project.teleprompterFontSize}
                onChange={(e) =>
                  onUpdateProject({ teleprompterFontSize: Number(e.target.value) })
                }
                className="w-28 accent-[#f0324b]"
              />
              <span className="w-9 text-right tabular-nums">{project.teleprompterFontSize}px</span>
            </div>
          </div>

          {/* Auto-scroll toggle & speed */}
          <div className="flex items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={project.teleprompterAutoScroll}
                onChange={(e) =>
                  onUpdateProject({ teleprompterAutoScroll: e.target.checked })
                }
                className="h-4 w-4 accent-[#f0324b]"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                Auto-Scroll bei Aufnahme
              </span>
            </label>
            <div className="flex items-center gap-1.5">
              <Gauge size={13} style={{ color: 'var(--text-secondary)' }} />
              <input
                type="range"
                min={10}
                max={80}
                step={2}
                aria-label="Scroll-Geschwindigkeit"
                value={project.teleprompterSpeed}
                onChange={(e) =>
                  onUpdateProject({ teleprompterSpeed: Number(e.target.value) })
                }
                className="w-20 accent-[#f0324b]"
              />
            </div>
          </div>

          {/* Target duration presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1" style={{ color: 'var(--text-secondary)' }}>
              Zielzeit:
            </span>
            {TARGET_PRESETS.map((sec) => {
              const active = project.targetDuration === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => onUpdateProject({ targetDuration: sec })}
                  className="rounded-lg px-2 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-red)' : 'var(--bg-elevated)',
                    color: active ? '#ffffff' : 'var(--text-primary)',
                  }}
                >
                  {sec}s
                </button>
              );
            })}
            <input
              type="number"
              min={1}
              max={600}
              placeholder="Sek."
              aria-label="Eigene Zielzeit in Sekunden"
              value={customTarget}
              onChange={(e) => handleApplyCustomTarget(e.target.value)}
              className="w-14 rounded-lg border px-2 py-1 text-center text-xs tabular-nums outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            {project.targetDuration !== null && (
              <button
                type="button"
                onClick={() => onUpdateProject({ targetDuration: null })}
                className="rounded-lg px-2 py-1 text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                Aus
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Footer matching design preview */}
      <div
        className="flex items-center justify-between px-3.5 pb-2.5 text-xs"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          Teleprompter
          {project.targetDuration ? ` · Ziel: ${project.targetDuration} Sekunden` : ''}
        </span>
        {project.teleprompterAutoScroll && (
          <span className="text-[11px]" style={{ color: 'var(--clip-teal-border)' }}>
            Auto-Scroll aktiv
          </span>
        )}
      </div>
    </section>
  );
};
