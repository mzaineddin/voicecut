import React, { useState } from 'react';
import {
  Plus,
  Copy,
  Trash2,
  Edit3,
  Check,
  X,
  Mic,
  ChevronRight,
  Clock,
} from 'lucide-react';
import type { Project } from '../types';
import { formatDateGerman, formatTimeShort } from '../utils/format';

interface ProjectsViewProps {
  projects: Project[];
  activeProjectId: string | null;
  onCreateProject: () => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  onCreateProject,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const startRename = (project: Project) => {
    setEditingId(project.id);
    setDraftName(project.name);
    setConfirmDeleteId(null);
  };

  const commitRename = (projectId: string) => {
    if (draftName.trim()) {
      onRenameProject(projectId, draftName.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col px-4">
      {/* Header */}
      <header className="flex items-center justify-between py-3">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white"
            style={{ backgroundColor: 'var(--accent-red)' }}
          >
            <Mic size={19} />
          </div>
          <div>
            <h1 className="m-0 text-xl font-bold tracking-tight">VoiceCut</h1>
            <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Meine Voiceovers
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="new-project-btn"
          onClick={onCreateProject}
          className="flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white transition-transform active:scale-95"
          style={{ backgroundColor: 'var(--accent-red)' }}
        >
          <Plus size={17} />
          <span>Neu</span>
        </button>
      </header>

      {/* Project List */}
      <div className="mt-2 flex-1 space-y-2.5 overflow-y-auto pb-6">
        {projects.length === 0 ? (
          <div
            className="mt-10 rounded-3xl border border-dashed p-8 text-center"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <p className="m-0 text-sm font-medium">Noch keine Voiceovers vorhanden.</p>
            <p className="m-0 mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Starte dein erstes Voiceover mit einem Tipp auf „Neu“.
            </p>
          </div>
        ) : (
          projects.map((project) => {
            const isActive = project.id === activeProjectId;
            const isEditing = editingId === project.id;
            const isConfirmingDelete = confirmDeleteId === project.id;

            return (
              <div
                key={project.id}
                data-testid={`project-card-${project.id}`}
                className="rounded-2xl border p-3.5 transition-colors"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: isActive ? 'var(--clip-teal-border)' : 'var(--border-subtle)',
                }}
              >
                {isEditing ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      dir="auto"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(project.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                      aria-label="Projektname"
                      className="h-9 flex-1 rounded-xl border px-3 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => commitRename(project.id)}
                      aria-label="Namen speichern"
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-white"
                      style={{ backgroundColor: 'var(--clip-teal)' }}
                    >
                      <Check size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Abbrechen"
                      className="flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenProject(project.id)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span dir="auto" className="truncate text-base font-semibold">
                          {project.name}
                        </span>
                        {isActive && (
                          <span
                            className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: 'rgba(31, 122, 112, 0.2)',
                              color: 'var(--clip-teal-border)',
                            }}
                          >
                            Geöffnet
                          </span>
                        )}
                      </div>
                      <div
                        className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span className="flex items-center gap-1">
                          <Clock size={12} /> {formatTimeShort(project.totalDuration)}
                        </span>
                        <span>
                          {project.clipIds.length}{' '}
                          {project.clipIds.length === 1 ? 'Abschnitt' : 'Abschnitte'}
                        </span>
                        <span>{formatDateGerman(project.createdAt)}</span>
                      </div>
                    </div>
                    <ChevronRight size={18} style={{ color: 'var(--text-muted)' }} />
                  </button>
                )}

                {/* Action strip */}
                {!isEditing && (
                  <div
                    className="mt-3 flex items-center justify-end gap-1.5 border-t pt-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {isConfirmingDelete ? (
                      <>
                        <span className="mr-auto text-xs" style={{ color: 'var(--accent-red)' }}>
                          Wirklich löschen?
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(project.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded-lg px-2.5 py-1 text-xs font-semibold text-white"
                          style={{ backgroundColor: 'var(--accent-red)' }}
                        >
                          Löschen
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          Abbrechen
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startRename(project)}
                          className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Edit3 size={13} /> Umbenennen
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(project.id)}
                          className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Copy size={13} /> Duplizieren
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(project.id)}
                          aria-label="Projekt löschen"
                          className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'rgba(240, 50, 75, 0.12)',
                            color: 'var(--accent-red)',
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
